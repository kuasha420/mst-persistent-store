import { types } from 'mobx-state-tree';
import { createPersistentStore, createWebStorage } from 'mst-persistent-store';

export let onHydrateCount = 0;

export const ViteStore = types
  .model('ViteStore', {
    count: types.optional(types.number, 0),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
  }));

export const [ViteStoreProvider, useViteStore, viteControl] = createPersistentStore(ViteStore, {
  storage: createWebStorage('local'),
  storageKey: 'e2e-vite-v4',
  writeDelay: 50,
  syncTabs: true,
  flushOnPageHide: true,
  logging: false,
  devtool: false,
  init: { count: 0 },
  onHydrate: () => {
    onHydrateCount += 1;
  },
});
