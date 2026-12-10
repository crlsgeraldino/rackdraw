import type { AppNode, CableEdge, Page, Project } from './types';

/** One text field that matched a search. */
export interface FindHit {
  pageId: string;
  pageName: string;
  kind: 'node' | 'edge';
  id: string;
  /** What the item is called, for the results list. */
  item: string;
  /** Path of the field inside the item's data, e.g. ['ip'] or ['ports', 'P1', 'description']. */
  path: string[];
  label: string;
  value: string;
}

const DEVICE_FIELDS: [string, string][] = [
  ['name', 'Name'], ['model', 'Model'], ['ip', 'IP'], ['mac', 'MAC'], ['serial', 'Serial'],
  ['assetTag', 'Asset tag'], ['location', 'Location'], ['notes', 'Notes'], ['link', 'Link'],
];

/** Every searchable text field of a node, with its path in `data` and a label. */
function nodeFields(n: AppNode): { item: string; fields: { path: string[]; label: string; value: string }[] } {
  const base = ownFields(n);
  const comments = n.type === 'backdrop' ? [] : (n.data.comments ?? []).flatMap((c, i) => [
    { path: ['comments', String(i), 'text'], label: 'Comment', value: c.text },
    ...(c.replies ?? []).map((r, j) => ({ path: ['comments', String(i), 'replies', String(j), 'text'], label: 'Reply', value: r.text })),
  ]);
  const more = n.type === 'backdrop' ? [] : (n.data.moreLinks ?? []).flatMap((l, i) => [
    ...(l.label ? [{ path: ['moreLinks', String(i), 'label'], label: 'Link name', value: l.label }] : []),
    { path: ['moreLinks', String(i), 'address'], label: 'Link', value: l.address },
  ]).filter((f) => f.value);
  return { item: base.item, fields: [...base.fields, ...comments, ...more] };
}

function ownFields(n: AppNode): { item: string; fields: { path: string[]; label: string; value: string }[] } {
  const f = (path: string[], label: string, value: unknown) => (typeof value === 'string' && value ? [{ path, label, value }] : []);
  switch (n.type) {
    case 'device': {
      const d = n.data;
      const ports = Object.entries(d.ports ?? {}).flatMap(([pid, pd]) => [
        ...f(['ports', pid, 'description'], `Port ${pd.label || pid} description`, pd.description),
        ...f(['ports', pid, 'vlan'], `Port ${pd.label || pid} VLAN`, pd.vlan),
        ...f(['ports', pid, 'ip'], `Port ${pd.label || pid} IP`, pd.ip),
        ...f(['ports', pid, 'notes'], `Port ${pd.label || pid} notes`, pd.notes),
      ]);
      const extra = (d.extraFields ?? []).flatMap((x, i) => f(['extraFields', String(i), 'value'], x.label || 'Field', x.value));
      const c = d.circuit;
      const circuit = c ? [
        ...f(['circuit', 'carrier'], 'Carrier', c.carrier), ...f(['circuit', 'circuitId'], 'Circuit ID', c.circuitId),
        ...f(['circuit', 'accountNumber'], 'Account number', c.accountNumber), ...f(['circuit', 'supportPhone'], 'Support phone', c.supportPhone),
        ...f(['circuit', 'staticIps'], 'Static IPs', c.staticIps), ...f(['circuit', 'notes'], 'Circuit notes', c.notes),
      ] : [];
      return { item: d.name || 'Device', fields: [...DEVICE_FIELDS.flatMap(([k, l]) => f([k], l, d[k])), ...ports, ...extra, ...circuit] };
    }
    case 'zone':
      return { item: n.data.title || 'Zone', fields: [...f(['title'], 'Zone title', n.data.title), ...f(['link'], 'Link', n.data.link)] };
    case 'note':
      return { item: 'Note', fields: f(['text'], 'Note', n.data.text) };
    case 'shape':
      if (n.data.kind === 'table') {
        const cells = (n.data.cells ?? []).flatMap((row, r) => row.flatMap((v, c) => f(['cells', String(r), String(c)], `Table row ${r + 1}, column ${c + 1}`, v)));
        return { item: n.data.cells?.[0]?.filter(Boolean).join(' · ') || 'Table', fields: [...cells, ...f(['link'], 'Link', n.data.link)] };
      }
      return { item: n.data.text?.split('\n')[0] || `Shape (${n.data.kind})`, fields: [...f(['text'], 'Text', n.data.text), ...f(['link'], 'Link', n.data.link)] };
    default:
      return { item: '', fields: [] };
  }
}

