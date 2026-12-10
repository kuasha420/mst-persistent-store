import AsyncStorage from '@react-native-async-storage/async-storage';
import { types } from 'mobx-state-tree';
import { createJsonStorage, createPersistentStore } from 'mst-persistent-store';

export const ExpoStore = types
  .model('ExpoStore', {
    count: types.optional(types.number, 0),
    note: types.optional(types.string, 'init'),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
    setNote(note: string) {
      self.note = note;
    },
  }));

export function createExpoTestStore(storageKey = 'e2e-expo-v4') {
  return createPersistentStore(ExpoStore, {
    storage: createJsonStorage(() => AsyncStorage),
    storageKey,
    writeDelay: 50,
    logging: false,
    devtool: false,
    init: { count: 0, note: 'init' },
  });
}
