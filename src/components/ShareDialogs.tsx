'use client';

/*
 * File → Contractor copy (lib/redact.ts) and File → Export for IT Glue (lib/itglue.ts).
 */
import { useMemo, useState } from 'react';
import { notify } from '@/components/MessageHost';
import { downloadBlob, safeName } from '@/lib/export';
import { itGlueRows, itGlueZip, type ITGlueOptions } from '@/lib/itglue';
import { DEFAULT_REDACT, REDACT_OPTIONS, redactProject, type RedactOptions } from '@/lib/redact';
import { useEscape } from '@/lib/useEscape';
import { useDialogFocus } from '@/lib/useDialogFocus';
import { getStencil, useCurrentProject, useDiagram } from '@/store/useDiagramStore';

function Shell({ title, sub, onClose, children, footer }: { title: string; sub: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  useEscape(onClose);
  const box = useDialogFocus<HTMLDivElement>();
  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement | null)?.blur(); onClose(); } }}>
      <div ref={box} className="flex max-h-full w-[620px] max-w-full flex-col rounded-lg bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label={title}>
        <header className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5">
          <div>
            <h2 className="font-semibold text-gray-900">{title}</h2>
            <p className="text-xs text-gray-500">{sub}</p>
          </div>
          <button className="text-xl leading-none text-gray-400 hover:text-gray-700" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">{children}</div>
        <footer className="flex justify-end gap-2 border-t border-gray-200 px-4 py-2.5">{footer}</footer>
      </div>
    </div>
  );
}

export function ContractorCopyDialog({ onClose, onDone }: { onClose: () => void; onDone?: () => void }) {
  const project = useCurrentProject();
  const [o, setO] = useState<RedactOptions>(DEFAULT_REDACT);
  // A copy of a copy is named after the client, not "(contractor copy) (contractor copy)"; a second copy gets a number,
  // so the client list doesn't show two of the same name.
  const projects = useDiagram((s) => s.projects);
  const copyName = useMemo(() => {
    const base = project.name.replace(/\s*\(contractor copy(?: \d+)?\)$/, '');
    const taken = new Set(Object.values(projects).map((x) => x.name));
    let name = `${base} (contractor copy)`;
    for (let n = 2; taken.has(name); n++) name = `${base} (contractor copy ${n})`;
    return name;
  }, [project.name, projects]);
  const make = () => {
    const copy = redactProject(project, o, copyName);
    useDiagram.getState().importProject(copy);
    onClose();
    onDone?.();
    notify(`Made "${copy.name}" and opened it. Export from it (PDF, Word, Visio, web page) or save it as a .rackdraw file to send.\n\nThe original client is unchanged: switch back to it from the client list. Undo starts afresh in the copy.`);
  };
  return (
    <Shell
      title="Contractor copy"
      sub="A copy of this client for a cabling contractor, a subcontractor or a prospect: the drawings, racks and cables, without what they don't need to see."
      onClose={onClose}
      footer={<>
        <button className="rounded px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100" onClick={onClose}>Cancel</button>
        <button className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700" onClick={make}>Make the copy</button>
      </>}
    >
      <p className="mb-3 text-xs text-gray-600">Take out:</p>
      {REDACT_OPTIONS.map((f) => (
        <label key={f.key} className="mb-2 flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={o[f.key]} onChange={(e) => setO({ ...o, [f.key]: e.target.checked })} />
          <span><span className="font-medium text-gray-900">{f.label}</span><span className="block text-xs text-gray-500">{f.sub}</span></span>
        </label>
      ))}
      <p className="mt-3 rounded bg-gray-50 p-2 text-xs text-gray-600">The copy is a new client named “{copyName}”. Text typed anywhere (shapes, notes, tables, names) loses addresses, emails, phone numbers, passwords and codes written after their label, labelled serials and circuit IDs, and the client&apos;s own full names and serials. Check it before sending: a first name on its own, a password with no label in front of it, and text inside pictures and imported PDFs can&apos;t be found.</p>
    </Shell>
  );
}

export function ITGlueDialog({ onClose }: { onClose: () => void }) {
  const project = useCurrentProject();
  const [o, setO] = useState<ITGlueOptions>({ organization: project.name, endpoints: true, retired: false });
  const x = useMemo(() => itGlueRows(project, getStencil, o), [project, o]);
  const save = () => {
    if (!o.organization.trim()) return notify('Type the organization\'s name as it is in IT Glue.');
    downloadBlob(`${safeName(project.name)} - IT Glue import.zip`, new Blob([itGlueZip(x, o) as BlobPart], { type: 'application/zip' }));
  };
  const s = x.skipped;
  return (
    <Shell
      title="Export for IT Glue"
      sub="The client's equipment, contacts and site as IT Glue's import files (configurations, contacts, locations), in one .zip with how to import them."
      onClose={onClose}
      footer={<>
        <button className="rounded px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100" onClick={onClose}>Cancel</button>
        <button className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50" disabled={!o.organization.trim()} onClick={save}>Save .zip</button>
      </>}
    >
      <label className="mb-3 block">
        <span className="text-xs font-medium text-gray-700">Organization name in IT Glue (exactly as it is there)</span>
        <input className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1" value={o.organization} onChange={(e) => setO({ ...o, organization: e.target.value })} aria-label="Organization name in IT Glue" />
      </label>
      <label className="mb-1.5 flex items-center gap-2 text-xs text-gray-700"><input type="checkbox" checked={o.endpoints} onChange={(e) => setO({ ...o, endpoints: e.target.checked })} /> PCs, laptops, phones, printers and cameras too (not only the network and servers)</label>
      <label className="mb-3 flex items-center gap-2 text-xs text-gray-700"><input type="checkbox" checked={o.retired} onChange={(e) => setO({ ...o, retired: e.target.checked })} /> Retired equipment (as status Retired)</label>
      <ul className="mb-3 space-y-0.5 rounded bg-gray-50 p-2 text-xs text-gray-700">
        <li><b>{x.configurations.length}</b> configuration{x.configurations.length === 1 ? '' : 's'}: name, type, status, IP, gateway (from the IP plan), MAC, serial, asset tag, make and model, rack position, dates, notes and your own fields</li>
        <li><b>{x.contacts.length}</b> contact{x.contacts.length === 1 ? '' : 's'}</li>
        <li><b>1</b> location: {x.locations[0][1]}{x.locations[0][3] ? `, ${x.locations[0][3]}` : ''}, with the site access notes</li>
        {(s.passive + s.endpoints + s.retired + s.unnamed + s.rackPdus + s.contacts) > 0 && <li className="text-gray-500">Left out: {[s.passive && `${s.passive} patch panels, jacks and accessories`, s.endpoints && `${s.endpoints} end devices`, s.retired && `${s.retired} retired`, s.unnamed && `${s.unnamed} without a name`, s.rackPdus && `${s.rackPdus} rack PDU${s.rackPdus === 1 ? '' : 's'} drawn only in the rack`, s.contacts && `${s.contacts} contact${s.contacts === 1 ? '' : 's'} without a name`].filter(Boolean).join(', ')}</li>}
      </ul>
      <p className="text-xs text-gray-500">In IT Glue: Account → Import, locations first, then contacts, then configurations. Imports there can&apos;t be undone, so try a test organization first if unsure. Passwords are never exported: RackDraw doesn&apos;t store them, and one typed into a note after its label is taken out.</p>
    </Shell>
  );
}
