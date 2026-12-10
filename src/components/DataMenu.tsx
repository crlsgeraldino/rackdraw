'use client';

import { notify } from '@/components/MessageHost';
import { get as idbGet, set as idbSet } from 'idb-keyval';
import { useRef, useState } from 'react';
import { readTable, type Table } from '@/lib/dataImport';
import { exportDeviceList } from '@/lib/export';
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

  return (
    <div className="relative">
      <Big icon="excel" label="Excel Data" caret active={open} onClick={() => setOpen((o) => !o)} title="Link a spreadsheet: import a device list (and refresh it), import a cable schedule or a switch's output, or export the device list to edit in Excel" />
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-xl ring-1 ring-black/5" onMouseLeave={() => setOpen(false)}>
          <button className="block w-full px-3 py-1.5 text-left hover:bg-gray-50" onClick={() => pick(false)}>
            Import from Excel / CSV… <span className="block text-xs text-gray-400">Update devices from a spreadsheet</span>
          </button>
          <button className="block w-full px-3 py-1.5 text-left hover:bg-gray-50" onClick={() => pick(false, true)}>
            Import cable schedule… <span className="block text-xs text-gray-400">Cables from a sheet: from device and port, to device and port</span>
          </button>
          <button className="block w-full px-3 py-1.5 text-left hover:bg-gray-50" onClick={() => { setOpen(false); setSwitchOut(true); }}>
            Import from switch output… <span className="block text-xs text-gray-400">Paste CDP / LLDP neighbours, MAC and ARP tables</span>
          </button>
          {project.dataLink && (
            <button className="block w-full px-3 py-1.5 text-left hover:bg-gray-50" onClick={refresh}>
              Refresh from “{project.dataLink.fileName}”
              <span className="block text-xs text-gray-400">Last applied {new Date(project.dataLink.lastApplied).toLocaleString()}</span>
            </button>
          )}
          <button className="block w-full px-3 py-1.5 text-left hover:bg-gray-50" onClick={() => { setOpen(false); exportDeviceList(project); }}>
            Export device list (CSV) <span className="block text-xs text-gray-400">Edit in Excel, then import it back</span>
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
