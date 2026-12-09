# mst-persistent-store

Zero-dependency, ESM-first persistent store for **MobX-State-Tree** + **React 18 / 19** & **React Native** — with built-in runtime schema validation, surgical partial hydration, and schema migrations (no duplicate Zod schemas required).

- **Zero runtime dependencies** — leverages MST's own type tree for validation and recovery
- **ESM-first** — `"type": "module"` with `'use client'` built in for Next.js App Router
- **React 18 & 19 ready** — `useHydrationStatus()`, `<Provider fallback>`, and `use(control.hydrationPromise)` + `<Suspense>`
- **React Native ready** — works with MMKV v4 (Nitro), AsyncStorage v3, or custom sync/async adapters
- **Safe schema evolution** — versioned envelopes, sync/async `migrate()`, and `partialHydration`
- **Framework-agnostic core** — `mst-persistent-store/core` for Vue, Svelte, Solid, and Node with zero React imports

## Installation

```bash
yarn add mst-persistent-store mobx-state-tree react
```

`react`, `localforage`, `@react-native-async-storage/async-storage`, and `mobx-devtools-mst` are all optional peer dependencies — see [Peer Dependencies](./docs/api.md#peer-dependencies).

## Quick Start

`createPersistentStore(RootStore, options)` returns `[PersistentStoreProvider, usePersistentStore, control]`:

```tsx
// store.ts
import { types } from 'mobx-state-tree';
import { createPersistentStore, createWebStorage } from 'mst-persistent-store';

export const RootStore = types
  .model('RootStore', {
    name: types.string,
    count: types.number,
    ui: types.optional(types.model({ sidebarOpen: types.optional(types.boolean, false) }), {}),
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
    storageKey: 'app-store',
    init: { name: 'Guest', count: 0 },
    disallowList: { ui: { sidebarOpen: false } },
  }
);
```

```tsx
// App.tsx
import { observer } from 'mobx-react-lite';
import { PersistentStoreProvider, storeControl, usePersistentStore } from './store';

const Counter = observer(() => {
  const store = usePersistentStore();
  const { isPartial } = storeControl.useHydrationStatus();

  return (
    <div>
      {isPartial && <p>Restored partial state</p>}
      <p>
        {store.name}: {store.count}
      </p>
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

> Use `storeControl.useHydrationStatus()` inside React to read `{ status, isHydrated, isHydrating, isPartial, error }`, or `storeControl.flush()`, `storeControl.clearStorage()`, and `storeControl.rehydrate()` outside React.

## Documentation

- [**Usage Guides**](./docs/guides.md) — Storage adapters (`createWebStorage`, `createJsonStorage`, MMKV v4, AsyncStorage v3), hydration UI & React 19 `<Suspense>`, Next.js App Router & SSR, React 19 Compiler, filtering, schema migrations, web lifecycle, and `mst-persistent-store/core`
- [**API Reference**](./docs/api.md) — Peer dependencies, `createPersistentStore` options table, return tuple, `createPersistentStoreCore`, and exported symbols/subpaths
- [**Upgrading from v3 to v4**](./docs/migrating-v3-to-v4.md) — Minimum requirements and all 8 breaking changes with before/after examples

## AI Agent Skills

Install the official [Agent Skills](https://agentskills.io/) for AI coding assistants (Claude Code, Codex, Cursor, Antigravity, etc.):

```bash
npx skills add kuasha420/mst-persistent-store
```

| Skill                          | Invocation                                     | Purpose                                                                                             |
| ------------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `mst-persistent-store`         | Model-invocable (auto)                         | Active-codebase guidance for v4 APIs, hydration, SSR, multi-tab sync, React 19, RN, Expo, and core  |
| `mst-persistent-store-install` | User-invoked (`/mst-persistent-store-install`) | One-off setup wizard to inspect your stack, install peers, scaffold store/provider, and verify      |
| `mst-persistent-store-migrate` | User-invoked (`/mst-persistent-store-migrate`) | One-off upgrade guide from v1/v2/v3 to v4.0.0 (options object, `control`, ESM, storage, migrations) |

Starter prompts:

- `/mst-persistent-store-install Set up mst-persistent-store v4 in this Next.js App Router project with localStorage and a hydration fallback.`
- `/mst-persistent-store-migrate Upgrade our mst-persistent-store v3 setup to v4.0.0 and replace our manual hydrated flag with control.useHydrationStatus().`
- `Add version: 2 and an async migrate() function to our RootStore so legacy v3 snapshots upgrade cleanly.`
- `Configure Expo Web persistence with createJsonStorage(() => AsyncStorage) so we don't pull in localforage.`
- `Set up a framework-agnostic persistent store using mst-persistent-store/core in our Vue 3 app.`

## License

This package is licensed under the [MIT License](./LICENSE).
