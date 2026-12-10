/**
 * File → Export for IT Glue: the client's equipment, contacts and site as IT Glue's CSV import files (Account →
 * Import), so the documentation platform the MSP already uses gets RackDraw's data without retyping it.
 *
 * Headers are IT Glue's field names from its File Import and Matching Guide. Rows are matched to an organisation by
 * its exact name (a different spelling makes a new one), configurations by organisation + type + name (then serial
 * and MAC), contacts by organisation + first + last name; types, statuses, manufacturers and models that IT Glue
 * doesn't have yet are created. Dates are yyyy-mm-dd. A manufacturer is given only with a model (IT Glue drops one
 * without the other). Passwords are never exported: RackDraw never stores them.
 */
import { strToU8, zipSync } from 'fflate';
import { kindOf } from './cableRole';
import { accessLines } from './clientInfo';
import { vlanOfIp } from './ipam';
import { rackLabel } from './rack';
import { scrubSecrets } from './redact';
import { isPassThrough } from './trace';
import type { DeviceNode, Project, StencilDef } from './types';

type Stencils = (id: string) => StencilDef | undefined;

export const CONFIG_HEADER = ['organization', 'name', 'configuration_type', 'configuration_status', 'hostname', 'primary_ip', 'default_gateway', 'mac_address', 'serial_number', 'asset_tag', 'manufacturer', 'model', 'operating_system_notes', 'position', 'notes', 'purchased_at', 'warranty_expires_at', 'location'];
export const CONTACT_HEADER = ['organization', 'first_name', 'last_name', 'title', 'location', 'primary_email', 'primary_phone', 'notes'];
export const LOCATION_HEADER = ['organization', 'name', 'primary', 'address_1', 'address_2', 'city', 'region', 'postal_code', 'country', 'phone', 'notes'];

export interface ITGlueOptions {
  /** The organisation's name exactly as in IT Glue. */
  organization: string;
  /** PCs, phones, printers, cameras… (not only the network and servers). */
  endpoints: boolean;
  /** Retired equipment (as status Retired). */
  retired: boolean;
}

/** Built-in shapes that aren't equipment the client owns: clouds, the Internet, remote users. */
const NOT_GEAR = new Set(['internet', 'carrier-cloud', 'mpls-cloud', 'cloud-service', 'remote-user', 'building']);
/** Accessories that aren't configurations of their own (a module, a headset, a hub on a desk, a fibre splitter). */
const ACCESSORY = new Set(['sfp-module', 'headset', 'keyboard-mouse', 'bt-adapter', 'usb-hub', 'optical-splitter']);

const TYPE_BY_ID: [RegExp, string][] = [
  [/pbx/, 'Phone System'], [/^nvr|^dvr/, 'Video Recorder'], [/^wan-optimizer/, 'WAN Optimizer'], [/^antenna/, 'Antenna'],
  [/^tablet|^smartphone|^smartwatch|^hotspot/, 'Mobile Device'], [/^load-balancer/, 'Load Balancer'], [/^wlc/, 'Wireless Controller'],
  [/^firewall|^sdwan|^vpn/, 'Firewall'], [/router/, 'Router'], [/^switch/, 'Switch'], [/^access-point|^wap|mesh|^wireless-bridge|^range-extender/, 'Wireless Access Point'],
  [/^server|^hypervisor/, 'Server'], [/^nas|^san|tape/, 'Storage'], [/^ups/, 'UPS'], [/^pdu/, 'PDU'], [/^printer|mfp|copier/, 'Printer'],
  [/phone|pbx/, 'Phone'], [/camera|^nvr|^dvr/, 'Camera'], [/access-control|alarm|badge/, 'Security Device'], [/^laptop/, 'Laptop'],
  [/^workstation|^desktop|^pc/, 'Workstation'], [/^display|^conference/, 'AV Equipment'], [/^iot/, 'IoT Device'], [/^pos-/, 'POS Terminal'],
  [/^modem|^ont|^metro|^csu/, 'Modem'], [/^kvm|console-server/, 'KVM'],
];
/** For shapes the user made or imported: the type from the shape's or the device's name. */
const TYPE_BY_NAME: [RegExp, string][] = [
  [/\b(firewall|fortigate|sonicwall|firebox|palo alto)\b/, 'Firewall'], [/\brouter\b/, 'Router'], [/\b(access point|wap|ap)\b/, 'Wireless Access Point'],
  [/\bswitch\b/, 'Switch'], [/\b(server|poweredge|proliant|hypervisor|esxi)\b/, 'Server'], [/\b(nas|san|synology|qnap)\b/, 'Storage'],
  [/\b(ups|smart-ups)\b/, 'UPS'], [/\bpdu\b/, 'PDU'], [/\b(printer|laserjet|mfp|copier|plotter)\b/, 'Printer'],
  [/\b(smartphone|iphone|tablet|ipad)\b/, 'Mobile Device'], [/\b(phone|handset|voip)\b/, 'Phone'], [/\b(camera|nvr|dvr)\b/, 'Camera'],
  [/\b(laptop|notebook|thinkpad)\b/, 'Laptop'], [/\b(workstation|desktop|pc|optiplex|thinkcentre)\b/, 'Workstation'], [/\bmodem\b/, 'Modem'],
];
/**
 * IT Glue wants the area code and number, without the country code: "+1 (212) 555-0100" → "212-555-0100".
 * Other numbers (other countries, short ones) are kept as typed.
 */
