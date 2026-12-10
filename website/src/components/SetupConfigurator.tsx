import { useCallback, useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { Check, Copy } from 'lucide-react';
import {
  PKG_MANAGER_OPTIONS,
  PLATFORM_OPTIONS,
  STORAGE_OPTIONS,
  usePersistentStore,
  type PkgManager,
  type Platform,
  type StorageKind,
} from '../store/siteStore';

interface ConfigValues {
  platform: Platform;
  storage: StorageKind;
  pkgManager: PkgManager;
  useMigrations: boolean;
  useSyncTabs: boolean;
  useDisallow: boolean;
  useSuspense: boolean;
}

const PLATFORM_LABELS: Record<Platform, string> = {
  nextjs: 'Next.js',
  vite: 'Vite',
  'react-native': 'React Native',
  expo: 'Expo',
  core: 'Vue / Core',
};

const STORAGE_LABELS: Record<StorageKind, string> = {
  'web-local': 'Web localStorage',
  indexeddb: 'IndexedDB',
  mmkv: 'MMKV v4',
  'async-storage': 'AsyncStorage v3',
};

const PKG_LABELS: Record<PkgManager, string> = {
  yarn: 'yarn',
  npm: 'npm',
  pnpm: 'pnpm',
};

const SWITCH_ITEMS: ReadonlyArray<{
  key: 'useMigrations' | 'useSyncTabs' | 'useDisallow' | 'useSuspense';
  label: string;
  description: string;
}> = [
  {
    key: 'useMigrations',
    label: 'Schema migrations',
    description: 'Include versioned envelope and migrate(persisted, fromVersion) hook.',
  },
  {
    key: 'useSyncTabs',
    label: 'Cross-tab sync',
    description: 'Listen to window storage events and apply updates across tabs.',
  },
  {
    key: 'useDisallow',
    label: 'Disallow transient fields',
    description: 'Strip draft or UI state before persistence and restore defaults on load.',
  },
  {
    key: 'useSuspense',
    label: 'React 19 Suspense',
    description: 'Await hydrationPromise via React use() inside a Suspense boundary.',
  },
];

function buildInstallCommand(cfg: ConfigValues): string {
  const packages = ['mst-persistent-store', 'mobx-state-tree'];

  if (cfg.platform !== 'core') {
    packages.push('react');
  }

  if (cfg.storage === 'indexeddb') {
    packages.push(
      cfg.platform === 'react-native'
        ? '@react-native-async-storage/async-storage'
        : 'localforage'
    );
  } else if (cfg.storage === 'mmkv') {
    packages.push('react-native-mmkv');
  } else if (cfg.storage === 'async-storage') {
    packages.push('@react-native-async-storage/async-storage');
  }

  const prefix =
    cfg.pkgManager === 'npm'
      ? 'npm install'
      : cfg.pkgManager === 'pnpm'
        ? 'pnpm add'
        : 'yarn add';

  return `${prefix} ${packages.join(' ')}`;
}

function formatImport(names: readonly string[], source: string): string[] {
  const single = `import { ${names.join(', ')} } from '${source}';`;
  if (single.length <= 72) {
    return [single];
  }
  return ['import {', ...names.map((name) => `  ${name},`), `} from '${source}';`];
}

function buildTypeScriptSnippet(cfg: ConfigValues): { filename: string; code: string } {
  const isNext = cfg.platform === 'nextjs';
  const isCore = cfg.platform === 'core';
  const isExpo = cfg.platform === 'expo';
  const coreEntry = isCore ? 'mst-persistent-store/core' : 'mst-persistent-store';
  const factoryName = isCore ? 'createPersistentStoreCore' : 'createPersistentStore';

  const lines: string[] = [];

  if (isNext) {
    lines.push("'use client';", '');
  }

  if (cfg.useSuspense && !isCore) {
    lines.push(...formatImport(['Suspense', 'use'], 'react'));
  }

  if (cfg.storage === 'indexeddb') {
    lines.push("import defaultStorage from 'mst-persistent-store/storage';");
  } else if (cfg.storage === 'mmkv') {
    lines.push(...formatImport(['createMMKV'], 'react-native-mmkv'));
  } else if (cfg.storage === 'async-storage') {
    if (isExpo) {
      lines.push("import AsyncStorage from '@react-native-async-storage/async-storage';");
    } else {
      lines.push(
        ...formatImport(['createAsyncStorage'], '@react-native-async-storage/async-storage')
      );
    }
  }

  lines.push(...formatImport(['types'], 'mobx-state-tree'));

  const rootImports = [factoryName];
  if (cfg.storage === 'web-local') {
    rootImports.push('createWebStorage');
  } else if (cfg.storage === 'mmkv' || cfg.storage === 'async-storage') {
    rootImports.push('createJsonStorage');
  }
  lines.push(...formatImport(rootImports, coreEntry));
  lines.push('');

  if (cfg.storage === 'mmkv') {
    lines.push("const mmkv = createMMKV({ id: 'app-storage' });");
    lines.push('const storage = createJsonStorage(() => ({');
    lines.push('  getItem: (key) => mmkv.getString(key) ?? null,');
    lines.push('  setItem: (key, value) => mmkv.set(key, value),');
    lines.push('  removeItem: (key) => {');
    lines.push('    mmkv.remove(key);');
    lines.push('  },');
    lines.push('}));');
    lines.push('');
  } else if (cfg.storage === 'async-storage') {
    if (isExpo) {
      lines.push('const storage = createJsonStorage(() => AsyncStorage);');
    } else {
      lines.push("const asyncStorage = createAsyncStorage('app-storage');");
      lines.push('const storage = createJsonStorage(() => asyncStorage);');
    }
    lines.push('');
  }

  lines.push('export const AppStore = types');
  lines.push("  .model('AppStore', {");
  lines.push('    count: types.optional(types.number, 0),');
  if (cfg.useDisallow) {
    lines.push('    transient: types.optional(');
    lines.push('      types.model({');
    lines.push("        draftNote: types.optional(types.string, ''),");
    lines.push('      }),');
    lines.push('      {}');
    lines.push('    ),');
  }
  lines.push('  })');
  lines.push('  .actions((self) => ({');
  lines.push('    increment() {');
  lines.push('      self.count += 1;');
  lines.push('    },');
  lines.push('  }));');
  lines.push('');

  const storageExpr =
    cfg.storage === 'web-local'
      ? "createWebStorage('local')"
      : cfg.storage === 'indexeddb'
        ? 'defaultStorage'
        : 'storage';

  const storageKey = isNext
    ? 'next-app-store'
    : isCore
      ? 'core-app-store'
      : isExpo
        ? 'expo-app-store'
        : cfg.platform === 'react-native'
          ? 'rn-app-store'
          : 'vite-app-store';

  const optionLines: string[] = [
    `  storage: ${storageExpr},`,
    `  storageKey: '${storageKey}',`,
  ];

  if (cfg.useDisallow) {
    optionLines.push("  disallowList: { transient: { draftNote: '' } },");
  }

  if (cfg.useSyncTabs) {
    optionLines.push('  syncTabs: true,');
    optionLines.push('  flushOnPageHide: true,');
  }

  if (cfg.useMigrations) {
    optionLines.push('  version: 2,');
    optionLines.push('  migrate: async (persisted, fromVersion) => {');
    optionLines.push('    const data = persisted as Record<string, unknown>;');
    optionLines.push('    if (fromVersion === 0) {');
    optionLines.push('      return {');
    optionLines.push('        ...data,');
    optionLines.push('        count: Number(data.count ?? 0),');
    optionLines.push('      };');
    optionLines.push('    }');
    optionLines.push('    return data;');
    optionLines.push('  },');
  }

  if (isCore) {
    lines.push('export const core = createPersistentStoreCore(AppStore, {');
    lines.push(...optionLines);
    lines.push('});');
    lines.push('');
    lines.push('const dispose = await core.start();');
    lines.push('core.store.increment();');
    lines.push('await core.flush();');
    lines.push('');
    lines.push('// Teardown in Vue onUnmounted() or service shutdown:');
    lines.push('dispose();');
    lines.push('core.stop();');
  } else {
    lines.push('export const [');
    lines.push('  PersistentStoreProvider,');
    lines.push('  usePersistentStore,');
    lines.push('  storeControl,');
    lines.push('] = createPersistentStore(AppStore, {');
    lines.push(...optionLines);
    lines.push('});');

    if (cfg.useSuspense) {
      lines.push('');
      lines.push('function HydratedCounter() {');
      lines.push('  use(storeControl.hydrationPromise);');
      lines.push('  const store = usePersistentStore();');
      lines.push('  return (');
      lines.push('    <button onClick={store.increment}>');
      lines.push('      Count: {store.count}');
      lines.push('    </button>');
      lines.push('  );');
      lines.push('}');
      lines.push('');
      lines.push('export function App() {');
      lines.push('  return (');
      lines.push('    <PersistentStoreProvider>');
      lines.push('      <Suspense fallback={<p>Restoring state...</p>}>');
      lines.push('        <HydratedCounter />');
      lines.push('      </Suspense>');
      lines.push('    </PersistentStoreProvider>');
      lines.push('  );');
      lines.push('}');
    }
  }

  const filename = isCore
    ? 'src/store.ts'
    : cfg.useSuspense
      ? isNext
        ? 'src/store/appStore.tsx'
        : 'src/store.tsx'
      : isNext
        ? 'src/store/appStore.ts'
        : 'src/store.ts';
  return { filename, code: lines.join('\n') };
}

function getCompatibilityNotes(cfg: ConfigValues): string[] {
  const notes: string[] = [];

  if (cfg.platform !== 'core') {
    notes.push(
      "React Compiler: when babel-plugin-react-compiler is enabled, add 'use no memo'; at the top of observer() components so MobX tracking is preserved."
    );
  }

  if (cfg.platform === 'expo' && cfg.storage === 'indexeddb') {
    notes.push(
      "Expo Web: mst-persistent-store/storage resolves to localforage on web. Select AsyncStorage v3 to use createJsonStorage(() => AsyncStorage) across iOS, Android, and Expo Web."
    );
  }

  if (cfg.platform === 'expo' && cfg.storage === 'async-storage') {
    notes.push(
      'Expo Web: createJsonStorage(() => AsyncStorage) shares one adapter across iOS, Android, and Expo Web without bundling localforage.'
    );
  }

  if ((cfg.platform === 'nextjs' || cfg.platform === 'vite') && (cfg.storage === 'mmkv' || cfg.storage === 'async-storage')) {
    notes.push(
      'Note: MMKV v4 and AsyncStorage v3 target React Native and Expo runtimes. For web apps, Web localStorage or IndexedDB is recommended.'
    );
  }

  if (cfg.platform === 'core' && cfg.useSuspense) {
    notes.push(
      'Note: React Suspense applies to React components; in Vue/Core, await core.start() or read core.hydrationPromise directly.'
    );
  }

  if ((cfg.platform === 'react-native' || cfg.platform === 'expo') && cfg.useSyncTabs) {
    notes.push(
      "Note: syncTabs listens to browser window 'storage' events and is active only in web/Expo Web environments."
    );
  }

  return notes;
}

function useCopyState() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const copyText = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }, []);

  return { copiedKey, copyText };
}

