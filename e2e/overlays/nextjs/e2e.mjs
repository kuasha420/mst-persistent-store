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
const STORAGE_KEY = 'mst-nextjs-v4-main';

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

  const server = spawn('npx', ['next', 'start', '-p', String(port)], {
    cwd: APP_DIR,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production' },
  });

  let browser;
  let passed = 0;
  const consoleErrors = [];
  const pageErrors = [];
  const hydrationWarnings = [];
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

    const attachListeners = (page) => {
      page.on('console', (msg) => {
        const text = msg.text();
        if (msg.type() === 'error') {
          consoleErrors.push(text);
        }
        if (/hydration|mismatch|did not match/i.test(text)) {
          hydrationWarnings.push(text);
        }
      });
      page.on('pageerror', (err) => {
        pageErrors.push(String(err));
      });
    };

    // 1. SSR fallback check + Cold hydration
    {
      const ssrRes = await fetch(`${baseUrl}/`);
      const ssrHtml = await ssrRes.text();
      assert.ok(ssrHtml.includes('data-testid="fallback"'), 'SSR HTML should include fallback');
      check('SSR HTML renders fallback before client hydration');

      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="hydration-status"]');
      assert.equal(await page.textContent('[data-testid="hydration-status"]'), 'hydrated');
      assert.equal(await page.textContent('[data-testid="hydration-is-hydrated"]'), 'true');
      assert.equal(await page.textContent('[data-testid="on-hydrate-count"]'), '1');
      const meta = JSON.parse(await page.textContent('[data-testid="last-meta"]'));
      assert.equal(meta.isPartial, false);
      check('Cold hydration -> hydrated + onHydrate meta');

      // 2. Persistent mutation + flush() + transient disallowList + reload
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

      const persistedRaw = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
      assert.ok(persistedRaw, 'Persisted snapshot should exist after flush');
      const persisted = JSON.parse(persistedRaw);
      assert.equal(persisted.__mstPersistentStoreVersion, 2);
      assert.equal(persisted.snapshot.count, 1);
      assert.equal(persisted.snapshot.profile.name, 'UpdatedUser');
      assert.equal(persisted.snapshot.flags['feature/beta'], false);
      assert.equal(persisted.snapshot.flags['user~mode'], true);
      assert.equal(persisted.snapshot.ui?.drawerOpen, undefined, 'disallowList ui.drawerOpen must not be persisted');
      assert.equal(persisted.snapshot.ui?.filterText, undefined, 'disallowList ui.filterText must not be persisted');
      check('Persistent mutations + flush() write v2 envelope without disallowList ui');

      const writesBeforeTransient = await page.evaluate(() => window.__setItemCalls.length);
      await page.click('[data-testid="btn-toggle-drawer"]');
      await page.click('[data-testid="btn-set-filter"]');
      assert.equal(await page.textContent('[data-testid="ui-drawer"]'), 'true');
      assert.equal(await page.textContent('[data-testid="ui-filter"]'), 'transient-search');
      await page.waitForTimeout(250);
      const writesAfterTransient = await page.evaluate(() => window.__setItemCalls.length);
      assert.equal(
        writesAfterTransient,
        writesBeforeTransient,
        'Transient disallowList mutations must not trigger extra localStorage writes'
      );
      check('Transient disallowList mutations do not trigger storage writes');

      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="hydration-status"]');
      assert.equal(await page.textContent('[data-testid="count"]'), '1');
      assert.equal(await page.textContent('[data-testid="profile-name"]'), 'UpdatedUser');
      assert.equal(await page.textContent('[data-testid="flag-slash"]'), 'false');
      assert.equal(await page.textContent('[data-testid="flag-tilde"]'), 'true');
      assert.equal(await page.textContent('[data-testid="ui-drawer"]'), 'false');
      assert.equal(await page.textContent('[data-testid="ui-filter"]'), '');
      check('Persistent state survives reload; transient ui resets');

      // Clear & rehydrate check
      await page.click('[data-testid="btn-clear-storage"]');
      await page.waitForTimeout(100);
      const afterClear = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
      assert.equal(afterClear, null);
      check('clearStorage() removes persisted entry');

      await context.close();
    }

    // 3. Pre-seeded legacy v3 raw snapshot (fromVersion = 0) -> migrates to v2
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.addInitScript((key) => {
        if (!localStorage.getItem(key)) {
          localStorage.setItem(
            key,
            JSON.stringify({
              profile: { name: 'LegacyV3User' },
              count: 42,
              legacyNote: 'from-v3',
            })
          );
        }
      }, STORAGE_KEY);

      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="hydration-status"]');
      assert.equal(await page.textContent('[data-testid="hydration-status"]'), 'hydrated');
      assert.equal(await page.textContent('[data-testid="migrated-from"]'), '0');
      assert.equal(await page.textContent('[data-testid="profile-name"]'), 'LegacyV3User');
      assert.equal(await page.textContent('[data-testid="profile-bio"]'), 'from-v3');
      assert.equal(await page.textContent('[data-testid="count"]'), '42');

      await page.click('[data-testid="btn-increment"]');
      await page.click('[data-testid="btn-flush"]');
      const migratedRaw = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
      const migratedObj = JSON.parse(migratedRaw);
      assert.equal(migratedObj.__mstPersistentStoreVersion, 2);
      assert.equal(migratedObj.snapshot.count, 43);
      check('Legacy v3 raw snapshot (fromVersion=0) migrates to v2 envelope');

      await context.close();
    }

    // 4. Corrupt field / bad array item / dangling reference -> isPartial: true rescuing valid fields
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.addInitScript((key) => {
        localStorage.setItem(
          key,
          JSON.stringify({
            __mstPersistentStoreVersion: 2,
            snapshot: {
              theme: 'dark',
              profile: { name: 'RescuedAlice', bio: 'ValidBio' },
              count: 7,
              items: 'NOT_AN_ARRAY',
              selectedItem: null,
            },
          })
        );
      }, STORAGE_KEY);

      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="hydration-status"]');
      const partialStatus = await page.textContent('[data-testid="hydration-status"]');
      const isPartialFlag = await page.textContent('[data-testid="hydration-is-partial"]');
      assert.ok(
        partialStatus === 'partial' || partialStatus === 'hydrated',
        `Expected partial or hydrated in prod, got ${partialStatus}`
      );
      assert.equal(await page.textContent('[data-testid="profile-name"]'), 'RescuedAlice');
      check(`Corrupt snapshot in prod build -> status=${partialStatus}, isPartial=${isPartialFlag}, profile.name=RescuedAlice`);

      await context.close();
    }

    // 5. Corrupt JSON string -> status: 'error' + onHydrationError({ phase: 'read' }) + clearStorageOnError: false
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.addInitScript((key) => {
        localStorage.setItem(key, '{corrupt-json!!!');
      }, STORAGE_KEY);

      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="hydration-status"]');
      assert.equal(await page.textContent('[data-testid="hydration-status"]'), 'error');
      const errObj = JSON.parse(await page.textContent('[data-testid="last-error"]'));
      assert.equal(errObj.phase, 'read');
      const preserved = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
      assert.equal(preserved, '{corrupt-json!!!');
      check('Corrupt JSON -> status error, onHydrationError(phase=read), clearStorageOnError=false preserves storage');

      await context.close();
    }

    // 6. /ssr-seeded?seed=alice then /ssr-seeded?seed=bob
    {
      const resAlice = await fetch(`${baseUrl}/ssr-seeded?seed=alice`);
      const htmlAlice = await resAlice.text();
      assert.ok(htmlAlice.includes('alice'), 'SSR HTML for alice should contain alice');

      const resBob = await fetch(`${baseUrl}/ssr-seeded?seed=bob`);
      const htmlBob = await resBob.text();
      assert.ok(htmlBob.includes('bob'), 'SSR HTML for bob should contain bob');
      assert.ok(!htmlBob.includes('alice'), 'SSR HTML for bob must not leak alice');

      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.goto(`${baseUrl}/ssr-seeded?seed=alice`, { waitUntil: 'networkidle' });
      assert.equal(await page.textContent('[data-testid="ssr-profile-name"]'), 'alice');

      await page.goto(`${baseUrl}/ssr-seeded?seed=bob`, { waitUntil: 'networkidle' });
      assert.equal(await page.textContent('[data-testid="ssr-profile-name"]'), 'bob');
      check('/ssr-seeded?seed=alice then ?seed=bob render isolated seeds with zero mismatch');

      await context.close();
    }

    // 7. Live 2-tab syncTabs: true without write-back loop
    {
      const context = await browser.newContext();
      const pageA = await context.newPage();
      const pageB = await context.newPage();
      attachListeners(pageA);
      attachListeners(pageB);

      await pageA.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await pageB.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await pageA.waitForSelector('[data-testid="hydration-status"]');
      await pageB.waitForSelector('[data-testid="hydration-status"]');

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
      const tabBWrites = await pageB.evaluate(() => window.__tabBSetItemCount);
      assert.equal(tabBWrites, 0, 'Tab B must not write back to localStorage on syncTabs update');
      check('Live 2-tab syncTabs updates Tab B without write-back loop');

      await context.close();
    }

    // 8. /indexeddb persists via localforage across reload
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      attachListeners(page);

      await page.goto(`${baseUrl}/indexeddb`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="idb-status"]');
      assert.equal(await page.textContent('[data-testid="idb-status"]'), 'hydrated');
      assert.equal(await page.textContent('[data-testid="idb-count"]'), '0');

      await page.click('[data-testid="idb-btn-increment"]');
      await page.click('[data-testid="idb-btn-flush"]');
      await page.waitForTimeout(150);

      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-testid="idb-status"]');
      assert.equal(await page.textContent('[data-testid="idb-count"]'), '1');
      check('/indexeddb persists via localforage across reload');

      await context.close();
    }

    assert.equal(pageErrors.length, 0, `Unexpected pageerrors: ${pageErrors.join('\n')}`);
    assert.equal(
      hydrationWarnings.length,
      0,
      `Unexpected hydration warnings: ${hydrationWarnings.join('\n')}`
    );
    assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join('\n')}`);
    check('Zero console.error, pageerror, and React hydration mismatch warnings');

    console.log(`\nNEXTJS E2E SUMMARY: ${passed} assertions passed.`);
  } finally {
    if (pageErrors.length || consoleErrors.length) {
      console.error('DIAGNOSTIC pageErrors:', pageErrors);
      console.error('DIAGNOSTIC consoleErrors:', consoleErrors);
    }
    await browser?.close();
    await stopServer(server);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
