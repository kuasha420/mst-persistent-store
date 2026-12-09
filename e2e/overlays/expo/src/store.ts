import { types, type Instance, type SnapshotIn } from 'mobx-state-tree';
import {
  createPersistentStore,
  type CreatePersistentStoreOptions,
  type StorageOptions,
} from 'mst-persistent-store';

export const NoteModel = types.model('Note', {
  id: types.identifier,
  body: types.string,
});

export const ExpoStoreModel = types
  .model('ExpoStore', {
    mode: types.enumeration('Mode', ['light', 'dark']),
    notes: types.array(NoteModel),
    activeNote: types.maybeNull(types.reference(NoteModel)),
    featuredNote: types.optional(types.reference(NoteModel), 'n1'),
    tags: types.map(types.number),
    updatedAt: types.Date,
    label: types.optional(types.string, 'expo-default'),
    transientPreview: types.optional(types.string, ''),
    apiToken: types.optional(types.string, ''),
  })
  .actions((self) => ({
    setMode(mode: 'light' | 'dark') {
      self.mode = mode;
    },
    setLabel(label: string) {
      self.label = label;
    },
    setTransientPreview(preview: string) {
      self.transientPreview = preview;
    },
    setApiToken(token: string) {
      self.apiToken = token;
    },
    addNote(id: string, body: string) {
      self.notes.push({ id, body });
    },
    selectNote(id: string | null) {
      if (id === null) {
        self.activeNote = null;
        return;
      }
      const found = self.notes.find((n) => n.id === id);
      if (found) {
        self.activeNote = found;
      }
    },
    setTag(key: string, count: number) {
      self.tags.set(key, count);
    },
  }));

export type ExpoStoreInstance = Instance<typeof ExpoStoreModel>;
export type ExpoStoreSnapshotIn = SnapshotIn<typeof ExpoStoreModel>;

export const INITIAL_EXPO_SNAPSHOT: ExpoStoreSnapshotIn = {
  mode: 'light',
  notes: [{ id: 'n1', body: 'Hello Expo 58' }],
  activeNote: 'n1',
  featuredNote: 'n1',
  tags: {
    'expo/sdk~58': 1,
  },
  updatedAt: 1700000000000,
  label: 'expo-default',
  transientPreview: '',
  apiToken: '',
};

export function migrateExpoSnapshot(
  snapshot: unknown,
  fromVersion: number,
): ExpoStoreSnapshotIn {
  const raw = (snapshot ?? {}) as Record<string, unknown>;
  if (fromVersion === 0) {
    return {
      ...INITIAL_EXPO_SNAPSHOT,
      mode: raw.mode === 'dark' ? 'dark' : 'light',
      label: typeof raw.title === 'string' ? raw.title : 'migrated-expo-v0',
      tags:
        raw.tags && typeof raw.tags === 'object'
          ? (raw.tags as Record<string, number>)
          : { 'expo/sdk~58': 9 },
    };
  }
  return raw as ExpoStoreSnapshotIn;
}

export function createExpoPersistentStore(
  storage: StorageOptions,
  overrides: Partial<CreatePersistentStoreOptions<typeof ExpoStoreModel>> = {},
) {
  return createPersistentStore(ExpoStoreModel, {
    storage,
    storageKey: 'expo-app-store',
    init: INITIAL_EXPO_SNAPSHOT,
    disallowList: {
      transientPreview: '',
    },
    partialize: (snapshot) => ({
      ...snapshot,
      apiToken: '',
    }),
    version: 2,
    migrate: migrateExpoSnapshot,
    writeDelay: 10,
    ...overrides,
  });
}
