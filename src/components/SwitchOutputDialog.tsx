'use client';

/*
 * Data → Excel Data → Import from switch output: paste what the switch's console printed (CDP / LLDP neighbours, the
 * MAC address table, the ARP table), say which switch it came from, and the cables (and the devices the drawing
 * doesn't have yet) are added through the cable schedule preview. Nothing connects to the switch.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { allDevices } from '@/lib/project';
import { findLocal, parseSwitchOutput, splitByHost, switchRows } from '@/lib/switchImport';
import { useEscape } from '@/lib/useEscape';
import { useDialogFocus } from '@/lib/useDialogFocus';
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
  // The switch chosen by hand for each switch the paste names (by its prompt; '' when no prompt names one).
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [next, setNext] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEscape(next ? () => {} : onClose);
  const box = useDialogFocus<HTMLDivElement>(!next);
  // A long terminal log is read after typing settles, not on every keystroke.
  // Read once typing pauses: a long log (megabytes from a terminal) is parsed after the keys, not on each one.
  const [deferred, setDeferred] = useState(text);
  useEffect(() => {
    if (text.length < 200_000) { setDeferred(text); return; }
    const t = window.setTimeout(() => setDeferred(text), 600);
    return () => window.clearTimeout(t);
  }, [text]);
  const parsed = useMemo(() => parseSwitchOutput(deferred), [deferred]);
  const groups = useMemo(() => splitByHost(parsed), [parsed]);
  const devices = useMemo(() => allDevices(project).filter((d) => d.data.name?.trim()).sort((a, b) => a.data.name.localeCompare(b.data.name)), [project]);
  // Each switch: as chosen, else the drawn device its prompt names, else a new one by the prompt's name.
  const switches = groups.map((g) => {
    const key = g.hostname ?? '';
    const auto = findLocal(project, g.hostname)?.data.name ?? g.hostname ?? '';
    const from = picks[key] ?? auto;
    return { key, g, from, isNew: !!from && !devices.some((d) => d.data.name === from) };
  });
  const setLocal = (key: string, name: string) => setPicks((x) => ({ ...x, [key]: name }));
  const rows = useMemo(() => {
    const parts = switches.filter((x) => x.from).map((x) => switchRows(project, x.g, x.from));
    if (!parts.length) return null;
    return { table: { headers: parts[0].table.headers, rows: parts.flatMap((x) => x.table.rows) }, busyPorts: parts.flatMap((x, i) => x.busyPorts.map((b) => (switches.length > 1 ? `${switches.filter((y) => y.from)[i].from} ${b}` : b))) };
  }, [project, switches.map((x) => `${x.key}=${x.from}`).join('|'), groups]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = rows?.table.rows.length ?? 0;
  const unknown = switches.filter((x) => !x.from);
  const label = switches.map((x) => x.from).filter(Boolean).join(', ');
  // A file that isn't text (a .pcap, a zip, a Word file): say so instead of finding nothing in it.
  const binary = /\u0000/.test(text.slice(0, 4096)) || (text.length > 200 && (text.slice(0, 4096).match(/[\u0001-\u0008\u000e-\u001f\ufffd]/g)?.length ?? 0) > text.slice(0, 4096).length / 20);

  if (next && rows) {
    const note = rows.busyPorts.length
      ? `Left out (several devices behind one port: an uplink, or a phone with a PC): ${rows.busyPorts.join(', ')}.`
      : undefined;
    return <CableImportDialog fileName={`Output of ${label}`} table={rows.table} title="Import from switch output" note={note} fromSwitch onClose={onClose} />;
  }

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="flex h-[620px] max-h-full w-[880px] max-w-full flex-col rounded-lg bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label="Import from switch output">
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
              <input ref={fileRef} type="file" hidden accept=".txt,.log,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; if (f.size >= 20e6) { notify(`${f.name} is too large (${Math.round(f.size / 1e6)} MB): paste only the commands' output.`); return; } setText(await f.text()); setPicks({}); }} />
            </div>
          </div>
          <div className="w-72 shrink-0 overflow-y-auto text-sm">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{switches.length > 1 ? `This log has ${switches.length} switches` : 'This output is from'}</h3>
            {switches.map((x) => (
              <div key={x.key} className="mb-1">
                {switches.length > 1 && <div className="text-[11px] text-gray-600">Prompt “{x.key}” ({x.g.neighbors.length + x.g.macs.length} entries)</div>}
                <select className="w-full rounded border border-gray-300 px-1 py-1 text-xs" value={x.from} onChange={(e) => setLocal(x.key, e.target.value)} aria-label={switches.length > 1 ? `Switch for prompt ${x.key}` : 'Switch the output is from'}>
                  <option value="">(choose the switch)</option>
                  {x.isNew && <option value={x.from}>{x.from} (new: not on the drawing)</option>}
                  {devices.map((d) => <option key={d.id} value={d.data.name}>{d.data.name}</option>)}
                </select>
                {x.isNew && <p className="mt-0.5 text-xs text-amber-700">No device on the drawing is called “{x.from}”. It will be added, or pick the switch above.</p>}
              </div>
            ))}
            {unknown.length > 0 && switches.length > 1 && <p className="mb-2 text-xs text-amber-700">Choose the switch for each prompt: its rows are left out until then.</p>}
            <h3 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Found</h3>
            {text.trim() ? (
              <ul className="mb-2 space-y-0.5 text-xs text-gray-700">
                <li>{binary ? <span className="text-amber-700">This doesn&apos;t look like text (a capture, an archive or a document?). Save the switch&apos;s output as a .txt or paste it.</span> : parsed.found.length ? parsed.found.join(', ') : <span className="text-amber-700">Nothing recognised yet. Include the header line of each table.</span>}</li>
                {parsed.neighbors.length > 0 && <li>{parsed.neighbors.length} neighbour{parsed.neighbors.length === 1 ? '' : 's'}</li>}
                {parsed.macs.length > 0 && <li>{parsed.macs.length} MAC address{parsed.macs.length === 1 ? '' : 'es'}{parsed.arps.length ? `, ${parsed.arps.length} with an IP from ARP` : ''}</li>}
                {label && <li><b>{count}</b> cable{count === 1 ? '' : 's'} to check next</li>}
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
          <button className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50" disabled={!count} onClick={() => setNext(true)}>
            Next: check {count} cable{count === 1 ? '' : 's'}
          </button>
        </footer>
      </div>
    </div>
  );
}
