/** File → New: each template's picture comes from its own first page. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { templatePreview } from '../src/lib/templatePreview';
import { BUILT_IN_TEMPLATES } from '../src/lib/templates';
import { getStencil } from '../src/store/useDiagramStore';

describe('template previews', () => {
  it('every built-in template has a picture: equipment, and cables for network ones', () => {
    for (const t of BUILT_IN_TEMPLATES) {
      const pv = templatePreview(t.project, getStencil);
      assert.ok(pv.items.length > 2, t.name);
      const [, , w, h] = pv.viewBox;
      assert.ok(w > 0 && h > 0, `${t.name}: has a size`);
      if (t.id.startsWith('tpl-net') || t.id === 'tpl-office-rack') assert.ok(pv.items.some((i) => i.kind === 'line'), `${t.name}: cables`);
    }
  });
  it('the floor plan draws its walls; rack counts are reported', () => {
    const floor = templatePreview(BUILT_IN_TEMPLATES.find((t) => t.id === 'tpl-floor')!.project, getStencil);
    assert.equal(floor.items.filter((i) => i.kind === 'line' && i.color === '#374151').length, 4);
    const med = templatePreview(BUILT_IN_TEMPLATES.find((t) => t.id === 'tpl-net-medium')!.project, getStencil);
    assert.ok(med.racks > 1);
  });
  it('cables are drawn under the equipment, zones under everything', () => {
    const pv = templatePreview(BUILT_IN_TEMPLATES.find((t) => t.id === 'tpl-net-medium')!.project, getStencil);
    const kinds = pv.items.map((i) => (i.kind === 'line' ? 'cable' : i.dash ? 'zone' : 'box'));
    assert.ok(kinds.lastIndexOf('zone') < kinds.indexOf('cable'));
    assert.ok(kinds.lastIndexOf('cable') < kinds.indexOf('box'));
  });
  it('a rack-only drawing shows its rack; a blank one shows nothing', () => {
    const rack = templatePreview({ pages: [{ id: 'p', name: 'P', nodes: [], edges: [] }], racks: [{ id: 'r', name: 'R', units: 12, items: [{ id: 'i', u: 1, height: 2, label: 'UPS' }] }] } as never, getStencil);
    assert.equal(rack.items.length, 2);
    assert.equal(templatePreview({ pages: [{ id: 'p', name: 'P', nodes: [], edges: [] }] } as never, getStencil).items.length, 0);
  });
});
