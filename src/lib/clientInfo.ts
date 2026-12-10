/**
 * What an MSP keeps about a client besides its equipment: the renewals that lapse if nobody notices (software
 * licences, domains, SSL certificates, subscriptions, support contracts), the people to call, and how to get into
 * the building. Pure data and checks; the screens are in RenewalsTab and ContactsDialog.
 *
 * Secrets (door codes, alarm codes, passwords) are never asked for: the access notes say where they are kept
 * (the password vault, the office manager), so a drawing shared with a contractor gives nothing away.
 */
import { daysUntil, SOON_DAYS, stateOf, whenText, type LifeState } from './lifecycle';
import type { Project } from './types';

export const RENEWAL_KINDS = ['Software licence', 'Domain', 'SSL certificate', 'Subscription', 'Support contract', 'Other'] as const;
export type RenewalKind = (typeof RENEWAL_KINDS)[number];

export interface Renewal {
  id: string;
  kind: RenewalKind;
  /** "Microsoft 365 Business Premium", "acme.com", "*.acme.com", "Fortinet FortiCare". */
  name: string;
  vendor?: string;
  /** Expiry / renewal date (YYYY-MM-DD). */
  expires?: string;
  /** Seats or licences, when it is counted. */
  seats?: number;
  /** Cost per renewal term, in the quote currency. */
  cost?: number;
  /** Renews by itself (auto-renew on): still listed, but never a warning. */
  autoRenew?: boolean;
  notes?: string;
}

export interface Contact {
  id: string;
  name: string;
  /** "Office manager", "Owner", "Building security", "ISP NOC". */
  role?: string;
  phone?: string;
  email?: string;
  /** Call this person after hours / in an emergency. */
  afterHours?: boolean;
  notes?: string;
}

/** How a technician gets in and works on site. Where codes are kept, never the codes. */
export interface SiteAccess {
  hours?: string;
  checkIn?: string;
  parking?: string;
  keys?: string;
  alarm?: string;
  /** Where the equipment is: "IDF in the 2nd floor janitor closet". */
  equipment?: string;
  notes?: string;
}

export const ACCESS_FIELDS: { key: keyof SiteAccess; label: string; placeholder: string }[] = [
  { key: 'hours', label: 'Business hours', placeholder: 'Mon–Fri 8:00–17:00' },
  { key: 'checkIn', label: 'Check in with', placeholder: 'Front desk; sign the visitor log' },
  { key: 'parking', label: 'Parking', placeholder: 'Visitor spaces behind the building' },
  { key: 'keys', label: 'Keys / badge', placeholder: 'Server room key with the office manager' },
  { key: 'alarm', label: 'Alarm', placeholder: 'Panel by the back door; code in the password vault' },
  { key: 'equipment', label: 'Equipment is in', placeholder: '2nd floor IDF, janitor closet' },
  { key: 'notes', label: 'Other notes', placeholder: 'Escort required in the lab' },
];

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined);
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

/** A date as YYYY-MM-DD (what the date boxes take); another written date is converted, anything else dropped. */
function isoDate(v: unknown): string | undefined {
  const t = text(v)?.trim();
  if (!t) return undefined;
  // "2026-12-10" or "2026-12-10T00:00:00Z": the date written, never shifted a day by this computer's time zone.
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(t);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(t);
  if (Number.isNaN(d.getTime()) || (m && (d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])))) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Renewals from a file: only well-formed entries, with unique ids. */
export function cleanRenewals(v: unknown): Renewal[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  return v.filter(isObj).map((r) => {
    let id = text(r.id) || newId('rn');
    if (seen.has(id)) id = newId('rn');
    seen.add(id);
    const kind = RENEWAL_KINDS.includes(r.kind as RenewalKind) ? (r.kind as RenewalKind) : 'Other';
    return { id, kind, name: text(r.name) ?? '', vendor: text(r.vendor), expires: isoDate(r.expires), seats: count(r.seats), cost: count(r.cost), autoRenew: r.autoRenew === true || undefined, notes: text(r.notes) };
  });
}

export function cleanContacts(v: unknown): Contact[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  return v.filter(isObj).map((c) => {
    let id = text(c.id) || newId('ct');
    if (seen.has(id)) id = newId('ct');
    seen.add(id);
    return { id, name: text(c.name) ?? '', role: text(c.role), phone: text(c.phone), email: text(c.email), afterHours: c.afterHours === true || undefined, notes: text(c.notes) };
  });
}

