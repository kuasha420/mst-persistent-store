'use client';

import { observer } from 'mobx-react-lite';
import { PersistentStoreProvider, usePersistentStore } from '../../lib/store';

const SsrSeededContent = observer(function SsrSeededContent() {
  const store = usePersistentStore();
  return (
    <main style={{ padding: 24, fontFamily: 'sans-serif' }}>
      <h1>SSR Seeded Route</h1>
      <div data-testid="ssr-profile-name">{store.profile.name}</div>
      <div data-testid="ssr-count">{store.count}</div>
    </main>
  );
});

export default function SsrSeededClient({ seed }: { seed: string }) {
  return (
    <PersistentStoreProvider initialSnapshot={{ profile: { name: seed } }}>
      <SsrSeededContent />
    </PersistentStoreProvider>
  );
}
