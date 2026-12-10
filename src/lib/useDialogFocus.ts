'use client';

/**
 * Keyboard focus for a modal dialog: on open, focus goes into it (its first field or button, else the dialog), Tab and
 * Shift+Tab stay inside it, and on close focus goes back to what had it (the ribbon button that opened it).
 * `trap: false` is for a panel beside the drawing (Check diagram, Comments): focus goes in and comes back, but Tab
 * may leave it. A dialog rendered out of sight (the search box's hidden copy of the ribbon) does nothing.
 */
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export function useDialogFocus<T extends HTMLElement>(active = true, { trap = true }: { trap?: boolean } = {}) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const box = ref.current;
    if (!active || !box || box.closest('[hidden]')) return;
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
      if (e.key !== 'Tab' || !trap) return;
      // Only the dialog on top keeps Tab (a prompt opened over this one has its own).
      const at0 = document.activeElement;
      if (at0 && at0 !== document.body && !box.contains(at0) && at0.closest('[aria-modal="true"], [role="alertdialog"]')) return;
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
  }, [active, trap]);
  return ref;
}