export function cleanAccess(v: unknown): SiteAccess | undefined {
  if (!isObj(v)) return undefined;
  const out: SiteAccess = {};
  for (const f of ACCESS_FIELDS) { const t = text(v[f.key]); if (t) out[f.key] = t; }
  return Object.keys(out).length ? out : undefined;
}

export const newRenewal = (kind: RenewalKind = 'Software licence'): Renewal => ({ id: newId('rn'), kind, name: '' });
export const newContact = (): Contact => ({ id: newId('ct'), name: '' });

export interface RenewalRow extends Renewal {
  days?: number;
  state: LifeState;
}

/**
 * Every renewal with its days to go, the most urgent first. An auto-renewing one is fine until its date; once the date
 * has passed and it still says so, the renewal most likely failed (an expired card on file), so it shows as expired.
 */
export function renewalRows(p: Project, today = new Date()): RenewalRow[] {
  const rank: Record<LifeState, number> = { expired: 0, soon: 1, ok: 2, unknown: 3 };
  return (p.renewals ?? []).map((r) => {
    const days = daysUntil(r.expires, today);
    return { ...r, days, state: r.autoRenew && days !== undefined && days >= 0 ? 'ok' : stateOf(days) } as RenewalRow;
  }).sort((a, b) => rank[a.state] - rank[b.state] || (a.days ?? 1e9) - (b.days ?? 1e9) || a.name.localeCompare(b.name));
}

/**
 * Check Diagram: renewals that lapsed or lapse within SOON_DAYS (warnings, so they show by default), and auto-renewing
 * ones whose date has passed without the date moving on.
 */
export function renewalProblems(p: Project, today = new Date()): { severity: 'warning' | 'info'; rule: string; message: string }[] {
  return renewalRows(p, today)
    .filter((r) => r.days !== undefined && (r.autoRenew ? r.days < 0 : r.days <= SOON_DAYS))
    .map((r) => {
      const what = `${r.kind === 'Other' ? 'Renewal' : r.kind} ${r.name || '(no name)'}`;
      if (r.autoRenew) return { severity: 'warning' as const, rule: 'Auto-renewal overdue', message: `${what} should have renewed automatically ${whenText(r.days)} (${r.expires}): check it went through (an expired card on file is the usual cause), then update the date` };
      return r.days! < 0
        ? { severity: 'warning' as const, rule: 'Renewal lapsed', message: `${what} expired ${whenText(r.days)} (${r.expires})` }
        : { severity: 'warning' as const, rule: 'Renewal due', message: `${what} expires ${whenText(r.days)} (${r.expires})` };
    });
}

export const RENEWAL_HEADER = ['Type', 'Name', 'Vendor', 'Expires', 'Expires in', 'Seats', 'Cost', 'Auto-renew', 'Notes'];
export const renewalTable = (rows: RenewalRow[]) =>
  rows.map((r) => [r.kind, r.name, r.vendor ?? '', r.expires ?? '', whenText(r.days), r.seats ?? '', r.cost ?? '', r.autoRenew ? 'Yes' : '', r.notes ?? '']);

export const CONTACT_HEADER = ['Name', 'Role', 'Phone', 'Email', 'After hours', 'Notes'];
/** The first contact with a name, "Jane Smith (Office manager, 555-0100)", for a cover page. */
export function firstContact(p: Project): string | undefined {
  const c = (p.contacts ?? []).find((x) => x.name.trim());
  if (!c) return undefined;
  const more = [c.role, c.phone].filter((x) => x?.trim()).join(', ');
  return more ? `${c.name} (${more})` : c.name;
}

export const contactTable = (list: Contact[]) =>
  list.filter((c) => [c.name, c.role, c.phone, c.email, c.notes].some((x) => x?.trim())).map((c) => [c.name, c.role ?? '', c.phone ?? '', c.email ?? '', c.afterHours ? 'Yes' : '', c.notes ?? '']);

/** The access notes that are filled in, as label / value pairs, in the order of ACCESS_FIELDS. */
export const accessLines = (a?: SiteAccess) => ACCESS_FIELDS.filter((f) => a?.[f.key]?.trim()).map((f) => [f.label, a![f.key]!.trim()] as [string, string]);