export function itgPhone(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  const ext = /\s*(?:x|ext\.?|extension)\s*(\d+)\s*$/i.exec(t);
  const body = ext ? t.slice(0, ext.index) : t;
  const digits = body.replace(/\D/g, '');
  // A North American number: area code and exchange each start 2–9 (else it's another country's, kept as typed).
  const valid = (d: string) => /^[2-9]\d{2}[2-9]\d{6}$/.test(d);
  const plus = body.trim().startsWith('+');
  const nanp = digits.length === 11 && digits[0] === '1' && valid(digits.slice(1)) && (!plus || /^\+1\b|^\+1[\s(.-]/.test(body.trim())) ? digits.slice(1)
    : digits.length === 10 && !plus && valid(digits) ? digits : '';
  const out = nanp ? `${nanp.slice(0, 3)}-${nanp.slice(3, 6)}-${nanp.slice(6)}` : body.trim();
  return ext ? `${out} x${ext[1]}`.trim() : out;
}

/** Types counted as end devices (left out unless "PCs, phones, printers…" is ticked). */
const ENDPOINT_TYPES = ['Workstation', 'Laptop', 'Phone', 'Printer', 'Camera', 'Mobile Device', 'Security Device', 'AV Equipment', 'IoT Device', 'POS Terminal'];

/** IT Glue's configuration type for a device ("Switch", "Firewall", "Server"…). */
export function configType(d: DeviceNode, st: StencilDef | undefined): string {
  const id = st?.custom ? '' : d.data.stencilId;
  const hit = TYPE_BY_ID.find(([re]) => re.test(id));
  if (hit) return hit[1];
  if (st?.custom || !st) {
    // The shape's name says what it is; the device's name and model only if it doesn't ("Reception PC" on a phone).
    for (const text of [st?.name ?? '', d.data.name ?? '', d.data.model ?? '']) {
      const named = TYPE_BY_NAME.find(([re]) => re.test(text.toLowerCase()));
      if (named) return named[1];
    }
  }
  const k = kindOf(d, st);
  const byKind: Record<string, string> = { edge: 'Firewall', switch: 'Switch', core: 'Switch', storage: 'Storage', server: 'Server', ap: 'Wireless Access Point', managed: 'Managed Device', wan: 'Modem' };
  if (byKind[k]) return byKind[k];
  const cat = st?.category;
  return cat === 'Endpoints' || cat === 'Personal' ? 'Workstation' : cat === 'Security' ? 'Camera' : 'Other';
}

const VENDORS: [RegExp, string][] = [
  [/\bmeraki\b|^(?!.*\blexmark\b).*\bm[xsrvg]\d{2,3}\b/i, 'Cisco Meraki'], [/\bcisco\b|\bcatalyst\b|\bsg[235]\d0\b|\bcbs\d{3}\b|\bws-c\d|\bisr\d|\basa\s?\d|\bc9[2-5]00/i, 'Cisco'],
  [/\bfortinet\b|\bforti(gate|switch|ap)\b|\bf[gs]-?\d|\bfap-?\d/i, 'Fortinet'], [/\bsonicwall\b|\b(tz|nsa)\s?\d{3}/i, 'SonicWall'],
  [/\bubiquiti\b|\bunifi\b|\busw\b|\bu6\b|\bu7\b|\bg4\b|\budm\b|\busg\b|\bedgerouter\b/i, 'Ubiquiti'], [/\baruba\b|\binstant on\b/i, 'Aruba'],
  [/\bhpe\b|\bproliant\b|\bnimble\b/i, 'HPE'], [/\bhp\b|\bprocurve\b|\blaserjet\b|\belitebook\b|\bprodesk\b/i, 'HP'],
  [/\bdell\b|\bpoweredge\b|\boptiplex\b|\blatitude\b/i, 'Dell'], [/\blenovo\b|\bthinkpad\b|\bthinkcentre\b|\bthinksystem\b/i, 'Lenovo'],
  [/\bjuniper\b|\bsrx\d|\bex\d{4}/i, 'Juniper'], [/\bpalo alto\b|\bpa-\d/i, 'Palo Alto Networks'], [/\bwatchguard\b|\bfirebox\b/i, 'WatchGuard'], [/\bnetgear\b/i, 'Netgear'],
  [/\btp-?link\b|\bomada\b/i, 'TP-Link'], [/\bruckus\b/i, 'Ruckus'], [/\bsynology\b|\b(?:ds|rs)\d{3,4}\+?(?![\w])/i, 'Synology'], [/\bqnap\b|\bts-\d{3}/i, 'QNAP'],
  [/\bapc\b|\bsmart-ups\b|\bsm[tx]\d{3,4}/i, 'APC'], [/\beaton\b/i, 'Eaton'], [/\bcyberpower\b/i, 'CyberPower'], [/\btripp[\s-]?lite\b/i, 'Tripp Lite'], [/\bvertiv\b|\bliebert\b/i, 'Vertiv'],
  [/\baxis\b(?!\s+bank)/i, 'Axis'], [/\bhikvision\b/i, 'Hikvision'], [/\bverkada\b/i, 'Verkada'], [/\bpoly(com)?\b|\bvvx\b/i, 'Poly'], [/\byealink\b|\bsip-t\d/i, 'Yealink'],
  [/\bgrandstream\b|\bgxp\d/i, 'Grandstream'], [/\bmikrotik\b/i, 'MikroTik'], [/\bdatto\b/i, 'Datto'], [/\bsophos\b/i, 'Sophos'], [/\bsupermicro\b/i, 'Supermicro'],
  [/\bapple\b|\bmacbook\b|\bimac\b|\bmac mini\b|\bmac studio\b|\biphone\b|\bipad\b/i, 'Apple'], [/\bsurface\b/i, 'Microsoft'], [/\bsamsung\b|\bgalaxy\b/i, 'Samsung'],
  [/\bbrother\b(?!-in-law)/i, 'Brother'], [/\bxerox\b/i, 'Xerox'], [/\bcanon\b/i, 'Canon'], [/\bricoh\b/i, 'Ricoh'], [/\blexmark\b/i, 'Lexmark'], [/\bkyocera\b/i, 'Kyocera'], [/\bepson\b/i, 'Epson'],
];

/** The manufacturer: the shape's vendor, else a known name in the model or shape name. */
export function manufacturerOf(d: DeviceNode, st: StencilDef | undefined): string {
  if (st?.vendor) return st.vendor;
  const text = `${d.data.model ?? ''} ${st?.custom ? st.name : ''}`;
  return VENDORS.find(([re]) => re.test(text))?.[1] ?? '';
}

const STATUS: Record<string, string> = { active: 'Active', planned: 'Planned', offline: 'Inactive', retired: 'Retired' };
/** A real yyyy-mm-dd date (not "2024-13-45"); anything else goes to the notes. */
const isoDate = (s?: string) => {
  const t = (s ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? t : '';
};
const IP_ONLY = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$|^[0-9a-f:]*:[0-9a-f:]*$/i;
const FIRST_EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
/** A name that reads like a host name ("CORE-SW1", "fw01.example.local"), not a word like "Switch". */
const hostLike = (s: string) => /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/.test(s) && /[\d.-]/.test(s);
/** An IP without its /prefix (IT Glue wants a plain address). */
const plainIp = (s?: string) => (s ?? '').trim().replace(/\/\d{1,3}$/, '');
/** IT Glue's location names are at most 100 characters. */
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const PARTICLES = new Set(['van', 'von', 'der', 'den', 'de', 'del', 'della', 'da', 'di', 'du', 'la', 'le', 'st', 'st.', 'bin', 'al', 'ten', 'ter', 'dos', 'das']);
const SUFFIX = /^(jr|sr|ii|iii|iv|phd|md|esq)\.?$/i;
const TITLE = /^(mr|mrs|ms|miss|dr|prof|sir)\.?$/i;
/** First and last name from one "Name" field: "Smith, John", "Dr. Jane van der Berg", "Bob Jones Jr.",
 *  "Dana Smith (IT)", "Dana Smith <dana@example.com>". */
export function splitName(raw: string): [string, string] {
  const full = raw.replace(/<[^>]*>|\([^)]*\)|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ').replace(/\s+/g, ' ').trim()
    // Only an email address: the name from its first part ("dana.smith@…" → dana smith).
    || raw.trim().replace(/@.*$/, '').replace(/[._]+/g, ' ').trim();
  const comma = full.match(/^([^,]+),\s*([^,]+)$/);
  if (comma && !SUFFIX.test(comma[2].trim())) return [comma[2].trim(), comma[1].trim()];
  const all = full.replace(/,/g, '').split(/\s+/).filter(Boolean);
  const w = all.filter((x) => !TITLE.test(x));
  // Only a title ("Dr."), or a title and a surname ("Dr. Patel"): the title stands in for the first name.
  if (!w.length) return [full, ''];
  let end = w.length;
  while (end > 1 && SUFFIX.test(w[end - 1])) end--;
  if (end === 1) return all.length > w.length && w.length === 1 ? [all[0], w[0]] : end < w.length ? [w.join(' '), ''] : [w[0], ''];
  let start = end - 1;
  while (start > 1 && PARTICLES.has(w[start - 1].toLowerCase())) start--;
  return [w.slice(0, start).join(' '), w.slice(start).join(' ')];
}
/** The role in brackets after a name ("Dana Smith (IT)"), for the title when none is given. */
const roleIn = (raw: string) => /\(([^)]+)\)/.exec(raw)?.[1]?.trim() ?? '';

/** "Springfield, IL 62701", "Toronto ON M5V 2T6", "London SW1A 1AA", and a country line: the parts IT Glue has columns for. */
const COUNTRIES = /^(usa|u\.s\.a?\.?|united states(?: of america)?|us|canada|uk|u\.k\.|united kingdom|england|scotland|wales|ireland|australia|new zealand|germany|france|spain|mexico|netherlands)$/i;
export function splitAddress(address: string): { address1: string; address2: string; city: string; region: string; postal: string; country: string } {
  const parts = address.split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean);
  let country = '';
  if (parts.length > 1 && COUNTRIES.test(parts[parts.length - 1])) country = parts.pop()!;
  const POSTAL = String.raw`(\d{5}(?:-\d{4})?|[A-Z]\d[A-Z] ?\d[A-Z]\d|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})`;
  for (let i = parts.length - 1; i >= 1; i--) {
    // "IL 62701" after "Springfield", or "Springfield IL 62701" on its own.
    const after = new RegExp(String.raw`^([A-Za-z][A-Za-z .]{0,30}?)\.?\s+${POSTAL}$`, 'i').exec(parts[i]);
    if (after) {
      const own = /^(.*\S)\s+([A-Z]{2})$/.exec(after[1]);
      const [city, region] = own ? [own[1], own[2]] : [parts[i - 1], after[1]];
      const rest = own ? parts.slice(0, i) : parts.slice(0, i - 1);
      if (!rest.length) break;
      return { address1: rest[0], address2: rest.slice(1).join(', '), city, region, postal: after[2].toUpperCase(), country };
    }
  }
  const lines = address.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (country && lines.length > 1 && COUNTRIES.test(lines[lines.length - 1])) lines.pop();
  return { address1: lines[0] ?? '', address2: lines.slice(1).join(', '), city: '', region: '', postal: '', country };
}

