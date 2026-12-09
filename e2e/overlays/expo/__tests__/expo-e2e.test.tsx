import React from 'react';
import { Text, View } from 'react-native';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { observer } from 'mobx-react-lite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createJsonStorage,
  StorageParseError,
  type HydrationMeta,
} from 'mst-persistent-store';
import defaultStorage from 'mst-persistent-store/storage';
import {
  createExpoPersistentStore,
  INITIAL_EXPO_SNAPSHOT,
} from '../src/store';

jest.mock('@react-native-async-storage/async-storage', () => {
  const map = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) =>
        map.has(key) ? (map.get(key) as string) : null,
      ),
      setItem: jest.fn(async (key: string, value: string) => {
        map.set(key, value);
      }),
      removeItem: jest.fn(async (key: string) => {
        map.delete(key);
      }),
      clear: jest.fn(async () => {
        map.clear();
      }),
      __map: map,
    },
  };
});

function createSecureStoreMock() {
  const map = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) =>
      map.has(key) ? (map.get(key) as string) : null,
    ),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      map.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      map.delete(key);
    }),
    __map: map,
  };
}

describe('Expo + mst-persistent-store v4 E2E', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    jest.clearAllMocks();
    const asyncMap = (AsyncStorage as unknown as { __map: Map<string, string> })
      .__map;
    asyncMap.clear();
  });

  describe.each([
    {
      name: 'Expo SecureStore-shaped adapter via createJsonStorage',
      makeStorage: () => {
        const secureStore = createSecureStoreMock();
        const storage = createJsonStorage(() => ({
          getItem: (k) => secureStore.getItemAsync(k),
          setItem: (k, v) => secureStore.setItemAsync(k, v),
          removeItem: (k) => secureStore.deleteItemAsync(k),
        }));
        return {
          storage,
          rawGet: (k: string) => secureStore.getItemAsync(k),
          rawSet: (k: string, v: string) => secureStore.setItemAsync(k, v),
        };
      },
    },
    {
      name: 'defaultStorage from mst-persistent-store/storage',
      makeStorage: () => ({
        storage: defaultStorage,
        rawGet: (k: string) => AsyncStorage.getItem(k),
        rawSet: (k: string, v: string) => AsyncStorage.setItem(k, v),
      }),
    },
  ])('6 General Surface-Area checks with $name', ({ makeStorage }) => {
    it('1. Cold mount + fallback + onHydrate + useHydrationStatus()', async () => {
      const { storage } = makeStorage();
      let hydratedMeta: HydrationMeta | null = null;

      const [Provider, useStore, control] = createExpoPersistentStore(storage, {
        storageKey: 'expo-surface-1',
        onHydrate: (_store, meta) => {
          hydratedMeta = meta;
        },
      });

      const Probe = observer(() => {
        const store = useStore();
        const status = control.useHydrationStatus();
        return (
          <View>
            <Text testID="status">{status.status}</Text>
            <Text testID="isHydrated">{String(status.isHydrated)}</Text>
            <Text testID="tag">{store.tags.get('expo/sdk~58')}</Text>
            <Text testID="date">{store.updatedAt.getTime()}</Text>
          </View>
        );
      });

      let tree!: ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(
          <Provider fallback={<Text testID="fallback">Loading...</Text>}>
            <Probe />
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
      expect(tree.root.findByProps({ testID: 'tag' }).props.children).toBe(1);
      expect(tree.root.findByProps({ testID: 'date' }).props.children).toBe(
        1700000000000,
      );

      await act(async () => {
        tree.unmount();
      });
    });

    it('2. Remount persistence after flush()', async () => {
      const { storage } = makeStorage();

      const [Provider1, , control1] = createExpoPersistentStore(storage, {
        storageKey: 'expo-surface-2',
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
        control1.store.setMode('dark');
        control1.store.setLabel('expo-persisted');
        control1.store.addNote('n2', 'Second Note');
        control1.store.selectNote('n2');
        control1.store.setTag('expo/sdk~58', 58);
        await control1.flush();
      });

      await act(async () => {
        tree1.unmount();
      });

      const [Provider2, useStore2, control2] = createExpoPersistentStore(
        storage,
        {
          storageKey: 'expo-surface-2',
        },
      );

      const Reader2 = observer(() => {
        const store = useStore2();
        return (
          <View>
            <Text testID="mode">{store.mode}</Text>
            <Text testID="label">{store.label}</Text>
            <Text testID="activeNote">{store.activeNote?.id ?? 'none'}</Text>
            <Text testID="tag">{store.tags.get('expo/sdk~58')}</Text>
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

      expect(tree2.root.findByProps({ testID: 'mode' }).props.children).toBe(
        'dark',
      );
      expect(tree2.root.findByProps({ testID: 'label' }).props.children).toBe(
        'expo-persisted',
      );
      expect(
        tree2.root.findByProps({ testID: 'activeNote' }).props.children,
      ).toBe('n2');
      expect(tree2.root.findByProps({ testID: 'tag' }).props.children).toBe(58);

      await act(async () => {
        tree2.unmount();
      });
    });

    it('3. Write-time disallowList + partialize + no-op skip', async () => {
      const { storage, rawGet } = makeStorage();
      const setItemSpy = jest.spyOn(storage, 'setItem');

      const [Provider, , control] = createExpoPersistentStore(storage, {
        storageKey: 'expo-surface-3',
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
        control.store.setTransientPreview('ephemeral-preview');
        control.store.setApiToken('secret-expo-token');
        control.store.setLabel('saved-label');
        await control.flush();
      });

      const persistedRaw = await rawGet('expo-surface-3');
      expect(persistedRaw).not.toBeNull();
      const parsed = JSON.parse(persistedRaw!);
      expect(parsed.__mstPersistentStoreVersion).toBe(2);
      expect(parsed.snapshot.label).toBe('saved-label');
      expect(parsed.snapshot.transientPreview).toBeUndefined();
      expect(parsed.snapshot.apiToken).toBe('');
      expect(setItemSpy).toHaveBeenCalledTimes(1);

      setItemSpy.mockClear();
      await act(async () => {
        control.store.setTransientPreview('another-ephemeral');
        await control.flush();
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(setItemSpy).not.toHaveBeenCalled();

      await act(async () => {
        tree.unmount();
      });
    });

    it('4. Legacy v3 (version 0) -> v2 migration', async () => {
      const { storage, rawSet } = makeStorage();

      await rawSet(
        'expo-surface-4',
        JSON.stringify({
          mode: 'dark',
          title: 'Legacy Expo Title',
          tags: { 'expo/sdk~58': 50 },
        }),
      );

      const [Provider, useStore, control] = createExpoPersistentStore(storage, {
        storageKey: 'expo-surface-4',
      });

      const Reader = observer(() => {
        const store = useStore();
        return (
          <View>
            <Text testID="mode">{store.mode}</Text>
            <Text testID="label">{store.label}</Text>
            <Text testID="tag">{store.tags.get('expo/sdk~58')}</Text>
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

      expect(tree.root.findByProps({ testID: 'label' }).props.children).toBe(
        'Legacy Expo Title',
      );
      expect(tree.root.findByProps({ testID: 'mode' }).props.children).toBe(
        'dark',
      );
      expect(tree.root.findByProps({ testID: 'tag' }).props.children).toBe(50);

      await act(async () => {
        tree.unmount();
      });
    });

    it('5. Partial hydration (isPartial: true + dangling ref) + corrupt JSON StorageParseError (clearStorageOnError: false)', async () => {
      const { storage, rawSet, rawGet } = makeStorage();
      await rawSet(
        'expo-surface-5a',
        JSON.stringify({
          __mstPersistentStoreVersion: 2,
          snapshot: {
            ...INITIAL_EXPO_SNAPSHOT,
            mode: 'invalid-mode',
            notes: [{ id: 'n1', body: 'Only N1' }],
            activeNote: null,
            featuredNote: 'missing-note-id',
          },
        }),
      );

      let partialMeta: HydrationMeta | null = null;
      const [ProviderA, , controlA] = createExpoPersistentStore(storage, {
        storageKey: 'expo-surface-5a',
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
      expect(controlA.store.featuredNote.id).toBe('n1');

      await act(async () => {
        treeA.unmount();
      });

      const corruptPayload = '{corrupt-expo-json';
      await rawSet('expo-surface-5b', corruptPayload);

      let caughtError: unknown = null;
      const [ProviderB, , controlB] = createExpoPersistentStore(storage, {
        storageKey: 'expo-surface-5b',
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
      expect(await rawGet('expo-surface-5b')).toBe(corruptPayload);

      await act(async () => {
        treeB.unmount();
      });
    });

    it('6. control.rehydrate() and control.clearStorage()', async () => {
      const { storage, rawSet, rawGet } = makeStorage();

      const [Provider, , control] = createExpoPersistentStore(storage, {
        storageKey: 'expo-surface-6',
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
        'expo-surface-6',
        JSON.stringify({
          __mstPersistentStoreVersion: 2,
          snapshot: {
            ...INITIAL_EXPO_SNAPSHOT,
            label: 'rehydrated-expo-label',
          },
        }),
      );

      await act(async () => {
        await control.rehydrate();
      });
      expect(control.store.label).toBe('rehydrated-expo-label');

      await act(async () => {
        await control.flush();
      });
      expect(await rawGet('expo-surface-6')).not.toBeNull();

      await act(async () => {
        await control.clearStorage();
      });
      expect(await rawGet('expo-surface-6')).toBeNull();

      await act(async () => {
        tree.unmount();
      });
    });
  });
});
