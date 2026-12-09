import { makeAutoObservable } from 'mobx';
import { types } from 'mobx-state-tree';
import {
  createPersistentStore,
  createWebStorage,
  type HydrationErrorContext,
  type HydrationMeta,
} from 'mst-persistent-store';
import defaultStorage from 'mst-persistent-store/storage';

export const ProfileModel = types
  .model('Profile', {
    name: types.string,
    bio: types.optional(types.string, ''),
  })
  .actions((self) => ({
    setName(name: string) {
      self.name = name;
    },
    setBio(bio: string) {
      self.bio = bio;
    },
  }));

export const ItemModel = types.model('Item', {
  id: types.identifier,
  title: types.string,
  createdAt: types.Date,
});

export const UiModel = types
  .model('Ui', {
    drawerOpen: types.optional(types.boolean, false),
    filterText: types.optional(types.string, ''),
  })
  .actions((self) => ({
    toggleDrawer() {
      self.drawerOpen = !self.drawerOpen;
    },
    setFilterText(text: string) {
      self.filterText = text;
    },
  }));

export const RootStore = types
  .model('RootStore', {
    theme: types.optional(types.enumeration('Theme', ['light', 'dark', 'system']), 'light'),
    profile: ProfileModel,
    items: types.optional(types.array(ItemModel), []),
    flags: types.optional(types.map(types.boolean), {}),
    count: types.optional(types.number, 0),
    nickname: types.maybeNull(types.string),
    selectedItem: types.maybeNull(types.reference(ItemModel)),
    lastUpdated: types.optional(types.Date, () => new Date(1700000000000)),
    ui: types.optional(UiModel, { drawerOpen: false, filterText: '' }),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
      self.lastUpdated = new Date(1700000000000 + self.count * 1000);
    },
    setTheme(theme: 'light' | 'dark' | 'system') {
      self.theme = theme;
    },
    setNickname(nickname: string | null) {
      self.nickname = nickname;
    },
    toggleFlag(key: string) {
      const current = self.flags.get(key) ?? false;
      self.flags.set(key, !current);
    },
    addItem(id: string, title: string) {
      self.items.push({ id, title, createdAt: 1700000000000 });
    },
    selectItem(id: string | null) {
      if (id === null) {
        self.selectedItem = null;
      } else {
        const found = self.items.find((item) => item.id === id);
        if (found) {
          self.selectedItem = found;
        }
      }
    },
  }));

export const DEFAULT_INIT_SNAPSHOT = {
  theme: 'light' as const,
  profile: { name: 'ViteGuest', bio: 'Default bio' },
  items: [{ id: 'item-1', title: 'First Item', createdAt: 1700000000000 }],
  flags: { 'feature/beta': true, 'user~mode': false },
  count: 0,
  nickname: null,
  selectedItem: 'item-1',
  lastUpdated: 1700000000000,
  ui: { drawerOpen: false, filterText: '' },
};

class HydrationTelemetry {
  onHydrateCount = 0;
  lastMeta: HydrationMeta | null = null;
  lastError: { phase: string; storageKey: string; message: string } | null = null;
  migratedFrom: number | null = null;

  constructor() {
    makeAutoObservable(this);
  }

  recordHydrate(meta: HydrationMeta) {
    this.onHydrateCount += 1;
    this.lastMeta = { ...meta };
  }

  recordError(error: unknown, context: HydrationErrorContext) {
    this.lastError = {
      phase: context.phase,
      storageKey: context.storageKey,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  recordMigration(fromVersion: number) {
    this.migratedFrom = fromVersion;
  }
}

export const localTelemetry = new HydrationTelemetry();
export const idbTelemetry = new HydrationTelemetry();

export function migrateToV4(persistedSnapshot: unknown, persistedVersion: number): unknown {
  localTelemetry.recordMigration(persistedVersion);
  const raw = (persistedSnapshot && typeof persistedSnapshot === 'object'
    ? persistedSnapshot
    : {}) as Record<string, unknown>;

  if (persistedVersion <= 3) {
    const legacyProfile = (raw.profile && typeof raw.profile === 'object'
      ? raw.profile
      : {}) as Record<string, unknown>;
    const legacyNote = typeof raw.legacyNote === 'string' ? raw.legacyNote : `migrated-v${persistedVersion}-to-v4`;
    return {
      ...DEFAULT_INIT_SNAPSHOT,
      ...raw,
      profile: {
        name: typeof legacyProfile.name === 'string' ? legacyProfile.name : 'MigratedViteUser',
        bio: typeof legacyProfile.bio === 'string' ? legacyProfile.bio : legacyNote,
      },
      count: typeof raw.count === 'number' ? raw.count : 0,
    };
  }

  return raw;
}

export const LOCAL_STORAGE_KEY = 'mst-vite-v4-main';
export const IDB_STORAGE_KEY = 'mst-vite-v4-idb';

export const [LocalStoreProvider, useLocalStore, localControl] = createPersistentStore(RootStore, {
  storage: createWebStorage('local'),
  storageKey: LOCAL_STORAGE_KEY,
  init: DEFAULT_INIT_SNAPSHOT,
  disallowList: {
    ui: { drawerOpen: false, filterText: '' },
  },
  version: 4,
  migrate: migrateToV4,
  onHydrate: (_store, meta) => {
    localTelemetry.recordHydrate(meta);
  },
  onHydrationError: (error, context) => {
    localTelemetry.recordError(error, context);
  },
  clearStorageOnError: false,
  syncTabs: true,
  flushOnPageHide: true,
  writeDelay: 100,
  logging: false,
});

export const [IdbStoreProvider, useIdbStore, idbControl] = createPersistentStore(RootStore, {
  storage: defaultStorage,
  storageKey: IDB_STORAGE_KEY,
  init: DEFAULT_INIT_SNAPSHOT,
  disallowList: {
    ui: { drawerOpen: false, filterText: '' },
  },
  version: 4,
  onHydrate: (_store, meta) => {
    idbTelemetry.recordHydrate(meta);
  },
  onHydrationError: (error, context) => {
    idbTelemetry.recordError(error, context);
  },
  clearStorageOnError: false,
  writeDelay: 100,
  logging: false,
});
