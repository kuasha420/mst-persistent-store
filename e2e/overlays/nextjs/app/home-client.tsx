'use client';

import { observer } from 'mobx-react-lite';
import { NextStoreProvider, nextStoreControl, useNextStore } from '../lib/store';

const HomePanel = observer(() => {
  const store = useNextStore();
  const hydration = nextStoreControl.useHydrationStatus();

  return (
    <main>
      <div data-testid="status">{hydration.status}</div>
      <div data-testid="count">{store.count}</div>
      <div data-testid="note">{store.note}</div>
      <div data-testid="draft">{store.ui.draft}</div>
      <button data-testid="inc-btn" onClick={() => store.increment()}>
        Inc
      </button>
      <button data-testid="note-btn" onClick={() => store.setNote('persisted-next')}>
        Note
      </button>
      <button data-testid="draft-btn" onClick={() => store.setDraft('ephemeral-edit')}>
        Draft
      </button>
      <button data-testid="flush-btn" onClick={() => void nextStoreControl.flush()}>
        Flush
      </button>
    </main>
  );
});

export default function HomeClient() {
  return (
    <NextStoreProvider fallback={<div data-testid="ssr-fallback">Hydrating...</div>}>
      <HomePanel />
    </NextStoreProvider>
  );
}
