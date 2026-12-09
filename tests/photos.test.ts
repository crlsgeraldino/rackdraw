/** Site photos on devices and racks: what a file may carry, and what the reports list. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { cleanPhotos, MAX_PHOTOS, photoSubjects } from '../src/lib/photos';
import { packRackdraw, unpackRackdraw } from '../src/lib/rackdrawFile';
import { sanitizeProject } from '../src/lib/sanitize';

// A photo-sized value (the file stores pictures above a minimum size under media/).
const PNG = `data:image/jpeg;base64,/9j/${'A'.repeat(8000)}`;
const project = () => ({
  name: 'P', createdAt: 1,
  pages: [{ id: 'pg', name: 'Network', nodes: [
    { id: 'sw', type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'switch-24', name: 'Core switch', photos: [{ id: 'a', src: PNG, caption: 'Label' }, { id: 'b', src: 'javascript:alert(1)' }] } },
    { id: 'pc', type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'pc', name: 'PC' } },
  ], edges: [] }],
  racks: [{ id: 'r', name: 'A', location: 'IDF', units: 42, items: [], photos: [{ src: PNG }, 'nope'] }],
});

describe('photos', () => {
  it('keeps only real pictures, with text captions, up to the limit', () => {
    assert.equal(cleanPhotos('x'), undefined);
    assert.equal(cleanPhotos([{ src: 'data:image/svg+xml;base64,PHN2Zz4=' }]), undefined, 'no SVG');
    const ok = cleanPhotos([{ id: 'a', src: PNG, caption: 5 }, { src: PNG, caption: 'Rack front', at: 9 }])!;
    assert.equal(ok.length, 2);
    assert.equal(ok[0].caption, undefined);
    assert.equal(ok[1].caption, 'Rack front');
    assert.ok(ok[1].id);
    assert.equal(cleanPhotos(Array.from({ length: MAX_PHOTOS + 5 }, () => ({ src: PNG })))!.length, MAX_PHOTOS);
  });
  it('a file opened is cleaned: bad photos dropped on devices and racks', () => {
    const { project: p } = sanitizeProject(project());
    const sw = p.pages[0].nodes.find((n) => n.id === 'sw')!;
    assert.deepEqual((sw.data.photos as { id: string }[]).map((x) => x.id), ['a']);
    assert.equal(p.racks![0].photos!.length, 1);
  });
  it('lists devices then racks with photos, for the reports', () => {
    const { project: p } = sanitizeProject(project());
    assert.deepEqual(photoSubjects(p).map((s) => [s.kind, s.title, s.photos.length]), [['device', 'Core switch', 1], ['rack', 'Rack A – IDF', 1]]);
  });
  it('a .rackdraw file stores each photo once, as a real file, and gives it back exactly', () => {
    const { project: p } = sanitizeProject(project());
    const bytes = packRackdraw(p, { name: 'P' });
    const { payload, manifest } = unpackRackdraw(bytes);
    assert.equal(manifest.media.length, 1, 'the same picture is stored once');
    const back = payload as typeof p;
    assert.equal((back.pages[0].nodes[0].data.photos as { src: string }[])[0].src, PNG);
    assert.equal(back.racks![0].photos![0].src, PNG);
  });
});
