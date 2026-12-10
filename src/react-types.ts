import type { IAnyModelType, Instance, SnapshotIn } from 'mobx-state-tree';
import type { PropsWithChildren, ReactNode } from 'react';
import type { HydrationStatusSnapshot } from './types';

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
