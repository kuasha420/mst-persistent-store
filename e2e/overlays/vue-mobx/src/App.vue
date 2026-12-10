<script setup lang="ts">
import { usePersistentMstStore } from './composables/usePersistentMstStore';
import { VueAppModel, vueStoreOptions } from './store/appStore';

const { store, snapshot, hydration, flush } = usePersistentMstStore(VueAppModel, vueStoreOptions);
</script>

<template>
  <main>
    <div data-testid="status">{{ hydration.status }}</div>
    <div data-testid="count">{{ snapshot.count }}</div>
    <div data-testid="label">{{ snapshot.label }}</div>
    <button data-testid="inc-btn" @click="store.increment()">Inc</button>
    <button data-testid="label-btn" @click="store.setLabel('persisted-vue')">Label</button>
    <button data-testid="flush-btn" @click="void flush()">Flush</button>
  </main>
</template>
