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
  let cache = false;
  let fresh = false;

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
    } else if (arg === '--cache') {
      cache = true;
    } else if (arg === '--fresh') {
      fresh = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node e2e/run-e2e.mjs [--target all|nextjs|vite-react|react-native|expo|vue-mobx] [--channel pinned|latest] [--cache] [--fresh] [--keep]'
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
  return { targets, channel, keep, cache, fresh };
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

function ensurePlaywright(workspaceDir, pwVersion, useCache) {
  const pwDir = path.join(workspaceDir, '_pw');
  const pwModulePath = path.join(pwDir, 'node_modules', 'playwright');
  if (useCache && fs.existsSync(pwModulePath)) {
    console.log(`Reusing cached Playwright at ${pwModulePath}`);
    return pwModulePath;
  }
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
  return pwModulePath;
}

function installPackedPackage(appDir, tarballPath) {
  const pkgDir = path.join(appDir, 'node_modules', 'mst-persistent-store');
  fs.rmSync(pkgDir, { recursive: true, force: true });
  fs.mkdirSync(pkgDir, { recursive: true });
  execFileSync('tar', ['-xzf', tarballPath, '--strip-components=1', '-C', pkgDir], {
    stdio: 'inherit',
  });
}

function prepareTargetApp({
  appName,
  targetName,
  workspaceDir,
  tarballPath,
  useCache,
  fresh,
  generateAndInstall,
}) {
  const appDir = path.join(workspaceDir, appName);
  if (useCache && fresh && fs.existsSync(appDir)) {
    fs.rmSync(appDir, { recursive: true, force: true });
  }
  const isWarm = useCache && !fresh && fs.existsSync(path.join(appDir, 'node_modules'));
  if (isWarm) {
    console.log(`[cache] Reusing ${appDir}; refreshing tarball + overlay...`);
    installPackedPackage(appDir, tarballPath);
    copyDirRecursive(path.join(OVERLAYS_DIR, targetName), appDir);
  } else {
    if (fs.existsSync(appDir)) {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
    generateAndInstall(appDir);
  }
  return appDir;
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

function runNextjs(workspaceDir, tarballPath, config, pwModulePath, cacheOpts) {
  const appName = 'nextjs-app';
  const { cli, deps } = config;
  const appDir = prepareTargetApp({
    appName,
    targetName: 'nextjs',
    workspaceDir,
    tarballPath,
    ...cacheOpts,
    generateAndInstall: (dir) => {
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
        workspaceDir
      );
      copyDirRecursive(path.join(OVERLAYS_DIR, 'nextjs'), dir);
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
        dir
      );
    },
  });

  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, { PW_MODULE_PATH: pwModulePath });
}

function runViteReact(workspaceDir, tarballPath, config, pwModulePath, cacheOpts) {
  const appName = 'vite-react-app';
  const { cli, deps } = config;
  const appDir = prepareTargetApp({
    appName,
    targetName: 'vite-react',
    workspaceDir,
    tarballPath,
    ...cacheOpts,
    generateAndInstall: (dir) => {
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
        workspaceDir
      );
      copyDirRecursive(path.join(OVERLAYS_DIR, 'vite-react'), dir);
      runCmd('npm', ['install'], dir);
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
        dir
      );
    },
  });

  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, { PW_MODULE_PATH: pwModulePath });
}

function runReactNative(workspaceDir, tarballPath, config, cacheOpts) {
  const appName = 'rn-app';
  const { cli, deps } = config;
  const appDir = prepareTargetApp({
    appName,
    targetName: 'react-native',
    workspaceDir,
    tarballPath,
    ...cacheOpts,
    generateAndInstall: (dir) => {
      const initArgs = [
        '--yes',
        `@react-native-community/cli@${cli.reactNativeCommunityCli}`,
        'init',
        'RnE2eApp',
        '--directory',
        appName,
        '--skip-install',
        '--skip-git-init',
      ];
      if (cli.reactNativeVersion && cli.reactNativeVersion !== 'latest') {
        initArgs.push('--version', cli.reactNativeVersion);
      }
      runCmd('npx', initArgs, workspaceDir);
      copyDirRecursive(path.join(OVERLAYS_DIR, 'react-native'), dir);
      patchRnJestConfig(dir);
      runCmd('npm', ['install'], dir);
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
        dir
      );
    },
  });

  patchRnJestConfig(appDir);
  runCmd('npx', ['tsc', '--noEmit'], appDir);
  runCmd('npx', ['jest'], appDir);
}

