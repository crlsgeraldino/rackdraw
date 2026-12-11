/** Geometry for turned devices: the box a w×h drawing needs when turned by `deg` degrees. */

/** A dragged rotation angle: smooth (to the whole degree), or in 15° steps when `snap` (Shift held). Always 0–359. */
export function snapAngle(deg: number, snap: boolean): number {
  const a = snap ? Math.round(deg / 15) * 15 : Math.round(deg);
  return ((a % 360) + 360) % 360;
}

export const normDeg = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

export function turnedBox(w: number, h: number, deg: number) {
  const t = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  return { w: w * c + h * s, h: w * s + h * c };
}

/**
 * The box of a w × h rectangle (h = aspect × w) turned `deg` about its centre, from the box round it: the rectangle a
 * drawing program saved turned (Visio gives the box round it). Same centre.
 */
export function unturnBox(around: { x: number; y: number; w: number; h: number }, deg: number, aspect: number) {
  const t = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  const k = aspect > 0 ? aspect : 1;
  // Across: w·c + h·s = w (c + k s); down: w·s + h·c = w (s + k c). Use the larger, the steadier.
  const w = c + k * s >= s + k * c ? around.w / (c + k * s) : around.h / (s + k * c);
  const h = w * k;
  const cx = around.x + around.w / 2, cy = around.y + around.h / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}
