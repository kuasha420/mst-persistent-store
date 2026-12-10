import { StrictMode, Suspense, use } from 'react';
import { observer } from 'mobx-react-lite';
import { ViteStoreProvider, onHydrateCount, useViteStore, viteControl } from './store';

const CounterPanel = observer(() => {
  use(viteControl.hydrationPromise);
  const store = useViteStore();
  const { status } = viteControl.useHydrationStatus();

  return (
    <main>
      <div data-testid="status">{status}</div>
      <div data-testid="hydrate-count">{onHydrateCount}</div>
      <div data-testid="count">{store.count}</div>
      <button data-testid="inc-btn" onClick={() => store.increment()}>
        Inc
      </button>
      <button data-testid="flush-btn" onClick={() => void viteControl.flush()}>
        Flush
      </button>
    </main>
  );
});

export default function App() {
  return (
    <StrictMode>
      <ViteStoreProvider>
        <Suspense fallback={<div data-testid="suspense-fallback">Suspending...</div>}>
          <CounterPanel />
        </Suspense>
      </ViteStoreProvider>
    </StrictMode>
  );
}
