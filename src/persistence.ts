import {
  getSnapshot,
  type IAnyModelType,
  type Instance,
  onSnapshot,
  type SnapshotIn,
  type SnapshotOut,
} from 'mobx-state-tree';
import hydrateStore, { type HydrateStoreResult } from './hydration/hydrate-store';
import type { StorageOptions } from './storage/json-storage';
import type {
  HydrationErrorContext,
  HydrationMeta,
  HydrationStatus,
  HydrationStatusSnapshot,
} from './types';
import type { PartialDeep } from './types/partial-deep';
import createLogger from './utils/create-logger';
import { debounce } from './utils/debounce';
import deepObjectOverride, { applyDisallowListForWrite } from './utils/deep-object-override';

export const VERSION_ENVELOPE_KEY = '__mstPersistentStoreVersion';

export interface PersistenceConfig<T extends IAnyModelType> {
  storage: StorageOptions;
  storageKey: string;
  writeDelay: number;
  logging: boolean;
  devtool: boolean;
  partialHydration: boolean;
  clearStorageOnError: boolean;
  skipHydration: boolean;
  flushOnPageHide: boolean;
  syncTabs: boolean;
  disallowList?: PartialDeep<SnapshotIn<T>>;
  partialize?: (snapshot: SnapshotOut<T>) => PartialDeep<SnapshotIn<T>>;
  version?: number;
  migrate?: (persistedSnapshot: unknown, persistedVersion: number) => unknown | Promise<unknown>;
  onHydrate?: (store: Instance<T>, meta: HydrationMeta) => void | Promise<void>;
  onHydrationError?: (error: unknown, context: HydrationErrorContext) => void;
}

export interface HydrationStatusStore {
  getSnapshot: () => HydrationStatusSnapshot;
  subscribe: (listener: () => void) => () => void;
  setStatus: (status: HydrationStatus, error?: unknown) => void;
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date) &&
  !(value instanceof RegExp) &&
  !(value instanceof Map) &&
  !(value instanceof Set);

const createStatusSnapshot = (
  status: HydrationStatus,
  error?: unknown
): HydrationStatusSnapshot => ({
  status,
  isHydrated: status === 'hydrated' || status === 'partial',
  isHydrating: status === 'hydrating',
  isPartial: status === 'partial',
  error: status === 'error' ? error : undefined,
});

export const createHydrationStatusStore = (): HydrationStatusStore => {
  let current = createStatusSnapshot('idle');
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setStatus: (status, error) => {
      if (current.status === status && current.error === error) {
        return;
      }
      current = createStatusSnapshot(status, error);
      listeners.forEach((listener) => listener());
    },
  };
};

export const createStoreInstance = <T extends IAnyModelType>(
  model: T,
  init: SnapshotIn<T> | undefined,
  disallowList?: PartialDeep<SnapshotIn<T>>
): Instance<T> => {
  const baseInit = (init ?? {}) as Record<string, unknown>;
  const resolvedInit = disallowList
    ? deepObjectOverride(baseInit, disallowList as PartialDeep<Record<string, unknown>>)
    : init;
  return model.create(resolvedInit as SnapshotIn<T>);
};

const safeStringify = (value: unknown): string | null => {
  try {
    return JSON.stringify(value) ?? null;
  } catch {
    return null;
  }
};