export interface ITGlueExport {
  configurations: string[][];
  contacts: string[][];
  locations: string[][];
  /** Devices left out, and why, for the dialog. */
  skipped: { passive: number; endpoints: number; retired: number; unnamed: number; rackPdus: number; contacts: number };
}

export function itGlueRows(p: Project, stencil: Stencils, o: ITGlueOptions): ITGlueExport {
  const org = o.organization.trim();
  const location = clip((p.site || '').trim() || 'Main office', 100);
  const mounts = new Map<string, string>();
  for (const r of p.racks ?? []) for (const it of r.items) if (it.nodeId) mounts.set(it.nodeId, `${r.name} ${rackLabel(it)}`);
  const skipped = { passive: 0, endpoints: 0, retired: 0, unnamed: 0, rackPdus: 0, contacts: 0 };
  // Rack PDUs drawn only in the rack (no device on a page): not exported, so say so.
  for (const r of p.racks ?? []) skipped.rackPdus += r.items.filter((it) => it.kind === 'pdu' && !it.nodeId).length;
  const names = new Map<string, number>();
  const used = new Set<string>();
  const configurations: string[][] = [];
  const seen = new Set<string>();
  for (const pg of p.pages) for (const n of pg.nodes) {
    if (n.type !== 'device' || seen.has(n.id)) continue;
    seen.add(n.id);
    const d = n.data, st = stencil(d.stencilId);
    if (NOT_GEAR.has(d.stencilId)) continue;
    if (!d.name?.trim()) { skipped.unnamed++; continue; }
    if (isPassThrough(n, st) || ACCESSORY.has(d.stencilId)) { skipped.passive++; continue; }
    if (d.status === 'retired' && !o.retired) { skipped.retired++; continue; }
    const type = configType(n, st);
    const endpoint = ENDPOINT_TYPES.includes(type) || (type === 'Other' && kindOf(n, st) === 'endpoint');
    if (endpoint && !o.endpoints) { skipped.endpoints++; continue; }
    const make = manufacturerOf(n, st);
    const model = (d.model ?? '').trim();
    const both = !!(make && model);
    const typedIp = plainIp(d.ip);
    // IT Glue's primary_ip takes an address; "DHCP" or "10.0.0.5, 10.0.0.6" goes to the notes.
    const ip = IP_ONLY.test(typedIp) ? typedIp : '';
    const gateway = ip ? vlanOfIp(ip, p.vlans ?? [])?.gateway ?? '' : '';
    // IT Glue matches configurations on organisation + type + name: two "Switch"es would become one.
    const base = clip(d.name.trim(), 200);
    const key = `${type}\u0000${base.toLowerCase()}`;
    const dup = (names.get(key) ?? 0) + 1;
    names.set(key, dup);
    // The suffixed name may itself be taken ("Core SW (2)" drawn too): count on until it's free.
    let name = dup === 1 ? base : `${base} (${ip || (d.serial ?? '').trim() || dup})`;
    for (let k = 2; used.has(`${type}\u0000${name.toLowerCase()}`); k++) name = `${base} (${k})`;
    used.add(`${type}\u0000${name.toLowerCase()}`);
    const badDate = (label: string, v?: string) => (v?.trim() && !isoDate(v) ? `${label}: ${v.trim()}` : '');
    const notes = [
      d.notes?.trim(),
      typedIp && !ip ? `IP: ${typedIp}` : '',
      !both && model ? `Model: ${model}` : '',
      ...(d.extraFields ?? []).filter((f) => f.label.trim() && f.value.trim()).map((f) => `${f.label}: ${f.value}`),
      d.endOfLife ? `End of life: ${d.endOfLife}` : '',
      d.location?.trim() ? `Location: ${d.location.trim()}` : '',
      badDate('Purchased', d.purchaseDate), badDate('Warranty ends', d.warrantyEnd),
      dup > 1 ? `Named "${base}" in RackDraw (renamed: another ${type.toLowerCase()} has the same name)` : '',
      `From RackDraw: page "${pg.name}"`,
    ].filter(Boolean).join('\n');

    configurations.push([
      org, name, type, STATUS[d.status ?? 'active'] ?? 'Active', hostLike(base) ? base : '',
      ip, gateway, (d.mac ?? '').trim(), (d.serial ?? '').trim(), (d.assetTag ?? '').trim(),
      both ? make : '', both ? model : '', '', mounts.get(n.id) ?? '', scrubSecrets(notes), isoDate(d.purchaseDate), isoDate(d.warrantyEnd), location,
    ]);
  }
  skipped.contacts = (p.contacts ?? []).filter((c) => !c.name?.trim()).length;
  const contacts = (p.contacts ?? []).filter((c) => c.name?.trim()).map((c) => {
    const [first, last] = splitName(c.name);
    const emails = (c.email ?? '').match(new RegExp(FIRST_EMAIL.source, 'g')) ?? [];
    const notes = [c.afterHours && 'Call after hours / in an emergency', emails.length > 1 && `Also: ${emails.slice(1).join(', ')}`, c.notes].filter(Boolean).join('\n');
    return [org, clip(first, 100), clip(last, 100), clip(c.role?.trim() || roleIn(c.name), 100), location, emails[0] ?? '', itgPhone(c.phone ?? ''), scrubSecrets(notes)];
  });
  const access = scrubSecrets(accessLines(p.access).map(([k, v]) => `${k}: ${v}`).join('\n'));
  const a = splitAddress(p.address ?? '');
  const locations = [[org, location, 'TRUE', a.address1, a.address2, a.city, a.region, a.postal, a.country, '', access]];
  return { configurations, contacts, locations, skipped };
}

