import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BACKGROUND_DESIGNS, backgroundAccent, backgroundLayout, mix, pageBackground, projectBackground } from '../src/lib/backgrounds';
import type { PageBackground } from '../src/lib/types';

describe('Backgrounds', () => {
  it('every design draws on the page, in tints of its colour', () => {
    const W = 1056, H = 816;
    for (const { id } of BACKGROUND_DESIGNS) {
      const parts = backgroundLayout(id, W, H, '#1e3a8a', '#ffffff');
      if (id === 'none') { assert.equal(parts.length, 0); continue; }
      assert.ok(parts.length > 0, id);
      assert.ok(parts.length < 6000, `${id}: ${parts.length} parts is too many to draw`);
      for (const p of parts) {
        const xs = p.t === 'rect' ? [p.x, p.x + p.w] : p.t === 'line' ? [p.x1, p.x2] : p.t === 'poly' ? p.pts.map((q) => q[0]) : [p.x];
        for (const v of xs) assert.ok(Number.isFinite(v), id);
        const col = p.t === 'line' ? p.stroke : p.t === 'text' ? p.color : p.fill;
        assert.match(col ?? '', /^#[0-9a-f]{6}$/, id);
        assert.notEqual(col, '#1e3a8a', `${id} is faint: never the full colour`);
      }
    }
  });
  it('mixes towards the page colour, not white', () => {
    assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
    assert.equal(mix('#ff0000', '#0000ff', 1), '#0000ff');
  });
  it('follows the theme unless a colour is picked, and ignores unknown designs', () => {
    assert.equal(backgroundAccent({ theme: 'forest', display: undefined }), '#059669');
    assert.equal(backgroundAccent({ theme: 'forest', display: { backgroundColor: '#dc2626' } as never }), '#dc2626');
    assert.equal(backgroundAccent({ display: { backgroundColor: 'red;}<x' } as never }), '#3b82f6');
    assert.equal(pageBackground({ display: { background: 'nope' as PageBackground } as never }), 'none');
    assert.deepEqual(projectBackground({ display: undefined }, 100, 100), []);
  });
});
