import { types } from 'mobx-state-tree';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPersistentStore } from '../../index';
import { StorageParseError } from '../json-storage';

const mockLocalforage = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
}));

const mockAsyncStorage = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
}));

vi.mock('localforage', () => ({
  default: mockLocalforage,
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: mockAsyncStorage,
}));

import webStorage, {
  createJsonStorage as webCreateJsonStorage,
  createWebStorage as webCreateWebStorage,
  StorageParseError as WebStorageParseError,
  type StorageOptions as WebStorageOptions,
} from '../index';
import nativeStorage, {
  createJsonStorage as nativeCreateJsonStorage,
  createWebStorage as nativeCreateWebStorage,
  StorageParseError as NativeStorageParseError,
  type StorageOptions as NativeStorageOptions,
} from '../index.native';

describe('default web storage (src/storage/index.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates getItem, setItem, removeItem to localforage', async () => {
    mockLocalforage.getItem.mockResolvedValue({ count: 1 });
    mockLocalforage.setItem.mockResolvedValue(undefined);
    mockLocalforage.removeItem.mockResolvedValue(undefined);

    await expect(webStorage.getItem('key')).resolves.toEqual({ count: 1 });
    await webStorage.setItem('key', { count: 2 });
    await webStorage.removeItem('key');

    expect(mockLocalforage.getItem).toHaveBeenCalledWith('key');
    expect(mockLocalforage.setItem).toHaveBeenCalledWith('key', { count: 2 });
    expect(mockLocalforage.removeItem).toHaveBeenCalledWith('key');
  });
});

describe('default native storage (src/storage/index.native.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('parses valid JSON from AsyncStorage and returns null when empty', async () => {
    mockAsyncStorage.getItem.mockResolvedValueOnce('{"ok":true}');
    await expect(nativeStorage.getItem('k1')).resolves.toEqual({ ok: true });

    mockAsyncStorage.getItem.mockResolvedValueOnce(null);
    await expect(nativeStorage.getItem('k2')).resolves.toBeNull();
  });

  it('throws StorageParseError with SyntaxError cause on corrupt JSON', async () => {
    mockAsyncStorage.getItem.mockResolvedValueOnce('{bad-json');

    let caught: unknown;
    try {
      await nativeStorage.getItem('corrupt-key');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(StorageParseError);
    expect((caught as StorageParseError).cause).toBeInstanceOf(SyntaxError);
  });

  it('serializes setItem and delegates removeItem to AsyncStorage', async () => {
    mockAsyncStorage.setItem.mockResolvedValue(undefined);
    mockAsyncStorage.removeItem.mockResolvedValue(undefined);

    await nativeStorage.setItem('k', { a: 1 });
    await nativeStorage.removeItem('k');

    expect(mockAsyncStorage.setItem).toHaveBeenCalledWith('k', '{"a":1}');
    expect(mockAsyncStorage.removeItem).toHaveBeenCalledWith('k');
  });
});

describe('storage subpath exports and StorageOptions assignability', () => {
  it('re-exports createJsonStorage, createWebStorage, and StorageParseError from web and native storage entries', () => {
    expect(typeof webCreateJsonStorage).toBe('function');
    expect(typeof webCreateWebStorage).toBe('function');
    expect(webCreateJsonStorage).toBe(nativeCreateJsonStorage);
    expect(webCreateWebStorage).toBe(nativeCreateWebStorage);
    expect(WebStorageParseError).toBe(StorageParseError);
    expect(NativeStorageParseError).toBe(StorageParseError);
  });

  it('accepts defaultStorage and non-void RawStringStorage return values without casts', async () => {
    const TestStore = types.model('TestStore', {
      count: types.optional(types.number, 0),
    });

    const typedWebStorage: WebStorageOptions = webStorage;
    const typedNativeStorage: NativeStorageOptions = nativeStorage;

    const [Provider, useStore, control] = createPersistentStore(TestStore, {
      storage: typedWebStorage,
      skipHydration: true,
    });
    const [NativeProvider] = createPersistentStore(TestStore, {
      storage: typedNativeStorage,
      skipHydration: true,
    });

    expect(typeof Provider).toBe('function');
    expect(typeof NativeProvider).toBe('function');
    expect(typeof useStore).toBe('function');
    expect(control.store.count).toBe(0);

    // RawStringStorage returning non-void (e.g. MMKV v4 remove() -> boolean)
    const mmkvLike = webCreateJsonStorage(() => ({
      getItem: () => null,
      setItem: () => true,
      removeItem: () => true,
    }));

    expect(mmkvLike.setItem('k', { ok: true })).toBe(true);
    expect(mmkvLike.removeItem('k')).toBe(true);
  });
});
