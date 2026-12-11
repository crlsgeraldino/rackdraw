/**
 * File → Contractor copy: a copy of the client to hand to a cabling contractor, a subcontractor or a prospect, with
 * what they shouldn't see taken out: addresses (IPs, MACs, subnets, also when typed into shapes and notes), serials
 * and asset tags, the client's people and how to get into the site, money (the quote, renewals, circuit costs and
 * accounts), notes, comments and links, photos. The drawing, racks, cables and labels stay. The copy is a client of
 * its own, so every export (PDF, Word, Visio, web page) made from it is clean.
 */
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
  { key: 'people', label: 'Contacts and site access', sub: 'Who to call, door and alarm details, the client contact, and names, email addresses and phone numbers typed anywhere. The street address stays (the contractor needs it)' },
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
// Also right after a label's colon ("IP:2001:db8::5").
const IPV6 = /(?<![\w])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4})(?:\/\d{1,3})?(?![\w:])/gi;
/** An IPv6 address ending in an IPv4 one ("::ffff:10.0.0.1"), once the IPv4 part is gone. */
const IPV6_MIXED = /(?<![\w])(?:[0-9a-f]{0,4}:){2,7}x\.x\.x\.x/gi;
const MAC = /(?:[0-9a-f]{2}[:-]){7}[0-9a-f]{2}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|(?<![0-9a-f:])[0-9a-f]{4}[.:-][0-9a-f]{4}[.:-][0-9a-f]{4}(?![0-9a-f:])|(?<![0-9a-f])[0-9a-f]{6}-[0-9a-f]{6}(?![0-9a-f])|(?<![\w])(?:[0-9a-f]{2} ){5}[0-9a-f]{2}(?!\w)|(?<![\w])(?=[0-9a-f]*\d)[0-9a-f]{12}(?!\w)/gi;
/** Words before a dotted number that make it a version, not an address ("IOS 15.2.7.3", "firmware v6.5.54.1",
 *  "v6.5.54.1"). Whole words only: "FW 192.168.1.1" and "POS 10.0.30.5" are addresses. */
const VERSION_BEFORE = /(?:(?<![\w-])(?:version|ver\.?|ios(?:-xe|-xr)?|nx-?os|fortios|junos|pan-?os|aos(?:-cx|-s)?|firmware|build|release|software|rev\.?)\s*[:=]?\s*v?|(?<![\w-])v)$/i;
/** Addresses typed into free text become "x.x.x.x" / "x::x" / "xx:xx:xx:xx:xx:xx". */
export const scrubAddresses = (s: string) => s
  .replace(MAC, 'xx:xx:xx:xx:xx:xx')
  .replace(IPV4, (m, at: number, all: string) => (!m.includes('/') && VERSION_BEFORE.test(all.slice(Math.max(0, at - 18), at)) ? m : m.includes('/') ? 'x.x.x.x/' + m.split('/')[1] : 'x.x.x.x'))
  .replace(IPV6_MIXED, 'x::x')
  .replace(IPV6, (m) => (/[0-9a-f]/i.test(m) && m.length > 2 ? 'x::x' : m));

const EMAIL = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// Phone numbers: with a country code ("+1 (555) 010-0142", "+44 20 7946 0958", "+49 30 12345678"), an area code in
// brackets ("(555) 010-0142"), or ten digits or more ("555.010.0142", "07700 900123", "2125550100"). Never across a
// line; not dates ("2024-01-05"), port numbers or short codes.
const PHONE = /(?<![\w.+-])(?:\+\d{1,3}[ .-]?(?:\(?\d{1,4}\)?[ .-]?){1,4}\d{2,4}|\(\d{2,5}\)[ .-]?\d{3,4}[ .-]?\d{3,4}|\d{3}[ .-]\d{3}[ .-]\d{4}|0\d{3,4}[ .-]\d{5,7}|\d{10,11})(?![\w-])/g;
/** People's email addresses and phone numbers typed into free text. */
export const scrubPeople = (s: string) => s.replace(EMAIL, '(email)').replace(PHONE, '(phone)');

