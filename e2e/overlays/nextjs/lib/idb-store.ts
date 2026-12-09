'use client';

import { makeAutoObservable } from 'mobx';
import {
  createPersistentStore,
  type HydrationErrorContext,
  type HydrationMeta,
} from 'mst-persistent-store';
import defaultStorage from 'mst-persistent-store/storage';
import { DEFAULT_INIT_SNAPSHOT, RootStore } from './store';

class IdbTelemetry {
  onHydrateCount = 0;
  lastMeta: HydrationMeta | null = null;
  lastError: { phase: string; storageKey: string; message: string } | null = null;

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
}

export const idbTelemetry = new IdbTelemetry();

export const IDB_STORAGE_KEY = 'mst-nextjs-v4-idb';

export const [IdbStoreProvider, useIdbStore, idbControl] = createPersistentStore(RootStore, {
  storage: defaultStorage,
  storageKey: IDB_STORAGE_KEY,
  init: DEFAULT_INIT_SNAPSHOT,
  disallowList: {
    ui: { drawerOpen: false, filterText: '' },
  },
  version: 2,
  onHydrate: (_store, meta) => {
    idbTelemetry.recordHydrate(meta);
  },
  onHydrationError: (error, context) => {
    idbTelemetry.recordError(error, context);
  },
  clearStorageOnError: false,
  writeDelay: 100,
  logging: false,
});
