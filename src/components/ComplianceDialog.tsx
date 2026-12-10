'use client';

/*
 * Data → Compliance: the framework (PCI DSS, HIPAA, CMMC or a scope of your own), each network's scope (in scope,
 * connected to it, out of scope), and how the regulated data flows. The Logical network page draws it, Check Diagram
 * flags the gaps, and the PDF report lists it (lib/compliance.ts).
 */
import { useEscape } from '@/lib/useEscape';
import { useDialogFocus } from '@/lib/useDialogFocus';
import { useMemo, useState } from 'react';
import { FRAMEWORKS, SCOPE_STYLE, type Compliance, type DataFlow, type Framework, type Scope } from '@/lib/compliance';
import type { VlanDef } from '@/lib/ipam';
import { allDevices } from '@/lib/project';
import { useCurrentProject, useDiagram } from '@/store/useDiagramStore';
import { askText } from './PromptHost';
import { ask } from './MessageHost';

const uid = () => Math.random().toString(36).slice(2, 9);
// A typed field's first real change makes its undo step (one per field, not one per key).
const armSnapshot = () => useDiagram.getState().armSnapshot();

export function ComplianceDialog({ onClose }: { onClose: () => void }) {
  const project = useCurrentProject();
  const updateProject = useDiagram((s) => s.updateProject);
  const snapshot = useDiagram((s) => s.snapshot);
  const c = project.compliance;
  const vlans = useMemo(() => project.vlans ?? [], [project.vlans]);
  const flows = c?.flows ?? [];
  const [, force] = useState(0);
  // Esc closes this dialog only (the one on top).
  useEscape(onClose);
  const dialogBox = useDialogFocus<HTMLDivElement>();

  const setC = (patch: Partial<Compliance> | null) => { snapshot(); updateProject({ compliance: patch === null ? undefined : { framework: 'pci', ...c, ...patch } }); };
  const setScope = (v: VlanDef, scope: Scope | undefined) => { snapshot(); updateProject({ vlans: vlans.map((x) => (x.id === v.id ? { ...x, scope } : x)) }); };
  const setFlows = (list: DataFlow[]) => setC({ flows: list });
  const editFlow = (id: string, patch: Partial<DataFlow>) => setFlows(flows.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  // Flow ends: networks, devices, and outside parties (named once, then offered again).
  // Rack-only devices (a server drawn only in its rack) are flow ends too: they often hold the regulated data.
  const devices = allDevices(project).sort((a, b) => a.data.name.localeCompare(b.data.name));
  const externals = [...new Set(['Internet', ...flows.flatMap((f) => [f.from, f.to]).filter((r) => r.startsWith('ext:')).map((r) => r.slice(4))])];
  const endSelect = (f: DataFlow, which: 'from' | 'to') => (
    <select className="w-full rounded border border-gray-300 px-1 py-0.5 text-xs" value={f[which]} aria-label={`${which === 'from' ? 'From' : 'To'} for ${f.name}`}
      onChange={async (e) => {
        let v = e.target.value;
        if (v === '__new') {
          const name = (await askText('Name of the outside party (e.g. Payment processor, EHR vendor, Cloud backup)', ''))?.trim();
          if (!name) { force((n) => n + 1); return; }
          v = `ext:${name}`;
        }
        editFlow(f.id, { [which]: v });
      }}>
      <option value="">Choose…</option>
      <optgroup label="Networks">{vlans.map((v) => <option key={v.id} value={`net:${v.id}`}>{v.vlan ? `VLAN ${v.vlan} ` : ''}{v.name || v.subnet}</option>)}</optgroup>
      <optgroup label="Outside">{externals.map((x) => <option key={x} value={`ext:${x}`}>{x}</option>)}<option value="__new">New outside party…</option></optgroup>
      <optgroup label="Devices">{devices.map((d) => <option key={d.id} value={`dev:${d.id}`}>{d.data.name}{d.data.showOn === 'rack' ? ' (rack)' : ''}</option>)}</optgroup>
    </select>
  );

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement | null)?.blur(); onClose(); } }}>
      <div ref={dialogBox} className="flex max-h-[92vh] w-[min(1000px,97vw)] flex-col rounded-lg bg-white shadow-xl" role="dialog" aria-modal="true" aria-label="Compliance">
        <div className="flex items-center border-b border-gray-200 px-4 py-2">
          <h2 className="text-base font-semibold text-gray-800">Compliance scope</h2>
          <span className="ml-3 text-xs text-gray-500">Which networks hold the regulated data, and how it flows. Drawn on the Logical network page, checked by Check Diagram, listed in the PDF report.</span>
          <button className="ml-auto rounded px-2 text-lg text-gray-500 hover:bg-gray-100" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4 text-sm">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">Framework
              <select className="rounded border border-gray-300 px-1.5 py-1" value={c?.framework ?? ''} aria-label="Framework"
                onChange={async (e) => {
                  if (e.target.value) { setC({ framework: e.target.value as Framework }); return; }
                  // "None" throws the data flows away: ask first.
                  const n = flows.length;
                  if (n && !(await ask(`Turn compliance off for ${project.name}? Its ${n} data flow${n === 1 ? '' : 's'} will be deleted. The networks keep their scope marks.`, { ok: 'Turn off and delete', danger: true }))) { force((x) => x + 1); return; }
                  setC(null);
                }}>
                <option value="">None (no compliance view)</option>
                {(Object.keys(FRAMEWORKS) as Framework[]).map((k) => <option key={k} value={k}>{FRAMEWORKS[k].label}{k !== 'custom' ? `: ${FRAMEWORKS[k].scope}` : ''}</option>)}
              </select>
            </label>
            {c?.framework === 'custom' && (
              <label className="flex items-center gap-2">Scope name
                <input className="rounded border border-gray-300 px-1.5 py-1" value={c.name ?? ''} placeholder="e.g. PII systems" onFocus={armSnapshot} onChange={(e) => updateProject({ compliance: { ...c, name: e.target.value } })} />
              </label>
            )}
          </div>
          {c ? (
            <>
              <h3 className="mb-1 text-[13px] font-semibold text-gray-800">Networks</h3>
              {vlans.length ? (
                <table className="mb-5 w-full text-sm">
                  <thead><tr className="border-b border-gray-300 text-left text-xs text-gray-500"><th className="py-1">VLAN</th><th>Name</th><th>Subnet</th><th>Scope</th></tr></thead>
                  <tbody>
                    {vlans.map((v) => (
                      <tr key={v.id} className="border-b border-gray-100">
                        <td className="py-1 font-mono">{v.vlan}</td><td>{v.name}</td><td className="font-mono text-xs">{v.subnet}</td>
                        <td className="py-0.5">
                          <select className="rounded border border-gray-300 px-1 py-0.5 text-xs" value={v.scope ?? ''} aria-label={`Scope of VLAN ${v.vlan}`} style={v.scope ? { color: SCOPE_STYLE[v.scope].color, fontWeight: 600 } : undefined}
                            onChange={(e) => setScope(v, (e.target.value || undefined) as Scope | undefined)}>
                            <option value="">Not assessed</option>
                            <option value="in">In scope ({FRAMEWORKS[c.framework].scope})</option>
                            <option value="connected">Connected to scope</option>
                            <option value="out">Out of scope</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="mb-5 text-xs text-gray-500">Add the client&apos;s VLANs and subnets in Data → IP Plan first.</p>}

              <div className="mb-1 flex items-center">
                <h3 className="text-[13px] font-semibold text-gray-800">Data flows</h3>
                <button className="ml-auto rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700" onClick={() => setFlows([...flows, { id: uid(), name: `Flow ${flows.length + 1}`, from: '', to: '', encrypted: true }])}>Add a flow</button>
              </div>
              <p className="mb-2 text-xs text-gray-500">How the regulated data moves, e.g. card data from the POS VLAN to the payment processor over TLS. Numbered arrows on the Logical network page.</p>
              {flows.length > 0 && (
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-gray-300 text-left text-xs text-gray-500"><th className="w-6">#</th><th>Name</th><th>From</th><th>To</th><th>Protocol</th><th>Encrypted</th><th>Notes</th><th className="w-6" /></tr></thead>
                  <tbody>
                    {flows.map((f, i) => (
                      <tr key={f.id} className="border-b border-gray-100 align-middle">
                        <td className="py-1 text-xs font-bold text-violet-700">{i + 1}</td>
                        <td className="pr-1"><input className="w-full rounded border border-gray-200 px-1 py-0.5 text-xs" value={f.name} aria-label={`Name of flow ${i + 1}`} onFocus={armSnapshot} onChange={(e) => updateProject({ compliance: { ...c, flows: flows.map((x) => (x.id === f.id ? { ...x, name: e.target.value } : x)) } })} /></td>
                        <td className="pr-1">{endSelect(f, 'from')}</td>
                        <td className="pr-1">{endSelect(f, 'to')}</td>
                        <td className="pr-1"><input className="w-24 rounded border border-gray-200 px-1 py-0.5 font-mono text-xs" value={f.protocol ?? ''} placeholder="TLS 1.2" aria-label={`Protocol of flow ${i + 1}`} onFocus={armSnapshot} onChange={(e) => updateProject({ compliance: { ...c, flows: flows.map((x) => (x.id === f.id ? { ...x, protocol: e.target.value } : x)) } })} /></td>
                        <td><input type="checkbox" checked={f.encrypted !== false} aria-label={`Flow ${i + 1} encrypted`} onChange={(e) => editFlow(f.id, { encrypted: e.target.checked })} /></td>
                        <td className="pr-1"><input className="w-full min-w-[8rem] rounded border border-gray-200 px-1 py-0.5 text-xs" value={f.notes ?? ''} placeholder="e.g. tokenized at the POS" aria-label={`Notes of flow ${i + 1}`} onFocus={armSnapshot} onChange={(e) => updateProject({ compliance: { ...c, flows: flows.map((x) => (x.id === f.id ? { ...x, notes: e.target.value || undefined } : x)) } })} /></td>
                        <td><button className="rounded px-1 text-gray-400 hover:text-red-600" onClick={() => setFlows(flows.filter((x) => x.id !== f.id))} aria-label={`Remove flow ${i + 1}`}>✕</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ) : <p className="text-xs text-gray-500">Pick the framework the client is assessed against to mark networks in or out of scope and record the data flows.</p>}
        </div>
      </div>
    </div>
  );
}
