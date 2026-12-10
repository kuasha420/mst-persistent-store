'use client';

import { types } from 'mobx-state-tree';
import { createPersistentStore } from 'mst-persistent-store';
import defaultStorage from 'mst-persistent-store/storage';

const IdbModel = types
  .model('IdbModel', {
    visits: types.optional(types.number, 0),
  })
  .actions((self) => ({
    bump() {
      self.visits += 1;
    },
  }));

export const [IdbProvider, useIdbStore, idbControl] = createPersistentStore(IdbModel, {
  storage: defaultStorage,
  storageKey: 'e2e-nextjs-idb-v4',
  writeDelay: 50,
  logging: false,
  devtool: false,
  init: { visits: 0 },
});
