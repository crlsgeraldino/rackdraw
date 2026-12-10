import { vlanNumbers } from './switchConfig';
import { complianceIssues } from './compliance';
import { logicalModel } from './logicalView';
import { rackPower } from './rackPower';
import { fits } from './rack';
import { ipKey, ipOf, ipPlanProblems, ipv6Of } from './ipam';
import { lifecycleProblems } from './lifecycle';
import { renewalProblems } from './clientInfo';
import { resolveLink } from './links';
import { isPassThrough, tracePath } from './trace';
import { cableChange, deviceChange, type Change } from './scenario';
import { linkBundles, linkSpeed } from './redundancy';
import { isDocumented, type AppNode, type DeviceNode, type Project, type StencilDef } from './types';

/**
 * "Check diagram" (like Visio's Check Diagram): finds mistakes and gaps in a client's documentation.
 * Pure function over the project, so it is easy to test and cheap enough to run on every change.
 */

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: Severity;
  message: string;
  /** Short name of the rule, for grouping. */
  rule: string;
  pageId: string;
  kind: 'node' | 'edge';
  id: string;
}

const MANAGED = new Set(['Firewalls', 'Switching', 'Wireless', 'Servers', 'WAN']);

export { ipOf };

/** Rough box of a node on the diagram (devices from their stencil size, others from their set size). */
function rect(n: AppNode, stencilOf: (id: string) => StencilDef | undefined) {
  let w = n.width ?? n.measured?.width ?? 0, h = n.height ?? n.measured?.height ?? 0;
  if (n.type === 'device' && !n.width) {
    const s = stencilOf(n.data.stencilId);
    if (s) {
      const k = s.style === 'icon' ? 1 : s.scale;
      w = s.width * k;
      h = s.height * k;
    }
  }
  return { x: n.position.x, y: n.position.y, w, h };
}

/** "trunk" / "all" / "any" / "tagged": carries every VLAN (as lib/vlanFocus.ts carries() reads it). */
const ALL_VLANS = /^\s*(trunk|all|any|tagged)\s*$/i;

/** Two VLAN lists that say the same ("10, 20" = "10,20" = "VLAN 10, 20"), else the same text; "trunk" / "all" agree with any list. */
function sameVlans(a: string, b: string) {
  if (ALL_VLANS.test(a) || ALL_VLANS.test(b)) return true;
  const x = vlanNumbers(a), y = vlanNumbers(b);
  if (!x.length || !y.length) return a.toLowerCase() === b.toLowerCase();
  const sx = [...new Set(x)].sort((m, n) => m - n).join(','), sy = [...new Set(y)].sort((m, n) => m - n).join(',');
  return sx === sy;
}

/**
 * Whether two things with these changes (Review → Scenario) are on site at the same time: both in today's network
 * (neither is Planned / New) or both after the job (neither is Retired / Remove). A retired switch and the planned one
 * replacing it never are, so they may share a name, an IP and a port without a conflict.
 */
const coexist = (a?: Change, b?: Change) => (a !== 'new' && b !== 'new') || (a !== 'remove' && b !== 'remove');

