/*
 * Drawing basics and pages (1.25 test round, f01 / f02): Format Painter copies the look only, Cut leaves locked
 * items out, the same copy pasted again steps on, Delete with nothing to delete makes no undo step, Replace skips
 * locked items and can match whole words, zones don't carry or select what the user can't reach, names never repeat.
 */
import { strict as assert } from 'node:assert';
import { beforeEach, describe, it } from 'node:test';
import { findInProject } from '@/lib/find';
import { activePage, uniqueName } from '@/lib/project';
import type { AppNode, CableEdge, Project } from '@/lib/types';
import { useDiagram } from '@/store/useDiagramStore';

const S = () => useDiagram.getState();
const page = () => activePage(S().projects[S().currentId]);
const dev = (id: string, extra: Record<string, unknown> = {}, x = 0, y = 0): AppNode =>
  ({ id, type: 'device', position: { x, y }, data: { stencilId: 'server', name: id, ...extra } }) as AppNode;
const zone = (id: string): AppNode => ({ id, type: 'zone', position: { x: -50, y: -50 }, width: 600, height: 400, data: { title: 'Room', color: '#888' } }) as unknown as AppNode;

function load(nodes: AppNode[], edges: CableEdge[] = [], layers: Project['layers'] = []) {
  const p = { id: 'p1', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, layers, racks: [], pages: [{ id: 'pg', name: 'Network 1', kind: 'network', nodes, edges }] } as unknown as Project;
  useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [] });
}
const select = (...ids: string[]) => S().selectIds(ids);

describe('drawing basics', () => {
  beforeEach(() => load([dev('a', { status: 'retired' }), dev('b', { status: 'planned' }, 200), dev('c', { locked: true }, 400)],
    [{ id: 'e1', source: 'a', target: 'b', data: { cable: 'Fiber SM' } } as CableEdge]));

  it('Format Painter does not copy a status or a cable type', () => {
    select('a'); S().copyFormat();
    select('b'); S().pasteFormat();
    assert.equal((page().nodes.find((n) => n.id === 'b')!.data as { status?: string }).status, 'planned');
  });

  it('Cut leaves locked items out of the clipboard', () => {
    select('b', 'c');
    const clip = S().cutSelected();
    assert.deepEqual(clip?.nodes.map((n) => n.id), ['b']);
    assert.ok(page().nodes.some((n) => n.id === 'c'));
  });

  it('the same copy pasted again (a new object each time) steps on', () => {
    select('a');
    const clip = S().copySelected()!;
    S().paste(structuredClone(clip));
    S().paste(structuredClone(clip));
    const xs = page().nodes.filter((n) => !['a', 'b', 'c'].includes(n.id)).map((n) => n.position.x);
    assert.equal(new Set(xs).size, 2);
  });

  it('Delete with nothing deletable makes no undo step', () => {
    select('c');
    S().deleteSelected();
    assert.equal(S().past.length, 0);
  });

  it('Replace all skips locked items and whole word keeps 10.0.0.15', () => {
    load([dev('x', { ip: '10.0.0.1' }), dev('y', { ip: '10.0.0.15' }), dev('z', { ip: '10.0.0.1', locked: true })]);
    const p = S().projects.p1;
    const hits = findInProject(p, '10.0.0.1', false, true);
    assert.equal(hits.length, 2);
    const r = S().replaceInHits(hits, '10.0.0.1', '10.0.0.254', false, true);
    assert.deepEqual(r, { replaced: 1, skipped: 1 });
    const ips = page().nodes.map((n) => (n.data as { ip?: string }).ip);
    assert.deepEqual(ips, ['10.0.0.254', '10.0.0.15', '10.0.0.1']);
  });

  it('Select Contents of a zone skips hidden layers', () => {
    load([zone('z'), dev('m'), dev('h', { layer: 'hid' }, 100)], [], [{ id: 'hid', name: 'Cameras', visible: false }]);
    S().selectZoneContents('z');
    assert.deepEqual(page().nodes.filter((n) => n.selected).map((n) => n.id), ['m']);
  });

  it('new names never repeat', () => {
    assert.equal(uniqueName('Server', ['Server 2']), 'Server');
    assert.equal(uniqueName('Server', ['Server', 'Server 2']), 'Server 3');
  });

  it('the last page that prints cannot be deleted', () => {
    const p = S().projects.p1;
    useDiagram.setState({ projects: { p1: { ...p, pages: [...p.pages, { id: 'bg', name: 'Background-1', kind: 'network', nodes: [], edges: [], background: true } as never] } } });
    S().deletePage('pg');
    assert.equal(S().projects.p1.pages.length, 2);
  });
});