/** A password, PIN, key or door / alarm code typed after its label: never in a copy that leaves the MSP. */
const SECRET_LABEL = String.raw`(?:(?:alarm|door|gate|lock|safe|key ?box|garage|keypad|lockbox)(?:\s*code)?|passwords?|passwd|pwd|pw|pass(?:phrase|code)?|pin(?:\s*code)?|wi-?fi(?:\s*(?:key|password|pass(?:phrase)?|psk))?|wpa[23]?(?:-?psk)?(?:\s*key)?|psk|pre-?shared\s*key|(?:snmp\s*)?community(?:\s*string)?|enable\s*(?:secret|password)|secret|radius\s*(?:secret|key)|api\s*key|access\s*token|token)`;
// The label, then ":" / "=" / "is" (or Cisco's type digit: "secret 5 $1$..."), then the value: quoted, or the words of
// the clause that look like one.
const SECRET = new RegExp(String.raw`\b(${SECRET_LABEL})\b(\s*[:=#]\s*|\s+-\s+|\s+(?:is\s+)?(?:[0-9]\s+(?=\S))?)("[^"\n]*"|'[^'\n]*'|[^\s,;]+(?:[ \t]+[^\s,;]+)*)`, 'gi');
/** Looks like a secret, not a word: a digit or a symbol, or a capital inside it ("SunnyDay"). "password policy
 *  enforced", "PSK rotated quarterly", "door code with the manager" stay. */
