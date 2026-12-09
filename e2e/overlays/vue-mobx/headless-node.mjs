import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { types } from 'mobx-state-tree';
import { createJsonStorage, createPersistentStoreCore } from 'mst-persistent-store/core';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const STORE_FILE = path.join(APP_DIR, '.headless-store.json');
const STORAGE_KEY = 'headless-mst-v4';

function createFileRawStorage(filePath) {
  const readMap = () => {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf8');
    return raw ? JSON.parse(raw) : {};
  };
  const writeMap = (map) => {
    fs.writeFileSync(filePath, JSON.stringify(map, null, 2), 'utf8');
  };
  return {
    getItem(key) {
      const map = readMap();
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    },
    setItem(key, value) {
      const map = readMap();
      map[key] = value;
      writeMap(map);
    },
    removeItem(key) {
      const map = readMap();
      delete map[key];
      writeMap(map);
    },
  };
}

const HeadlessModel = types
  .model('HeadlessStore', {
    count: types.optional(types.number, 0),
    label: types.optional(types.string, 'initial'),
    tags: types.optional(types.map(types.string), {}),
  })
  .actions((self) => ({
    increment() {
      self.count += 1;
    },
    setLabel(val) {
      self.label = val;
    },
    setTag(k, v) {
      self.tags.set(k, v);
    },
  }));

const phase = process.argv.includes('--phase=read') ? 'read' : 'write';

const core = createPersistentStoreCore(HeadlessModel, {
  storage: createJsonStorage(() => createFileRawStorage(STORE_FILE)),
  storageKey: STORAGE_KEY,
  writeDelay: 50,
  version: 1,
  logging: false,
  devtool: false,
  init: {
    count: 0,
    label: 'initial',
    tags: {},
  },
});

const dispose = await core.start();

if (phase === 'write') {
  if (fs.existsSync(STORE_FILE)) {
    fs.unlinkSync(STORE_FILE);
  }
  core.store.increment();
  core.store.increment();
  core.store.setLabel('persisted-from-process-1');
  core.store.setTag('env/node~esm', 'headless-ok');
  await core.flush();
  dispose();
  console.log(
    JSON.stringify({
      phase: 'write',
      pid: process.pid,
      status: core.getHydrationStatus().status,
      count: core.store.count,
      label: core.store.label,
      tag: core.store.tags.get('env/node~esm'),
      fileExists: fs.existsSync(STORE_FILE),
    })
  );
} else {
  assert.equal(core.getHydrationStatus().status, 'hydrated');
  assert.equal(core.store.count, 2);
  assert.equal(core.store.label, 'persisted-from-process-1');
  assert.equal(core.store.tags.get('env/node~esm'), 'headless-ok');
  dispose();
  console.log(
    JSON.stringify({
      phase: 'read',
      pid: process.pid,
      status: core.getHydrationStatus().status,
      count: core.store.count,
      label: core.store.label,
      tag: core.store.tags.get('env/node~esm'),
    })
  );
}