const README = (o: ITGlueOptions) => `How to import these into IT Glue
================================

Made by RackDraw for the organization "${o.organization.trim().replace(/\s+/g, ' ')}".

1. In IT Glue: Account > Import (an Administrator, or a Manager with access to all organizations).
2. Import locations.csv first, then contacts.csv, then configurations.csv.
3. The organization column must match the organization's name in IT Glue exactly; a different spelling creates a new
   organization. Types, statuses, manufacturers and models IT Glue doesn't have yet are created.
4. Imports can't be undone: try them in a test organization first if you're unsure.

Diagrams: export the PDF report (File > Export > PDF report) and upload it to the organization's Documents.
Passwords are not included: RackDraw never stores them, and a password or code typed into a note after its label
("wifi password: ...", "door code 4471") is taken out of the notes.

The files are UTF-8 without a byte-order mark, as IT Glue reads them. To look at one in Excel, use Data > From
Text/CSV and pick UTF-8, or accented letters show wrongly.
`;

/**
 * A CSV cell for IT Glue: quoted only when needed. A cell a spreadsheet would read as a formula gets a quote mark in
 * front ("=cmd", "+SUM(1)", "-2+3", "@x"); numbers and phone numbers keep their sign ("+1 (555) 010-0100", "-5"), and a
 * note that starts with a bullet ("- check the UPS") is text. A bullet or organization that could still run something
 * (a function call "- HYPERLINK(…)", a DDE "|", "=", "!" or "@") gets the mark. The organization must match IT
 * Glue's, so otherwise it only gets the mark when it starts with "=" or "@" (a name like "+Plus Dental" is kept).
 */
