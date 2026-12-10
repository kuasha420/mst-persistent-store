import { createPersistentStore, createWebStorage } from 'mst-persistent-store';
import type { HydrationStatusSnapshot, StorageOptions } from 'mst-persistent-store';
import { getSnapshot, tryReference, types } from 'mobx-state-tree';
import type { Instance, SnapshotIn } from 'mobx-state-tree';
import { useSyncExternalStore } from 'react';

/* -------------------------------------------------------------------------- */
/* Constants and option lists                                                 */
/* -------------------------------------------------------------------------- */

export const STORAGE_KEY = 'mst-persistent-store-v4-site';
export const SCHEMA_VERSION = 2;
/** Envelope key written by mst-persistent-store when `version` is set. */
export const VERSION_ENVELOPE_KEY = '__mstPersistentStoreVersion';

export const NODE_KINDS = ['persisted', 'derived', 'migrated'] as const;
export const THEMES = ['dark', 'light'] as const;
export const PLATFORM_OPTIONS = ['nextjs', 'vite', 'react-native', 'expo', 'core'] as const;
export const STORAGE_OPTIONS = ['web-local', 'indexeddb', 'mmkv', 'async-storage'] as const;
export const PKG_MANAGER_OPTIONS = ['yarn', 'npm', 'pnpm'] as const;

export type NodeKind = (typeof NODE_KINDS)[number];
export type Theme = (typeof THEMES)[number];
export type Platform = (typeof PLATFORM_OPTIONS)[number];
export type StorageKind = (typeof STORAGE_OPTIONS)[number];
export type PkgManager = (typeof PKG_MANAGER_OPTIONS)[number];

export const MIN_WEIGHT = 0.4;
export const MAX_WEIGHT = 2;

/* -------------------------------------------------------------------------- */
/* Models                                                                     */
/* -------------------------------------------------------------------------- */

export const TreeNodeModel = types.model('TreeNode', {
  id: types.identifier,
  label: types.string,
  kind: types.enumeration('NodeKind', [...NODE_KINDS]),
  weight: types.number,
});

export type TreeNode = Instance<typeof TreeNodeModel>;
export type TreeNodeSnapshot = SnapshotIn<typeof TreeNodeModel>;
export type TreeNodePatch = Partial<Omit<TreeNodeSnapshot, 'id'>>;

export const ConfiguratorModel = types.model('Configurator', {
  platform: types.optional(types.enumeration('Platform', [...PLATFORM_OPTIONS]), 'vite'),
  storage: types.optional(types.enumeration('StorageKind', [...STORAGE_OPTIONS]), 'web-local'),
  useMigrations: types.optional(types.boolean, true),
  useSyncTabs: types.optional(types.boolean, true),
  useDisallow: types.optional(types.boolean, true),
  useSuspense: types.optional(types.boolean, false),
  pkgManager: types.optional(types.enumeration('PkgManager', [...PKG_MANAGER_OPTIONS]), 'yarn'),
});

export type ConfiguratorSnapshot = SnapshotIn<typeof ConfiguratorModel>;
export type ConfiguratorPatch = Partial<ConfiguratorSnapshot>;

export const TransientModel = types.model('Transient', {
  scratchNote: types.optional(types.string, ''),
});

const clampWeight = (weight: number) =>
  Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, Number.isFinite(weight) ? weight : 1));

