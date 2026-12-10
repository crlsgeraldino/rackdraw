'use client';

/**
 * Keyboard focus for a modal dialog: on open, focus goes into it (its first field or button, else the dialog), Tab and
 * Shift+Tab stay inside it, and on close focus goes back to what had it (the ribbon button that opened it).
 */
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export function useDialogFocus<T extends HTMLElement>(active = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const box = ref.current;
    if (!active || !box) return;
    const before = document.activeElement as HTMLElement | null;
    const items = () => [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => (!el.hidden && el.offsetParent !== null) || el === document.activeElement);
    if (!box.contains(document.activeElement)) {
      // The first field if there is one (what you came to fill in), else the first button that isn't "Close".
      const list = items();
      const first = list.find((el) => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) ?? list.find((el) => el.getAttribute('aria-label') !== 'Close') ?? list[0];
      if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1');
      (first ?? box).focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = items();
      if (!list.length) { e.preventDefault(); box.focus(); return; }
      const first = list[0], last = list[list.length - 1];
      const at = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (at === first || at === box || !box.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !box.contains(at))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (before && document.contains(before) && typeof before.focus === 'function') before.focus({ preventScroll: true });
    };
  }, [active]);
  return ref;
}
