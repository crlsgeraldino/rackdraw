/**
 * File → Contractor copy: a copy of the client to hand to a cabling contractor, a subcontractor or a prospect, with
 * what they shouldn't see taken out: addresses (IPs, MACs, subnets, also when typed into shapes and notes), serials
 * and asset tags, the client's people and how to get into the site, money (the quote, renewals, circuit costs and
 * accounts), notes, comments and links, photos. The drawing, racks, cables and labels stay. The copy is a client of
 * its own, so every export (PDF, Word, Visio, web page) made from it is clean.
 */
import { accessLines } from './clientInfo';
import type { AppNode, CableEdge, DeviceData, PortData, Project } from './types';

const allDeviceData = (p: Project) => p.pages.flatMap((pg) => pg.nodes).filter((n) => n.type === 'device').map((n) => n.data as DeviceData);

const isPicture = (n: AppNode) => n.type === 'shape' && (n.data as { kind?: string }).kind === 'image';

export interface RedactOptions {
  addresses: boolean;
  identifiers: boolean;
  people: boolean;
  money: boolean;
  notes: boolean;
  photos: boolean;
  /** Floor plan background pictures and your logo (off by default: a cabler needs the floor plan). */
  backgrounds?: boolean;
  /** Your own fields on devices (WAN IP, admin URL, firmware…). */
  myFields: boolean;
}

export const REDACT_OPTIONS: { key: keyof RedactOptions; label: string; sub: string }[] = [
  { key: 'addresses', label: 'IP and MAC addresses', sub: 'Devices, ports, the IP plan\'s subnets and gateways, static IP blocks, and any address typed into shapes, notes and tables' },
  { key: 'identifiers', label: 'Serials and asset tags', sub: 'Also purchase and warranty dates, circuit IDs and account numbers' },
  { key: 'people', label: 'Contacts and site access', sub: 'Who to call, door and alarm details, the client contact, and email addresses and phone numbers typed anywhere' },
  { key: 'money', label: 'Costs', sub: 'The quote and price settings, renewals (licences, domains, certificates), circuit monthly costs' },
  { key: 'notes', label: 'Notes, comments and links', sub: 'Device, port and client notes, review comments, hyperlinks, the change log' },
  { key: 'myFields', label: 'My fields', sub: 'Your own fields on devices (WAN IP, admin URL, firmware…) and the fields defined for the client' },
  { key: 'backgrounds', label: 'Floor plan backgrounds and your logo', sub: 'The pictures under floor plan pages, and the logo on the cover (a contractor running cables usually needs the floor plan)' },
  { key: 'photos', label: 'Photos and pasted pictures', sub: 'Site photos on devices and racks, and pictures pasted onto pages (screenshots can show passwords and serials). Floor plan backgrounds stay.' },
];

export const ALL_REDACT: RedactOptions = { addresses: true, identifiers: true, people: true, money: true, notes: true, photos: true, myFields: true, backgrounds: true };
/** What the dialog starts with: everything but the floor plan backgrounds. */
export const DEFAULT_REDACT: RedactOptions = { ...ALL_REDACT, backgrounds: false };

// Matched also when glued to letters ("ip10.0.0.1", "10.0.0.1_mgmt"). A dotted number right after a version word
// ("IOS 15.2.7.3") is kept; any other is scrubbed: better a lost version than a leaked address.
const IPV4 = /(?<![\d.])(?:0{0,2}(?:25[0-5]|2[0-4]\d|1?\d?\d))(?:\.0{0,2}(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?:\/\d{1,2})?(?![\d]|\.\d)/g;
const IPV6 = /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4})(?:\/\d{1,3})?(?![\w:])/gi;
const MAC = /(?:[0-9a-f]{2}[:-]){7}[0-9a-f]{2}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|(?<![0-9a-f])[0-9a-f]{4}[.-][0-9a-f]{4}[.-][0-9a-f]{4}(?![0-9a-f])|(?<![0-9a-f])[0-9a-f]{6}-[0-9a-f]{6}(?![0-9a-f])|(?<![\w])(?:[0-9a-f]{2} ){5}[0-9a-f]{2}(?!\w)|(?<![\w])(?=[0-9a-f]*\d)[0-9a-f]{12}(?!\w)/gi;
/** Words before a dotted number that make it a version, not an address ("IOS 15.2.7.3", "firmware v6.5.54.1"). */
const VERSION_BEFORE = /(?:version|ver\.?|v|ios(?:-xe)?|nx-?os|fortios|junos|pan-?os|aos(?:-cx)?|firmware|fw|build|release|software|os|rev\.?)\s*[:=]?\s*$/i;
/** Addresses typed into free text become "x.x.x.x" / "x::x" / "xx:xx:xx:xx:xx:xx". */
export const scrubAddresses = (s: string) => s
  .replace(MAC, 'xx:xx:xx:xx:xx:xx')
  .replace(IPV4, (m, at: number, all: string) => (!m.includes('/') && VERSION_BEFORE.test(all.slice(Math.max(0, at - 16), at)) ? m : m.includes('/') ? 'x.x.x.x/' + m.split('/')[1] : 'x.x.x.x'))
  .replace(IPV6, (m) => (/[0-9a-f]/i.test(m) && m.length > 2 ? 'x::x' : m));

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// Phone numbers: "+1 (555) 010-0142", "555.010.0142", "555-0142"; not dates ("2024-01-05") or IPs (already gone).
const PHONE = /(?<![\w.-])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])?\d{3}[\s.-]\d{4}(?![\w-])/g;
/** People's email addresses and phone numbers typed into free text. */
export const scrubPeople = (s: string) => s.replace(EMAIL, '(email)').replace(PHONE, '(phone)');

