/**
 * Compliance scope (Data → Compliance): which networks hold the regulated data (PCI DSS cardholder data environment,
 * HIPAA ePHI, CMMC CUI…), which are connected to them, which are out of scope, and how the data flows. Auditors ask
 * for exactly this: a network diagram showing every connection into the scope (wireless included) and a data-flow
 * diagram that matches it (PCI DSS 4.0.1 req. 1.2.3 / 1.2.4). The Logical network page draws it; Check Diagram
 * flags the usual gaps.
 */
import { flowItem, guessZone, type LvModel } from './logicalView';
import type { VlanDef } from './ipam';

export type Framework = 'pci' | 'hipaa' | 'cmmc' | 'custom';
export type Scope = 'in' | 'connected' | 'out';

export const FRAMEWORKS: Record<Framework, { label: string; scope: string; short: string }> = {
  pci: { label: 'PCI DSS', scope: 'Cardholder data environment', short: 'CDE' },
  hipaa: { label: 'HIPAA', scope: 'Systems holding ePHI', short: 'ePHI' },
  cmmc: { label: 'CMMC', scope: 'CUI assets', short: 'CUI' },
  custom: { label: 'Custom', scope: 'In scope', short: 'In scope' },
};

export const SCOPE_STYLE: Record<Scope, { label: string; color: string }> = {
  in: { label: 'In scope', color: '#dc2626' },
  connected: { label: 'Connected to scope', color: '#d97706' },
  out: { label: 'Out of scope', color: '#64748b' },
};

/** One way the regulated data moves: between networks, devices or outside parties ("ext:Payment processor"). */
export interface DataFlow {
  id: string;
  name: string;
  /** "net:<vlan id>", "dev:<device id>" or "ext:<name>". */
  from: string;
  to: string;
  protocol?: string;
  encrypted?: boolean;
  notes?: string;
}

export interface Compliance {
  framework: Framework;
  /** The scope's name with a custom framework ("PII systems"). */
  name?: string;
  flows?: DataFlow[];
}

/** The scope's short name for badges: "CDE", "ePHI", "CUI" or the custom name. */
export const scopeShort = (c?: Compliance) => (c ? (c.framework === 'custom' ? c.name || 'In scope' : FRAMEWORKS[c.framework].short) : '');

/** What a network badge says: "IN SCOPE (CDE)", "CONNECTED", "OUT OF SCOPE". */
export function scopeBadge(scope: Scope | undefined, c?: Compliance): string | undefined {
  if (!c || !scope) return undefined;
  if (scope === 'in') return `IN SCOPE (${scopeShort(c)})`;
  return scope === 'connected' ? 'CONNECTED' : 'OUT OF SCOPE';
}

/** A flow end's name for tables: the network's, the device's, or the outside party's. */
export function endName(ref: string, m: Pick<LvModel, 'subnets' | 'routers' | 'internet'>, deviceName: (id: string) => string | undefined): string {
  if (ref.startsWith('ext:')) return ref.slice(4);
  if (ref.startsWith('net:')) { const s = m.subnets.find((x) => x.key === ref.slice(4)); return s ? `${s.vlan ? `VLAN ${s.vlan} ` : ''}${s.name}` : '(missing network)'; }
  if (ref.startsWith('dev:')) return deviceName(ref.slice(4)) ?? '(missing device)';
  return ref;
}

export interface ComplianceIssue { severity: 'error' | 'warning' | 'info'; rule: string; message: string; deviceId?: string }

/** The usual gaps an assessor would find, from the plan, the logical model and the flows. */
export function complianceIssues(c: Compliance | undefined, vlans: VlanDef[], m: LvModel, deviceIds: Set<string>, devName?: (id: string) => string | undefined): ComplianceIssue[] {
  if (!c) return [];
  const out: ComplianceIssue[] = [];
  const label = scopeShort(c);
  const inScope = vlans.filter((v) => v.scope === 'in');
  if (!inScope.length) out.push({ severity: 'info', rule: 'Compliance scope', message: `${FRAMEWORKS[c.framework].label}: no network is marked In scope yet (Data → Compliance).` });
  for (const v of inScope) {
    const s = m.subnets.find((x) => x.key === v.id);
    const anchor = s?.members[0]?.id;
    if (guessZone(v) === 'guest' || /wi-?fi|wireless|wlan/i.test(v.name)) {
      out.push({ severity: 'warning', rule: 'Compliance scope', message: `VLAN ${v.vlan} ${v.name} is a guest / wireless network marked In scope (${label}): wireless in scope needs its own controls and must be on the diagram.`, deviceId: anchor });
    }
    if (!m.routers.some((r) => r.links.some((l) => l.subnet === v.id))) {
      out.push({ severity: 'warning', rule: 'Compliance scope', message: `No firewall or router is shown in front of VLAN ${v.vlan} ${v.name} (In scope, ${label}): the segmentation boundary isn't on the diagram.`, deviceId: anchor });
    }
  }
  const nets = new Set(vlans.map((v) => v.id));
  for (const f of c.flows ?? []) {
    for (const ref of [f.from, f.to]) {
      if ((ref.startsWith('net:') && !nets.has(ref.slice(4))) || (ref.startsWith('dev:') && !deviceIds.has(ref.slice(4)))) {
        out.push({ severity: 'warning', rule: 'Data flows', message: `Data flow "${f.name}" points at something no longer in the client.` });
      }
    }
    // The Logical page and the flow table must match: say why a flow isn't drawn there.
    const gone = (ref: string) => (ref.startsWith('net:') && !nets.has(ref.slice(4))) || (ref.startsWith('dev:') && !deviceIds.has(ref.slice(4)));
    const name = f.name.trim() || 'Unnamed';
    if (!f.from || !f.to) {
      out.push({ severity: 'warning', rule: 'Data flows', message: `Data flow "${name}" has no ${!f.from && !f.to ? 'From or To' : !f.from ? 'From' : 'To'} yet, so it isn't drawn on the Logical network page (Data → Compliance).` });
    } else if (!gone(f.from) && !gone(f.to)) {
      const a = flowItem(m, f.from), b = flowItem(m, f.to);
      const off = [f.from, f.to].filter((ref, i) => !(i ? b : a));
      if (off.length) {
        const names = off.map((ref) => (ref.startsWith('dev:') ? devName?.(ref.slice(4)) ?? 'its device' : endName(ref, m, () => undefined)));
        out.push({
          severity: 'warning', rule: 'Data flows',
          message: `Data flow "${name}" isn't drawn on the Logical network page: ${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} not on it (no IP in a network of the IP Plan). Give it an IP, or pick its network as the end.`,
          deviceId: off.find((r) => r.startsWith('dev:'))?.slice(4),
        });
      } else if (a === b) {
        out.push({ severity: 'warning', rule: 'Data flows', message: `Data flow "${name}" stays inside one network box on the Logical network page, so it can't be drawn as an arrow. Pick ends in different networks, or explain it in the flow's Notes.` });
      }
    }
    if ((f.from.startsWith('ext:') || f.to.startsWith('ext:')) && f.encrypted === false) {
      out.push({ severity: 'error', rule: 'Data flows', message: `Data flow "${f.name}" leaves the network unencrypted.` });
    }
  }
  return out;
}
