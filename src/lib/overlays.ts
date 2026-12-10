'use client';

import { useCallback, useRef, useSyncExternalStore } from 'react';

/**
 * Sizes of things drawn outside a device's box (its label, its info box), so cables can be routed around them.
 * Sizes are in diagram units (CSS pixels before zoom), keyed `${nodeId}|label` or `${nodeId}|info`.
 */
const sizes = new Map<string, { w: number; h: number }>();

/** Space between a device and its info box (room for a cable to run between them). */
export const INFO_GAP = 32;
let version = 0;
const listeners = new Set<() => void>();

/*
 * Listeners are told once per batch of changes, not once per change: opening a page mounts every device label at
 * once, and telling every cable about each label (devices × cables calls) hung pages with thousands of devices.
 */
let notifyQueued = false;
function notify() {
  notifyQueued = false;
  listeners.forEach((l) => l());
}

function set(key: string, size: { w: number; h: number } | null) {
  const old = sizes.get(key);
  if (size ? old && old.w === size.w && old.h === size.h : !old) return;
  if (size) sizes.set(key, size);
  else sizes.delete(key);
  version++;
  if (!notifyQueued) {
    notifyQueued = true;
    queueMicrotask(notify);
  }
}

export const overlaySize = (key: string) => sizes.get(key);
/** Changes whenever a label or info box changes size (for caches of obstacle boxes). */
export const overlayVersion = () => version;

/** Calls `cb` (once per batch) whenever a label or info box changes size; returns the unsubscribe. */
export function subscribeOverlays(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Re-renders when any overlay changes size. */
export function useOverlayVersion() {
  return useSyncExternalStore(subscribeOverlays, () => version, () => 0);
}

/*
 * One ResizeObserver for every label and info box. It reports elements once they are laid out (also right after they
 * mount), all together and before the frame is painted, so sizes are read without forcing a layout per element (each
 * label used to read its size the moment it mounted: one forced layout per device).
 */
const keyOf = new Map<Element, string>();
let observer: ResizeObserver | null = null;
function sharedObserver() {
  observer ??= new ResizeObserver((entries) => {
    for (const e of entries) {
      const key = keyOf.get(e.target);
      if (key === undefined) continue;
      const el = e.target as HTMLElement;
      set(key, { w: el.offsetWidth, h: el.offsetHeight });
    }
  });
  return observer;
}

/** Callback ref for an overlay element: keeps its size registered under `key` while it is mounted. */
export function useOverlaySize<T extends HTMLElement>(key: string) {
  const current = useRef<T | null>(null);
  return useCallback(
    (el: T | null) => {
      if (current.current) {
        sharedObserver().unobserve(current.current);
        keyOf.delete(current.current);
        current.current = null;
      }
      if (!el) {
        set(key, null);
        return;
      }
      current.current = el;
      keyOf.set(el, key);
      sharedObserver().observe(el);
    },
    [key],
  );
}
