'use client';

/*
 * Data → Excel Data → Import from switch output: paste what the switch's console printed (CDP / LLDP neighbours, the
 * MAC address table, the ARP table), say which switch it came from, and the cables (and the devices the drawing
 * doesn't have yet) are added through the cable schedule preview. Nothing connects to the switch.
 */
import { useMemo, useRef, useState } from 'react';
import { allDevices } from '@/lib/project';
import { findLocal, parseSwitchOutput, switchRows } from '@/lib/switchImport';
import { useEscape } from '@/lib/useEscape';
import { notify } from './MessageHost';
import { useCurrentProject } from '@/store/useDiagramStore';
import { CableImportDialog } from './CableImportDialog';

const COMMANDS = [
  ['Cisco (IOS, Nexus)', 'show cdp neighbors · show lldp neighbors (or … detail) · show mac address-table · show ip arp'],
  ['Cisco small business', 'show lldp neighbors · show mac address-table · show arp'],
  ['Aruba / HPE', 'show lldp info remote-device (or … <port>) · show mac-address · show arp'],
  ['Aruba CX', 'show lldp neighbor-info (or … <port>) · show mac-address-table · show arp'],
  ['HPE Comware', 'display lldp neighbor-information (list) · display mac-address · display arp'],
  ['Juniper', 'show lldp neighbors (or … interface <port>) · show ethernet-switching table · show arp no-resolve'],
  ['Dell', 'show lldp neighbors (OS10) · show lldp remote-device all (OS6) · show mac address-table · show arp'],
  ['UniFi / Netgear', 'show lldp remote-device all · show mac-addr-table · show arp'],
  ['Extreme', 'show lldp neighbors · show fdb · show iparp'],
  ['FortiSwitch', 'get switch lldp neighbors-summary · diagnose switch mac-address list'],
  ['MikroTik', '/ip neighbor print · /interface bridge host print · /ip arp print'],
  ['Windows / Linux', 'arp -a · ip neigh (to add IPs to the MAC table)'],
];

export function SwitchOutputDialog({ onClose }: { onClose: () => void }) {
  const project = useCurrentProject();
  const [text, setText] = useState('');
  // The switch chosen by hand, for the output of the switch it was chosen for (another paste resets it).
  const [pick, setPick] = useState<{ host?: string; name: string } | null>(null);
  const [next, setNext] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEscape(next ? () => {} : onClose);
  const parsed = useMemo(() => parseSwitchOutput(text), [text]);
  const devices = useMemo(() => allDevices(project).filter((d) => d.data.name?.trim()).sort((a, b) => a.data.name.localeCompare(b.data.name)), [project]);
  // The switch: as chosen, else the drawn device the prompt names, else a new one by the prompt's name.
  const auto = findLocal(project, parsed.hostname)?.data.name ?? parsed.hostname ?? '';
  const local = pick && pick.host === parsed.hostname ? pick.name : null;
  const setLocal = (name: string | null) => setPick(name === null ? null : { host: parsed.hostname, name });
  const from = local ?? auto;
  const rows = useMemo(() => (from ? switchRows(project, parsed, from) : null), [project, parsed, from]);
  const count = rows?.table.rows.length ?? 0;
  const isNew = !!from && !devices.some((d) => d.data.name === from);

  if (next && rows) {
    const note = rows.busyPorts.length
      ? `Left out (several devices behind one port: an uplink, or a phone with a PC): ${rows.busyPorts.join(', ')}.`
      : undefined;
    return <CableImportDialog fileName={`Output of ${from}`} table={rows.table} title="Import from switch output" note={note} fromSwitch onClose={onClose} />;
  }

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex h-[620px] max-h-full w-[880px] max-w-full flex-col rounded-lg bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label="Import from switch output">
        <header className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5">
          <div>
            <h2 className="font-semibold text-gray-900">Import from switch output</h2>
            <p className="text-xs text-gray-500">Paste what the switch printed: its neighbours become cables, and each port with one device behind it is matched by MAC or IP. Nothing connects to the switch.</p>
          </div>
          <button className="text-xl leading-none text-gray-400 hover:text-gray-700" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="flex min-h-0 flex-1 gap-3 p-3">
          <div className="flex min-w-0 flex-1 flex-col">
            <textarea
              className="min-h-0 flex-1 resize-none rounded border border-gray-300 p-2 font-mono text-[11px] leading-snug"
              placeholder={'IDF1-SW#show cdp neighbors\nDevice ID        Local Intrfce     Holdtme    Capability  Platform  Port ID\nCore-SW          Gig 1/1/1         155             R S I  WS-C3850  Ten 1/0/12\n…\n\nPaste one or several outputs, one after another.'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Switch output"
              spellCheck={false}
            />
            <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
              <button className="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onClick={() => fileRef.current?.click()}>Open a text file…</button>
              <span>or a saved terminal log (.txt, .log)</span>
              <input ref={fileRef} type="file" hidden accept=".txt,.log,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; if (f.size >= 20e6) { notify(`${f.name} is too large (${Math.round(f.size / 1e6)} MB): paste only the commands' output.`); return; } setText(await f.text()); setLocal(null); }} />
            </div>
          </div>
          <div className="w-72 shrink-0 overflow-y-auto text-sm">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">This output is from</h3>
            <select className="mb-1 w-full rounded border border-gray-300 px-1 py-1 text-xs" value={from} onChange={(e) => setLocal(e.target.value)} aria-label="Switch the output is from">
              <option value="">(choose the switch)</option>
              {isNew && <option value={from}>{from} (new: not on the drawing)</option>}
              {devices.map((d) => <option key={d.id} value={d.data.name}>{d.data.name}</option>)}
            </select>
            {isNew && <p className="mb-2 text-xs text-amber-700">No device on the drawing is called “{from}”. It will be added, or pick the switch above.</p>}
            <h3 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Found</h3>
            {text.trim() ? (
              <ul className="mb-2 space-y-0.5 text-xs text-gray-700">
                <li>{parsed.found.length ? parsed.found.join(', ') : <span className="text-amber-700">Nothing recognised yet. Include the header line of each table.</span>}</li>
                {parsed.neighbors.length > 0 && <li>{parsed.neighbors.length} neighbour{parsed.neighbors.length === 1 ? '' : 's'}</li>}
                {parsed.macs.length > 0 && <li>{parsed.macs.length} MAC address{parsed.macs.length === 1 ? '' : 'es'}{parsed.arps.length ? `, ${parsed.arps.length} with an IP from ARP` : ''}</li>}
                {from && <li><b>{count}</b> cable{count === 1 ? '' : 's'} to check next</li>}
              </ul>
            ) : <p className="mb-2 text-xs text-gray-500">Nothing pasted yet.</p>}
            <h3 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Commands to run</h3>
            <dl className="space-y-1 text-xs">
              {COMMANDS.map(([k, v]) => <div key={k}><dt className="font-medium text-gray-700">{k}</dt><dd className="font-mono text-[10.5px] text-gray-500">{v}</dd></div>)}
            </dl>
          </div>
        </div>
        <footer className="flex justify-end gap-2 border-t border-gray-200 px-4 py-2.5">
          <button className="rounded px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100" onClick={onClose}>Cancel</button>
          <button className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50" disabled={!from || !count} onClick={() => setNext(true)}>
            Next: check {count} cable{count === 1 ? '' : 's'}
          </button>
        </footer>
      </div>
    </div>
  );
}
