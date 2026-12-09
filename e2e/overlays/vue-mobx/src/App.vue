<script setup lang="ts">
import { ref } from 'vue';
import { StorageParseError, type HydrationErrorContext, type HydrationMeta } from 'mst-persistent-store/core';
import { usePersistentMstStore } from './composables/usePersistentMstStore';
import { AppStoreModel, createAppStoreOptions, STORAGE_KEY } from './store/appStore';

const lastHydrationMeta = ref<HydrationMeta | null>(null);
const lastErrorInfo = ref<{
  name: string;
  message: string;
  isStorageParseError: boolean;
  phase: HydrationErrorContext['phase'];
  storageKey: string;
} | null>(null);

const { store, snapshot, hydration, rehydrate, flush, clearStorage } = usePersistentMstStore(
  AppStoreModel,
  createAppStoreOptions({
    onHydrate: (_s, meta) => {
      lastHydrationMeta.value = meta;
    },
    onHydrationError: (error, context) => {
      lastErrorInfo.value = {
        name: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
        isStorageParseError: error instanceof StorageParseError,
        phase: context.phase,
        storageKey: context.storageKey,
      };
    },
  })
);

const newTaskTitle = ref('');
const newLabelKey = ref('');
const newLabelValue = ref('');

function handleAddTask() {
  const title = newTaskTitle.value.trim();
  if (!title) return;
  const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  store.addTask(id, title, new Date('2026-12-31T00:00:00.000Z'));
  newTaskTitle.value = '';
}

function handleAddLabel() {
  const key = newLabelKey.value.trim();
  const val = newLabelValue.value.trim();
  if (!key) return;
  store.setLabel(key, val || 'true');
  newLabelKey.value = '';
  newLabelValue.value = '';
}
</script>

