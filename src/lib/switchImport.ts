/**
 * Data → Import from switch output: text pasted from a switch's console (show cdp neighbors, show lldp neighbors,
 * their "detail" forms, the MAC address table, the ARP table) becomes a cable list, which then goes through the
 * cable schedule import (lib/cableImport.ts) for its preview and its rules. Works offline: nothing is sent anywhere,
 * nothing logs into the switch.
 *
 * Neighbour tables (CDP / LLDP) give a cable per neighbour: this switch's port → the neighbour and its port. The MAC
 * table adds a cable for each port with exactly one device behind it (more than one is an uplink, or a phone with a
 * PC), found on the drawing by its MAC, or by the IP the ARP table gives for that MAC.
 */
import type { Table } from './dataImport';
import { allDevices } from './project';
import type { DeviceNode, Project } from './types';

export interface Neighbor {
  localPort: string;
  remote: string;
  remotePort?: string;
  ip?: string;
  platform?: string;
  /** What it is, in words: 'phone', 'access point', 'switch', 'router', 'workstation'. */
  kind?: string;
  /** Chassis MAC (LLDP), when the neighbour gave one. */
  mac?: string;
  /** The switch it was read from (the prompt above it), when a paste holds several switches' output. */
  host?: string;
}
export interface MacEntry { mac: string; port: string; vlan?: string; host?: string }
export interface ArpEntry { ip: string; mac: string }

export interface SwitchOutput {
  /** The switch's name, from a prompt line ("Core-SW1#show cdp neighbors"). */
  hostname?: string;
  neighbors: Neighbor[];
  macs: MacEntry[];
  arps: ArpEntry[];
  /** Which outputs were recognised ("CDP", "LLDP", "MAC table", "ARP"). */
  found: string[];
  /** Every switch a prompt named, in order (a terminal log of several switches). */
  hosts: string[];
}

