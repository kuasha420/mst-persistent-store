import React from 'react';
import { Text, View } from 'react-native';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { observer } from 'mobx-react-lite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createExpoTestStore } from '../src/store';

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

describe('Expo E2E smoke test', () => {
  it('hydrates and persists across remount with jest-expo and AsyncStorage', async () => {
    await AsyncStorage.clear();
    const key = 'e2e-expo-remount';

    const [Provider1, useStore1, control1] = createExpoTestStore(key);
    const Screen1 = observer(() => {
      const store = useStore1();
      return (
        <View>
          <Text testID="note">{store.note}</Text>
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
      control1.store.setNote('persisted-expo');
      await control1.flush();
    });

    await act(async () => {
      renderer1.unmount();
    });

    const [Provider2, useStore2, control2] = createExpoTestStore(key);
    const Screen2 = observer(() => {
      const store = useStore2();
      return (
        <View>
          <Text testID="count">{store.count}</Text>
          <Text testID="note">{store.note}</Text>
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
    expect(renderer2.root.findByProps({ testID: 'note' }).props.children).toBe('persisted-expo');

    await act(async () => {
      renderer2.unmount();
    });
  });
});
