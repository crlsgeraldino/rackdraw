'use client';

/*
 * Data → Lifecycle → Renewals: the client's software licences, domains, SSL certificates, subscriptions and support
 * contracts, with their expiry dates. Lapsing ones show in Check Diagram like warranties do.
 */
import { useRef, useState } from 'react';
import { newRenewal, RENEWAL_KINDS, renewalRows, type Renewal, type RenewalKind } from '@/lib/clientInfo';
import { LIFE_STATES, SOON_DAYS, whenText } from '@/lib/lifecycle';
import { money, parsePrice } from '@/lib/quote';
import { useCurrentProject, useDiagram } from '@/store/useDiagramStore';
import { ask } from './MessageHost';

const cell = 'w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-xs outline-none hover:border-gray-200 focus:border-blue-500 focus:bg-white';

/** Text that is saved when the user leaves the box (Enter too); Esc puts it back. */
function TextCell({ value, onSave, label, placeholder, mono, type }: { value?: string; onSave: (v: string) => void; label: string; placeholder?: string; mono?: boolean; type?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input className={`${cell} ${mono ? 'font-mono' : ''}`} aria-label={label} placeholder={placeholder} type={type ?? 'text'}
      value={draft ?? value ?? ''} onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== null && draft !== (value ?? '')) onSave(draft); setDraft(null); }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape' && draft !== null) { e.preventDefault(); setDraft(null); } }} />
  );
}

export function RenewalsTab({ currency }: { currency: string }) {
  const project = useCurrentProject();
  const updateProject = useDiagram((s) => s.updateProject);
  const list = project.renewals ?? [];
  // Most urgent first when the tab opens; then rows stay put while they are edited (new ones at the bottom).
  const sorted = renewalRows(project);
  const order = useRef<string[] | null>(null);
  if (!order.current) order.current = sorted.map((r) => r.id);
  for (const r of sorted) if (!order.current.includes(r.id)) order.current.push(r.id);
  const rows = [...sorted].sort((a, b) => order.current!.indexOf(a.id) - order.current!.indexOf(b.id));
  // One undo step per saved change (a box left, a row added or deleted).
  const save = (next: Renewal[]) => { useDiagram.getState().snapshot(); updateProject({ renewals: next.length ? next : undefined }); };
  const set = (id: string, patch: Partial<Renewal>) => save(list.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const remove = async (id: string) => {
    const r = list.find((x) => x.id === id);
    if (r && (r.name.trim() || r.expires) && !(await ask(`Delete the renewal "${r.name.trim() || r.kind}"? You can undo this with Ctrl+Z.`))) return;
    save(list.filter((x) => x.id !== id));
  };
  // What the renewals still running cost, each over its own term (monthly, yearly, 3-year…).
  const total = rows.filter((r) => r.state !== 'expired').reduce((t, r) => t + (r.cost ?? 0), 0);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-gray-600">
        <span>Licences, domains, SSL certificates, subscriptions and support contracts. Those expiring within {SOON_DAYS} days show in Check Diagram (unless they renew automatically).</span>
        <span className="ml-auto flex gap-1.5">
          {RENEWAL_KINDS.slice(0, 3).map((k) => (
            <button key={k} className="rounded-md border border-slate-300 px-2 py-0.5 hover:bg-slate-50" onClick={() => save([...list, newRenewal(k)])}>+ {k}</button>
          ))}
          <button className="rounded-md bg-blue-600 px-2 py-0.5 font-medium text-white hover:bg-blue-700" onClick={() => save([...list, newRenewal('Other')])}>+ Other</button>
        </span>
      </div>
      {rows.length ? (
        <table className="w-full table-fixed text-sm">
          <colgroup><col className="w-4" /><col className="w-36" /><col /><col className="w-32" /><col className="w-36" /><col className="w-16" /><col className="w-24" /><col className="w-14" /><col className="w-44" /><col className="w-8" /></colgroup>
          <thead><tr className="border-b border-gray-300 text-left text-xs text-gray-500">{['', 'Type', 'Name', 'Vendor', 'Expires', 'Seats', 'Cost', 'Auto', 'Notes', ''].map((h, i) => <th key={i} className="py-1 pr-1 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => {
              const st = LIFE_STATES.find((x) => x.value === r.state)!;
              return (
                <tr key={r.id} className="border-b border-gray-100 align-middle">
                  <td><span className="inline-block h-2 w-2 rounded-full" style={{ background: st.color }} title={r.autoRenew ? 'Renews automatically' : st.label} /></td>
                  <td className="pr-1">
                    <select className={cell} aria-label="Type" value={r.kind} onChange={(e) => set(r.id, { kind: e.target.value as RenewalKind })}>
                      {RENEWAL_KINDS.map((k) => <option key={k}>{k}</option>)}
                    </select>
                  </td>
                  <td className="pr-1"><TextCell label="Name" value={r.name} placeholder={r.kind === 'Domain' ? 'acme.com' : r.kind === 'SSL certificate' ? '*.acme.com' : 'Microsoft 365 Business Premium'} onSave={(v) => set(r.id, { name: v })} /></td>
                  <td className="pr-1"><TextCell label="Vendor" value={r.vendor} placeholder={r.kind === 'Domain' ? 'Registrar' : 'Vendor'} onSave={(v) => set(r.id, { vendor: v || undefined })} /></td>
                  <td className="pr-1">
                    <TextCell label="Expires" type="date" mono value={r.expires} onSave={(v) => set(r.id, { expires: v || undefined })} />
                    {r.days !== undefined && <div className="px-1 text-[10px] text-gray-500">{whenText(r.days)}</div>}
                  </td>
                  <td className="pr-1"><TextCell label="Seats" value={r.seats !== undefined ? String(r.seats) : ''} onSave={(v) => {
                    // Something that isn't a count ("25 users", "1,000") keeps what was there rather than wiping it.
                    const n = Number(v.replace(/[,\s]/g, ''));
                    if (!v.trim()) set(r.id, { seats: undefined });
                    else if (Number.isFinite(n) && n >= 0) set(r.id, { seats: Math.round(n) });
                  }} /></td>
                  <td className="pr-1"><TextCell label="Cost" value={r.cost !== undefined ? String(r.cost) : ''} placeholder={currency} onSave={(v) => {
                    const n = parsePrice(v);
                    if (!v.trim()) set(r.id, { cost: undefined });
                    else if (n !== undefined) set(r.id, { cost: n });
                  }} /></td>
                  <td className="pr-1 text-center"><input type="checkbox" aria-label="Renews automatically" checked={!!r.autoRenew} onChange={(e) => set(r.id, { autoRenew: e.target.checked || undefined })} /></td>
                  <td className="pr-1"><TextCell label="Notes" value={r.notes} placeholder="Admin portal, licence key in the vault…" onSave={(v) => set(r.id, { notes: v || undefined })} /></td>
                  <td><button className="rounded px-1 text-gray-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${r.name || 'renewal'}`} onClick={() => void remove(r.id)}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p className="text-sm text-gray-500">No renewals yet. Add the client&apos;s licences, domains and certificates so nothing lapses unnoticed.</p>}
      {total > 0 && <p className="mt-3 text-right text-sm text-gray-700" title="Each renewal's cost over its own term (monthly, yearly or longer), lapsed ones left out">Sum of the costs listed (not lapsed): <b>{money(total, currency)}</b></p>}
      <p className="mt-2 text-[11px] text-gray-400">Keep licence keys and passwords in your password vault; note here where they are.</p>
    </>
  );
}
