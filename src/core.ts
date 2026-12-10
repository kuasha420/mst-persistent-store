import type { IAnyModelType, Instance } from 'mobx-state-tree';
import {
  createHydrationStatusStore,
  createPersistenceSession,
  createStoreInstance,
  resolvePersistenceConfig,
} from './persistence';
import type { CreatePersistentStoreOptions, HydrationStatusSnapshot } from './types';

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
  start: (options?: { signal?: AbortSignal }) => Promise<() => void>;
  /**
   * Cancel any in-flight `start()` setup and tear down active subscriptions.
   */
  stop: () => void;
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
  const config = resolvePersistenceConfig(options);

  const storeInstance = createStoreInstance(store, options.init, options.disallowList);
  const statusStore = createHydrationStatusStore();
  const session = createPersistenceSession(store, storeInstance, config, statusStore);

  let activeDispose: (() => void) | null = null;
  let resolveInitialHydration: (() => void) | null = null;
  const initialHydrationPromise = config.skipHydration
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        resolveInitialHydration = resolve;
      });

  const start = async (startOptions?: { signal?: AbortSignal }): Promise<() => void> => {
    activeDispose?.();

    let disposed = false;
    const teardown: Array<() => void> = [];
    const isCancelled = () => disposed;

    const dispose = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      startOptions?.signal?.removeEventListener('abort', dispose);
      for (const fn of teardown) {
        fn();
      }
      if (activeDispose === dispose) {
        activeDispose = null;
      }
      if (!config.skipHydration) {
        resolveInitialHydration?.();
        resolveInitialHydration = null;
      }
    };

    activeDispose = dispose;

    if (startOptions?.signal) {
      if (startOptions.signal.aborted) {
        dispose();
        return dispose;
      }
      startOptions.signal.addEventListener('abort', dispose, { once: true });
    }

    if (!config.skipHydration) {
      await session.hydrate(isCancelled);
      if (isCancelled()) {
        resolveInitialHydration?.();
        resolveInitialHydration = null;
        return dispose;
      }
    }

    await session.enableDevtool(isCancelled);
    if (isCancelled()) {
      if (!config.skipHydration) {
        resolveInitialHydration?.();
        resolveInitialHydration = null;
      }
      return dispose;
    }

    teardown.push(session.subscribe());

    if (!config.skipHydration) {
      resolveInitialHydration?.();
      resolveInitialHydration = null;
    }

    return dispose;
  };

  const stop = (): void => {
    activeDispose?.();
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
    stop,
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
