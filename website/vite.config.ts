import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || './',
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom', 'mobx', 'mobx-state-tree', 'mobx-react-lite'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
