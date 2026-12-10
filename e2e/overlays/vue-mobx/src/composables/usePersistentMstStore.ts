import { onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { getSnapshot, type IAnyModelType, type SnapshotOut } from 'mobx-state-tree';
import { autorun } from 'mobx';
import {
  createPersistentStoreCore,
  type CreatePersistentStoreOptions,
  type HydrationStatusSnapshot,
} from 'mst-persistent-store/core';

export function usePersistentMstStore<T extends IAnyModelType>(
  model: T,
  options: CreatePersistentStoreOptions<T>
) {
  const core = createPersistentStoreCore(model, options);
  const snapshot = shallowRef<SnapshotOut<T>>(getSnapshot(core.store));
  const hydration = ref<HydrationStatusSnapshot>(core.getHydrationStatus());

  const stopAutorun = autorun(() => {
    snapshot.value = getSnapshot(core.store);
  });
  const stopHydration = core.subscribeHydrationStatus(() => {
    hydration.value = core.getHydrationStatus();
  });

  onMounted(() => {
    void core.start();
  });

  onUnmounted(() => {
    stopAutorun();
    stopHydration();
    core.stop();
  });

  return {
    store: core.store,
    core,
    snapshot,
    hydration,
    flush: core.flush,
  };
}
