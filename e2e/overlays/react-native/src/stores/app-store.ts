import { types } from 'mobx-state-tree';
import { createPersistentStore } from 'mst-persistent-store';
import defaultStorage from 'mst-persistent-store/storage';

export const RnAppStore = types
  .model('RnAppStore', {
    count: types.optional(types.number, 0),
    label: types.optional(types.string, 'init'),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
    setLabel(label: string) {
      self.label = label;
    },
  }));

export function createRnTestStore(storageKey = 'e2e-rn-v4') {
  return createPersistentStore(RnAppStore, {
    storage: defaultStorage,
    storageKey,
    writeDelay: 50,
    logging: false,
    devtool: false,
    init: { count: 0, label: 'init' },
  });
}
