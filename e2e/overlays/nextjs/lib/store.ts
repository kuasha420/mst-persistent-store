'use client';

import { makeAutoObservable } from 'mobx';
import { types } from 'mobx-state-tree';
import {
  createPersistentStore,
  createWebStorage,
  type HydrationErrorContext,
  type HydrationMeta,
} from 'mst-persistent-store';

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
  profile: { name: 'Guest', bio: 'Default bio' },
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

  reset() {
    this.onHydrateCount = 0;
    this.lastMeta = null;
    this.lastError = null;
    this.migratedFrom = null;
  }
}

export const telemetry = new HydrationTelemetry();

export function migrateToV2(persistedSnapshot: unknown, persistedVersion: number): unknown {
  telemetry.recordMigration(persistedVersion);
  const raw = (persistedSnapshot && typeof persistedSnapshot === 'object'
    ? persistedSnapshot
    : {}) as Record<string, unknown>;

  if (persistedVersion === 0) {
    const legacyProfile = (raw.profile && typeof raw.profile === 'object'
      ? raw.profile
      : {}) as Record<string, unknown>;
    const legacyNote = typeof raw.legacyNote === 'string' ? raw.legacyNote : 'migrated-from-v0';
    return {
      ...DEFAULT_INIT_SNAPSHOT,
      ...raw,
      profile: {
        name: typeof legacyProfile.name === 'string' ? legacyProfile.name : 'MigratedUser',
        bio: typeof legacyProfile.bio === 'string' ? legacyProfile.bio : legacyNote,
      },
      count: typeof raw.count === 'number' ? raw.count : 0,
    };
  }

  if (persistedVersion === 1) {
    return {
      ...DEFAULT_INIT_SNAPSHOT,
      ...raw,
    };
  }

  return raw;
}

export const STORAGE_KEY = 'mst-nextjs-v4-main';

export const [PersistentStoreProvider, usePersistentStore, storeControl] = createPersistentStore(
  RootStore,
  {
    storage: createWebStorage('local'),
    storageKey: STORAGE_KEY,
    init: DEFAULT_INIT_SNAPSHOT,
    disallowList: {
      ui: { drawerOpen: false, filterText: '' },
    },
    version: 2,
    migrate: migrateToV2,
    onHydrate: (_store, meta) => {
      telemetry.recordHydrate(meta);
    },
    onHydrationError: (error, context) => {
      telemetry.recordError(error, context);
    },
    clearStorageOnError: false,
    syncTabs: true,
    flushOnPageHide: true,
    writeDelay: 100,
    logging: false,
  }
);
