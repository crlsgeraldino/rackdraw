'use client';

/*
 * Data → Contacts & Access: the people to call at the client (and after hours), and how a technician gets in and
 * finds the equipment. Printed in the Word report and the PDF report's cover sheet. Where codes are kept, never
 * the codes themselves.
 */
import { useState } from 'react';
import { ACCESS_FIELDS, CONTACT_HEADER, newContact, type Contact, type SiteAccess } from '@/lib/clientInfo';
import { csvOf } from '@/lib/csv';
import { downloadBlob, reportAccessLines, reportContacts, safeName } from '@/lib/export';
import { useEscape } from '@/lib/useEscape';
import { useDialogFocus } from '@/lib/useDialogFocus';
import { useCurrentProject, useDiagram } from '@/store/useDiagramStore';
import { ask } from './MessageHost';

const box = 'w-full rounded border border-gray-300 px-1.5 py-1 text-sm outline-none focus:border-blue-500';

/** Saved when the user leaves the box (or presses Enter); Esc puts the old text back. */
function Draft({ value, onSave, label, placeholder, area, type }: { value?: string; onSave: (v: string) => void; label: string; placeholder?: string; area?: boolean; type?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const common = {
    'aria-label': label, placeholder, className: box, value: draft ?? value ?? '',
    onBlur: () => { if (draft !== null && draft !== (value ?? '')) onSave(draft); setDraft(null); },
  };
  return area
    ? <textarea rows={2} {...common} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && draft !== null) { e.preventDefault(); setDraft(null); } }} />
    : <input type={type ?? 'text'} {...common} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape' && draft !== null) { e.preventDefault(); setDraft(null); } }} />;
}

export function ContactsDialog({ onClose }: { onClose: () => void }) {
  const project = useCurrentProject();
  const updateProject = useDiagram((s) => s.updateProject);
  useEscape(onClose);
  const dialogBox = useDialogFocus<HTMLDivElement>();
  const contacts = project.contacts ?? [];
  const access = project.access ?? {};
  // One undo step per saved change (a box left, a contact added or deleted).
  const saveContacts = (list: Contact[]) => { useDiagram.getState().snapshot(); updateProject({ contacts: list.length ? list : undefined }); };
  const removeContact = async (c: Contact) => {
    if ((c.name.trim() || c.phone || c.email) && !(await ask(`Delete the contact "${c.name.trim() || c.phone || c.email}"? You can undo this with Ctrl+Z.`))) return;
    saveContacts(contacts.filter((x) => x.id !== c.id));
  };
  const setContact = (id: string, patch: Partial<Contact>) => saveContacts(contacts.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const setAccess = (key: keyof SiteAccess, v: string) => {
    const next: SiteAccess = { ...access, [key]: v.trim() ? v : undefined };
    useDiagram.getState().snapshot();
    updateProject({ access: Object.values(next).some(Boolean) ? next : undefined });
  };
  const csv = () => {
    // Alarm and lockbox codes are taken out (lib/redact.ts), as in the reports: the file may be shared.
    const rows = [CONTACT_HEADER, ...reportContacts(project), [], ['Site access', ''], ...reportAccessLines(project)];
    downloadBlob(`${safeName(project.name)}-contacts.csv`, new Blob(['\ufeff' + csvOf(rows)], { type: 'text/csv;charset=utf-8' }));
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement | null)?.blur(); onClose(); } }}>
      <div ref={dialogBox} className="flex max-h-[92vh] w-[min(1000px,96vw)] flex-col rounded-lg bg-white shadow-xl" role="dialog" aria-modal="true" aria-label="Contacts and site access">
        <div className="flex items-center border-b border-gray-200 px-4 py-2">
          <h2 className="text-base font-semibold text-gray-800">Contacts &amp; site access</h2>
          <span className="ml-3 text-xs text-gray-500">Printed in the PDF and Word reports.</span>
          <button className="ml-auto mr-2 rounded-md border border-slate-300 px-2.5 py-1 text-sm hover:bg-slate-50" onClick={csv}>CSV</button>
          <button className="rounded px-2 text-lg text-gray-500 hover:bg-gray-100" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <div className="mb-2 flex items-center">
            <h3 className="text-sm font-semibold text-gray-700">People to call</h3>
            <button className="ml-auto rounded-md bg-blue-600 px-2.5 py-1 text-sm font-medium text-white hover:bg-blue-700" onClick={() => saveContacts([...contacts, { ...newContact(), name: contacts.length ? '' : project.contact?.trim() ?? '' }])}>+ Contact</button>
          </div>
          {contacts.length ? (
            <table className="w-full table-fixed text-sm">
              <colgroup><col className="w-40" /><col className="w-36" /><col className="w-36" /><col className="w-52" /><col className="w-16" /><col /><col className="w-8" /></colgroup>
              <thead><tr className="text-left text-xs text-gray-500">{['Name', 'Role', 'Phone', 'Email', 'After hours', 'Notes', ''].map((h, i) => <th key={i} className="pb-1 pr-1 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id} className="align-top">
                    <td className="pb-1 pr-1"><Draft label="Name" value={c.name} placeholder="Jane Smith" onSave={(v) => setContact(c.id, { name: v })} /></td>
                    <td className="pb-1 pr-1"><Draft label="Role" value={c.role} placeholder="Office manager" onSave={(v) => setContact(c.id, { role: v || undefined })} /></td>
                    <td className="pb-1 pr-1"><Draft label="Phone" type="tel" value={c.phone} placeholder="555-0100" onSave={(v) => setContact(c.id, { phone: v || undefined })} /></td>
                    <td className="pb-1 pr-1"><Draft label="Email" type="email" value={c.email} placeholder="jane@acme.com" onSave={(v) => setContact(c.id, { email: v || undefined })} /></td>
                    <td className="pb-1 pr-1 pt-1.5 text-center"><input type="checkbox" aria-label="Call after hours" checked={!!c.afterHours} onChange={(e) => setContact(c.id, { afterHours: e.target.checked || undefined })} /></td>
                    <td className="pb-1 pr-1"><Draft label="Notes" value={c.notes} placeholder="Approves purchases over $500" onSave={(v) => setContact(c.id, { notes: v || undefined })} /></td>
                    <td className="pb-1 pt-1"><button className="rounded px-1 text-gray-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${c.name || 'contact'}`} onClick={() => void removeContact(c)}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-gray-500">No contacts yet. Add who approves work, who lets you in, and who to call after hours.</p>}

          <h3 className="mb-2 mt-6 text-sm font-semibold text-gray-700">Getting in and finding the equipment</h3>
          <div className="grid grid-cols-[9rem_1fr] items-start gap-x-3 gap-y-1.5">
            {ACCESS_FIELDS.map((f) => (
              <label key={f.key} className="contents">
                <span className="pt-1.5 text-xs text-gray-600">{f.label}</span>
                <Draft label={f.label} value={access[f.key]} placeholder={f.placeholder} area={f.key === 'notes'} onSave={(v) => setAccess(f.key, v)} />
              </label>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-gray-400">Write where door and alarm codes are kept (your password vault, the office manager), not the codes: the reports and the drawing may be shared with contractors.</p>
        </div>
      </div>
    </div>
  );
}