<template>
  <main class="app-shell" :data-theme="snapshot.settings.theme">
    <header>
      <h1>Vue 3.5 + MobX 7 + MST Persistent Store v4</h1>
      <div class="status-bar" data-testid="hydration-status">
        <span>Status: <strong data-testid="status-value">{{ hydration.status }}</strong></span>
        <span>Hydrated: <strong data-testid="is-hydrated">{{ hydration.isHydrated }}</strong></span>
        <span>Partial: <strong data-testid="is-partial">{{ hydration.isPartial }}</strong></span>
        <span>Storage Key: <code>{{ STORAGE_KEY }}</code></span>
      </div>
      <div v-if="lastHydrationMeta" class="meta-bar" data-testid="hydration-meta">
        <span>onHydrate meta: isPartial={{ lastHydrationMeta.isPartial }}, persistedVersion={{ lastHydrationMeta.persistedVersion ?? 'none' }}</span>
      </div>
      <div v-if="lastErrorInfo" class="error-bar" data-testid="hydration-error">
        <strong>Error ({{ lastErrorInfo.phase }}):</strong>
        <span>{{ lastErrorInfo.name }} — {{ lastErrorInfo.message }}</span>
        <span data-testid="is-storage-parse-error">StorageParseError={{ lastErrorInfo.isStorageParseError }}</span>
      </div>
    </header>

    <section class="card">
      <h2>Workspace & Settings</h2>
      <div class="row">
        <label>
          Workspace Name:
          <input
            data-testid="workspace-input"
            :value="snapshot.workspaceName"
            @input="store.setWorkspaceName(($event.target as HTMLInputElement).value)"
          />
        </label>
        <label>
          Theme:
          <select
            data-testid="theme-select"
            :value="snapshot.settings.theme"
            @change="store.setTheme(($event.target as HTMLSelectElement).value as 'light' | 'dark' | 'system')"
          >
            <option value="system">system</option>
            <option value="light">light</option>
            <option value="dark">dark</option>
          </select>
        </label>
        <button data-testid="toggle-compact" @click="store.toggleCompactMode()">
          Compact: {{ snapshot.settings.compactMode }}
        </button>
      </div>
      <p class="muted">
        Last Updated: <span data-testid="last-updated">{{ new Date(snapshot.lastUpdatedAt).toISOString() }}</span>
        <span v-if="snapshot.migratedFromVersion !== null" data-testid="migrated-from">
          | Migrated from v{{ snapshot.migratedFromVersion }}
        </span>
      </p>
    </section>

    <section class="card">
      <h2>Tasks & Reference</h2>
      <div class="row">
        <input
          data-testid="new-task-input"
          v-model="newTaskTitle"
          placeholder="New task title..."
          @keyup.enter="handleAddTask"
        />
        <button data-testid="add-task-btn" @click="handleAddTask">Add Task</button>
      </div>
      <p>
        Selected Task ID:
        <strong data-testid="selected-task">{{ snapshot.selectedTask ?? 'none' }}</strong>
      </p>
      <ul data-testid="task-list">
        <li v-for="task in snapshot.tasks" :key="task.id" :data-task-id="task.id">
          <label>
            <input type="checkbox" :checked="task.done" @change="store.toggleTask(task.id)" />
            <span :class="{ done: task.done }">{{ task.title }}</span>
          </label>
          <button @click="store.selectTask(task.id)">Select</button>
        </li>
      </ul>
    </section>

    <section class="card">
      <h2>Labels Map (supports / &amp; ~ keys)</h2>
      <div class="row">
        <input data-testid="label-key-input" v-model="newLabelKey" placeholder="scope/feature~v2" />
        <input data-testid="label-val-input" v-model="newLabelValue" placeholder="value" />
        <button data-testid="add-label-btn" @click="handleAddLabel">Set Label</button>
      </div>
      <ul data-testid="labels-list">
        <li v-for="(val, key) in snapshot.labels" :key="key">
          <code>{{ key }}</code> = <span>{{ val }}</span>
          <button @click="store.removeLabel(String(key))">x</button>
        </li>
      </ul>
    </section>

    <section class="card">
      <h2>Transient UI Slice (disallowList)</h2>
      <div class="row">
        <button data-testid="toggle-drawer-btn" @click="store.setUiDrawer(!snapshot.ui.drawerOpen)">
          Drawer Open: {{ snapshot.ui.drawerOpen }}
        </button>
        <input
          data-testid="search-query-input"
          :value="snapshot.ui.searchQuery"
          placeholder="Transient search query..."
          @input="store.setSearchQuery(($event.target as HTMLInputElement).value)"
        />
        <button data-testid="set-notice-btn" @click="store.setTransientNotice('Ephemeral alert')">
          Set Transient Notice
        </button>
      </div>
      <p data-testid="transient-notice">Notice: {{ snapshot.ui.transientNotice ?? 'none' }}</p>
    </section>

    <section class="card">
      <h2>Persistence Lifecycle Controls</h2>
      <div class="row">
        <button data-testid="flush-btn" @click="flush()">Flush Now</button>
        <button data-testid="rehydrate-btn" @click="rehydrate()">Rehydrate</button>
        <button data-testid="clear-storage-btn" @click="clearStorage()">Clear Storage</button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.app-shell {
  max-width: 840px;
  margin: 0 auto;
  padding: 1.5rem;
  font-family: system-ui, -apple-system, sans-serif;
}
.status-bar,
.meta-bar,
.error-bar,
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
  margin: 0.5rem 0;
}
.error-bar {
  padding: 0.5rem 0.75rem;
  border: 1px solid #dc2626;
  background: #fef2f2;
  color: #991b1b;
  border-radius: 6px;
}
.card {
  border: 1px solid #d4d4d8;
  border-radius: 8px;
  padding: 1rem;
  margin-top: 1rem;
}
.done {
  text-decoration: line-through;
  opacity: 0.65;
}
.muted {
  color: #52525b;
  font-size: 0.875rem;
}
</style>
