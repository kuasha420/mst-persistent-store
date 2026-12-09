import localforage from 'localforage';
import type { StorageOptions } from './json-storage';

export { createJsonStorage, createWebStorage, StorageParseError } from './json-storage';
export type { JsonStorageOptions, RawStringStorage, StorageOptions } from './json-storage';

const getItem = (key: string) => localforage.getItem(key);

const setItem = (key: string, value: unknown) => localforage.setItem(key, value);

const removeItem = (key: string) => localforage.removeItem(key);

const defaultStorage: StorageOptions = {
  getItem,
  setItem,
  removeItem,
};

export default defaultStorage;
