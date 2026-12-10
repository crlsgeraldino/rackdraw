/*
 * Verification round (1.26.0): two items in the same rack units are flagged once both are current; IPv6 addresses
 * written oddly; a dual-stack device's IPv6 address is checked for duplicates.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { checkProject } from '@/lib/check';
import { ipv6Of } from '@/lib/ipam';
import type { AppNode, Project, Rack } from '@/lib/types';
import { getStencil } from '@/store/useDiagramStore';

const dev = (id: string, extra: Record<string, unknown> = {}): AppNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'switch-24', name: id, ...extra } }) as AppNode;
const item = (id: string, nodeId: string, u: number) => ({ id, kind: 'device', nodeId, u, height: 1, depth: 'full' }) as Rack['items'][number];
const proj = (nodes: AppNode[], items: Rack['items'] = []) => ({
  id: 'p1', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, layers: [],
  racks: [{ id: 'r1', name: 'Rack A', units: 42, items }],
  pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges: [] }],
}) as unknown as Project;
const rule = (p: Project, r: string) => checkProject(p, getStencil).filter((i) => i.rule === r);

describe('verification round fixes', () => {
  it('a planned device in a retired one\'s units is fine; once both are current they are flagged', () => {
    const items = [item('i1', 'old', 14), item('i2', 'new', 14)];
    assert.equal(rule(proj([dev('old', { status: 'retired' }), dev('new', { status: 'planned' })], items), 'Rack space').length, 0);
    const both = rule(proj([dev('old'), dev('new')], items), 'Rack space');
    assert.equal(both.length, 1);
    assert.match(both[0].message, /old and new take the same rack units \(U14\)/);
  });
  it('IPv6: an IPv4-mapped address is not a made-up IPv6 one, and ":::" is not an address', () => {
    assert.equal(ipv6Of('::ffff:10.0.0.1'), undefined);
    assert.equal(ipv6Of('2001:db8:::/64'), undefined);
    assert.equal(ipv6Of('2001:db8::5'), '2001:db8::5');
  });
  it('a dual-stack device\'s IPv6 address is checked for duplicates', () => {
    const dup = rule(proj([dev('a', { ip: '10.0.0.5, 2001:db8::5' }), dev('b', { ip: '2001:DB8:0::5' })]), 'Duplicate IP');
    assert.equal(dup.length, 2);
    // Same IPv4 and IPv6 on both: told once each (by the IPv4 check), not twice.
    assert.equal(rule(proj([dev('a', { ip: '10.0.0.5, 2001:db8::5' }), dev('b', { ip: '10.0.0.5, 2001:db8::5' })]), 'Duplicate IP').length, 2);
  });
});

describe('import: values Excel changed are not edits', () => {
  it('a serial shown as 1.23457E+15 and an asset tag that lost its zeros keep their values', async () => {
    const { excelMangled } = await import('@/lib/dataImport');
    assert.equal(excelMangled('1.23457E+15', '1234567890123456'), true);
    assert.equal(excelMangled('1,23457E+15', '1234567890123456'), true);
    assert.equal(excelMangled('123', '00123'), true);
    assert.equal(excelMangled('124', '00123'), false);
    assert.equal(excelMangled('9.9E+15', '1234567890123456'), false);
    assert.equal(excelMangled('ABC', '00123'), false);
  });
});

describe('Number Shapes: a prefix ending in a space', () => {
  it('stays one prefix on repeat runs, after or before the name', async () => {
    const { numberText } = await import('@/lib/numbering');
    const o = { prefix: 'AP ', start: 1, step: 1, digits: 2, place: 'after', renumber: true } as Parameters<typeof numberText>[2];
    const once = numberText('Lobby', 0, o);
    assert.equal(once, 'Lobby AP 01');
    assert.equal(numberText(once, 0, o), 'Lobby AP 01');
    const b = { ...o, place: 'before' } as typeof o;
    const first = numberText('Lobby', 0, b);
    assert.equal(first, 'AP 01 Lobby');
    assert.equal(numberText(first, 0, b), 'AP 01 Lobby');
  });
});

describe('site access codes given by what they do', () => {
  it('are removed with the codes after them; ordinary numbers stay', async () => {
    const { scrubSecrets } = await import('@/lib/redact');
    assert.equal(scrubSecrets('Disarm 1234 then 5678 at the panel'), 'Disarm (removed) at the panel');
    assert.equal(scrubSecrets('Lockbox combo 12-34-56'), 'Lockbox combo (removed)');
    assert.equal(scrubSecrets('Arm the system when leaving'), 'Arm the system when leaving');
    assert.equal(scrubSecrets('Rack arm 2 holds the cables'), 'Rack arm 2 holds the cables');
  });
});

describe('page names', () => {
  it('renaming a page to a name in use gives it a number', async () => {
    const { useDiagram } = await import('@/store/useDiagramStore');
    const p = {
      id: 'p1', name: 'T', activePageId: 'a', createdAt: 0, updatedAt: 0, layers: [],
      pages: [{ id: 'a', name: 'Network', kind: 'network', nodes: [], edges: [] }, { id: 'b', name: 'Floor', kind: 'floor', nodes: [], edges: [] }],
    } as unknown as Project;
    useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [] });
    useDiagram.getState().renamePage('b', 'network');
    assert.equal(useDiagram.getState().projects.p1.pages[1].name, 'network 2');
    useDiagram.getState().renamePage('b', 'Lobby');
    assert.equal(useDiagram.getState().projects.p1.pages[1].name, 'Lobby');
  });
});
