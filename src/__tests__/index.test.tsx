// @vitest-environment happy-dom
import { render, waitFor } from '@testing-library/react';
import { type Instance, type SnapshotIn, types } from 'mobx-state-tree';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import createPersistentStore, { type StorageOptions } from '../index';

const RootStore = types
  .model('PersistentStoreProviderTestStore', {
    count: types.number,
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
  }));

type RootStoreInstance = Instance<typeof RootStore>;
type RootStoreSnapshot = SnapshotIn<typeof RootStore>;

const initialSnapshot: RootStoreSnapshot = { count: 0 };

const createStorage = (storedValue: RootStoreSnapshot | null = null) => {
  const storage: StorageOptions = {
    getItem: vi.fn(async () => storedValue),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  };

  return storage;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createPersistentStore', () => {
  it('hydrates the store and invokes onHydrate', async () => {
    const storage = createStorage({ count: 4 });
    const onHydrate = vi.fn();
    const [PersistentStoreProvider] = createPersistentStore(
      RootStore,
      storage,
      initialSnapshot,
      undefined,
      {
        devtool: false,
        logging: false,
        onHydrate,
      }
    );

    render(<PersistentStoreProvider />);

    await waitFor(() => expect(onHydrate).toHaveBeenCalledTimes(1));
    expect((onHydrate.mock.calls[0][0] as RootStoreInstance).count).toBe(4);
  });

  it('only hydrates once when mounted in Strict Mode', async () => {
    const storage = createStorage({ count: 4 });
    const onHydrate = vi.fn();
    const [PersistentStoreProvider] = createPersistentStore(
      RootStore,
      storage,
      initialSnapshot,
      undefined,
      {
        devtool: false,
        logging: false,
        onHydrate,
      }
    );

    render(
      <StrictMode>
        <PersistentStoreProvider />
      </StrictMode>
    );

    await waitFor(() => expect(onHydrate).toHaveBeenCalledTimes(1));
  });

  it('disposes its persistence subscription on unmount', async () => {
    const storage = createStorage();
    const onHydrate = vi.fn();
    const [PersistentStoreProvider] = createPersistentStore(
      RootStore,
      storage,
      initialSnapshot,
      undefined,
      {
        devtool: false,
        logging: false,
        onHydrate,
        writeDelay: 0,
      }
    );
    const { unmount } = render(<PersistentStoreProvider />);

    await waitFor(() => expect(onHydrate).toHaveBeenCalledTimes(1));
    const store = onHydrate.mock.calls[0][0] as RootStoreInstance;

    store.increment();
    await waitFor(() => expect(storage.setItem).toHaveBeenCalledTimes(1));

    unmount();
    store.increment();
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
    const [PersistentStoreProvider] = createPersistentStore(
      RootStore,
      storage,
      initialSnapshot,
      undefined,
      {
        devtool: false,
        logging: false,
        onHydrate,
      }
    );
    const { unmount } = render(<PersistentStoreProvider />);

    unmount();
    resolveStorage({ count: 4 });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onHydrate).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