const createNodeId = () =>
  `node-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export const createDefaultNodes = (): TreeNodeSnapshot[] => [
  { id: 'node-profile', label: 'User profile', kind: 'persisted', weight: 1.4 },
  { id: 'node-cart', label: 'Cart items', kind: 'persisted', weight: 1.1 },
  { id: 'node-total', label: 'Cart total', kind: 'derived', weight: 0.8 },
  { id: 'node-prefs', label: 'Legacy preferences', kind: 'migrated', weight: 1 },
];

export const SiteStore = types
  .model('SiteStore', {
    theme: types.optional(types.enumeration('Theme', [...THEMES]), 'dark'),
    nodes: types.array(TreeNodeModel),
    selectedNodeId: types.maybeNull(types.reference(TreeNodeModel)),
    configurator: types.optional(ConfiguratorModel, {}),
    transient: types.optional(TransientModel, {}),
  })
  .views((self) => ({
    /** Dangling-safe access to the selected node. */
    get selectedNode(): TreeNode | null {
      return tryReference(() => self.selectedNodeId) ?? null;
    },
    get selectedId(): string | null {
      return tryReference(() => self.selectedNodeId)?.id ?? null;
    },
    /** Plain array for renderers such as the Three.js stage. */
    get nodeList(): TreeNodeSnapshot[] {
      return self.nodes.map((node) => ({ ...getSnapshot(node) }));
    },
  }))
  .actions((self) => ({
    setTheme(theme: Theme) {
      self.theme = theme;
    },
    toggleTheme() {
      self.theme = self.theme === 'dark' ? 'light' : 'dark';
    },
    addNode(label: string, kind: NodeKind = 'persisted') {
      const node = TreeNodeModel.create({
        id: createNodeId(),
        label: label.trim() || 'Untitled node',
        kind,
        weight: Math.round((0.7 + Math.random() * 0.8) * 10) / 10,
      });
      self.nodes.push(node);
      self.selectedNodeId = self.nodes[self.nodes.length - 1];
      return node.id;
    },
    removeNode(id: string) {
      const index = self.nodes.findIndex((node) => node.id === id);
      if (index === -1) return;
      const selected = tryReference(() => self.selectedNodeId);
      if (!selected || selected.id === id) {
        self.selectedNodeId = null;
      }
      self.nodes.splice(index, 1);
    },
    selectNode(id: string | null) {
      self.selectedNodeId = id === null ? null : (self.nodes.find((node) => node.id === id) ?? null);
    },
    updateNode(id: string, patch: TreeNodePatch) {
      const node = self.nodes.find((item) => item.id === id);
      if (!node) return;
      if (patch.label !== undefined) node.label = patch.label;
      if (patch.kind !== undefined) node.kind = patch.kind;
      if (patch.weight !== undefined) node.weight = clampWeight(patch.weight);
    },
    resetDefaults() {
      self.selectedNodeId = null;
      self.nodes.replace(createDefaultNodes().map((node) => TreeNodeModel.create(node)));
      self.selectedNodeId = self.nodes[0] ?? null;
    },
    setConfigurator(patch: ConfiguratorPatch) {
      const target = self.configurator as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined) {
          target[key] = value;
        }
      }
    },
    setScratchNote(note: string) {
      self.transient.scratchNote = note;
    },
  }));

export type SiteStoreInstance = Instance<typeof SiteStore>;
export type SiteStoreSnapshot = SnapshotIn<typeof SiteStore>;

/* -------------------------------------------------------------------------- */
/* Hydration log (tiny external store)                                        */
/* -------------------------------------------------------------------------- */

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export interface HydrationLogEntry {
  id: number;
  time: number;
  level: LogLevel;
  message: string;
  detail?: string;
}

const LOG_LIMIT = 40;
let logEntries: readonly HydrationLogEntry[] = [];
let logSeq = 0;
const logListeners = new Set<() => void>();

export const pushLog = (level: LogLevel, message: string, detail?: string) => {
  logSeq += 1;
  logEntries = [{ id: logSeq, time: Date.now(), level, message, detail }, ...logEntries].slice(
    0,
    LOG_LIMIT
  );
  logListeners.forEach((listener) => listener());
};

export const clearHydrationLog = () => {
  logEntries = [];
  logListeners.forEach((listener) => listener());
};

const subscribeLog = (listener: () => void) => {
  logListeners.add(listener);
  return () => {
    logListeners.delete(listener);
  };
};

/** Newest-first list of hydration, migration, and storage events. */
export const useHydrationLog = (): readonly HydrationLogEntry[] =>
  useSyncExternalStore(
    subscribeLog,
    () => logEntries,
    () => logEntries
  );

/* -------------------------------------------------------------------------- */
/* Storage pulse: increments on every hydrate and every write                 */
/* -------------------------------------------------------------------------- */

export type StoragePulseDirection = 'write' | 'hydrate' | 'partial';

export interface StoragePulseEvent {
  count: number;
  direction: StoragePulseDirection;
}

const SERVER_PULSE_EVENT: StoragePulseEvent = { count: 0, direction: 'hydrate' };
let pulseEvent: StoragePulseEvent = { count: 0, direction: 'hydrate' };
let lastWriteAt: number | null = null;
const pulseListeners = new Set<() => void>();

const onWindowStorage = (event: StorageEvent) => {
  if (event.key === STORAGE_KEY || event.key === null) {
    bumpPulse('write', true);
  }
};

const bumpPulse = (direction: StoragePulseDirection, isWrite: boolean) => {
  pulseEvent = { count: pulseEvent.count + 1, direction };
  if (isWrite) lastWriteAt = Date.now();
  pulseListeners.forEach((listener) => listener());
};

const subscribePulse = (listener: () => void) => {
  const shouldAttach = pulseListeners.size === 0;
  pulseListeners.add(listener);
  if (shouldAttach && typeof window !== 'undefined') {
    window.addEventListener('storage', onWindowStorage);
  }
  return () => {
    const removed = pulseListeners.delete(listener);
    if (removed && pulseListeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onWindowStorage);
    }
  };
};

/**
 * Counter that increments whenever the store hydrates or storage is written.
 * Feed it to `StateTreeCanvas` as `hydrationPulse`.
 */
export const useStoragePulse = (): number =>
  useSyncExternalStore(
    subscribePulse,
    () => pulseEvent.count,
    () => 0
  );

/**
 * Latest storage pulse event including count and directional kind
 * (`'write'`, `'hydrate'`, or `'partial'`) for directional canvas animations.
 */
export const useStoragePulseEvent = (): StoragePulseEvent =>
  useSyncExternalStore(
    subscribePulse,
    () => pulseEvent,
    () => SERVER_PULSE_EVENT
  );

export const getLastWriteAt = () => lastWriteAt;

/** Raw persisted string currently in localStorage (re-read on every pulse). */
export const readRawStorage = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

/** Raw persisted string, reactive to writes, clears, injections, and other tabs. */
export const useRawStorage = (): string | null => {
  useStoragePulse();
  return readRawStorage();
};

/* -------------------------------------------------------------------------- */
/* Observed web storage: the real createWebStorage, with write notifications   */
/* -------------------------------------------------------------------------- */

const webStorage = createWebStorage('local');

const observedStorage: StorageOptions = {
  getItem: (key) => webStorage.getItem(key),
  setItem: async (key, value) => {
    await webStorage.setItem(key, value);
    bumpPulse('write', true);
  },
  removeItem: async (key) => {
    await webStorage.removeItem(key);
    bumpPulse('write', true);
  },
};

/* -------------------------------------------------------------------------- */
/* Migrations                                                                 */
/* -------------------------------------------------------------------------- */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asKind = (value: unknown, fallback: NodeKind): NodeKind =>
  typeof value === 'string' && (NODE_KINDS as readonly string[]).includes(value)
    ? (value as NodeKind)
    : fallback;

/**
 * v0: unversioned v3-era snapshot.
 *   { darkMode: boolean, tree: [{ key, name, size }], selected?: string }
 * v1: first versioned shape, nodes without `kind`.
 *   { theme, nodes: [{ id, label, weight }], selectedNodeId, configurator }
 * v2: current shape (adds `kind` and `transient`).
 */
const migrateSnapshot = (persisted: unknown, fromVersion: number): unknown => {
  let data: unknown = persisted;
  let version = fromVersion;

  if (version < 1) {
    const legacy = isRecord(data) ? data : {};
    const tree = Array.isArray(legacy.tree) ? legacy.tree : [];
    data = {
      theme: legacy.darkMode === false ? 'light' : 'dark',
      nodes: tree.filter(isRecord).map((item, index) => ({
        id: typeof item.key === 'string' ? item.key : `legacy-${index}`,
        label: typeof item.name === 'string' ? item.name : `Legacy node ${index + 1}`,
        weight: typeof item.size === 'number' ? item.size / 10 : 1,
      })),
      selectedNodeId: typeof legacy.selected === 'string' ? legacy.selected : null,
    };
    version = 1;
    pushLog('info', 'Migrated v0 to v1', 'Mapped darkMode, tree[].key/name/size to v1 fields');
  }

  if (version < 2) {
    const v1 = isRecord(data) ? data : {};
    const nodes = Array.isArray(v1.nodes) ? v1.nodes : [];
    data = {
      ...v1,
      nodes: nodes.filter(isRecord).map((node) => ({
        ...node,
        kind: asKind(node.kind, 'migrated'),
        weight:
          typeof node.weight === 'number' ? clampWeight(node.weight) : (node.weight as unknown),
      })),
    };
    version = 2;
    pushLog('info', 'Migrated v1 to v2', 'Added kind = "migrated" to every node');
  }

  return data;
};

/* -------------------------------------------------------------------------- */
/* Persistent store                                                           */
/* -------------------------------------------------------------------------- */

const formatError = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

export const [PersistentStoreProvider, usePersistentStore, siteControl] = createPersistentStore(
  SiteStore,
  {
    storage: observedStorage,
    storageKey: STORAGE_KEY,
    init: {
      theme: 'dark',
      nodes: createDefaultNodes(),
      selectedNodeId: 'node-profile',
      configurator: {},
      transient: { scratchNote: '' },
    },
    version: SCHEMA_VERSION,
    migrate: migrateSnapshot,
    disallowList: { transient: { scratchNote: '' } },
    writeDelay: 350,
    syncTabs: true,
    flushOnPageHide: true,
    logging: false,
    devtool: false,
    clearStorageOnError: false,
    onHydrate: (_store, meta) => {
      const version =
        meta.persistedVersion === undefined ? 'no stored data' : `from v${meta.persistedVersion}`;
      if (meta.isPartial) {
        pushLog('warn', `Partial hydration ${version}`, 'Invalid fields were dropped or reset');
        bumpPulse('partial', false);
      } else {
        pushLog('success', `Hydrated ${version}`);
        bumpPulse('hydrate', false);
      }
    },
    onHydrationError: (error, context) => {
      pushLog('error', `Hydration failed in ${context.phase} phase`, formatError(error));
      bumpPulse('hydrate', false);
    },
  }
);

export const useHydrationStatus = (): HydrationStatusSnapshot => siteControl.useHydrationStatus();

/* -------------------------------------------------------------------------- */
/* Scenario injection                                                         */
/* -------------------------------------------------------------------------- */

export type ScenarioMode = 'clean' | 'corrupt' | 'legacy-v3' | 'broken-json';

export const SCENARIOS: readonly { mode: ScenarioMode; label: string; description: string }[] = [
  {
    mode: 'clean',
    label: 'Clean v2',
    description: 'A valid v2 envelope. Hydrates fully with no migration.',
  },
  {
    mode: 'corrupt',
    label: 'Corrupt + dangling ref',
    description:
      'Bad enum, string weight, and a selection pointing at a missing node. Partial hydration keeps the valid parts.',
  },
  {
    mode: 'legacy-v3',
    label: 'Legacy v3 unversioned',
    description: 'A raw v3-era snapshot with no envelope. Runs migrate from v0 to v2.',
  },
  {
    mode: 'broken-json',
    label: 'Broken JSON',
    description: 'Truncated text. Reading fails and the current state is kept.',
  },
];

const envelope = (snapshot: unknown) => ({ [VERSION_ENVELOPE_KEY]: SCHEMA_VERSION, snapshot });

const scenarioPayload = (mode: ScenarioMode): string => {
  switch (mode) {
    case 'clean':
      return JSON.stringify(
        envelope({
          theme: siteControl.store.theme,
          nodes: [
            { id: 'node-session', label: 'Session token', kind: 'persisted', weight: 1.2 },
            { id: 'node-filters', label: 'Search filters', kind: 'persisted', weight: 0.9 },
            { id: 'node-count', label: 'Result count', kind: 'derived', weight: 0.7 },
          ],
          selectedNodeId: 'node-filters',
          configurator: getSnapshot(siteControl.store.configurator),
          transient: {},
        })
      );
    case 'corrupt':
      return JSON.stringify(
        envelope({
          theme: siteControl.store.theme,
          nodes: [
            { id: 'node-ok', label: 'Valid node', kind: 'persisted', weight: 1.3 },
            { id: 'node-bad-kind', label: 'Unknown kind', kind: 'quantum', weight: 1 },
            { id: 'node-bad-weight', label: 'String weight', kind: 'derived', weight: 'heavy' },
            { id: 'node-also-ok', label: 'Another valid node', kind: 'migrated', weight: 0.8 },
          ],
          selectedNodeId: 'node-that-does-not-exist',
          configurator: { ...getSnapshot(siteControl.store.configurator), platform: 'windows95' },
          transient: {},
        })
      );
    case 'legacy-v3':
      return JSON.stringify({
        darkMode: siteControl.store.theme === 'dark',
        tree: [
          { key: 'legacy-account', name: 'Account', size: 14 },
          { key: 'legacy-orders', name: 'Order history', size: 11 },
          { key: 'legacy-flags', name: 'Feature flags', size: 7 },
        ],
        selected: 'legacy-orders',
      });
    case 'broken-json':
      return `{"${VERSION_ENVELOPE_KEY}":${SCHEMA_VERSION},"snapshot":{"nodes":[{"id":"node-cut","label":"Trunc`;
  }
};

/**
 * Write a scenario payload straight into localStorage, then rehydrate the live store from it.
 * Pending debounced writes are flushed first so they cannot overwrite the injected payload.
 */
export const injectScenario = async (mode: ScenarioMode): Promise<void> => {
  await siteControl.flush();
  const label = SCENARIOS.find((scenario) => scenario.mode === mode)?.label ?? mode;
  try {
    window.localStorage.setItem(STORAGE_KEY, scenarioPayload(mode));
  } catch (error) {
    pushLog('error', `Could not write scenario "${label}"`, formatError(error));
    return;
  }
  bumpPulse('write', true);
  pushLog('info', `Injected scenario: ${label}`);
  await siteControl.rehydrate();
};

export const rehydrateFromStorage = async () => {
  pushLog('info', 'Rehydrate requested');
  await siteControl.rehydrate();
};

export const flushToStorage = async () => {
  await siteControl.flush();
  pushLog('info', 'Flushed pending write');
  bumpPulse('write', false);
};

export const clearPersistedStorage = async () => {
  await siteControl.clearStorage();
  pushLog('info', 'Cleared stored entry', 'The next change writes a fresh snapshot');
  bumpPulse('write', true);
};