function runExpo(workspaceDir, tarballPath, config, cacheOpts) {
  const appName = 'expo-app';
  const { cli, deps } = config;
  const appDir = prepareTargetApp({
    appName,
    targetName: 'expo',
    workspaceDir,
    tarballPath,
    ...cacheOpts,
    generateAndInstall: (dir) => {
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
        workspaceDir
      );
      copyDirRecursive(path.join(OVERLAYS_DIR, 'expo'), dir);
      const pkgJson = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const reactVer = pkgJson.dependencies?.react ?? 'latest';
      runCmd('npm', ['install'], dir);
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
        dir
      );
    },
  });

  runCmd('npx', ['tsc', '--noEmit'], appDir);
  runCmd('npx', ['jest'], appDir);
  runCmd('npx', ['expo', 'export', '--platform', 'web'], appDir);
}

function runVueMobx(workspaceDir, tarballPath, config, pwModulePath, cacheOpts) {
  const appName = 'vue-mobx-app';
  const { cli, deps } = config;
  const appDir = prepareTargetApp({
    appName,
    targetName: 'vue-mobx',
    workspaceDir,
    tarballPath,
    ...cacheOpts,
    generateAndInstall: (dir) => {
      runCmd(
        'npx',
        [
          '--yes',
          `create-vite@${cli.createVite}`,
          appName,
          '--template',
          'vue-ts',
          '--no-interactive',
        ],
        workspaceDir
      );
      copyDirRecursive(path.join(OVERLAYS_DIR, 'vue-mobx'), dir);
      runCmd('npm', ['install'], dir);
      runCmd(
        'npm',
        ['install', tarballPath, `mobx@${deps.mobx}`, `mobx-state-tree@${deps.mobxStateTree}`],
        dir
      );
    },
  });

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
  const { targets, channel, keep, cache, fresh } = parseArgs(process.argv.slice(2));
  const versions = JSON.parse(fs.readFileSync(VERSIONS_PATH, 'utf8'));
  const config = normalizeChannelConfig(versions[channel]);

  const workspaceDir = cache
    ? path.join(E2E_DIR, '.workspaces', channel)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'mst-e2e-'));
  if (cache) {
    fs.mkdirSync(workspaceDir, { recursive: true });
  }
  console.log(
    `E2E workspace: ${workspaceDir} (channel=${channel}, cache=${cache}, fresh=${fresh}, targets=${targets.join(',')})`
  );

  const results = [];
  let hasFailure = false;
  const cacheOpts = { useCache: cache, fresh };

  try {
    const tarballPath = packTarball(workspaceDir);
    console.log(`Packed tarball: ${tarballPath}`);

    const needsPlaywright = targets.some((t) => WEB_TARGETS.has(t));
    const pwModulePath = needsPlaywright
      ? ensurePlaywright(workspaceDir, config.deps.playwright, cache)
      : '';

    for (const target of targets) {
      const start = Date.now();
      try {
        if (target === 'nextjs') {
          runNextjs(workspaceDir, tarballPath, config, pwModulePath, cacheOpts);
        } else if (target === 'vite-react') {
          runViteReact(workspaceDir, tarballPath, config, pwModulePath, cacheOpts);
        } else if (target === 'react-native') {
          runReactNative(workspaceDir, tarballPath, config, cacheOpts);
        } else if (target === 'expo') {
          runExpo(workspaceDir, tarballPath, config, cacheOpts);
        } else if (target === 'vue-mobx') {
          runVueMobx(workspaceDir, tarballPath, config, pwModulePath, cacheOpts);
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
    if (cache) {
      console.log(`Cached E2E workspace: ${workspaceDir}`);
    } else if (keep) {
      console.log(`Preserved E2E temp directory: ${workspaceDir}`);
    } else {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
    }
  }

  if (hasFailure) {
    process.exit(1);
  }
}

main();
