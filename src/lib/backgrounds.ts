/*
 * Design → Backgrounds (like Visio's Backgrounds gallery): page designs drawn behind the diagram, in the client's
 * theme colour. Each design is described once, as plain shapes sized to the page, and drawn the same way on the
 * canvas, in print and in the PDF report (and as the gallery's thumbnails), like Borders & Titles.
 *
 * Designs stay faint (colours mixed far towards the page colour) so labels and cables keep reading clearly.
 */
import type { BorderPart } from './borders';
import { themeById } from './themes';
import type { PageBackground, Project } from './types';
import { safeColor } from './safe';

export const BACKGROUND_DESIGNS: { id: PageBackground; name: string }[] = [
  { id: 'none', name: 'None' },
  { id: 'gradient', name: 'Soft gradient' },
  { id: 'header', name: 'Header wash' },
  { id: 'sideband', name: 'Side stripe' },
  { id: 'wave', name: 'Wave' },
  { id: 'corners', name: 'Corners' },
  { id: 'graph', name: 'Graph paper' },
  { id: 'dots', name: 'Dot grid' },
  { id: 'blueprint', name: 'Blueprint' },
  { id: 'pinstripe', name: 'Pinstripe' },
  { id: 'mesh', name: 'Network mesh' },
];

const IDS = new Set(BACKGROUND_DESIGNS.map((d) => d.id));

/** The client's background design (none when missing or not one of ours). */
export function pageBackground(p: Pick<Project, 'display'>): PageBackground {
  const id = p.display?.background;
  return id && IDS.has(id) ? id : 'none';
}

/** The design's colour: the one picked in Backgrounds, else the theme's first colour, else blue. */
export function backgroundAccent(p: Pick<Project, 'display' | 'theme'>): string {
  return safeColor(p.display?.backgroundColor, themeById(p.theme)?.zones[0] ?? '#3b82f6');
}