function edgeFields(e: CableEdge, byId: Map<string, AppNode>) {
  const name = (id: string) => {
    const n = byId.get(id);
    return n?.type === 'device' ? n.data.name : n?.type === 'shape' ? n.data.text || 'shape' : '?';
  };
  const d = e.data;
  const fields = [
    ...(d?.label ? [{ path: ['label'], label: 'Cable label', value: d.label }] : []),
    ...(d?.vlan ? [{ path: ['vlan'], label: 'Cable VLAN', value: d.vlan }] : []),
  ];
  return { item: `${name(e.source)} → ${name(e.target)}`, fields };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * The search as a pattern. Whole word: the term is not part of a longer word, number or address ("10.0.0.1" does not
 * match inside "10.0.0.15" or "110.0.0.1"), so renumbering can't corrupt other values.
 */
export const matcher = (term: string, matchCase: boolean, wholeWord = false) =>
  new RegExp(wholeWord ? `(?<![\\w.:-])${escape(term)}(?![\\w:-]|\\.\\w)` : escape(term), matchCase ? 'g' : 'gi');

/** Finds `term` in every text field of every page (devices, ports, zones, notes, shapes, cables). */
export function findInProject(p: Project, term: string, matchCase: boolean, wholeWord = false): FindHit[] {
  if (!term) return [];
  const re = matcher(term, matchCase, wholeWord);
  const hits: FindHit[] = [];
  const test = (v: string) => {
    re.lastIndex = 0;
    return re.test(v);
  };
  for (const pg of p.pages) {
    const byId = new Map(pg.nodes.map((n) => [n.id, n]));
    for (const n of pg.nodes) {
      const { item, fields } = nodeFields(n);
      for (const fl of fields) if (test(fl.value)) hits.push({ pageId: pg.id, pageName: pg.name, kind: 'node', id: n.id, item, ...fl });
    }
    for (const e of pg.edges) {
      const { item, fields } = edgeFields(e, byId);
      for (const fl of fields) if (test(fl.value)) hits.push({ pageId: pg.id, pageName: pg.name, kind: 'edge', id: e.id, item, ...fl });
    }
  }
  return hits;
}

/** Sets a value at `path` inside a data object, copying each level. */
function setPath(data: Record<string, unknown>, path: string[], value: string): Record<string, unknown> {
  const [k, ...rest] = path;
  const copy = (Array.isArray(data) ? [...data] : { ...data }) as Record<string, unknown>;
  if (!rest.length) copy[k] = value;
  else copy[k] = setPath((data[k] as Record<string, unknown> | undefined) ?? {}, rest, value);
  return copy;
}

/** Applies replacements to the given hits (all hits from `findInProject`, or just one). Returns new pages. */
export function replaceHits(pages: Page[], hits: FindHit[], term: string, replacement: string, matchCase: boolean, wholeWord = false): Page[] {
  const re = matcher(term, matchCase, wholeWord);
  const byItem = new Map<string, FindHit[]>();
  for (const h of hits) byItem.set(`${h.pageId}|${h.kind}|${h.id}`, [...(byItem.get(`${h.pageId}|${h.kind}|${h.id}`) ?? []), h]);
  const apply = (pageId: string, kind: 'node' | 'edge', id: string, data: Record<string, unknown>) => {
    for (const h of byItem.get(`${pageId}|${kind}|${id}`) ?? []) {
      let cur: unknown = data;
      for (const k of h.path) cur = (cur as Record<string, unknown> | undefined)?.[k];
      if (typeof cur === 'string') data = setPath(data, h.path, cur.replace(re, () => replacement));
    }
    return data;
  };
  return pages.map((pg) => {
    if (!hits.some((h) => h.pageId === pg.id)) return pg;
    return {
      ...pg,
      nodes: pg.nodes.map((n) => (byItem.has(`${pg.id}|node|${n.id}`) ? ({ ...n, data: apply(pg.id, 'node', n.id, n.data) } as AppNode) : n)),
      edges: pg.edges.map((e) => (byItem.has(`${pg.id}|edge|${e.id}`) ? ({ ...e, data: apply(pg.id, 'edge', e.id, (e.data ?? {}) as Record<string, unknown>) } as CableEdge) : e)),
    };
  });
}
