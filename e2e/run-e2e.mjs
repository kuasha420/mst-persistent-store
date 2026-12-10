import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ALL_TARGETS = ['nextjs', 'vite-react', 'react-native', 'expo', 'vue-mobx'];
const TARGET_GROUPS = {
  web: ['nextjs', 'vite-react', 'vue-mobx'],
  native: ['react-native', 'expo'],
};
const WEB_TARGETS = new Set(TARGET_GROUPS.web);

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(E2E_DIR);
const OVERLAYS_DIR = path.join(E2E_DIR, 'overlays');
const VERSIONS_PATH = path.join(E2E_DIR, 'versions.json');
const HARNESS_URL = pathToFileURL(path.join(E2E_DIR, 'lib', 'web-harness.mjs')).href;

function parseArgs(argv) {
  let target = 'all';
  let channel = 'pinned';
  let packageSource = process.env.E2E_PACKAGE_SOURCE || 'workspace';
  let packageSpec = process.env.E2E_PACKAGE_SPEC || '';
  let keep = false;
  let cache = false;
  let fresh = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) target = argv[++i];
    else if (arg.startsWith('--target=')) target = arg.slice('--target='.length);
    else if (arg === '--channel' && argv[i + 1]) channel = argv[++i];
    else if (arg.startsWith('--channel=')) channel = arg.slice('--channel='.length);
    else if (arg === '--package-source' && argv[i + 1]) packageSource = argv[++i];
    else if (arg.startsWith('--package-source='))
      packageSource = arg.slice('--package-source='.length);
    else if (arg === '--package-spec' && argv[i + 1]) packageSpec = argv[++i];
    else if (arg.startsWith('--package-spec=')) packageSpec = arg.slice('--package-spec='.length);
    else if (arg === '--keep') keep = true;
    else if (arg === '--cache') cache = true;
    else if (arg === '--fresh') fresh = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node e2e/run-e2e.mjs [--target all|web|native|nextjs|vite-react|vue-mobx|react-native|expo] [--channel pinned|latest] [--package-source workspace|npm] [--package-spec <spec>] [--cache] [--fresh] [--keep]'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  let targets;
  if (target === 'all') targets = [...ALL_TARGETS];
  else if (TARGET_GROUPS[target]) targets = [...TARGET_GROUPS[target]];
  else if (ALL_TARGETS.includes(target)) targets = [target];
  else {
    throw new Error(
      `Invalid --target "${target}". Expected one of: all, web, native, ${ALL_TARGETS.join(', ')}`
    );
  }
  if (channel !== 'pinned' && channel !== 'latest') {
    throw new Error(`Invalid --channel "${channel}". Expected "pinned" or "latest".`);
  }
  if (packageSource !== 'workspace' && packageSource !== 'npm') {
    throw new Error(`Invalid --package-source "${packageSource}". Expected "workspace" or "npm".`);
  }

  const resolvedPackageSpec =
    packageSource === 'npm' ? packageSpec || 'mst-persistent-store@latest' : packageSpec;
  return { targets, channel, packageSource, packageSpec: resolvedPackageSpec, keep, cache, fresh };
}