// "SW1#show …", "SW1(config)#do show …", "admin@EX4300> show …", "<HPE>display …", "FS1D24 # diagnose …",
// "[admin@MikroTik] > /ip neighbor print", "(GS728TP) #show …", "* X460.5 # show …" (EXOS numbers its commands).
const PROMPT = /^\s*(?:\*\s*)?(?:\[(?:[\w.-]+@)?([\w.-]+)\]\s*>|<?(?:[\w.-]+@)?\(?([A-Za-z0-9][\w.\-/]*)\)?(?:\([\w-]+\))?\s*[#>$])\s*(?:do\s+)?(?:show|sh|display|dis|get|diagnose|diag|\/|ip\s+neigh|arp\b)/i;
/** The switch's name in a prompt: without EXOS's command number ("X460.5") or Netgear's brackets. */
const promptHost = (m: RegExpExecArray) => (m[1] ?? m[2] ?? '').replace(/\.\d{1,4}$/, '');
/** Prompt names that aren't the switch's name (Dell's "console#"). */
const GENERIC_HOST = /^(console|switch|router|localhost|admin|root|user)$/i;
const MAC_RE = /^(?:[0-9a-f]{4}[.-][0-9a-f]{4}[.-][0-9a-f]{4}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|[0-9a-f]{6}-[0-9a-f]{6}|[0-9a-f]{12})$/i;
/** A broadcast or multicast MAC (Windows' arp -a lists them): no device behind it. */
const groupMac = (m: string) => (parseInt(m.slice(0, 2), 16) & 1) === 1;
/** NX-OS adds the serial to a device id: "N9K-2(FDO21120U5D)" is N9K-2. */
const dropSerial = (s: string) => s.replace(/\([A-Z0-9]{8,}\)$/, '');
const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

/** A MAC in any notation ("0011.2233.4455", "00-11-22-33-44-55", "001122-334455") → "001122334455"; '' if not one. */
export function normMac(s: string | undefined): string {
  const t = (s ?? '').trim();
  if (!MAC_RE.test(t) && !/^(?:[0-9a-f]{2}\s){5}[0-9a-f]{2}$/i.test(t)) return '';
  return t.replace(/[^0-9a-f]/gi, '').toLowerCase();
}
/** "001122334455" → "00:11:22:33:44:55". */
export const fmtMac = (m: string) => m.match(/.{2}/g)?.join(':') ?? m;

/** Capability letters of a summary table, in words. CDP and LLDP use the same letters for different things. */
function kindFromLetters(caps: string[], proto: 'cdp' | 'lldp', platform = ''): string | undefined {
  // "B,R" or NX-OS's "BR": letter by letter.
  const has = (c: string) => caps.some((x) => (proto === 'cdp' ? x.split(',') : x.replace(/,/g, '').split('')).includes(c));
  if (proto === 'cdp') {
    if (has('P')) return 'phone';
    // An access point: a transparent bridge that isn't a switch (Cisco APs report "T B I").
    if ((has('T') && !has('S')) || /\bAIR-|C91\d\dA|\bAP\b/i.test(platform)) return 'access point';
    // A router with a switch module (ISR "R B S I") is a router.
    if (has('R') && /\bISR|\bASR|\bC8\d{2,3}|\bC11\d\d|router/i.test(platform)) return 'router';
    if (has('S')) return 'switch';
    if (has('R')) return 'router';
    if (has('H')) return 'workstation';
    return undefined;
  }
  if (has('T')) return 'phone';
  if (has('W')) return 'access point';
  if (has('B')) return 'switch';
  if (has('R')) return 'router';
  if (has('S')) return 'workstation';
  return undefined;
}

/** Capabilities written out ("Router Switch IGMP", "B,R", "bridge, router", "Host Phone") in words. */
function kindFromWords(text: string): string | undefined {
  const t = text.toLowerCase();
  if (/phone|telephone/.test(t)) return 'phone';
  if (/wlan|access ?point|\bair-|c91\d\da|\bap software|\bap\b/.test(t)) return 'access point';
  // Cisco APs report "Trans-Bridge Source-Route-Bridge": a bridge, not a switch.
  if (/trans-bridge/.test(t) && !/switch/.test(t)) return 'access point';
  if (/switch|\bbridge\b|\bb\b/.test(t)) return 'switch';
  if (/router|\br\b/.test(t)) return 'router';
  if (/host|station/.test(t)) return 'workstation';
  return undefined;
}

/** Names a summary table gives without capabilities: Cisco phones ("SEP001122334455"), access points ("AP-Lobby"). */
export function kindFromName(name: string): string | undefined {
  if (/^SEP[0-9A-F]{12}$/i.test(name)) return 'phone';
  if (/^(?:i?ap)[-_\d]|\bap\b|access.?point/i.test(name)) return 'access point';
  return undefined;
}

/** "Gig 1/0/48" (CDP's short form, a word and a number) or "Gi1/0/48" as one name. */
const isTypeWord = (s: string) => /^[A-Za-z][A-Za-z-]*$/.test(s);
const startsNum = (s: string) => /^\d/.test(s);

/** The port at the end of a row's tokens: "Gig 0/0/1", "Port 1" (two tokens) or "Gi0/1", "eth0" (one). */
function tailPort(t: string[]): [string, number] {
  const n = t.length;
  if (n >= 2 && isTypeWord(t[n - 2]) && startsNum(t[n - 1])) return [`${t[n - 2]} ${t[n - 1]}`, 2];
  return [t[n - 1] ?? '', 1];
}

/** A neighbour table row: device id, local interface (1 or 2 tokens), hold time, capabilities, [platform], port id. */
function tableRow(line: string, proto: 'cdp' | 'lldp', pending: string | undefined): Neighbor | null {
  const t = line.trim().split(/\s+/);
  // A device id too long for its column is on a line of its own; the row under it starts with spaces.
  const wrapped = pending && /^\s/.test(line);
  const tokens = wrapped ? [pending, ...t] : t;
  // The hold time: the first plain number after the device id and local interface.
  let h = -1;
  for (let i = 2; i < tokens.length; i++) if (/^\d{1,4}$/.test(tokens[i]) && !(isTypeWord(tokens[i - 1]) && i - 1 >= 1 && i === 2)) { h = i; break; }
  if (h < 2) return null;
  let localStart = h - 1;
  if (h - 2 >= 1 && isTypeWord(tokens[h - 2]) && startsNum(tokens[h - 1])) localStart = h - 2;
  const remote = dropSerial(tokens.slice(0, localStart).join(' '));
  const localPort = tokens.slice(localStart, h).join(' ');
  if (!remote || !localPort) return null;
  const rest = tokens.slice(h + 1);
  const caps: string[] = [];
  const capTok = proto === 'cdp' ? /^[RTBSHIrPDCMsVW]$/ : /^[A-Za-z](,[A-Za-z])*$|^[BCDORSTW]{2,4}$/;
  // Capabilities, then (CDP) the platform, then the port id. Keep at least one token for the port.
  while (rest.length > 1 && capTok.test(rest[0])) caps.push(rest.shift()!);
  const [port, used] = tailPort(rest);
  const platform = proto === 'cdp' ? rest.slice(0, rest.length - used).join(' ') : '';
  const mac = normMac(remote);
  return { localPort, remote: mac ? fmtMac(mac) : remote, remotePort: port || undefined, platform: platform || undefined, kind: kindFromLetters(caps, proto, platform), ...(mac ? { mac } : {}) };
}

/** Key: value lines of a "detail" record; a line can hold two ("Platform: X,  Capabilities: Y"). */
function pairs(line: string): [string, string][] {
  const out: [string, string][] = [];
  if (!line.includes(':')) return out;
  for (const part of line.split(/,\s+(?=[A-Z][\w ()-]*:)/)) {
    // Words separated by single spaces, then the colon (no nested ambiguity: a long line without one fails fast).
    const m = /^\s*([A-Za-z][\w()/.-]*(?: [\w()/.-]+)*)\s*:\s*(.*)$/.exec(part);
    if (m) out.push([m[1].toLowerCase().replace(/\s+/g, ' '), m[2].trim()]);
  }
  return out;
}

const START_KEYS = new Set(['device id', 'local intf', 'local port', 'local port id', 'local interface', 'chassis id', 'system name', 'port']);
/** Keys holding the neighbour's address: an IPv4 one wins over an IPv6 one listed first. */
const IP_KEYS = new Set(['ip address', 'ipv4 address', 'ip', 'address', 'management address', 'neighbor management-address']);

/** "Detail" output: CDP detail, Cisco LLDP detail, Aruba / HP "show lldp info remote-device <port>". */
function detailRecords(lines: string[]): Neighbor[] {
  const out: Neighbor[] = [];
  let rec: Record<string, string> = {};
  let lastKey = '';
  const flush = () => {
    const name = dropSerial(rec['device id'] || rec['system name'] || rec['sysname'] || rec['neighbor chassis-name'] || '');
    // Junos gives both "Local Interface: ge-0/0/1" and "Local Port ID: 513": the interface.
    const local = rec['interface'] || rec['local intf'] || rec['local interface'] || rec['local port'] || rec['local port id'] || rec['port'] || '';
    const chassisText = rec['chassis id'] || rec['chassisid'] || rec['neighbor chassis-id'] || '';
    const chassis = normMac(chassisText);
    const ip = [rec['ip address'], rec['ipv4 address'], rec['ip'], rec['address'], rec['management address'], rec['neighbor management-address'], chassisText]
      .find((x) => x && IPV4.test(x)) ?? '';
    if (local && (name || chassis || ip)) {
      const caps = rec['capabilities'] || rec['enabled capabilities'] || rec['system capabilities enabled'] || rec['chassis capabilities enabled'] || rec['system capabilities'] || rec['system capabilities supported'] || rec['chassis capabilities available'] || '';
      const platform = rec['platform'] || rec['system description'] || rec['system descr'] || rec['neighbor system-description'] || rec['neighbor chassis-description'] || '';
      // A port id that is a number the neighbour made up ("514", "Locally assigned"): its description is the name.
      const pid = rec['port id (outgoing port)'] || rec['port id'] || rec['portid'] || rec['neighbor port-id'] || '';
      const local_ = /locally/i.test(rec['port id subtype'] || rec['port type'] || rec['port id type'] || '') || /^\d+$/.test(pid);
      const remotePort = (local_ && (rec['port description'] || rec['neighbor port-desc'])) || pid;
      // LLDP detail gives letters ("B,T"); CDP detail and Aruba give words ("Router Switch IGMP", "bridge, router").
      // Letters say little about an AP ("B" only): its description does ("Cisco AP Software, C9120AXI").
      const byWords = platform ? kindFromWords(platform) : undefined;
      const kind = /^\s*[A-Z](\s*,\s*[A-Z])*\s*$/.test(caps) ? (byWords === 'access point' || byWords === 'phone' ? byWords : kindFromLetters([caps.replace(/\s/g, '')], 'lldp')) : kindFromWords(`${caps} ${platform}`);
      out.push({
        localPort: local, remote: name || ip || (chassis ? fmtMac(chassis) : ''),
        remotePort: remotePort || undefined,
        ip: ip || undefined, platform: platform ? platform.split(/\s{2,}|,\s*(?:Version|Copyright)/)[0].slice(0, 80) : undefined,
        kind: kind ?? kindFromWords(platform), mac: chassis || undefined,
      });
    }
    rec = {};
    lastKey = '';
  };
  for (const line of lines) {
    if (/^\s*-{5,}\s*$/.test(line)) { flush(); continue; }
    const kv = pairs(line);
    if (!kv.length) {
      // A value on the line after its key ("System Description:" then the text).
      if (lastKey && !rec[lastKey] && line.trim()) rec[lastKey] = line.trim();
      continue;
    }
    for (const [k, v] of kv) {
      if (START_KEYS.has(k) && rec[k] !== undefined) flush();
      // The first IP is the neighbour's management address; later ones (IPv6, other entries) are left alone.
      if (rec[k] === undefined || rec[k] === '' || (IP_KEYS.has(k) && !IPV4.test(rec[k]) && IPV4.test(v))) rec[k] = v;
      lastKey = k;
    }
  }
  flush();
  return out;
}

type Mode = 'none' | 'cdp' | 'lldp' | 'cols' | 'mac' | 'arp' | 'detail';

/**
 * Tables read by where each header starts (their values can have spaces, and the columns differ by vendor): for each,
 * where the local port, the neighbour's chassis id (MAC), port, name, capabilities and address start.
 */
interface Cols { local: number; chassis: number; port: number; name: number; caps: number; ip: number; bounds: number[]; dashed?: boolean }
/** Where every header starts: words split by 2+ spaces ("Port info", "System Name"), or by one ("PortId PortDescr"). */
const heads = (h: string, re: RegExp) => [...h.matchAll(re)].map((m) => m.index ?? 0);
const at = (h: string, re: RegExp) => h.search(re);
const COL_TABLES: [RegExp, (h: string) => Cols][] = [
  // Junos: Local Interface  Parent Interface  Chassis Id  Port info  System Name (ELS: "LocalInterface")
  [/^\s*Local\s*Interface\s+Parent\s+Interface\s+Chassis\s+Id/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /Chassis\s+Id/i), port: at(h, /Port\s+info/i), name: at(h, /System\s+Name/i), caps: -1, ip: -1, bounds: heads(h, /\S+(?: \S+)*/g) })],
  // Aruba / HPE AOS-S: LocalPort | ChassisId  PortId PortDescr SysName
  [/^\s*LocalPort\s*\|\s*ChassisId\s+PortId/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /ChassisId/i), port: at(h, /PortId/i), name: at(h, /SysName/i), caps: -1, ip: -1, bounds: heads(h, /[^\s|]+/g) })],
  // Aruba AOS-CX: LOCAL-PORT  CHASSIS-ID  PORT-ID  PORT-DESC  TTL  SYS-NAME
  [/^\s*LOCAL-PORT\s+CHASSIS-ID\s+PORT-ID/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /CHASSIS-ID/i), port: at(h, /PORT-ID/i), name: at(h, /SYS-NAME/i), caps: -1, ip: -1, bounds: heads(h, /\S+/g) })],
  // Dell OS10: Loc PortID  Rem Host Name  Rem Port Id  Rem Chassis Id
  [/^\s*Loc\s+PortID\s+Rem\s+Host\s+Name/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /Rem\s+Chassis\s+Id/i), port: at(h, /Rem\s+Port\s+Id/i), name: at(h, /Rem\s+Host\s+Name/i), caps: -1, ip: -1, bounds: heads(h, /\S+(?: \S+)*/g) })],
  // Dell OS6, Netgear, UniFi / EdgeSwitch "show lldp remote-device all": Interface RemID Chassis ID Port ID System Name
  [/^\s*Interface\s+RemID\s+Chassis\s+ID\s+Port\s+ID/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /Chassis\s+ID/i), port: at(h, /Port\s+ID/i), name: at(h, /System\s+Name/i), caps: -1, ip: -1, bounds: [at(h, /RemID/i)] })],
  // Cisco small business: Port  Device ID  Port ID  System Name  Capabilities  TTL
  [/^\s*Port\s+Device\s+ID\s+Port\s+ID\s+System\s+Name/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /Device\s+ID/i), port: at(h, /Port\s+ID/i), name: at(h, /System\s+Name/i), caps: at(h, /Capabilities/i), ip: -1, bounds: heads(h, /\S+(?: \S+)*/g) })],
  // Extreme EXOS: Port  Chassis ID  Port ID  TTL  Age  System Name
  [/^\s*Port\s+(?:Neighbor\s+)?Chassis\s+ID\s+(?:Neighbor\s+)?Port\s+ID\s+TTL/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /(?:Neighbor\s+)?Chassis\s+ID/i), port: at(h, /(?:Neighbor\s+)?Port\s+ID/i), name: at(h, /System\s+Name/i), caps: -1, ip: -1, bounds: heads(h, /\S+(?: \S+)*/g) })],
  // FortiSwitch: Portname  Status  Device-name  TTL  Capability  MED-type  Port-ID
  [/^\s*Portname\s+Status\s+Device-name/i, (h) => ({ local: at(h, /\S/), chassis: -1, port: at(h, /Port-ID/i), name: at(h, /Device-name/i), caps: at(h, /Capability/i), ip: -1, bounds: heads(h, /\S+/g) })],
  // HPE Comware "display lldp neighbor-information list": System Name  Local Interface  Chassis ID  Port ID
  [/^\s*System\s+Name\s+Local\s+Interface\s+Chassis\s+ID\s+Port\s+ID/i, (h) => ({ local: at(h, /Local\s+Interface/i), chassis: at(h, /Chassis\s+ID/i), port: at(h, /Port\s+ID/i), name: at(h, /\S/), caps: -1, ip: -1, bounds: heads(h, /\S+(?: \S+)*/g) })],
  // MikroTik "/ip neighbor print": #  INTERFACE  ADDRESS  MAC-ADDRESS  IDENTITY  VERSION  BOARD (v7: no ADDRESS)
  [/^\s*(?:#\s*)?INTERFACE\s+(?:ADDRESS\s+)?MAC-ADDRESS\s+IDENTITY/i, (h) => ({ local: at(h, /INTERFACE/i), chassis: at(h, /MAC-ADDRESS/i), port: -1, name: at(h, /IDENTITY/i), caps: -1, ip: at(h, /(?<!-)\bADDRESS/i), bounds: heads(h, /\S+/g) })],
  // HPE Comware 5 "display lldp neighbor-information brief": Local Interface  Exptime(s)  ChassisID/subtype  PortID/subtype
  [/^\s*Local\s+Interface\s+Exptime\(s\)\s+ChassisID\/subtype\s+PortID\/subtype/i, (h) => ({ local: at(h, /\S/), chassis: at(h, /ChassisID/i), port: at(h, /PortID/i), name: -1, caps: -1, ip: -1, bounds: heads(h, /\S+(?: \S+)*/g) })],
];

/** A row of such a table: each value from where its header starts to where the next one does. */
function colRow(line: string, c: Cols): Neighbor | null {
  const cuts = [...new Set([c.local, c.chassis, c.port, c.name, c.caps, c.ip, ...c.bounds])].filter((x) => x >= 0).sort((a, b) => a - b);
  // One value per column (values split by 2+ spaces, as consoles pad them): read them in order, whatever the
  // alignment of the paste. Otherwise (an empty cell) by where each header starts.
  const values = line.replace(/\|/g, ' ').trim().split(/\s{2,}/);
  const byOrder = values.length === cuts.length;
  // A value longer than its column (a long port name, a long system name) runs into the next one: that column
  // starts after it, at the next space.
  const snapped = cuts.map((x, i) => {
    if (i === 0) return x;
    let y = x;
    while (y < line.length && /\S/.test(line[y - 1] ?? '') && /\S/.test(line[y])) y++;
    return y;
  });
  const cut = (from: number) => {
    if (from < 0) return '';
    const i = cuts.indexOf(from);
    if (byOrder) return values[i].trim();
    const start = i === 0 ? 0 : snapped[i];
    const to = snapped[i + 1] ?? line.length;
    // The first column also takes anything left of its header.
    return line.slice(start, Math.max(start, to)).replace(/\|/g, '').trim();
  };
  // The local port is the first value of its column (Junos has its parent interface, "-" or "ae0", after it);
  // MikroTik 7 lists the bridge too ("ether2,bridge").
  const local = (cut(c.local).split(/\s+/)[0] ?? '').split(',')[0];
  if (!local || /^[-=_+]+$/.test(local)) return null;
  // Comware's brief table adds the subtype ("00e0-fc12-3456/MAC address", "GigabitEthernet1/0/2/Interface name").
  const subtype = (s: string) => s.replace(/\/(?:MAC address|Interface name|Interface alias|Locally assigned|Network address|Chassis component|Port component|Agent circuit ID)$/i, '');
  const chassis = subtype(cut(c.chassis)), port = subtype(cut(c.port)), ipText = cut(c.ip);
  // Dell's "Not Advertised": no name.
  const name = /^not advertised$/i.test(cut(c.name)) ? '' : cut(c.name);
  const mac = normMac(chassis) || normMac(chassis.replace(/\s+/g, ''));
  const ip = IPV4.test(ipText) ? ipText : IPV4.test(chassis) ? chassis : undefined;
  const remote = name && name !== '-' ? dropSerial(name) : ip ?? (mac ? fmtMac(mac) : chassis);
  if (!remote || /^[-=_]+$/.test(remote) || /^not advertised$/i.test(remote)) return null;
  const caps = cut(c.caps);
  return {
    localPort: local, remote, remotePort: port && port !== '-' && !/^not advertised$/i.test(port) ? port : undefined, mac: mac || undefined, ip,
    kind: caps ? (/^[A-Z](\s*,\s*[A-Z])*$|^[A-Z]{1,4}$/.test(caps) ? kindFromLetters([caps.replace(/\s/g, '')], 'lldp') : kindFromWords(caps)) : kindFromName(remote),
  };
}

/** Reads everything pasted: any mix of the supported outputs, one after another, with or without prompt lines. */
export function parseSwitchOutput(text: string): SwitchOutput {
  const out: SwitchOutput = { neighbors: [], macs: [], arps: [], found: [], hosts: [] };
  // The switch whose output this is (the last prompt), on every entry read under it.
  let host: string | undefined;
  let sbCdp = false;
  let fixedPort = '';
  const found = new Set<string>();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let mode = 'none' as Mode;
  let macCols: string[] = [];
  let cols: Cols | undefined;
  let pending: string | undefined;
  let detail: string[] = [];
  const endDetail = () => {
    if (detail.length) {
      const recs = detailRecords(detail);
      if (recs.length) { for (const n of recs) { if (host) n.host = host; out.neighbors.push(n); } found.add(detail.some((l) => /device id\s*:/i.test(l)) ? 'CDP' : 'LLDP'); }
    }
    detail = [];
  };
  const setMode = (m: Mode) => { if (mode === 'detail' && m !== 'detail') endDetail(); mode = m; pending = undefined; };

  const addMac = (e: MacEntry) => { out.macs.push(host ? { ...e, host } : e); found.add('MAC table'); };
  const addNeighbor = (n: Neighbor) => { out.neighbors.push(host ? { ...n, host } : n); };
  for (const raw of lines) {
    // A terminal log keeps the pager: " --More-- ", Cisco SB's "More: <space>, Quit: q…", and the backspaces that
    // rubbed it out.
    const paged = /-{1,8}\s{0,4}More\s{0,4}-{1,8}|More:\s*<space>/i.test(raw);
    const line = raw.replace(/-{1,8}\s{0,4}More\s{0,4}-{1,8}/gi, '').replace(/More:\s*<space>,\s*Quit:\s*q[^<\n]*(?:<return>)?\s*/gi, '').replace(/\x08/.test(raw) ? /[ \t]{0,40}\x08+[ \t]{0,40}/g : /(?!)/g, '').replace(/\t/g, '    ');
    const prompt = PROMPT.exec(line);
    if (prompt) {
      const h = promptHost(prompt);
      if (h && !GENERIC_HOST.test(h)) {
        out.hostname ??= h;
        host = h;
        if (!out.hosts.includes(h)) out.hosts.push(h);
      }
      setMode('none');
      continue;
    }
    // Lines a table's header comes with, that aren't rows (MikroTik's "Flags: …" and "Columns: …", notes, rules).
    if (/^\s*(Flags|Columns|NOTE|Note|Legend)\s*:/.test(line) || /^\s*={3,}[\s=]*$/.test(line)) continue;
    const colTable = COL_TABLES.find(([re]) => re.test(line));
    if (colTable) { setMode('cols'); cols = colTable[1](line); continue; }
    // The dashes under a table's header show where each column really is (values centred under it, an empty cell).
    if (mode === 'cols' && cols && !cols.dashed && /^\s*-{2,}(?:[ +]+-{2,})+\s*$/.test(line)) {
      const dash = [...line.matchAll(/-+/g)].map((m) => m.index ?? 0);
      const starts = [...new Set([cols.local, cols.chassis, cols.port, cols.name, cols.caps, cols.ip, ...cols.bounds])].filter((x) => x >= 0).sort((a, b) => a - b);
      if (dash.length === starts.length) {
        const to = (x: number) => (x < 0 ? x : dash[starts.indexOf(x)]);
        cols = { local: to(cols.local), chassis: to(cols.chassis), port: to(cols.port), name: to(cols.name), caps: to(cols.caps), ip: to(cols.ip), bounds: cols.bounds.map(to), dashed: true };
      }
      continue;
    }
    // Lines that carry one entry on their own, whatever came before.
    const neigh = /^\s*(\d{1,3}(?:\.\d{1,3}){3})\s+dev\s+\S+\s+lladdr\s+(\S+)/.exec(line); // Linux "ip neigh"
    if (neigh && normMac(neigh[2]) && IPV4.test(neigh[1])) { const m = normMac(neigh[2]); if (!groupMac(m)) { out.arps.push({ ip: neigh[1], mac: m }); found.add('ARP'); } continue; }
    const forti = /^\s*MAC:\s*(\S+)\s+VLAN:\s*(\d+)\s+Port:\s*([^\s(]+)/i.exec(line); // FortiSwitch MAC list
    if (forti && normMac(forti[1])) {
      // Its own ("internal") and multicast entries aren't devices.
      if (!/^internal/i.test(forti[3]) && !groupMac(normMac(forti[1]))) addMac({ mac: normMac(forti[1]), port: forti[3], vlan: forti[2] });
      continue;
    }
    // Aruba AOS-S "show mac-address <port>": the port is in the title, not a column.
    const arubaPort = /Port Address Table\s*-\s*Port\s+(\S+)/i.exec(line);
    if (arubaPort) { setMode('mac'); macCols = ['portfixed']; fixedPort = arubaPort[1]; continue; }
    const comware = /^\s*LLDP neighbor-information of port \d+\[(.+?)\]\s*:/i.exec(line); // HPE Comware detail
    if (comware) { setMode('detail'); detail.push(`Local Port : ${comware[1]}`); continue; }
    // MAC tables whose headers name no "MAC address" and "port": Junos, Extreme, MikroTik.
    const fixedMac: [RegExp, string[]][] = [
      // Junos (ELS adds "NH Index" and "RTR ID" after the interface): the interface is found by its name.
      [/^\s*Vlan\s+MAC\s+MAC\s+Age\s+Logical/i, ['named']],
      [/^\s*(?:Routing\s+)?(?:instance\s+)?VLAN\s+name\s+MAC\s+address\s+MAC\s+flags/i, ['named']],
      [/^\s*MAC\s+VLAN\s+Name.*\bPort/i, ['mac', 'vlan', 'age', 'flags', 'port']],
      // Extreme EXOS 30+: "Mac  Vlan  Age  Flags  Port / Virtual Port List"
      [/^\s*Mac\s+Vlan\s+Age\s+Flags\s+Port/i, ['mac', 'vlan', 'age', 'flags', 'port']],
      // Comware 5: "MAC ADDR  VLAN ID  STATE  PORT INDEX  AGING TIME(s)"
      [/^\s*MAC\s+ADDR\s+VLAN\s+ID\s+STATE\s+PORT\s+INDEX/i, ['named']],
      [/^\s*#\s+MAC-ADDRESS\s+VID\s+ON-INTERFACE/i, ['mikrotik']],
    ];
    const fm = fixedMac.find(([re]) => re.test(line));
    if (fm) { setMode('mac'); macCols = fm[1]; continue; }
    // Headers start a table; "Key: value" records start a detail section.
    if (/^\s*Device[- ]ID\s+Local\s+Intrfce/i.test(line)) { setMode('cdp'); sbCdp = false; continue; }
    // Cisco small business CDP: "Device ID  Local Interface  Adv Ver.  Time To Live  Capability  Platform  Port ID",
    // over two lines.
    if (/^\s*Device[- ]ID\s+Local\s+Adv/i.test(line)) { setMode('cdp'); sbCdp = true; continue; }
    if (/^\s*Interface\s+Ver\.?\s+Live/i.test(line)) continue;
    if (/^\s*Device[- ]ID\s+Local\s+Intf/i.test(line)) { setMode('lldp'); continue; }
    // ARP tables: Cisco, Junos, NX-OS, Aruba CX, Extreme ("VR Destination Mac"), MikroTik, Cisco SB, Dell OS10, …
    if (/^\s*VR\s+Destination\s+Mac/i.test(line) || /^\s*#\s+ADDRESS\s+MAC-ADDRESS\s+INTERFACE/i.test(line) || /IP\s+address\s+HW\s+address/i.test(line) || /^\s*Address\s+Hardware\s+Address/i.test(line) ||
      /^\s*Protocol\s+Address\s+Age/i.test(line) || /^\s*MAC\s+Address\s+Address\s+Interface/i.test(line) || /^\s*Address\s+Age\s+MAC\s+Address\s+Interface/i.test(line) || /^\s*IPv4\s+Address\s+MAC\s+Port/i.test(line) || /Internet\s+Address\s+Physical\s+Address/i.test(line) || /^\s*Address\s+HWtype\s+HWaddress/i.test(line) || /^\s*IP\s+Address\s+MAC\s+Address/i.test(line)) { setMode('arp'); continue; }
    // (after ARP: Aruba's ARP header names a MAC address and a port too)
    if (/\bmac\s*address\b/i.test(line) && /\bports?\b|\binterfaces?\b/i.test(line) && !/:/.test(line)) {
      setMode('mac');
      // NX-OS: "Ports/SWID.SSID.LID".
      macCols = line.trim().toLowerCase().replace(/mac\s+address/g, 'mac').replace(/vlan\s+id/g, 'vlan').replace(/port\/nickname/g, 'port').replace(/ports?\/\S+/g, (x) => (x.startsWith('ports') ? 'ports' : 'port')).split(/\s+/);
      continue;
    }
    if (/^\s*(Device ID|Local Intf|Local Port|Local Port id|Local Interface|Chassis id|System Name|Port|Neighbor Chassis-Name)\s*:/i.test(line) && mode !== 'detail') { setMode('detail'); }
    // The end of a table: what is pasted after it ("Last login: …") is not a row.
    if (/^\s*Total\s+(cdp|lldp|entries|mac|number)/i.test(line)) { setMode('none'); continue; }
    if (/^\s*Capability Codes/i.test(line)) continue;
    // (Checked with two simple tests: one pattern for "dashes, spaces and pluses" backtracks on a long line.)
    if (mode !== 'detail' && /-{3}/.test(line) && /^[\s\-+]+$/.test(line)) continue;

    switch (mode) {
      case 'cdp':
      case 'lldp': {
        if (!line.trim() || /^\s*(Capability|\(|[A-Z] - )/.test(line)) break;
        // Cisco SB's "Adv Ver." column (a 1 or 2 before the hold time): not part of the row as IOS writes it.
        const row = sbCdp ? line.replace(/^(\s*\S+\s+\S+\s+)\d\s+(?=\d+\s)/, '$1') : line;
        const t = row.trim().split(/\s+/);
        // A device id on a line of its own (too long for its column): the next line carries the rest. After a pager
        // the name keeps the spaces the pager left.
        if (t.length === 1 && (!/^\s/.test(row) || paged)) { pending = t[0]; break; }
        const n = tableRow(row, mode, pending);
        pending = undefined;
        if (n) { if (!n.kind) n.kind = kindFromName(n.remote); addNeighbor(n); found.add(mode === 'cdp' ? 'CDP' : 'LLDP'); }
        break;
      }
      case 'cols': {
        if (!line.trim() || !cols) break;
        const n = colRow(line, cols);
        if (n) { addNeighbor(n); found.add('LLDP'); }
        break;
      }
      case 'mac': {
        const t = line.trim().split(/\s+/);
        if (macCols[0] === 'mikrotik') {
          // "0  D  B8:69:F4:11:22:33  10  ether2  bridge": flags (L = the router's own), the MAC, the VLAN, the port
          // (v7: "ether2,bridge").
          const mi = t.findIndex((x) => normMac(x));
          if (mi < 0 || t.slice(1, mi).some((f) => /L/.test(f))) break;
          const rest = t.slice(mi + 1);
          const vid = /^\d+$/.test(rest[0] ?? '') ? rest.shift() : undefined;
          const mac = normMac(t[mi]);
          const port = (rest[0] ?? '').split(',')[0];
          if (port && !groupMac(mac)) addMac({ mac, port, ...(vid ? { vlan: vid } : {}) });
          break;
        }
        if (macCols[0] === 'portfixed' || macCols[0] === 'named') {
          // The port from the title (Aruba), or the token that is an interface name (Junos, Comware 5).
          const mac = t.map(normMac).find(Boolean) ?? '';
          const port = macCols[0] === 'portfixed' ? fixedPort : t.find((x) => /^(?:[a-z]{2,4}-\d+\/\d+\/\d+(?:\.\d+)?|ae\d+(?:\.\d+)?|[A-Za-z][A-Za-z-]*\d+(?:\/\d+)+)$/i.test(x)) ?? '';
          if (!mac || !port || groupMac(mac)) break;
          const vlan = macCols[0] === 'portfixed' ? (/^\d+$/.test(t[1] ?? '') ? t[1] : undefined) : t.find((x, i) => i > 0 && /^\d{1,4}$/.test(x) && t[i - 1] && normMac(t[i - 1]));
          addMac({ mac, port, ...(vlan ? { vlan } : {}) });
          break;
        }
        // A flag before the row (NX-OS "*", "+", "G"; "*" on a 6500) that has no column of its own.
        while (t.length > macCols.length && /^[*+~GROC]$/.test(t[0])) t.shift();
        const at = (c: RegExp) => macCols.findIndex((x) => c.test(x));
        const mi = at(/^mac$/), pi = at(/^ports?$|^interfaces?$|^port-?id$/), vi = at(/^vlan/);
        const mac = normMac(t[mi]) || t.map(normMac).find(Boolean) || '';
        // The ports column is usually the last: read it from the end, so extra flags before it (Nexus's "*") don't shift it.
        const port = (pi === macCols.length - 1 ? t[t.length - 1] : t[pi]) ?? '';
        // Not a device plugged in: the switch itself (CPU, its VLAN interface, Cisco SB's "self"), drops, the vPC
        // peer link.
        if (!mac || !port || groupMac(mac) || /^(cpu|router|drop|switch|self|sup-eth|vl(an)?\s*\d)|peer-link/i.test(port) || t.some((x) => /^self$|^peer-link$/i.test(x))) break;
        const vlan = vi >= 0 && /^\d+$/.test(t[vi] ?? '') ? t[vi] : undefined;
        addMac({ mac, port, ...(vlan ? { vlan } : {}) });
        break;
      }
      case 'arp': {
        const t = line.trim().split(/\s+/);
        const ip = t.find((x) => IPV4.test(x));
        const mac = t.map(normMac).find(Boolean);
        if (ip && mac && !groupMac(mac)) { out.arps.push({ ip, mac }); found.add('ARP'); }
        break;
      }
      case 'detail':
        detail.push(line);
        break;
      default:
        break;
    }
  }
  endDetail();
  out.found = [...found];
  return out;
}

const norm = (s: string) => s.trim().toLowerCase();

/** One spelling per interface, to tell when two outputs name the same port ("Gig 1/0/5", "Gi1/0/5", "GigabitEthernet1/0/5"). */
export function canonPort(s: string): string {
  const t = s.toLowerCase().replace(/\s+/g, '');
  const m = /^([a-z-]+)(.*)$/.exec(t);
  if (!m) return t;
  const word = m[1];
  // Comware's short names: "GE1/0/1", "XGE1/0/49".
  const pre = /^(gi|gig|gigabitethernet|ge)$/.test(word) ? 'gi' : /^(xge)$/.test(word) ? 'te'
    : /^(ten-gigabitethernet)$/.test(word) ? 'te' : /^(gi|gig|gigabitethernet)$/.test(word) ? 'gi' : /^(te|ten|tengig|tengigabitethernet)$/.test(word) ? 'te'
    : /^(fa|fas|fastethernet)$/.test(word) ? 'fa' : /^(twe|twentyfivegige|twentyfivegigabitethernet)$/.test(word) ? 'twe'
      : /^(tw|two|twogigabitethernet)$/.test(word) ? 'tw' : /^(fi|fiv|fivegigabitethernet)$/.test(word) ? 'fi'
      : /^(fo|for|fortygigabitethernet)$/.test(word) ? 'fo' : /^(hu|hundredgige|hundredgigabitethernet)$/.test(word) ? 'hu'
        : /^(et|eth|ethernet)$/.test(word) ? 'eth' : word;
  // Junos names a port's logical unit ("ge-0/0/3.0"): the same port.
  return pre + (/^(ge|xe|et|mge)-$/.test(word) ? m[2].replace(/\.\d+$/, '') : m[2]);
}

export interface SwitchRows {
  table: Table;
  /** Ports left out of the MAC table: several MACs on them (an uplink, or a phone with a PC behind it). */
  busyPorts: string[];
}

/**
 * The cable list for the switch named `local`: one row per neighbour, then one per port with a single MAC behind it
 * (that isn't a neighbour's port already). The far end is named as the drawing names it when the drawing has it (by
 * name, by its name without the domain, by IP or by MAC); otherwise by its name, its IP, or its MAC.
 */
export function switchRows(p: Project, out: SwitchOutput, local: string): SwitchRows {
  const devices = allDevices(p);
  const byName = new Map<string, DeviceNode>();
  const byIp = new Map<string, DeviceNode>();
  const byMac = new Map<string, DeviceNode>();
  for (const d of devices) {
    if (d.data.name) byName.set(norm(d.data.name), d);
    if (d.data.ip) byIp.set(d.data.ip.trim(), d);
    const m = normMac(d.data.mac);
    if (m) byMac.set(m, d);
  }
  const ipOfMac = new Map(out.arps.map((a) => [a.mac, a.ip]));
  const known = (name?: string, ip?: string, mac?: string) => {
    if (name) {
      const exact = byName.get(norm(name));
      if (exact) return exact;
      // "core-sw.corp.local" is the drawing's "Core-SW".
      if (!IPV4.test(name) && name.includes('.')) {
        const short = byName.get(norm(name.split('.')[0]));
        if (short) return short;
      }
    }
    return (ip ? byIp.get(ip) : undefined) ?? (mac ? byMac.get(mac) : undefined);
  };
  const headers = ['From device', 'From port', 'To device', 'To port', 'VLAN', 'To IP', 'To MAC', 'To model', 'To kind', 'From kind'];
  const rows: string[][] = [];
  // If the switch isn't drawn yet, it's added as a switch with enough ports for what it reported (PoE: phones, APs
  // and cameras are what's usually plugged in).
  let top = 0;
  for (const x of [...out.neighbors.map((n) => n.localPort), ...out.macs.map((e) => e.port)]) top = Math.max(top, Number(/(\d+)\s*$/.exec(x)?.[1] ?? 0));
  // 25–28 are a 24-port switch's uplinks (2930F-24, SG350-28): only past 28 is it a 48-port one.
  const self = top > 28 ? 'switch-48-poe' : 'switch-24-poe';
  const done = new Set<string>();
  const portKey = canonPort;
  for (const n of out.neighbors) {
    // The same neighbour from CDP and from LLDP: once.
    if (done.has(portKey(n.localPort))) continue;
    const d = known(n.remote, n.ip, n.mac);
    const name = d?.data.name ?? (!IPV4.test(n.remote) && n.remote.includes('.') && !normMac(n.remote) ? n.remote.split('.')[0] : n.remote);
    rows.push([local, n.localPort, name, n.remotePort ?? '', '', n.ip ?? '', n.mac ? fmtMac(n.mac) : '', n.platform ?? '', n.kind ?? kindFromName(name) ?? '', self]);
    done.add(portKey(n.localPort));
  }
  // Ports of the MAC table: one MAC = one device plugged in.
  const perPort = new Map<string, MacEntry[]>();
  for (const e of out.macs) {
    if (/^(po|port-channel|ae|lag|trk|bagg)\s*\d/i.test(e.port)) continue;
    const k = portKey(e.port);
    const list = perPort.get(k);
    if (list) list.push(e); else perPort.set(k, [e]);
  }
  const busyPorts: string[] = [];
  for (const [key, list] of perPort) {
    const port = list[0].port;
    if (done.has(key)) continue;
    const macs = [...new Set(list.map((e) => e.mac))];
    if (macs.length > 1) { busyPorts.push(port); continue; }
    const mac = macs[0];
    const ip = ipOfMac.get(mac);
    const d = known(undefined, ip, mac);
    rows.push([local, port, d?.data.name ?? ip ?? fmtMac(mac), '', list[0].vlan ?? '', ip ?? '', fmtMac(mac), '', '', self]);
  }
  return { table: { headers, rows }, busyPorts };
}

/** A paste of several switches' output (a terminal log), one output per switch; entries before any prompt go with
 *  the first. The ARP table (usually the router's or the core's) is shared: it gives IPs to every switch's MACs. */
export function splitByHost(out: SwitchOutput): SwitchOutput[] {
  if (out.hosts.length < 2) return [out];
  return out.hosts.map((h, i) => {
    const mine = (x: { host?: string }) => x.host === h || (i === 0 && !x.host);
    const neighbors = out.neighbors.filter(mine), macs = out.macs.filter(mine);
    const found = [...new Set([...neighbors.map(() => 'neighbours'), ...(macs.length ? ['MAC table'] : [])])];
    return { hostname: h, hosts: [h], neighbors, macs, arps: out.arps, found: found.length ? out.found : [] };
  });
}

/** The drawing's device that is this switch: by its prompt name, or that name without the domain. */
export function findLocal(p: Project, hostname?: string): DeviceNode | undefined {
  if (!hostname) return undefined;
  const all = allDevices(p);
  const h = norm(hostname);
  const short = (s: string) => norm(s).split('.')[0];
  return all.find((d) => norm(d.data.name ?? '') === h) ?? all.find((d) => short(d.data.name ?? '') === short(hostname));
}
