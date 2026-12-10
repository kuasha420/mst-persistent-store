'use client';

import { observer } from 'mobx-react-lite';
import { NextStoreProvider, useNextStore } from '../../lib/store';

const SeededView = observer(() => {
  const store = useNextStore();
  return <div data-testid="ssr-note">{store.note}</div>;
});

export default function SsrSeededClient({ seed }: { seed: string }) {
  return (
    <NextStoreProvider initialSnapshot={{ count: 1, note: seed, ui: { draft: 'clean' } }}>
      <SeededView />
    </NextStoreProvider>
  );
}
