import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const dist = (p: string) => fileURLToPath(new URL(`../dist/module/${p}`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Order matters: most specific first.
    alias: [
      { find: /^mst-persistent-store\/core$/, replacement: dist('core.js') },
      { find: /^mst-persistent-store\/storage$/, replacement: dist('storage/index.js') },
      { find: /^mst-persistent-store$/, replacement: dist('index.js') },
    ],
    // The built library lives outside website/, so make sure peers resolve to a single copy
    // from website/node_modules instead of the repo root's dev dependencies.
    dedupe: ['react', 'react-dom', 'mobx', 'mobx-state-tree', 'mobx-react-lite'],
  },
  optimizeDeps: {
    exclude: ['mst-persistent-store'],
  },
  server: {
    fs: { allow: ['..'] },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
