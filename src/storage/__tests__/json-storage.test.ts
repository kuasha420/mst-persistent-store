import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createJsonStorage,
  createWebStorage,
  RawStringStorage,
  StorageParseError,
} from '../json-storage';

describe('createJsonStorage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('synchronous backend (MMKV-like)', () => {
    it('serializes and deserializes values synchronously', () => {
      const map = new Map<string, string>();
      const mmkvLike: RawStringStorage = {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => {
          map.set(key, value);
        },
        removeItem: (key) => {
          map.delete(key);
        },
      };

      const storage = createJsonStorage(() => mmkvLike);
      const payload = { count: 42, nested: { ok: true } };

      const setResult = storage.setItem('store', payload);
      expect(setResult).toBeUndefined();
      expect(map.get('store')).toBe(JSON.stringify(payload));

      const got = storage.getItem('store');
      expect(got).toEqual(payload);
      expect(got).not.toBeInstanceOf(Promise);

      expect(storage.getItem('missing')).toBeNull();

      storage.removeItem('store');
      expect(storage.getItem('store')).toBeNull();
    });

    it('returns null when sync backend returns undefined', () => {
      const storage = createJsonStorage(() => ({
        getItem: () => undefined,
        setItem: () => {},
        removeItem: () => {},
      }));

      expect(storage.getItem('key')).toBeNull();
    });

    it('throws StorageParseError with cause on corrupt JSON', () => {
      const storage = createJsonStorage(() => ({
        getItem: () => '{not valid json',
        setItem: () => {},
        removeItem: () => {},
      }));

      let caught: unknown;
      try {
        storage.getItem('broken');
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(StorageParseError);
      expect(caught).toBeInstanceOf(Error);
      expect((caught as StorageParseError).name).toBe('StorageParseError');
      expect((caught as StorageParseError).cause).toBeInstanceOf(SyntaxError);
    });
  });

  describe('asynchronous backend (AsyncStorage-like)', () => {
    it('serializes and deserializes values asynchronously', async () => {
      const map = new Map<string, string>();
      const asyncLike: RawStringStorage = {
        getItem: async (key) => map.get(key) ?? null,
        setItem: async (key, value) => {
          map.set(key, value);
        },
        removeItem: async (key) => {
          map.delete(key);
        },
      };

      const storage = createJsonStorage(() => asyncLike);
      const payload = { user: 'alice', items: [1, 2, 3] };

      await storage.setItem('store', payload);
      await expect(storage.getItem('store')).resolves.toEqual(payload);
      await expect(storage.getItem('missing')).resolves.toBeNull();

      await storage.removeItem('store');
      await expect(storage.getItem('store')).resolves.toBeNull();
    });

    it('rejects with StorageParseError with cause on corrupt JSON', async () => {
      const storage = createJsonStorage(() => ({
        getItem: async () => '{corrupt',
        setItem: async () => {},
        removeItem: async () => {},
      }));

      let caught: unknown;
      try {
        await storage.getItem('broken');
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(StorageParseError);
      expect((caught as StorageParseError).cause).toBeInstanceOf(SyntaxError);
    });
  });

  describe('SSR-safe lazy getter', () => {
    it('returns null and no-ops when getter returns null or undefined', () => {
      const nullStorage = createJsonStorage(() => null);
      expect(nullStorage.getItem('a')).toBeNull();
      expect(() => nullStorage.setItem('a', { x: 1 })).not.toThrow();
      expect(() => nullStorage.removeItem('a')).not.toThrow();

      const undefinedStorage = createJsonStorage(() => undefined);
      expect(undefinedStorage.getItem('a')).toBeNull();
      expect(() => undefinedStorage.setItem('a', { x: 1 })).not.toThrow();
      expect(() => undefinedStorage.removeItem('a')).not.toThrow();
    });

    it('returns null and no-ops when getter throws (e.g. restricted window)', () => {
      const throwingStorage = createJsonStorage(() => {
        throw new Error('SecurityError: storage disabled');
      });

      expect(throwingStorage.getItem('a')).toBeNull();
      expect(() => throwingStorage.setItem('a', { x: 1 })).not.toThrow();
      expect(() => throwingStorage.removeItem('a')).not.toThrow();
    });

    it('invokes getter lazily on each operation', () => {
      const map = new Map<string, string>();
      const getter = vi.fn(() => ({
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
      }));

      const storage = createJsonStorage(getter);
      expect(getter).not.toHaveBeenCalled();

      storage.setItem('k', { a: 1 });
      storage.getItem('k');
      storage.removeItem('k');
      expect(getter).toHaveBeenCalledTimes(3);
    });
  });

  describe('custom replacer and reviver', () => {
    it('passes replacer and reviver to JSON.stringify and JSON.parse', () => {
      const map = new Map<string, string>();
      const storage = createJsonStorage(
        () => ({
          getItem: (k) => map.get(k) ?? null,
          setItem: (k, v) => {
            map.set(k, v);
          },
          removeItem: (k) => {
            map.delete(k);
          },
        }),
        {
          replacer: (key, value) => (key === 'secret' ? '[REDACTED]' : value),
          reviver: (key, value) =>
            key === 'count' && typeof value === 'number' ? value * 2 : value,
        }
      );

      storage.setItem('k', { secret: '123', count: 5 });
      expect(map.get('k')).toBe('{"secret":"[REDACTED]","count":5}');
      expect(storage.getItem('k')).toEqual({ secret: '[REDACTED]', count: 10 });
    });
  });

  describe('createWebStorage', () => {
    it('returns null / no-ops safely when window is undefined (SSR)', () => {
      vi.stubGlobal('window', undefined);
      const local = createWebStorage();
      const session = createWebStorage('session');

      expect(local.getItem('k')).toBeNull();
      expect(() => local.setItem('k', { a: 1 })).not.toThrow();
      expect(() => local.removeItem('k')).not.toThrow();
      expect(session.getItem('k')).toBeNull();
    });

    it('uses window.localStorage by default and window.sessionStorage when kind="session"', () => {
      const makeMockWebStorage = () => {
        const store = new Map<string, string>();
        return {
          getItem: vi.fn((k: string) => store.get(k) ?? null),
          setItem: vi.fn((k: string, v: string) => {
            store.set(k, v);
          }),
          removeItem: vi.fn((k: string) => {
            store.delete(k);
          }),
        };
      };

      const localStorage = makeMockWebStorage();
      const sessionStorage = makeMockWebStorage();
      vi.stubGlobal('window', { localStorage, sessionStorage });

      const local = createWebStorage('local');
      local.setItem('a', { v: 1 });
      expect(localStorage.setItem).toHaveBeenCalledWith('a', '{"v":1}');
      expect(local.getItem('a')).toEqual({ v: 1 });
      local.removeItem('a');
      expect(localStorage.removeItem).toHaveBeenCalledWith('a');

      const session = createWebStorage('session');
      session.setItem('b', { v: 2 });
      expect(sessionStorage.setItem).toHaveBeenCalledWith('b', '{"v":2}');
      expect(session.getItem('b')).toEqual({ v: 2 });
      session.removeItem('b');
      expect(sessionStorage.removeItem).toHaveBeenCalledWith('b');
    });
  });
});
