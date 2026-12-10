/** f15 (performance at scale): the file signature behind "unsaved changes" is cached but unchanged. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { contentSignature } from '../src/lib/fileSave';
import { projectFilePayload } from '../src/lib/export';
import { checksum } from '../src/lib/rackdrawFile';
import { BUILT_IN_TEMPLATES, projectFromTemplate } from '../src/lib/templates';
import type { Project } from '../src/lib/types';

const VOLATILE = new Set(['selected', 'dragging', 'resizing', 'measured', 'updatedAt']);
/** The signature as 1.25.0 worked it out: checksum of the whole file's JSON. */
const before = (p: Project) => checksum(JSON.stringify(projectFilePayload(p), (k, v) => (VOLATILE.has(k) ? undefined : v)));

test('the file signature is the same as before, also after edits of one page', () => {
  for (const t of BUILT_IN_TEMPLATES.slice(0, 6)) {
    const p = projectFromTemplate(t.project, t.name);
    assert.equal(contentSignature(p), before(p), t.name);
    assert.equal(contentSignature(p), before(p), `${t.name} (cached)`);
    const pg = p.pages[0];
    const n0 = pg.nodes[0];
    if (!n0) continue;
    // Typing in a device's Shape Data: one node of one page changes (new objects up to the client).
    const edited: Project = { ...p, pages: [{ ...pg, nodes: [{ ...n0, data: { ...n0.data, notes: 'typed' } } as typeof n0, ...pg.nodes.slice(1)] }, ...p.pages.slice(1)] };
    assert.equal(contentSignature(edited), before(edited));
    assert.notEqual(contentSignature(edited), contentSignature(p));
    // On-screen state only (selection, measuring): nothing to save.
    const selected: Project = { ...p, pages: [{ ...pg, nodes: pg.nodes.map((n) => ({ ...n, selected: true, measured: { width: 1, height: 2 } })) }, ...p.pages.slice(1)] };
    assert.equal(contentSignature(selected), contentSignature(p));
  }
});
