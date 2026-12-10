'use client';

import { observer } from 'mobx-react-lite';
import { IdbProvider, idbControl, useIdbStore } from '../../lib/idb-store';

const IdbPanel = observer(() => {
  const store = useIdbStore();
  const { status } = idbControl.useHydrationStatus();
  return (
    <main>
      <div data-testid="idb-status">{status}</div>
      <div data-testid="idb-visits">{store.visits}</div>
      <button data-testid="idb-bump" onClick={() => store.bump()}>
        Bump
      </button>
      <button data-testid="idb-flush" onClick={() => void idbControl.flush()}>
        Flush
      </button>
    </main>
  );
});

export default function IdbClient() {
  return (
    <IdbProvider fallback={<div data-testid="idb-fallback">Loading IDB...</div>}>
      <IdbPanel />
    </IdbProvider>
  );
}
