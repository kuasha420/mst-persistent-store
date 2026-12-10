import { types } from 'mobx-state-tree';
import { createWebStorage } from 'mst-persistent-store/core';

export const VueAppModel = types
  .model('VueAppModel', {
    count: types.optional(types.number, 0),
    label: types.optional(types.string, 'initial'),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
    setLabel(label: string) {
      self.label = label;
    },
  }));

export const vueStoreOptions = {
  storage: createWebStorage('local'),
  storageKey: 'e2e-vue-v4',
  writeDelay: 50,
  logging: false,
  devtool: false,
  init: { count: 0, label: 'initial' },
};
