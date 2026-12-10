import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { types } from 'mobx-state-tree';
import { createJsonStorage, createPersistentStoreCore } from 'mst-persistent-store/core';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const STORE_FILE = path.join(APP_DIR, '.headless-store.json');
const STORAGE_KEY = 'headless-mst-v4';
const phase = process.argv.includes('--phase=read') ? 'read' : 'write';

const storage = createJsonStorage(() => ({
  getItem: (key) => {
    if (!fs.existsSync(STORE_FILE)) return null;
    return JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'))[key] ?? null;
  },
  setItem: (key, val) => {
    const data = fs.existsSync(STORE_FILE) ? JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) : {};
    data[key] = val;
    fs.writeFileSync(STORE_FILE, JSON.stringify(data));
  },
  removeItem: (key) => {
    if (!fs.existsSync(STORE_FILE)) return;
    const data = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    delete data[key];
    fs.writeFileSync(STORE_FILE, JSON.stringify(data));
  },
}));

const Model = types
  .model('HeadlessModel', {
    count: types.optional(types.number, 0),
    label: types.optional(types.string, 'init'),
  })
  .actions((self) => ({
    inc() {
      self.count += 1;
    },
    setLabel(v) {
      self.label = v;
    },
  }));

const core = createPersistentStoreCore(Model, {
  storage,
  storageKey: STORAGE_KEY,
  writeDelay: 25,
  logging: false,
  devtool: false,
});

await core.start();
await core.hydrationPromise;

if (phase === 'write') {
  core.store.inc();
  core.store.setLabel('headless-persisted');
  await core.flush();
} else {
  assert.equal(core.getHydrationStatus().status, 'hydrated');
  assert.equal(core.store.count, 1);
  assert.equal(core.store.label, 'headless-persisted');
}
core.stop();
console.log(JSON.stringify({ phase, count: core.store.count, label: core.store.label }));