const hex = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** `color` mixed towards `base`: 0 = the colour, 1 = the base (the page colour). */
export function mix(color: string, base: string, amount: number): string {
  const a = hex(color), b = hex(base);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** A small repeatable sequence (the mesh is the same every time it is drawn). */
function rand(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/**
 * The shapes of a background design on a `W` × `H` page, in `color` over the page colour `base`. `short_` is the
 * short side of one printed sheet (a canvas page can be several sheets), so patterns keep their size as it grows.
 */
export function backgroundLayout(id: PageBackground, W: number, H: number, color: string, base = '#ffffff', short_ = Math.min(W, H)): BorderPart[] {
  const u = short_ / 612;
  const c = (amount: number) => mix(color, base, amount);
  const parts: BorderPart[] = [];
  const rect = (x: number, y: number, w: number, h: number, fill: string) => parts.push({ t: 'rect', x, y, w, h, fill });
  const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, width: number) => parts.push({ t: 'line', x1, y1, x2, y2, stroke, width });
  const grid = (step: number, major: number, minorColor: string, majorColor: string) => {
    for (let x = step; x < W; x += step) line(x, 0, x, H, Math.round(x / step) % major ? minorColor : majorColor, (Math.round(x / step) % major ? 0.6 : 1.1) * u);
    for (let y = step; y < H; y += step) line(0, y, W, y, Math.round(y / step) % major ? minorColor : majorColor, (Math.round(y / step) % major ? 0.6 : 1.1) * u);
  };
  const wave = (top: number, amp: number, phase: number, fill: string) => {
    const pts: [number, number][] = [[0, H]];
    const n = 48;
    for (let i = 0; i <= n; i++) {
      const x = (W * i) / n;
      pts.push([x, top + amp * Math.sin((x / W) * Math.PI * 2.2 + phase)]);
    }
    pts.push([W, H]);
    parts.push({ t: 'poly', pts, fill });
  };
  switch (id) {
    case 'gradient': {
      // From a light wash of the colour at the top to the page colour two-thirds of the way down.
      const n = 28, h = (H * 0.66) / n;
      for (let i = 0; i < n; i++) rect(0, i * h, W, h + 0.5, c(0.7 + (0.3 * i) / n));
      break;
    }
    case 'header':
      rect(0, 0, W, 58 * u, c(0.78));
      rect(0, 58 * u, W, 3 * u, c(0.35));
      break;
    case 'sideband':
      rect(0, 0, 30 * u, H, c(0.7));
      rect(36 * u, 0, 2 * u, H, c(0.4));
      break;
    case 'wave':
      wave(H - 84 * u, 16 * u, 0, c(0.8));
      wave(H - 52 * u, 12 * u, 1.9, c(0.6));
      break;
    case 'corners': {
      const big = 150 * u, small = 82 * u;
      parts.push({ t: 'poly', pts: [[0, 0], [big, 0], [0, big]], fill: c(0.8) });
      parts.push({ t: 'poly', pts: [[0, 0], [small, 0], [0, small]], fill: c(0.55) });
      parts.push({ t: 'poly', pts: [[W, H], [W - big, H], [W, H - big]], fill: c(0.8) });
      parts.push({ t: 'poly', pts: [[W, H], [W - small, H], [W, H - small]], fill: c(0.55) });
      break;
    }
    case 'graph':
      grid(18 * u, 5, c(0.86), c(0.7));
      break;
    case 'dots': {
      const s = 20 * u, d = 2.2 * u;
      for (let y = s; y < H; y += s) for (let x = s; x < W; x += s) rect(x - d / 2, y - d / 2, d, d, c(0.55));
      break;
    }
    case 'blueprint':
      rect(0, 0, W, H, c(0.86));
      grid(18 * u, 5, c(0.74), c(0.56));
      break;
    case 'pinstripe': {
      const s = 16 * u;
      for (let k = -H; k < W; k += s) {
        const x1 = Math.max(k, 0), y1 = x1 - k;
        const x2 = Math.min(k + H, W), y2 = x2 - k;
        if (x2 > x1) line(x1, y1, x2, y2, c(0.84), 0.8 * u);
      }
      break;
    }
    case 'mesh': {
      // A faint lattice of linked points, nudged so it looks drawn rather than ruled.
      const s = 72 * u, r = rand(7);
      const cols = Math.ceil(W / s) + 1, rows = Math.ceil(H / s) + 1;
      const at: [number, number][][] = [];
      for (let j = 0; j < rows; j++) {
        at.push([]);
        for (let i = 0; i < cols; i++) at[j].push([(i + 0.5) * s + (r() - 0.5) * s * 0.5, (j + 0.5) * s + (r() - 0.5) * s * 0.5]);
      }
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const [x, y] = at[j][i];
          if (i + 1 < cols) line(x, y, at[j][i + 1][0], at[j][i + 1][1], c(0.8), 0.8 * u);
          if (j + 1 < rows) line(x, y, at[j + 1][i][0], at[j + 1][i][1], c(0.8), 0.8 * u);
          if (i + 1 < cols && j + 1 < rows && r() < 0.35) line(x, y, at[j + 1][i + 1][0], at[j + 1][i + 1][1], c(0.86), 0.7 * u);
        }
      }
      const d = 4 * u;
      for (const row of at) for (const [x, y] of row) rect(x - d / 2, y - d / 2, d, d, c(0.6));
      // Nothing outside the page: the outer points sit past its edges.
      return parts.filter((p) => p.t !== 'rect' || (p.x > -d && p.y > -d && p.x < W && p.y < H));
    }
    default:
      break;
  }
  return parts;
}

/** The background shapes of a client's pages, or none. */
export function projectBackground(p: Pick<Project, 'display' | 'theme'>, W: number, H: number, short_ = Math.min(W, H)): BorderPart[] {
  const id = pageBackground(p);
  if (id === 'none') return [];
  return backgroundLayout(id, W, H, backgroundAccent(p), safeColor(p.display?.pageColor, '#ffffff'), short_);
}
