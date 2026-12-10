# Guides (`mst-persistent-store` v4)

Detailed usage guides for storage adapters, hydration lifecycle UI, Next.js SSR, React 19 Compiler, persistence filtering, schema migrations, web lifecycle hooks, and the framework-agnostic core.

- [Storage Adapters](#storage-adapters)
- [Hydration Status & Loading UI](#hydration-status--loading-ui)
- [Next.js App Router & SSR](#nextjs-app-router--ssr)
- [React 19 Compiler & MobX](#react-19-compiler--mobx)
- [Persistence Filtering](#persistence-filtering)
- [Schema Versioning, Migrations & Partial Hydration](#schema-versioning-migrations--partial-hydration)
- [Web Lifecycle](#web-lifecycle)
- [Framework-Agnostic Core (`mst-persistent-store/core`)](#framework-agnostic-core-mst-persistent-storecore)

---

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

---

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

---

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

---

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

---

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

---

## Schema Versioning, Migrations & Partial Hydration

- **`version`**: When set, snapshots are stored inside a versioned envelope (`{ __mstPersistentStoreVersion: version, snapshot }`).
- **`migrate(persistedSnapshot, persistedVersion)`**: Sync or async hook invoked whenever `persistedVersion !== version`. Legacy unversioned v3 payloads (plain snapshot objects without an envelope) are passed with `persistedVersion = 0`.
- **`partialHydration`** (default `true`): When a persisted snapshot contains invalid or removed fields, MST's runtime type tree is used to surgically recover valid fields instead of discarding the entire stored state. Set `partialHydration: false` to fail strictly on any schema mismatch.
- **`onHydrate(store, meta)`**: Invoked after hydration completes with `meta: { isPartial, persistedVersion?, recoveredPaths }`, where `recoveredPaths` is an array of JSON-pointer paths (e.g. `['/settings/theme']`) recovered during partial hydration.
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

---

## Web Lifecycle

- **`flushOnPageHide`** (default `true`): Automatically flushes pending debounced writes on `pagehide` and `visibilitychange` (`hidden`) events so recent mutations are not lost when a user closes or backgrounds a tab.
- **`syncTabs`** (default `false`): Listens to `window` `'storage'` events for `storageKey` and applies updates made in other browser tabs.

---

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

// Start hydration, devtools, and snapshot persistence (supports optional AbortSignal)
const controller = new AbortController();
const dispose = await counterCore.start({ signal: controller.signal });

// Later on teardown (either call dispose() or counterCore.stop()):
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

`createPersistentStoreCore(store, options)` returns `{ store, start, stop, rehydrate, flush, clearStorage, getHydrationStatus, subscribeHydrationStatus, hydrationPromise }`.

---

## Registry Mirrors & Provenance

- **npm provenance**: Official releases of `mst-persistent-store` on npm are published via GitHub Actions **OIDC Trusted Publishing** with Sigstore provenance attestations. Verify locally with `npm audit signatures`.
- **GitHub Packages mirror**: Every release is also mirrored to GitHub Packages as `@kuasha420/mst-persistent-store`. GitHub Packages requires a token with `read:packages` scope even for public packages. Configure `.npmrc`:

  ```ini
  @kuasha420:registry=https://npm.pkg.github.com/
  //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
  ```

  ```bash
  yarn add @kuasha420/mst-persistent-store
  ```
