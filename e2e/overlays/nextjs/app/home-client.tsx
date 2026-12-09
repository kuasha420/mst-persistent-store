'use client';

import { observer } from 'mobx-react-lite';
import {
  PersistentStoreProvider,
  storeControl,
  telemetry,
  usePersistentStore,
} from '../lib/store';

const StoreDashboard = observer(function StoreDashboard() {
  const store = usePersistentStore();
  const hydration = storeControl.useHydrationStatus();
  let selectedItemId = 'none';
  try {
    selectedItemId = store.selectedItem?.id ?? 'none';
  } catch {
    selectedItemId = 'dangling';
  }

  return (
    <main style={{ padding: 24, fontFamily: 'sans-serif' }}>
      <h1>Next.js 16 Persistent Store</h1>

      <section data-testid="hydration-panel">
        <div data-testid="hydration-status">{hydration.status}</div>
        <div data-testid="hydration-is-hydrated">{String(hydration.isHydrated)}</div>
        <div data-testid="hydration-is-partial">{String(hydration.isPartial)}</div>
        <div data-testid="on-hydrate-count">{telemetry.onHydrateCount}</div>
        <div data-testid="last-meta">{JSON.stringify(telemetry.lastMeta)}</div>
        <div data-testid="last-error">{JSON.stringify(telemetry.lastError)}</div>
        <div data-testid="migrated-from">{String(telemetry.migratedFrom)}</div>
      </section>

      <section data-testid="state-panel">
        <div data-testid="count">{store.count}</div>
        <div data-testid="profile-name">{store.profile.name}</div>
        <div data-testid="profile-bio">{store.profile.bio}</div>
        <div data-testid="theme">{store.theme}</div>
        <div data-testid="nickname">{String(store.nickname)}</div>
        <div data-testid="flag-slash">{String(store.flags.get('feature/beta'))}</div>
        <div data-testid="flag-tilde">{String(store.flags.get('user~mode'))}</div>
        <div data-testid="items-count">{store.items.length}</div>
        <div data-testid="selected-item-id">{selectedItemId}</div>
        <div data-testid="last-updated">{store.lastUpdated.getTime()}</div>
        <div data-testid="ui-drawer">{String(store.ui.drawerOpen)}</div>
        <div data-testid="ui-filter">{store.ui.filterText}</div>
      </section>

      <section data-testid="actions-panel">
        <button data-testid="btn-increment" onClick={() => store.increment()}>
          Increment
        </button>
        <button data-testid="btn-set-name" onClick={() => store.profile.setName('UpdatedUser')}>
          Set Name
        </button>
        <button
          data-testid="btn-toggle-theme"
          onClick={() => store.setTheme(store.theme === 'light' ? 'dark' : 'light')}
        >
          Toggle Theme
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
          onClick={() => store.ui.setFilterText('transient-search')}
        >
          Set Filter (Transient)
        </button>
        <button data-testid="btn-flush" onClick={() => void storeControl.flush()}>
          Flush
        </button>
        <button data-testid="btn-clear-storage" onClick={() => void storeControl.clearStorage()}>
          Clear Storage
        </button>
        <button data-testid="btn-rehydrate" onClick={() => void storeControl.rehydrate()}>
          Rehydrate
        </button>
      </section>
    </main>
  );
});

export default function HomeClient() {
  return (
    <PersistentStoreProvider fallback={<div data-testid="fallback">Loading</div>}>
      <StoreDashboard />
    </PersistentStoreProvider>
  );
}
