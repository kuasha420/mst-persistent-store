import AsyncStorage from '@react-native-async-storage/async-storage';
import { StorageParseError, type StorageOptions } from './json-storage';

export { createJsonStorage, createWebStorage, StorageParseError } from './json-storage';
export type { JsonStorageOptions, RawStringStorage, StorageOptions } from './json-storage';

const getItem = async (key: string) => {
  const item = await AsyncStorage.getItem(key);
  if (!item) {
    return null;
  }
  try {
    return JSON.parse(item);
  } catch (error) {
    throw new StorageParseError(`Failed to parse stored JSON for key "${key}"`, {
      cause: error,
    });
  }
};

const setItem = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value));

const removeItem = (key: string) => AsyncStorage.removeItem(key);

const defaultStorage: StorageOptions = {
  getItem,
  setItem,
  removeItem,
};

export default defaultStorage;
