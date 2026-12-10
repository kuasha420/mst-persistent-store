# Platform Recipes (`mst-persistent-store` v4.0.0)

Copy-pasteable recipes verified against `mst-persistent-store@4.0.0`.

## 1. Next.js App Router (SSR + Client Hydration)

`mst-persistent-store` emits `'use client';` at line 1 of its ESM entry. Use `initialSnapshot` for per-request SSR isolation, or `skipHydration: true` + `control.rehydrate()` when deferring hydration until after auth/mount.

```tsx
// store.ts
'use client';

import { types, type SnapshotIn } from 'mobx-state-tree';
import { createPersistentStore, createWebStorage } from 'mst-persistent-store';

export const RootStore = types
  .model('RootStore', {
    theme: types.optional(types.enumeration(['light', 'dark']), 'light'),
    count: types.optional(types.number, 0),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
  }));

export const [PersistentStoreProvider, usePersistentStore, storeControl] = createPersistentStore(
  RootStore,
  {
    storage: createWebStorage('local'),
    storageKey: 'next-app-store',
    version: 1,
  }
);

export type RootSnapshot = SnapshotIn<typeof RootStore>;
```

```tsx
// app/providers.tsx
'use client';

import type { ReactNode } from 'react';
import { PersistentStoreProvider, type RootSnapshot } from './store';

export function Providers({
  children,
  initialSnapshot,
}: {
  children: ReactNode;
  initialSnapshot?: RootSnapshot;
}) {
  return (
    <PersistentStoreProvider
      initialSnapshot={initialSnapshot}
      fallback={<div>Loading state...</div>}
    >
      {children}
    </PersistentStoreProvider>
  );
}
```

> **Note:** `initialSnapshot` and `skipHydration: true` + `storeControl.rehydrate()` are alternative patterns and should not be combined. `initialSnapshot` creates an isolated per-provider store instance, whereas `storeControl.*` (`store`, `rehydrate`, `useHydrationStatus`, `flush`, `clearStorage`) operates on the module-level singleton store.

## 2. Vite / React SPA (Multi-Tab Sync + Page-Hide Flush)

Use `createWebStorage('local')` (zero extra deps) or `defaultStorage` from `mst-persistent-store/storage` (`localforage`).

```tsx
// src/store.ts
import { types } from 'mobx-state-tree';
import { createPersistentStore, createWebStorage } from 'mst-persistent-store';

export const AppStore = types
  .model('AppStore', {
    token: types.optional(types.string, ''),
    draft: types.optional(types.string, ''),
  })
  .actions((self) => ({
    setDraft(value: string) {
      self.draft = value;
    },
  }));

export const [PersistentStoreProvider, usePersistentStore, storeControl] = createPersistentStore(
  AppStore,
  {
    storage: createWebStorage('local'),
    storageKey: 'vite-app-store',
    syncTabs: true,
    flushOnPageHide: true,
    version: 1,
    disallowList: {
      token: '',
    },
  }
);
```

If using the React 19 Compiler (`babel-plugin-react-compiler`), add `'use no memo';` inside `observer()` components:

```tsx
import { observer } from 'mobx-react-lite';
import { usePersistentStore } from './store';

export const DraftEditor = observer(() => {
  'use no memo';
  const store = usePersistentStore();
  return <input value={store.draft} onChange={(e) => store.setDraft(e.target.value)} />;
});
```

## 3. React Native (AsyncStorage & MMKV v4)

### Option A: Built-in `mst-persistent-store/storage`

Resolves to `@react-native-async-storage/async-storage` via the `"react-native"` export condition:

```ts
import defaultStorage from 'mst-persistent-store/storage';
import { createPersistentStore } from 'mst-persistent-store';
import { RootStore } from './model';

export const [PersistentStoreProvider, usePersistentStore, storeControl] = createPersistentStore(
  RootStore,
  {
    storage: defaultStorage,
    storageKey: 'rn-app-store',
    init: { count: 0 },
  }
);
```

### Option B: MMKV v4 (Nitro) Synchronous Adapter

MMKV v4 uses `createMMKV()` and `.remove()` (replacing legacy `.delete()`):

```ts
import { createMMKV } from 'react-native-mmkv';
import { createJsonStorage, createPersistentStore } from 'mst-persistent-store';
import { RootStore } from './model';

const mmkv = createMMKV({ id: 'app-storage' });

const mmkvStorage = createJsonStorage(() => ({
  getItem: (key) => mmkv.getString(key) ?? null,
  setItem: (key, value) => mmkv.set(key, value),
  removeItem: (key) => {
    mmkv.remove(key);
  },
}));

export const [PersistentStoreProvider, usePersistentStore, storeControl] = createPersistentStore(
  RootStore,
  {
    storage: mmkvStorage,
    storageKey: 'rn-mmkv-store',
    init: { count: 0 },
  }
);
```

> For React Native Jest, include `mst-persistent-store` in `transformIgnorePatterns`:
> `'node_modules/(?!(react-native|@react-native|mst-persistent-store)/)'`.

## 4. Expo (Native + Expo Web)

On Expo Web, `mst-persistent-store/storage` resolves to `localforage` (not `AsyncStorage`). To use `AsyncStorage` consistently across iOS, Android, and Expo Web without pulling in `localforage`, wrap `AsyncStorage` with `createJsonStorage` from the root entry:

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createJsonStorage, createPersistentStore } from 'mst-persistent-store';
import { RootStore } from './model';

export const [PersistentStoreProvider, usePersistentStore, storeControl] = createPersistentStore(
  RootStore,
  {
    storage: createJsonStorage(() => AsyncStorage),
    storageKey: 'expo-app-store',
    init: { count: 0 },
  }
);
```

## 5. Framework-Agnostic (`mst-persistent-store/core`)

Use `mst-persistent-store/core` in **Vue**, **Svelte**, **Solid**, or **Vanilla / Node** with zero `react` dependency:

```ts
// store.ts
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
  storageKey: 'core-counter',
  version: 1,
});

// Hydrate, enable devtools, and subscribe to snapshot updates
const dispose = await counterCore.start();

// Mutate store
counterCore.store.increment();
await counterCore.flush();

// Teardown (e.g. Vue onUnmounted)
dispose();
```
