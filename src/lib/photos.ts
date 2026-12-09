/**
 * Site photos on a device or a rack (like Hudu's rack photos): the closet, a label, the serial plate, how it is
 * cabled. Kept in the drawing as data: URLs (a .rackdraw file stores each as a real file under media/), shown in
 * Shape Data, the rack panel and the hover card, and printed in the PDF and Word reports.
 */
import { allDevices } from './project';
import type { Project } from './types';

export interface Photo {
  id: string;
  /** data:image/png|jpeg|webp|gif URL (large photos are shrunk when added). */
  src: string;
  caption?: string;
  /** When it was added (ms). */
  at?: number;
}

/** At most this many photos on one device or rack. */
export const MAX_PHOTOS = 24;

const SRC = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,[A-Za-z0-9+/=\s]+$/i;

/** The photos in a value read from a file: well-formed ones only, captions as text. */
export function cleanPhotos(v: unknown): Photo[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Photo[] = [];
  for (const p of v) {
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    if (typeof o.src !== 'string' || !SRC.test(o.src)) continue;
    out.push({
      id: typeof o.id === 'string' && o.id ? o.id : `ph-${Math.random().toString(36).slice(2, 10)}`,
      src: o.src,
      ...(typeof o.caption === 'string' && o.caption ? { caption: o.caption.slice(0, 500) } : {}),
      ...(typeof o.at === 'number' && Number.isFinite(o.at) ? { at: o.at } : {}),
    });
    if (out.length >= MAX_PHOTOS) break;
  }
  return out.length ? out : undefined;
}

export interface PhotoSubject { kind: 'device' | 'rack'; id: string; title: string; photos: Photo[] }

/** Every device and rack with photos, in page order then rack order, for the reports. */
export function photoSubjects(p: Project): PhotoSubject[] {
  const out: PhotoSubject[] = [];
  for (const d of allDevices(p)) {
    const photos = (d.data.photos as Photo[] | undefined) ?? [];
    if (photos.length) out.push({ kind: 'device', id: d.id, title: d.data.name || 'Device', photos });
  }
  for (const r of p.racks ?? []) {
    if (r.photos?.length) out.push({ kind: 'rack', id: r.id, title: `Rack ${[r.name, r.location].filter(Boolean).join(' – ')}`, photos: r.photos });
  }
  return out;
}

/**
 * A photo as it is kept: at most 1600 pixels on its long side, as WebP (or kept as it is when it is already a small
 * JPEG / WebP). Photos are saved with the client and every Version History copy, so they are kept small. Browser only.
 */
export async function compactPhoto(src: string, maxSide = 1600): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('This picture could not be read.'));
    i.src = src;
  });
  const big = Math.max(img.naturalWidth, img.naturalHeight, 1);
  if (big <= maxSide && /^data:image\/(jpeg|webp);/i.test(src) && src.length < 600_000) return src;
  const k = Math.min(1, maxSide / big);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const webp = c.toDataURL('image/webp', 0.85);
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.85);
}

/** A photo as a JPEG for a report (PDF and Word can't take WebP), no larger than `maxSide` pixels. Browser only. */
export async function photoForReport(src: string, maxSide = 1400): Promise<{ url: string; width: number; height: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('A photo could not be read.'));
    i.src = src;
  });
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; // transparent PNGs on white, as on paper
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return { url: c.toDataURL('image/jpeg', 0.85), width: c.width, height: c.height };
}
