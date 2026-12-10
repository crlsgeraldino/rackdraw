/**
 * The obstacle boxes of a canvas (items, device labels, info boxes) with a coarse spatial index, so each cable can
 * find the boxes near it without walking every item on the page. Built once per change of the canvas and shared by
 * all cables (it used to be cables × items on every change, which hung big pages: f15).
 */

export type ObstacleBox = { id: string; x: number; y: number; w: number; h: number; text: string };
export interface Window { left: number; top: number; right: number; bottom: number }

/** Size of a bucket of the index (diagram units). */
const CELL = 256;
const cellOf = (v: number) => Math.floor(v / CELL);

export class ObstacleIndex {
  readonly boxes: ObstacleBox[];
  private readonly cells = new Map<number, number[]>();
  /** Boxes too big (or too odd) to put in buckets: always checked. */
  private readonly always: number[] = [];
  private readonly mark: Uint32Array;
  private stamp = 0;
  private minCx = Infinity;
  private minCy = Infinity;
  private maxCx = -Infinity;
  private maxCy = -Infinity;

  constructor(boxes: ObstacleBox[]) {
    this.boxes = boxes;
    this.mark = new Uint32Array(boxes.length);
    boxes.forEach((b, i) => {
      const cx0 = cellOf(b.x), cx1 = cellOf(b.x + b.w), cy0 = cellOf(b.y), cy1 = cellOf(b.y + b.h);
      if (!Number.isFinite(cx0 + cx1 + cy0 + cy1) || (cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4096) { this.always.push(i); return; }
      this.minCx = Math.min(this.minCx, cx0); this.maxCx = Math.max(this.maxCx, cx1);
      this.minCy = Math.min(this.minCy, cy0); this.maxCy = Math.max(this.maxCy, cy1);
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const k = cellKey(cx, cy);
          const list = this.cells.get(k);
          if (list) list.push(i);
          else this.cells.set(k, [i]);
        }
      }
    });
  }

  /** Same boxes (ids, positions, sizes) as `other`, in the same order. */
  sameAs(other: ObstacleIndex | null): boolean {
    if (!other || other.boxes.length !== this.boxes.length) return false;
    for (let i = 0; i < this.boxes.length; i++) if (other.boxes[i].text !== this.boxes[i].text) return false;
    return true;
  }

  /**
   * The text of every box touching `win`, in the boxes' order: exactly what walking all the boxes gives.
   */
  keyFor(win: Window): string {
    const cx0 = Math.max(cellOf(win.left), this.minCx), cx1 = Math.min(cellOf(win.right), this.maxCx);
    const cy0 = Math.max(cellOf(win.top), this.minCy), cy1 = Math.min(cellOf(win.bottom), this.maxCy);
    const near = (b: ObstacleBox) => !(b.x > win.right || b.x + b.w < win.left || b.y > win.bottom || b.y + b.h < win.top);
    // A window covering most of the page: walking the list is as quick.
    if (!(cx1 >= cx0 && cy1 >= cy0) || (cx1 - cx0 + 1) * (cy1 - cy0 + 1) > this.cells.size) {
      let key = '';
      for (const b of this.boxes) if (near(b)) key += b.text;
      return key;
    }
    if (++this.stamp === 0xffffffff) { this.mark.fill(0); this.stamp = 1; }
    const found: number[] = [];
    for (const i of this.always) {
      this.mark[i] = this.stamp;
      if (near(this.boxes[i])) found.push(i);
    }
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const list = this.cells.get(cellKey(cx, cy));
        if (!list) continue;
        for (const i of list) {
          if (this.mark[i] === this.stamp) continue;
          this.mark[i] = this.stamp;
          if (near(this.boxes[i])) found.push(i);
        }
      }
    }
    found.sort((a, b) => a - b);
    let key = '';
    for (const i of found) key += this.boxes[i].text;
    return key;
  }
}

/** One number per bucket (pages stay far inside ±2^20 buckets). */
const cellKey = (cx: number, cy: number) => (cx + 1_048_576) * 2_097_152 + (cy + 1_048_576);
