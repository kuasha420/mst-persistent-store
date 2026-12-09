import { beforeEach, describe, expect, it, vi } from 'vitest';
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

import webStorage from '../index';
import nativeStorage from '../index.native';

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
