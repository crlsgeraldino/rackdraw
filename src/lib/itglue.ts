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
import { isPassThrough } from './trace';
import type { DeviceNode, Project, StencilDef } from './types';

type Stencils = (id: string) => StencilDef | undefined;

export const CONFIG_HEADER = ['organization', 'name', 'configuration_type', 'configuration_status', 'hostname', 'primary_ip', 'default_gateway', 'mac_address', 'serial_number', 'asset_tag', 'manufacturer', 'model', 'operating_system_notes', 'position', 'notes', 'purchased_at', 'warranty_expires_at', 'location'];
export const CONTACT_HEADER = ['organization', 'first_name', 'last_name', 'title', 'location', 'primary_email', 'primary_phone', 'notes'];
export const LOCATION_HEADER = ['organization', 'name', 'primary', 'address_1', 'notes'];

export interface ITGlueOptions {
  /** The organisation's name exactly as in IT Glue. */
  organization: string;
  /** PCs, phones, printers, cameras… (not only the network and servers). */
  endpoints: boolean;
  /** Retired equipment (as status Retired). */
  retired: boolean;
}

/** Built-in shapes that aren't equipment the client owns: clouds, the Internet, remote users. */
const NOT_GEAR = new Set(['internet', 'carrier-cloud', 'mpls-cloud', 'cloud-service', 'remote-user']);

const TYPE_BY_ID: [RegExp, string][] = [
  [/^firewall|^sdwan|^vpn/, 'Firewall'], [/router/, 'Router'], [/^switch/, 'Switch'], [/^access-point|^wap|mesh/, 'Wireless Access Point'],
  [/^server|^hypervisor/, 'Server'], [/^nas|^san|tape/, 'Storage'], [/^ups/, 'UPS'], [/^pdu/, 'PDU'], [/^printer|mfp|copier/, 'Printer'],
  [/phone|pbx/, 'Phone'], [/camera|^nvr|^dvr/, 'Camera'], [/^laptop/, 'Laptop'], [/^workstation|^desktop|^pc/, 'Workstation'],
  [/^modem|^ont|^metro|^csu/, 'Modem'], [/^kvm|console-server/, 'KVM'], [/^tablet|^smartphone/, 'Mobile Device'],
];

/** IT Glue's configuration type for a device ("Switch", "Firewall", "Server"…). */
export function configType(d: DeviceNode, st: StencilDef | undefined): string {
  const id = st?.custom ? '' : d.data.stencilId;
  const hit = TYPE_BY_ID.find(([re]) => re.test(id));
  if (hit) return hit[1];
  const k = kindOf(d, st);
  const byKind: Record<string, string> = { edge: 'Firewall', switch: 'Switch', core: 'Switch', storage: 'Storage', server: 'Server', ap: 'Wireless Access Point', managed: 'Managed Device', wan: 'Modem' };
  if (byKind[k]) return byKind[k];
  const cat = st?.category;
  return cat === 'Endpoints' || cat === 'Personal' ? 'Workstation' : cat === 'Security' ? 'Camera' : 'Other';
}

const VENDORS: [RegExp, string][] = [
  [/\bmeraki\b/i, 'Cisco Meraki'], [/\bcisco\b|\bcatalyst\b|\bws-c\d|\bisr\d|\basa\s?\d|\bc9[2-5]00/i, 'Cisco'], [/\bfortinet\b|\bforti(gate|switch|ap)\b|\bf[gs]-?\d/i, 'Fortinet'],
  [/\bsonicwall\b|\b(tz|nsa)\s?\d{3}/i, 'SonicWall'], [/\bubiquiti\b|\bunifi\b|\busw\b|\bu6\b|\budm\b|\busg\b|\bedgerouter\b/i, 'Ubiquiti'], [/\baruba\b|\binstant on\b/i, 'Aruba'],
  [/\bhpe?\b|\bprocurve\b|\bproliant\b/i, 'HP'], [/\bdell\b|\bpoweredge\b|\boptiplex\b|\blatitude\b/i, 'Dell'], [/\blenovo\b|\bthinkpad\b|\bthinkcentre\b/i, 'Lenovo'],
  [/\bjuniper\b|\bsrx\d|\bex\d{4}/i, 'Juniper'], [/\bpalo alto\b|\bpa-\d/i, 'Palo Alto Networks'], [/\bwatchguard\b|\bfirebox\b/i, 'WatchGuard'], [/\bnetgear\b/i, 'Netgear'],
  [/\btp-?link\b|\bomada\b/i, 'TP-Link'], [/\bruckus\b/i, 'Ruckus'], [/\bsynology\b/i, 'Synology'], [/\bqnap\b/i, 'QNAP'], [/\bapc\b|\bsmart-ups\b/i, 'APC'],
  [/\beaton\b/i, 'Eaton'], [/\bcyberpower\b/i, 'CyberPower'], [/\baxis\b/i, 'Axis'], [/\bhikvision\b/i, 'Hikvision'], [/\bpoly(com)?\b/i, 'Poly'], [/\byealink\b/i, 'Yealink'],
  [/\bmikrotik\b/i, 'MikroTik'], [/\bdatto\b/i, 'Datto'], [/\bbrother\b/i, 'Brother'], [/\bxerox\b/i, 'Xerox'], [/\bcanon\b/i, 'Canon'], [/\bricoh\b/i, 'Ricoh'],
];

