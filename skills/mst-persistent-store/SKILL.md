---
name: mst-persistent-store
description: Guidance for building, configuring, hydrating, and debugging persistent MobX-State-Tree stores with mst-persistent-store v4.0.0 across React 18/19, Next.js App Router (SSR), Vite, React Native, Expo, and framework-agnostic mst-persistent-store/core (Vue, Svelte, vanilla, Node). Activate when working with createPersistentStore, createPersistentStoreCore, createWebStorage, createJsonStorage, storageKey, disallowList, partialize, partialHydration, version/migrate, useHydrationStatus, hydrationPromise, syncTabs, or flushOnPageHide.
---

# mst-persistent-store v4.0.0

Zero-dependency, ESM-first persistent store for **MobX-State-Tree** (`>=7`) + **React** (`>=18.2 <20`) & **React Native**, plus a framework-agnostic **core** (`mst-persistent-store/core`).

## Core API

### React (`mst-persistent-store`)

`createPersistentStore(store, options)` returns a 3-element tuple:

```ts
const [PersistentStoreProvider, usePersistentStore, control] = createPersistentStore(RootStore, {
  storage: createWebStorage('local'),
  init: { count: 0 },
});
```

- `PersistentStoreProvider`: Context provider accepting `{ children, fallback?, initialSnapshot? }`.
  - `fallback`: Rendered while `status` is `'idle'` or `'hydrating'`.
  - `initialSnapshot`: Creates an isolated per-provider MST instance (for SSR / request isolation) instead of using the singleton `control.store`.
- `usePersistentStore()`: Returns the `Instance<T>` from the nearest `PersistentStoreProvider`.
- `control`: Imperative and reactive handle (`PersistentStoreControl<T>`):
  - `store`: Eagerly created singleton MST `Instance<T>`.
  - `useHydrationStatus()`: React hook returning `{ status, isHydrated, isHydrating, isPartial, error }` where `status` is `'idle' | 'hydrating' | 'hydrated' | 'partial' | 'error'`.
  - `hydrationPromise`: Settles when the initial hydration attempt completes (resolves immediately if `skipHydration: true`). Works with React 19 `use(control.hydrationPromise)` + `<Suspense>`.
  - `rehydrate()`: Manually trigger hydration from storage into the singleton store.
  - `clearStorage()`: Cancel pending writes and remove the persisted key from storage.
  - `flush()`: Immediately write any pending debounced snapshot to storage.

### Framework-Agnostic (`mst-persistent-store/core`)

`createPersistentStoreCore(store, options)` returns `{ store, start, stop, rehydrate, flush, clearStorage, getHydrationStatus, subscribeHydrationStatus, hydrationPromise }` with zero React imports. Call `const dispose = await core.start({ signal })` to hydrate, enable devtools, and subscribe; call `dispose()` or `core.stop()` on teardown (also cancels in-flight startup). Also exports `hydrateStore`.

### Storage Adapters

- `createWebStorage(kind?: 'local' | 'session', options?: JsonStorageOptions)`: SSR-safe `localStorage` / `sessionStorage` adapter (returns `null` on read and no-ops on write when `window` is undefined).
- `createJsonStorage(() => rawStringStorage, options?: JsonStorageOptions)`: Wraps any sync or async `RawStringStorage` (`getItem`, `setItem`, `removeItem`), handles `JSON.stringify` / `JSON.parse` (with optional `{ replacer, reviver }`), and throws `StorageParseError` on corrupt JSON.
- `defaultStorage` (`import defaultStorage from 'mst-persistent-store/storage'`): Resolves to `localforage` on web and `@react-native-async-storage/async-storage` on React Native (`"react-native"` export condition).

## Key Options & Defaults

| Option                | Default             | Notes                                                                                      |
| --------------------- | ------------------- | ------------------------------------------------------------------------------------------ |
| `storage`             | **required**        | `StorageOptions` (`getItem`, `setItem`, `removeItem`)                                      |
| `init`                | `{}` if valid       | Required unless `{}` satisfies `SnapshotIn<T>`                                             |
| `disallowList`        | `undefined`         | Deep partial excluded from writes and restored on init/hydration                           |
| `partialize`          | `undefined`         | `(snapshot: SnapshotOut<T>) => PartialDeep<SnapshotIn<T>>` applied before disallow         |
| `storageKey`          | `'persistentStore'` | Key used in storage                                                                        |
| `writeDelay`          | `1500`              | Debounce delay (ms) before writing snapshots                                               |
| `logging`             | `isDev()`           | Diagnostic logging                                                                         |
| `devtool`             | `isDev()`           | `mobx-devtools-mst` integration in development (optional peer dep)                         |
| `partialHydration`    | `true`              | Surgically recover valid fields when stored data is partially invalid                      |
| `version`             | `undefined`         | Stores snapshots in `{ __mstPersistentStoreVersion: version, snapshot }` envelope          |
| `migrate`             | `undefined`         | `(persistedSnapshot, persistedVersion) => unknown \| Promise<unknown>`                     |
| `onHydrate`           | `undefined`         | `(store, meta: { isPartial, persistedVersion?, recoveredPaths }) => void \| Promise<void>` |
| `onHydrationError`    | `undefined`         | `(error, context: { phase, storageKey, persistedVersion? }) => void`                       |
| `clearStorageOnError` | `false`             | Preserves stored data on error by default; set `true` to wipe on failure                   |
| `skipHydration`       | `false`             | Skip automatic mount hydration; call `control.rehydrate()` manually                        |
| `flushOnPageHide`     | `true`              | Flush pending debounced writes on `pagehide` and `visibilitychange` (`hidden`)             |
| `syncTabs`            | `false`             | Listen to `window` `'storage'` events for `storageKey` and apply cross-tab updates         |

## Critical 2026 Pitfalls

- **React 19 Compiler**: When `babel-plugin-react-compiler` is enabled, add `'use no memo';` at the top of `observer()` components so the compiler does not memoize over MobX observable tracking.
- **Expo Web**: `mst-persistent-store/storage` resolves to `localforage` on web builds. Use `createJsonStorage(() => AsyncStorage)` from `'mst-persistent-store'` if you want to avoid bundling `localforage` on Expo Web.
- **Production schema evolution (`NODE_ENV=production`)**: `mobx-state-tree@9` disables `applySnapshot` runtime typechecking in production, so `partialHydration` acts primarily as a dev-mode safety net. Always define `version` + `migrate` for production schema changes.
- **TypeScript `< 5` or `moduleResolution: "node"`**: Legacy `moduleResolution: "node"` cannot resolve package `exports` subpaths (`mst-persistent-store/storage`, `mst-persistent-store/core`). Import `createJsonStorage` and `createWebStorage` from the root `'mst-persistent-store'` entry (works even on TS 4.8.4).
- **MobX 6 / React peer bounds**: `mobx-state-tree@^7.4.0` works cleanly with `mobx@6.x` if an app cannot upgrade to MobX 7 yet. React minimum is `>=18.2 <20` (React 17 fails `TS2694` on `React.JSX`).

## Framework Recipes

See [references/platform-recipes.md](references/platform-recipes.md) for copy-pasteable setups covering Next.js App Router, Vite / React SPA, React Native (AsyncStorage & MMKV v4), Expo, and framework-agnostic `mst-persistent-store/core`.
