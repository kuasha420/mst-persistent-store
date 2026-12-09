'use client';

import { observer } from 'mobx-react-lite';
import {
  idbControl,
  IdbStoreProvider,
  idbTelemetry,
  useIdbStore,
} from '../../lib/idb-store';

const IdbDashboard = observer(function IdbDashboard() {
  const store = useIdbStore();
  const hydration = idbControl.useHydrationStatus();

  return (
    <main style={{ padding: 24, fontFamily: 'sans-serif' }}>
      <h1>IndexedDB (localforage) Route</h1>
      <div data-testid="idb-status">{hydration.status}</div>
      <div data-testid="idb-hydrate-count">{idbTelemetry.onHydrateCount}</div>
      <div data-testid="idb-count">{store.count}</div>
      <div data-testid="idb-profile-name">{store.profile.name}</div>
      <button data-testid="idb-btn-increment" onClick={() => store.increment()}>
        Increment
      </button>
      <button data-testid="idb-btn-flush" onClick={() => void idbControl.flush()}>
        Flush
      </button>
      <button data-testid="idb-btn-clear" onClick={() => void idbControl.clearStorage()}>
        Clear
      </button>
      <button data-testid="idb-btn-rehydrate" onClick={() => void idbControl.rehydrate()}>
        Rehydrate
      </button>
    </main>
  );
});

export default function IdbClient() {
  return (
    <IdbStoreProvider fallback={<div data-testid="idb-fallback">Loading IDB</div>}>
      <IdbDashboard />
    </IdbStoreProvider>
  );
}
