/** The document set: drawing numbers, revisions, and outlines only round pairs that sit together. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { currentRevision, newRevision, nextRevision, pageSheetNumber } from '../src/lib/docSet';
import { groupOutline } from '../src/lib/redundancy';
import type { Page } from '../src/lib/types';

test('revisions go A → B → … → Z → AA, numbers count up, and the last one is current', () => {
  assert.equal(nextRevision(''), 'A');
  assert.equal(nextRevision('A'), 'B');
  assert.equal(nextRevision('Z'), 'AA');
  assert.equal(nextRevision('AZ'), 'BA');
  assert.equal(nextRevision('b'), 'c');
  assert.equal(nextRevision('0'), '1');
  assert.equal(nextRevision('1.2'), '1.3');
  assert.equal(nextRevision('Rev 9'), 'Rev 10');
  assert.equal(currentRevision({ show: true, revision: 'C' }), 'C');
  const tb = { show: true, author: 'CT', revisions: [{ rev: 'A', date: 'd', note: 'Issued' }] };
  assert.equal(currentRevision(tb), 'A');
  const r = newRevision(tb, 'Added Floor 2', new Date(2026, 10, 29));
  assert.deepEqual([r.rev, r.by, r.note], ['B', 'CT', 'Added Floor 2']);
});

test('pages are numbered by kind, background pages left out', () => {
  const pg = (id: string, kind: Page['kind'], background = false): Page => ({ id, name: id, kind, nodes: [{ id: `n${id}`, type: 'note', position: { x: 0, y: 0 }, data: { text: '' } } as unknown as Page['nodes'][number]], edges: [], background });
  const p = { pages: [pg('a', 'network'), pg('bg', 'network', true), pg('b', 'floorplan'), pg('c', 'network'), pg('d', 'logical')] };
  assert.deepEqual(['a', 'c', 'b', 'd'].map((id) => pageSheetNumber(p, p.pages.find((x) => x.id === id)!)), ['NW-01', 'NW-02', 'FP-01', 'LG-01']);
});

test('an outline is drawn only round members that sit together', () => {
  const boxes = new Map([['a', { x: 0, y: 0, w: 100, h: 40 }], ['b', { x: 150, y: 0, w: 100, h: 40 }], ['c', { x: 60, y: 300, w: 100, h: 40 }]]);
  assert.ok(groupOutline(['a', 'b'], boxes));
  assert.equal(groupOutline(['a', 'c'], new Map([...boxes, ['x', { x: 60, y: 150, w: 40, h: 40 }]])), null); // x sits between them
  assert.equal(groupOutline(['a', 'zz'], boxes), null); // only one drawn
});
