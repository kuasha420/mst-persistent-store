'use client';

import { types } from 'mobx-state-tree';
import { createPersistentStore, createWebStorage } from 'mst-persistent-store';

export const NextStore = types
  .model('NextStore', {
    count: types.optional(types.number, 0),
    note: types.optional(types.string, 'initial'),
    ui: types.optional(
      types.model({
        draft: types.optional(types.string, 'clean'),
      }),
      {}
    ),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
    setNote(note: string) {
      self.note = note;
    },
    setDraft(draft: string) {
      self.ui.draft = draft;
    },
  }));

export const [NextStoreProvider, useNextStore, nextStoreControl] = createPersistentStore(
  NextStore,
  {
    storage: createWebStorage('local'),
    storageKey: 'e2e-nextjs-v4',
    version: 2,
    writeDelay: 500,
    logging: false,
    devtool: false,
    init: { count: 0, note: 'initial', ui: { draft: 'clean' } },
    disallowList: { ui: { draft: 'clean' } },
  }
);
