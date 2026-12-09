/** Resolution of the pictures put on paper (PDF, print, Word, slides): sharp, but within what a canvas can hold. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { printScale } from '../src/lib/printScale';

describe('printScale', () => {
  it('gives a small diagram about 5000 px along its longer side', () => {
    assert.equal(printScale(800, 500) * 800, 5000);
    assert.equal(printScale(500, 1000) * 1000, 5000);
  });
  it('never goes below the screen picture (2×) for a large diagram', () => {
    assert.equal(printScale(4000, 2000), 2);
  });
  it('is capped for tiny pictures', () => {
    assert.equal(printScale(100, 100), 8);
  });
  it('keeps a huge diagram within canvas limits', () => {
    const k = printScale(12000, 12000);
    assert.ok(12000 * k <= 14000 && 12000 * 12000 * k * k <= 100e6 + 1);
    assert.ok(k > 0.8 && k < 1);
  });
});
