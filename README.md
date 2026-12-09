# mst-persistent-store

Zero-dependency, ESM-first persistent store for **MobX-State-Tree** + **React 18 / 19** & **React Native** — with built-in runtime schema validation, surgical partial hydration, and schema migrations (no duplicate Zod schemas required).

- **Zero runtime dependencies** — leverages MST's own type tree for validation and recovery
- **ESM-first** — `"type": "module"` with `'use client'` built in for Next.js App Router
- **React 18 & 19 ready** — `useHydrationStatus()`, `<Provider fallback>`, and `use(control.hydrationPromise)` + `<Suspense>`
- **React Native ready** — works with MMKV v4 (Nitro), AsyncStorage v3, or custom sync/async adapters
- **Safe schema evolution** — versioned envelopes, sync/async `migrate()`, and `partialHydration`
- **Web lifecycle built in** — `flushOnPageHide`, `syncTabs`, and automatic no-op write skipping

## Table of Contents

- [Installation](#installation)
- [Quick Start](#quick-start)
- [Storage Adapters](#storage-adapters)
  - [`createWebStorage`](#createwebstorage)
  - [`createJsonStorage`](#createjsonstorage)
  - [Default Storage (`mst-persistent-store/storage`)](#default-storage-mst-persistent-storestorage)
- [Hydration Status & Loading UI](#hydration-status--loading-ui)
  - [`control.useHydrationStatus()`](#controlusehydrationstatus)
  - [`<Provider fallback={...}>`](#provider-fallback)
  - [React 19 `use(control.hydrationPromise)` + `<Suspense>`](#react-19-usecontrolhydrationpromise--suspense)
  - [Outside-React Access](#outside-react-access)
- [Next.js App Router & SSR](#nextjs-app-router--ssr)
- [React 19 Compiler & MobX](#react-19-compiler--mobx)
- [Persistence Filtering](#persistence-filtering)
- [Schema Versioning, Migrations & Partial Hydration](#schema-versioning-migrations--partial-hydration)
- [Web Lifecycle](#web-lifecycle)
- [Framework-Agnostic Core (`mst-persistent-store/core`)](#framework-agnostic-core-mst-persistent-storecore)
- [API Reference](#api-reference)
- [Upgrading from v3 to v4](#upgrading-from-v3-to-v4)
- [AI Agent Skills](#ai-agent-skills)
- [License](#license)

## Installation

```bash
yarn add mst-persistent-store mobx-state-tree react
```

### Peer Dependencies

| Package                                     | Requirement  | Optional | Notes                                                                                                     |
| ------------------------------------------- | ------------ | -------- | --------------------------------------------------------------------------------------------------------- |
| `react`                                     | `>=18.2 <20` | Yes      | Required only for the root React entry (`mst-persistent-store`); optional for `mst-persistent-store/core` |
| `mobx-state-tree`                           | `>=7`        | No       | Used for models, snapshots, and runtime validation                                                        |
| `localforage`                               | `>=1.10`     | Yes      | Required only if using `mst-persistent-store/storage` on Web                                              |
| `@react-native-async-storage/async-storage` | `>=1.20`     | Yes      | Required only if using `mst-persistent-store/storage` on React Native                                     |
| `mobx-devtools-mst`                         | `>=0.9`      | Yes      | Required only when `devtool` is enabled in development                                                    |

> **Note:** If you use `createWebStorage('local')` or `createJsonStorage(() => mmkv)`, you do **not** need `localforage` or `@react-native-async-storage/async-storage`.

## Quick Start

`createPersistentStore(RootStore, options)` returns a 3-element tuple: `[PersistentStoreProvider, usePersistentStore, control]`.

```tsx
// store.ts
import { types } from 'mobx-state-tree';
import { createPersistentStore, createWebStorage } from 'mst-persistent-store';

export const RootStore = types
  .model('RootStore', {
    name: types.string,
    count: types.number,
    ui: types.optional(
      types.model({
        sidebarOpen: types.optional(types.boolean, false),
      }),
      {}
    ),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
    toggleSidebar() {
      self.ui.sidebarOpen = !self.ui.sidebarOpen;
    },
  }))
  .views((self) => ({
    get summary() {
      return `${self.name}: ${self.count}`;
    },
  }));

export const [PersistentStoreProvider, usePersistentStore, storeControl] = createPersistentStore(
  RootStore,
  {
    storage: createWebStorage('local'),
    storageKey: 'app-store',
    init: {
      name: 'Guest',
      count: 0,
    },
    disallowList: {
      ui: {
        sidebarOpen: false,
      },
    },
  }
);
```

> `init` is required when your root model has required fields, and optional when `{}` satisfies `SnapshotIn<typeof RootStore>`.

Wrap your application with `PersistentStoreProvider` and read the store with `usePersistentStore()`:

```tsx
// App.tsx
import { observer } from 'mobx-react-lite';
import { PersistentStoreProvider, usePersistentStore } from './store';

const Counter = observer(() => {
  const store = usePersistentStore();

  return (
    <div>
      <p>{store.summary}</p>
      <button onClick={store.increment}>Increment</button>
    </div>
  );
});

export default function App() {
  return (
    <PersistentStoreProvider fallback={<p>Loading store...</p>}>
      <Counter />
    </PersistentStoreProvider>
  );
}
```

## Storage Adapters

### `createWebStorage`

`createWebStorage(kind?, options?)` creates an SSR-safe JSON storage adapter backed by `window.localStorage` (`'local'`, default) or `window.sessionStorage` (`'session'`). When `window` is unavailable (e.g. during SSR), reads safely return `null` and writes are no-ops.

```ts
import { createWebStorage } from 'mst-persistent-store';

const local = createWebStorage('local');
const session = createWebStorage('session');
```

### `createJsonStorage`

`createJsonStorage(() => backend, options?)` wraps any synchronous or asynchronous string-based storage (`RawStringStorage`: `getItem`, `setItem`, `removeItem`). It handles `JSON.stringify` / `JSON.parse`, supports optional `{ replacer, reviver }` `JsonStorageOptions`, and throws `StorageParseError` if stored JSON is corrupt.

#### React Native MMKV v4 (Nitro)

MMKV v4 uses `createMMKV()` and `.remove()` (replacing legacy `.delete()`):

```ts
import { createMMKV } from 'react-native-mmkv';
import { createJsonStorage } from 'mst-persistent-store';

const mmkv = createMMKV({ id: 'app-storage' });

const mmkvStorage = createJsonStorage(() => ({
  getItem: (key) => mmkv.getString(key) ?? null,
  setItem: (key, value) => mmkv.set(key, value),
  removeItem: (key) => {
    mmkv.remove(key);
  },
}));
```

#### React Native AsyncStorage v3

```ts
import { createAsyncStorage } from '@react-native-async-storage/async-storage';
import { createJsonStorage } from 'mst-persistent-store';

const asyncStorage = createAsyncStorage('app-storage');

const rnStorage = createJsonStorage(() => asyncStorage);
```

### Default Storage (`mst-persistent-store/storage`)

If you prefer the built-in platform-resolved default storage (`localforage` on Web, `@react-native-async-storage/async-storage` on React Native via the `"react-native"` export condition):

```ts
import defaultStorage from 'mst-persistent-store/storage';
import { createPersistentStore } from 'mst-persistent-store';

export const [Provider, useStore, control] = createPersistentStore(RootStore, {
  storage: defaultStorage,
  init: { ... },
});
```

## Hydration Status & Loading UI

### `control.useHydrationStatus()`

Subscribe to hydration lifecycle state anywhere in React:

```tsx
import { storeControl } from './store';

function HydrationBanner() {
  const { status, isHydrated, isHydrating, isPartial, error } = storeControl.useHydrationStatus();

  if (isHydrating) return <span>Restoring state...</span>;
  if (status === 'error') return <span>Failed to restore: {String(error)}</span>;
  if (isPartial) return <span>Partially restored (schema updated)</span>;
  if (isHydrated) return <span>Ready</span>;
  return null;
}
```

`status` is one of `'idle' | 'hydrating' | 'hydrated' | 'partial' | 'error'`.

### `<Provider fallback={...}>`

Render a loading UI while the provider's store is `'idle'` or `'hydrating'`:

```tsx
<PersistentStoreProvider fallback={<SplashScreen />}>
  <App />
</PersistentStoreProvider>
```

### React 19 `use(control.hydrationPromise)` + `<Suspense>`

`control.hydrationPromise` settles once the initial hydration attempt completes (or resolves immediately if `skipHydration: true`):

```tsx
import { Suspense, use } from 'react';
import { PersistentStoreProvider, storeControl, usePersistentStore } from './store';

function HydratedContent() {
  use(storeControl.hydrationPromise);
  const store = usePersistentStore();
  return <div>{store.summary}</div>;
}

export function Page() {
  return (
    <PersistentStoreProvider>
      <Suspense fallback={<p>Hydrating...</p>}>
        <HydratedContent />
      </Suspense>
    </PersistentStoreProvider>
  );
}
```

### Outside-React Access

The `control` handle gives you imperative access outside React components (e.g. API interceptors, logout handlers, or event listeners):

```ts
// Read/mutate the singleton store directly
storeControl.store.increment();

// Immediately flush any pending debounced write
await storeControl.flush();

// Cancel pending writes and remove the persisted key from storage
await storeControl.clearStorage();

// Manually trigger hydration (e.g. after login or when skipHydration: true)
await storeControl.rehydrate();
```

## Next.js App Router & SSR

- **`'use client'` built in**: `mst-persistent-store` emits `'use client';` at line 1 of its ESM entry, so client components can import directly from `mst-persistent-store`.
- **`initialSnapshot` for SSR isolation**: Passing `<PersistentStoreProvider initialSnapshot={serverSnapshot}>` creates an isolated MST store instance scoped to that provider rather than mutating the module-level `control.store` singleton.
- **`skipHydration`**: Set `skipHydration: true` to skip automatic hydration on provider mount and trigger `control.rehydrate()` explicitly when ready (for example, inside a client effect or after authentication).
- **Mutually exclusive patterns**: `initialSnapshot` creates an isolated per-provider store instance, whereas `control.*` (`store`, `rehydrate`, `useHydrationStatus`, `flush`, `clearStorage`) operates on the module-level singleton store — do not combine `initialSnapshot` with `skipHydration: true` + `control.rehydrate()`.

```tsx
// app/providers.tsx
'use client';

import type { ReactNode } from 'react';
import type { SnapshotIn } from 'mobx-state-tree';
import { PersistentStoreProvider, RootStore } from './store';

export function Providers({
  children,
  initialSnapshot,
}: {
  children: ReactNode;
  initialSnapshot?: SnapshotIn<typeof RootStore>;
}) {
  return (
    <PersistentStoreProvider initialSnapshot={initialSnapshot}>{children}</PersistentStoreProvider>
  );
}
```

## React 19 Compiler & MobX

If your project enables the **React Compiler** (`babel-plugin-react-compiler`), add `'use no memo';` at the top of `observer()` components so the compiler does not auto-memoize over MobX's fine-grained observable tracking:

```tsx
import { observer } from 'mobx-react-lite';
import { usePersistentStore } from './store';

export const Profile = observer(() => {
  'use no memo';
  const store = usePersistentStore();
  return <span>{store.name}</span>;
});
```

## Persistence Filtering

- **`disallowList`**: A deep partial of `SnapshotIn<T>` that is **excluded when writing** to storage and **restored when initializing/hydrating** the store. Even if an older persisted snapshot contains disallowed keys, `disallowList` overrides them on read.
- **`partialize`**: `(snapshot: SnapshotOut<T>) => PartialDeep<SnapshotIn<T>>` lets you shape or pick only the slice of the snapshot to persist before `disallowList` filtering is applied.
- **No-op write skipping**: Before writing, `mst-persistent-store` serializes the filtered payload and compares it to the last persisted JSON string. Identical payloads are skipped automatically.

```ts
createPersistentStore(RootStore, {
  storage: createWebStorage('local'),
  init: { name: 'Guest', count: 0, tempToken: '' },
  partialize: (snapshot) => ({
    name: snapshot.name,
    count: snapshot.count,
  }),
  disallowList: {
    tempToken: '',
  },
});
```

## Schema Versioning, Migrations & Partial Hydration

- **`version`**: When set, snapshots are stored inside a versioned envelope (`{ __mstPersistentStoreVersion: version, snapshot }`).
- **`migrate(persistedSnapshot, persistedVersion)`**: Sync or async hook invoked whenever `persistedVersion !== version`. Legacy unversioned v3 payloads (plain snapshot objects without an envelope) are passed with `persistedVersion = 0`.
- **`partialHydration`** (default `true`): When a persisted snapshot contains invalid or removed fields, MST's runtime type tree is used to surgically recover valid fields instead of discarding the entire stored state. Set `partialHydration: false` to fail strictly on any schema mismatch.
- **`onHydrate(store, meta)`**: Invoked after hydration completes with `meta: { isPartial, persistedVersion? }`.
- **`onHydrationError(error, context)`**: Invoked when reading, migrating, hydrating, or running `onHydrate` throws, with `context: { phase: 'read' | 'migrate' | 'hydrate' | 'onHydrate', storageKey, persistedVersion? }`.
- **`clearStorageOnError`** (default `false`): Set to `true` to automatically delete the persisted entry if hydration fails.

```ts
createPersistentStore(RootStore, {
  storage: createWebStorage('local'),
  version: 2,
  init: { name: 'Guest', count: 0 },
  migrate: async (persisted, fromVersion) => {
    const data = persisted as Record<string, unknown>;
    if (fromVersion === 0) {
      // Upgrade legacy unversioned v3 snapshot
      return { ...data, count: Number(data.count ?? 0) };
    }
    if (fromVersion === 1) {
      return { ...data, name: String(data.username ?? 'Guest') };
    }
    return data;
  },
  onHydrate: (store, meta) => {
    if (meta.isPartial) {
      console.warn('Store hydrated partially from version', meta.persistedVersion);
    }
  },
  onHydrationError: (error, context) => {
    console.error(`Hydration failed in phase "${context.phase}"`, error);
  },
  clearStorageOnError: false,
});
```

## Web Lifecycle

- **`flushOnPageHide`** (default `true`): Automatically flushes pending debounced writes on `pagehide` and `visibilitychange` (`hidden`) events so recent mutations are not lost when a user closes or backgrounds a tab.
- **`syncTabs`** (default `false`): Listens to `window` `'storage'` events for `storageKey` and applies updates made in other browser tabs.

## Framework-Agnostic Core (`mst-persistent-store/core`)

Use `mst-persistent-store/core` in **Vue**, **Svelte**, **Solid**, or **Vanilla/Node** applications with zero `react` imports:

```ts
// store.ts (Vanilla / Node / Svelte / Solid)
import { types } from 'mobx-state-tree';
import { createPersistentStoreCore, createWebStorage } from 'mst-persistent-store/core';

const CounterStore = types
  .model('CounterStore', {
    count: types.optional(types.number, 0),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
  }));

export const counterCore = createPersistentStoreCore(CounterStore, {
  storage: createWebStorage('local'),
  storageKey: 'counter-core',
});

// Start hydration, devtools, and snapshot persistence
const dispose = await counterCore.start();

// Later on teardown:
dispose();
```

In **Vue 3** (`mobx-vue-lite` or `onMounted` / `onUnmounted`):

```ts
import { onMounted, onUnmounted } from 'vue';
import { counterCore } from './store';

let dispose: (() => void) | undefined;

onMounted(async () => {
  dispose = await counterCore.start();
});

onUnmounted(() => {
  dispose?.();
});
```

`createPersistentStoreCore(store, options)` returns `{ store, start, rehydrate, flush, clearStorage, getHydrationStatus, subscribeHydrationStatus, hydrationPromise }`.

## API Reference

### `createPersistentStore(store, options)`

Returns `readonly [PersistentStoreProvider, usePersistentStore, control]`.

| Option                | Type                                                                                    | Default             | Description                                                                        |
| --------------------- | --------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `storage`             | `StorageOptions`                                                                        | **required**        | Adapter with `getItem`, `setItem`, and `removeItem`                                |
| `init`                | `SnapshotIn<T>`                                                                         | `{}` if valid       | Initial snapshot before hydration (required unless `{}` satisfies `SnapshotIn<T>`) |
| `disallowList`        | `PartialDeep<SnapshotIn<T>>`                                                            | `undefined`         | Subtree stripped on write and restored on init/hydration                           |
| `partialize`          | `(snapshot: SnapshotOut<T>) => PartialDeep<SnapshotIn<T>>`                              | `undefined`         | Transform outgoing snapshot before `disallowList` and storage write                |
| `storageKey`          | `string`                                                                                | `'persistentStore'` | Key used in storage                                                                |
| `writeDelay`          | `number`                                                                                | `1500`              | Debounce delay (ms) before writing snapshots                                       |
| `logging`             | `boolean`                                                                               | `isDev()`           | Enable diagnostic logging                                                          |
| `devtool`             | `boolean`                                                                               | `isDev()`           | Enable `mobx-devtools-mst` integration in development                              |
| `partialHydration`    | `boolean`                                                                               | `true`              | Recover valid fields when stored data is partially invalid                         |
| `version`             | `number`                                                                                | `undefined`         | Schema version number for versioned storage envelopes                              |
| `migrate`             | `(persistedSnapshot: unknown, persistedVersion: number) => unknown \| Promise<unknown>` | `undefined`         | Migration function called when `persistedVersion !== version`                      |
| `onHydrate`           | `(store: Instance<T>, meta: HydrationMeta) => void \| Promise<void>`                    | `undefined`         | Callback invoked after hydration completes                                         |
| `onHydrationError`    | `(error: unknown, context: HydrationErrorContext) => void`                              | `undefined`         | Callback invoked when a hydration phase throws                                     |
| `clearStorageOnError` | `boolean`                                                                               | `false`             | Remove stored data if hydration fails                                              |
| `skipHydration`       | `boolean`                                                                               | `false`             | Skip automatic hydration on mount (use `control.rehydrate()`)                      |
| `flushOnPageHide`     | `boolean`                                                                               | `true`              | Flush pending writes on `pagehide` / `visibilitychange` (`hidden`)                 |
| `syncTabs`            | `boolean`                                                                               | `false`             | Sync updates across tabs via `window` `'storage'` events                           |

### Exported Symbols

- **Functions & Classes**: `createPersistentStore` (named & default), `createPersistentStoreCore` (`mst-persistent-store/core`), `createJsonStorage`, `createWebStorage`, `StorageParseError`, `hydrateStore` (`mst-persistent-store/core`)
- **Subpath Exports**: `mst-persistent-store/core`, `mst-persistent-store/storage` (`defaultStorage`)
- **Types**: `StorageOptions`, `RawStringStorage`, `JsonStorageOptions`, `PartialDeep`, `CreatePersistentStoreOptions`, `PersistentStoreProviderProps`, `PersistentStoreControl`, `HydrationStatus`, `HydrationStatusSnapshot`, `HydrationMeta`, `HydrationErrorContext`

## Upgrading from v3 to v4

### Minimum Requirements

- **React `>=18.2 <20`**: React 17 is not supported and will fail TypeScript checks (`TS2694` on `React.JSX`).
- **`mobx-state-tree >=7`**: Upgrading from MST 6 to `mobx-state-tree@^7.4.0` works cleanly while staying on `mobx` `6.x` — no forced MobX 7 upgrade is required.
- **TypeScript**: `>=4.8` for the root `'mst-persistent-store'` entry; `>=5` with `moduleResolution: "bundler" | "node16" | "nodenext"` for the `'mst-persistent-store/storage'` subpath.
  - **`moduleResolution: "node"` fallback**: Older React Native or Next.js `tsconfig.json` setups using `moduleResolution: "node"` cannot resolve package `exports` subpaths. Import `createJsonStorage` and `createWebStorage` directly from `'mst-persistent-store'` (the root entry) instead of `'mst-persistent-store/storage'`.

### Breaking Changes & Migration Steps

1. **Options-object signature**: `createPersistentStore` now takes `(RootStore, options)` instead of positional arguments `(RootStore, storage, init, disallowList, options)`, and returns a 3-element tuple `[Provider, useStore, control]`.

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

2. **Eliminate `hydrated` / `hydrating` boilerplate**: Replace manual `hydrated` model fields and `disallowList` workarounds with `control.useHydrationStatus()`.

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

3. **ESM-only package & React Native Jest / CJS interop**:
   - `package.json` now sets `"type": "module"` and ships ESM only (no CommonJS build).
   - Delete legacy `(createPersistentStore as any).default` interop hacks — use standard named or default imports.
   - In React Native Jest `transformIgnorePatterns`, remove `use-async-effect` (no longer a dependency) and keep `mst-persistent-store` so Jest transforms its ESM output:

     ```js
     transformIgnorePatterns: [
       'node_modules/(?!(react-native|@react-native|mst-persistent-store)/)',
     ];
     ```

4. **Replacing `mst-persistent-store/dist/storage`**:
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

5. **Replacing `mst-persistent-store/dist/utils/merge`**:
   - The internal `dist/utils/merge` subpath has been removed. If you relied on it to reset or merge snapshots, use MST's `applySnapshot` + `getSnapshot` or a small local deep-merge helper:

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
           isPlainObject(value) && isPlainObject(result[key])
             ? deepMerge(result[key], value)
             : value;
       }
       return result as T;
     }

     // Example: merge partial defaults into an MST node
     function mergeIntoNode(node: IAnyStateTreeNode, patch: Record<string, unknown>) {
       applySnapshot(node, deepMerge(getSnapshot(node), patch));
     }
     ```

6. **`mobx-devtools-mst` moved to optional `peerDependencies`**: It is no longer bundled as a runtime dependency. Install `mobx-devtools-mst` in your app if you rely on `devtool: true`.
7. **`clearStorageOnError` defaults to `false`**: In v3, hydration errors cleared stored data by default. In v4, stored data is preserved by default unless you set `clearStorageOnError: true`.
8. **Versioned migrations & `onHydrate` metadata**: `onHydrate(store, meta)` now receives `meta: { isPartial, persistedVersion? }`. If you enable `version`, existing unversioned v3 snapshots are passed to `migrate(persisted, fromVersion)` with `fromVersion = 0`.

## AI Agent Skills

This repository ships official [Agent Skills](https://agentskills.io/) for AI coding assistants (Claude Code, Codex, Cursor, Antigravity, etc.).

### Install

```bash
npx skills add kuasha420/mst-persistent-store
```

### Included Skills

| Skill                          | Invocation                                     | Purpose                                                                                             |
| ------------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `mst-persistent-store`         | Model-invocable (auto)                         | Active-codebase guidance for v4 APIs, hydration, SSR, multi-tab sync, React 19, RN, Expo, and core  |
| `mst-persistent-store-install` | User-invoked (`/mst-persistent-store-install`) | One-off setup wizard to inspect your stack, install peers, scaffold store/provider, and verify      |
| `mst-persistent-store-migrate` | User-invoked (`/mst-persistent-store-migrate`) | One-off upgrade guide from v1/v2/v3 to v4.0.0 (options object, `control`, ESM, storage, migrations) |

### Starter Prompts

Paste any of these directly into your AI coding agent:

- `/mst-persistent-store-install Set up mst-persistent-store v4 in this Next.js App Router project with localStorage and a hydration fallback.`
- `/mst-persistent-store-migrate Upgrade our mst-persistent-store v3 setup to v4.0.0 and replace our manual hydrated flag with control.useHydrationStatus().`
- `Add version: 2 and an async migrate() function to our RootStore so legacy v3 snapshots upgrade cleanly.`
- `Configure Expo Web persistence with createJsonStorage(() => AsyncStorage) so we don't pull in localforage.`
- `Set up a framework-agnostic persistent store using mst-persistent-store/core in our Vue 3 app.`

## License

This package is licensed under the [MIT License](./LICENSE).
