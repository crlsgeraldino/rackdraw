'use client';

import { useReactFlowStoreApi, useUpdateNodeInternals } from '@xyflow/react';
import { useCallback } from 'react';

/*
 * React Flow's useUpdateNodeInternals re-measures the nodes it is given one animation frame later, and each call is a
 * separate canvas update (and a separate redraw of the whole page). Every icon device asks for it when it mounts, so
 * opening a page of n devices made n redraws in one frame: opening a page with thousands of devices hung (f15). This
 * collects the ids asked for while React commits and asks React Flow once, for all of them (per canvas).
 */
type Update = ReturnType<typeof useUpdateNodeInternals>;
const queues = new WeakMap<object, { ids: Set<string>; update: Update }>();

export function useBatchedUpdateNodeInternals(): (id: string) => void {
  const update = useUpdateNodeInternals();
  const { optionsStore } = useReactFlowStoreApi();
  return useCallback((id: string) => {
    let q = queues.get(optionsStore);
    if (!q) {
      const fresh = { ids: new Set<string>(), update };
      q = fresh;
      queues.set(optionsStore, fresh);
      queueMicrotask(() => {
        queues.delete(optionsStore);
        fresh.update([...fresh.ids]);
      });
    }
    q.ids.add(id);
  }, [update, optionsStore]);
}
