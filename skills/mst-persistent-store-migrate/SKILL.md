---
name: mst-persistent-store-migrate
description: Step-by-step migration guide to upgrade an existing project from mst-persistent-store v1/v2/v3 to v4.0.0.
disable-model-invocation: true
---

# Migrate `mst-persistent-store` (v1/v2/v3 -> v4.0.0)

Follow this workflow when the user asks to upgrade an existing `mst-persistent-store` integration to `v4.0.0`.

## Step 1: Audit `package.json` & Tooling Compatibility

1. **Peer dependencies**:
   - `react`: must be `>=18.2 <20` (React 17 fails TypeScript `TS2694` on `React.JSX`).
   - `mobx-state-tree`: must be `>=7`. Note: `mobx-state-tree@^7.4.0` works with `mobx@6.x` if the project cannot upgrade to MobX 7 yet.
   - `mobx-devtools-mst`: moved to optional `peerDependencies`. Install it explicitly if `devtool: true` is used in development.
2. **ESM-only package**:
   - `mst-persistent-store@4.0.0` sets `"type": "module"` and ships ESM only (no CommonJS build).
   - Remove any `(createPersistentStore as any).default` interop hacks.
   - In React Native Jest `transformIgnorePatterns`, remove `use-async-effect` and keep `mst-persistent-store` so Jest transforms its ESM output:
     `'node_modules/(?!(react-native|@react-native|mst-persistent-store)/)'`.
3. **TypeScript `moduleResolution`**:
   - Subpath exports (`mst-persistent-store/storage`, `mst-persistent-store/core`) require TypeScript `>=5` with `moduleResolution: "bundler" | "node16" | "nodenext"`.
   - If the project uses TS `<5` or `moduleResolution: "node"`, import `createJsonStorage` and `createWebStorage` from the root `'mst-persistent-store'` entry instead of `'mst-persistent-store/storage'`.

## Step 2: Update `createPersistentStore` Calls & Tuple Destructuring

1. **Rewrite positional arguments to options object** (`storage` is now **required**):

   ```ts
   // Before (v1/v2/v3)
   const [Provider, useStore] = createPersistentStore(RootStore, storage, init, disallowList, {
     storageKey: 'my-store',
     writeDelay: 500,
   });

   // After (v4)
   const [Provider, useStore, control] = createPersistentStore(RootStore, {
     storage,
     init,
     disallowList,
     storageKey: 'my-store',
     writeDelay: 500,
   });
   ```

2. **Use the 3rd tuple element (`control`)**:
   - `control.store`: singleton MST instance (outside-React access).
   - `control.useHydrationStatus()`: replaces manual `hydrated` / `hydrating` model fields and `disallowList` boilerplate.
   - `control.hydrationPromise`: works with React 19 `use()` + `<Suspense>`.
   - `control.rehydrate()`, `control.flush()`, `control.clearStorage()`.

## Step 3: Update Storage Imports & Removed Internal Subpaths

- Replace `mst-persistent-store/dist/storage` with:
  - `import defaultStorage from 'mst-persistent-store/storage'` (uses `localforage` on Web, `AsyncStorage` on React Native), OR
  - `createWebStorage('local')` from `'mst-persistent-store'` (lightweight Web `localStorage`, no `localforage`), OR
  - `createJsonStorage(() => backend)` from `'mst-persistent-store'` for MMKV v4 (`createMMKV` + `.remove()`), AsyncStorage v3, or Expo Web (`createJsonStorage(() => AsyncStorage)` to avoid `localforage` on web).
- Replace removed `mst-persistent-store/dist/utils/merge` with MST's `applySnapshot` + `getSnapshot` or a small local `deepMerge` helper.

## Step 4: Handle Behavioral Changes & New Lifecycle Options

- **`clearStorageOnError` default changed**: Now `false` in v4 (preserves stored data on error). Explicitly pass `clearStorageOnError: true` if old wipe-on-error behavior is required.
- **Schema versioning & migrations**:
  - Set `version` + `migrate(persistedSnapshot, persistedVersion)` to store snapshots in a versioned envelope (`__mstPersistentStoreVersion`).
  - Existing unversioned v3 snapshots are passed to `migrate` with `persistedVersion = 0`.
  - Note: in `mobx-state-tree@9`, `NODE_ENV=production` disables `applySnapshot` typechecking, making `version` + `migrate` essential for production schema evolution (`partialHydration` is primarily a dev-mode safety net).
- **`onHydrate(store, meta)`**: Now receives `meta: { isPartial, persistedVersion?, recoveredPaths }`.
- **`partialize`**: Optional `(snapshot) => PartialDeep<SnapshotIn<T>>` transform applied before `disallowList` and storage writes.
- **React 19 Compiler**: If `babel-plugin-react-compiler` is enabled, add `'use no memo';` inside `observer()` components.

## Step 5: Verify

Run the project's `type-check`, `lint`, `test`, and `build` scripts to confirm a clean upgrade.
