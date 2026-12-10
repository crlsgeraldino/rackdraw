'use client';

/*
 * While a dialog (or the File page) is open, the drawing behind it must not react to the keyboard: Delete,
 * Backspace, the arrow keys, Ctrl+A / X / V… would change items the user can't see. Every modal dialog carries
 * aria-modal="true"; message boxes are alertdialogs.
 */
import { useEffect, useState } from 'react';

const SELECTOR = '[aria-modal="true"], [role="alertdialog"]';

/** Whether a modal dialog is open now. */
export const modalOpen = () => typeof document !== 'undefined' && !!document.querySelector(SELECTOR);

/** Whether a modal dialog is open, kept up to date (for settings that must be given ahead, like React Flow's keys). */
export function useModalOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let frame = 0;
    const check = () => { frame = 0; setOpen(modalOpen()); };
    // Checked at most once a frame, however much the page changes.
    const obs = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(check); });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'role'] });
    check();
    return () => { obs.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return open;
}
