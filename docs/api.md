# API Reference (`mst-persistent-store` v4)

## Peer Dependencies

| Package                                     | Requirement  | Optional | Notes                                                                                                     |
| ------------------------------------------- | ------------ | -------- | --------------------------------------------------------------------------------------------------------- |
| `react`                                     | `>=18.2 <20` | Yes      | Required only for the root React entry (`mst-persistent-store`); optional for `mst-persistent-store/core` |
| `mobx-state-tree`                           | `>=7`        | No       | Used for models, snapshots, and runtime validation                                                        |
| `localforage`                               | `>=1.10`     | Yes      | Required only if using `mst-persistent-store/storage` on Web                                              |
| `@react-native-async-storage/async-storage` | `>=1.20`     | Yes      | Required only if using `mst-persistent-store/storage` on React Native                                     |
| `mobx-devtools-mst`                         | `>=0.9`      | Yes      | Required only when `devtool` is enabled in development                                                    |

> **Note:** If you use `createWebStorage('local')` or `createJsonStorage(() => mmkv)`, you do **not** need `localforage` or `@react-native-async-storage/async-storage`.

---

## `createPersistentStore(store, options)`

Returns `readonly [PersistentStoreProvider, usePersistentStore, control]`.

### Options

| Option                | Type                                                                                    | Default             | Description                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------- |
| `storage`             | `StorageOptions`                                                                        | **required**        | Adapter with `getItem`, `setItem`, and `removeItem`                                             |
| `init`                | `SnapshotIn<T>`                                                                         | `{}` if valid       | Initial snapshot before hydration (required unless `{}` satisfies `SnapshotIn<T>`)              |
| `disallowList`        | `PartialDeep<SnapshotIn<T>>`                                                            | `undefined`         | Subtree stripped on write and restored on init/hydration                                        |
| `partialize`          | `(snapshot: SnapshotOut<T>) => PartialDeep<SnapshotIn<T>>`                              | `undefined`         | Transform outgoing snapshot before `disallowList` and storage write                             |
| `storageKey`          | `string`                                                                                | `'persistentStore'` | Key used in storage                                                                             |
| `writeDelay`          | `number`                                                                                | `1500`              | Debounce delay (ms) before writing snapshots                                                    |
| `logging`             | `boolean`                                                                               | `isDev()`           | Enable diagnostic logging                                                                       |
| `devtool`             | `boolean`                                                                               | `isDev()`           | Enable `mobx-devtools-mst` integration in development                                           |
| `partialHydration`    | `boolean`                                                                               | `true`              | Recover valid fields when stored data is partially invalid                                      |
| `version`             | `number`                                                                                | `undefined`         | Schema version number for versioned storage envelopes                                           |
| `migrate`             | `(persistedSnapshot: unknown, persistedVersion: number) => unknown \| Promise<unknown>` | `undefined`         | Migration function called when `persistedVersion !== version`                                   |
| `onHydrate`           | `(store: Instance<T>, meta: HydrationMeta) => void \| Promise<void>`                    | `undefined`         | Callback invoked after hydration completes (`{ isPartial, persistedVersion?, recoveredPaths }`) |
| `onHydrationError`    | `(error: unknown, context: HydrationErrorContext) => void`                              | `undefined`         | Callback invoked when a hydration phase throws                                                  |
| `clearStorageOnError` | `boolean`                                                                               | `false`             | Remove stored data if hydration fails                                                           |
| `skipHydration`       | `boolean`                                                                               | `false`             | Skip automatic hydration on mount (use `control.rehydrate()`)                                   |
| `flushOnPageHide`     | `boolean`                                                                               | `true`              | Flush pending writes on `pagehide` / `visibilitychange` (`hidden`)                              |
| `syncTabs`            | `boolean`                                                                               | `false`             | Sync updates across tabs via `window` `'storage'` events                                        |

### Return Tuple

1. **`PersistentStoreProvider`**: React Context provider accepting `{ children, fallback?, initialSnapshot? }` (`PersistentStoreProviderProps<T>`).
2. **`usePersistentStore()`**: Hook returning the nearest provider's `Instance<T>` (throws if used outside `PersistentStoreProvider`).
3. **`control`** (`PersistentStoreControl<T>`):
   - `store`: Eagerly created singleton `Instance<T>`
   - `useHydrationStatus()`: React hook returning `HydrationStatusSnapshot` (`{ status, isHydrated, isHydrating, isPartial, error }`)
   - `hydrationPromise`: `Promise<void>` settling when initial hydration completes
   - `rehydrate()`: `() => Promise<void>` manually triggers hydration into the singleton store
   - `clearStorage()`: `() => Promise<void>` cancels pending writes, awaits any in-flight write, and removes `storageKey`
   - `flush()`: `() => Promise<void>` immediately flushes pending debounced writes

---

## `createPersistentStoreCore(store, options)`

Framework-agnostic entry exported from `mst-persistent-store/core` with zero `react` imports. Accepts the same `CreatePersistentStoreOptions<T>` and returns a `PersistentStoreCore<T>` handle:

- `store`: Eagerly created `Instance<T>`
- `start(options?)`: `(options?: { signal?: AbortSignal }) => Promise<() => void>` hydrates (unless `skipHydration`), enables devtools, subscribes to snapshot updates, and returns a `dispose` teardown function
- `stop()`: `() => void` cancels any in-flight `start()` setup and tears down active subscriptions
- `rehydrate()`: `() => Promise<void>`
- `flush()`: `() => Promise<void>`
- `clearStorage()`: `() => Promise<void>`
- `getHydrationStatus()`: `() => HydrationStatusSnapshot`
- `subscribeHydrationStatus(listener)`: `(listener: () => void) => () => void`
- `hydrationPromise`: `Promise<void>`

---

## Exported Symbols & Subpath Exports

### Subpath Exports

| Import Path                    | Purpose                                                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `mst-persistent-store`         | React entry (`'use client'`), `createPersistentStore`, storage helpers, and React/core types         |
| `mst-persistent-store/core`    | Framework-agnostic `createPersistentStoreCore`, `hydrateStore`, storage helpers, and non-React types |
| `mst-persistent-store/storage` | Platform-resolved `defaultStorage` (`localforage` on Web, `AsyncStorage` on React Native)            |

### Symbols

- **Functions & Classes**: `createPersistentStore` (named & default, `mst-persistent-store`), `createPersistentStoreCore` (named & default, `mst-persistent-store/core`), `createJsonStorage`, `createWebStorage`, `StorageParseError`, `hydrateStore` (`mst-persistent-store/core`), `defaultStorage` (`mst-persistent-store/storage`)
- **Types**: `StorageOptions`, `RawStringStorage`, `JsonStorageOptions`, `PartialDeep`, `CreatePersistentStoreOptions`, `PersistentStoreProviderProps` (`mst-persistent-store`), `PersistentStoreControl` (`mst-persistent-store`), `PersistentStoreCore` (`mst-persistent-store/core`), `HydrateStoreOptions` (`mst-persistent-store/core`), `HydrateStoreResult` (`mst-persistent-store/core`), `HydrationStatus`, `HydrationStatusSnapshot`, `HydrationMeta`, `HydrationErrorContext`
