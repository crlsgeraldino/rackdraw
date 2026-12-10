'use client';

import { overlayVersion } from './overlays';

/** What changes while the canvas is still drawing a page: label sizes and the cables' drawn paths. */
function fingerprint() {
  let n = 0;
  document.querySelectorAll('.react-flow__edge-path').forEach((p) => { n = (n * 31 + (p.getAttribute('d')?.length ?? 0)) | 0; });
  return `${overlayVersion()}|${n}`;
}

/**
 * Waits until the canvas has drawn the page just shown (for exports that capture it): `drawn` says every item is on
 * the canvas and measured, then nothing (labels, cables) may change for a few checks. At least `min` ms, at most `max`
 * ms. Exports used to wait a fixed 700 ms per page: too long for small pages (a 30-page Word report spent 20 s
 * waiting), too short for very big ones. Polls with timers, not animation frames, so it also ends in a hidden window.
 */
export async function canvasSettled(drawn: () => boolean, o: { min?: number; max?: number } = {}) {
  const min = o.min ?? 250, max = o.max ?? 5000;
  const t0 = Date.now();
  let last = '', calm = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 50));
    const fp = drawn() ? fingerprint() : '';
    calm = fp && fp === last ? calm + 1 : 0;
    last = fp;
    const t = Date.now() - t0;
    if ((calm >= 3 && t >= min) || t >= max) return;
  }
}
