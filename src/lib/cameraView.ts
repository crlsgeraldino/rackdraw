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
  /** How far it sees usefully (identify / recognise distance), in the page's unit (ft or m); unscaled pages: ft. */
  range?: number;
}

export const CAMERA_DEFAULTS = { direction: 180, angle: 90, rangeFt: 30, rangeM: 10 };
/** Unscaled pages: a range in feet drawn at this many diagram pixels per foot (a typical office plan). */
export const UNSCALED_PX_PER_FT = 8;

/** A camera: the built-in camera shapes, a custom shape filed under cameras, or any device given a view. */
export function isCamera(d: DeviceNode, st?: StencilDef) {
  if (d.data.cameraView) return true;
  const id = st?.id ?? d.data.stencilId;
  return id === 'camera' || /camera|cctv/i.test(st?.category ?? '') || /camera|cctv/i.test(st?.name ?? '');
}

/** The view with its defaults filled in, and its range in diagram pixels on a page with this scale. */
export function viewOf(d: DeviceNode, scale?: PageScale) {
  const v = d.data.cameraView ?? {};
  const unit = scale?.unit ?? 'ft';
  const range = v.range !== undefined && v.range > 0 ? v.range : unit === 'm' ? CAMERA_DEFAULTS.rangeM : CAMERA_DEFAULTS.rangeFt;
  const px = scale && scale.perPx > 0 ? range / scale.perPx : range * UNSCALED_PX_PER_FT;
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  return {
    direction: (((v.direction ?? CAMERA_DEFAULTS.direction) % 360) + 360) % 360,
    angle: clamp(v.angle ?? CAMERA_DEFAULTS.angle, 1, 360),
    range, unit, px: clamp(px, 4, 20000),
  };
}

/** SVG path of the cone from (cx, cy): `angle` wide, centred on the compass `direction`, `r` long. */
export function conePath(cx: number, cy: number, direction: number, angle: number, r: number) {
  if (angle >= 360) return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  // Compass bearing → screen angle (0 = right, y down).
  const toXY = (bearing: number) => {
    const a = ((bearing - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const [x1, y1] = toXY(direction - angle / 2), [x2, y2] = toXY(direction + angle / 2);
  const f = (n: number) => Math.round(n * 10) / 10;
  return `M${f(cx)},${f(cy)}L${f(x1)},${f(y1)}A${f(r)},${f(r)} 0 ${angle > 180 ? 1 : 0},1 ${f(x2)},${f(y2)}Z`;
}
