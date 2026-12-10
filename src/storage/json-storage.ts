export interface StorageOptions {
  setItem: (key: string, value: unknown) => Promise<unknown> | unknown;
  getItem: (key: string) => Promise<unknown | null> | unknown | null;
  removeItem: (key: string) => Promise<unknown> | unknown;
}

export interface RawStringStorage {
  getItem: (key: string) => string | null | undefined | Promise<string | null | undefined>;
  setItem: (key: string, value: string) => unknown | Promise<unknown>;
  removeItem: (key: string) => unknown | Promise<unknown>;
}

export interface JsonStorageOptions {
  replacer?: (key: string, value: unknown) => unknown;
  reviver?: (key: string, value: unknown) => unknown;
}

export class StorageParseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageParseError';
  }
}

const isPromiseLike = <T>(value: unknown): value is PromiseLike<T> =>
  value !== null &&
  (typeof value === 'object' || typeof value === 'function') &&
  typeof (value as PromiseLike<T>).then === 'function';

export function createJsonStorage(
  getStorage: () => RawStringStorage | null | undefined,
  options?: JsonStorageOptions
): StorageOptions {
  const resolveStorage = (): RawStringStorage | null | undefined => {
    try {
      return getStorage();
    } catch {
      return null;
    }
  };

  const parseValue = (key: string, raw: string | null | undefined): unknown | null => {
    if (raw === null || raw === undefined) {
      return null;
    }
    try {
      return JSON.parse(raw, options?.reviver);
    } catch (error) {
      throw new StorageParseError(`Failed to parse stored JSON for key "${key}"`, {
        cause: error,
      });
    }
  };

  return {
    getItem: (key: string) => {
      const storage = resolveStorage();
      if (!storage) {
        return null;
      }
      const raw = storage.getItem(key);
      if (isPromiseLike<string | null | undefined>(raw)) {
        return raw.then((value) => parseValue(key, value));
      }
      return parseValue(key, raw);
    },
    setItem: (key: string, value: unknown) => {
      const storage = resolveStorage();
      if (!storage) {
        return;
      }
      const serialized = JSON.stringify(value, options?.replacer);
      return storage.setItem(key, serialized);
    },
    removeItem: (key: string) => {
      const storage = resolveStorage();
      if (!storage) {
        return;
      }
      return storage.removeItem(key);
    },
  };
}

export function createWebStorage(
  kind: 'local' | 'session' = 'local',
  options?: JsonStorageOptions
): StorageOptions {
  return createJsonStorage(
    () =>
      typeof window !== 'undefined'
        ? kind === 'session'
          ? window.sessionStorage
          : window.localStorage
        : null,
    options
  );
}
