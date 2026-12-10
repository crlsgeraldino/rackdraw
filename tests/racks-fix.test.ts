/*
 * Racks (1.25 test round, f03): Change Shape updates the rack, a device added in the rack view has no made-up
 * location, a planned device can take a retired device's units, rack names never repeat.
 */
import { strict as assert } from 'node:assert';
import { beforeEach, describe, it } from 'node:test';
import { nextRackName, equipmentUnits } from '@/lib/rack';
import type { AppNode, Project, Rack } from '@/lib/types';
import { useDiagram } from '@/store/useDiagramStore';

const S = () => useDiagram.getState();
const P = () => S().projects.p1;
const dev = (id: string, stencilId: string, status?: string): AppNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...(status ? { status } : {}) } }) as AppNode;

function load(nodes: AppNode[], rack: Partial<Rack>) {
  const p = {
    id: 'p1', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, layers: [],
    racks: [{ id: 'r1', name: 'Rack A', units: 42, items: [], ...rack }],
    pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges: [] }],
  } as unknown as Project;
  useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [], activeRackId: 'r1' });
}
const item = (id: string, nodeId: string, u: number, height = 1) => ({ id, kind: 'device', nodeId, u, height, depth: 'full' }) as Rack['items'][number];

describe('racks', () => {
  beforeEach(() => load([{ ...dev('sw', 'switch-24'), selected: true } as AppNode, dev('x', 'switch-24')], { items: [item('i1', 'sw', 10), item('i2', 'x', 11)] }));

  it('Change Shape to a 2U server moves it where 2U fit', () => {
    S().changeShape('server');
    const it = P().racks![0].items.find((x) => x.nodeId === 'sw')!;
    assert.equal(it.height, 2);
    assert.ok(it.u + 1 < 10 || it.u > 11, 'does not overlap the switch at U11');
  });

  it('Change Shape to a laptop takes it out of the rack', () => {
    S().changeShape('laptop');
    assert.equal(P().racks![0].items.some((x) => x.nodeId === 'sw'), false);
  });

  it('a device added in the rack view gets no Location of its own', () => {
    S().updateRack('r1', { location: 'Server closet' });
    S().addDeviceToRack('r1', 'switch-24', 30);
    const added = P().pages[0].nodes.find((n) => n.id !== 'sw' && n.id !== 'x')!;
    assert.equal((added.data as { location?: string }).location, undefined);
  });

  it('a planned device can take the units of a retired one, not of one that stays', () => {
    load([dev('old', 'switch-24', 'retired'), dev('new', 'switch-24', 'planned'), dev('keep', 'switch-24'), dev('n2', 'switch-24', 'planned')],
      { items: [item('i1', 'old', 14), item('i3', 'keep', 20)] });
    assert.equal(S().placeRackItem('r1', { kind: 'device', nodeId: 'new', u: 14, height: 1, depth: 'full' }), true);
    assert.equal(S().placeRackItem('r1', { kind: 'device', nodeId: 'n2', u: 20, height: 1, depth: 'full' }), false);
  });

  it('rack names never repeat', () => {
    assert.equal(nextRackName([{ name: 'Rack B' }]), 'Rack A');
    assert.equal(nextRackName([{ name: 'Rack A' }, { name: 'Rack B' }]), 'Rack C');
    assert.equal(nextRackName(Array.from({ length: 26 }, (_, i) => ({ name: `Rack ${String.fromCharCode(65 + i)}` }))), 'Rack 27');
    assert.equal(nextRackName([{ name: 'MDF rack' }], 'MDF rack'), 'MDF rack 2');
  });

  it('blanking panels count as free space everywhere', () => {
    const r = { id: 'r', name: 'R', units: 6, items: [{ id: 'b', kind: 'blank', u: 1, height: 2, depth: 'front' }] } as unknown as Rack;
    assert.equal(equipmentUnits(r), 0);
  });
});
