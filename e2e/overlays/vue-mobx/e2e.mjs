import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_MODULE_PATH || 'playwright');

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_KEY = 'vue-mobx-persistent-store-v2';

function findCachedChromium() {
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  const entries = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
  for (const dir of entries) {
    const full = path.join(cacheDir, dir);
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const bin = path.join(full, sub, 'chrome');
      if (fs.existsSync(bin)) return bin;
    }
  }
  return undefined;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function assertZeroReactInBundle(distDir) {
  assert.ok(fs.existsSync(distDir), `Expected dist directory at ${distDir}`);
  const assetsDir = path.join(distDir, 'assets');
  const jsFiles = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'))
    : [];
  assert.ok(jsFiles.length > 0, 'Expected built JS assets in dist/assets');
  for (const file of jsFiles) {
    const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    assert.ok(!content.includes('react-dom'), `Zero-React violation: react-dom found in ${file}`);
    assert.ok(!content.includes('createPersistentStore('), `Zero-React violation: React wrapper found in ${file}`);
    assert.ok(!content.includes('__REACT_DEVTOOLS_GLOBAL_HOOK__'), `Zero-React violation: React runtime found in ${file}`);
  }
}

async function stopServer(proc) {
  if (!proc) return;
  if (proc.exitCode !== null || proc.killed) {
    proc.stdout?.destroy();
    proc.stderr?.destroy();
    return;
  }

  const isPosix = process.platform !== 'win32';
  const sendSignal = (signal) => {
    try {
      if (isPosix && proc.pid) {
        process.kill(-proc.pid, signal);
      } else {
        proc.kill(signal);
      }
    } catch (err) {
      if (err && err.code !== 'ESRCH') {
        throw err;
      }
    }
  };

  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    proc.once('close', done);
    const timer = setTimeout(() => {
      if (proc.exitCode === null) {
        sendSignal('SIGKILL');
      }
      done();
    }, 1500);
    sendSignal('SIGTERM');
  });

  proc.stdout?.destroy();
  proc.stderr?.destroy();
  proc.unref();
}

