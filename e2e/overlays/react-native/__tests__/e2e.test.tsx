import React from 'react';
import { Text, View } from 'react-native';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { observer } from 'mobx-react-lite';
import AsyncStorage, {
  createAsyncStorage,
} from '@react-native-async-storage/async-storage';
import {
  createJsonStorage,
  StorageParseError,
  type HydrationMeta,
  type RawStringStorage,
} from 'mst-persistent-store';
import defaultNativeStorage from 'mst-persistent-store/storage';
import {
  AppStoreModel,
  createAppPersistentStore,
  INITIAL_APP_SNAPSHOT,
} from '../src/stores/app-store';

jest.mock('@react-native-async-storage/async-storage', () => {
  const createScopedMapStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: jest.fn(async (key: string) =>
        map.has(key) ? (map.get(key) as string) : null,
      ),
      setItem: jest.fn(async (key: string, value: string) => {
        map.set(key, value);
      }),
      removeItem: jest.fn(async (key: string) => {
        map.delete(key);
      }),
      getMany: jest.fn(async (keys: string[]) =>
        Object.fromEntries(keys.map((k) => [k, map.get(k) ?? null])),
      ),
      setMany: jest.fn(async (entries: Record<string, string>) => {
        for (const [k, v] of Object.entries(entries)) {
          map.set(k, v);
        }
      }),
      removeMany: jest.fn(async (keys: string[]) => {
        for (const k of keys) {
          map.delete(k);
        }
      }),
      getAllKeys: jest.fn(async () => Array.from(map.keys())),
      clear: jest.fn(async () => {
        map.clear();
      }),
      __map: map,
    };
  };

  const defaultInstance = createScopedMapStorage();
  const scopedInstances = new Map<
    string,
    ReturnType<typeof createScopedMapStorage>
  >();

  return {
    __esModule: true,
    default: defaultInstance,
    createAsyncStorage: jest.fn((databaseName: string) => {
      if (!scopedInstances.has(databaseName)) {
        scopedInstances.set(databaseName, createScopedMapStorage());
      }
      return scopedInstances.get(databaseName)!;
    }),
  };
});

function createMMKV() {
  const store = new Map<string, string>();
  return {
    getString: jest.fn((key: string) => store.get(key)),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    remove: jest.fn((key: string): boolean => store.delete(key)),
    __store: store,
  };
}

function createMMKVAdapter(mmkv: ReturnType<typeof createMMKV>): RawStringStorage {
  return {
    getItem: (key) => mmkv.getString(key) ?? null,
    setItem: (key, value) => {
      mmkv.set(key, value);
    },
    removeItem: (key) => mmkv.remove(key),
  };
}

const flushMicrotasks = async () => {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
  });
};

