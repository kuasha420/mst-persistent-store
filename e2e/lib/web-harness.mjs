import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export function findChromiumExecutable() {
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  const dirs = fs
    .readdirSync(cacheDir)
    .filter((d) => d.startsWith('chromium-'))
    .sort()
    .reverse();
  for (const dir of dirs) {
    for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome']) {
      const candidate = path.join(cacheDir, dir, rel);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

export async function loadPlaywright() {
  const pwPath = process.env.PW_MODULE_PATH;
  const target = pwPath ? pathToFileURL(path.join(pwPath, 'index.mjs')).href : 'playwright';
  return import(target);
}

export async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry until timeout
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
}

export function spawnServer(cmd, args, cwd, extraEnv = {}) {
  return spawn(cmd, args, {
    cwd,
    detached: process.platform !== 'win32',
    stdio: 'ignore',
    env: { ...process.env, ...extraEnv },
  });
}

export async function stopServer(proc) {
  if (!proc) return;
  if (proc.exitCode !== null || proc.killed) {
    proc.stdout?.destroy();
    proc.stderr?.destroy();
    return;
  }
  const isPosix = process.platform !== 'win32';
  const sendSignal = (signal) => {
    try {
      if (isPosix && proc.pid) process.kill(-proc.pid, signal);
      else proc.kill(signal);
    } catch (err) {
      if (err && err.code !== 'ESRCH') throw err;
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
      if (proc.exitCode === null) sendSignal('SIGKILL');
      done();
    }, 1500);
    sendSignal('SIGTERM');
  });
  proc.stdout?.destroy();
  proc.stderr?.destroy();
  proc.unref();
}

export async function createBrowserSession(baseUrl, options = {}) {
  const { chromium } = await loadPlaywright();
  const executablePath = findChromiumExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  if (options.onConsole) page.on('console', options.onConsole);
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  return {
    browser,
    context,
    page,
    consoleErrors,
    pageErrors,
    close: async () => {
      await context.close();
      await browser.close();
    },
  };
}
