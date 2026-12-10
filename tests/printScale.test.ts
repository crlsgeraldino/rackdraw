/** Resolution of the pictures put on paper (PDF, print, Word, slides): sharp, but within what a canvas can hold. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { PRINT_MAX_PIXELS, printScale } from '../src/lib/printScale';

describe('printScale', () => {
  it('gives a small diagram about 5000 px along its longer side', () => {
    assert.equal(printScale(800, 500) * 800, 5000);
    assert.equal(printScale(500, 1000) * 1000, 5000);
  });
  it('keeps the screen picture (2×) for a large diagram up to 6000 px', () => {
    assert.equal(printScale(3000, 1000), 2);
    assert.equal(printScale(2600, 2000), 2);
  });
  it('is as sharp as before for every page of normal size (f15: the user found fuzzy PDFs before)', () => {
    const before = (w: number, h: number) => {
      const long = Math.max(w, h, 1);
      return Math.max(0.5, Math.min(Math.max(2, Math.min(8, 5000 / long)), Math.min(14000 / long, Math.sqrt(100e6 / Math.max(1, w * h)))));
    };
    for (let w = 50; w <= 2500; w += 37) for (let h = 50; h <= 2500; h += 41) assert.equal(printScale(w, h), before(w, h), `${w}×${h}`);
  });
  it('caps the picture of a big page (f15: 12,180 px wide page pictures, 170 MB Word files)', () => {
    // The 2,080-device page of the report: 6090 × 1950 at 2× was 47 MP; now 1×.
    assert.equal(printScale(6090, 1950), 1);
    assert.equal(printScale(4000, 2000) * 4000, 6000);
    for (const [w, h] of [[4000, 2000], [6090, 1950], [9000, 3000], [5000, 5000], [3000, 3000]]) {
      const k = printScale(w, h);
      assert.ok(w * h * k * k <= PRINT_MAX_PIXELS + 1, `${w}×${h}: ${Math.round(w * h * k * k / 1e6)} MP`);
      assert.ok(Math.max(w, h) * k <= 6000 + 1e-6 || k <= 1, `${w}×${h} long side ${Math.max(w, h) * k}`);
    }
    // Never below the screen's 1× while the canvas can hold it.
    assert.equal(printScale(9000, 1500), 1);
  });
  it('is capped for tiny pictures', () => {
    assert.equal(printScale(100, 100), 8);
  });
  it('keeps a huge diagram within canvas limits', () => {
    const k = printScale(12000, 12000);
    assert.ok(12000 * k <= 14000 && 12000 * 12000 * k * k <= 100e6 + 1);
    assert.equal(k, 0.5);
  });
});