export const createPersistenceSession = <T extends IAnyModelType>(
  model: T,
  mstStore: Instance<T>,
  config: PersistenceConfig<T>,
  statusStore: HydrationStatusStore
) => {
  const {
    storage,
    storageKey,
    writeDelay,
    logging,
    devtool,
    partialHydration,
    clearStorageOnError,
    flushOnPageHide,
    syncTabs,
    disallowList,
    partialize,
    version,
    migrate,
    onHydrate,
    onHydrationError,
  } = config;

  const logger = createLogger(logging);
  let lastPersistedJson: string | null = null;
  let inFlightWrite: Promise<void> | null = null;
  let isApplyingExternalSnapshot = false;

  const buildPersistPayload = (snapshot: SnapshotOut<T>): unknown => {
    let payload: unknown = partialize ? partialize(snapshot) : snapshot;
    if (disallowList && isPlainObject(payload)) {
      payload = applyDisallowListForWrite(
        payload,
        disallowList as PartialDeep<Record<string, unknown>>
      );
    }
    return version !== undefined ? { [VERSION_ENVELOPE_KEY]: version, snapshot: payload } : payload;
  };

  const writeSnapshot = (snapshot: SnapshotOut<T>) => {
    const payload = buildPersistPayload(snapshot);
    const serialized = safeStringify(payload);
    if (serialized !== null && serialized === lastPersistedJson) {
      return;
    }

    lastPersistedJson = serialized;
    logger('Saving Snapshot to Storage');

    try {
      const result = storage.setItem(storageKey, payload);
      const writePromise: Promise<void> = Promise.resolve(result)
        .then(() => undefined)
        .catch((error) => {
          if (inFlightWrite === writePromise) {
            lastPersistedJson = null;
          }
          logger('Failed to save snapshot to storage', error);
        })
        .finally(() => {
          if (inFlightWrite === writePromise) {
            inFlightWrite = null;
          }
        });
      inFlightWrite = writePromise;
    } catch (error) {
      lastPersistedJson = null;
      logger('Failed to save snapshot to storage', error);
    }
  };

  const saveSnapshot = debounce((snapshot: unknown) => {
    writeSnapshot(snapshot as SnapshotOut<T>);
  }, writeDelay);

  const unwrapStoredData = (
    rawData: unknown
  ): { candidate: unknown; persistedVersion: number | undefined } => {
    if (
      isPlainObject(rawData) &&
      VERSION_ENVELOPE_KEY in rawData &&
      typeof rawData[VERSION_ENVELOPE_KEY] === 'number' &&
      'snapshot' in rawData
    ) {
      return {
        candidate: rawData.snapshot,
        persistedVersion: rawData[VERSION_ENVELOPE_KEY] as number,
      };
    }

    return {
      candidate: rawData,
      persistedVersion: version !== undefined ? 0 : undefined,
    };
  };

  const applyHydrationData = async (
    rawData: unknown,
    isCancelled?: () => boolean
  ): Promise<{ result: HydrateStoreResult | null; persistedVersion: number | undefined }> => {
    const { candidate: initialCandidate, persistedVersion } = unwrapStoredData(rawData);
    let candidate = initialCandidate;

    if (
      version !== undefined &&
      persistedVersion !== undefined &&
      persistedVersion !== version &&
      migrate
    ) {
      try {
        candidate = await migrate(candidate, persistedVersion);
      } catch (error) {
        throw Object.assign(new Error('Migration failed', { cause: error }), {
          __phase: 'migrate' as const,
          __persistedVersion: persistedVersion,
          __originalError: error,
        });
      }
    }

    if (isCancelled?.()) {
      return { result: null, persistedVersion };
    }

    if (disallowList && isPlainObject(candidate)) {
      candidate = deepObjectOverride(
        candidate,
        disallowList as PartialDeep<Record<string, unknown>>
      );
    }

    let result: HydrateStoreResult;
    try {
      isApplyingExternalSnapshot = true;
      result = hydrateStore(model, mstStore, candidate, { partialHydration });
    } catch (error) {
      throw Object.assign(new Error('Hydration failed', { cause: error }), {
        __phase: 'hydrate' as const,
        __persistedVersion: persistedVersion,
        __originalError: error,
      });
    } finally {
      isApplyingExternalSnapshot = false;
    }

    lastPersistedJson = safeStringify(buildPersistPayload(getSnapshot(mstStore)));
    return { result, persistedVersion };
  };

  const hydrate = async (isCancelled?: () => boolean): Promise<void> => {
    statusStore.setStatus('hydrating');

    let phase: HydrationErrorContext['phase'] = 'read';
    let persistedVersion: number | undefined;

    try {
      const rawData = await storage.getItem(storageKey);
      if (isCancelled?.()) {
        return;
      }

      let isPartial = false;

      if (rawData !== null && rawData !== undefined) {
        logger('Hydrating Store from Storage');
        const applied = await applyHydrationData(rawData, isCancelled);
        if (isCancelled?.()) {
          return;
        }
        persistedVersion = applied.persistedVersion;
        isPartial = applied.result?.status === 'partial';

        if (isPartial) {
          logger('WARNING! Partial hydration. Some data was not hydrated.');
        } else {
          logger('Successfully hydrated store from storage');
        }
      }

      phase = 'onHydrate';
      statusStore.setStatus(isPartial ? 'partial' : 'hydrated');
      await onHydrate?.(mstStore, { isPartial, persistedVersion });
    } catch (caught) {
      if (isCancelled?.()) {
        return;
      }

      const tagged = caught as {
        __phase?: HydrationErrorContext['phase'];
        __persistedVersion?: number;
        __originalError?: unknown;
      };
      const resolvedPhase = tagged.__phase ?? phase;
      const resolvedVersion = tagged.__persistedVersion ?? persistedVersion;
      const originalError = tagged.__originalError !== undefined ? tagged.__originalError : caught;

      statusStore.setStatus('error', originalError);
      logger('Failed to hydrate store from storage.', originalError);
      onHydrationError?.(originalError, {
        phase: resolvedPhase,
        storageKey,
        persistedVersion: resolvedVersion,
      });

      if (clearStorageOnError) {
        try {
          await storage.removeItem(storageKey);
          lastPersistedJson = null;
        } catch (removeError) {
          logger('Failed to clear storage after hydration error', removeError);
        }
      }
    }
  };

  const enableDevtool = async (isCancelled?: () => boolean): Promise<void> => {
    if (!devtool || isCancelled?.()) {
      return;
    }

    try {
      logger('Dev env detected, trying to enable mobx-devtools-mst');
      const { default: makeInspectable } = await import('mobx-devtools-mst');
      if (!isCancelled?.()) {
        makeInspectable(mstStore);
      }
    } catch (error) {
      logger('Failed to enable mobx-devtools-mst', error);
    }
  };

  const subscribe = (): (() => void) => {
    let subscribed = true;
    const disposeSnapshot = onSnapshot(mstStore, (snapshot) => {
      if (isApplyingExternalSnapshot) {
        return;
      }
      logger('New Snapshot Available');
      saveSnapshot(snapshot);
    });

    const handlePageHide = () => {
      saveSnapshot.flush();
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        saveSnapshot.flush();
      }
    };

    const handleStorageEvent = (event: StorageEvent) => {
      if (event.key !== storageKey || event.newValue === null) {
        return;
      }

      saveSnapshot.cancel();

      void (async () => {
        try {
          const parsed: unknown = JSON.parse(event.newValue as string);
          await applyHydrationData(parsed, () => !subscribed);
        } catch (error) {
          logger('Failed to sync snapshot from storage event', error);
        }
      })();
    };

    const canUseWindowEvents =
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function' &&
      typeof window.removeEventListener === 'function';
    const canUseDocumentEvents =
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function' &&
      typeof document.removeEventListener === 'function';

    if (flushOnPageHide) {
      if (canUseWindowEvents) {
        window.addEventListener('pagehide', handlePageHide);
      }
      if (canUseDocumentEvents) {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
    }

    if (syncTabs && canUseWindowEvents) {
      window.addEventListener('storage', handleStorageEvent);
    }

    return () => {
      subscribed = false;
      saveSnapshot.flush();
      disposeSnapshot();

      if (flushOnPageHide) {
        if (canUseWindowEvents) {
          window.removeEventListener('pagehide', handlePageHide);
        }
        if (canUseDocumentEvents) {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
      }

      if (syncTabs && canUseWindowEvents) {
        window.removeEventListener('storage', handleStorageEvent);
      }
    };
  };

  const flush = async (): Promise<void> => {
    saveSnapshot.flush();
    if (inFlightWrite) {
      await inFlightWrite;
    }
  };

  const clearStorage = async (): Promise<void> => {
    saveSnapshot.cancel();
    lastPersistedJson = null;
    const pendingWrite = inFlightWrite;
    if (pendingWrite) {
      await pendingWrite.catch(() => undefined);
    }
    try {
      await storage.removeItem(storageKey);
      lastPersistedJson = null;
    } catch (error) {
      logger('Failed to clear storage', error);
    }
  };

  return {
    hydrate,
    enableDevtool,
    subscribe,
    flush,
    clearStorage,
  };
};
