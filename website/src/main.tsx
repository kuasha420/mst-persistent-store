import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/parallax.css';
import './styles/layout.css';
import { PersistentStoreProvider } from './store/siteStore';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PersistentStoreProvider>
      <App />
    </PersistentStoreProvider>
  </StrictMode>
);
