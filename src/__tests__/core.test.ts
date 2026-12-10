// @vitest-environment happy-dom
/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import { type SnapshotIn, types } from 'mobx-state-tree';
import { afterEach, describe, expect, it, vi } from 'vitest';
import createPersistentStoreCore, {
  createJsonStorage,
  createPersistentStoreCore as namedCreatePersistentStoreCore,
  createWebStorage,
  hydrateStore,
  type HydrationErrorContext,
  type HydrationMeta,
  type StorageOptions,
  StorageParseError,
} from '../core';

const RootStore = types
  .model('CoreTestStore', {
    count: types.number,
    ephemeral: types.optional(types.string, 'init-ephemeral'),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
    setCount(value: number) {
      self.count = value;
    },
    setEphemeral(value: string) {
      self.ephemeral = value;
    },
  }));

const initialSnapshot: SnapshotIn<typeof RootStore> = {
  count: 0,
  ephemeral: 'init-ephemeral',
};

const createMockStorage = (initialValue: unknown = null) => {
  let stored: unknown = initialValue;
  const storage: StorageOptions = {
    getItem: vi.fn(async () => stored),
    setItem: vi.fn(async (_key: string, value: unknown) => {
      stored = value;
    }),
    removeItem: vi.fn(async () => {
      stored = null;
    }),
  };
  return {
    storage,
    getStored: () => stored,
    setStored: (value: unknown) => {
      stored = value;
    },
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('mst-persistent-store/core', () => {
  it('exports createPersistentStoreCore as both default and named export alongside utilities', () => {
    expect(createPersistentStoreCore).toBe(namedCreatePersistentStoreCore);
    expect(typeof createJsonStorage).toBe('function');
    expect(typeof createWebStorage).toBe('function');
    expect(typeof hydrateStore).toBe('function');
    expect(typeof StorageParseError).toBe('function');
  });

  it('has zero react imports in src/core.ts and built dist/module/core.js', () => {
    const coreSource = fs.readFileSync(path.resolve(process.cwd(), 'src/core.ts'), 'utf8');
    expect(coreSource).not.toMatch(/from\s+['"]react['"]/);
    expect(coreSource).not.toMatch(/require\(['"]react['"]\)/);

    const distCorePath = path.resolve(process.cwd(), 'dist/module/core.js');
    if (fs.existsSync(distCorePath)) {
      const distCore = fs.readFileSync(distCorePath, 'utf8');
      expect(distCore).not.toMatch(/from\s+['"]react['"]/);
      expect(distCore).not.toMatch(/require\(['"]react['"]\)/);
    }
  });

  it('hydrates via start(), notifies status subscribers, resolves hydrationPromise, and stops persisting after dispose()', async () => {
    const { storage, getStored } = createMockStorage({ count: 7, ephemeral: 'stored' });
    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-lifecycle',
      init: initialSnapshot,
      writeDelay: 1000,
      devtool: false,
      logging: false,
    });

    const seenStatuses: string[] = [core.getHydrationStatus().status];
    const unsubscribeStatus = core.subscribeHydrationStatus(() => {
      seenStatuses.push(core.getHydrationStatus().status);
    });

    expect(core.getHydrationStatus()).toEqual({
      status: 'idle',
      isHydrated: false,
      isHydrating: false,
      isPartial: false,
      error: undefined,
    });

    const dispose = await core.start();
    await core.hydrationPromise;

    expect(core.store.count).toBe(7);
    expect(core.store.ephemeral).toBe('stored');
    expect(seenStatuses).toEqual(['idle', 'hydrating', 'hydrated']);
    expect(core.getHydrationStatus()).toEqual({
      status: 'hydrated',
      isHydrated: true,
      isHydrating: false,
      isPartial: false,
      error: undefined,
    });

    core.store.setCount(8);
    await core.flush();
    expect(getStored()).toEqual({ count: 8, ephemeral: 'stored' });

    // Disposing flushes pending writes and unsubscribes from future mutations
    dispose();
    unsubscribeStatus();

    core.store.setCount(99);
    await core.flush();
    expect(getStored()).toEqual({ count: 8, ephemeral: 'stored' });
  });

  it('supports skipHydration, manual rehydrate(), flush(), and clearStorage()', async () => {
    const { storage, getStored, setStored } = createMockStorage({ count: 12, ephemeral: 'saved' });
    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-manual',
      init: initialSnapshot,
      skipHydration: true,
      writeDelay: 500,
      devtool: false,
      logging: false,
    });

    await expect(core.hydrationPromise).resolves.toBeUndefined();
    const dispose = await core.start();

    expect(core.store.count).toBe(0);
    expect(core.getHydrationStatus().status).toBe('idle');

    await core.rehydrate();
    await core.hydrationPromise;
    expect(core.store.count).toBe(12);
    expect(core.getHydrationStatus().status).toBe('hydrated');

    core.store.setCount(20);
    await core.flush();
    expect(getStored()).toEqual({ count: 20, ephemeral: 'saved' });

    await core.clearStorage();
    expect(getStored()).toBeNull();

    setStored({ count: 44, ephemeral: 'rehydrated-again' });
    await core.rehydrate();
    expect(core.store.count).toBe(44);
    expect(core.store.ephemeral).toBe('rehydrated-again');

    dispose();
  });

  it('enforces disallowList on both write and read', async () => {
    const { storage, getStored } = createMockStorage({
      count: 5,
      ephemeral: 'should-be-overridden',
    });

    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-disallow',
      init: initialSnapshot,
      disallowList: {
        ephemeral: 'fresh-ephemeral',
      },
      devtool: false,
      logging: false,
    });

    const dispose = await core.start();
    expect(core.store.count).toBe(5);
    expect(core.store.ephemeral).toBe('fresh-ephemeral');

    core.store.setCount(6);
    core.store.setEphemeral('secret-session');
    await core.flush();

    expect(getStored()).toEqual({ count: 6 });
    dispose();
  });

  it('applies partialize before writing to storage', async () => {
    const { storage, getStored } = createMockStorage(null);
    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-partialize',
      init: initialSnapshot,
      partialize: (snapshot) => ({ count: snapshot.count }),
      devtool: false,
      logging: false,
    });

    const dispose = await core.start();
    core.store.setCount(15);
    core.store.setEphemeral('ignored');
    await core.flush();

    expect(getStored()).toEqual({ count: 15 });
    dispose();
  });

  it('supports versioned envelopes and migrate() including legacy unversioned version 0', async () => {
    const { storage, getStored } = createMockStorage({ legacyCount: 21 });
    const migrate = vi.fn((persisted: unknown, persistedVersion: number) => {
      if (persistedVersion === 0) {
        const legacy = persisted as { legacyCount: number };
        return { count: legacy.legacyCount * 2, ephemeral: 'migrated-v2' };
      }
      return persisted;
    });
    const onHydrate = vi.fn<(store: unknown, meta: HydrationMeta) => void>();

    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-versioned',
      init: initialSnapshot,
      version: 2,
      migrate,
      onHydrate,
      devtool: false,
      logging: false,
    });

    const dispose = await core.start();

    expect(migrate).toHaveBeenCalledWith({ legacyCount: 21 }, 0);
    expect(core.store.count).toBe(42);
    expect(core.store.ephemeral).toBe('migrated-v2');
    expect(onHydrate).toHaveBeenCalledWith(core.store, {
      isPartial: false,
      persistedVersion: 0,
      recoveredPaths: [],
    });

    core.store.increment();
    await core.flush();
    expect(getStored()).toEqual({
      __mstPersistentStoreVersion: 2,
      snapshot: { count: 43, ephemeral: 'migrated-v2' },
    });

    dispose();
  });

  it('recovers valid fields with partialHydration and reports partial status', async () => {
    const { storage } = createMockStorage({
      count: 33,
      ephemeral: 12345, // invalid type for string
    });
    const onHydrate = vi.fn();

    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-partial-hydration',
      init: initialSnapshot,
      partialHydration: true,
      onHydrate,
      devtool: false,
      logging: false,
    });

    const dispose = await core.start();

    expect(core.store.count).toBe(33);
    expect(core.store.ephemeral).toBe('init-ephemeral');
    expect(core.getHydrationStatus()).toEqual({
      status: 'partial',
      isHydrated: true,
      isHydrating: false,
      isPartial: true,
      error: undefined,
    });
    expect(onHydrate).toHaveBeenCalledWith(core.store, {
      isPartial: true,
      persistedVersion: undefined,
      recoveredPaths: ['/ephemeral'],
    });

    dispose();
  });

  it('reports hydration errors via onHydrationError and status store', async () => {
    const readError = new Error('Storage read failed');
    const storage: StorageOptions = {
      getItem: vi.fn(async () => {
        throw readError;
      }),
      setItem: vi.fn(async () => {}),
      removeItem: vi.fn(async () => {}),
    };
    const onHydrationError = vi.fn<(error: unknown, context: HydrationErrorContext) => void>();

    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-error',
      init: initialSnapshot,
      onHydrationError,
      devtool: false,
      logging: false,
    });

    const dispose = await core.start();

    expect(onHydrationError).toHaveBeenCalledWith(readError, {
      phase: 'read',
      storageKey: 'core-error',
      persistedVersion: undefined,
    });
    expect(core.getHydrationStatus()).toEqual({
      status: 'error',
      isHydrated: false,
      isHydrating: false,
      isPartial: false,
      error: readError,
    });

    dispose();
  });

  it('syncs cross-tab storage events when syncTabs is enabled and stops after dispose()', async () => {
    const { storage } = createMockStorage({ count: 1, ephemeral: 'tab-1' });
    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-sync-tabs',
      init: initialSnapshot,
      syncTabs: true,
      devtool: false,
      logging: false,
    });

    const dispose = await core.start();
    expect(core.store.count).toBe(1);

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'core-sync-tabs',
        newValue: JSON.stringify({ count: 77, ephemeral: 'tab-2' }),
      })
    );

    await vi.waitFor(() => {
      expect(core.store.count).toBe(77);
      expect(core.store.ephemeral).toBe('tab-2');
    });

    dispose();

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'core-sync-tabs',
        newValue: JSON.stringify({ count: 88, ephemeral: 'tab-3' }),
      })
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(core.store.count).toBe(77);
  });

  it('waits for an in-flight setItem to settle before clearStorage() invokes removeItem', async () => {
    let stored: unknown = null;
    let resolveSetItem: (() => void) | null = null;
    const events: string[] = [];

    const storage: StorageOptions = {
      getItem: vi.fn(async () => stored),
      setItem: vi
        .fn(async (_key: string, value: unknown) => {
          stored = value;
        })
        .mockImplementationOnce(
          (_key: string, value: unknown) =>
            new Promise<void>((resolve) => {
              events.push('setItem:start');
              resolveSetItem = () => {
                stored = value;
                events.push('setItem:end');
                resolve();
              };
            })
        ),
      removeItem: vi.fn(async () => {
        events.push('removeItem');
        stored = null;
      }),
    };

    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-clear-race',
      init: initialSnapshot,
      writeDelay: 0,
      devtool: false,
      logging: false,
    });

    const dispose = await core.start();

    core.store.setCount(42);
    // Flush starts setItem synchronously via debounce.flush(), while setItem remains pending.
    const flushPromise = core.flush();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['setItem:start']);

    let cleared = false;
    const clearPromise = core.clearStorage().then(() => {
      cleared = true;
    });

    // Give microtasks a chance to run; removeItem must not have fired yet.
    await Promise.resolve();
    await Promise.resolve();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(cleared).toBe(false);

    // Settle the in-flight write; clearStorage should then removeItem and leave storage empty.
    resolveSetItem!();
    await Promise.all([flushPromise, clearPromise]);

    expect(events).toEqual(['setItem:start', 'setItem:end', 'removeItem']);
    expect(storage.removeItem).toHaveBeenCalledTimes(1);
    expect(stored).toBeNull();

    // Subsequent identical snapshot write must not be skipped after clearStorage() reset lastPersistedJson.
    core.store.setCount(43);
    core.store.setCount(42);
    await core.flush();
    expect(storage.setItem).toHaveBeenCalledTimes(2);
    expect(stored).toEqual({ count: 42, ephemeral: 'init-ephemeral' });

    dispose();
  });

  it('cancels in-flight start() via core.stop() while getItem is pending and resolves hydrationPromise', async () => {
    let resolveGetItem: ((value: unknown) => void) | null = null;
    const storage: StorageOptions = {
      getItem: vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            resolveGetItem = resolve;
          })
      ),
      setItem: vi.fn(async () => {}),
      removeItem: vi.fn(async () => {}),
    };

    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-stop-inflight',
      init: initialSnapshot,
      writeDelay: 0,
      devtool: false,
      logging: false,
    });

    const startPromise = core.start();
    expect(storage.getItem).toHaveBeenCalledTimes(1);

    // Stop before getItem settles.
    core.stop();
    await expect(core.hydrationPromise).resolves.toBeUndefined();

    // Settle getItem; cancelled startup must not hydrate, subscribe, or write.
    resolveGetItem!({ count: 99, ephemeral: 'from-storage' });
    const dispose = await startPromise;

    expect(core.store.count).toBe(0);
    core.store.setCount(123);
    await core.flush();
    expect(storage.setItem).not.toHaveBeenCalled();

    dispose();
  });

  it('cancels in-flight start({ signal }) when AbortController aborts while getItem is pending', async () => {
    let resolveGetItem: ((value: unknown) => void) | null = null;
    const storage: StorageOptions = {
      getItem: vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            resolveGetItem = resolve;
          })
      ),
      setItem: vi.fn(async () => {}),
      removeItem: vi.fn(async () => {}),
    };

    const core = createPersistentStoreCore(RootStore, {
      storage,
      storageKey: 'core-abort-inflight',
      init: initialSnapshot,
      writeDelay: 0,
      devtool: false,
      logging: false,
    });

    const controller = new AbortController();
    const startPromise = core.start({ signal: controller.signal });
    expect(storage.getItem).toHaveBeenCalledTimes(1);

    controller.abort();
    await expect(core.hydrationPromise).resolves.toBeUndefined();

    resolveGetItem!({ count: 55, ephemeral: 'from-storage' });
    const dispose = await startPromise;

    expect(core.store.count).toBe(0);
    core.store.setCount(200);
    await core.flush();
    expect(storage.setItem).not.toHaveBeenCalled();

    dispose();
  });

  it('passes {} instead of undefined to model.create() when init is omitted', () => {
    const preProcessSpy = vi.fn((snapshot: Record<string, unknown>) => snapshot);
    const OptionalModel = types
      .model('OptionalModel', {
        count: types.optional(types.number, 0),
      })
      .preProcessSnapshot((snapshot) => preProcessSpy(snapshot as Record<string, unknown>));

    const { storage } = createMockStorage();
    const core = createPersistentStoreCore(OptionalModel, {
      storage,
      storageKey: 'core-omit-init',
      devtool: false,
      logging: false,
    });

    expect(preProcessSpy).toHaveBeenCalled();
    expect(preProcessSpy).toHaveBeenCalledWith({});
    expect(preProcessSpy).not.toHaveBeenCalledWith(undefined);
    expect(core.store.count).toBe(0);
  });
});
