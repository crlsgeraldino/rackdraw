'use client';

import { notify } from '@/components/MessageHost';
import { get as idbGet, set as idbSet } from 'idb-keyval';
import { useEffect, useRef, useState } from 'react';
import { readTable, type Table } from '@/lib/dataImport';
import { exportDeviceList } from '@/lib/export';
import { useEscape } from '@/lib/useEscape';
import { useCurrentProject } from '@/store/useDiagramStore';
import { DataImportDialog } from './DataImportDialog';
import { CableImportDialog } from './CableImportDialog';
import { SwitchOutputDialog } from './SwitchOutputDialog';
import { Big } from './ribbon/parts';

type Handle = { getFile: () => Promise<File>; queryPermission?: (o: object) => Promise<string>; requestPermission?: (o: object) => Promise<string> };
type Picker = (o: object) => Promise<Handle[]>;

const handleKey = (projectId: string) => `netcraft-link:${projectId}`;
const pickerTypes = [{ description: 'Spreadsheets', accept: { 'text/csv': ['.csv'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }];

/**
 * Toolbar "Data" menu. Where the browser supports it (Edge/Chrome), the picked file's handle is remembered so
 * Refresh re-reads the same file after you edit it; otherwise Refresh asks for the file again.
 */
export function DataMenu() {
  const project = useCurrentProject();
  const [open, setOpen] = useState(false);
  const [switchOut, setSwitchOut] = useState(false);
  const [dialog, setDialog] = useState<{ fileName: string; table: Table; refresh: boolean; cables?: boolean } | null>(null);
  const forCables = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const refreshing = useRef(false);
  const picker = typeof window !== 'undefined' ? (window as unknown as { showOpenFilePicker?: Picker }).showOpenFilePicker : undefined;

  const load = async (file: File, refresh: boolean) => {
    try {
      setDialog({ fileName: file.name, table: await readTable(file), refresh, cables: forCables.current });
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const pick = async (refresh: boolean, cables = false) => {
    setOpen(false);
    forCables.current = cables;
    if (picker) {
      try {
        const [h] = await picker({ types: pickerTypes, multiple: false });
        // Only a device list is the linked file (that Refresh reopens); a cable schedule is a one-off import.
        if (!cables) await idbSet(handleKey(project.id), h).catch(() => {});
        await load(await h.getFile(), refresh);
      } catch {
        // cancelled
      }
    } else {
      refreshing.current = refresh;
      inputRef.current?.click();
    }
  };

  const refresh = async () => {
    setOpen(false);
    forCables.current = false;
    const h = await idbGet<Handle>(handleKey(project.id)).catch(() => undefined);
    if (h) {
      try {
        const ok = (await h.queryPermission?.({ mode: 'read' })) === 'granted' || (await h.requestPermission?.({ mode: 'read' })) === 'granted';
        if (ok) return load(await h.getFile(), true);
      } catch {
        // file moved or permission refused: fall back to asking
      }
    }
    notify(`Pick "${project.dataLink?.fileName}" again (the browser can't reopen it on its own).`);
    pick(true);
  };

  // A menu: Escape closes it (focus back on its button), the arrow keys move through it, a click elsewhere closes it.
  const wrap = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); wrap.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus(); };
  useEscape(close, open);
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);
  const arrows = (e: React.KeyboardEvent) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
    if (go === null || !items.length) return;
    e.preventDefault();
    items[(go + items.length) % items.length].focus();
  };

  return (
    <div className="relative" ref={wrap}>
      <Big icon="excel" label="Excel Data" caret active={open} onClick={() => setOpen((o) => !o)} title="Link a spreadsheet: import a device list (and refresh it), import a cable schedule or a switch's output, or export the device list to edit in Excel" />
      {open && (
        <div ref={menuRef} role="menu" aria-label="Excel Data" onKeyDown={arrows} className="absolute left-0 top-full z-50 mt-1 w-72 rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-xl ring-1 ring-black/5" onMouseLeave={() => setOpen(false)}>
          <button role="menuitem" className="block w-full px-3 py-1.5 text-left hover:bg-gray-50 focus:bg-gray-50 focus:outline-none" onClick={() => pick(false)}>
            Import from Excel / CSV… <span className="block text-xs text-gray-400">Update devices from a spreadsheet</span>
          </button>
          <button role="menuitem" className="block w-full px-3 py-1.5 text-left hover:bg-gray-50 focus:bg-gray-50 focus:outline-none" onClick={() => pick(false, true)}>
            Import cable schedule… <span className="block text-xs text-gray-400">Cables from a sheet: from device and port, to device and port</span>
          </button>
          <button role="menuitem" className="block w-full px-3 py-1.5 text-left hover:bg-gray-50 focus:bg-gray-50 focus:outline-none" onClick={() => { setOpen(false); setSwitchOut(true); }}>
            Import from switch output… <span className="block text-xs text-gray-400">Paste CDP / LLDP neighbours, MAC and ARP tables</span>
          </button>
          {project.dataLink && (
            <button role="menuitem" className="block w-full px-3 py-1.5 text-left hover:bg-gray-50 focus:bg-gray-50 focus:outline-none" onClick={refresh}>
              Refresh from “{project.dataLink.fileName}”
              <span className="block text-xs text-gray-400">Last applied {new Date(project.dataLink.lastApplied).toLocaleString()}</span>
            </button>
          )}
          <button role="menuitem" className="block w-full px-3 py-1.5 text-left hover:bg-gray-50 focus:bg-gray-50 focus:outline-none" onClick={() => { setOpen(false); exportDeviceList(project); }}>
            Export device list (Excel) <span className="block text-xs text-gray-400">Edit in Excel, then import it back</span>
          </button>
          <button role="menuitem" className="block w-full px-3 py-1.5 text-left hover:bg-gray-50 focus:bg-gray-50 focus:outline-none" onClick={() => { setOpen(false); exportDeviceList(project, 'csv'); }}>
            Export device list (CSV) <span className="block text-xs text-gray-400">For other tools (Excel may change serials and asset tags)</span>
          </button>
        </div>
      )}
      <input ref={inputRef} type="file" hidden accept=".csv,.xlsx,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f, refreshing.current); e.target.value = ''; }} />
      {switchOut && <SwitchOutputDialog onClose={() => setSwitchOut(false)} />}
      {dialog?.cables && <CableImportDialog key={`c:${dialog.fileName}:${dialog.table.rows.length}`} fileName={dialog.fileName} table={dialog.table} onClose={() => setDialog(null)} />}
      {dialog && !dialog.cables && (
        <DataImportDialog
          key={`${dialog.fileName}:${dialog.table.rows.length}`}
          fileName={dialog.fileName}
          table={dialog.table}
          link={dialog.refresh ? project.dataLink : undefined}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
