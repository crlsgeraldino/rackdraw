/*
 * Keeping work safe (1.25 test round, f12): a deleted client forgets its file, so a client restored from a backup
 * never writes to that file; a damaged client in a backup is named, not skipped silently; a password-protected
 * backup brings back which clients were protected.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { getPref, setPref } from '@/lib/prefs';
import { restoreBackup, type BackupFile } from '@/lib/backup';
import type { Project } from '../src/lib/types';
import { useDiagram } from '@/store/useDiagramStore';

const S = () => useDiagram.getState();
const proj = (id: string, name: string) => ({ id, name, activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes: [], edges: [] }] }) as unknown as Project;
const check = { salt: 'c2FsdA==', iterations: 600000, hash: 'aGFzaA==' };

describe('file links and backups', () => {
  it('deleting a client forgets its file and password memory', () => {
    useDiagram.setState({ projects: { a: proj('a', 'A'), b: proj('b', 'B') }, currentId: 'a', past: [], future: [] });
    setPref('fileLinks', { a: { path: 'C:\\x\\A.rackdraw', name: 'A.rackdraw', sig: 's' } });
    setPref('protectedClients', { a: check });
    S().deleteProject('a');
    assert.equal(getPref('fileLinks').a, undefined);
    assert.equal(getPref('protectedClients').a, undefined);
  });

  it('restored clients are not linked; protection comes back; damaged clients are named', async () => {
    useDiagram.setState({ projects: { b: proj('b', 'B') }, currentId: 'b', past: [], future: [] });
    setPref('fileLinks', { a: { path: 'C:\\x\\A.rackdraw', name: 'A.rackdraw', sig: 's' } });
    setPref('protectedClients', {});
    const b = {
      format: 'rackdraw-backup', version: 1, createdAt: 0, customStencils: {}, templates: {},
      projects: { a: proj('a', 'A'), bad: { name: 'Broken client', pages: 'nope' } },
      protectedClients: { a: check },
    } as unknown as BackupFile;
    const r = await restoreBackup(b);
    assert.ok(S().projects.a, 'A is back with its id');
    assert.equal(getPref('fileLinks').a, undefined, 'not linked to the old file');
    assert.deepEqual(getPref('protectedClients').a, check, 'still protected');
    assert.deepEqual(r.skipped, ['Broken client']);
  });
});
