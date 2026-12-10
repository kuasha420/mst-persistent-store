import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const { getFreePort, waitForServer, spawnServer, stopServer, createBrowserSession } =
  await import(process.env.E2E_HARNESS_URL);

async function run() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawnServer(
    'npx',
    ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    APP_DIR
  );

  let session;
  let passed = 0;
  const pass = (label) => {
    passed += 1;
    console.log(`  [PASS ${passed}] ${label}`);
  };

  try {
    await waitForServer(baseUrl);
    session = await createBrowserSession(baseUrl);
    const { context, page, consoleErrors, pageErrors } = session;

    await page.waitForFunction(
      () => document.querySelector('[data-testid="status"]')?.textContent === 'hydrated'
    );
    assert.equal(await page.textContent('[data-testid="hydrate-count"]'), '1');
    pass('React 19 <Suspense> + use(hydrationPromise) resolves once under <StrictMode>');

    const pageB = await context.newPage();
    pageB.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    pageB.on('pageerror', (err) => pageErrors.push(err.message));
    await pageB.goto(baseUrl, { waitUntil: 'networkidle' });
    await pageB.waitForFunction(
      () => document.querySelector('[data-testid="status"]')?.textContent === 'hydrated'
    );

    await page.click('[data-testid="inc-btn"]');
    await page.click('[data-testid="flush-btn"]');
    await pageB.waitForFunction(
      () => document.querySelector('[data-testid="count"]')?.textContent === '1'
    );
    await pageB.reload({ waitUntil: 'networkidle' });
    await pageB.waitForFunction(
      () => document.querySelector('[data-testid="status"]')?.textContent === 'hydrated'
    );
    assert.equal(await pageB.textContent('[data-testid="count"]'), '1');
    await pageB.close();
    pass('2-tab syncTabs updates Tab B without write-back loop and persists across reload');

    assert.equal(pageErrors.length, 0, `pageErrors: ${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `consoleErrors: ${consoleErrors.join('\n')}`);
    pass('Zero ReferenceError: process is not defined and zero console/page errors');
    console.log(`\nVITE E2E SUMMARY: ${passed} assertions passed.`);
  } finally {
    await session?.close();
    await stopServer(server);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
