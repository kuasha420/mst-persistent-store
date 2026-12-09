'use client';

import type { IAnyModelType, Instance } from 'mobx-state-tree';
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import {
  createHydrationStatusStore,
  createPersistenceSession,
  createStoreInstance,
  resolvePersistenceConfig,
} from './persistence';
import type { PersistentStoreControl, PersistentStoreProviderProps } from './react-types';
import type { CreatePersistentStoreOptions, HydrationStatusSnapshot } from './types';

export { createJsonStorage, createWebStorage, StorageParseError } from './storage/json-storage';
export type { JsonStorageOptions, RawStringStorage, StorageOptions } from './storage/json-storage';
export type { PartialDeep } from './types/partial-deep';
export type { PersistentStoreControl, PersistentStoreProviderProps } from './react-types';
export type {
  CreatePersistentStoreOptions,
  HydrationErrorContext,
  HydrationMeta,
  HydrationStatus,
  HydrationStatusSnapshot,
} from './types';

/**
 * Create a persistent MobX-State-Tree store provider, consumer hook, and control handle.
 *
 * @param store - The MST root model type.
 * @param options - Storage, initial snapshot, migration, and lifecycle configuration.
 * @returns Tuple `[PersistentStoreProvider, usePersistentStore, control]`.
 */
export function createPersistentStore<T extends IAnyModelType>(
  store: T,
  options: CreatePersistentStoreOptions<T>
) {
  const config = resolvePersistenceConfig(options);

  const PersistentStoreContext = createContext<Instance<T> | null>(null);
  const singletonStore = createStoreInstance(store, options.init, options.disallowList);
  const singletonStatusStore = createHydrationStatusStore();
  const singletonSession = createPersistenceSession(
    store,
    singletonStore,
    config,
    singletonStatusStore
  );

  let resolveInitialHydration: (() => void) | null = null;
  const initialHydrationPromise = config.skipHydration
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        resolveInitialHydration = resolve;
      });

  const useHydrationStatus = (): HydrationStatusSnapshot =>
    useSyncExternalStore(
      singletonStatusStore.subscribe,
      singletonStatusStore.getSnapshot,
      singletonStatusStore.getSnapshot
    );

  const rehydrate = (): Promise<void> => {
    const promise = singletonSession.hydrate().finally(() => {
      resolveInitialHydration?.();
      resolveInitialHydration = null;
    });
    control.hydrationPromise = promise;
    return promise;
  };

  const control: PersistentStoreControl<T> = {
    store: singletonStore,
    useHydrationStatus,
    hydrationPromise: initialHydrationPromise,
    rehydrate,
    clearStorage: singletonSession.clearStorage,
    flush: singletonSession.flush,
  };

  /**
   * React Context provider that hydrates the MST store from storage and persists updates.
   */
  const PersistentStoreProvider = ({
    children,
    fallback,
    initialSnapshot,
  }: PersistentStoreProviderProps<T>) => {
    const [isolatedBundle] = useState(() => {
      if (initialSnapshot === undefined) {
        return null;
      }
      const isolatedStore = createStoreInstance(store, initialSnapshot, options.disallowList);
      const isolatedStatusStore = createHydrationStatusStore();
      const isolatedSession = createPersistenceSession(
        store,
        isolatedStore,
        config,
        isolatedStatusStore
      );
      return {
        store: isolatedStore,
        statusStore: isolatedStatusStore,
        session: isolatedSession,
      };
    });

    const activeStore = isolatedBundle ? isolatedBundle.store : singletonStore;
    const activeStatusStore = isolatedBundle ? isolatedBundle.statusStore : singletonStatusStore;
    const activeSession = isolatedBundle ? isolatedBundle.session : singletonSession;
    const isSingleton = isolatedBundle === null;

    const hydrationStatus = useSyncExternalStore(
      activeStatusStore.subscribe,
      activeStatusStore.getSnapshot,
      activeStatusStore.getSnapshot
    );

    useEffect(() => {
      let disposed = false;
      let disposeSubscription: (() => void) | undefined;
      const isCancelled = () => disposed;

      const setup = async () => {
        if (!config.skipHydration) {
          await activeSession.hydrate(isCancelled);
          if (isCancelled()) {
            return;
          }
        }

        await activeSession.enableDevtool(isCancelled);
        if (isCancelled()) {
          return;
        }

        disposeSubscription = activeSession.subscribe();

        if (!config.skipHydration && isSingleton) {
          resolveInitialHydration?.();
          resolveInitialHydration = null;
        }
      };

      void setup();

      return () => {
        disposed = true;
        disposeSubscription?.();
      };
    }, [activeSession, isSingleton]);

    const shouldShowFallback =
      fallback !== undefined &&
      (hydrationStatus.status === 'idle' || hydrationStatus.status === 'hydrating');

    return (
      <PersistentStoreContext.Provider value={activeStore}>
        {shouldShowFallback ? fallback : children}
      </PersistentStoreContext.Provider>
    );
  };

  /**
   * Access the MST store instance provided by the nearest `PersistentStoreProvider`.
   */
  const usePersistentStore = (): Instance<T> => {
    const persistentStore = useContext(PersistentStoreContext);
    if (!persistentStore) {
      throw new Error('usePersistentStore must be used within a PersistentStoreProvider.');
    }
    return persistentStore;
  };

  return [PersistentStoreProvider, usePersistentStore, control] as const;
}

export default createPersistentStore;
