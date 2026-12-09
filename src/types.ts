import type { IAnyModelType, Instance, SnapshotIn, SnapshotOut } from 'mobx-state-tree';
import type { PropsWithChildren, ReactNode } from 'react';
import type { StorageOptions } from './storage/json-storage';
import type { PartialDeep } from './types/partial-deep';

/**
 * Current hydration lifecycle state of a persistent store.
 */
export type HydrationStatus = 'idle' | 'hydrating' | 'hydrated' | 'partial' | 'error';

/**
 * Snapshot of the store's hydration state returned by `control.useHydrationStatus()`.
 */
export interface HydrationStatusSnapshot {
  status: HydrationStatus;
  isHydrated: boolean;
  isHydrating: boolean;
  isPartial: boolean;
  error: unknown;
}

/**
 * Metadata passed to `onHydrate` after hydration completes.
 */
export interface HydrationMeta {
  isPartial: boolean;
  persistedVersion?: number;
}

/**
 * Context passed to `onHydrationError` when a hydration step fails.
 */
export interface HydrationErrorContext {
  phase: 'read' | 'migrate' | 'hydrate' | 'onHydrate';
  storageKey: string;
  persistedVersion?: number;
}

/**
 * Base configuration options for `createPersistentStore`.
 */
export interface CreatePersistentStoreBaseOptions<T extends IAnyModelType> {
  /**
   * Storage adapter implementing `getItem`, `setItem`, and `removeItem`.
   */
  storage: StorageOptions;
  /**
   * Initial snapshot used to create the store before hydration.
   * Optional when `{}` satisfies `SnapshotIn<T>`.
   */
  init?: SnapshotIn<T>;
  /**
   * Subtree of the store excluded from persistence and restored from `disallowList` on hydration.
   */
  disallowList?: PartialDeep<SnapshotIn<T>>;
  /**
   * Optional transform applied to outgoing snapshots before `disallowList` filtering and storage writes.
   */
  partialize?: (snapshot: SnapshotOut<T>) => PartialDeep<SnapshotIn<T>>;
  /**
   * Key used in storage. Defaults to `'persistentStore'`.
   */
  storageKey?: string;
  /**
   * Debounce delay in milliseconds before writing snapshots to storage. Defaults to `1500`.
   */
  writeDelay?: number;
  /**
   * Enable diagnostic logging. Defaults to `isDev()`.
   */
  logging?: boolean;
  /**
   * Enable `mobx-devtools-mst` integration in development. Defaults to `isDev()`.
   */
  devtool?: boolean;
  /**
   * Recover valid fields when stored data is partially invalid. Defaults to `true`.
   */
  partialHydration?: boolean;
  /**
   * Schema version number for persisted snapshots. When set, snapshots are stored in a versioned envelope.
   */
  version?: number;
  /**
   * Migration function invoked when `persistedVersion !== version`.
   */
  migrate?: (persistedSnapshot: unknown, persistedVersion: number) => unknown | Promise<unknown>;
  /**
   * Callback invoked after hydration completes.
   */
  onHydrate?: (store: Instance<T>, meta: HydrationMeta) => void | Promise<void>;
  /**
   * Callback invoked when reading, migrating, hydrating, or running `onHydrate` throws.
   */
  onHydrationError?: (error: unknown, context: HydrationErrorContext) => void;
  /**
   * Whether to remove stored data if hydration fails. Defaults to `false`.
   */
  clearStorageOnError?: boolean;
  /**
   * Skip automatic hydration on provider mount. Use `control.rehydrate()` to hydrate manually. Defaults to `false`.
   */
  skipHydration?: boolean;
  /**
   * Flush pending debounced writes on `pagehide` and `visibilitychange` (`hidden`). Defaults to `true`.
   */
  flushOnPageHide?: boolean;
  /**
   * Listen to `window` `'storage'` events for `storageKey` and apply remote updates. Defaults to `false`.
   */
  syncTabs?: boolean;
}

/**
 * Configuration options for `createPersistentStore`.
 * `init` is required unless `{}` satisfies `SnapshotIn<T>`.
 */
export type CreatePersistentStoreOptions<T extends IAnyModelType> =
  CreatePersistentStoreBaseOptions<T> &
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    ({} extends SnapshotIn<T> ? { init?: SnapshotIn<T> } : { init: SnapshotIn<T> });

/**
 * Props accepted by the generated `PersistentStoreProvider` component.
 */
export type PersistentStoreProviderProps<T extends IAnyModelType> = PropsWithChildren<{
  /**
   * Optional UI rendered while the provider's store has not yet finished hydrating.
   */
  fallback?: ReactNode;
  /**
   * Optional per-provider initial snapshot creating an isolated MST store instance (useful for SSR).
   */
  initialSnapshot?: SnapshotIn<T>;
}>;

/**
 * Imperative and reactive control handle returned as the third tuple element of `createPersistentStore`.
 */
export interface PersistentStoreControl<T extends IAnyModelType> {
  /**
   * Eagerly created singleton MST store instance.
   */
  store: Instance<T>;
  /**
   * React hook subscribing to the singleton store's hydration status.
   */
  useHydrationStatus: () => HydrationStatusSnapshot;
  /**
   * Promise that resolves when the current/initial hydration attempt settles.
   */
  hydrationPromise: Promise<void>;
  /**
   * Manually trigger hydration from storage into the singleton store.
   */
  rehydrate: () => Promise<void>;
  /**
   * Cancel pending writes and remove the persisted entry from storage.
   */
  clearStorage: () => Promise<void>;
  /**
   * Immediately flush any pending debounced snapshot write to storage.
   */
  flush: () => Promise<void>;
}
