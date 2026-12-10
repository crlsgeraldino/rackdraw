/**
 * File → Contractor copy: a copy of the client to hand to a cabling contractor, a subcontractor or a prospect, with
 * what they shouldn't see taken out: addresses (IPs, MACs, subnets, also when typed into shapes and notes), serials
 * and asset tags, the client's people and how to get into the site, money (the quote, renewals, circuit costs and
 * accounts), notes, comments and links, photos. The drawing, racks, cables and labels stay. The copy is a client of
 * its own, so every export (PDF, Word, Visio, web page) made from it is clean.
 */
import type { AppNode, CableEdge, DeviceData, PortData, Project } from './types';

export interface RedactOptions {
  addresses: boolean;
  identifiers: boolean;
  people: boolean;
  money: boolean;
  notes: boolean;
  photos: boolean;
  /** Your own fields on devices (WAN IP, admin URL, firmware…). */
  myFields: boolean;
}

export const REDACT_OPTIONS: { key: keyof RedactOptions; label: string; sub: string }[] = [
  { key: 'addresses', label: 'IP and MAC addresses', sub: 'Devices, ports, the IP plan\'s subnets and gateways, static IP blocks, and any address typed into shapes, notes and tables' },
  { key: 'identifiers', label: 'Serials and asset tags', sub: 'Also purchase and warranty dates, circuit IDs and account numbers' },
  { key: 'people', label: 'Contacts and site access', sub: 'Who to call, door and alarm details, the client contact' },
  { key: 'money', label: 'Costs', sub: 'The quote and price settings, renewals (licences, domains, certificates), circuit monthly costs' },
  { key: 'notes', label: 'Notes, comments and links', sub: 'Device, port and client notes, review comments, hyperlinks, the change log' },
  { key: 'myFields', label: 'My fields', sub: 'Your own fields on devices (WAN IP, admin URL, firmware…) and the fields defined for the client' },
  { key: 'photos', label: 'Photos', sub: 'Site photos on devices and racks (screens and labels can show passwords and serials)' },
];

export const ALL_REDACT: RedactOptions = { addresses: true, identifiers: true, people: true, money: true, notes: true, photos: true, myFields: true };

const IPV4 = /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?:\/\d{1,2})?\b/g;
const MAC = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b|\b[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}\b/gi;
/** Addresses typed into free text become "x.x.x.x" / "xx:xx:xx:xx:xx:xx". */
export const scrubAddresses = (s: string) => s.replace(IPV4, (m) => (m.includes('/') ? 'x.x.x.x/' + m.split('/')[1] : 'x.x.x.x')).replace(MAC, 'xx:xx:xx:xx:xx:xx');

function drop<T extends object>(o: T, keys: (keyof T)[]): T {
  const out = { ...o };
  for (const k of keys) delete out[k];
  return out;
}

function port(pd: PortData, o: RedactOptions): PortData {
  let x = pd;
  if (o.addresses) { x = drop(x, ['ip']); if (x.description) x = { ...x, description: scrubAddresses(x.description) }; }
  if (o.notes) x = drop(x, ['notes']);
  return x;
}

function device(d: DeviceData, o: RedactOptions): DeviceData {
  let x: DeviceData = { ...d };
  if (o.addresses) {
    x = drop(x, ['ip', 'mac']);
    // The label shows the IP by default: with no IP left, show the name only.
    x.labelFields = (x.labelFields ?? ['name', 'ip']).filter((f) => f !== 'ip');
  }
  if (o.identifiers) {
    x = drop(x, ['serial', 'assetTag', 'purchaseDate', 'warrantyEnd']);
    x.labelFields = (x.labelFields ?? ['name', 'ip']).filter((f) => f !== 'serial');
  }
  if (x.circuit) {
    let c = { ...x.circuit };
    if (o.addresses) c = drop(c, ['staticIps']);
    if (o.identifiers) c = drop(c, ['circuitId', 'accountNumber', 'supportPhone']);
    if (o.money) c = drop(c, ['monthlyCost', 'contractEnd']);
    if (o.notes) c = drop(c, ['notes']);
    x.circuit = c;
  }
  if (o.notes) {
    x = drop(x, ['notes', 'comments', 'link', 'moreLinks', 'tip']);
  } else if (o.addresses && x.notes) x.notes = scrubAddresses(x.notes);
  if (o.myFields) x = drop(x, ['extraFields']);
  else if (o.addresses && x.extraFields) x.extraFields = x.extraFields.map((f) => ({ ...f, value: scrubAddresses(f.value) }));
  if (o.photos) x = drop(x, ['photos']);
  if (x.ports) x.ports = Object.fromEntries(Object.entries(x.ports).map(([k, v]) => [k, port(v, o)]));
  return x;
}

function node(n: AppNode, o: RedactOptions): AppNode {
  if (n.type === 'device') return { ...n, data: device(n.data, o) };
  if (n.type === 'backdrop') return n;
  let data = { ...n.data } as Record<string, unknown>;
  if (o.notes) data = drop(data, ['comments', 'link', 'moreLinks', 'tip']);
  if (o.addresses) {
    for (const k of ['text', 'title', 'label']) if (typeof data[k] === 'string') data[k] = scrubAddresses(data[k] as string);
    if (Array.isArray(data.cells)) data.cells = (data.cells as string[][]).map((r) => r.map(scrubAddresses));
  }
  return { ...n, data } as AppNode;
}

function edge(e: CableEdge, o: RedactOptions): CableEdge {
  if (!e.data || !o.addresses || !e.data.label) return e;
  return { ...e, data: { ...e.data, label: scrubAddresses(e.data.label) } };
}

/** The contractor copy: the client with the chosen details taken out. Its name says it is a copy. */
export function redactProject(p: Project, o: RedactOptions): Project {
  const copy: Project = JSON.parse(JSON.stringify(p));
  copy.name = `${p.name} (contractor copy)`;
  delete copy.dataLink;
  copy.pages = copy.pages.map((pg) => ({ ...pg, nodes: pg.nodes.map((n) => node(n, o)), edges: pg.edges.map((e) => edge(e, o)) }));
  if (o.addresses && copy.vlans) copy.vlans = copy.vlans.map((v) => drop(v, ['subnet', 'gateway', 'dhcpStart', 'dhcpEnd']));
  if (o.people) { delete copy.contacts; delete copy.access; delete copy.contact; }
  if (o.money) { delete copy.quote; delete copy.renewals; }
  if (o.notes) {
    delete copy.notes;
    delete copy.changeLog;
    for (const r of copy.racks ?? []) delete r.notes;
    if (copy.vlans) copy.vlans = copy.vlans.map((v) => drop(v, ['notes']));
  }
  if (o.myFields) delete copy.fieldDefs;
  if (o.photos) for (const r of copy.racks ?? []) delete r.photos;
  // Reports and data graphics that would show a removed field just come out empty; nothing else to do.
  return copy;
}