/** A password, PIN or door / alarm code typed after its label: never in a copy that leaves the MSP. */
// The value must look like one (a digit or a symbol in it, or 6+ characters): "door code with the manager" stays.
const SECRET = /\b((?:alarm|door|gate|lock|safe|key ?box|garage)\s*code|passwords?|passwd|pwd|passcode|pin|wi-?fi\s*(?:key|password)|psk|pre-?shared\s*key)\b(\s*[:=#-]\s*|\s+(?:is\s+)?)((?=[^\s,;]*[\d!@#$%^&*])[^\s,;]+|[^\s,;]{6,})/gi;
export const scrubSecrets = (s: string) => s.replace(SECRET, (_m, label: string, sep: string) => `${label}${sep || ': '}(removed)`);
/** Circuit ids, account numbers, serials and asset tags typed after their label ("Circuit ID: CKT-998877"). */
const LABELLED_ID = /\b(circuit(?:\s*id)?|ckt(?:\s*id)?|cid|account(?:\s*(?:no\.?|number|#))?|acct(?:\s*#)?|serial(?:\s*(?:no\.?|number|#))?|s\/n|asset(?:\s*tag)?)(\s*[:#=-]?\s*)((?=[\w./-]*\d)[A-Z0-9][\w./-]{2,})/gi;
export const scrubIds = (s: string) => s.replace(LABELLED_ID, (_m, label: string, sep: string) => `${label}${sep || ': '}(removed)`).replace(/\bCKT[-\s]?\d[\w-]*/gi, '(removed)');
/** Exact values the client's record holds (a serial, a contact's name) wherever they were typed too. */
function scrubKnown(values: string[]): (s: string) => string {
  const list = [...new Set(values.map((v) => v.trim()).filter((v) => v.length >= 4))].sort((a, b) => b.length - a.length);
  if (!list.length) return (s) => s;
  // Whole words only: the contact "Dana" doesn't blank "Danaher".
  const re = new RegExp(`(?<![\\w])(?:${list.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w])`, 'gi');
  return (s) => s.replace(re, '(removed)');
}

/** Keys that hold ids, references and pictures, never something a person typed. */
const STRUCTURAL = new Set(['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'stencilId', 'type', 'pageId', 'nodeId', 'parentId', 'itemId', 'rackId', 'kind', 'src', 'image', 'logo', 'dataUrl', 'color', 'fill', 'stroke']);
/** Every string a person could have typed, anywhere in the copy: names, notes, labels, page and layer names, flows… */
function scrubDeep(v: unknown, f: (s: string) => string, key = ''): unknown {
  if (typeof v === 'string') return STRUCTURAL.has(key) || v.startsWith('data:') ? v : f(v);
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, f, key));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[key === 'lvLayout' ? f(k) : k] = scrubDeep(x, f, k);
    return out;
  }
  return v;
}

function drop<T extends object>(o: T, keys: (keyof T)[]): T {
  const out = { ...o };
  for (const k of keys) delete out[k];
  return out;
}

function port(pd: PortData, o: RedactOptions): PortData {
  let x = pd;
  if (o.addresses) x = drop(x, ['ip']);
  if (o.notes) x = drop(x, ['notes']);
  return x;
}

/** Notes, comments, tips, alt text and links: an off-page reference keeps its link to the page (it's how it works). */
function notesOff<T extends Record<string, unknown>>(d: T): T {
  const keepLink = typeof d.link === 'string' && d.link.startsWith('page:');
  const out = drop(d, ['notes', 'comments', 'link', 'moreLinks', 'tip', 'alt'] as (keyof T)[]);
  return keepLink ? { ...out, link: d.link } : out;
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
  if (o.notes) x = notesOff(x);
  if (o.myFields) x = drop(x, ['extraFields']);
  if (o.photos) x = drop(x, ['photos']);
  if (x.ports) x.ports = Object.fromEntries(Object.entries(x.ports).map(([k, v]) => [k, port(v, o)]));
  return x;
}

function node(n: AppNode, o: RedactOptions): AppNode {
  if (n.type === 'device') return { ...n, data: device(n.data, o) };
  if (n.type === 'backdrop') return n;
  let data = { ...n.data } as Record<string, unknown>;
  if (o.notes) data = notesOff(data);
  return { ...n, data } as AppNode;
}

function edge(e: CableEdge, o: RedactOptions): CableEdge {
  if (!e.data || !o.notes) return e;
  return { ...e, data: notesOff(e.data as Record<string, unknown>) as CableEdge['data'] };
}

/** The contractor copy: the client with the chosen details taken out. Its name says it is a copy. */
export function redactProject(p: Project, o: RedactOptions, copyName?: string): Project {
  const copy: Project = JSON.parse(JSON.stringify(p));
  copy.name = copyName ?? `${p.name} (contractor copy)`;
  delete copy.dataLink;
  // Drawings from before pages: nothing reads them once a client has pages.
  delete copy.nodes;
  delete copy.edges;
  copy.pages = copy.pages.map((pg) => ({ ...pg, nodes: pg.nodes.filter((n) => !(o.photos && isPicture(n))).map((n) => node(n, o)), edges: pg.edges.map((e) => edge(e, o)) }));
  if (o.addresses && copy.vlans) copy.vlans = copy.vlans.map((v) => drop(v, ['subnet', 'gateway', 'dhcpStart', 'dhcpEnd']));
  if (o.people) {
    delete copy.contacts; delete copy.access; delete copy.contact;
    // Who wrote what: comment authors, the document's author and who made each revision.
    for (const pg of copy.pages) for (const n of pg.nodes) {
      const d = n.data as { comments?: { author?: string; replies?: { author?: string }[] }[] };
      for (const c of d.comments ?? []) { delete c.author; for (const rp of c.replies ?? []) delete rp.author; }
    }
    if (copy.titleBlock) {
      delete copy.titleBlock.author;
      if (copy.titleBlock.revisions) copy.titleBlock.revisions = copy.titleBlock.revisions.map((rv) => drop(rv, ['by']));
    }
  }
  if (o.backgrounds) {
    copy.pages = copy.pages.map((pg) => ({ ...pg, nodes: pg.nodes.filter((n) => n.type !== 'backdrop') }));
    if (copy.titleBlock) delete copy.titleBlock.logo;
  }
  if (o.money) { delete copy.quote; delete copy.renewals; }
  // The change log quotes old and new values (IPs, serials, costs): it goes with any of those.
  if (o.notes || o.addresses || o.identifiers || o.money || o.people) delete copy.changeLog;
  if (o.notes) {
    delete copy.notes;
    if (copy.compliance?.flows) copy.compliance.flows = copy.compliance.flows.map((f) => drop(f, ['notes']));
    if (copy.titleBlock?.revisions) copy.titleBlock.revisions = copy.titleBlock.revisions.map((rv) => ({ ...rv, note: '' }));
    for (const r of copy.racks ?? []) delete r.notes;
    if (copy.vlans) copy.vlans = copy.vlans.map((v) => drop(v, ['notes']));
  }
  if (o.myFields) delete copy.fieldDefs;
  if (o.photos) for (const r of copy.racks ?? []) delete r.photos;
  // Reports and data graphics that would show a removed field just come out empty; nothing else to do.
  // Last: any address typed anywhere else (device and page names, rack labels, port labels, flows, header text…).
  // Every typed text, everywhere in the copy: values the record holds in removed fields, labelled ids, passwords and
  // codes (always), then addresses, emails and phone numbers.
  const known = scrubKnown([
    ...(o.people ? [p.contact ?? '', ...(p.contacts ?? []).flatMap((c) => [c.name, c.email ?? '', c.phone ?? '']), ...accessLines(p.access).map(([, v]) => v)] : []),
    ...(o.identifiers ? allDeviceData(p).flatMap((d) => [d.serial ?? '', d.assetTag ?? '', d.circuit?.circuitId ?? '', d.circuit?.accountNumber ?? '', d.circuit?.supportPhone ?? '']) : []),
  ]);
  const f = (x: string) => {
    let t = scrubSecrets(known(x));
    if (o.identifiers) t = scrubIds(t);
    if (o.addresses) t = scrubAddresses(t);
    if (o.people) t = scrubPeople(t);
    return t;
  };
  return scrubDeep(copy, f) as Project;
}
