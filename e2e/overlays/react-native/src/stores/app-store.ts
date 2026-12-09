import { types, type Instance, type SnapshotIn } from 'mobx-state-tree';
import {
  createPersistentStore,
  type CreatePersistentStoreOptions,
  type StorageOptions,
} from 'mst-persistent-store';

export const TaskModel = types.model('Task', {
  id: types.identifier,
  title: types.string,
  completed: types.optional(types.boolean, false),
});

export const ProfileModel = types.model('Profile', {
  displayName: types.string,
  bio: types.maybeNull(types.string),
  lastLoginAt: types.Date,
});

export const AppStoreModel = types
  .model('AppStore', {
    theme: types.enumeration('Theme', ['light', 'dark', 'system']),
    profile: ProfileModel,
    tasks: types.array(TaskModel),
    selectedTask: types.maybeNull(types.reference(TaskModel)),
    featuredTask: types.optional(types.reference(TaskModel), 't1'),
    counters: types.map(types.number),
    nickname: types.optional(types.string, 'guest'),
    transientDraft: types.optional(types.string, ''),
    secretToken: types.optional(types.string, ''),
  })
  .actions((self) => ({
    setTheme(theme: 'light' | 'dark' | 'system') {
      self.theme = theme;
    },
    setNickname(nickname: string) {
      self.nickname = nickname;
    },
    setTransientDraft(draft: string) {
      self.transientDraft = draft;
    },
    setSecretToken(token: string) {
      self.secretToken = token;
    },
    addTask(id: string, title: string) {
      self.tasks.push({ id, title, completed: false });
    },
    selectTask(id: string | null) {
      if (id === null) {
        self.selectedTask = null;
        return;
      }
      const found = self.tasks.find((t) => t.id === id);
      if (found) {
        self.selectedTask = found;
      }
    },
    setCounter(key: string, value: number) {
      self.counters.set(key, value);
    },
    setBio(bio: string | null) {
      self.profile.bio = bio;
    },
  }));

export type AppStoreInstance = Instance<typeof AppStoreModel>;
export type AppStoreSnapshotIn = SnapshotIn<typeof AppStoreModel>;

export const INITIAL_APP_SNAPSHOT: AppStoreSnapshotIn = {
  theme: 'system',
  profile: {
    displayName: 'Greenfield User',
    bio: null,
    lastLoginAt: 1700000000000,
  },
  tasks: [{ id: 't1', title: 'Initial Task', completed: false }],
  selectedTask: 't1',
  featuredTask: 't1',
  counters: {
    'folder/sub~item': 1,
    'a/b~c': 2,
  },
  nickname: 'guest',
  transientDraft: '',
  secretToken: '',
};

export const STORE_VERSION = 2;

export function migrateAppSnapshot(
  snapshot: unknown,
  fromVersion: number,
): AppStoreSnapshotIn {
  const raw = (snapshot ?? {}) as Record<string, unknown>;
  if (fromVersion === 0) {
    const legacyName =
      typeof raw.userName === 'string' ? raw.userName : 'Migrated User';
    return {
      ...INITIAL_APP_SNAPSHOT,
      theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : 'system',
      profile: {
        displayName: legacyName,
        bio: typeof raw.bio === 'string' ? raw.bio : null,
        lastLoginAt:
          typeof raw.lastLoginAt === 'number'
            ? raw.lastLoginAt
            : INITIAL_APP_SNAPSHOT.profile.lastLoginAt,
      },
      nickname: typeof raw.nickname === 'string' ? raw.nickname : 'migrated-v0',
      counters:
        raw.counters && typeof raw.counters === 'object'
          ? (raw.counters as Record<string, number>)
          : { 'folder/sub~item': 10, 'a/b~c': 20 },
    };
  }
  if (fromVersion === 1) {
    return {
      ...INITIAL_APP_SNAPSHOT,
      ...(raw as Partial<AppStoreSnapshotIn>),
    };
  }
  return raw as AppStoreSnapshotIn;
}

export function createAppPersistentStore(
  storage: StorageOptions,
  overrides: Partial<CreatePersistentStoreOptions<typeof AppStoreModel>> = {},
) {
  return createPersistentStore(AppStoreModel, {
    storage,
    storageKey: 'rn-app-store',
    init: INITIAL_APP_SNAPSHOT,
    disallowList: {
      transientDraft: '',
    },
    partialize: (snapshot) => ({
      ...snapshot,
      secretToken: '',
    }),
    version: STORE_VERSION,
    migrate: migrateAppSnapshot,
    writeDelay: 10,
    ...overrides,
  });
}
