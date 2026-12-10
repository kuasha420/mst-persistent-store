// @vitest-environment happy-dom
import { act, render, screen, waitFor } from '@testing-library/react';
import { type Instance, type SnapshotIn, types } from 'mobx-state-tree';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import createPersistentStore, {
  type HydrationErrorContext,
  type HydrationMeta,
  type StorageOptions,
} from '../index';

const RootStore = types
  .model('PersistentStoreProviderTestStore', {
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

const OptionalInitStore = types
  .model('OptionalInitStore', {
    count: types.optional(types.number, 10),
    label: types.optional(types.string, 'default'),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
  }));

type RootStoreInstance = Instance<typeof RootStore>;
type RootStoreSnapshot = SnapshotIn<typeof RootStore>;

const initialSnapshot: RootStoreSnapshot = { count: 0, ephemeral: 'init-ephemeral' };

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
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createPersistentStore v4', () => {
  it('supports optional init when {} satisfies SnapshotIn<T>', async () => {
    const { storage } = createMockStorage();
    const [PersistentStoreProvider, useStore, control] = createPersistentStore(OptionalInitStore, {
      storage,
      devtool: false,
      logging: false,
    });

    const Reader = () => {
      const store = useStore();
      return <span data-testid="count">{store.count}</span>;
    };

    render(
      <PersistentStoreProvider>
        <Reader />
      </PersistentStoreProvider>
    );

    await control.hydrationPromise;
    expect(screen.getByTestId('count').textContent).toBe('10');
    expect(control.store.label).toBe('default');
  });

  it('hydrates the store and invokes onHydrate with HydrationMeta', async () => {
    const { storage } = createMockStorage({ count: 4 });
    const onHydrate = vi.fn<(store: RootStoreInstance, meta: HydrationMeta) => void>();

    const [PersistentStoreProvider] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      devtool: false,
      logging: false,
      onHydrate,
    });

    render(<PersistentStoreProvider />);

    await waitFor(() => expect(onHydrate).toHaveBeenCalledTimes(1));
    expect(onHydrate.mock.calls[0][0].count).toBe(4);
    expect(onHydrate.mock.calls[0][1]).toEqual({
      isPartial: false,
      persistedVersion: undefined,
      recoveredPaths: [],
    });
  });

  it('only hydrates once when mounted in Strict Mode', async () => {
    const { storage } = createMockStorage({ count: 4 });
    const onHydrate = vi.fn();

    const [PersistentStoreProvider] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      devtool: false,
      logging: false,
      onHydrate,
    });

    render(
      <StrictMode>
        <PersistentStoreProvider />
      </StrictMode>
    );

    await waitFor(() => expect(onHydrate).toHaveBeenCalledTimes(1));
  });

  it('disposes its persistence subscription on unmount', async () => {
    const { storage } = createMockStorage();
    const onHydrate = vi.fn();

    const [PersistentStoreProvider] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      devtool: false,
      logging: false,
      onHydrate,
      writeDelay: 0,
    });

    const { unmount } = render(<PersistentStoreProvider />);

    await waitFor(() => expect(onHydrate).toHaveBeenCalledTimes(1));
    const store = onHydrate.mock.calls[0][0] as RootStoreInstance;

    act(() => {
      store.increment();
    });
    await waitFor(() => expect(storage.setItem).toHaveBeenCalledTimes(1));

    unmount();
    act(() => {
      store.increment();
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it('does not hydrate or subscribe after unmounting before storage resolves', async () => {
    let resolveStorage: (value: RootStoreSnapshot | null) => void = () => undefined;
    const storage: StorageOptions = {
      getItem: vi.fn(
        () =>
          new Promise<RootStoreSnapshot | null>((resolve) => {
            resolveStorage = resolve;
          })
      ),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const onHydrate = vi.fn();

    const [PersistentStoreProvider] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      devtool: false,
      logging: false,
      onHydrate,
    });

    const { unmount } = render(<PersistentStoreProvider />);

    unmount();
    resolveStorage({ count: 4 });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onHydrate).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('wraps versioned snapshots in envelope and runs sync/async migrate including legacy v3 (version 0)', async () => {
    // 1. Legacy unversioned v3 data -> persistedVersion = 0
    const { storage: legacyStorage } = createMockStorage({ count: 7 });
    const migrateSync = vi.fn((raw: unknown, fromVersion: number) => {
      const record = raw as { count: number };
      return { count: record.count + fromVersion + 10 };
    });
    const onHydrateLegacy = vi.fn();

    const [LegacyProvider, , legacyControl] = createPersistentStore(RootStore, {
      storage: legacyStorage,
      init: initialSnapshot,
      version: 2,
      migrate: migrateSync,
      onHydrate: onHydrateLegacy,
      devtool: false,
      logging: false,
      writeDelay: 0,
    });

    render(<LegacyProvider />);
    await legacyControl.hydrationPromise;

    expect(migrateSync).toHaveBeenCalledWith({ count: 7 }, 0);
    expect(legacyControl.store.count).toBe(17);
    expect(onHydrateLegacy).toHaveBeenCalledWith(legacyControl.store, {
      isPartial: false,
      persistedVersion: 0,
      recoveredPaths: [],
    });

    // Writes use version envelope
    act(() => {
      legacyControl.store.increment();
    });
    await waitFor(() => expect(legacyStorage.setItem).toHaveBeenCalledTimes(1));
    expect(legacyStorage.setItem).toHaveBeenCalledWith('persistentStore', {
      __mstPersistentStoreVersion: 2,
      snapshot: { count: 18, ephemeral: 'init-ephemeral' },
    });

    // 2. Async migrate from version 1 -> 3
    const { storage: v1Storage } = createMockStorage({
      __mstPersistentStoreVersion: 1,
      snapshot: { count: 5 },
    });
    const migrateAsync = vi.fn(async (raw: unknown, fromVersion: number) => {
      await Promise.resolve();
      const record = raw as { count: number };
      return { count: record.count * (fromVersion + 2) };
    });

    const [V3Provider, , v3Control] = createPersistentStore(RootStore, {
      storage: v1Storage,
      init: initialSnapshot,
      version: 3,
      migrate: migrateAsync,
      devtool: false,
      logging: false,
    });

    render(<V3Provider />);
    await v3Control.hydrationPromise;

    expect(migrateAsync).toHaveBeenCalledWith({ count: 5 }, 1);
    expect(v3Control.store.count).toBe(15);
  });

  it('falls back to partial hydration when version mismatches and migrate is omitted', async () => {
    const { storage } = createMockStorage({
      __mstPersistentStoreVersion: 1,
      snapshot: { count: 42, ephemeral: 999 },
    });
    const onHydrate = vi.fn();

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      version: 2,
      onHydrate,
      devtool: false,
      logging: false,
    });

    const StatusView = () => {
      const status = control.useHydrationStatus();
      return <span data-testid="status">{status.status}</span>;
    };

    render(
      <PersistentStoreProvider>
        <StatusView />
      </PersistentStoreProvider>
    );

    await control.hydrationPromise;
    expect(control.store.count).toBe(42);
    expect(control.store.ephemeral).toBe('init-ephemeral');
    expect(screen.getByTestId('status').textContent).toBe('partial');
    expect(onHydrate).toHaveBeenCalledWith(control.store, {
      isPartial: true,
      persistedVersion: 1,
      recoveredPaths: ['/ephemeral'],
    });
  });

  it('handles migration errors without wiping storage by default, and wipes when clearStorageOnError is true', async () => {
    const migrationError = new Error('migrate boom');

    const { storage: safeStorage } = createMockStorage({
      __mstPersistentStoreVersion: 1,
      snapshot: { count: 5 },
    });
    const onHydrationErrorSafe = vi.fn<(err: unknown, ctx: HydrationErrorContext) => void>();

    const [SafeProvider, , safeControl] = createPersistentStore(RootStore, {
      storage: safeStorage,
      init: initialSnapshot,
      version: 2,
      migrate: () => {
        throw migrationError;
      },
      onHydrationError: onHydrationErrorSafe,
      devtool: false,
      logging: false,
    });

    const SafeStatus = () => {
      const s = safeControl.useHydrationStatus();
      return (
        <span data-testid="safe-status">
          {s.status}:{String((s.error as Error | undefined)?.message)}
        </span>
      );
    };

    render(
      <SafeProvider>
        <SafeStatus />
      </SafeProvider>
    );
    await safeControl.hydrationPromise;

    expect(screen.getByTestId('safe-status').textContent).toBe('error:migrate boom');
    expect(onHydrationErrorSafe).toHaveBeenCalledWith(migrationError, {
      phase: 'migrate',
      storageKey: 'persistentStore',
      persistedVersion: 1,
    });
    expect(safeStorage.removeItem).not.toHaveBeenCalled();

    // Now with clearStorageOnError: true
    const { storage: wipeStorage } = createMockStorage({
      __mstPersistentStoreVersion: 1,
      snapshot: { count: 5 },
    });
    const [WipeProvider, , wipeControl] = createPersistentStore(RootStore, {
      storage: wipeStorage,
      init: initialSnapshot,
      version: 2,
      migrate: () => {
        throw migrationError;
      },
      clearStorageOnError: true,
      devtool: false,
      logging: false,
    });

    render(<WipeProvider />);
    await wipeControl.hydrationPromise;
    expect(wipeStorage.removeItem).toHaveBeenCalledWith('persistentStore');
  });

  it('reports strict hydration error when partialHydration is false', async () => {
    const { storage } = createMockStorage({ count: 'not-a-number' });
    const onHydrationError = vi.fn();

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      partialHydration: false,
      onHydrationError,
      devtool: false,
      logging: false,
    });

    const StatusView = () => {
      const s = control.useHydrationStatus();
      return <span data-testid="strict-status">{s.status}</span>;
    };

    render(
      <PersistentStoreProvider>
        <StatusView />
      </PersistentStoreProvider>
    );
    await control.hydrationPromise;

    expect(screen.getByTestId('strict-status').textContent).toBe('error');
    expect(onHydrationError).toHaveBeenCalledTimes(1);
    expect(onHydrationError.mock.calls[0][1]).toEqual({
      phase: 'hydrate',
      storageKey: 'persistentStore',
      persistedVersion: undefined,
    });
  });

  it('filters disallowList and partialize at write time and skips redundant no-op writes', async () => {
    const { storage } = createMockStorage({ count: 2, ephemeral: 'stale-disk' });

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      disallowList: { ephemeral: 'init-ephemeral' },
      partialize: (snap) => ({ count: snap.count, ephemeral: snap.ephemeral }),
      writeDelay: 0,
      devtool: false,
      logging: false,
    });

    render(<PersistentStoreProvider />);
    await control.hydrationPromise;

    // Disallowed field was restored from disallowList instead of stale disk value
    expect(control.store.count).toBe(2);
    expect(control.store.ephemeral).toBe('init-ephemeral');

    // Mutating only the disallowed field should NOT write to storage (no-op skip)
    act(() => {
      control.store.setEphemeral('secret-session-token');
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(storage.setItem).not.toHaveBeenCalled();

    // Mutating persisted field writes without the disallowed field
    act(() => {
      control.store.setCount(3);
    });
    await waitFor(() => expect(storage.setItem).toHaveBeenCalledTimes(1));
    expect(storage.setItem).toHaveBeenCalledWith('persistentStore', { count: 3 });

    // Mutating disallowed field again still skips redundant write
    act(() => {
      control.store.setEphemeral('another-token');
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it('exposes control.flush, control.clearStorage, and control.rehydrate', async () => {
    const { storage, getStored } = createMockStorage({ count: 1 });

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      writeDelay: 5000,
      skipHydration: true,
      devtool: false,
      logging: false,
    });

    render(<PersistentStoreProvider />);
    await control.hydrationPromise;

    // skipHydration: true leaves store at init until rehydrate() is called
    expect(control.store.count).toBe(0);

    await act(async () => {
      await control.rehydrate();
    });
    expect(control.store.count).toBe(1);

    // Mutate with long writeDelay, then flush immediately
    act(() => {
      control.store.setCount(99);
    });
    expect(storage.setItem).not.toHaveBeenCalled();

    await act(async () => {
      await control.flush();
    });
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect((getStored() as { count: number }).count).toBe(99);

    await act(async () => {
      await control.clearStorage();
    });
    expect(storage.removeItem).toHaveBeenCalledWith('persistentStore');
    expect(getStored()).toBeNull();
  });

  it('renders fallback while hydrating and isolates stores when initialSnapshot is provided', async () => {
    const resolvers: Array<(val: unknown) => void> = [];
    const storage: StorageOptions = {
      getItem: vi.fn(
        () =>
          new Promise((resolve) => {
            resolvers.push(resolve);
          })
      ),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };

    const [PersistentStoreProvider, useStore] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      devtool: false,
      logging: false,
    });

    const Consumer = ({ testId }: { testId: string }) => {
      const store = useStore();
      return <span data-testid={testId}>{store.count}</span>;
    };

    render(
      <>
        <PersistentStoreProvider
          initialSnapshot={{ count: 100 }}
          fallback={<span data-testid="fallback">Loading...</span>}
        >
          <Consumer testId="store-a" />
        </PersistentStoreProvider>
        <PersistentStoreProvider initialSnapshot={{ count: 200 }}>
          <Consumer testId="store-b" />
        </PersistentStoreProvider>
      </>
    );

    expect(screen.getByTestId('fallback').textContent).toBe('Loading...');
    expect(screen.queryByTestId('store-a')).toBeNull();
    expect(screen.getByTestId('store-b').textContent).toBe('200');

    resolvers.forEach((resolve) => resolve(null));
    await waitFor(() => expect(screen.getByTestId('store-a').textContent).toBe('100'));
    expect(screen.getByTestId('store-b').textContent).toBe('200');
  });

  it('flushes pending writes on pagehide and visibilitychange when flushOnPageHide is true', async () => {
    const { storage } = createMockStorage();

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      writeDelay: 10000,
      flushOnPageHide: true,
      devtool: false,
      logging: false,
    });

    render(<PersistentStoreProvider />);
    await control.hydrationPromise;

    act(() => {
      control.store.setCount(11);
    });
    expect(storage.setItem).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    await waitFor(() => expect(storage.setItem).toHaveBeenCalledTimes(1));

    act(() => {
      control.store.setCount(22);
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(storage.setItem).toHaveBeenCalledTimes(2));
  });

  it('syncs across tabs via storage events without echoing back to storage', async () => {
    const { storage } = createMockStorage({ count: 1 });

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      syncTabs: true,
      writeDelay: 0,
      devtool: false,
      logging: false,
    });

    render(<PersistentStoreProvider />);
    await control.hydrationPromise;
    expect(control.store.count).toBe(1);

    const event = new StorageEvent('storage', {
      key: 'persistentStore',
      newValue: JSON.stringify({ count: 55 }),
    });

    act(() => {
      window.dispatchEvent(event);
    });

    await waitFor(() => expect(control.store.count).toBe(55));
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('cancels a pending debounced local write when a cross-tab storage event arrives', async () => {
    const { storage } = createMockStorage({ count: 1, ephemeral: 'init-ephemeral' });

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      syncTabs: true,
      writeDelay: 80,
      devtool: false,
      logging: false,
    });

    render(<PersistentStoreProvider />);
    await control.hydrationPromise;
    expect(control.store.count).toBe(1);

    act(() => {
      control.store.setCount(10);
    });
    expect(storage.setItem).not.toHaveBeenCalled();

    const event = new StorageEvent('storage', {
      key: 'persistentStore',
      newValue: JSON.stringify({ count: 77, ephemeral: 'remote' }),
    });

    act(() => {
      window.dispatchEvent(event);
    });

    await waitFor(() => expect(control.store.count).toBe(77));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(control.store.count).toBe(77);
  });

  it('ignores an in-flight cross-tab storage event migration after unmount', async () => {
    const { storage } = createMockStorage(null);
    let resolveMigration!: (value: RootStoreSnapshot) => void;
    const migrate = vi.fn(
      () =>
        new Promise<RootStoreSnapshot>((resolve) => {
          resolveMigration = resolve;
        })
    );

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      syncTabs: true,
      version: 2,
      migrate,
      writeDelay: 0,
      devtool: false,
      logging: false,
    });

    const { unmount } = render(<PersistentStoreProvider />);
    await control.hydrationPromise;
    expect(control.store.count).toBe(0);

    const event = new StorageEvent('storage', {
      key: 'persistentStore',
      newValue: JSON.stringify({
        __mstPersistentStoreVersion: 1,
        snapshot: { count: 99, ephemeral: 'remote' },
      }),
    });

    act(() => {
      window.dispatchEvent(event);
    });

    await waitFor(() => expect(migrate).toHaveBeenCalledTimes(1));

    unmount();
    resolveMigration({ count: 99, ephemeral: 'remote' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(control.store.count).toBe(0);
    expect(control.store.ephemeral).toBe('init-ephemeral');
  });

  it('does not clear lastPersistedJson when an older in-flight write rejects after a newer write succeeds', async () => {
    let rejectFirstWrite!: (error: Error) => void;
    const setItem = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstWrite = reject;
          })
      )
      .mockImplementation(async () => undefined);

    const storage: StorageOptions = {
      getItem: vi.fn(async () => null),
      setItem,
      removeItem: vi.fn(async () => undefined),
    };

    const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
      storage,
      init: initialSnapshot,
      writeDelay: 0,
      devtool: false,
      logging: false,
    });

    render(<PersistentStoreProvider />);
    await control.hydrationPromise;

    act(() => {
      control.store.setCount(1);
    });
    await waitFor(() => expect(setItem).toHaveBeenCalledTimes(1));

    act(() => {
      control.store.setCount(2);
    });
    await waitFor(() => expect(setItem).toHaveBeenCalledTimes(2));

    rejectFirstWrite(new Error('stale write failed'));
    await new Promise((resolve) => setTimeout(resolve, 20));

    act(() => {
      control.store.setCount(3);
      control.store.setCount(2);
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(setItem).toHaveBeenCalledTimes(2);
  });

  it('safely mounts, hydrates, and unmounts when window/document lack addEventListener (React Native)', async () => {
    const { storage } = createMockStorage({ count: 7 });

    const overrideProp = (target: object, key: string) => {
      const hadOwn = Object.prototype.hasOwnProperty.call(target, key);
      const origDesc = Object.getOwnPropertyDescriptor(target, key);
      Object.defineProperty(target, key, {
        value: undefined,
        configurable: true,
        writable: true,
      });
      return () => {
        if (hadOwn && origDesc) {
          Object.defineProperty(target, key, origDesc);
        } else {
          delete (target as Record<string, unknown>)[key];
        }
      };
    };

    const restores = [
      overrideProp(window, 'addEventListener'),
      overrideProp(window, 'removeEventListener'),
      overrideProp(document, 'addEventListener'),
      overrideProp(document, 'removeEventListener'),
    ];

    try {
      const [PersistentStoreProvider, , control] = createPersistentStore(RootStore, {
        storage,
        init: initialSnapshot,
        flushOnPageHide: true,
        syncTabs: true,
        devtool: false,
        logging: false,
      });

      const { unmount } = render(<PersistentStoreProvider />);
      await control.hydrationPromise;
      expect(control.store.count).toBe(7);
      expect(() => unmount()).not.toThrow();
    } finally {
      for (const restore of restores) {
        restore();
      }
    }
  });
});
