/**
 * Workspace saving (lib/persistence.ts) on big clients (f15): a write waits for typing to pause (with a maximum wait),
 * unchanged clients aren't turned into JSON again, and the safety guarantees stay: nothing is lost, the final save
 * writes at once, a failed write is kept for the retry.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

// A tiny in-memory IndexedDB: just what idb-keyval uses.
const data = new Map<string, unknown>();
const writes: string[] = [];
let failWrites = false;
const later = (f: () => void) => setTimeout(f, 1);
const db = {
  transaction() {
    const tx: Record<string, unknown> & { oncomplete?: () => void; onerror?: () => void } = {};
    const request = (f: () => unknown) => {
      const r: { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
      later(() => { r.result = f(); r.onsuccess?.(); });
      return r;
    };
    const store = {
      transaction: tx,
      put(v: string, k: string) {
        later(() => {
          if (failWrites) { tx.error = Object.assign(new Error('full'), { name: 'QuotaExceededError' }); tx.onerror?.(); return; }
          data.set(k, v); writes.push(v); tx.oncomplete?.();
        });
      },
      get: (k: string) => request(() => data.get(k)),
      delete: (k: string) => { data.delete(k); return request(() => undefined); },
    };
    return { objectStore: () => store };
  },
};
(globalThis as unknown as { indexedDB: unknown }).indexedDB = {
  open() {
    const r: { result?: unknown; onsuccess?: () => void } = {};
    later(() => { r.result = db; r.onsuccess?.(); });
    return r;
  },
};

const { rackdrawStorage, flushSave, finalSave, serializeWorkspace, useSaveStatus } = await import('../src/lib/persistence');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const workspace = (projects: Record<string, unknown>) => ({ state: { projects, currentId: 'a', view: 'diagram' }, version: 3 });

test('the saved text is exactly JSON.stringify of the workspace, also after edits', () => {
  const page = (id: string, extra = {}) => ({ id, nodes: [{ id: `${id}-n`, data: { name: 'x "quoted"  ', n: 1 }, skip: undefined }], edges: [], ...extra });
  const a = { id: 'a', name: 'A', pages: [page('p1'), page('p2')], racks: [{ id: 'r', name: 'Rack' }] };
  const b = { id: 'b', name: 'B', pages: [page('q1')], photo: 'data:image/png;base64,AAAA' };
  const v1 = workspace({ a, b });
  assert.equal(serializeWorkspace(v1), JSON.stringify(v1));
  // Edit one page of client a: new objects up to the root, the rest shared.
  const a2 = { ...a, pages: [{ ...a.pages[0], name: 'renamed' }, a.pages[1]] };
  const v2 = workspace({ a: a2, b });
  assert.equal(serializeWorkspace(v2), JSON.stringify(v2));
  assert.equal(serializeWorkspace({ state: { projects: {} } }), JSON.stringify({ state: { projects: {} } }));
  assert.equal(serializeWorkspace(null), 'null');
});

test('unchanged clients and pages are not turned into JSON again', () => {
  let calls = 0;
  const counted = () => ({ toJSON() { calls++; return 'big'; } });
  const a = { id: 'a', pages: [{ id: 'p1', photo: counted() }, { id: 'p2', photo: counted() }] };
  const b = { id: 'b', pages: [{ id: 'q1', photo: counted() }] };
  serializeWorkspace(workspace({ a, b }));
  assert.equal(calls, 3);
  // Client a's first page changes: only that page is serialised again.
  const a2 = { ...a, pages: [{ ...a.pages[0], name: 'x' }, a.pages[1]] };
  calls = 0;
  const text = serializeWorkspace(workspace({ a: a2, b }));
  assert.equal(calls, 1);
  assert.equal(text, JSON.stringify(workspace({ a: a2, b })));
});

test('typing: one write after the pause, not one every 400 ms', async () => {
  writes.length = 0;
  for (let i = 0; i < 20; i++) {
    rackdrawStorage.setItem('ws', workspace({ a: { id: 'a', name: `typed ${i}` } }) as never);
    await sleep(30);
  }
  assert.equal(writes.length, 0, 'nothing written while typing goes on');
  assert.equal(useSaveStatus.getState().state, 'pending');
  await sleep(600);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /typed 19/);
  assert.equal(useSaveStatus.getState().state, 'saved');
});

test('edits that never pause are still written at least every two seconds', async () => {
  writes.length = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 2700) {
    rackdrawStorage.setItem('ws', workspace({ a: { id: 'a', name: `t ${Date.now()}` } }) as never);
    await sleep(100);
  }
  assert.ok(writes.length >= 1, `written ${writes.length} times`);
  await flushSave();
});

test('the final save (window hidden or closing) writes at once', async () => {
  writes.length = 0;
  rackdrawStorage.setItem('ws', workspace({ a: { id: 'a', name: 'last words' } }) as never);
  assert.equal(await finalSave(), true);
  assert.equal(writes.length, 1);
  assert.match(String(data.get('ws')), /last words/);
});

test('a failed write is reported and kept for the retry', async () => {
  writes.length = 0;
  failWrites = true;
  rackdrawStorage.setItem('ws', workspace({ a: { id: 'a', name: 'precious' } }) as never);
  assert.equal(await flushSave(), false);
  assert.equal(useSaveStatus.getState().state, 'error');
  failWrites = false;
  assert.equal(await flushSave(), true);
  assert.match(String(data.get('ws')), /precious/);
  assert.equal(useSaveStatus.getState().state, 'saved');
});