function runCmd(cmd, args, cwd, extraEnv = {}) {
  console.log(`\n$ (${cwd}) ${cmd} ${args.join(' ')}`);
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, CI: process.env.CI ?? '1', ...extraEnv },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${cmd} ${args.join(' ')}`);
  }
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) copyDirRecursive(srcPath, destPath);
    else fs.copyFileSync(srcPath, destPath);
  }
}

function ensurePlaywright(workspaceDir, pwVersion, useCache) {
  const pwDir = path.join(workspaceDir, '_pw');
  const pwModulePath = path.join(pwDir, 'node_modules', 'playwright');
  if (useCache && fs.existsSync(pwModulePath)) {
    let installedVersion = null;
    try {
      installedVersion = JSON.parse(
        fs.readFileSync(path.join(pwModulePath, 'package.json'), 'utf8')
      ).version;
    } catch {
      installedVersion = null;
    }
    if ((pwVersion === 'latest' && installedVersion) || installedVersion === pwVersion) {
      console.log(`Reusing cached Playwright@${installedVersion} at ${pwModulePath}`);
      return pwModulePath;
    }
    console.log(
      `Cached Playwright version mismatch (found ${installedVersion ?? 'unknown'}, expected ${pwVersion}); reinstalling...`
    );
  }
  fs.mkdirSync(pwDir, { recursive: true });
  fs.writeFileSync(
    path.join(pwDir, 'package.json'),
    JSON.stringify({ name: 'mst-e2e-pw', private: true, type: 'module' }, null, 2)
  );
  runCmd('npm', ['install', '--no-save', `playwright@${pwVersion}`], pwDir);
  if (process.env.PLAYWRIGHT_SKIP_BROWSER_INSTALL !== '1') {
    runCmd('npx', ['playwright', 'install', 'chromium'], pwDir);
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
  packageSource,
  installSpec,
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
    console.log(`[cache] Reusing ${appDir}; refreshing ${packageSource} package + overlay...`);
    if (packageSource === 'workspace') installPackedPackage(appDir, installSpec);
    else
      runCmd(
        'npm',
        ['install', '--no-save', '--registry=https://registry.npmjs.org', installSpec],
        appDir
      );
    copyDirRecursive(path.join(OVERLAYS_DIR, targetName), appDir);
  } else {
    if (fs.existsSync(appDir)) fs.rmSync(appDir, { recursive: true, force: true });
    generateAndInstall(appDir);
  }

  const installedPkgPath = path.join(
    appDir,
    'node_modules',
    'mst-persistent-store',
    'package.json'
  );
  if (!fs.existsSync(installedPkgPath)) {
    throw new Error(`Missing installed mst-persistent-store package at ${installedPkgPath}`);
  }
  const installedPkg = JSON.parse(fs.readFileSync(installedPkgPath, 'utf8'));
  console.log(
    `[pkg] ${targetName}: mst-persistent-store@${installedPkg.version} (source=${packageSource})`
  );
  return appDir;
}

function packTarball(tmpDir) {
  const output = execFileSync('npm', ['pack', '--pack-destination', tmpDir], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const tgzName = output
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  const tarballPath = path.join(tmpDir, tgzName);
  if (!fs.existsSync(tarballPath)) {
    throw new Error(`Expected packed tarball at ${tarballPath}, got output:\n${output}`);
  }
  return tarballPath;
}

function patchRnJestConfig(appDir) {
  const jestConfigPath = path.join(appDir, 'jest.config.js');
  if (!fs.existsSync(jestConfigPath)) throw new Error(`Missing jest.config.js in ${appDir}`);
  let content = fs.readFileSync(jestConfigPath, 'utf8');
  if (content.includes('mst-persistent-store')) return;
  const additions =
    '@react-native-async-storage|mobx|mobx-state-tree|mobx-react-lite|mst-persistent-store';
  if (content.includes('transformIgnorePatterns')) {
    content = content.replace(
      /(transformIgnorePatterns\s*:\s*\[\s*['"`])([^'"`]+)(['"`])/,
      (_m, p, pat, s) =>
        pat.includes('@react-native')
          ? `${p}${pat.replace('@react-native', `@react-native|${additions}`)}${s}`
          : `${p}${pat}${s}`
    );
  } else {
    content = content.replace(
      /module\.exports\s*=\s*\{/,
      `module.exports = {\n  transformIgnorePatterns: [\n    'node_modules/(?!(?:.pnpm/)?((jest-)?react-native|@react-native(-community)?|${additions})/)',\n  ],`
    );
  }
  fs.writeFileSync(jestConfigPath, content, 'utf8');
}

function installOverlayDeps(appDir, { packageSource, installSpec }, packages) {
  const registryArgs = packageSource === 'npm' ? ['--registry=https://registry.npmjs.org'] : [];
  runCmd('npm', ['install', ...registryArgs, installSpec, ...packages], appDir);
}

function runNextjs(workspaceDir, pkgOpts, { cli, deps }, pwModulePath, cacheOpts) {
  const appName = 'nextjs-app';
  const appDir = prepareTargetApp({
    appName,
    targetName: 'nextjs',
    workspaceDir,
    ...pkgOpts,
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
      installOverlayDeps(dir, pkgOpts, [
        `mobx@${deps.mobx}`,
        `mobx-state-tree@${deps.mobxStateTree}`,
        `mobx-react-lite@${deps.mobxReactLite}`,
        `localforage@${deps.localforage}`,
      ]);
    },
  });
  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, {
    PW_MODULE_PATH: pwModulePath,
    E2E_HARNESS_URL: HARNESS_URL,
  });
}

function runViteReact(workspaceDir, pkgOpts, { cli, deps }, pwModulePath, cacheOpts) {
  const appName = 'vite-react-app';
  const appDir = prepareTargetApp({
    appName,
    targetName: 'vite-react',
    workspaceDir,
    ...pkgOpts,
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
      installOverlayDeps(dir, pkgOpts, [
        `mobx@${deps.mobx}`,
        `mobx-state-tree@${deps.mobxStateTree}`,
        `mobx-react-lite@${deps.mobxReactLite}`,
        `localforage@${deps.localforage}`,
      ]);
    },
  });
  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, {
    PW_MODULE_PATH: pwModulePath,
    E2E_HARNESS_URL: HARNESS_URL,
  });
}

function runReactNative(workspaceDir, pkgOpts, { cli, deps }, cacheOpts) {
  const appName = 'rn-app';
  const appDir = prepareTargetApp({
    appName,
    targetName: 'react-native',
    workspaceDir,
    ...pkgOpts,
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
      installOverlayDeps(dir, pkgOpts, [
        `mobx@${deps.mobx}`,
        `mobx-state-tree@${deps.mobxStateTree}`,
        `mobx-react-lite@${deps.mobxReactLite}`,
        `@react-native-async-storage/async-storage@${deps.asyncStorage}`,
      ]);
    },
  });
  patchRnJestConfig(appDir);
  runCmd('npx', ['tsc', '--noEmit'], appDir);
  runCmd('npx', ['jest'], appDir);
}

