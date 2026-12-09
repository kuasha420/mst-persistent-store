import { Suspense, use } from 'react';
import { observer } from 'mobx-react-lite';
import {
  idbControl,
  IdbStoreProvider,
  idbTelemetry,
  localControl,
  LocalStoreProvider,
  localTelemetry,
  useIdbStore,
  useLocalStore,
} from './store';

const LocalDashboard = observer(function LocalDashboard() {
  use(localControl.hydrationPromise);
  const store = useLocalStore();
  const hydration = localControl.useHydrationStatus();
  let selectedItemId = 'none';
  try {
    selectedItemId = store.selectedItem?.id ?? 'none';
  } catch {
    selectedItemId = 'dangling';
  }

  return (
    <section data-testid="local-section">
      <h2>LocalStorage Store (Suspense + React 19 use())</h2>
      <div data-testid="hydration-status">{hydration.status}</div>
      <div data-testid="hydration-is-hydrated">{String(hydration.isHydrated)}</div>
      <div data-testid="hydration-is-partial">{String(hydration.isPartial)}</div>
      <div data-testid="on-hydrate-count">{localTelemetry.onHydrateCount}</div>
      <div data-testid="last-meta">{JSON.stringify(localTelemetry.lastMeta)}</div>
      <div data-testid="last-error">{JSON.stringify(localTelemetry.lastError)}</div>
      <div data-testid="migrated-from">{String(localTelemetry.migratedFrom)}</div>

      <div data-testid="count">{store.count}</div>
      <div data-testid="profile-name">{store.profile.name}</div>
      <div data-testid="profile-bio">{store.profile.bio}</div>
      <div data-testid="theme">{store.theme}</div>
      <div data-testid="flag-slash">{String(store.flags.get('feature/beta'))}</div>
      <div data-testid="flag-tilde">{String(store.flags.get('user~mode'))}</div>
      <div data-testid="items-count">{store.items.length}</div>
      <div data-testid="selected-item-id">{selectedItemId}</div>
      <div data-testid="ui-drawer">{String(store.ui.drawerOpen)}</div>
      <div data-testid="ui-filter">{store.ui.filterText}</div>

      <div>
        <button data-testid="btn-increment" onClick={() => store.increment()}>
          Increment
        </button>
        <button data-testid="btn-set-name" onClick={() => store.profile.setName('UpdatedViteUser')}>
          Set Name
        </button>
        <button
          data-testid="btn-toggle-slash-flag"
          onClick={() => store.toggleFlag('feature/beta')}
        >
          Toggle Slash Flag
        </button>
        <button
          data-testid="btn-toggle-tilde-flag"
          onClick={() => store.toggleFlag('user~mode')}
        >
          Toggle Tilde Flag
        </button>
        <button data-testid="btn-toggle-drawer" onClick={() => store.ui.toggleDrawer()}>
          Toggle Drawer (Transient)
        </button>
        <button
          data-testid="btn-set-filter"
          onClick={() => store.ui.setFilterText('transient-vite')}
        >
          Set Filter (Transient)
        </button>
        <button data-testid="btn-flush" onClick={() => void localControl.flush()}>
          Flush
        </button>
        <button data-testid="btn-clear-storage" onClick={() => void localControl.clearStorage()}>
          Clear Storage
        </button>
        <button data-testid="btn-rehydrate" onClick={() => void localControl.rehydrate()}>
          Rehydrate
        </button>
      </div>
    </section>
  );
});

const IdbDashboard = observer(function IdbDashboard() {
  use(idbControl.hydrationPromise);
  const store = useIdbStore();
  const hydration = idbControl.useHydrationStatus();

  return (
    <section data-testid="idb-section">
      <h2>IndexedDB Store (localforage)</h2>
      <div data-testid="idb-status">{hydration.status}</div>
      <div data-testid="idb-hydrate-count">{idbTelemetry.onHydrateCount}</div>
      <div data-testid="idb-count">{store.count}</div>
      <button data-testid="idb-btn-increment" onClick={() => store.increment()}>
        IDB Increment
      </button>
      <button data-testid="idb-btn-flush" onClick={() => void idbControl.flush()}>
        IDB Flush
      </button>
      <button data-testid="idb-btn-clear" onClick={() => void idbControl.clearStorage()}>
        IDB Clear
      </button>
      <button data-testid="idb-btn-rehydrate" onClick={() => void idbControl.rehydrate()}>
        IDB Rehydrate
      </button>
    </section>
  );
});

export function App() {
  return (
    <main style={{ padding: 24, fontFamily: 'sans-serif' }}>
      <h1>Vite 8 + React 19 Persistent Store</h1>
      <LocalStoreProvider>
        <Suspense fallback={<div data-testid="suspense-fallback">Loading Local...</div>}>
          <LocalDashboard />
        </Suspense>
      </LocalStoreProvider>

      <IdbStoreProvider>
        <Suspense fallback={<div data-testid="idb-suspense-fallback">Loading IDB...</div>}>
          <IdbDashboard />
        </Suspense>
      </IdbStoreProvider>
    </main>
  );
}

export default App;
