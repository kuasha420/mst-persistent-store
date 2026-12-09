import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALL_TARGETS = ['nextjs', 'vite-react', 'react-native', 'expo', 'vue-mobx'];
const WEB_TARGETS = new Set(['nextjs', 'vite-react', 'vue-mobx']);

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(E2E_DIR);
const OVERLAYS_DIR = path.join(E2E_DIR, 'overlays');
const VERSIONS_PATH = path.join(E2E_DIR, 'versions.json');

function parseArgs(argv) {
  let target = 'all';
  let channel = 'pinned';
  let keep = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) {
      target = argv[++i];
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else if (arg === '--channel' && argv[i + 1]) {
      channel = argv[++i];
    } else if (arg.startsWith('--channel=')) {
      channel = arg.slice('--channel='.length);
    } else if (arg === '--keep') {
      keep = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node e2e/run-e2e.mjs [--target all|nextjs|vite-react|react-native|expo|vue-mobx] [--channel pinned|latest] [--keep]'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (target !== 'all' && !ALL_TARGETS.includes(target)) {
    throw new Error(
      `Invalid --target "${target}". Expected one of: all, ${ALL_TARGETS.join(', ')}`
    );
  }
  if (channel !== 'pinned' && channel !== 'latest') {
    throw new Error(`Invalid --channel "${channel}". Expected "pinned" or "latest".`);
  }

  const targets = target === 'all' ? [...ALL_TARGETS] : [target];
  return { targets, channel, keep };
}

function runCmd(cmd, args, cwd, extraEnv = {}) {
  console.log(`\n$ (${cwd}) ${cmd} ${args.join(' ')}`);
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ...process.env,
      CI: process.env.CI ?? '1',
      ...extraEnv,
    },
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${cmd} ${args.join(' ')}`);
  }
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function hasCachedChromium() {
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return false;
  return fs.readdirSync(cacheDir).some((d) => d.startsWith('chromium-'));
}

function ensurePlaywright(tmpDir, pwVersion) {
  const pwDir = path.join(tmpDir, '_pw');
  fs.mkdirSync(pwDir, { recursive: true });
  fs.writeFileSync(
    path.join(pwDir, 'package.json'),
    JSON.stringify({ name: 'mst-e2e-pw', private: true, type: 'module' }, null, 2)
  );
  const cached = hasCachedChromium();
  runCmd('npm', ['install', '--no-save', `playwright@${pwVersion}`], pwDir, {
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: cached ? '1' : '0',
  });
  if (!cached) {
    runCmd('npx', ['playwright', 'install', 'chromium'], pwDir);
  } else {
    console.log('Reusing cached Chromium from ~/.cache/ms-playwright/chromium-*');
  }
  return path.join(pwDir, 'node_modules', 'playwright');
}

function packTarball(tmpDir) {
  const output = execFileSync('npm', ['pack', '--pack-destination', tmpDir], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const lines = output
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const tgzName = lines[lines.length - 1];
  const tarballPath = path.join(tmpDir, tgzName);
  if (!fs.existsSync(tarballPath)) {
    throw new Error(`Expected packed tarball at ${tarballPath}, got output:\n${output}`);
  }
  return tarballPath;
}

function patchRnJestConfig(appDir) {
  const jestConfigPath = path.join(appDir, 'jest.config.js');
  if (!fs.existsSync(jestConfigPath)) {
    throw new Error(`Missing jest.config.js in ${appDir}`);
  }
  let content = fs.readFileSync(jestConfigPath, 'utf8');
  const additions =
    '@react-native-async-storage|mobx|mobx-state-tree|mobx-react-lite|mst-persistent-store';
  if (content.includes('mst-persistent-store')) {
    return;
  }
  if (content.includes('transformIgnorePatterns')) {
    content = content.replace(
      /(transformIgnorePatterns\s*:\s*\[\s*['"`])([^'"`]+)(['"`])/,
      (_m, prefix, pattern, suffix) => {
        if (pattern.includes('@react-native')) {
          return `${prefix}${pattern.replace(
            '@react-native',
            `@react-native|${additions}`
          )}${suffix}`;
        }
        return `${prefix}${pattern}${suffix}`;
      }
    );
    if (!content.includes('mst-persistent-store')) {
      content = content.replace(
        /transformIgnorePatterns\s*:\s*\[/,
        `transformIgnorePatterns: [\n    'node_modules/(?!(?:.pnpm/)?(${additions}|jest-react-native|react-native|@react-native(-community)?)/)',`
      );
    }
  } else {
    content = content.replace(
      /module\.exports\s*=\s*\{/,
      `module.exports = {\n  transformIgnorePatterns: [\n    'node_modules/(?!(?:.pnpm/)?((jest-)?react-native|@react-native(-community)?|${additions})/)',\n  ],`
    );
  }
  fs.writeFileSync(jestConfigPath, content, 'utf8');
}

function runNextjs(tmpDir, tarballPath, config, pwModulePath) {
  const appName = 'nextjs-app';
  const appDir = path.join(tmpDir, appName);
  const { cli, deps } = config;

  runCmd(
    'npx',
    [
      '--yes',
      `create-next-app@${cli.createNextApp}`,
      appName,
      '--ts',
      '--no-tailwind',
      '--app',
      '--no-src-dir',
      '--no-linter',
      '--no-cache-components',
      '--use-npm',
      '--disable-git',
      '--yes',
    ],
    tmpDir
  );

  copyDirRecursive(path.join(OVERLAYS_DIR, 'nextjs'), appDir);

  runCmd(
    'npm',
    [
      'install',
      tarballPath,
      `mobx@${deps.mobx}`,
      `mobx-state-tree@${deps.mobxStateTree}`,
      `mobx-react-lite@${deps.mobxReactLite}`,
      `localforage@${deps.localforage}`,
    ],
    appDir
  );

  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, { PW_MODULE_PATH: pwModulePath });
}

