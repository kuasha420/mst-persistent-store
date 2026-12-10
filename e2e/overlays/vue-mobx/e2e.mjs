import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const { getFreePort, waitForServer, spawnServer, stopServer, createBrowserSession } =
  await import(process.env.E2E_HARNESS_URL);

function assertZeroReactInBundle(distDir) {
  const assetsDir = path.join(distDir, 'assets');
  const jsFiles = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'))
    : [];
  assert.ok(jsFiles.length > 0, 'Expected built JS assets in dist/assets');
  for (const file of jsFiles) {
    const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    assert.ok(!content.includes('react-dom'), `Zero-React violation: react-dom in ${file}`);
    assert.ok(!content.includes('__REACT_DEVTOOLS_GLOBAL_HOOK__'), `Zero-React violation in ${file}`);
  }
}

async function run() {
  assertZeroReactInBundle(path.join(APP_DIR, 'dist'));
  console.log('  [PASS 1] Zero-React verified in built dist/assets/*.js');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawnServer(
    'npx',
    ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    APP_DIR
  );

  let session;
  try {
    await waitForServer(baseUrl);
    session = await createBrowserSession(baseUrl);
    const { page, consoleErrors, pageErrors } = session;

    await page.waitForFunction(
      () => document.querySelector('[data-testid="status"]')?.textContent === 'hydrated'
    );
    await page.click('[data-testid="inc-btn"]');
    await page.click('[data-testid="label-btn"]');
    await page.click('[data-testid="flush-btn"]');
    await page.waitForFunction(() => localStorage.getItem('e2e-vue-v4') !== null);

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="status"]')?.textContent === 'hydrated'
    );
    assert.equal(await page.textContent('[data-testid="count"]'), '1');
    assert.equal(await page.textContent('[data-testid="label"]'), 'persisted-vue');
    console.log('  [PASS 2] Vue reactive hydration, mutation, flush, and reload persistence');

    assert.equal(pageErrors.length, 0, `pageErrors: ${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `consoleErrors: ${consoleErrors.join('\n')}`);
    console.log('  [PASS 3] Zero console or page errors');
  } finally {
    await session?.close();
    await stopServer(server);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
