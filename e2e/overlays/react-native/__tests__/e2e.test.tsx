import React from 'react';
import { Text, View } from 'react-native';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { observer } from 'mobx-react-lite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import defaultNativeStorage from 'mst-persistent-store/storage';
import { createRnTestStore } from '../src/stores/app-store';

jest.mock('@react-native-async-storage/async-storage', () => {
  const map = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => (map.has(key) ? (map.get(key) as string) : null)),
      setItem: jest.fn(async (key: string, value: string) => {
        map.set(key, value);
      }),
      removeItem: jest.fn(async (key: string) => {
        map.delete(key);
      }),
      clear: jest.fn(async () => {
        map.clear();
      }),
    },
  };
});

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

describe('React Native E2E contracts', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('resolves mst-persistent-store/storage to dist/module/storage/index.native.js', () => {
    const resolvedPath = require.resolve('mst-persistent-store/storage');
    expect(resolvedPath.replace(/\\/g, '/')).toMatch(/dist\/module\/storage\/index\.native\.js$/);
    expect(typeof defaultNativeStorage.getItem).toBe('function');
    expect(typeof defaultNativeStorage.setItem).toBe('function');
    expect(typeof defaultNativeStorage.removeItem).toBe('function');
  });

  it('runs safely with global.window = global (no addEventListener) and __DEV__ toggled', async () => {
    const prevWindow = global.window;
    const prevDev = global.__DEV__;
    global.window = global;
    global.__DEV__ = false;

    try {
      const [Provider, useStore, control] = createRnTestStore('e2e-rn-window-shim');
      const Probe = observer(() => {
        const store = useStore();
        return (
          <View>
            <Text testID="count">{store.count}</Text>
          </View>
        );
      });

      let renderer!: ReactTestRenderer;
      await act(async () => {
        renderer = TestRenderer.create(
          <Provider>
            <Probe />
          </Provider>
        );
      });
      await act(async () => {
        await control.hydrationPromise;
        await flushAsync();
      });

      expect(renderer.root.findByProps({ testID: 'count' }).props.children).toBe(0);
      await act(async () => {
        renderer.unmount();
      });
    } finally {
      global.window = prevWindow;
      global.__DEV__ = prevDev;
    }
  });

  it('persists mutations across unmount and remount via AsyncStorage', async () => {
    const key = 'e2e-rn-remount';
    const [Provider1, useStore1, control1] = createRnTestStore(key);
    const Screen1 = observer(() => {
      const store = useStore1();
      return (
        <View>
          <Text testID="label">{store.label}</Text>
          <Text testID="count">{store.count}</Text>
        </View>
      );
    });

    let renderer1!: ReactTestRenderer;
    await act(async () => {
      renderer1 = TestRenderer.create(
        <Provider1>
          <Screen1 />
        </Provider1>
      );
    });
    await act(async () => {
      await control1.hydrationPromise;
      await flushAsync();
    });

    await act(async () => {
      control1.store.increment();
      control1.store.setLabel('persisted-rn');
      await control1.flush();
    });

    await act(async () => {
      renderer1.unmount();
    });

    const [Provider2, useStore2, control2] = createRnTestStore(key);
    const Screen2 = observer(() => {
      const store = useStore2();
      return (
        <View>
          <Text testID="label">{store.label}</Text>
          <Text testID="count">{store.count}</Text>
        </View>
      );
    });

    let renderer2!: ReactTestRenderer;
    await act(async () => {
      renderer2 = TestRenderer.create(
        <Provider2>
          <Screen2 />
        </Provider2>
      );
    });
    await act(async () => {
      await control2.hydrationPromise;
      await flushAsync();
    });

    expect(renderer2.root.findByProps({ testID: 'count' }).props.children).toBe(1);
    expect(renderer2.root.findByProps({ testID: 'label' }).props.children).toBe('persisted-rn');

    await act(async () => {
      renderer2.unmount();
    });
  });
});