const RUNS = /[(|=!@]/;
const cell = (v: string, i: number) => {
  const number = /^[+-]?\d[\d\s().-]*$/.test(v) && !/\d\s*-\s*\d+\s*[*/+]/.test(v);
  const bullet = /^-\s+[A-Za-z]/.test(v) && !RUNS.test(v);
  const formula = i === 0
    ? /^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && !number && RUNS.test(v))
    : /^[=+\-@\t\r]/.test(v) && !number && !bullet;
  const s = formula ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const itGlueCsv = (header: string[], rows: string[][]) => [header, ...rows].map((r) => r.map((v, i) => cell(v, header[i] === 'organization' ? 0 : i + 1)).join(',')).join('\r\n') + '\r\n';

/** One .zip with the three CSVs (UTF-8, comma-separated) and a how-to. */
export function itGlueZip(x: ITGlueExport, o: ITGlueOptions): Uint8Array {
  const file = (header: string[], rows: string[][]) => strToU8(itGlueCsv(header, rows));
  return zipSync({
    'locations.csv': file(LOCATION_HEADER, x.locations),
    'contacts.csv': file(CONTACT_HEADER, x.contacts),
    'configurations.csv': file(CONFIG_HEADER, x.configurations),
    'README - import into IT Glue.txt': strToU8(README(o).replace(/\n/g, '\r\n')),
  });
}
