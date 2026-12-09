import { types, type Instance, type SnapshotIn } from 'mobx-state-tree';
import {
  createWebStorage,
  type CreatePersistentStoreOptions,
  type HydrationErrorContext,
  type HydrationMeta,
} from 'mst-persistent-store/core';

export const TaskModel = types.model('Task', {
  id: types.identifier,
  title: types.string,
  done: types.optional(types.boolean, false),
  dueDate: types.maybeNull(types.Date),
});

export const SettingsModel = types.model('Settings', {
  theme: types.optional(types.enumeration('ThemeMode', ['light', 'dark', 'system']), 'system'),
  compactMode: types.optional(types.boolean, false),
});

export const UiStateModel = types.model('UiState', {
  drawerOpen: types.optional(types.boolean, false),
  searchQuery: types.optional(types.string, ''),
  transientNotice: types.maybeNull(types.string),
});

export const AppStoreModel = types
  .model('AppStore', {
    workspaceName: types.optional(types.string, 'Vue + MobX Workspace'),
    lastUpdatedAt: types.optional(types.Date, () => new Date('2026-01-01T00:00:00.000Z')),
    settings: types.optional(SettingsModel, {}),
    tasks: types.optional(types.array(TaskModel), []),
    labels: types.optional(types.map(types.string), {}),
    selectedTask: types.maybeNull(types.reference(TaskModel)),
    migratedFromVersion: types.maybeNull(types.number),
    ui: types.optional(UiStateModel, {}),
  })
  .actions((self) => ({
    setWorkspaceName(name: string) {
      self.workspaceName = name;
      self.lastUpdatedAt = new Date();
    },
    setTheme(theme: 'light' | 'dark' | 'system') {
      self.settings.theme = theme;
      self.lastUpdatedAt = new Date();
    },
    toggleCompactMode() {
      self.settings.compactMode = !self.settings.compactMode;
      self.lastUpdatedAt = new Date();
    },
    addTask(id: string, title: string, dueDate: Date | null = null) {
      self.tasks.push({ id, title, done: false, dueDate });
      self.lastUpdatedAt = new Date();
    },
    toggleTask(id: string) {
      const task = self.tasks.find((t) => t.id === id);
      if (task) {
        task.done = !task.done;
        self.lastUpdatedAt = new Date();
      }
    },
    selectTask(id: string | null) {
      if (id === null) {
        self.selectedTask = null;
      } else {
        const task = self.tasks.find((t) => t.id === id);
        if (task) {
          self.selectedTask = task;
        }
      }
      self.lastUpdatedAt = new Date();
    },
    setLabel(key: string, value: string) {
      self.labels.set(key, value);
      self.lastUpdatedAt = new Date();
    },
    removeLabel(key: string) {
      self.labels.delete(key);
      self.lastUpdatedAt = new Date();
    },
    setUiDrawer(open: boolean) {
      self.ui.drawerOpen = open;
    },
    setSearchQuery(query: string) {
      self.ui.searchQuery = query;
    },
    setTransientNotice(notice: string | null) {
      self.ui.transientNotice = notice;
    },
  }));

export type AppStoreInstance = Instance<typeof AppStoreModel>;
export type AppStoreSnapshotIn = SnapshotIn<typeof AppStoreModel>;

export const STORAGE_KEY = 'vue-mobx-persistent-store-v2';

export interface AppStoreCallbacks {
  onHydrate?: (store: AppStoreInstance, meta: HydrationMeta) => void;
  onHydrationError?: (error: unknown, context: HydrationErrorContext) => void;
}

export function createAppStoreOptions(
  callbacks: AppStoreCallbacks = {}
): CreatePersistentStoreOptions<typeof AppStoreModel> {
  return {
    storage: createWebStorage('local'),
    storageKey: STORAGE_KEY,
    writeDelay: 250,
    version: 2,
    syncTabs: true,
    flushOnPageHide: true,
    clearStorageOnError: false,
    partialHydration: true,
    init: {
      workspaceName: 'Vue + MobX Workspace',
      lastUpdatedAt: new Date('2026-01-01T00:00:00.000Z'),
      settings: { theme: 'system', compactMode: false },
      tasks: [
        {
          id: 'task-1',
          title: 'Verify mst-persistent-store/core in Vue 3',
          done: false,
          dueDate: new Date('2026-12-31T12:00:00.000Z'),
        },
      ],
      labels: {
        'scope/feature~v1': 'core-runtime',
        'env/prod~eu': 'active',
      },
      selectedTask: 'task-1',
      migratedFromVersion: null,
      ui: {
        drawerOpen: false,
        searchQuery: '',
        transientNotice: null,
      },
    },
    disallowList: {
      ui: {
        drawerOpen: false,
        searchQuery: '',
        transientNotice: null,
      },
    },
    migrate: (persistedSnapshot: unknown, persistedVersion: number) => {
      const raw = (persistedSnapshot && typeof persistedSnapshot === 'object'
        ? persistedSnapshot
        : {}) as Record<string, unknown>;

      if (persistedVersion === 0) {
        const legacySettings = (raw.settings && typeof raw.settings === 'object'
          ? raw.settings
          : {}) as Record<string, unknown>;
        const legacyTheme = legacySettings.theme;
        const mappedTheme =
          legacyTheme === 'light' || legacyTheme === 'dark' || legacyTheme === 'system'
            ? legacyTheme
            : 'system';

        return {
          workspaceName:
            typeof raw.legacyTitle === 'string'
              ? raw.legacyTitle
              : typeof raw.workspaceName === 'string'
                ? raw.workspaceName
                : 'Migrated Workspace',
          lastUpdatedAt:
            typeof raw.lastUpdatedAt === 'number' || typeof raw.lastUpdatedAt === 'string'
              ? raw.lastUpdatedAt
              : Date.now(),
          settings: {
            theme: mappedTheme,
            compactMode: Boolean(legacySettings.compactMode),
          },
          tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
          labels:
            raw.labels && typeof raw.labels === 'object'
              ? raw.labels
              : { 'migrated/v0~v2': 'true' },
          selectedTask: typeof raw.selectedTask === 'string' ? raw.selectedTask : null,
          migratedFromVersion: 0,
        };
      }

      return raw;
    },
    onHydrate: callbacks.onHydrate,
    onHydrationError: callbacks.onHydrationError,
  };
}
