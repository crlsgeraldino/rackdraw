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
}
export interface MacEntry { mac: string; port: string; vlan?: string }
export interface ArpEntry { ip: string; mac: string }

export interface SwitchOutput {
  /** The switch's name, from a prompt line ("Core-SW1#show cdp neighbors"). */
  hostname?: string;
  neighbors: Neighbor[];
  macs: MacEntry[];
  arps: ArpEntry[];
  /** Which outputs were recognised ("CDP", "LLDP", "MAC table", "ARP"). */
  found: string[];
}

const PROMPT = /^\s*([A-Za-z0-9][\w.\-()/]*?)(?:\([\w-]+\))?\s*[#>]\s*(?:show|sh|display|dis)\b/i;
const MAC_RE = /^(?:[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}|(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|[0-9a-f]{6}-[0-9a-f]{6}|[0-9a-f]{12})$/i;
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
function kindFromLetters(caps: string[], proto: 'cdp' | 'lldp'): string | undefined {
  const has = (c: string) => caps.some((x) => x.split(',').includes(c));
  if (proto === 'cdp') {
    if (has('P')) return 'phone';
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
  if (/wlan|access ?point/.test(t)) return 'access point';
  if (/switch|bridge|\bb\b/.test(t)) return 'switch';
  if (/router|\br\b/.test(t)) return 'router';
  if (/host|station/.test(t)) return 'workstation';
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
  const remote = tokens.slice(0, localStart).join(' ');
  const localPort = tokens.slice(localStart, h).join(' ');
  if (!remote || !localPort) return null;
  const rest = tokens.slice(h + 1);
  const caps: string[] = [];
  const capTok = proto === 'cdp' ? /^[RTBSHIrPDCMsVW]$/ : /^[A-Za-z](,[A-Za-z])*$/;
  // Capabilities, then (CDP) the platform, then the port id. Keep at least one token for the port.
  while (rest.length > 1 && capTok.test(rest[0])) caps.push(rest.shift()!);
  const [port, used] = tailPort(rest);
  const platform = proto === 'cdp' ? rest.slice(0, rest.length - used).join(' ') : '';
  return { localPort, remote, remotePort: port || undefined, platform: platform || undefined, kind: kindFromLetters(caps, proto) };
}

/** Key: value lines of a "detail" record; a line can hold two ("Platform: X,  Capabilities: Y"). */
function pairs(line: string): [string, string][] {
  const out: [string, string][] = [];
  for (const part of line.split(/,\s{2,}(?=[A-Z][\w ()]*:)/)) {
    const m = /^\s*([A-Za-z][\w ()/.-]*?)\s*:\s*(.*)$/.exec(part);
    if (m) out.push([m[1].toLowerCase().replace(/\s+/g, ' '), m[2].trim()]);
  }
  return out;
}

const START_KEYS = new Set(['device id', 'local intf', 'local port', 'local interface']);

/** "Detail" output: CDP detail, Cisco LLDP detail, Aruba / HP "show lldp info remote-device <port>". */
function detailRecords(lines: string[]): Neighbor[] {
  const out: Neighbor[] = [];
  let rec: Record<string, string> = {};
  let lastKey = '';
  const flush = () => {
    const name = rec['device id'] || rec['system name'] || rec['sysname'] || '';
    const local = rec['interface'] || rec['local intf'] || rec['local port'] || rec['local interface'] || '';
    const chassis = normMac(rec['chassis id'] || rec['chassisid']);
    const ip = rec['ip address'] || rec['ip'] || rec['address'] || rec['management address'] || '';
    if (local && (name || chassis || ip)) {
      const caps = rec['capabilities'] || rec['enabled capabilities'] || rec['system capabilities enabled'] || rec['system capabilities'] || rec['system capabilities supported'] || '';
      const platform = rec['platform'] || rec['system description'] || rec['system descr'] || '';
      out.push({
        localPort: local, remote: name || (IPV4.test(ip) ? ip : chassis ? fmtMac(chassis) : ''),
        remotePort: rec['port id (outgoing port)'] || rec['port id'] || rec['portid'] || undefined,
        ip: IPV4.test(ip) ? ip : undefined, platform: platform ? platform.split(/\s{2,}|,\s*(?:Version|Copyright)/)[0].slice(0, 80) : undefined,
        kind: kindFromWords(`${caps} ${platform}`), mac: chassis || undefined,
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
      if (rec[k] === undefined || rec[k] === '') rec[k] = v;
      lastKey = k;
    }
  }
  flush();
  return out;
}

type Mode = 'none' | 'cdp' | 'lldp' | 'juniper' | 'mac' | 'arp' | 'detail';

/** Reads everything pasted: any mix of the supported outputs, one after another, with or without prompt lines. */
export function parseSwitchOutput(text: string): SwitchOutput {
  const out: SwitchOutput = { neighbors: [], macs: [], arps: [], found: [] };
  const found = new Set<string>();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let mode = 'none' as Mode;
  let macCols: string[] = [];
  let pending: string | undefined;
  let detail: string[] = [];
  const endDetail = () => {
    if (detail.length) {
      const recs = detailRecords(detail);
      if (recs.length) { out.neighbors.push(...recs); found.add(detail.some((l) => /device id\s*:/i.test(l)) ? 'CDP' : 'LLDP'); }
    }
    detail = [];
  };
  const setMode = (m: Mode) => { if (mode === 'detail' && m !== 'detail') endDetail(); mode = m; pending = undefined; };

  for (const raw of lines) {
    const line = raw.replace(/\t/g, '    ');
    const prompt = PROMPT.exec(line);
    if (prompt) {
      out.hostname ??= prompt[1];
      setMode('none');
      continue;
    }
    // Headers start a table; "Key: value" records start a detail section.
    if (/^\s*Device[- ]ID\s+Local\s+Intrfce/i.test(line)) { setMode('cdp'); continue; }
    if (/^\s*Device[- ]ID\s+Local\s+Intf/i.test(line)) { setMode('lldp'); continue; }
    if (/^\s*Local\s+Interface\s+Parent\s+Interface/i.test(line)) { setMode('juniper'); continue; }
    if (/^\s*Protocol\s+Address\s+Age/i.test(line) || /Internet\s+Address\s+Physical\s+Address/i.test(line) || /^\s*Address\s+HWtype\s+HWaddress/i.test(line) || /^\s*IP\s+Address\s+MAC\s+Address/i.test(line)) { setMode('arp'); continue; }
    // (after ARP: Aruba's ARP header names a MAC address and a port too)
    if (/\bmac\s*address\b/i.test(line) && /\bports?\b/i.test(line) && !/:/.test(line)) {
      setMode('mac');
      macCols = line.trim().toLowerCase().replace(/mac\s+address/g, 'mac').split(/\s+/);
      continue;
    }
    if (/^\s*(Device ID|Local Intf|Local Port|Chassis id|System Name)\s*:/i.test(line) && mode !== 'detail') { setMode('detail'); }
    if (/^\s*Total\s+(cdp|lldp|entries|mac)/i.test(line) || /^\s*Capability Codes/i.test(line)) continue;
    if (/^\s*-{3,}[\s\-+]*$/.test(line) && mode !== 'detail') continue;

    switch (mode) {
      case 'cdp':
      case 'lldp': {
        if (!line.trim() || /^\s*(Capability|\(|[A-Z] - )/.test(line)) break;
        const t = line.trim().split(/\s+/);
        // A device id on a line of its own (too long for its column): the next line carries the rest.
        if (t.length === 1 && !/^\s/.test(line)) { pending = t[0]; break; }
        const n = tableRow(line, mode, pending);
        pending = undefined;
        if (n) { out.neighbors.push(n); found.add(mode === 'cdp' ? 'CDP' : 'LLDP'); }
        break;
      }
      case 'juniper': {
        const t = line.trim().split(/\s+/);
        if (t.length < 5) break;
        const chassis = normMac(t[2]);
        out.neighbors.push({ localPort: t[0], remote: t.slice(4).join(' '), remotePort: t[3], mac: chassis || undefined });
        found.add('LLDP');
        break;
      }
      case 'mac': {
        const t = line.trim().split(/\s+/);
        const at = (c: RegExp) => macCols.findIndex((x) => c.test(x));
        const mi = at(/^mac$/), pi = at(/^ports?$|^interface$|^port-?id$/), vi = at(/^vlan/);
        const mac = normMac(t[mi] ?? t.find((x) => normMac(x)));
        // The ports column is usually the last: read it from the end, so extra flags before it (Nexus's "*") don't shift it.
        const port = (pi === macCols.length - 1 ? t[t.length - 1] : t[pi]) ?? '';
        if (!mac || !port || /^(cpu|router|drop|switch|self|sup-eth)/i.test(port)) break;
        const vlan = vi >= 0 && /^\d+$/.test(t[vi] ?? '') ? t[vi] : undefined;
        out.macs.push({ mac, port, ...(vlan ? { vlan } : {}) });
        found.add('MAC table');
        break;
      }
      case 'arp': {
        const t = line.trim().split(/\s+/);
        const ip = t.find((x) => IPV4.test(x));
        const mac = t.map(normMac).find(Boolean);
        if (ip && mac) { out.arps.push({ ip, mac }); found.add('ARP'); }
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
  const pre = /^(gi|gig|gigabitethernet)$/.test(word) ? 'gi' : /^(te|ten|tengig|tengigabitethernet)$/.test(word) ? 'te'
    : /^(fa|fas|fastethernet)$/.test(word) ? 'fa' : /^(tw|twe|twentyfivegige|twentyfivegigabitethernet)$/.test(word) ? 'twe'
      : /^(fo|for|fortygigabitethernet)$/.test(word) ? 'fo' : /^(hu|hundredgige|hundredgigabitethernet)$/.test(word) ? 'hu'
        : /^(et|eth|ethernet)$/.test(word) ? 'eth' : word;
  return pre + m[2];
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
  const headers = ['From device', 'From port', 'To device', 'To port', 'VLAN', 'To IP', 'To MAC', 'To model', 'To kind'];
  const rows: string[][] = [];
  const done = new Set<string>();
  const portKey = canonPort;
  for (const n of out.neighbors) {
    // The same neighbour from CDP and from LLDP: once.
    if (done.has(portKey(n.localPort))) continue;
    const d = known(n.remote, n.ip, n.mac);
    const name = d?.data.name ?? (!IPV4.test(n.remote) && n.remote.includes('.') && !normMac(n.remote) ? n.remote.split('.')[0] : n.remote);
    rows.push([local, n.localPort, name, n.remotePort ?? '', '', n.ip ?? '', n.mac ? fmtMac(n.mac) : '', n.platform ?? '', n.kind ?? '']);
    done.add(portKey(n.localPort));
  }
  // Ports of the MAC table: one MAC = one device plugged in.
  const perPort = new Map<string, MacEntry[]>();
  for (const e of out.macs) {
    if (/^(po|port-channel|ae|lag|trk|bagg)\s*\d/i.test(e.port)) continue;
    perPort.set(portKey(e.port), [...(perPort.get(portKey(e.port)) ?? []), e]);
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
    rows.push([local, port, d?.data.name ?? ip ?? fmtMac(mac), '', list[0].vlan ?? '', ip ?? '', fmtMac(mac), '', '']);
  }
  return { table: { headers, rows }, busyPorts };
}

/** The drawing's device that is this switch: by its prompt name, or that name without the domain. */
export function findLocal(p: Project, hostname?: string): DeviceNode | undefined {
  if (!hostname) return undefined;
  const all = allDevices(p);
  const h = norm(hostname);
  return all.find((d) => norm(d.data.name ?? '') === h) ?? all.find((d) => norm(d.data.name ?? '') === h.split('.')[0]);
}
