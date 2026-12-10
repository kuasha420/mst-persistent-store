import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const { getFreePort, waitForServer, spawnServer, stopServer, createBrowserSession } =
  await import(process.env.E2E_HARNESS_URL);

async function run() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawnServer('npx', ['next', 'start', '-p', String(port)], APP_DIR, {
    NODE_ENV: 'production',
  });

  let session;
  let passed = 0;
  const hydrationWarnings = [];
  const pass = (label) => {
    passed += 1;
    console.log(`  [PASS ${passed}] ${label}`);
  };

  try {
    await waitForServer(baseUrl);
    const ssrHtml = await (await fetch(baseUrl)).text();
    assert.ok(ssrHtml.includes('data-testid="ssr-fallback"'), 'SSR HTML missing fallback');
    pass('SSR HTML renders fallback before client hydration');

    session = await createBrowserSession(baseUrl, {
      onConsole: (msg) => {
        if (msg.type() === 'warning' && /hydration|did not match/i.test(msg.text())) {
          hydrationWarnings.push(msg.text());
        }
      },
    });
    const { page, consoleErrors, pageErrors } = session;

    await page.waitForSelector('[data-testid="status"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="status"]')?.textContent === 'hydrated'
    );
    await page.click('[data-testid="inc-btn"]');
    await page.click('[data-testid="note-btn"]');
    await page.click('[data-testid="draft-btn"]');
    await page.click('[data-testid="flush-btn"]');
    await page.waitForFunction(() => localStorage.getItem('e2e-nextjs-v4') !== null);

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="count"]');
    assert.equal(await page.textContent('[data-testid="count"]'), '1');
    assert.equal(await page.textContent('[data-testid="note"]'), 'persisted-next');
    assert.equal(await page.textContent('[data-testid="draft"]'), 'clean');
    pass('App Router hydrates, persists mutations, and resets disallowList on reload');

    await page.evaluate(() => localStorage.clear());
    await page.goto(`${baseUrl}/ssr-seeded?seed=alice`, { waitUntil: 'networkidle' });
    assert.equal(await page.textContent('[data-testid="ssr-note"]'), 'alice');
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${baseUrl}/ssr-seeded?seed=bob`, { waitUntil: 'networkidle' });
    assert.equal(await page.textContent('[data-testid="ssr-note"]'), 'bob');
    pass('/ssr-seeded isolates per-request initialSnapshot');

    await page.goto(`${baseUrl}/indexeddb`, { waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="idb-status"]')?.textContent === 'hydrated'
    );
    await page.click('[data-testid="idb-bump"]');
    await page.click('[data-testid="idb-flush"]');
    await page.waitForTimeout(150);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="idb-status"]')?.textContent === 'hydrated'
    );
    assert.equal(await page.textContent('[data-testid="idb-visits"]'), '1');
    pass('/indexeddb persists via localforage across reload');

    assert.equal(pageErrors.length, 0, `pageErrors: ${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `consoleErrors: ${consoleErrors.join('\n')}`);
    assert.equal(hydrationWarnings.length, 0, `hydrationWarnings: ${hydrationWarnings.join('\n')}`);
    pass('Zero console, page, or hydration mismatch errors');
    console.log(`\nNEXTJS E2E SUMMARY: ${passed} assertions passed.`);
  } finally {
    await session?.close();
    await stopServer(server);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
