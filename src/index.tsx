import { IAnyModelType, Instance, onSnapshot, SnapshotIn } from 'mobx-state-tree';
import { createContext, type PropsWithChildren, useContext, useEffect } from 'react';
import hydrateStore from './hydration/hydrate-store';
import { PartialDeep } from './types/partial-deep';
import createLogger from './utils/create-logger';
import { debounce } from './utils/debounce';
import deepObjectOverride from './utils/deep-object-override';
import isDev from './utils/is-dev';

export interface StorageOptions {
  setItem: (key: string, value: unknown) => Promise<void> | void;
  getItem: (key: string) => Promise<unknown | null> | unknown | null;
  removeItem: (key: string) => Promise<void> | void;
}

export interface PersistentStoreOptions<T extends IAnyModelType = IAnyModelType> {
  /**
   * the key to use as the localforage key. default is 'persistentStore'.
   * must be changed when using multiple stores in the same app to avoid
   * overriding data.
   */
  storageKey: string;
  /**
   * On Repeated Store Update, it's advisable to wait a certain time before
   * updating the persistent storage with new snapshot. This value controls
   * the debounce delay. default is 1500 (ms)
   */
  writeDelay: number;
  /**
   * Whether to enable logging. By default, logging is enabled in
   * development mode only.
   */
  logging: boolean;
  /**
   * Whether to integrate with mobx-devtool. By default, it is
   * enabled on development mode only.
   */
  devtool: boolean;
  /**
   * Callback function after the store is hydrated.
   * takes the store instance as parameter.
   */
  onHydrate?: (store: Instance<T>) => void;
}

const isDevelopmentMode = isDev();

const defaultOptions: PersistentStoreOptions = {
  storageKey: 'persistentStore',
  writeDelay: 1500,
  logging: isDevelopmentMode,
  devtool: isDevelopmentMode,
};

const createPersistentStore = <T extends IAnyModelType>(
  /**
   * The MST Root Store Model
   */
  store: T,
  /**
   * Storage Provider. To use default storage provider, import `defaultStorage` from `mst-persistent-store/storage` and
   * pass it here. The default storage uses `@react-native-async-storage/async-storage` for react-native and `localforage`
   * for web.
   *
   * You can use unknown storage provider that mplements the same API. ie. `setItem`, `getItem`, `removeItem`.
   *
   * Note that both `setItem` and `getItem` must handle the serialization and deserialization of data as done by
   * localforage. ie. `setItem` must stringify the data before storing and `getItem` must parse the data before returning.
   *
   * @example
   *
   * ```ts
   * import createPersistentStore from 'mst-persistent-store';
   * import defaultStorage from 'mst-persistent-store/dist/storage';
   *
   * const [PersistentStoreProvider, usePersistentStore] = createPersistentStore(
   *  RootStore,
   * init,
   * defaultStorage
   * );
   * ```
   */
  storage: StorageOptions,
  /** Initial Store Value */
  init: SnapshotIn<T>,
  /** Part of the store that will not be persisted. */
  disallowList?: PartialDeep<SnapshotIn<T>>,
  /** Various options to change store behavior. */
  options?: Partial<PersistentStoreOptions<T>>
) => {
  const { storageKey, writeDelay, devtool, logging, onHydrate } = options
    ? { ...defaultOptions, ...options }
    : defaultOptions;
  const initStore = disallowList ? deepObjectOverride(init, disallowList) : init;

  const logger = createLogger(logging);

  // Store Contest and Value
  const PersistentStoreContext = createContext<Instance<T> | null>(null);
  const mstStore: Instance<T> = store.create(initStore);

  const PersistentStoreProvider = ({ children }: PropsWithChildren<object>) => {
    useEffect(() => {
      let disposed = false;
      let disposeSnapshotListener: (() => void) | undefined;

      const hydrateAndSubscribe = async () => {
        const data = await storage.getItem(storageKey) as SnapshotIn<T>;

        if (data && !disposed) {
          try {
            logger('Hydrating Store from Storage');
            const fullHydration = hydrateStore(
              store,
              mstStore,
              deepObjectOverride(data, disallowList)
            );
            if (fullHydration) {
              logger('Successfully hydrated store from storage');
            } else {
              logger('WARNING! Partial hydration. Some data was not hydrated.');
            }
          } catch (error) {
            logger('Failed to fully or partially hydrate store. Throwing away data from storage.');
            logger('Check the error for more details.');
            console.error(error);
            await storage.removeItem(storageKey);
          }
        }

        if (!disposed) {
          onHydrate?.(mstStore);
        }

        if (devtool && !disposed) {
          try {
            logger('Dev env detected, trying to enable mobx-devtools-mst');
            const { default: makeInspectable } = await import('mobx-devtools-mst');
            if (!disposed) {
              makeInspectable(mstStore);
            }
          } catch (error) {
            console.error(error);
          }
        }

        if (disposed) {
          return;
        }

        const saveSnapshot = debounce((snapshot) => {
          logger('Saving Snapshot to Storage');

          storage.setItem(storageKey, snapshot);
        }, writeDelay);

        disposeSnapshotListener = onSnapshot(mstStore, (snapshot) => {
          logger('New Snapshot Available');
          saveSnapshot(snapshot);
        });
      };

      void hydrateAndSubscribe();

      return () => {
        disposed = true;
        logger('PersistentStoreProvider is getting unmounted.');
        disposeSnapshotListener?.();
      };
    }, []);

    return (
      <PersistentStoreContext.Provider value={mstStore}>{children}</PersistentStoreContext.Provider>
    );
  };

  const usePersistentStore = () => {
    const persistentStore = useContext(PersistentStoreContext);
    if (!persistentStore) {
      throw new Error('usePersistentStore must be used within a PersistentStoreProvider.');
    }
    return persistentStore;
  };

  return [PersistentStoreProvider, usePersistentStore] as const;
};

export default createPersistentStore;