async function main() {
  assertZeroReactInBundle(path.join(APP_DIR, 'dist'));
  console.log('PASS [0/6]: Zero-React assertion verified on built dist/assets/*.js');

  const executablePath = findCachedChromium();
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const previewProc = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: APP_DIR,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  const consoleErrors = [];
  const pageErrors = [];
  let passed = 0;

  try {
    await waitForServer(baseUrl);
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const context = await browser.newContext();
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    // Check 1: Hydration, reactive Vue UI updates from MST mutations, persistence across reload
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('[data-testid="status-value"]')?.textContent === 'hydrated');
    assert.equal(await page.textContent('[data-testid="is-hydrated"]'), 'true');
    assert.equal(await page.evaluate(() => typeof window.React), 'undefined', 'window.React must be undefined');

    await page.fill('[data-testid="workspace-input"]', 'Vue3 Persisted Alpha');
    await page.selectOption('[data-testid="theme-select"]', 'dark');
    await page.click('[data-testid="toggle-compact"]');
    await page.fill('[data-testid="new-task-input"]', 'Ship non-React Vue 3 app');
    await page.click('[data-testid="add-task-btn"]');
    const addedTaskId = await page.locator('[data-testid="task-list"] li').last().getAttribute('data-task-id');
    assert.ok(addedTaskId, 'Added task must have data-task-id');
    await page.locator(`[data-task-id="${addedTaskId}"] button`).click();

    await page.fill('[data-testid="label-key-input"]', 'team/core~alpha');
    await page.fill('[data-testid="label-val-input"]', 'v4-ok');
    await page.click('[data-testid="add-label-btn"]');

    await page.waitForTimeout(400);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('[data-testid="status-value"]')?.textContent === 'hydrated');

    assert.equal(await page.inputValue('[data-testid="workspace-input"]'), 'Vue3 Persisted Alpha');
    assert.equal(await page.inputValue('[data-testid="theme-select"]'), 'dark');
    assert.match((await page.textContent('[data-testid="toggle-compact"]')) ?? '', /true/);
    assert.equal(await page.textContent('[data-testid="selected-task"]'), addedTaskId);
    assert.match((await page.textContent('[data-testid="labels-list"]')) ?? '', /team\/core~alpha\s*=\s*v4-ok/);
    passed++;
    console.log('PASS [1/6]: Hydrated status, reactive Vue UI, and persistence across reload');

    // Check 2: Write-time disallowList no-op skip
    const beforeDisallowWrite = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
    assert.ok(beforeDisallowWrite);
    await page.click('[data-testid="toggle-drawer-btn"]');
    await page.fill('[data-testid="search-query-input"]', 'ephemeral-filter');
    await page.click('[data-testid="set-notice-btn"]');
    assert.match((await page.textContent('[data-testid="transient-notice"]')) ?? '', /Ephemeral alert/);
    await page.waitForTimeout(400);
    const afterDisallowWrite = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
    assert.equal(afterDisallowWrite, beforeDisallowWrite, 'disallowList-only mutation must not write to storage');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('[data-testid="status-value"]')?.textContent === 'hydrated');
    assert.equal(await page.inputValue('[data-testid="search-query-input"]'), '');
    assert.match((await page.textContent('[data-testid="transient-notice"]')) ?? '', /none/);
    passed++;
    console.log('PASS [2/6]: Write-time disallowList no-op skip & transient restore');

    // Check 3: Legacy v0 -> v2 migration
    await page.evaluate((k) => {
      localStorage.setItem(
        k,
        JSON.stringify({
          legacyTitle: 'Legacy v0 App',
          settings: { theme: 'auto', compactMode: true },
          tasks: [{ id: 't0', title: 'Old task', done: true, dueDate: null }],
          selectedTask: 't0',
        })
      );
    }, STORAGE_KEY);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('[data-testid="status-value"]')?.textContent === 'hydrated');
    assert.equal(await page.inputValue('[data-testid="workspace-input"]'), 'Legacy v0 App');
    assert.equal(await page.inputValue('[data-testid="theme-select"]'), 'system');
    assert.match((await page.textContent('[data-testid="migrated-from"]')) ?? '', /Migrated from v0/);
    assert.match((await page.textContent('[data-testid="hydration-meta"]')) ?? '', /persistedVersion=0/);
    passed++;
    console.log('PASS [3/6]: Legacy v0 -> v2 migration');

    await page.waitForTimeout(350);

    // Check 4: Partial hydration + dangling reference recovery
    await page.evaluate((k) => {
      localStorage.setItem(
        k,
        JSON.stringify({
          __mstPersistentStoreVersion: 2,
          snapshot: {
            workspaceName: 'Partial Workspace',
            settings: { theme: 'light', compactMode: false },
            tasks: [
              { title: 'Corrupt Task Without ID', done: false, dueDate: null },
              { id: 't-valid', title: 'Valid Task', done: false, dueDate: null },
            ],
            selectedTask: 'dangling-nonexistent-id',
            labels: { 'a/b~c': '1' },
            lastUpdatedAt: 1780272000000,
            migratedFromVersion: null,
          },
        })
      );
    }, STORAGE_KEY);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => {
      const s = document.querySelector('[data-testid="status-value"]')?.textContent;
      return s === 'partial' || s === 'error' || s === 'hydrated';
    });
    const c4Status = await page.textContent('[data-testid="status-value"]');
    const c4Err = await page.textContent('[data-testid="hydration-error"]').catch(() => null);
    const c4Name = await page.inputValue('[data-testid="workspace-input"]');
    if (c4Status !== 'partial') {
      throw new Error(`Check 4 got status=${c4Status}, name=${c4Name}, err=${c4Err}`);
    }
    assert.equal(await page.textContent('[data-testid="is-partial"]'), 'true');
    assert.equal(await page.inputValue('[data-testid="workspace-input"]'), 'Partial Workspace');
    assert.equal(await page.textContent('[data-testid="selected-task"]'), 'none');
    assert.match((await page.textContent('[data-testid="task-list"]')) ?? '', /Valid Task/);
    passed++;
    console.log('PASS [4/6]: Partial hydration + dangling reference recovery');

    // Check 5: Corrupt JSON StorageParseError + clearStorageOnError: false
    await page.evaluate((k) => {
      localStorage.setItem(k, '{corrupt-json!!');
    }, STORAGE_KEY);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('[data-testid="status-value"]')?.textContent === 'error');
    assert.match((await page.textContent('[data-testid="is-storage-parse-error"]')) ?? '', /StorageParseError=true/);
    const stillCorrupt = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
    assert.equal(stillCorrupt, '{corrupt-json!!', 'clearStorageOnError: false must preserve raw storage');
    passed++;
    console.log('PASS [5/6]: Corrupt JSON StorageParseError + clearStorageOnError: false');

    // Check 6: flush / clearStorage / rehydrate + pagehide flush + 2-tab syncTabs: true
    await page.click('[data-testid="clear-storage-btn"]');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY), null);

    await page.fill('[data-testid="workspace-input"]', 'Flushed Workspace');
    await page.click('[data-testid="flush-btn"]');
    await page.waitForTimeout(50);
    const flushedRaw = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
    assert.match(flushedRaw ?? '', /Flushed Workspace/);

    await page.evaluate((k) => {
      const parsed = JSON.parse(localStorage.getItem(k));
      parsed.snapshot.workspaceName = 'External Rehydrate';
      localStorage.setItem(k, JSON.stringify(parsed));
    }, STORAGE_KEY);
    await page.click('[data-testid="rehydrate-btn"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="workspace-input"]')?.value === 'External Rehydrate'
    );

    await page.fill('[data-testid="workspace-input"]', 'PageHide Flushed');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.waitForTimeout(50);
    const pageHideRaw = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
    assert.match(pageHideRaw ?? '', /PageHide Flushed/);

    const page2 = await context.newPage();
    page2.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[tab2] ${msg.text()}`);
    });
    page2.on('pageerror', (err) => pageErrors.push(`[tab2] ${err.message}`));
    await page2.goto(baseUrl, { waitUntil: 'networkidle' });
    await page2.waitForFunction(() => document.querySelector('[data-testid="status-value"]')?.textContent === 'hydrated');

    await page.fill('[data-testid="workspace-input"]', 'Synced Across Tabs');
    await page.click('[data-testid="flush-btn"]');
    await page2.waitForFunction(
      () => document.querySelector('[data-testid="workspace-input"]')?.value === 'Synced Across Tabs',
      null,
      { timeout: 5000 }
    );
    await page2.close();
    passed++;
    console.log('PASS [6/6]: flush, clearStorage, rehydrate, pagehide flush, and 2-tab syncTabs');

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log(`ALL_E2E_PASSED: ${passed}/6 checks, consoleErrors=0, pageErrors=0`);
  } finally {
    await browser?.close();
    await stopServer(previewProc);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