const secretish = (t: string) => /[\d!@#$%^&*?+=~<>|\\]/.test(t) || /^.+[A-Z]/.test(t);
// "login admin / P@ss", "creds admin:pw": after one of these, the second half is the password, whatever it looks like.
const CRED = /\b(login|logon|creds?|credentials|user(?:name)?)(\s*[:=]?\s*)([\w.@\\-]+)(\s*[/:]\s*)([^\s,;]+)/gi;
const ADMIN_PW = /\b(admin|root|administrator)(\s*[/:]\s*)(?!\(removed\))([^\s,;/]+)/gi;
// Bounded, and never starting inside a word: a long run of "a.a.a." can't make it slow.
const URL_USERINFO = /(?<![\w+.-])([a-z][\w+.-]{0,30}:\/\/)([^\s:/@]{1,200}):([^\s@/]{1,200})@/gi;
const IS_LABEL = new RegExp(String.raw`^${SECRET_LABEL}$`, 'i');
const STARTS_LABEL = new RegExp(String.raw`^${SECRET_LABEL}\b`, 'i');
// After "password:" the value is the secret, whatever it looks like ("Password: correct horse battery"), up to a word
// that starts the rest of the sentence ("code: 4471 at the back door") or a " / " between clauses.
const GOES_ON = /^(?:at|in|on|with|for|from|by|behind|under|near|inside|outside|to|and|or|but|then|if|when|via|see|ask|call|until|after|before|\/|\||-|–|·|•)$/i;
// A label that names a place, not a code ("Alarm: Panel by the back door", "Gate: north side"): only what looks like
// a code goes.
const PLACE_LABEL = /^(?:alarm|door|gate|lock|safe|key ?box|garage|keypad|lockbox)$/i;
// Not a secret but a word about it ("Password: required", "password is set", "PIN: none").
const NOT_SECRET = /^(?:required|set|changed|unknown|blank|empty|none|n\/a|na|tbd|expired|rotated|managed|stored|saved|kept|reset|default|policy|same|enabled|disabled|on|off|see|ask|in|per)\b/i;
const CODE_VERB = /\b(disarm|arm|combo|combination|unlock)\b([ \t]*[:=#]?[ \t]*)(?:\d[\d-]{2,}\d|\d{4,})(?:[ \t]*(?:then|and|or|,|\/)[ \t]*(?:\d[\d-]{2,}\d|\d{4,}))*\b/gi;
export const scrubSecrets = (s: string): string => s
  .replace(URL_USERINFO, '$1$2:(removed)@')
  // "user admin / pass Hunter2": the second half is a label of its own (handled below), not the password.
  .replace(CRED, (m, label: string, sep: string, user: string, sep2: string, pw: string, at: number, all: string) =>
    (IS_LABEL.test(pw.replace(/[:=]+$/, '')) && /^[ \t]*[:=]?[ \t]*[^\s,;]/.test(all.slice(at + m.length)) ? m : `${label}${sep}${user}${sep2}(removed)`))
  .replace(ADMIN_PW, (m, label: string, sep: string, pw: string) => (secretish(pw) || (sep.includes('/') && !IS_LABEL.test(pw.replace(/[:=]+$/, ''))) ? `${label}${sep}(removed)` : m))
  .replace(SECRET, (m, label: string, sep: string, value: string) => {
    if (/^["']/.test(value)) return `${label}${sep || ': '}(removed)`;
    // "Alarm: alarm code 4471", "Garage door code: 1234", "wifi pw Summer2024": the value starts with a label of its own.
    if (STARTS_LABEL.test(value)) return `${label}${sep}${scrubSecrets(value)}`;
    // "Alarm: code 4471": the place, then its code.
    if (PLACE_LABEL.test(label) && /^code\b/i.test(value)) return `${label}${sep}${scrubSecrets(`${label} ${value}`).slice(label.length + 1)}`;
    const words = value.split(/([ \t]+)/);
    const strong = /[:=]|\bis\b/i.test(sep) && !PLACE_LABEL.test(label);
    let n = 0;
    if (strong && !NOT_SECRET.test(words[0])) {
      // "password: …" / "the password is …": every word up to where the sentence goes on (or ends: "hunter. Call Bob").
      while (n < words.length && !GOES_ON.test(words[n])) { n += 2; if (/[.!?]$/.test(words[n - 2]) && !secretish(words[n - 2].slice(0, -1))) break; }
    } else {
      // "alarm 4512", "PSK rotated quarterly": only the words that look like a secret.
      while (n < words.length && secretish(words[n]) && !GOES_ON.test(words[n])) n += 2;
      // A bare number this short is a number, not a code ("Pin 12 rack", "Lock 12", "Safe 3").
      if (n && /^\d{1,3}$/.test(words[0])) n = 0;
    }
    if (!n) return `${label}${sep}${scrubSecrets(value)}`;
    // The rest of the clause may hold more ("Alarm: 4512 / gate #9911 / wifi pass: Summer2024").
    return `${label}${sep || ': '}(removed)${scrubSecrets(words.slice(n - 1).join(''))}`;
  })
  // A code given by what it does ("Disarm 1234 then 5678", "combo 12-34-56"), with the codes that follow it.
  .replace(CODE_VERB, (m, verb: string, sep: string) => `${verb}${sep}(removed)`);
/** Circuit ids, account and customer numbers, serials, service tags, licence keys and asset tags typed after their
 *  label ("Circuit ID: CKT-998877"). Not an interface ("Serial0/0/0") or a breaker ("circuit 20A"). */
const LABELLED_ID = /\b(circuit(?:\s*id)?|ckt(?:\s*id)?|cid|account(?:\s*(?:no\.?|number|#))?|acct(?:\s*#)?|customer\s*(?:#|no\.?|number|id)|serial(?:\s*(?:no\.?|number|#))?|s\/?n|service\s*tag|asset(?:\s*tag)?|licen[cs]e(?:\s*key)?)(?![a-z])(\s*(?:[:#=-]\s*)?)((?=[\w./-]*\d)[A-Z0-9][\w./-]{2,})/gi;
export const scrubIds = (s: string) => s
  .replace(LABELLED_ID, (m, label: string, sep: string, value: string) => {
    const bare = !/[:#=-]/.test(sep);
    // "account 2026 growth", "Asset 300 desks", "circuit 120V": a short plain number or a voltage, not an id.
    if (bare && (/^\d{1,4}$/.test(value) || /^\d{2,3}v$/i.test(value))) return m;
    if (bare && /^serial/i.test(label) && /^\d+(?:\/\d+)+(?:[.:]\d+)?$/.test(value)) return m;
    if (bare && /^circuit/i.test(label) && /^\d{1,3}a(?:mps?)?$/i.test(value)) return m;
    return `${label}${sep || ': '}(removed)`;
  })
  .replace(/\bCKT[-\s]?\d[\w-]*/gi, '(removed)');
/** Exact values the client's record holds (a serial, a contact's name) wherever they were typed too. */
function scrubKnown(values: string[]): (s: string) => string {
  const list = [...new Set(values.map((v) => v.trim()).filter((v) => v.length >= 4))].sort((a, b) => b.length - a.length);
  if (!list.length) return (s) => s;
  // Whole words only: the contact "Dana Smith" doesn't blank "Dana Smithers".
  const re = new RegExp(`(?<![\\w])(?:${list.map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w])`, 'gi');
  return (s) => s.replace(re, '(removed)');
}
/** A serial, asset tag or account worth looking for elsewhere: long enough, with a digit ("1", "A1" would blank half
 *  the drawing). */
const idLike = (v: string | undefined) => { const t = (v ?? '').trim(); return /\d/.test(t) && (t.length >= 6 || (t.length >= 5 && /[a-z]/i.test(t))) ? t : ''; };
/** A person's name worth looking for elsewhere: a full name ("Dana Smith"), not a first name that is also a word. */
const fullName = (v: string | undefined) => { const t = (v ?? '').trim(); return /\S\s+\S/.test(t) ? t : ''; };

/** Keys that hold ids, references and pictures, never something a person typed. */
const STRUCTURAL = new Set(['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'stencilId', 'type', 'pageId', 'nodeId', 'parentId', 'itemId', 'rackId', 'kind', 'src', 'image', 'logo', 'dataUrl', 'color', 'fill', 'stroke', 'pair', 'backgroundId', 'activePageId', 'layer', 'layerId']);
/** Keys that are references only inside one kind of object (a power cord's ends; elsewhere "to" may be typed). */
const STRUCTURAL_IN: Record<string, Set<string>> = { power: new Set(['from', 'to', 'inlet']) };
/** And free text despite the name: a circuit's kind ("Fiber 1G from Lumen") is typed. */
const TYPED_IN: Record<string, Set<string>> = { circuit: new Set(['kind']) };
const DATA_URL = /^data:[\w.+-]+\/[\w.+-]+[;,]/;
/** Every string a person could have typed, anywhere in the copy: names, notes, labels, page and layer names, flows… */
function scrubDeep(v: unknown, f: (s: string) => string, key = '', within = ''): unknown {
  if (typeof v === 'string') {
    // Own keys only: a key named "toString" or "constructor" must not find Object's own.
    const typed = Object.hasOwn(TYPED_IN, within) && TYPED_IN[within].has(key);
    if (!typed && (STRUCTURAL.has(key) || (Object.hasOwn(STRUCTURAL_IN, within) && STRUCTURAL_IN[within].has(key)))) return v;
    // A picture, an off-page link, or a plain number (a VLAN, an outlet): nothing typed to scrub.
    if (DATA_URL.test(v) || v.startsWith('page:') || /^\d{1,5}$/.test(v)) return v;
    return f(v);
  }
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, f, key, key));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const name = key === 'lvLayout' ? f(k) : k;
      const val = scrubDeep(x, f, k, key);
      // "__proto__" as a typed key (a custom field) stays a key, not the object's prototype.
      if (name === '__proto__') Object.defineProperty(out, name, { value: val, enumerable: true, writable: true, configurable: true });
      else out[name] = val;
    }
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
  if (o.money) x = drop(x, ['price']);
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
    // Who and how to get in: full names, emails and phones; the keys and the alarm (not the opening hours or parking).
    ...(o.people ? [fullName(p.contact), ...(p.contacts ?? []).flatMap((c) => [fullName(c.name), c.email ?? '', c.phone ?? '']), p.access?.keys ?? '', p.access?.alarm ?? ''] : []),
    ...(o.identifiers ? allDeviceData(p).flatMap((d) => [idLike(d.serial), idLike(d.assetTag), idLike(d.circuit?.circuitId), idLike(d.circuit?.accountNumber), d.circuit?.supportPhone ?? '']) : []),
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
