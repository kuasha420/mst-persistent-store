---
name: mst-persistent-store-install
description: Step-by-step setup wizard to install and scaffold mst-persistent-store v4.0.0 in a React, Next.js, Vite, React Native, Expo, or framework-agnostic (Vue/vanilla/Node) project.
disable-model-invocation: true
---

# Install & Scaffold `mst-persistent-store` v4.0.0

Follow this workflow when the user asks to install and set up `mst-persistent-store` in a project.

## Step 1: Inspect Target Project

Read `package.json` and `tsconfig.json` (if present) to determine:

1. **Framework**: Next.js (App Router vs Pages), Vite/CRA/React SPA, React Native CLI, Expo, or non-React (Vue/Svelte/Solid/Node).
2. **Package manager**: Check lockfile (`yarn.lock`, `pnpm-lock.yaml`, `package-lock.json`, `bun.lockb`).
3. **Peer compatibility**:
   - `mobx-state-tree`: must be `>=7` (note: `mobx-state-tree@^7.4.0` works with `mobx@6.x` if the app cannot upgrade to MobX 7).
   - `react`: must be `>=18.2 <20` if using the root React entry (`mst-persistent-store`). Not needed for `mst-persistent-store/core`.
   - `typescript`: if `<5` or `tsconfig.json` uses `moduleResolution: "node"`, import `createJsonStorage` / `createWebStorage` from `'mst-persistent-store'` instead of `'mst-persistent-store/storage'`.
   - Check if `babel-plugin-react-compiler` is configured (if so, note `'use no memo';` for `observer()` components).

## Step 2: Install Packages

Install `mst-persistent-store` and required peers using the project's package manager:

- **React + Web (`createWebStorage` — zero extra storage dep)**:
  `mst-persistent-store` + `mobx-state-tree` (+ `react` if not already installed)
- **Web using `mst-persistent-store/storage` (`defaultStorage`)**:
  also install `localforage` (`>=1.10`)
- **React Native / Expo using `AsyncStorage`**:
  also install `@react-native-async-storage/async-storage` (`>=1.20`)
- **React Native using MMKV v4**:
  also install `react-native-mmkv`
- **Framework-agnostic (`mst-persistent-store/core`)**:
  `mst-persistent-store` + `mobx-state-tree` (no `react` required)
- **Optional devtool**:
  install `mobx-devtools-mst` (`>=0.9`) if development devtools are desired.

## Step 3: Scaffold Store & Provider (or Core)

Choose the matching adapter and scaffold cleanly:

1. **Web / Next.js / Vite**:
   - Create store file (with `'use client';` at top for Next.js App Router) using `createPersistentStore(RootStore, { storage: createWebStorage('local'), storageKey: '...', init: ... })`.
   - Destructure `[PersistentStoreProvider, usePersistentStore, storeControl]`.
   - Wrap app/layout in `<PersistentStoreProvider fallback={...}>` (or pass `initialSnapshot` for SSR isolation).
   - Enable `syncTabs: true` if multi-tab sync is desired; `flushOnPageHide: true` is enabled by default.
   - Add `version: 1` + `migrate` if the app needs production schema evolution (important because `mobx-state-tree@9` disables `applySnapshot` typechecking when `NODE_ENV=production`).
2. **React Native**:
   - Use `defaultStorage` from `'mst-persistent-store/storage'` or `createJsonStorage` from `'mst-persistent-store'` with MMKV v4 (`createMMKV` + `.remove()`) or `AsyncStorage`.
   - If Jest is configured, ensure `mst-persistent-store` is allowed in `transformIgnorePatterns`.
3. **Expo**:
   - Use `createJsonStorage(() => AsyncStorage)` from `'mst-persistent-store'` so iOS, Android, and Expo Web share `AsyncStorage` without pulling in `localforage` on web.
4. **Non-React (Vue / Svelte / Vanilla / Node)**:
   - Import `createPersistentStoreCore` from `'mst-persistent-store/core'`, call `const dispose = await core.start()`, and wire `dispose()` to teardown.

## Step 4: Verify

Run the project's native verification commands (type-check, lint, unit tests, and build) and report the exact results.
