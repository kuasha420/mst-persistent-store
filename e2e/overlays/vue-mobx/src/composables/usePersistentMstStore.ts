import { autorun } from 'mobx';
import { getSnapshot, type IAnyModelType, type Instance, type SnapshotOut } from 'mobx-state-tree';
import {
  createPersistentStoreCore,
  type CreatePersistentStoreOptions,
  type HydrationStatusSnapshot,
  type PersistentStoreCore,
} from 'mst-persistent-store/core';
import { onMounted, onUnmounted, ref, shallowRef, type Ref, type ShallowRef } from 'vue';

export interface UsePersistentMstStoreResult<T extends IAnyModelType> {
  store: Instance<T>;
  core: PersistentStoreCore<T>;
  snapshot: ShallowRef<SnapshotOut<T>>;
  hydration: Ref<HydrationStatusSnapshot>;
  rehydrate: () => Promise<void>;
  flush: () => Promise<void>;
  clearStorage: () => Promise<void>;
}

/**
 * Vue 3 composable wrapping `createPersistentStoreCore` from `mst-persistent-store/core`
 * with MobX `autorun` snapshot tracking and `subscribeHydrationStatus`.
 */
export function usePersistentMstStore<T extends IAnyModelType>(
  model: T,
  options: CreatePersistentStoreOptions<T>
): UsePersistentMstStoreResult<T> {
  const core = createPersistentStoreCore(model, options);

  const snapshot = shallowRef<SnapshotOut<T>>(getSnapshot(core.store));
  const hydration = ref<HydrationStatusSnapshot>(core.getHydrationStatus());

  let disposed = false;
  let stopCore: (() => void) | undefined;

  const stopAutorun = autorun(() => {
    snapshot.value = getSnapshot(core.store);
  });

  const stopHydrationSub = core.subscribeHydrationStatus(() => {
    hydration.value = core.getHydrationStatus();
  });

  onMounted(() => {
    void core.start().then((cleanup) => {
      if (disposed) {
        cleanup();
      } else {
        stopCore = cleanup;
      }
    });
  });

  onUnmounted(() => {
    disposed = true;
    stopAutorun();
    stopHydrationSub();
    stopCore?.();
  });

  return {
    store: core.store,
    core,
    snapshot,
    hydration,
    rehydrate: core.rehydrate,
    flush: core.flush,
    clearStorage: core.clearStorage,
  };
}