function runExpo(workspaceDir, pkgOpts, { cli, deps }, cacheOpts) {
  const appName = 'expo-app';
  const appDir = prepareTargetApp({
    appName,
    targetName: 'expo',
    workspaceDir,
    ...pkgOpts,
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
      installOverlayDeps(dir, pkgOpts, [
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
      ]);
    },
  });
  runCmd('npx', ['tsc', '--noEmit'], appDir);
  runCmd('npx', ['jest'], appDir);
  runCmd('npx', ['expo', 'export', '--platform', 'web'], appDir);
}

function runVueMobx(workspaceDir, pkgOpts, { cli, deps }, pwModulePath, cacheOpts) {
  const appName = 'vue-mobx-app';
  const appDir = prepareTargetApp({
    appName,
    targetName: 'vue-mobx',
    workspaceDir,
    ...pkgOpts,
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
      installOverlayDeps(dir, pkgOpts, [
        `mobx@${deps.mobx}`,
        `mobx-state-tree@${deps.mobxStateTree}`,
      ]);
    },
  });
  runCmd('npm', ['run', 'build'], appDir);
  runCmd('node', ['e2e.mjs'], appDir, {
    PW_MODULE_PATH: pwModulePath,
    E2E_HARNESS_URL: HARNESS_URL,
  });
  runCmd('node', ['headless-node.mjs', '--phase=write'], appDir);
  runCmd('node', ['headless-node.mjs', '--phase=read'], appDir);
}

function normalizeChannelConfig(raw) {
  return {
    cli: raw.cli,
    deps: {
      mobx: raw.deps.mobx,
      mobxStateTree: raw.deps['mobx-state-tree'],
      mobxReactLite: raw.deps['mobx-react-lite'],
      localforage: raw.deps.localforage,
      asyncStorage: raw.deps['@react-native-async-storage/async-storage'],
      jest: raw.deps.jest,
      jestExpo: raw.deps['jest-expo'],
      playwright: raw.deps.playwright,
    },
  };
}

function printSummary(results, { channel, packageSource, installSpec }) {
  console.log('\n==================== E2E SUMMARY ====================');
  console.log(`Source: ${packageSource} (${installSpec}) | Channel: ${channel}`);
  console.log('Target         | Status | Duration');
  console.log('---------------|--------|---------');
  for (const r of results) {
    console.log(`${r.target.padEnd(14)} | ${r.status.padEnd(6)} | ${r.durationSec.toFixed(1)}s`);
  }
  console.log('=====================================================\n');
}

function main() {
  const { targets, channel, packageSource, packageSpec, keep, cache, fresh } = parseArgs(
    process.argv.slice(2)
  );
  const versions = JSON.parse(fs.readFileSync(VERSIONS_PATH, 'utf8'));
  const config = normalizeChannelConfig(versions[channel]);
  const workspaceDir = cache
    ? path.join(E2E_DIR, '.workspaces', `${channel}-${packageSource}`)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'mst-e2e-'));
  if (cache) fs.mkdirSync(workspaceDir, { recursive: true });

  const results = [];
  let hasFailure = false;
  const cacheOpts = { useCache: cache, fresh };
  let installSpec = packageSpec;

  try {
    if (packageSource === 'workspace') {
      installSpec = packTarball(workspaceDir);
      console.log(`Packed tarball: ${installSpec}`);
    }
    console.log(
      `E2E workspace: ${workspaceDir} (channel=${channel}, packageSource=${packageSource}, installSpec=${installSpec}, targets=${targets.join(',')})`
    );
    const pkgOpts = { packageSource, installSpec };
    const needsPlaywright = targets.some((t) => WEB_TARGETS.has(t));
    const pwModulePath = needsPlaywright
      ? ensurePlaywright(workspaceDir, config.deps.playwright, cache)
      : '';

    const runners = {
      nextjs: () => runNextjs(workspaceDir, pkgOpts, config, pwModulePath, cacheOpts),
      'vite-react': () => runViteReact(workspaceDir, pkgOpts, config, pwModulePath, cacheOpts),
      'react-native': () => runReactNative(workspaceDir, pkgOpts, config, cacheOpts),
      expo: () => runExpo(workspaceDir, pkgOpts, config, cacheOpts),
      'vue-mobx': () => runVueMobx(workspaceDir, pkgOpts, config, pwModulePath, cacheOpts),
    };
    for (const target of targets) {
      const start = Date.now();
      try {
        runners[target]();
        results.push({ target, status: 'PASS', durationSec: (Date.now() - start) / 1000 });
      } catch (err) {
        hasFailure = true;
        console.error(`\n[FAIL] ${target}:`, err instanceof Error ? err.message : err);
        results.push({ target, status: 'FAIL', durationSec: (Date.now() - start) / 1000 });
      }
    }
  } finally {
    printSummary(results, { channel, packageSource, installSpec });
    if (cache) console.log(`Cached E2E workspace: ${workspaceDir}`);
    else if (keep) console.log(`Preserved E2E temp directory: ${workspaceDir}`);
    else fs.rmSync(workspaceDir, { recursive: true, force: true });
  }
  if (hasFailure) process.exit(1);
}

main();