describe('RN + mst-persistent-store v4 E2E', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    jest.clearAllMocks();
  });

  it('resolves mst-persistent-store/storage via react-native export condition to index.native.js', async () => {
    const resolvedPath = require.resolve('mst-persistent-store/storage');
    expect(resolvedPath).toMatch(/index\.native\.js$/);

    await defaultNativeStorage.setItem('rn-native-check', { ok: true });
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      'rn-native-check',
      JSON.stringify({ ok: true }),
    );
    const loaded = await defaultNativeStorage.getItem('rn-native-check');
    expect(loaded).toEqual({ ok: true });
    await defaultNativeStorage.removeItem('rn-native-check');
  });

  it('handles global.window = global (no addEventListener) and __DEV__ toggle safely', async () => {
    const prevWindow = (global as Record<string, unknown>).window;
    const prevDev = (global as Record<string, unknown>).__DEV__;

    try {
      (global as Record<string, unknown>).window = global;
      expect(typeof (global.window as unknown as Record<string, unknown>).addEventListener).toBe(
        'undefined',
      );

      for (const devFlag of [true, false]) {
        (global as Record<string, unknown>).__DEV__ = devFlag;
        const mmkv = createMMKV();
        const storage = createJsonStorage(() => createMMKVAdapter(mmkv));
        const [Provider, useStore, control] = createAppPersistentStore(storage, {
          storageKey: `dev-toggle-${String(devFlag)}`,
          syncTabs: true,
          flushOnPageHide: true,
        });

        const Reader = observer(() => {
          const store = useStore();
          return <Text testID="theme">{store.theme}</Text>;
        });

        let tree!: ReactTestRenderer;
        await act(async () => {
          tree = TestRenderer.create(
            <Provider fallback={<Text>Loading...</Text>}>
              <Reader />
            </Provider>,
          );
        });
        await act(async () => {
          await control.hydrationPromise;
        });

        expect(tree.root.findByProps({ testID: 'theme' }).props.children).toBe(
          'system',
        );
        await act(async () => {
          tree.unmount();
        });
      }
    } finally {
      (global as Record<string, unknown>).window = prevWindow;
      (global as Record<string, unknown>).__DEV__ = prevDev;
    }
  });

  describe.each([
    {
      name: 'AsyncStorage v3 scoped (createAsyncStorage)',
      makeStorage: () => {
        const scoped = createAsyncStorage('rn-app');
        return {
          storage: createJsonStorage(() => scoped),
          rawGet: (k: string) => scoped.getItem(k),
          rawSet: (k: string, v: string) => scoped.setItem(k, v),
        };
      },
    },
    {
      name: 'MMKV v4 Nitro mock (createMMKV)',
      makeStorage: () => {
        const mmkv = createMMKV();
        return {
          storage: createJsonStorage(() => createMMKVAdapter(mmkv)),
          rawGet: async (k: string) => mmkv.getString(k) ?? null,
          rawSet: async (k: string, v: string) => {
            mmkv.set(k, v);
          },
        };
      },
    },
  ])('6 General Surface-Area checks with $name', ({ makeStorage }) => {
    it('1. Cold mount + fallback + onHydrate + useHydrationStatus()', async () => {
      const { storage } = makeStorage();
      let hydratedMeta: HydrationMeta | null = null;

      const [Provider, useStore, control] = createAppPersistentStore(storage, {
        storageKey: 'surface-1',
        onHydrate: (_store, meta) => {
          hydratedMeta = meta;
        },
      });

      const StatusProbe = observer(() => {
        const store = useStore();
        const status = control.useHydrationStatus();
        return (
          <View>
            <Text testID="status">{status.status}</Text>
            <Text testID="isHydrated">{String(status.isHydrated)}</Text>
            <Text testID="counter">{store.counters.get('folder/sub~item')}</Text>
            <Text testID="date">{store.profile.lastLoginAt.getTime()}</Text>
          </View>
        );
      });

      let tree!: ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(
          <Provider fallback={<Text testID="fallback">Hydrating...</Text>}>
            <StatusProbe />
          </Provider>,
        );
      });

      await act(async () => {
        await control.hydrationPromise;
      });

      expect(hydratedMeta).not.toBeNull();
      expect(hydratedMeta!.isPartial).toBe(false);
      expect(tree.root.findByProps({ testID: 'status' }).props.children).toBe(
        'hydrated',
      );
      expect(
        tree.root.findByProps({ testID: 'isHydrated' }).props.children,
      ).toBe('true');
      expect(
        tree.root.findByProps({ testID: 'counter' }).props.children,
      ).toBe(1);
      expect(tree.root.findByProps({ testID: 'date' }).props.children).toBe(
        1700000000000,
      );

      await act(async () => {
        tree.unmount();
      });
    });

    it('2. Remount persistence after flush()', async () => {
      const { storage } = makeStorage();

      const [Provider1, , control1] = createAppPersistentStore(storage, {
        storageKey: 'surface-2',
      });

      let tree1!: ReactTestRenderer;
      await act(async () => {
        tree1 = TestRenderer.create(
          <Provider1>
            <Text>Mount 1</Text>
          </Provider1>,
        );
      });
      await act(async () => {
        await control1.hydrationPromise;
      });

      await act(async () => {
        control1.store.setTheme('dark');
        control1.store.setNickname('persisted-nick');
        control1.store.addTask('t2', 'Second Task');
        control1.store.selectTask('t2');
        control1.store.setCounter('folder/sub~item', 42);
        control1.store.setCounter('a/b~c', 99);
        control1.store.setBio('RN Engineer');
        await control1.flush();
      });

      await act(async () => {
        tree1.unmount();
      });

      const [Provider2, useStore2, control2] = createAppPersistentStore(
        storage,
        {
          storageKey: 'surface-2',
        },
      );

      const Reader2 = observer(() => {
        const store = useStore2();
        return (
          <View>
            <Text testID="theme">{store.theme}</Text>
            <Text testID="nick">{store.nickname}</Text>
            <Text testID="selected">{store.selectedTask?.id ?? 'none'}</Text>
            <Text testID="slashTilde">
              {store.counters.get('folder/sub~item')}
            </Text>
            <Text testID="bio">{store.profile.bio}</Text>
          </View>
        );
      });

      let tree2!: ReactTestRenderer;
      await act(async () => {
        tree2 = TestRenderer.create(
          <Provider2>
            <Reader2 />
          </Provider2>,
        );
      });
      await act(async () => {
        await control2.hydrationPromise;
      });

      expect(tree2.root.findByProps({ testID: 'theme' }).props.children).toBe(
        'dark',
      );
      expect(tree2.root.findByProps({ testID: 'nick' }).props.children).toBe(
        'persisted-nick',
      );
      expect(
        tree2.root.findByProps({ testID: 'selected' }).props.children,
      ).toBe('t2');
      expect(
        tree2.root.findByProps({ testID: 'slashTilde' }).props.children,
      ).toBe(42);
      expect(tree2.root.findByProps({ testID: 'bio' }).props.children).toBe(
        'RN Engineer',
      );

      await act(async () => {
        tree2.unmount();
      });
    });

    it('3. Write-time disallowList + partialize + no-op skip', async () => {
      const { storage, rawGet } = makeStorage();
      const setItemSpy = jest.spyOn(storage, 'setItem');

      const [Provider, , control] = createAppPersistentStore(storage, {
        storageKey: 'surface-3',
      });

      let tree!: ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(
          <Provider>
            <Text>Mount</Text>
          </Provider>,
        );
      });
      await act(async () => {
        await control.hydrationPromise;
      });

      setItemSpy.mockClear();

      await act(async () => {
        control.store.setTransientDraft('should-not-persist');
        control.store.setSecretToken('super-secret');
        control.store.setNickname('saved-nick');
        await control.flush();
      });

      const persistedRaw = await rawGet('surface-3');
      expect(persistedRaw).not.toBeNull();
      const parsed = JSON.parse(persistedRaw!);
      expect(parsed.__mstPersistentStoreVersion).toBe(2);
      expect(parsed.snapshot.nickname).toBe('saved-nick');
      expect(parsed.snapshot.transientDraft).toBeUndefined();
      expect(parsed.snapshot.secretToken).toBe('');
      expect(setItemSpy).toHaveBeenCalledTimes(1);

      setItemSpy.mockClear();
      await act(async () => {
        control.store.setTransientDraft('another-transient-edit');
        await control.flush();
      });
      await flushMicrotasks();
      expect(setItemSpy).not.toHaveBeenCalled();

      await act(async () => {
        tree.unmount();
      });
    });

    it('4. Legacy v3 (version 0) -> v2 migration', async () => {
      const { storage, rawSet } = makeStorage();

      await rawSet(
        'surface-4',
        JSON.stringify({
          theme: 'dark',
          userName: 'Legacy RN User',
          bio: 'From v3',
          lastLoginAt: 1650000000000,
          counters: { 'folder/sub~item': 77, 'a/b~c': 88 },
        }),
      );

      let capturedMeta: HydrationMeta | null = null;
      const [Provider, useStore, control] = createAppPersistentStore(storage, {
        storageKey: 'surface-4',
        onHydrate: (_store, meta) => {
          capturedMeta = meta;
        },
      });

      const Reader = observer(() => {
        const store = useStore();
        return (
          <View>
            <Text testID="name">{store.profile.displayName}</Text>
            <Text testID="theme">{store.theme}</Text>
            <Text testID="counter">{store.counters.get('folder/sub~item')}</Text>
          </View>
        );
      });

      let tree!: ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(
          <Provider>
            <Reader />
          </Provider>,
        );
      });
      await act(async () => {
        await control.hydrationPromise;
      });

      expect(capturedMeta).not.toBeNull();
      expect(tree.root.findByProps({ testID: 'name' }).props.children).toBe(
        'Legacy RN User',
      );
      expect(tree.root.findByProps({ testID: 'theme' }).props.children).toBe(
        'dark',
      );
      expect(
        tree.root.findByProps({ testID: 'counter' }).props.children,
      ).toBe(77);

      await act(async () => {
        tree.unmount();
      });
    });

    it('5. Partial hydration (isPartial: true + dangling ref) + corrupt JSON StorageParseError (clearStorageOnError: false)', async () => {
      const { storage, rawSet, rawGet } = makeStorage();
      await rawSet(
        'surface-5a',
        JSON.stringify({
          __mstPersistentStoreVersion: 2,
          snapshot: {
            ...INITIAL_APP_SNAPSHOT,
            theme: 'invalid-theme',
            tasks: [{ id: 't1', title: 'Only T1', completed: false }],
            selectedTask: null,
            featuredTask: 'missing-task-id',
          },
        }),
      );

      let partialMeta: HydrationMeta | null = null;
      const [ProviderA, , controlA] = createAppPersistentStore(storage, {
        storageKey: 'surface-5a',
        onHydrate: (_store, meta) => {
          partialMeta = meta;
        },
      });

      let treeA!: ReactTestRenderer;
      await act(async () => {
        treeA = TestRenderer.create(
          <ProviderA>
            <Text>Partial</Text>
          </ProviderA>,
        );
      });
      await act(async () => {
        await controlA.hydrationPromise;
      });

      expect((partialMeta as HydrationMeta | null)?.isPartial).toBe(true);
      expect(controlA.useHydrationStatus).toBeDefined();
      expect(controlA.store.featuredTask.id).toBe('t1');

      await act(async () => {
        treeA.unmount();
      });

      const corruptPayload = '{not-valid-json:::';
      await rawSet('surface-5b', corruptPayload);

      let caughtError: unknown = null;
      const [ProviderB, , controlB] = createAppPersistentStore(storage, {
        storageKey: 'surface-5b',
        clearStorageOnError: false,
        onHydrationError: (err) => {
          caughtError = err;
        },
      });

      let treeB!: ReactTestRenderer;
      await act(async () => {
        treeB = TestRenderer.create(
          <ProviderB>
            <Text>Corrupt</Text>
          </ProviderB>,
        );
      });
      await act(async () => {
        await controlB.hydrationPromise;
      });

      expect(caughtError).toBeInstanceOf(StorageParseError);
      expect(await rawGet('surface-5b')).toBe(corruptPayload);

      await act(async () => {
        treeB.unmount();
      });
    });

    it('6. control.rehydrate() and control.clearStorage()', async () => {
      const { storage, rawSet, rawGet } = makeStorage();

      const [Provider, , control] = createAppPersistentStore(storage, {
        storageKey: 'surface-6',
      });

      let tree!: ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(
          <Provider>
            <Text>Control</Text>
          </Provider>,
        );
      });
      await act(async () => {
        await control.hydrationPromise;
      });

      await rawSet(
        'surface-6',
        JSON.stringify({
          __mstPersistentStoreVersion: 2,
          snapshot: {
            ...INITIAL_APP_SNAPSHOT,
            nickname: 'rehydrated-from-external',
          },
        }),
      );

      await act(async () => {
        await control.rehydrate();
      });
      expect(control.store.nickname).toBe('rehydrated-from-external');

      await act(async () => {
        await control.flush();
      });
      expect(await rawGet('surface-6')).not.toBeNull();

      await act(async () => {
        await control.clearStorage();
      });
      expect(await rawGet('surface-6')).toBeNull();

      await act(async () => {
        tree.unmount();
      });
    });
  });

  it('exposes valid MST AppStoreModel', () => {
    const snap = AppStoreModel.create(INITIAL_APP_SNAPSHOT);
    expect(snap.theme).toBe('system');
  });
});
