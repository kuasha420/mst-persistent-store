import type { IAnyModelType, Instance } from 'mobx-state-tree';
import {
  createHydrationStatusStore,
  createPersistenceSession,
  createStoreInstance,
  type PersistenceConfig,
} from './persistence';
import type { CreatePersistentStoreOptions, HydrationStatusSnapshot } from './types';
import isDev from './utils/is-dev';

export { default as hydrateStore } from './hydration/hydrate-store';
export type { HydrateStoreOptions, HydrateStoreResult } from './hydration/hydrate-store';
export { createJsonStorage, createWebStorage, StorageParseError } from './storage/json-storage';
export type { JsonStorageOptions, RawStringStorage, StorageOptions } from './storage/json-storage';
export type {
  CreatePersistentStoreOptions,
  HydrationErrorContext,
  HydrationMeta,
  HydrationStatus,
  HydrationStatusSnapshot,
} from './types';
export type { PartialDeep } from './types/partial-deep';

/**
 * Framework-agnostic persistent MST store handle returned by `createPersistentStoreCore`.
 */
export interface PersistentStoreCore<T extends IAnyModelType> {
  /**
   * Eagerly created MST store instance.
   */
  store: Instance<T>;
  /**
   * Hydrate from storage (unless `skipHydration` is true), enable devtools, and subscribe to snapshot updates.
   * Returns a `dispose` function that cancels in-flight setup and tears down subscriptions.
   */
  start: () => Promise<() => void>;
  /**
   * Manually trigger hydration from storage into the store.
   */
  rehydrate: () => Promise<void>;
  /**
   * Immediately flush any pending debounced snapshot write to storage.
   */
  flush: () => Promise<void>;
  /**
   * Cancel pending writes and remove the persisted entry from storage.
   */
  clearStorage: () => Promise<void>;
  /**
   * Read the current hydration status snapshot.
   */
  getHydrationStatus: () => HydrationStatusSnapshot;
  /**
   * Subscribe to hydration status changes; returns an unsubscribe function.
   */
  subscribeHydrationStatus: (listener: () => void) => () => void;
  /**
   * Promise that resolves when the current/initial hydration attempt settles.
   */
  hydrationPromise: Promise<void>;
}

/**
 * Create a framework-agnostic persistent MobX-State-Tree store without React dependencies.
 *
 * @param store - The MST root model type.
 * @param options - Storage, initial snapshot, migration, and lifecycle configuration.
 * @returns A `PersistentStoreCore<T>` handle with lifecycle and storage controls.
 */
export function createPersistentStoreCore<T extends IAnyModelType>(
  store: T,
  options: CreatePersistentStoreOptions<T>
): PersistentStoreCore<T> {
  const isDevelopmentMode = isDev();
  const {
    storage,
    init,
    disallowList,
    partialize,
    storageKey = 'persistentStore',
    writeDelay = 1500,
    logging = isDevelopmentMode,
    devtool = isDevelopmentMode,
    partialHydration = true,
    version,
    migrate,
    onHydrate,
    onHydrationError,
    clearStorageOnError = false,
    skipHydration = false,
    flushOnPageHide = true,
    syncTabs = false,
  } = options;

  const config: PersistenceConfig<T> = {
    storage,
    storageKey,
    writeDelay,
    logging,
    devtool,
    partialHydration,
    clearStorageOnError,
    skipHydration,
    flushOnPageHide,
    syncTabs,
    disallowList,
    partialize,
    version,
    migrate,
    onHydrate,
    onHydrationError,
  };

  const storeInstance = createStoreInstance(store, init, disallowList);
  const statusStore = createHydrationStatusStore();
  const session = createPersistenceSession(store, storeInstance, config, statusStore);

  let resolveInitialHydration: (() => void) | null = null;
  const initialHydrationPromise = skipHydration
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        resolveInitialHydration = resolve;
      });

  const start = async (): Promise<() => void> => {
    let disposed = false;
    const teardown: Array<() => void> = [];
    const isCancelled = () => disposed;

    const dispose = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const fn of teardown) {
        fn();
      }
    };

    if (!skipHydration) {
      await session.hydrate(isCancelled);
      if (isCancelled()) {
        resolveInitialHydration?.();
        resolveInitialHydration = null;
        return dispose;
      }
    }

    await session.enableDevtool(isCancelled);
    if (isCancelled()) {
      if (!skipHydration) {
        resolveInitialHydration?.();
        resolveInitialHydration = null;
      }
      return dispose;
    }

    teardown.push(session.subscribe());

    if (!skipHydration) {
      resolveInitialHydration?.();
      resolveInitialHydration = null;
    }

    return dispose;
  };

  const rehydrate = (): Promise<void> => {
    const promise = session.hydrate().finally(() => {
      resolveInitialHydration?.();
      resolveInitialHydration = null;
    });
    core.hydrationPromise = promise;
    return promise;
  };

  const core: PersistentStoreCore<T> = {
    store: storeInstance,
    start,
    rehydrate,
    flush: session.flush,
    clearStorage: session.clearStorage,
    getHydrationStatus: statusStore.getSnapshot,
    subscribeHydrationStatus: statusStore.subscribe,
    hydrationPromise: initialHydrationPromise,
  };

  return core;
}

export default createPersistentStoreCore;