export function checkProject(p: Project, stencilOf: (id: string) => StencilDef | undefined): Issue[] {
  const issues: Issue[] = [];
  const add = (severity: Severity, rule: string, message: string, pageId: string, kind: 'node' | 'edge', id: string) =>
    issues.push({ severity, rule, message, pageId, kind, id });
  const pageIds = new Set(p.pages.map((pg) => pg.id));

  // Project-wide: duplicate device IPs, duplicate names, duplicate port IPs.
  const devices = p.pages.flatMap((pg) => pg.nodes.filter((n): n is DeviceNode => n.type === 'device').map((n) => ({ n, pg })));
  const group = <T,>(items: T[], key: (t: T) => string | undefined) => {
    const m = new Map<string, T[]>();
    for (const it of items) {
      const k = key(it);
      if (k) m.set(k, [...(m.get(k) ?? []), it]);
    }
    return [...m.entries()].filter(([, v]) => v.length > 1);
  };
  const allNodes = new Map(p.pages.flatMap((pg) => pg.nodes).map((n) => [n.id, n]));
  const change = (n: AppNode | undefined) => deviceChange(n);
  const shownIp = (v?: string) => ipOf(v) ?? ipv6Of(v) ?? v ?? '';
  // Duplicate IPs, however they are written ("10.0.0.05" is "10.0.0.5"), between devices that are on site together.
  for (const [, list] of group(devices, ({ n }) => ipKey(n.data.ip))) {
    for (const { n, pg } of list) {
      const others = list.filter((x) => x.n !== n && coexist(change(x.n), change(n)));
      if (others.length) add('error', 'Duplicate IP', `${n.data.name}: IP ${shownIp(n.data.ip)} is also used by ${others.map((x) => x.n.data.name).join(', ')}`, pg.id, 'node', n.id);
    }
  }
  // A dual-stack device ("10.0.0.5, 2001:db8::5") is grouped above by its IPv4 address: its IPv6 one is checked here.
  const v6Key = (v?: string) => { const a = ipv6Of(v); return a ? ipKey(a) : undefined; };
  for (const [, list] of group(devices, ({ n }) => v6Key(n.data.ip))) {
    for (const { n, pg } of list) {
      const others = list.filter((x) => x.n !== n && coexist(change(x.n), change(n)) && (ipOf(x.n.data.ip) !== undefined || ipOf(n.data.ip) !== undefined) && ipKey(x.n.data.ip) !== ipKey(n.data.ip));
      if (others.length) add('error', 'Duplicate IP', `${n.data.name}: IP ${ipv6Of(n.data.ip)} is also used by ${others.map((x) => x.n.data.name).join(', ')}`, pg.id, 'node', n.id);
    }
  }
  // The same name twice on one page (a device drawn on an overview page and again on a detail page is one device):
  // once per name, on the first of them.
  for (const pg of p.pages) {
    // Clouds ("Internet" drawn once per ISP, an MPLS cloud) aren't equipment: the same name is expected.
    const here = devices.filter((d) => d.pg === pg && !/^internet$|cloud/.test(d.n.data.stencilId));
    for (const [, list] of group(here, ({ n }) => n.data.name?.trim().toLowerCase() || undefined)) {
      const clash = list.filter(({ n }) => list.some((x) => x.n !== n && coexist(change(x.n), change(n))));
      if (clash.length > 1) add('warning', 'Duplicate name', `"${clash[0].n.data.name}" is used by ${clash.length} devices on this page`, pg.id, 'node', clash[0].n.id);
    }
  }
  // A port's IP is the IP of what is plugged into it (types.ts PortData.ip), so it normally repeats that device's
  // own IP, and a dual-homed server noted on two switches repeats it on both. Only a contradiction is flagged: the
  // same IP noted on ports whose cables lead to different devices, or a port whose cable leads to a device other
  // than the one that owns the IP.
  const farEnd = (nodeId: string, port: string): DeviceNode | undefined => {
    const t = tracePath(p, nodeId, port, stencilOf);
    const i = t.hops.findIndex((h) => h.nodeId === nodeId && h.port === port);
    const end = i === 0 ? t.hops[t.hops.length - 1] : i === t.hops.length - 1 ? t.hops[0] : undefined;
    const n = end && end.nodeId !== nodeId && !end.passThrough ? allNodes.get(end.nodeId) : undefined;
    return n?.type === 'device' ? n : undefined;
  };
  const portIps = devices.flatMap(({ n, pg }) => Object.entries(n.data.ports ?? {}).filter(([, pd]) => ipKey(pd.ip)).map(([pid, pd]) => ({
    n, pg, pid, label: pd.label || stencilOf(n.data.stencilId)?.ports.find((x) => x.id === pid)?.label || pid, key: ipKey(pd.ip)!, ip: shownIp(pd.ip), far: farEnd(n.id, pid),
  })));
  for (const [, list] of group(portIps, (x) => x.key)) {
    const fars = [...new Map(list.filter((x) => x.far).map((x) => [x.far!.id, x.far!])).values()];
    const clash = fars.filter((a) => fars.some((b) => b !== a && coexist(change(a), change(b))));
    if (clash.length < 2) continue;
    for (const x of list.filter((y) => y.far && clash.includes(y.far))) {
      add('warning', 'Duplicate IP', `${x.n.data.name} port ${x.label}: IP ${x.ip} is also noted on ports leading to ${clash.filter((d) => d !== x.far).map((d) => d.data.name).join(', ')}`, x.pg.id, 'node', x.n.id);
    }
  }
  const byIp = new Map<string, DeviceNode[]>();
  for (const { n } of devices) { const k = ipKey(n.data.ip); if (k) byIp.set(k, [...(byIp.get(k) ?? []), n]); }
  for (const x of portIps) {
    const owners = (byIp.get(x.key) ?? []).filter((d) => d.id !== x.n.id);
    if (!x.far || !owners.length || owners.some((d) => d.id === x.far!.id) || ipKey(x.far.data.ip) === x.key) continue;
    const others = owners.filter((d) => coexist(change(d), change(x.far)));
    if (others.length) add('warning', 'Duplicate IP', `${x.n.data.name} port ${x.label}: IP ${x.ip} is ${others.map((d) => d.data.name).join(', ')}'s, but the cable leads to ${x.far.data.name}`, x.pg.id, 'node', x.n.id);
  }

  // VLAN / IP plan (Data → IP Plan): IPs outside the plan, in a DHCP pool, on network / broadcast addresses; clashes.
  const pageOf = new Map(devices.map(({ n, pg }) => [n.id, pg.id]));
  const pageOfDevice = pageOf;
  for (const pr of ipPlanProblems(p)) {
    if (pr.deviceId) add(pr.severity, pr.rule, pr.message, pageOf.get(pr.deviceId) ?? p.pages[0].id, 'node', pr.deviceId);
    else add(pr.severity, pr.rule, pr.message, p.pages[0].id, 'node', '');
  }
  // Lifecycle: out of warranty, past end of life, expiring soon, circuit contracts ending.
  // A retired device is on its way out: its warranty and end of life no longer matter.
  for (const pr of lifecycleProblems(p)) if (change(allNodes.get(pr.deviceId)) !== 'remove') add(pr.severity, pr.rule, pr.message, pageOf.get(pr.deviceId) ?? p.pages[0].id, 'node', pr.deviceId);
  for (const pr of renewalProblems(p)) add(pr.severity, pr.rule, pr.message, p.pages[0].id, 'node', '');
  const definedVlans = new Set((p.vlans ?? []).map((v) => v.vlan.trim()).filter(Boolean));
  const plainVlans = (s?: string) => (s ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^\d+$/.test(x));
  const portLabel = (n: DeviceNode, pid: string) => n.data.ports?.[pid]?.label || stencilOf(n.data.stencilId)?.ports.find((x) => x.id === pid)?.label || pid;
  const edgeById = new Map(p.pages.flatMap((pg) => pg.edges.map((e) => [e.id, { e, pg }] as const)));

  // Ports on a VLAN the IP plan doesn't list (only once the client has a plan).
  if (definedVlans.size) for (const { n, pg } of devices) {
    for (const [pid, pd] of Object.entries(n.data.ports ?? {})) {
      for (const v of new Set(plainVlans(pd.vlan))) if (!definedVlans.has(v)) add('warning', 'VLAN not in plan', `${n.data.name} port ${portLabel(n, pid)} is on VLAN ${v}, which the IP plan doesn't define`, pg.id, 'node', n.id);
    }
  }
  // A port's VLAN against every cable on its end-to-end path (through patch panels, where templates and real
  // closets put the VLAN on the run behind the panel). Each cable / port pair once; cables being removed are left out.
  const vlanSeen = new Set<string>();
  for (const { n } of devices) {
    for (const [pid, pd] of Object.entries(n.data.ports ?? {})) {
      const pv = pd.vlan?.trim();
      if (!pv) continue;
      for (const l of tracePath(p, n.id, pid, stencilOf).links) {
        const v = l.data?.vlan?.trim();
        const hit = edgeById.get(l.edgeId);
        if (!v || !hit || vlanSeen.has(`${l.edgeId}|${n.id}|${pid}`) || cableChange(hit.e, allNodes) === 'remove') continue;
        vlanSeen.add(`${l.edgeId}|${n.id}|${pid}`);
        if (!sameVlans(pv, v)) add('warning', 'VLAN mismatch', `Cable says VLAN ${v} but ${n.data.name} port ${portLabel(n, pid)} says VLAN ${pv}`, hit.pg.id, 'edge', l.edgeId);
      }
    }
  }

  for (const pg of p.pages) {
    const byId = new Map(pg.nodes.map((n) => [n.id, n]));
    // Cables on a VLAN the IP plan doesn't list (only once the client has a plan).
    if (definedVlans.size) for (const e of pg.edges) {
      for (const v of (e.data?.vlan ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^\d+$/.test(x))) {
        if (!definedVlans.has(v)) add('warning', 'VLAN not in plan', `A cable is on VLAN ${v}, which the IP plan doesn't define`, pg.id, 'edge', e.id);
      }
    }
    const portName = (n: AppNode | undefined, pid?: string | null) =>
      n?.type === 'device' && pid ? n.data.ports?.[pid]?.label || stencilOf(n.data.stencilId)?.ports.find((x) => x.id === pid)?.label || pid : pid ?? '';

    // Cables per port.
    const perPort = new Map<string, string[]>();
    for (const e of pg.edges) {
      for (const [nid, h] of [[e.source, e.sourceHandle], [e.target, e.targetHandle]] as const) {
        if (!h || byId.get(nid)?.type !== 'device') continue;
        const k = `${nid}|${h}`;
        perPort.set(k, [...(perPort.get(k) ?? []), e.id]);
      }
    }
    const edgeChange = new Map(pg.edges.map((e) => [e.id, cableChange(e, allNodes)]));
    for (const [k, ids] of perPort) {
      if (ids.length < 2) continue;
      const [nid, h] = k.split('|');
      const n = byId.get(nid) as DeviceNode;
      // Cables on the port at the same time: today's (not New), or after the job (not Remove). A cable being
      // replaced and its replacement are never both plugged in.
      const most = Math.max(ids.filter((id) => edgeChange.get(id) !== 'new').length, ids.filter((id) => edgeChange.get(id) !== 'remove').length);
      // A patch panel port takes two: the patch cord on its front and the run on its back.
      const through = isPassThrough(n, stencilOf(n.data.stencilId));
      if (most < 2 || (through && most === 2)) continue;
      add('error', 'Port used twice', `${n.data.name} port ${portName(n, h)} has ${most} cables${through ? ' (a patch panel port takes two: front patch cord and back run)' : ''}`, pg.id, 'node', nid);
    }

    // Link bundles (LAG / port-channel, two or more cables between the same two devices): every member at one speed.
    const bundleSeen = new Set<string>();
    for (const keep of [(c?: Change) => c !== 'new', (c?: Change) => c !== 'remove']) {
      const edges = pg.edges.filter((e) => keep(edgeChange.get(e.id)));
      const nodeMap = new Map(pg.nodes.map((x) => [x.id, x]));
      for (const b of linkBundles(pg.nodes, edges, stencilOf)) {
        if (bundleSeen.has(b.key)) continue;
        bundleSeen.add(b.key);
        const speeds = [...new Set(b.edges.map((id) => linkSpeed(edges.find((e) => e.id === id)!, nodeMap, stencilOf)).filter(Boolean))];
        const names = b.ends.map((id) => (nodeMap.get(id) as DeviceNode | undefined)?.data.name ?? '');
        if (speeds.length > 1) add('warning', 'LAG speed mismatch', `The ${b.edges.length} links between ${names[0]} and ${names[1]} form a bundle (LAG) but run at different speeds (${speeds.join(', ')}): every member must run at the same speed`, pg.id, 'edge', b.edges[0]);
      }
    }

    const cabled = new Set(pg.edges.flatMap((e) => [e.source, e.target]));
    const devs = pg.nodes.filter((n): n is DeviceNode => n.type === 'device');
    for (const n of devs) {
      const s = stencilOf(n.data.stencilId);
      if (!s) {
        add('error', 'Missing stencil', `${n.data.name}: its stencil isn't in this computer's libraries`, pg.id, 'node', n.id);
        continue;
      }
      // Uplinks with nothing on them.
      for (const [pid, pd] of Object.entries(n.data.ports ?? {})) {
        if (pd.uplink && !perPort.has(`${n.id}|${pid}`) && !pd.description) add('warning', 'Uplink not connected', `${n.data.name} port ${portName(n, pid)} is marked uplink but has no cable or "connected to"`, pg.id, 'node', n.id);
      }
      // Missing details don't matter on a device that is being retired.
      if (change(n) === 'remove') continue;
      if (pg.edges.length && !cabled.has(n.id) && !Object.values(n.data.ports ?? {}).some(isDocumented)) {
        add('info', 'Not connected', `${n.data.name} has no cables or port notes`, pg.id, 'node', n.id);
      }
      // Patch panels are passive: no management IP to note.
      if (MANAGED.has(s.category) && s.id !== 'internet' && !isPassThrough(n, s) && !ipOf(n.data.ip) && !ipv6Of(n.data.ip)) add('info', 'No IP', `${n.data.name} has no management IP`, pg.id, 'node', n.id);
      if (MANAGED.has(s.category) && s.id !== 'internet' && !n.data.serial) add('info', 'No serial', `${n.data.name} has no serial number`, pg.id, 'node', n.id);
    }

    // Devices drawn on top of each other.
    const boxes = devs.map((n) => ({ n, ...rect(n, stencilOf) })).filter((b) => b.w && b.h);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const ow = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        // A replacement drawn over the device it replaces is fine: they are never on site together.
        if (ow > 0 && oh > 0 && ow * oh > 0.2 * Math.min(a.w * a.h, b.w * b.h) && coexist(change(a.n), change(b.n))) {
          add('warning', 'Overlapping', `${a.n.data.name} and ${b.n.data.name} overlap`, pg.id, 'node', a.n.id);
        }
      }
    }

    // Define Shape Data: required fields left empty.
    const required = (p.fieldDefs ?? []).filter((d) => d.required && d.label.trim());
    if (required.length) for (const n of pg.nodes) {
      if (n.type !== 'device') continue;
      const cat = stencilOf(n.data.stencilId)?.category;
      for (const d of required) {
        if (d.category && d.category !== cat) continue;
        const v = n.data.extraFields?.find((f) => f.label.trim().toLowerCase() === d.label.trim().toLowerCase())?.value;
        if (!v?.trim()) add('info', 'Required field', `${n.data.name}: ${d.label} is empty`, pg.id, 'node', n.id);
      }
    }

    // Links to pages that were deleted.
    for (const n of pg.nodes) {
      if (n.type === 'backdrop') continue;
      const t = resolveLink(n.data.link);
      if (t?.kind === 'page' && !pageIds.has(t.pageId)) add('warning', 'Broken link', `${n.type === 'device' ? n.data.name : 'An item'} links to a page that no longer exists`, pg.id, 'node', n.id);
    }
  }

  // Racks: circuit over its continuous rating, UPS overloaded or with little runtime, and with power cords drawn, what
  // the cords show (a PDU or UPS overloaded, no redundancy, equipment not plugged in, PDUs plugged into each other).
  for (const r of p.racks ?? []) {
    const pw = rackPower(p, r, stencilOf);
    const anchor = r.items.map((it) => it.nodeId).find((id) => id && pageOfDevice.has(id));
    for (const w of pw.warnings) add(/over the|overloaded|none of them has power/.test(w) ? 'warning' : 'info', 'Rack power', `${r.name}: ${w}`, anchor ? pageOfDevice.get(anchor)! : p.pages[0].id, 'node', anchor ?? '');
    // Two items in the same rack units at the same time (a planned device may take a retired one's units, but once
    // both are current, e.g. the new one marked Active and the old one never removed, they overlap).
    const node = new Map(devices.map((d) => [d.n.id, d.n]));
    const itemChange = (it: (typeof r.items)[number]) => (it.nodeId ? deviceChange(node.get(it.nodeId)) : undefined);
    const told = new Set<string>();
    for (const it of r.items) {
      if (it.shelf || told.has(it.id)) continue;
      const mine = itemChange(it);
      const others = r.items.filter((o) => o.id !== it.id && !o.shelf && !(mine && itemChange(o) && itemChange(o) !== mine));
      if (fits({ ...r, items: others }, it.u, it.height, it.depth, undefined, it.zeroU)) continue;
      const clash = others.filter((o) => !fits({ ...r, items: [o] }, it.u, it.height, it.depth, undefined, it.zeroU));
      clash.forEach((o) => told.add(o.id));
      told.add(it.id);
      const label = (x: (typeof r.items)[number]) => (x.nodeId ? node.get(x.nodeId)?.data.name : undefined) || x.label || x.kind;
      const at = it.nodeId && pageOfDevice.has(it.nodeId) ? it.nodeId : clash.find((o) => o.nodeId && pageOfDevice.has(o.nodeId))?.nodeId;
      add('warning', 'Rack space', `${r.name}: ${label(it)} and ${clash.map(label).join(', ')} take the same rack units (U${it.u}${it.height > 1 ? `–U${it.u + it.height - 1}` : ''}). Remove the one that goes, or move one.`,
        at ? pageOfDevice.get(at)! : p.pages[0].id, 'node', at ?? '');
    }
  }

  // Compliance scope and data flows (Data → Compliance): shown on the Logical network page when there is one.
  if (p.compliance) {
    const logical = p.pages.find((pg) => pg.kind === 'logical');
    const deviceIds = new Set(devices.map((d) => d.n.id));
    for (const c of complianceIssues(p.compliance, p.vlans ?? [], logicalModel(p, stencilOf), deviceIds, (id) => devices.find((d) => d.n.id === id)?.n.data.name)) {
      const home = c.deviceId ? pageOfDevice.get(c.deviceId) : undefined;
      add(c.severity, c.rule, c.message, home && !logical ? home : (logical ?? p.pages[0]).id, 'node', home && !logical ? c.deviceId! : '');
    }
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity]);
}
