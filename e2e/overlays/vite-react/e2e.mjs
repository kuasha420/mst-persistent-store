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
const STORAGE_KEY = 'mst-vite-v4-main';

function findChromiumExecutable() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!fs.existsSync(base)) return undefined;
  const dirs = fs.readdirSync(base).filter((d) => d.startsWith('chromium-')).sort().reverse();
  for (const dir of dirs) {
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const candidate = path.join(base, dir, sub, 'chrome');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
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
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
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

async function run() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const executablePath = findChromiumExecutable();

  const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: APP_DIR,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  let passed = 0;
  const check = (name) => {
    passed += 1;
    console.log(`  [PASS ${passed}] ${name}`);
  };

  try {
    await waitForServer(baseUrl);
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const consoleErrors = [];
    const pageErrors = [];

    const attachListeners = (page) => {
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        pageErrors.push(String(err));
      });
    };

    // 1. Suspense + use(hydrationPromise) + StrictMode hydrates once (onHydrateCount === 1)
    //    + localStorage & localforage persistence across reload + disallowList + clearStorage/rehydrate
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="local-section"]');
      await page.waitForSelector('[data-testid="idb-section"]');

      assert.equal(await page.textContent('[data-testid="hydration-status"]'), 'hydrated');
      assert.equal(await page.textContent('[data-testid="on-hydrate-count"]'), '1');
      assert.equal(await page.textContent('[data-testid="idb-status"]'), 'hydrated');
      assert.equal(await page.textContent('[data-testid="idb-hydrate-count"]'), '1');
      check('Suspense + use(hydrationPromise) resolves cleanly and StrictMode hydrates once (onHydrateCount === 1)');

      await page.evaluate(() => {
        window.__setItemCalls = [];
        const orig = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          window.__setItemCalls.push({ k, v });
          return orig.call(this, k, v);
        };
      });

      await page.click('[data-testid="btn-increment"]');
      await page.click('[data-testid="btn-set-name"]');
      await page.click('[data-testid="btn-toggle-slash-flag"]');
      await page.click('[data-testid="btn-toggle-tilde-flag"]');
      await page.click('[data-testid="btn-flush"]');

      await page.click('[data-testid="idb-btn-increment"]');
      await page.click('[data-testid="idb-btn-flush"]');
      await page.waitForTimeout(150);

      const persistedRaw = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
      const persisted = JSON.parse(persistedRaw);
      assert.equal(persisted.__mstPersistentStoreVersion, 4);
      assert.equal(persisted.snapshot.count, 1);
      assert.equal(persisted.snapshot.profile.name, 'UpdatedViteUser');
      assert.equal(persisted.snapshot.flags['feature/beta'], false);
      assert.equal(persisted.snapshot.flags['user~mode'], true);
      assert.equal(persisted.snapshot.ui?.drawerOpen, undefined);
      assert.equal(persisted.snapshot.ui?.filterText, undefined);
      check('disallowList write-time filtering omits ui fields');

      const writesBeforeTransient = await page.evaluate(() => window.__setItemCalls.length);
      await page.click('[data-testid="btn-toggle-drawer"]');
      await page.click('[data-testid="btn-set-filter"]');
      await page.waitForTimeout(250);
      const writesAfterTransient = await page.evaluate(() => window.__setItemCalls.length);
      assert.equal(writesAfterTransient, writesBeforeTransient);
      check('Transient disallowList mutations do not trigger storage writes');

      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="local-section"]');
      await page.waitForSelector('[data-testid="idb-section"]');
      assert.equal(await page.textContent('[data-testid="count"]'), '1');
      assert.equal(await page.textContent('[data-testid="profile-name"]'), 'UpdatedViteUser');
      assert.equal(await page.textContent('[data-testid="ui-drawer"]'), 'false');
      assert.equal(await page.textContent('[data-testid="ui-filter"]'), '');
      assert.equal(await page.textContent('[data-testid="idb-count"]'), '1');
      check('localStorage + localforage both persist across reload');

      await page.click('[data-testid="btn-clear-storage"]');
      await page.click('[data-testid="idb-btn-clear"]');
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY), null);
      await page.click('[data-testid="btn-rehydrate"]');
      await page.waitForFunction(
        () => document.querySelector('[data-testid="on-hydrate-count"]')?.textContent === '2'
      );
      check('flush(), clearStorage(), and rehydrate() work cleanly');

      await context.close();
    }

    // 2. v3 -> v4 migration
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.addInitScript((key) => {
        if (!localStorage.getItem(key)) {
          localStorage.setItem(
            key,
            JSON.stringify({
              __mstPersistentStoreVersion: 3,
              snapshot: {
                profile: { name: 'V3ViteUser' },
                count: 77,
                legacyNote: 'from-v3-vite',
              },
            })
          );
        }
      }, STORAGE_KEY);

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="local-section"]');
      assert.equal(await page.textContent('[data-testid="migrated-from"]'), '3');
      assert.equal(await page.textContent('[data-testid="profile-name"]'), 'V3ViteUser');
      assert.equal(await page.textContent('[data-testid="profile-bio"]'), 'from-v3-vite');
      assert.equal(await page.textContent('[data-testid="count"]'), '77');

      await page.click('[data-testid="btn-increment"]');
      await page.click('[data-testid="btn-flush"]');
      const migrated = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY));
      assert.equal(migrated.__mstPersistentStoreVersion, 4);
      assert.equal(migrated.snapshot.count, 78);
      check('v3 -> v4 migration transforms snapshot and writes v4 envelope');

      await context.close();
    }

    // 3. Partial hydration + corrupt JSON safety
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.addInitScript((key) => {
        localStorage.setItem(
          key,
          JSON.stringify({
            __mstPersistentStoreVersion: 4,
            snapshot: {
              profile: { name: 'RescuedVite', bio: 'OK' },
              count: 7,
              items: 'NOT_AN_ARRAY',
              selectedItem: null,
            },
          })
        );
      }, STORAGE_KEY);

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="local-section"]');
      const partialStatus = await page.textContent('[data-testid="hydration-status"]');
      const isPartialFlag = await page.textContent('[data-testid="hydration-is-partial"]');
      assert.ok(
        partialStatus === 'partial' || partialStatus === 'hydrated',
        `Expected partial or hydrated in prod, got ${partialStatus}`
      );
      assert.equal(await page.textContent('[data-testid="profile-name"]'), 'RescuedVite');
      check(`Corrupt snapshot in prod build -> status=${partialStatus}, isPartial=${isPartialFlag}, profile.name=RescuedVite`);
      await context.close();
    }

    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.addInitScript((key) => {
        localStorage.setItem(key, '{bad-json');
      }, STORAGE_KEY);

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="local-section"]');
      assert.equal(await page.textContent('[data-testid="hydration-status"]'), 'error');
      const errObj = JSON.parse(await page.textContent('[data-testid="last-error"]'));
      assert.equal(errObj.phase, 'read');
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY), '{bad-json');
      check('Corrupt JSON -> error status, onHydrationError(phase=read), clearStorageOnError=false preserves storage');
      await context.close();
    }

    // 4. 2-tab syncTabs
    {
      const context = await browser.newContext();
      const pageA = await context.newPage();
      const pageB = await context.newPage();
      attachListeners(pageA);
      attachListeners(pageB);

      await pageA.goto(baseUrl, { waitUntil: 'networkidle' });
      await pageB.goto(baseUrl, { waitUntil: 'networkidle' });
      await pageA.waitForSelector('[data-testid="local-section"]');
      await pageB.waitForSelector('[data-testid="local-section"]');

      await pageB.evaluate(() => {
        window.__tabBSetItemCount = 0;
        const orig = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          window.__tabBSetItemCount += 1;
          return orig.call(this, k, v);
        };
      });

      await pageA.click('[data-testid="btn-increment"]');
      await pageA.click('[data-testid="btn-flush"]');

      await pageB.waitForFunction(
        () => document.querySelector('[data-testid="count"]')?.textContent === '1'
      );
      await pageB.waitForTimeout(300);
      assert.equal(await pageB.evaluate(() => window.__tabBSetItemCount), 0);
      check('2-tab syncTabs updates Tab B without write-back loop');
      await context.close();
    }

    assert.equal(pageErrors.length, 0, `Unexpected pageerrors: ${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join('\n')}`);
    check('Zero ReferenceError: process is not defined and zero console/page errors');

    console.log(`\nVITE E2E SUMMARY: ${passed} assertions passed.`);
  } finally {
    await browser?.close();
    await stopServer(server);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