/** The manufacturer: the shape's vendor, else a known name in the model or shape name. */
export function manufacturerOf(d: DeviceNode, st: StencilDef | undefined): string {
  if (st?.vendor) return st.vendor;
  const text = `${d.data.model ?? ''} ${st?.custom ? st.name : ''}`;
  return VENDORS.find(([re]) => re.test(text))?.[1] ?? '';
}

const STATUS: Record<string, string> = { active: 'Active', planned: 'Planned', offline: 'Inactive', retired: 'Retired' };
const isoDate = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s.trim()) ? s.trim() : '');
const hostLike = (s: string) => /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/.test(s);

export interface ITGlueExport {
  configurations: string[][];
  contacts: string[][];
  locations: string[][];
  /** Devices left out, and why, for the dialog. */
  skipped: { passive: number; endpoints: number; retired: number };
}

export function itGlueRows(p: Project, stencil: Stencils, o: ITGlueOptions): ITGlueExport {
  const org = o.organization.trim();
  const location = (p.site || '').trim() || 'Main office';
  const mounts = new Map<string, string>();
  for (const r of p.racks ?? []) for (const it of r.items) if (it.nodeId) mounts.set(it.nodeId, `${r.name} ${rackLabel(it)}`);
  const skipped = { passive: 0, endpoints: 0, retired: 0 };
  const configurations: string[][] = [];
  const seen = new Set<string>();
  for (const pg of p.pages) for (const n of pg.nodes) {
    if (n.type !== 'device' || seen.has(n.id)) continue;
    seen.add(n.id);
    const d = n.data, st = stencil(d.stencilId);
    if (NOT_GEAR.has(d.stencilId) || !d.name?.trim()) continue;
    if (isPassThrough(n, st)) { skipped.passive++; continue; }
    if (d.status === 'retired' && !o.retired) { skipped.retired++; continue; }
    const type = configType(n, st);
    const endpoint = ['Workstation', 'Laptop', 'Phone', 'Printer', 'Camera', 'Mobile Device', 'Other'].includes(type);
    if (endpoint && !o.endpoints) { skipped.endpoints++; continue; }
    const make = manufacturerOf(n, st);
    const model = (d.model ?? '').trim();
    const both = !!(make && model);
    const gateway = d.ip ? vlanOfIp(d.ip, p.vlans ?? [])?.gateway ?? '' : '';
    const notes = [
      d.notes?.trim(),
      !both && model ? `Model: ${model}` : '',
      ...(d.extraFields ?? []).filter((f) => f.label.trim() && f.value.trim()).map((f) => `${f.label}: ${f.value}`),
      d.endOfLife ? `End of life: ${d.endOfLife}` : '',
      d.location?.trim() ? `Location: ${d.location.trim()}` : '',
      `From RackDraw: page "${pg.name}"`,
    ].filter(Boolean).join('\n');
    configurations.push([
      org, d.name.trim(), type, STATUS[d.status ?? 'active'] ?? 'Active', hostLike(d.name.trim()) ? d.name.trim() : '',
      (d.ip ?? '').trim(), gateway, (d.mac ?? '').trim(), (d.serial ?? '').trim(), (d.assetTag ?? '').trim(),
      both ? make : '', both ? model : '', '', mounts.get(n.id) ?? '', notes, isoDate(d.purchaseDate), isoDate(d.warrantyEnd), location,
    ]);
  }
  const contacts = (p.contacts ?? []).filter((c) => c.name?.trim()).map((c) => {
    const parts = c.name.trim().split(/\s+/);
    const first = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
    const last = parts.length > 1 ? parts[parts.length - 1] : '';
    const notes = [c.afterHours && 'Call after hours / in an emergency', c.notes].filter(Boolean).join('\n');
    return [org, first, last, c.role ?? '', location, c.email ?? '', c.phone ?? '', notes];
  });
  const access = accessLines(p.access).map(([k, v]) => `${k}: ${v}`).join('\n');
  const locations = [[org, location, 'TRUE', (p.address ?? '').trim(), access]];
  return { configurations, contacts, locations, skipped };
}

const README = (o: ITGlueOptions) => `How to import these into IT Glue
================================

Made by RackDraw for the organization "${o.organization}".

1. In IT Glue: Account > Import (an Administrator, or a Manager with access to all organizations).
2. Import locations.csv first, then contacts.csv, then configurations.csv.
3. The organization column must match the organization's name in IT Glue exactly; a different spelling creates a new
   organization. Types, statuses, manufacturers and models IT Glue doesn't have yet are created.
4. Imports can't be undone: try them in a test organization first if you're unsure.

Diagrams: export the PDF report (File > Export > PDF report) and upload it to the organization's Documents.
Passwords are not included: RackDraw never stores them.
`;

/**
 * A CSV cell for IT Glue: quoted only when needed. Phone numbers keep their "+" (the spreadsheet-formula guard of the
 * other CSV exports would put a quote mark in front); a cell starting with "=" or "@" is still made harmless.
 */
const cell = (v: string) => {
  const s = /^[=@]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const itGlueCsv = (header: string[], rows: string[][]) => [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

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
