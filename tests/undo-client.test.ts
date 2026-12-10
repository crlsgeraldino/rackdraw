/*
 * Undo covers the whole client (the 1.25 test round found compliance, renewals, contacts, field definitions, the page
 * look, layers, page renames and moves, and rack sizes with no undo step, or undone by an unrelated Ctrl+Z).
 */
import { strict as assert } from 'node:assert';
import { after, beforeEach, describe, it } from 'node:test';
import type { AppNode, Project } from '../src/lib/types';
import { useDiagram } from '../src/store/useDiagramStore';

const S = () => useDiagram.getState();
const P = () => S().projects.p1;
const dev = (id: string): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'server', name: id } }) as AppNode;

/** Each test step runs as if the user paused in between (edits of the same kind within 1.5 s make one step). */
let clock = 1_000_000;
const realNow = Date.now;
function later() { clock += 5000; }

function load() {
  const p = {
    id: 'p1', name: 'Test', activePageId: 'a', createdAt: 0, updatedAt: 0, layers: [], theme: undefined,
    racks: [{ id: 'r1', name: 'Rack 1', units: 42, items: [] }],
    pages: [{ id: 'a', name: 'A', kind: 'network', nodes: [dev('x')], edges: [] }, { id: 'b', name: 'B', kind: 'network', nodes: [], edges: [] }],
  } as unknown as Project;
  useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [] });
}

describe('undo covers the whole client', () => {
  beforeEach(() => { Date.now = () => clock; later(); load(); });
  after(() => { Date.now = realNow; });

  it('compliance, renewals and contacts come back with one Ctrl+Z each', () => {
    S().updateProject({ compliance: { framework: 'pci', flows: [{ id: 'f', from: 'x', to: 'x' }] } as unknown as Project['compliance'] });
    later();
    S().updateProject({ renewals: [{ id: 'r', name: 'Domain', kind: 'domain' }] as unknown as Project['renewals'] });
    later();
    S().updateProject({ contacts: [] });
    S().undo();
    assert.equal(P().contacts, undefined);
    assert.equal(P().renewals?.length, 1);
    S().undo();
    assert.equal(P().renewals, undefined);
    assert.ok(P().compliance);
    S().undo();
    assert.equal(P().compliance, undefined);
    S().redo(); S().redo();
    assert.ok(P().compliance && P().renewals);
  });

  it('typing a contact name is one step, not one per letter', () => {
    for (const name of ['D', 'Da', 'Dan', 'Dana']) S().updateProject({ contact: name });
    assert.equal(S().past.length, 1);
    S().undo();
    assert.equal(P().contact, undefined);
  });

  it('a field definition rename can be undone', () => {
    S().setFieldDefs([{ id: 'f1', label: 'Owner' } as never]);
    later();
    S().setFieldDefs([{ id: 'f1', label: 'Asset owner' } as never], { from: 'Owner', to: 'Asset owner' });
    S().undo();
    assert.equal(P().fieldDefs?.[0].label, 'Owner');
  });

  it('page look (background, page colour, borders, font) comes back', () => {
    S().setDisplay({ pageColor: '#ffeeee', font: 'Georgia' });
    S().undo();
    assert.equal(P().display?.pageColor, undefined);
    assert.equal(P().display?.font, undefined);
  });

  it('switching the scenario being viewed is not undone by an unrelated Ctrl+Z', () => {
    S().snapshot();
    S().setDisplay({ scenario: 'proposed' });
    S().undo();
    assert.equal(P().display?.scenario, 'proposed');
  });

  it('layer changes are their own steps', () => {
    S().addLayer('Wi-Fi');
    later();
    const id = P().layers![0].id;
    S().updateLayer(id, { locked: true });
    later();
    S().deletePage('b');
    S().undo();
    assert.equal(P().pages.length, 2, 'the page comes back');
    assert.equal(P().layers?.length, 1, 'the layer stays');
    assert.equal(P().layers?.[0].locked, true, 'still locked');
    S().undo();
    assert.equal(P().layers?.[0].locked, undefined);
    S().undo();
    assert.equal(P().layers?.length, 0);
  });

  it('renaming a page, then Ctrl+Z, only undoes the rename', () => {
    S().addPage('Network 2', 'network');
    later();
    const id = P().activePageId;
    S().renamePage(id, 'C'); S().renamePage(id, 'Co'); S().renamePage(id, 'Core');
    S().undo();
    assert.equal(P().pages.find((p) => p.id === id)?.name, 'Network 2');
    assert.equal(P().pages.length, 3);
  });

  it('moving a page left is one step', () => {
    S().movePage('b', -1);
    S().undo();
    assert.deepEqual(P().pages.map((p) => p.id), ['a', 'b']);
  });

  it('resizing a rack is one step, and a caller that took its own snapshot gets just one', () => {
    S().updateRack('r1', { units: 24 });
    S().undo();
    assert.equal(P().racks?.[0].units, 42);
    later();
    S().snapshot();
    S().updateRack('r1', { name: 'MDF' });
    assert.equal(S().past.length, 1);
  });

  it('the title block can be undone', () => {
    S().updateTitleBlock({ show: true, revision: 'B' } as never);
    S().undo();
    assert.equal(P().titleBlock, undefined);
  });

  it('undo never touches the change log', () => {
    S().updateProject({ notes: 'x' });
    useDiagram.setState((st) => ({ projects: { ...st.projects, p1: { ...st.projects.p1, changeLog: [{ at: 1 } as never] } } }));
    S().undo();
    assert.equal(P().changeLog?.length, 1);
  });
});