export const SetupConfigurator = observer(function SetupConfigurator() {
  const store = usePersistentStore();
  const cfg = store.configurator;
  const { copiedKey, copyText } = useCopyState();

  const currentValues: ConfigValues = {
    platform: cfg.platform,
    storage: cfg.storage,
    pkgManager: cfg.pkgManager,
    useMigrations: cfg.useMigrations,
    useSyncTabs: cfg.useSyncTabs,
    useDisallow: cfg.useDisallow,
    useSuspense: cfg.useSuspense,
  };

  const installCommand = buildInstallCommand(currentValues);
  const { filename, code } = buildTypeScriptSnippet(currentValues);
  const notes = getCompatibilityNotes(currentValues);

  const handlePlatformChange = (platform: Platform) => {
    const isNativePlatform = platform === 'react-native' || platform === 'expo';
    const isWebStorage = cfg.storage === 'web-local' || cfg.storage === 'indexeddb';
    const isNativeStorage = cfg.storage === 'mmkv' || cfg.storage === 'async-storage';

    if (isNativePlatform && isWebStorage) {
      store.setConfigurator({ platform, storage: 'async-storage' });
    } else if (!isNativePlatform && isNativeStorage) {
      store.setConfigurator({ platform, storage: 'web-local' });
    } else {
      store.setConfigurator({ platform });
    }
  };

  return (
    <>
      <style>{CONFIGURATOR_CSS}</style>
      <div className="sc-shell">
        <div className="sc-controls-panel">
          <div className="sc-group">
            <span id="sc-platform-label" className="sc-label">
              Platform
            </span>
            <div
              className="sc-segmented sc-segmented--platform"
              role="group"
              aria-labelledby="sc-platform-label"
            >
              {PLATFORM_OPTIONS.map((platform) => {
                const active = cfg.platform === platform;
                return (
                  <button
                    key={platform}
                    type="button"
                    className={`sc-segment${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => handlePlatformChange(platform)}
                  >
                    {PLATFORM_LABELS[platform]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sc-group">
            <span id="sc-storage-label" className="sc-label">
              Storage adapter
            </span>
            <div
              className="sc-segmented sc-segmented--storage"
              role="group"
              aria-labelledby="sc-storage-label"
            >
              {STORAGE_OPTIONS.map((storage) => {
                const active = cfg.storage === storage;
                return (
                  <button
                    key={storage}
                    type="button"
                    className={`sc-segment${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => store.setConfigurator({ storage })}
                  >
                    {STORAGE_LABELS[storage]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sc-group">
            <span id="sc-pkg-label" className="sc-label">
              Package manager
            </span>
            <div
              className="sc-segmented sc-segmented--pkg"
              role="group"
              aria-labelledby="sc-pkg-label"
            >
              {PKG_MANAGER_OPTIONS.map((pkgManager) => {
                const active = cfg.pkgManager === pkgManager;
                return (
                  <button
                    key={pkgManager}
                    type="button"
                    className={`sc-segment${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => store.setConfigurator({ pkgManager })}
                  >
                    {PKG_LABELS[pkgManager]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sc-switches" role="group" aria-label="Store capabilities">
            {SWITCH_ITEMS.map((item) => {
              const checked = cfg[item.key];
              return (
                <label key={item.key} className="sc-switch-row">
                  <span className="sc-switch-copy">
                    <span className="sc-switch-title">{item.label}</span>
                    <span className="sc-switch-desc">{item.description}</span>
                  </span>
                  <span className="sc-switch-control">
                    <input
                      type="checkbox"
                      role="switch"
                      className="sc-switch-input"
                      checked={checked}
                      onChange={(event) =>
                        store.setConfigurator({ [item.key]: event.target.checked })
                      }
                    />
                    <span className="sc-switch-track" aria-hidden="true">
                      <span className="sc-switch-thumb" />
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="sc-output-panel">
          <div className="sc-code-block">
            <div className="sc-code-bar">
              <span className="sc-code-label">Install v4.0.0</span>
              <button
                type="button"
                className="sc-copy-btn"
                onClick={() => void copyText('install', installCommand)}
                aria-label="Copy install command"
              >
                {copiedKey === 'install' ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="sc-pre sc-pre--single">
              <code>{installCommand}</code>
            </pre>
          </div>

          <div className="sc-code-block sc-code-block--grow">
            <div className="sc-code-bar">
              <span className="sc-code-label mono">{filename}</span>
              <button
                type="button"
                className="sc-copy-btn"
                onClick={() => void copyText('snippet', code)}
                aria-label="Copy TypeScript setup snippet"
              >
                {copiedKey === 'snippet' ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="sc-pre sc-pre--snippet">
              <code>{code}</code>
            </pre>
          </div>

          {notes.length > 0 && (
            <div className="sc-notes" aria-live="polite">
              {notes.map((note) => (
                <p key={note} className="sc-note">
                  {note}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
});

const CONFIGURATOR_CSS = `
.sc-shell {
  display: grid;
  grid-template-columns: minmax(340px, 460px) minmax(0, 1fr);
  gap: clamp(1.5rem, 3vw, 2.5rem);
  align-items: start;
}

.sc-controls-panel {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  padding: clamp(1.25rem, 2.5vw, 1.75rem);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background-color: var(--surface-panel);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.sc-group {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.sc-label {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text);
}

.sc-segmented {
  display: grid;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--bg-elevated);
  overflow: hidden;
}

.sc-segmented--platform {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}

.sc-segmented--platform .sc-segment:nth-child(-n + 3) {
  grid-column: span 2;
  border-bottom: 1px solid var(--border);
}

.sc-segmented--platform .sc-segment:nth-child(3) {
  border-right: 0;
}

.sc-segmented--platform .sc-segment:nth-child(n + 4) {
  grid-column: span 3;
}

.sc-segmented--storage {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.sc-segmented--storage .sc-segment:nth-child(-n + 2) {
  border-bottom: 1px solid var(--border);
}

.sc-segmented--storage .sc-segment:nth-child(2n) {
  border-right: 0;
}

.sc-segmented--pkg {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  max-width: 18rem;
}

.sc-segment {
  min-width: 0;
  padding: 0.56rem 0.72rem;
  border: 0;
  border-right: 1px solid var(--border);
  background-color: transparent;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 1.25;
  text-align: center;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-calm),
    color var(--duration-fast) var(--ease-calm);
}

.sc-segment:last-child {
  border-right: 0;
}

.sc-segment:hover {
  color: var(--text);
  background-color: var(--surface);
}

.sc-segment.is-active {
  background-color: var(--accent-soft);
  color: var(--accent-strong);
}

.sc-switches {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--border);
  padding-top: 0.5rem;
}

.sc-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding-block: 0.85rem;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
}

.sc-switch-row:last-child {
  border-bottom: 0;
  padding-bottom: 0.15rem;
}

.sc-switch-copy {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.sc-switch-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text);
}

.sc-switch-desc {
  font-size: var(--text-sm);
  color: var(--text-muted);
  line-height: 1.4;
}

.sc-switch-control {
  position: relative;
  flex-shrink: 0;
  width: 2.75rem;
  height: 1.55rem;
  display: inline-flex;
  align-items: center;
}

.sc-switch-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
  z-index: 2;
}

.sc-switch-track {
  width: 100%;
  height: 100%;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background-color: var(--bg);
  display: flex;
  align-items: center;
  padding: 2px;
  transition:
    background-color var(--duration-fast) var(--ease-calm),
    border-color var(--duration-fast) var(--ease-calm);
}

.sc-switch-thumb {
  width: 1.15rem;
  height: 1.15rem;
  border-radius: 999px;
  background-color: var(--text-muted);
  transform: translateX(0);
  transition:
    transform var(--duration-fast) var(--ease-calm),
    background-color var(--duration-fast) var(--ease-calm);
}

.sc-switch-input:checked + .sc-switch-track {
  background-color: var(--accent-soft);
  border-color: var(--accent-border);
}

.sc-switch-input:checked + .sc-switch-track .sc-switch-thumb {
  background-color: var(--accent);
  transform: translateX(1.18rem);
}

.sc-switch-input:focus-visible + .sc-switch-track {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.sc-output-panel {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.sc-code-block {
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background-color: var(--surface-code);
  overflow: hidden;
}

.sc-code-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.72rem 1.05rem;
  border-bottom: 1px solid var(--border);
  background-color: var(--surface);
}

.sc-code-label {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--text-muted);
}

.sc-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.36rem 0.72rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background-color: var(--surface-panel);
  color: var(--text);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-calm),
    border-color var(--duration-fast) var(--ease-calm),
    color var(--duration-fast) var(--ease-calm);
}

.sc-copy-btn:hover {
  background-color: var(--surface-strong);
  border-color: var(--accent-border);
}

.sc-pre {
  margin: 0;
  padding: 1.05rem 1.15rem;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 0.875rem;
  line-height: 1.62;
  color: var(--text);
  tab-size: 2;
}

.sc-pre--snippet {
  max-height: 31rem;
  overflow: auto;
  overscroll-behavior: contain;
}

.sc-notes {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  padding: 0.95rem 1.15rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background-color: var(--surface-panel);
}

.sc-note {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.5;
  color: var(--text-muted);
}

@media (max-width: 960px) {
  .sc-shell {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sc-segment,
  .sc-switch-track,
  .sc-switch-thumb,
  .sc-copy-btn {
    transition: none;
  }
}
`;

export default SetupConfigurator;