function runViteReact(tmpDir, tarballPath, config, pwModulePath) {
  const appName = 'vite-react-app';
  const appDir = path.join(tmpDir, appName);
  const { cli, deps } = config;

  runCmd(
    'npx',
    [
      '--yes',
      `create-vite@${cli.createVite}`,
      appName,
      '--template',
      'react-ts',
      '--no-interactive',
    ],
    tmpDir
  );

  copyDirRecursive(path.join(OVERLAYS_DIR, 'vite-react'), appDir);

  runCmd('npm', ['install'], appDir);
  runCmd(
    'npm',
    [
      'install',
      tarballPath,
      `mobx@${deps.mobx}`,
      `mobx-state-tree@${deps.mobxStateTree}`,
      `mobx-react-lite@${deps.mobxReactLite}`,
      `localforage@${deps.localforage}`,
    ],
    appDir
  );

  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, { PW_MODULE_PATH: pwModulePath });
}

function runReactNative(tmpDir, tarballPath, config) {
  const appDir = path.join(tmpDir, 'rn-app');
  const { cli, deps } = config;

  const initArgs = [
    '--yes',
    `@react-native-community/cli@${cli.reactNativeCommunityCli}`,
    'init',
    'RnE2eApp',
    '--directory',
    'rn-app',
    '--skip-install',
    '--skip-git-init',
  ];
  if (cli.reactNativeVersion && cli.reactNativeVersion !== 'latest') {
    initArgs.push('--version', cli.reactNativeVersion);
  }

  runCmd('npx', initArgs, tmpDir);

  copyDirRecursive(path.join(OVERLAYS_DIR, 'react-native'), appDir);
  patchRnJestConfig(appDir);

  runCmd('npm', ['install'], appDir);
  runCmd(
    'npm',
    [
      'install',
      tarballPath,
      `mobx@${deps.mobx}`,
      `mobx-state-tree@${deps.mobxStateTree}`,
      `mobx-react-lite@${deps.mobxReactLite}`,
      `@react-native-async-storage/async-storage@${deps.asyncStorage}`,
    ],
    appDir
  );

  runCmd('npx', ['tsc', '--noEmit'], appDir);
  runCmd('npx', ['jest'], appDir);
}

function runExpo(tmpDir, tarballPath, config) {
  const appName = 'expo-app';
  const appDir = path.join(tmpDir, appName);
  const { cli, deps } = config;

  runCmd(
    'npx',
    [
      '--yes',
      `create-expo-app@${cli.createExpoApp}`,
      appName,
      '--template',
      'blank-typescript',
      '--no-install',
    ],
    tmpDir
  );

  copyDirRecursive(path.join(OVERLAYS_DIR, 'expo'), appDir);

  const pkgJson = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
  const reactVer = pkgJson.dependencies?.react ?? 'latest';

  runCmd('npm', ['install'], appDir);
  runCmd(
    'npm',
    [
      'install',
      tarballPath,
      `mobx@${deps.mobx}`,
      `mobx-state-tree@${deps.mobxStateTree}`,
      `mobx-react-lite@${deps.mobxReactLite}`,
      `@react-native-async-storage/async-storage@${deps.asyncStorage}`,
      `jest@${deps.jest}`,
      `jest-expo@${deps.jestExpo}`,
      `react-test-renderer@${reactVer}`,
      `react-dom@${reactVer}`,
      'react-native-web',
      '@types/jest',
    ],
    appDir
  );

  runCmd('npx', ['tsc', '--noEmit'], appDir);
  runCmd('npx', ['jest'], appDir);
  runCmd('npx', ['expo', 'export', '--platform', 'web'], appDir);
}

