# Upgrading from v3 to v4

## Minimum Requirements

- **React `>=18.2 <20`**: React 17 is not supported and will fail TypeScript checks (`TS2694` on `React.JSX`).
- **`mobx-state-tree >=7`**: Upgrading from MST 6 to `mobx-state-tree@^7.4.0` works cleanly while staying on `mobx` `6.x` — no forced MobX 7 upgrade is required.
- **TypeScript**: `>=4.8` for the root `'mst-persistent-store'` entry; `>=5` with `moduleResolution: "bundler" | "node16" | "nodenext"` for the `'mst-persistent-store/storage'` subpath.
  - **`moduleResolution: "node"` fallback**: Older React Native or Next.js `tsconfig.json` setups using `moduleResolution: "node"` cannot resolve package `exports` subpaths. Import `createJsonStorage` and `createWebStorage` directly from `'mst-persistent-store'` (the root entry) instead of `'mst-persistent-store/storage'`.

## Breaking Changes & Migration Steps

### 1. Options-object signature

`createPersistentStore` now takes `(RootStore, options)` instead of positional arguments `(RootStore, storage, init, disallowList, options)`, and returns a 3-element tuple `[Provider, useStore, control]`.

```ts
// v3
const [Provider, useStore] = createPersistentStore(
  RootStore,
  defaultStorage,
  { count: 0 },
  { ui: { open: false } },
  { storageKey: 'my-store', writeDelay: 500 }
);

// v4
const [Provider, useStore, control] = createPersistentStore(RootStore, {
  storage: defaultStorage,
  init: { count: 0 },
  disallowList: { ui: { open: false } },
  storageKey: 'my-store',
  writeDelay: 500,
});
```

### 2. Eliminate `hydrated` / `hydrating` boilerplate

Replace manual `hydrated` model fields and `disallowList` workarounds with `control.useHydrationStatus()`.

```ts
// v3
const RootStore = types.model({
  count: types.number,
  hydrated: types.optional(types.boolean, false),
});
const [Provider, useStore] = createPersistentStore(
  RootStore,
  defaultStorage,
  { count: 0 },
  { hydrated: false }
);

// v4
const RootStore = types.model({
  count: types.number,
});
const [Provider, useStore, storeControl] = createPersistentStore(RootStore, {
  storage: defaultStorage,
  init: { count: 0 },
});

// Inside React:
const { isHydrated, isHydrating } = storeControl.useHydrationStatus();
```

### 3. ESM-only package & React Native Jest / CJS interop

- `package.json` now sets `"type": "module"` and ships ESM only (no CommonJS build).
- Delete legacy `(createPersistentStore as any).default` interop hacks — use standard named or default imports.
- In React Native Jest `transformIgnorePatterns`, remove `use-async-effect` (no longer a dependency) and keep `mst-persistent-store` so Jest transforms its ESM output:

  ```js
  transformIgnorePatterns: ['node_modules/(?!(react-native|@react-native|mst-persistent-store)/)'];
  ```

### 4. Replacing `mst-persistent-store/dist/storage`

- For the built-in `localforage` (Web) or `AsyncStorage` (React Native) default, import from `mst-persistent-store/storage`.
- For a smaller Web bundle without `localforage`, use `createWebStorage('local')` (backed by `window.localStorage`) from `'mst-persistent-store'`.
- For React Native MMKV or AsyncStorage v3, use `createJsonStorage`:

  ```ts
  // MMKV v3
  import { MMKV } from 'react-native-mmkv';
  import { createJsonStorage } from 'mst-persistent-store';

  const mmkv = new MMKV({ id: 'app-storage' });
  const storage = createJsonStorage(() => ({
    getItem: (key) => mmkv.getString(key) ?? null,
    setItem: (key, value) => mmkv.set(key, value),
    removeItem: (key) => mmkv.delete(key),
  }));
  ```

  ```ts
  // MMKV v4 (Nitro: createMMKV + .remove())
  import { createMMKV } from 'react-native-mmkv';
  import { createJsonStorage } from 'mst-persistent-store';

  const mmkv = createMMKV({ id: 'app-storage' });
  const storage = createJsonStorage(() => ({
    getItem: (key) => mmkv.getString(key) ?? null,
    setItem: (key, value) => mmkv.set(key, value),
    removeItem: (key) => mmkv.remove(key),
  }));
  ```

  ```ts
  // AsyncStorage v3
  import { createAsyncStorage } from '@react-native-async-storage/async-storage';
  import { createJsonStorage } from 'mst-persistent-store';

  const asyncStorage = createAsyncStorage('app-storage');
  const storage = createJsonStorage(() => asyncStorage);
  ```

### 5. Replacing `mst-persistent-store/dist/utils/merge`

The internal `dist/utils/merge` subpath has been removed. If you relied on it to reset or merge snapshots, use MST's `applySnapshot` + `getSnapshot` or a small local deep-merge helper:

```ts
import { applySnapshot, getSnapshot, type IAnyStateTreeNode } from 'mobx-state-tree';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge<T extends Record<string, unknown>>(
  target: T,
  source: Record<string, unknown>
): T {
  const result: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    result[key] =
      isPlainObject(value) && isPlainObject(result[key]) ? deepMerge(result[key], value) : value;
  }
  return result as T;
}

// Example: merge partial defaults into an MST node
function mergeIntoNode(node: IAnyStateTreeNode, patch: Record<string, unknown>) {
  applySnapshot(node, deepMerge(getSnapshot(node), patch));
}
```

### 6. `mobx-devtools-mst` moved to optional `peerDependencies`

It is no longer bundled as a runtime dependency. Install `mobx-devtools-mst` in your app if you rely on `devtool: true`.

### 7. `clearStorageOnError` defaults to `false`

In v3, hydration errors cleared stored data by default. In v4, stored data is preserved by default unless you set `clearStorageOnError: true`.

### 8. Versioned migrations & `onHydrate` metadata

`onHydrate(store, meta)` now receives `meta: { isPartial, persistedVersion?, recoveredPaths }`. If you enable `version`, existing unversioned v3 snapshots are passed to `migrate(persisted, fromVersion)` with `fromVersion = 0`.
