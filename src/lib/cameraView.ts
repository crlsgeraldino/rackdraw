/**
 * Camera coverage on floor plans: each camera's field of view drawn as a cone (which way it looks, how wide, how
 * far), so blind spots show before the cameras are hung. To scale when the page has a drawing scale. Pure geometry;
 * CameraViews draws it.
 */
import type { DeviceNode, PageScale, StencilDef } from './types';

export interface CameraView {
  /** Compass bearing the camera faces: 0 = up the page, 90 = right; clockwise. */
  direction?: number;
  /** Horizontal field of view, degrees. */
  angle?: number;
  /** How far it sees usefully (identify / recognise distance), in `unit` (else the page's unit; unscaled pages: ft). */
  range?: number;
  /** The unit `range` was given in: a page switched from feet to metres keeps the same real distance. */
  unit?: 'ft' | 'm';
}

const FT_PER_M = 3.28084;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** A camera view from a file: numbers only (a garbled one shows the default cone, never a broken one). */
export function cleanCameraView(v: unknown): CameraView | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const out: CameraView = {};
  const d = num(o.direction), a = num(o.angle), r = num(o.range);
  if (d !== undefined) out.direction = ((d % 360) + 360) % 360;
  if (a !== undefined && a > 0) out.angle = Math.min(360, a);
  if (r !== undefined && r > 0) out.range = Math.min(100000, r);
  if (o.unit === 'ft' || o.unit === 'm') out.unit = o.unit;
  return out;
}

export const CAMERA_DEFAULTS = { direction: 180, angle: 90, rangeFt: 30, rangeM: 10 };
/** Unscaled pages: a range in feet drawn at this many diagram pixels per foot (a typical office plan). */
export const UNSCALED_PX_PER_FT = 8;

/** A camera: the built-in camera shapes, a custom shape filed under cameras, or any device given a view. */
export function isCamera(d: DeviceNode, st?: StencilDef) {
  if (d.data.cameraView && typeof d.data.cameraView === 'object') return true;
  const id = st?.id ?? d.data.stencilId;
  if (id === 'camera') return true;
  // Camera accessories (mounts, power injectors, housings) aren't cameras.
  if (/mount|bracket|injector|housing|power|cable|monitor|nvr|dvr|recorder/i.test(st?.name ?? '')) return false;
  return /camera|cctv/i.test(st?.category ?? '') || /camera|cctv/i.test(st?.name ?? '');
}

/** The view with its defaults filled in, and its range in diagram pixels on a page with this scale. */
export function viewOf(d: DeviceNode, scale?: PageScale) {
  const v = d.data.cameraView ?? {};
  const unit = scale?.unit ?? 'ft';
  const given = num(v.range) !== undefined && v.range! > 0 ? v.range! : undefined;
  // A range given in the other unit, converted (shown rounded to a tenth).
  const conv = given !== undefined && v.unit && v.unit !== unit ? Math.round((unit === 'm' ? given / FT_PER_M : given * FT_PER_M) * 10) / 10 : given;
  const range = conv ?? (unit === 'm' ? CAMERA_DEFAULTS.rangeM : CAMERA_DEFAULTS.rangeFt);
  const px = scale && scale.perPx > 0 ? range / scale.perPx : range * UNSCALED_PX_PER_FT;
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  return {
    direction: (((num(v.direction) ?? CAMERA_DEFAULTS.direction) % 360) + 360) % 360,
    angle: clamp(num(v.angle) ?? CAMERA_DEFAULTS.angle, 1, 360),
    range, unit, px: clamp(px, 4, 20000),
  };
}

/** SVG path of the cone from (cx, cy): `angle` wide, centred on the compass `direction`, `r` long. */
export function conePath(cx: number, cy: number, direction: number, angle: number, r: number) {
  // Nearly all the way round: a circle (an arc whose ends meet would draw nothing).
  if (angle >= 359.5) return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  // Compass bearing → screen angle (0 = right, y down).
  const toXY = (bearing: number) => {
    const a = ((bearing - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const [x1, y1] = toXY(direction - angle / 2), [x2, y2] = toXY(direction + angle / 2);
  const f = (n: number) => Math.round(n * 10) / 10;
  return `M${f(cx)},${f(cy)}L${f(x1)},${f(y1)}A${f(r)},${f(r)} 0 ${angle > 180 ? 1 : 0},1 ${f(x2)},${f(y2)}Z`;
}

/** The cone as a polygon (for Visio): the camera, then points along the arc. */
export function conePoints(cx: number, cy: number, direction: number, angle: number, r: number, steps = 24): [number, number][] {
  const at = (bearing: number): [number, number] => {
    const a = ((bearing - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const pts: [number, number][] = [];
  const full = angle >= 359.5;
  if (!full) pts.push([cx, cy]);
  const from = full ? 0 : direction - angle / 2, span = full ? 360 : angle;
  const n = Math.max(2, Math.ceil((steps * span) / 90));
  for (let i = 0; i <= n - (full ? 1 : 0); i++) pts.push(at(from + (span * i) / n));
  return pts;
}

/**
 * A camera icon turned by `delta` degrees (clockwise) turns its view with it: the view as it should then be, or
 * undefined when the device isn't a camera (or nothing turns).
 */
export function turnedView(d: DeviceNode, delta: number, st?: StencilDef): CameraView | undefined {
  if (!delta || !isCamera(d, st)) return undefined;
  const v = cleanCameraView(d.data.cameraView) ?? {};
  const from = v.direction ?? CAMERA_DEFAULTS.direction;
  return { ...v, direction: (((from + delta) % 360) + 360) % 360 };
}