function runVueMobx(tmpDir, tarballPath, config, pwModulePath) {
  const appName = 'vue-mobx-app';
  const appDir = path.join(tmpDir, appName);
  const { cli, deps } = config;

  runCmd(
    'npx',
    ['--yes', `create-vite@${cli.createVite}`, appName, '--template', 'vue-ts', '--no-interactive'],
    tmpDir
  );

  copyDirRecursive(path.join(OVERLAYS_DIR, 'vue-mobx'), appDir);

  runCmd('npm', ['install'], appDir);
  runCmd(
    'npm',
    ['install', tarballPath, `mobx@${deps.mobx}`, `mobx-state-tree@${deps.mobxStateTree}`],
    appDir
  );

  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, { PW_MODULE_PATH: pwModulePath });
  runCmd('node', ['headless-node.mjs', '--phase=write'], appDir);
  runCmd('node', ['headless-node.mjs', '--phase=read'], appDir);
}

function normalizeChannelConfig(rawChannel) {
  return {
    cli: rawChannel.cli,
    deps: {
      mobx: rawChannel.deps.mobx,
      mobxStateTree: rawChannel.deps['mobx-state-tree'],
      mobxReactLite: rawChannel.deps['mobx-react-lite'],
      localforage: rawChannel.deps.localforage,
      asyncStorage: rawChannel.deps['@react-native-async-storage/async-storage'],
      jest: rawChannel.deps.jest,
      jestExpo: rawChannel.deps['jest-expo'],
      playwright: rawChannel.deps.playwright,
    },
  };
}

function printSummary(results) {
  console.log('\n==================== E2E SUMMARY ====================');
  console.log('Target         | Status | Duration');
  console.log('---------------|--------|---------');
  for (const r of results) {
    const name = r.target.padEnd(14);
    const status = r.status.padEnd(6);
    console.log(`${name} | ${status} | ${r.durationSec.toFixed(1)}s`);
  }
  console.log('=====================================================\n');
}

function main() {
  const { targets, channel, keep } = parseArgs(process.argv.slice(2));
  const versions = JSON.parse(fs.readFileSync(VERSIONS_PATH, 'utf8'));
  const config = normalizeChannelConfig(versions[channel]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mst-e2e-'));
  console.log(`E2E workspace: ${tmpDir} (channel=${channel}, targets=${targets.join(',')})`);

  const results = [];
  let hasFailure = false;

  try {
    const tarballPath = packTarball(tmpDir);
    console.log(`Packed tarball: ${tarballPath}`);

    const needsPlaywright = targets.some((t) => WEB_TARGETS.has(t));
    const pwModulePath = needsPlaywright ? ensurePlaywright(tmpDir, config.deps.playwright) : '';

    for (const target of targets) {
      const start = Date.now();
      try {
        if (target === 'nextjs') {
          runNextjs(tmpDir, tarballPath, config, pwModulePath);
        } else if (target === 'vite-react') {
          runViteReact(tmpDir, tarballPath, config, pwModulePath);
        } else if (target === 'react-native') {
          runReactNative(tmpDir, tarballPath, config);
        } else if (target === 'expo') {
          runExpo(tmpDir, tarballPath, config);
        } else if (target === 'vue-mobx') {
          runVueMobx(tmpDir, tarballPath, config, pwModulePath);
        }
        results.push({ target, status: 'PASS', durationSec: (Date.now() - start) / 1000 });
      } catch (err) {
        hasFailure = true;
        console.error(`\n[FAIL] ${target}:`, err instanceof Error ? err.message : err);
        results.push({ target, status: 'FAIL', durationSec: (Date.now() - start) / 1000 });
      }
    }
  } finally {
    printSummary(results);
    if (keep) {
      console.log(`Preserved E2E temp directory: ${tmpDir}`);
    } else {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  if (hasFailure) {
    process.exit(1);
  }
}

main();
