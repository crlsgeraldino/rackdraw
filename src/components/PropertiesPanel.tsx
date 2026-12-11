'use client';

import { fixtureDef } from '@/lib/fixtures';
import { cleanCameraView, isCamera, viewOf, type CameraView } from '@/lib/cameraView';
import { PhotoStrip } from './PhotoStrip';
import { ask, notify } from '@/components/MessageHost';
import { linkSpeed, parseSpeed, SPEEDS } from '@/lib/redundancy';
import { currentRevision, newRevision, nextRevision } from '@/lib/docSet';
import type { Revision } from '@/lib/types';
import { openChangeLog, openPortMap } from '@/lib/events';
import { changeTime, deviceHistory } from '@/lib/changeLog';
import { isAccessPoint } from '@/lib/wifi';
import { ApWifiFields, WallMaterialField } from './WifiPlan';
import { CABLE_ROLES, CABLE_TAGS, edgeRole, roleLabel, type CableRole, type CableTag } from '@/lib/cableRole';
import { CIRCUIT_KINDS, daysUntil, LIFE_STATES, stateOf, whenText, type CircuitInfo } from '@/lib/lifecycle';
import { LABOR_TASKS, money, parsePrice } from '@/lib/quote';
import { equipmentKey } from '@/lib/bom';
import { isShelfDevice, rackUnitsOf } from '@/lib/autoRack';
import { usePriceBook } from './usePriceBook';
import { parseMeasureText, parseNumberText } from '@/lib/numberText';
import { subnetUsage } from '@/lib/ipam';
import { pathLength, tracePath } from '@/lib/trace';
import { HeaderFooterEditor } from './HeaderFooterEditor';

import { turnedBox } from '@/lib/rotation';
import { fmtNum, fromUnits, useUnits } from '@/lib/measure';
import { rackLabel } from '@/lib/rack';
import { baseSize } from './nodes';
import { useMemo, useRef, useState } from 'react';
import { loadImageFile } from '@/lib/imageImport';
import { CABLE_STYLES, DEFAULT_INFO_FIELDS, EXTRA_FIELD_SUGGESTIONS, INFO_BOX_FIELDS, type ExtraField, type InfoBoxPorts, type InfoBoxSettings, DEFAULT_LABEL_FIELDS, isDocumented, type PortData, type PortDef, PORT_SPEEDS, POE_CLASSES, PORT_STATUSES, type PortStatus, DEVICE_LABEL_FIELDS, DEVICE_STATUSES, type CableEdge, type DeviceLabelField, type BackdropNode, type CableArrows, type CableData, type CableRoute, type CableType, type DeviceNode, type ShapeData, type ShapeNode, patternOf, type LinePattern, type ExtraLink } from '@/lib/types';
import { allDevices } from '@/lib/project';
import { findStencil, getStencil, useCurrentPage, useCurrentProject, useDiagram, useStencil } from '@/store/useDiagramStore';
import { adviseCable, isPhysical, JACKETS, jacketLabel, rackSpots, type Jacket } from '@/lib/cableAdvice';
import { activePage } from '@/lib/project';
import { PAGE_LINK, resolveLink } from '@/lib/links';
import { ArrangeButtons } from './ArrangeMenu';
import { setPref } from '@/lib/prefs';
import { editStencil } from './ContextMenu';
import { useFollowLink } from './NodeBadges';
import { realLength, SET_SCALE_EVENT } from '@/lib/units';
import type { LengthUnit } from '@/lib/types';
import { insertPdfBackdrop } from '@/lib/insertPdf';

/** A field's undo step, made only if typing in it changes something. */
const armSnapshot = () => useDiagram.getState().armSnapshot();

function Field({ label, value, onChange, mono, area, list, after, type }: { label: string; value?: string; onChange: (v: string) => void; mono?: boolean; area?: boolean; list?: string; after?: React.ReactNode; type?: string }) {
  const cls = `w-full rounded border border-gray-300 px-2 py-1 text-sm outline-none focus:border-blue-500 ${mono ? 'font-mono' : ''}`;
  return (
    <label className="mb-2 block">
      <span className="mb-0.5 flex items-center text-[11px] font-medium text-gray-500">{label}{after && <span className="ml-auto">{after}</span>}</span>
      {area ? (
        <textarea className={cls} aria-label={label} rows={3} value={value ?? ''} onFocus={armSnapshot} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className={cls} aria-label={label} type={type} value={value ?? ''} list={list} onFocus={armSnapshot} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

/** Purchase, warranty and end-of-life dates, with how long is left. */
function LifecycleSection({ node }: { node: DeviceNode }) {
  const update = useDiagram((s) => s.updateNodeData);
  const d = node.data;
  const note = (date?: string) => {
    const days = daysUntil(date);
    if (days === undefined) return null;
    const st = LIFE_STATES.find((x) => x.value === stateOf(days))!;
    return <span className="text-[10px] font-medium" style={{ color: st.color }}>{days < 0 ? `ended ${whenText(days)}` : whenText(days)}</span>;
  };
  const set = (k: 'purchaseDate' | 'warrantyEnd' | 'endOfLife') => (v: string) => update(node.id, { [k]: v || undefined });
  return (
    <Section title="Lifecycle">
      <Field label="Purchased" type="date" value={d.purchaseDate} onChange={set('purchaseDate')} />
      <Field label="Warranty / support ends" type="date" value={d.warrantyEnd} onChange={set('warrantyEnd')} after={note(d.warrantyEnd)} />
      <Field label="End of life (vendor)" type="date" value={d.endOfLife} onChange={set('endOfLife')} after={note(d.endOfLife)} />
    </Section>
  );
}

/** Devices that usually stand for an ISP / carrier circuit (their Shape Data shows the Circuit section). */
const CIRCUIT_STENCILS = /^(internet|modem|router|sdwan|lte-router|satellite|metro-ntu|mpls-cloud|carrier-cloud|csu-dsu|microwave|cloud-service)$/;

/** ISP / carrier circuit: carrier, circuit ID, bandwidth, support phone, contract end, monthly cost (goes to the quote). */
function CircuitSection({ node }: { node: DeviceNode }) {
  const update = useDiagram((s) => s.updateNodeData);
  const c = node.data.circuit ?? {};
  const set = (k: keyof CircuitInfo) => (v: string) => {
    const next: CircuitInfo = { ...c, [k]: k === 'monthlyCost' ? (v.trim() === '' ? undefined : parsePrice(v)) : v || undefined };
    update(node.id, { circuit: Object.values(next).some((x) => x !== undefined && x !== '') ? next : undefined });
  };
  const days = daysUntil(c.contractEnd);
  return (
    <Section title="Circuit">
      <Field label="Carrier / ISP" value={c.carrier} onChange={set('carrier')} />
      <Field label="Circuit ID" value={c.circuitId} onChange={set('circuitId')} mono />
      <div className="flex gap-2">
        <div className="flex-1"><Field label="Type" value={c.kind} onChange={set('kind')} list="rd-circuit-kinds" /></div>
        <div className="flex-1"><Field label="Bandwidth" value={c.bandwidth} onChange={set('bandwidth')} /></div>
      </div>
      <datalist id="rd-circuit-kinds">{CIRCUIT_KINDS.map((k) => <option key={k} value={k} />)}</datalist>
      <Field label="Static IPs" value={c.staticIps} onChange={set('staticIps')} mono />
      <Field label="Support phone" value={c.supportPhone} onChange={set('supportPhone')} mono />
      <Field label="Account number" value={c.accountNumber} onChange={set('accountNumber')} mono />
      <div className="flex gap-2">
        <div className="flex-1"><Field label="Contract ends" type="date" value={c.contractEnd} onChange={set('contractEnd')} after={days !== undefined ? <span className="text-[10px]" style={{ color: LIFE_STATES.find((x) => x.value === stateOf(days))!.color }}>{whenText(days)}</span> : null} /></div>
        <div className="flex-1"><NumField label="Monthly cost" price value={c.monthlyCost} onChange={(v) => update(node.id, { circuit: { ...c, monthlyCost: v } })} /></div>
      </div>
      <Field label="Circuit notes" value={c.notes} onChange={set('notes')} area />
    </Section>
  );
}

/** VLAN fields suggest the client's IP plan (Data → IP Plan) as you type. */
const VLAN_LIST = 'rd-vlan-plan';
function VlanOptions() {
  const vlans = useCurrentProject().vlans ?? [];
  return (
    <datalist id={VLAN_LIST}>
      {vlans.filter((v) => v.vlan.trim()).map((v) => <option key={v.id} value={v.vlan}>{[v.name, v.subnet].filter(Boolean).join(' · ')}</option>)}
    </datalist>
  );
}

/** "Next free ▾" beside a device's IP: the first free static address in each subnet of the IP plan. */
function NextFreeIp({ onPick }: { onPick: (ip: string) => void }) {
  const project = useCurrentProject();
  const [open, setOpen] = useState(false);
  const usage = useMemo(() => (open ? subnetUsage(project).filter((u) => u.next) : []), [open, project]);
  if (!(project.vlans ?? []).some((v) => v.subnet)) return null;
  return (
    <span className="relative">
      <button type="button" className="rounded px-1 text-[10px] font-medium text-blue-700 hover:bg-blue-50" onClick={() => setOpen((o) => !o)} title="Fill in the next free IP from the IP plan">Next free ▾</button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-64 rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-xl" onMouseLeave={() => setOpen(false)}>
          {usage.length ? usage.map((u) => (
            <button key={u.vlan.id} type="button" className="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-blue-50" onClick={() => { onPick(u.next!); setOpen(false); }}>
              <span className="font-mono text-gray-900">{u.next}</span>
              <span className="truncate text-gray-500">VLAN {u.vlan.vlan} {u.vlan.name}</span>
            </button>
          )) : <p className="px-3 py-1 text-gray-500">No free addresses in the plan&apos;s subnets.</p>}
        </div>
      )}
    </span>
  );
}

/**
 * A number field that keeps exactly what is typed ("49.", "1,0") until it is left (or Enter), then stores the number:
 * turning each keystroke into a number made decimals and thousands impossible to type.
 */
function NumField({ label, value, onChange, price, signed, unit, placeholder, title }: { label: string; value?: number; onChange: (v: number | undefined) => void; price?: boolean; signed?: boolean; unit?: 'W' | 'lb'; placeholder?: string; title?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const t = draft.trim();
    // "1,200" is twelve hundred (not 1.2), "12,5" a decimal comma; a power or weight may have its unit ("350 W", "5 kg").
    const n = price ? parsePrice(t) : unit ? parseMeasureText(t, unit) : parseNumberText(t);
    // Text that isn't a number leaves the value as it was (the box shows it again) instead of erasing it.
    if (t === '' || (n !== undefined && Number.isFinite(n))) onChange(t === '' || n === undefined || (n < 0 && !signed) ? undefined : n);
    setDraft(null);
  };
  return (
    <label className="mb-2 block min-w-0 flex-1" title={title}>
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">{label}</span>
      <input
        className="w-full rounded border border-gray-300 px-2 py-1 font-mono text-sm outline-none focus:border-blue-500"
        inputMode="decimal"
        aria-label={label}
        placeholder={placeholder}
        value={draft ?? (value === undefined ? '' : String(value))}
        onFocus={armSnapshot}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }}
      />
    </label>
  );
}

/** Remembers which sections are collapsed while the app is open (like Visio's pane sections). */
const closedSections = new Set<string>();

/** A collapsible section of the Shape Data pane. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const key = title.replace(/\s*\(.*\)$/, '');
  const [open, setOpen] = useState(!closedSections.has(key));
  return (
    <section className="-mx-3 border-b border-gray-200">
      <button
        className="flex w-full items-center gap-1.5 bg-gray-50 px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-600 hover:bg-gray-100"
        onClick={() => { if (open) closedSections.add(key); else closedSections.delete(key); setOpen(!open); }}
        aria-expanded={open}
      >
        <span className="w-3 text-[10px] text-gray-400">{open ? '▾' : '▸'}</span>
        {title}
      </button>
      {open && <div className="px-3 pb-2 pt-2">{children}</div>}
    </section>
  );
}

/** X / Y of the selected item (Visio's Size & Position), in diagram units. */
function PositionEditor({ id }: { id: string }) {
  const page = useCurrentPage();
  const units = useUnits(page);
  const node = page.nodes.find((n) => n.id === id);
  const setPositions = useDiagram((s) => s.setPositions);
  if (!node) return null;
  const read = (v: string) => {
    const n = Number(v.replace(',', '.').replace(/[a-z\s]+$/i, ''));
    return Number.isFinite(n) ? Math.round(fromUnits(n, units)) : null;
  };
  const commitAxis = (axis: 'x' | 'y', v: string) => {
    const n = read(v);
    if (n !== null && n !== Math.round(node.position[axis])) setPositions(new Map([[id, { ...node.position, [axis]: n }]]));
  };
  const field = (label: string, value: number, onCommit: (v: string) => void, aria: string) => (
    <label className="flex flex-1 items-center gap-1 text-xs">
      <span className="w-3 text-gray-500">{label}</span>
      <input
        key={`${label}${value}${units}`}
        className="w-full rounded border border-gray-300 px-1.5 py-0.5 font-mono outline-none focus:border-blue-500"
        defaultValue={fmtNum(value, units)}
        onBlur={(e) => onCommit(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        aria-label={aria}
      />
    </label>
  );
  // Width / height for drawing shapes, zones and notes (devices size by percentage above).
  const sizable = node.type === 'shape' || node.type === 'zone' || node.type === 'note';
  const st = node.style as { width?: number; height?: number } | undefined;
  const w = Math.round(node.width ?? st?.width ?? node.measured?.width ?? 0), h = Math.round(node.height ?? st?.height ?? node.measured?.height ?? 0);
  const setSize = (which: 'w' | 'h', v: string) => {
    const n = read(v);
    if (n === null || n < 10 || n === (which === 'w' ? w : h)) return;
    useDiagram.getState().snapshot();
    useDiagram.getState().setNodeBox(id, node.position, which === 'w' ? n : w, which === 'h' ? n : h);
  };
  return (
    <div className="mt-1">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Position{sizable ? ' and size' : ''} ({units})</span>
      <div className="flex gap-2">
        {field('X', node.position.x, (v) => commitAxis('x', v), 'X position')}
        {field('Y', node.position.y, (v) => commitAxis('y', v), 'Y position')}
      </div>
      {sizable && w > 0 && (
        <div className="mt-1 flex gap-2">
          {field('W', w, (v) => setSize('w', v), 'Width')}
          {field('H', h, (v) => setSize('h', v), 'Height')}
        </div>
      )}
    </div>
  );
}

/** Cameras: the field of view drawn on floor plans (which way, how wide, how far). */
function CameraSection({ node }: { node: DeviceNode }) {
  const pg = useCurrentPage();
  const update = useDiagram((s) => s.updateNodeData);
  const v = viewOf(node, pg.scale);
  const cv = cleanCameraView(node.data.cameraView) ?? {};
  const set = (patch: Partial<CameraView>) => update(node.id, { cameraView: { ...cv, ...patch } });
  const turn = (dir: number) => { useDiagram.getState().snapshot(); set({ direction: dir }); };
  return (
    <Section title="Camera view">
      <div className="mb-1.5 flex items-center gap-1 text-xs text-gray-600" role="group" aria-label="Faces">
        <span className="mr-1">Faces</span>
        {([['↑', 0], ['→', 90], ['↓', 180], ['←', 270]] as const).map(([arrow, dir]) => (
          <button key={dir} className={`rounded border px-1.5 py-0.5 ${v.direction === dir ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-300 hover:bg-gray-50'}`}
            onClick={() => turn(dir)} aria-label={`Faces ${['up', 'right', 'down', 'left'][dir / 90]}`} aria-pressed={v.direction === dir}>{arrow}</button>
        ))}
      </div>
      <div className="flex gap-2">
        <NumField label="Direction (°)" signed value={cv.direction} onChange={(n) => set({ direction: n === undefined ? undefined : ((n % 360) + 360) % 360 })} />
        <NumField label="View angle (°)" value={cv.angle} onChange={(n) => set({ angle: n === undefined ? undefined : Math.min(360, Math.max(1, n)) })} />
        <NumField label={`Range (${v.unit})`} value={cv.range === undefined ? undefined : v.range} onChange={(n) => set({ range: n || undefined, unit: n ? v.unit : undefined })} />
      </div>
      <p className="text-[10px] text-gray-400">
        Drawn on floor plans{pg.scale ? ' to scale' : ` (set the drawing scale for a true-to-scale cone; now ${v.range} ${v.unit})`}. 0° faces up the page; typical lenses: 2.8 mm ≈ 100°, 4 mm ≈ 80°, 6 mm ≈ 55°.
      </p>
    </Section>
  );
}

/** Which rack a device is in and at what unit: pick one to mount it there (first free unit), or none to take it out. */
function RackPicker({ node }: { node: DeviceNode }) {
  const racks = useCurrentProject().racks ?? [];
  const setDeviceRack = useDiagram((s) => s.setDeviceRack);
  const mount = racks.flatMap((rack) => rack.items.filter((it) => it.nodeId === node.id).map((item) => ({ rack, item })))[0];
  const [msg, setMsg] = useState('');
  const go = (rackId: string | null, u?: number) => {
    const ok = setDeviceRack(node.id, rackId, u);
    setMsg(ok ? '' : rackId ? (u === undefined ? 'No free space for it in that rack.' : `It doesn't fit at U${u}.`) : '');
  };
  return (
    <div className="mb-2">
      <div className="flex gap-2">
        <label className="block min-w-0 flex-1">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Rack</span>
          <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" aria-label="Rack" value={mount?.rack.id ?? ''} onChange={(e) => go(e.target.value || null)}>
            <option value="">Not in a rack</option>
            {racks.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        {mount && !mount.item.shelf && !mount.item.zeroU && (
          <NumField label="Unit (bottom)" value={mount.item.u} title="The lowest rack unit it takes" onChange={(v) => { if (v !== undefined && v >= 1) go(mount.rack.id, Math.round(v)); }} />
        )}
      </div>
      {msg && <p className="mt-0.5 text-[11px] text-amber-700" role="status">{msg}</p>}
    </div>
  );
}

/** What this device costs on the quote and how long it takes to install, when it differs from the usual. */
function QuoteSection({ node }: { node: DeviceNode }) {
  const project = useCurrentProject();
  const update = useDiagram((s) => s.updateNodeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const stencil = useStencil(node.data.stencilId);
  const { prices } = usePriceBook();
  const d = node.data;
  const key = equipmentKey(node, stencil ?? undefined);
  const book = key ? prices[key] : undefined;
  const currency = project.quote?.currency ?? 'USD';
  const task = stencil?.rackUnits ? 'rackDevices' : 'endpoints';
  const usual = project.quote?.hours?.[task] ?? LABOR_TASKS.find((t) => t.key === task)?.hours;
  return (
    <Section title="Quote">
      <div className="flex gap-2">
        <NumField label="Unit price" price value={d.price} placeholder={book !== undefined ? money(book, currency) : 'price book'}
          title="This device's own price on the quote. Leave empty to use the price book's price for its model (Data → Bill of Materials)."
          onChange={(v) => { snapshot(); update(node.id, { price: v }); }} />
        <NumField label="Install hours" value={d.installHours} placeholder={usual !== undefined ? `${usual} h` : ''}
          title="Hours to install and set up this device. Leave empty to use the quote's hours per device."
          onChange={(v) => { snapshot(); update(node.id, { installHours: v }); }} />
      </div>
      <p className="text-[11px] text-gray-400">Empty fields use the price book and the quote&apos;s usual hours.</p>
    </Section>
  );
}

function DeviceProps({ node }: { node: DeviceNode }) {
  const project = useCurrentProject();
  const pg = useCurrentPage();
  const update = useDiagram((s) => s.updateNodeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const stencil = useStencil(node.data.stencilId);
  const { selectRack, selectRackItem, setView, setNodeSize } = useDiagram.getState();
  const d = node.data;
  const set = (k: string) => (v: string) => update(node.id, { [k]: v });
  const mount = (project.racks ?? []).flatMap((rack) => rack.items.filter((it) => it.nodeId === node.id).map((item) => ({ rack, item })))[0];

  const peer = (portId: string) => {
    const e = pg.edges.find((x) => (x.source === node.id && x.sourceHandle === portId) || (x.target === node.id && x.targetHandle === portId));
    if (!e) return '';
    const otherId = e.source === node.id ? e.target : e.source;
    const otherPort = e.source === node.id ? e.targetHandle : e.sourceHandle;
    const other = pg.nodes.find((n) => n.id === otherId);
    const name = other?.type === 'device' ? other.data.name : '?';
    return `${name} : ${otherPort ?? ''}`;
  };

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="truncate text-[11px] uppercase tracking-wide text-gray-500">{stencil?.name}</span>
        {stencil && (
          <button className="shrink-0 rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-700 hover:bg-gray-50" onClick={() => editStencil(stencil.id, node.id)} title="Edit the shape: its picture, size and ports (like Visio's Edit Master)">
            Edit shape…
          </button>
        )}
      </div>
      <Section title="Shape Data">
      <Field label="Name / hostname" value={d.name} onChange={set('name')} />
      <div className="flex gap-2">
        <label className="mb-2 block flex-1">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Status</span>
          <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={d.status ?? 'active'} onChange={(e) => { snapshot(); update(node.id, { status: e.target.value }); }}>
            {DEVICE_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        <LayerSelect value={d.layer} onChange={(layer) => { snapshot(); update(node.id, { layer }); }} />
      </div>
      <label className="mb-2 block" title="Rack only: drawn in its rack, not on the diagram (patch panels, cable managers). It still counts in the bill of materials, port maps and cable paths; cables through it are drawn as one line &quot;via&quot; it.">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Show on</span>
        <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={d.showOn ?? 'both'} aria-label="Show on"
          onChange={(e) => { snapshot(); update(node.id, { showOn: e.target.value === 'rack' ? 'rack' : undefined }); }}>
          <option value="both">Diagram and rack</option>
          <option value="rack">Rack only (hidden on the diagram)</option>
        </select>
      </label>
      <CombineWithFront nodeId={node.id} stencilId={d.stencilId} />
      {stencil?.back && (
        <label className="mb-2 block" title="This shape has a back view: the rack shows both sides. On the diagram, the other side's ports are the small grey sockets along the bottom edge.">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Show on the diagram</span>
          <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={d.view ?? 'front'} aria-label="Show on the diagram"
            onChange={(e) => { snapshot(); update(node.id, { view: e.target.value === 'back' ? 'back' : undefined }); }}>
            <option value="front">Front</option>
            <option value="back">Back ({stencil.back.name})</option>
          </select>
        </label>
      )}
      <Field label="Model" value={d.model} onChange={set('model')} />
      <Field label="Management IP" value={d.ip} onChange={set('ip')} mono after={<NextFreeIp onPick={(ip) => { snapshot(); update(node.id, { ip }); }} />} />
      <Field label="MAC address" value={d.mac} onChange={set('mac')} mono />
      <Field label="Serial number" value={d.serial} onChange={set('serial')} mono />
      <ExtraFieldsEditor node={node} />
      <Field label="Location" value={d.location} onChange={set('location')} />
      <LinkField nodeId={node.id} value={d.link} />
      <MoreLinks nodeId={node.id} links={d.moreLinks} />
      <div className="flex gap-2">
        <Field label="Asset tag" value={d.assetTag} onChange={set('assetTag')} />
        <NumField label="Power (W)" unit="W" value={d.powerW} onChange={(v) => update(node.id, { powerW: v })} />
        <NumField label="Weight (lb)" unit="lb" value={d.weightLb} onChange={(v) => update(node.id, { weightLb: v })} />
      </div>
      {d.stencilId === 'ups' && (
        <div className="flex gap-2">
          <NumField label="UPS output (W)" value={d.ups?.capacityW} onChange={(v) => update(node.id, { ups: { ...d.ups, capacityW: v } })} />
          <NumField label="Runtime ½ load (min)" value={d.ups?.runtimeHalfMin} onChange={(v) => update(node.id, { ups: { ...d.ups, runtimeHalfMin: v } })} />
        </div>
      )}
      {(project.racks ?? []).length > 0 && (mount || (stencil && (rackUnitsOf(stencil) > 0 || isShelfDevice(stencil)))) && <RackPicker node={node} />}
      {mount && (
        <p className="mb-2 text-xs text-gray-600">
          Mounted in <button className="font-medium text-blue-600 hover:underline" onClick={() => { selectRack(mount.rack.id); selectRackItem(mount.item.id); setView('racks'); }}>{mount.rack.name} · {rackLabel(mount.item)}</button>
        </p>
      )}
      <Field label="Notes" value={d.notes} onChange={set('notes')} area />
      </Section>
      <QuoteSection node={node} />
      <Section title={`Photos${d.photos?.length ? ` (${d.photos.length})` : ''}`}>
        <PhotoStrip photos={d.photos ?? []} subject={d.name || 'this device'} onChange={(photos) => { snapshot(); update(node.id, { photos: photos.length ? photos : undefined }); }} />
      </Section>
      <LifecycleSection node={node} />
      {(stencil && (CIRCUIT_STENCILS.test(stencil.id) || stencil.category === 'WAN' || stencil.category === 'Carrier') || d.circuit) && <CircuitSection node={node} />}
      {isCamera(node, stencil ?? undefined) && <CameraSection node={node} />}
      {isAccessPoint(node, stencil ?? undefined) && (
        <Section title="Wi-Fi">
          <ApWifiFields node={node} />
        </Section>
      )}
      {stencil && stencil.ports.length > 0 && (
        <Section title={`Ports (${stencil.ports.length})`}>
          <PortList node={node} ports={stencil.ports} peer={peer} />
        </Section>
      )}
      <Section title="Display">
        <LabelEditor nodes={[node]} />
        <InfoBoxEditor nodes={[node]} />
      </Section>
      <DeviceHistory node={node} />
      <Section title="Size & Position">
      {stencil && (() => {
        const b0 = baseSize(stencil);
        // A turned device's box surrounds the turned drawing.
        const base = stencil.style === 'icon' ? b0 : (({ w, h }) => ({ width: w, height: h }))(turnedBox(b0.width, b0.height, node.data.rotation ?? 0));
        const pct = node.width ? Math.round((node.width / base.width) * 100) : 100;
        const setPct = (p: number) => setNodeSize(node.id, p === 100 ? null : { width: (base.width * p) / 100, height: (base.height * p) / 100 });
        return (
          <div className="mb-2">
            <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Size on diagram</span>
            <div className="flex items-center gap-1">
              <button className="rounded border border-gray-300 px-2 py-0.5 text-sm hover:bg-gray-50" onClick={() => setPct(Math.max(20, pct - 10))} aria-label="Smaller">−</button>
              <span className="w-12 text-center text-sm">{pct}%</span>
              <button className="rounded border border-gray-300 px-2 py-0.5 text-sm hover:bg-gray-50" onClick={() => setPct(Math.min(600, pct + 10))} aria-label="Larger">+</button>
              {pct !== 100 && <button className="ml-auto text-xs text-blue-600 hover:underline" onClick={() => setPct(100)}>Reset size</button>}
            </div>
            <span className="text-[10px] text-gray-400">Or drag a corner handle on the canvas.</span>
          </div>
        );
      })()}
        <PositionEditor id={node.id} />
        <div className="mt-2">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Angle</span>
          <div className="flex items-center gap-1">
            <input
              type="number" min={0} max={359} aria-label="Angle (degrees)" className="w-20 rounded border border-gray-300 px-1.5 py-1 text-sm" value={Math.round(d.rotation ?? 0)}
              onFocus={armSnapshot}
              onChange={(e) => useDiagram.getState().setDeviceRotation(node.id, Number(e.target.value) || 0)}
            />
            <span className="text-sm text-gray-500">°</span>
            {[0, 90, 180, 270].map((a) => (
              <button key={a} className={`rounded border px-1.5 py-0.5 text-xs ${Math.round(d.rotation ?? 0) === a ? 'border-blue-400 bg-blue-50' : 'border-gray-300 hover:bg-gray-50'}`} onClick={() => { useDiagram.getState().snapshot(); useDiagram.getState().setDeviceRotation(node.id, a); }}>{a}°</button>
            ))}
          </div>
          <input type="range" min={0} max={359} step={1} className="mt-1 w-full" aria-label="Turn (slider)" value={Math.round(d.rotation ?? 0)}
            onPointerDown={armSnapshot} onKeyDown={armSnapshot} onChange={(e) => useDiagram.getState().setDeviceRotation(node.id, Number(e.target.value))} />
          <span className="text-[10px] text-gray-400">Or drag the round handle above the selected device all the way round (hold Shift for 15° steps).</span>
        </div>
      </Section>
    </>
  );
}

/** The device's own entries in the change log (newest first), with a way to the whole log. */
function DeviceHistory({ node }: { node: DeviceNode }) {
  const log = useCurrentProject().changeLog;
  const items = useMemo(() => deviceHistory(log, node.id, node.data.name), [log, node.id, node.data.name]);
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 8);
  return (
    <Section title={`History (${items.length})`}>
      {!items.length ? (
        <p className="text-[11px] text-gray-500">No changes recorded for this device yet. Edits to its details, ports, cables and rack position show here.</p>
      ) : (
        <ul className="space-y-1 text-[11px]">
          {shown.map((e, i) => (
            <li key={`${e.at}-${i}`} className="leading-snug">
              <span className="font-mono text-[10px] text-gray-400">{changeTime(e.at)}</span>{' '}
              <span className="text-gray-700">{e.kind === 'cable' ? `${e.target}: ${e.detail}` : e.detail}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1.5 flex gap-3 text-[11px]">
        {items.length > 8 && <button type="button" className="text-blue-600 hover:underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
        <button type="button" className="text-blue-600 hover:underline" onClick={openChangeLog}>Open the change log</button>
      </div>
    </Section>
  );
}

/**
 * The device's ports: what is plugged into each (even devices not drawn on the diagram), its IP and VLAN,
 * whether it's an uplink, and notes. Click a row to edit it.
 */
function PortList({ node, ports, peer }: { node: DeviceNode; ports: PortDef[]; peer: (portId: string) => string }) {
  const updatePort = useDiagram((s) => s.updatePort);
  const snapshot = useDiagram((s) => s.snapshot);
  const [open, setOpen] = useState<string | null>(null);
  const [onlyNoted, setOnlyNoted] = useState(false);
  const noted = ports.filter((p) => isDocumented(node.data.ports?.[p.id]) || peer(p.id)).length;
  const shown = onlyNoted ? ports.filter((p) => isDocumented(node.data.ports?.[p.id]) || peer(p.id) || open === p.id) : ports;
  const input = 'w-full rounded border border-gray-300 px-1.5 py-0.5 text-xs outline-none focus:border-blue-500';

  return (
    <div className="mt-4">
      <div className="mb-1 flex items-center justify-between">
        <h4 className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Ports</h4>
        {ports.filter((p) => p.kind === 'rj45' || p.kind === 'sfp').length >= 4 && (
          <button type="button" className="ml-auto mr-2 rounded border border-gray-200 px-1.5 py-0.5 text-[10px] text-blue-700 hover:bg-blue-50" onClick={() => openPortMap(node.id)} title="This device's port map: its face coloured by port state, where each port leads, VLAN, PoE…; print or copy to Excel">
            Port map
          </button>
        )}
        <label className="flex items-center gap-1 text-[10px] text-gray-500" title="Only ports with notes or a cable">
          <input type="checkbox" checked={onlyNoted} onChange={(e) => setOnlyNoted(e.target.checked)} />
          In use ({noted})
        </label>
      </div>
      <ul className="divide-y divide-gray-100 rounded border border-gray-200 text-xs">
        {shown.map((p) => {
          const pd = node.data.ports?.[p.id] ?? {};
          const cable = peer(p.id);
          const isOpen = open === p.id;
          const set = (patch: Partial<PortData>) => updatePort(node.id, p.id, patch);
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`flex w-full items-center gap-1.5 px-1.5 py-1 text-left ${isOpen ? 'bg-blue-50' : 'hover:bg-gray-50'}`}
                onClick={() => setOpen(isOpen ? null : p.id)}
                aria-expanded={isOpen}
              >
                <span className="w-9 shrink-0 font-mono font-medium">{pd.label || p.label}</span>
                {pd.uplink && <span className="shrink-0 rounded bg-orange-100 px-1 text-[9px] font-semibold text-orange-700">UPLINK</span>}
                <span className={`min-w-0 flex-1 truncate ${pd.description ? 'text-gray-800' : cable ? 'text-green-700' : 'text-gray-300'}`}>
                  {pd.description || (cable ? `→ ${cable}` : p.role || '—')}
                </span>
                {pd.ip && <span className="shrink-0 font-mono text-[10px] text-gray-500">{pd.ip}</span>}
                {pd.vlan && <span className="shrink-0 rounded bg-gray-100 px-1 text-[9px] text-gray-600">V{pd.vlan}</span>}
                {pd.speed && <span className="shrink-0 rounded bg-sky-50 px-1 text-[9px] text-sky-700">{pd.speed}</span>}
                {pd.poe && <span className="shrink-0 text-[10px] text-amber-600" title={pd.poe}>⚡</span>}
                {pd.status && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: PORT_STATUSES.find((s) => s.value === pd.status)?.color }} title={`Status: ${pd.status}`} />}
                {pd.notes && <span className="shrink-0 text-[10px] text-gray-400" title={pd.notes}>✎</span>}
              </button>
              {isOpen && (
                <div className="space-y-1.5 bg-blue-50/40 px-2 pb-2 pt-1">
                  <label className="block">
                    <span className="text-[10px] text-gray-500">Port name on this device</span>
                    <input className={`${input} font-mono`} value={pd.label ?? ''} placeholder={p.label} onFocus={armSnapshot} onChange={(e) => set({ label: e.target.value || undefined })} />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-gray-500">Connected to</span>
                    <input className={input} value={pd.description ?? ''} placeholder={cable || 'e.g. Front desk printer, Core switch port 48'} onFocus={armSnapshot} onChange={(e) => set({ description: e.target.value })} />
                  </label>
                  <div className="flex gap-1.5">
                    <label className="block flex-[2]">
                      <span className="text-[10px] text-gray-500">IP</span>
                      <input className={`${input} font-mono`} value={pd.ip ?? ''} placeholder="10.0.0.50" onFocus={armSnapshot} onChange={(e) => set({ ip: e.target.value })} />
                    </label>
                    <label className="block flex-1">
                      <span className="text-[10px] text-gray-500">VLAN</span>
                      <input className={`${input} font-mono`} value={pd.vlan ?? ''} list={VLAN_LIST} onFocus={armSnapshot} onChange={(e) => set({ vlan: e.target.value })} />
                      <VlanOptions />
                    </label>
                  </div>
                  <div className="flex gap-1.5">
                    <label className="block flex-1">
                      <span className="text-[10px] text-gray-500">Speed</span>
                      <select className={input} value={pd.speed ?? ''} onChange={(e) => { snapshot(); set({ speed: e.target.value || undefined }); }}>
                        <option value="">—</option>
                        {[...new Set([...PORT_SPEEDS, ...(pd.speed ? [pd.speed] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </label>
                    <label className="block flex-1">
                      <span className="text-[10px] text-gray-500">PoE</span>
                      <select className={input} value={pd.poe ?? ''} onChange={(e) => { snapshot(); set({ poe: e.target.value || undefined }); }}>
                        <option value="">None</option>
                        {[...new Set([...POE_CLASSES, ...(pd.poe ? [pd.poe] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </label>
                    <label className="block flex-1">
                      <span className="text-[10px] text-gray-500">Status</span>
                      <select className={input} value={pd.status ?? ''} onChange={(e) => { snapshot(); set({ status: (e.target.value || undefined) as PortStatus | undefined }); }}>
                        <option value="">—</option>
                        {PORT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                      </select>
                    </label>
                  </div>
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={!!pd.uplink} onChange={(e) => { snapshot(); set({ uplink: e.target.checked || undefined }); }} />
                    Uplink port
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-gray-500">Notes</span>
                    <textarea className={input} rows={2} value={pd.notes ?? ''} placeholder="Patch panel B-12, PoE camera, LACP member…" onFocus={armSnapshot} onChange={(e) => set({ notes: e.target.value })} />
                  </label>
                  {cable && <p className="text-[10px] text-green-700">Cable on the diagram: {cable}</p>}
                  {cable && <PortPath nodeId={node.id} port={p.id} />}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The port's whole cable path, end to end through patch panels (switch port → panel port → desk), with a button to
 * select it on the diagram.
 */
function PortPath({ nodeId, port }: { nodeId: string; port: string }) {
  const project = useCurrentProject();
  const custom = useDiagram((s) => s.customStencils);
  const t = useMemo(() => tracePath(project, nodeId, port, (id) => findStencil(id, custom)), [project, nodeId, port, custom]);
  if (t.hops.length < 3 && !t.hops.some((h) => h.passThrough)) return null;
  const pageId = activePage(project).id;
  const here = t.links.filter((l) => l.pageId === pageId);
  return (
    <div className="rounded border border-emerald-200 bg-emerald-50/60 p-1.5">
      <div className="mb-0.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
        <span>Cable path{pathLength(t) ? ` · ${pathLength(t)}` : ''}</span>
        {here.length > 0 && (
          <button type="button" className="rounded px-1 text-[10px] font-medium normal-case text-emerald-700 hover:bg-emerald-100" onClick={() => useDiagram.getState().selectPath(t.hops.map((h) => h.nodeId), here.map((l) => l.edgeId))}>
            Select on diagram
          </button>
        )}
      </div>
      <ol className="space-y-0.5 text-[11px]">
        {t.hops.map((h, i) => (
          <li key={`${h.nodeId}${i}`} className="flex flex-wrap items-baseline gap-x-1">
            <span className={h.nodeId === nodeId ? 'font-semibold' : ''}>{h.name}</span>
            {h.portLabel && <span className="font-mono text-gray-600">{h.portLabel}</span>}
            {h.passThrough && <span className="text-[9px] text-emerald-700">(panel)</span>}
            {(h.where || h.note) && <span className="text-[10px] text-gray-400">{[h.where, h.note].filter(Boolean).join(' · ')}</span>}
            {i < t.links.length && <span className="w-full pl-2 text-[10px] text-gray-400">↓ {[t.links[i].data?.cable, t.links[i].data?.length].filter(Boolean).join(' · ') || 'cable'}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The user's own name/value details on a device: WAN IP, LAN subnet, gateway, circuit ID… */
function ExtraFieldsEditor({ node }: { node: DeviceNode }) {
  const update = useDiagram((s) => s.updateNodeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const list = node.data.extraFields ?? [];
  const set = (next: ExtraField[]) => update(node.id, { extraFields: next.length ? next : undefined });
  const input = 'min-w-0 rounded border border-gray-300 px-1.5 py-1 text-sm outline-none focus:border-blue-500';
  // Fields defined for the whole client (Data → Define Shape Data) come first, with the right kind of input.
  const category = useStencil(node.data.stencilId)?.category;
  const defs = (useCurrentProject().fieldDefs ?? []).filter((d) => d.label.trim() && (!d.category || d.category === category));
  const key = (s: string) => s.trim().toLowerCase();
  const defined = new Set(defs.map((d) => key(d.label)));
  const valueOf = (label: string) => list.find((f) => key(f.label) === key(label))?.value ?? '';
  const setValue = (label: string, value: string) => {
    const has = list.some((f) => key(f.label) === key(label));
    const next = has ? list.map((f) => (key(f.label) === key(label) ? { ...f, value } : f)) : [...list, { label, value }];
    set(next.filter((f) => !(defined.has(key(f.label)) && !f.value)));
  };
  return (
    <div className="mb-2">
      {defs.length > 0 && (
        <div className="mb-2 space-y-1">
          {defs.map((d) => {
            const v = valueOf(d.label);
            const missing = d.required && !v.trim();
            return (
              <label key={d.id} className="flex items-center gap-1">
                <span className={`w-24 shrink-0 truncate text-xs ${missing ? 'text-amber-700' : 'text-gray-600'}`} title={d.required ? `${d.label} (required)` : d.label}>{d.label}{d.required ? ' *' : ''}</span>
                {d.type === 'list' ? (
                  <select className={`${input} flex-1 text-xs`} value={v} onFocus={armSnapshot} onChange={(e) => setValue(d.label, e.target.value)}>
                    <option value="">—</option>
                    {[...new Set([...(d.options ?? []), ...(v && !(d.options ?? []).includes(v) ? [v] : [])])].map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : d.type === 'yesno' ? (
                  <select className={`${input} flex-1 text-xs`} value={v} onFocus={armSnapshot} onChange={(e) => setValue(d.label, e.target.value)}>
                    <option value="">—</option><option value="Yes">Yes</option><option value="No">No</option>
                  </select>
                ) : (
                  <input
                    className={`${input} flex-1 text-xs ${d.type === 'text' ? 'font-mono' : ''}`} type={d.type === 'number' ? 'number' : d.type === 'date' ? 'date' : 'text'}
                    value={v} onFocus={armSnapshot} onChange={(e) => setValue(d.label, e.target.value)} aria-label={d.label}
                  />
                )}
              </label>
            );
          })}
        </div>
      )}
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">My fields</span>
      <datalist id="nc-extra-field-names">{EXTRA_FIELD_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist>
      <div className="space-y-1">
        {list.map((f, i) => defined.has(key(f.label)) ? null : (
          <div key={i} className="flex gap-1">
            <input className={`${input} w-24 shrink-0 text-xs`} list="nc-extra-field-names" placeholder="Name" value={f.label} onFocus={armSnapshot}
              onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} aria-label="Field name" />
            <input className={`${input} flex-1 font-mono text-xs`} placeholder="Value" value={f.value} onFocus={armSnapshot}
              onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} aria-label={`${f.label || 'Field'} value`} />
            <button className="shrink-0 px-1 text-gray-400 hover:text-red-600" onClick={() => { snapshot(); set(list.filter((_, j) => j !== i)); }} aria-label={`Remove ${f.label || 'field'}`}>✕</button>
          </div>
        ))}
      </div>
      <button className="mt-1 text-xs text-blue-600 hover:underline" onClick={() => { snapshot(); set([...list, { label: list.length ? '' : 'WAN IP', value: '' }]); }}>
        + Add field
      </button>
      <span className="ml-1 text-[10px] text-gray-400">e.g. WAN IP, LAN subnet, gateway, circuit ID</span>
    </div>
  );
}

/** The printable info box beside each device: on/off, which details, which ports. Works on several devices at once. */
function InfoBoxEditor({ nodes }: { nodes: DeviceNode[] }) {
  const mapDevices = useDiagram((s) => s.mapDevices);
  const ids = nodes.map((n) => n.id);
  const boxOf = (n: DeviceNode) => n.data.infoBox ?? { show: false };
  const shown = nodes.filter((n) => boxOf(n).show).length;
  const first = boxOf(nodes[0]);
  const fields = first.fields ?? DEFAULT_INFO_FIELDS;
  const change = (patch: Partial<InfoBoxSettings>) => mapDevices(ids, (d) => ({ infoBox: { show: false, ...d.infoBox, ...patch } }));
  const moved = nodes.some((n) => n.data.infoBox?.offset && (n.data.infoBox.offset.x || n.data.infoBox.offset.y));
  return (
    <div className="mb-2 rounded border border-gray-200 p-2">
      <label className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
        <input type="checkbox" checked={shown === nodes.length} ref={(el) => { if (el) el.indeterminate = shown > 0 && shown < nodes.length; }}
          onChange={(e) => change({ show: e.target.checked })} />
        Info box on the diagram
      </label>
      <p className="mb-1 text-[10px] text-gray-400">Details beside the device; it prints and exports with the diagram.</p>
      {shown > 0 && (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {INFO_BOX_FIELDS.map(({ value, label }) => (
              <label key={value} className="flex items-center gap-1">
                <input type="checkbox" checked={fields.includes(value)}
                  onChange={(e) => change({ fields: INFO_BOX_FIELDS.map((x) => x.value).filter((x) => (x === value ? e.target.checked : fields.includes(x))) })} />
                {label}
              </label>
            ))}
          </div>
          <label className="mt-1.5 flex items-center gap-1.5 text-xs">
            Ports
            <select className="rounded border border-gray-300 px-1 py-0.5 text-xs" value={first.ports ?? 'used'} onChange={(e) => change({ ports: e.target.value as InfoBoxPorts })}>
              <option value="used">All in use (cabled or noted)</option>
              <option value="uplinks">Uplinks only</option>
              <option value="none">None</option>
            </select>
          </label>
          <div className="mt-1 flex items-center justify-between text-[10px] text-gray-400">
            <span>Drag the box on the canvas to move it.</span>
            {moved && <button className="text-blue-600 hover:underline" onClick={() => change({ offset: undefined })}>Reset position</button>}
          </div>
        </>
      )}
    </div>
  );
}

/** What the device label on the diagram shows, for one or several devices. */
function LabelEditor({ nodes }: { nodes: DeviceNode[] }) {
  const updateDevices = useDiagram((s) => s.updateDevicesData);
  const ids = nodes.map((n) => n.id);
  const fieldsOf = (n: DeviceNode) => n.data.labelFields ?? DEFAULT_LABEL_FIELDS;
  const state = (f: DeviceLabelField) => {
    const on = nodes.filter((n) => fieldsOf(n).includes(f)).length;
    return on === nodes.length ? true : on === 0 ? false : null; // null = mixed
  };
  // One undoable change for all selected devices; a field shown on only some of them counts as shown.
  const toggle = (f: DeviceLabelField, on: boolean) =>
    updateDevices(ids, { labelFields: DEVICE_LABEL_FIELDS.map((x) => x.value).filter((x) => (x === f ? on : state(x) !== false)) });
  const moved = nodes.some((n) => n.data.labelOffset && (n.data.labelOffset.x || n.data.labelOffset.y));
  return (
    <div className="mb-2">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Show on the diagram</span>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {DEVICE_LABEL_FIELDS.map(({ value, label }) => {
          const st = state(value);
          return (
            <label key={value} className="flex items-center gap-1">
              <input type="checkbox" checked={st === true} ref={(el) => { if (el) el.indeterminate = st === null; }} onChange={(e) => toggle(value, e.target.checked)} />
              {label}
            </label>
          );
        })}
      </div>
      <div className="mt-1 flex items-center justify-between text-[10px] text-gray-400">
        <span>Drag the label on the canvas to move it.</span>
        {moved && <button className="text-blue-600 hover:underline" onClick={() => updateDevices(ids, { labelOffset: undefined, labelSide: undefined })}>Reset position</button>}
      </div>
    </div>
  );
}

const CABLE_SWATCHES = ['#2563eb', '#0891b2', '#16a34a', '#65a30d', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#7c3aed', '#374151', '#9ca3af', '#000000'];

/** Line color for one or several cables; "Auto" follows the cable type or VLAN coloring (View menu). */
function CableColorEditor({ edges }: { edges: CableEdge[] }) {
  const updateEdges = useDiagram((s) => s.updateEdgesData);
  const ids = edges.map((e) => e.id);
  const colors = new Set(edges.map((e) => e.data?.color ?? ''));
  const current = colors.size === 1 ? [...colors][0] : null; // null = mixed
  const set = (color: string | undefined) => updateEdges(ids, { color });
  return (
    <div className="mb-2">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Line color</span>
      <div className="flex flex-wrap items-center gap-1">
        <button
          onClick={() => set(undefined)}
          className={`h-5 rounded border px-1.5 text-[10px] ${current === '' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}
          title="Color by cable type or VLAN (View menu)"
        >
          Auto
        </button>
        {CABLE_SWATCHES.map((c) => (
          <button
            key={c}
            onClick={() => set(c)}
            className={`h-5 w-5 rounded border ${current === c ? 'ring-2 ring-blue-500 ring-offset-1' : 'border-gray-300'}`}
            style={{ background: c }}
            aria-label={c}
            title={c}
          />
        ))}
        <label className="relative h-5 w-5 cursor-pointer overflow-hidden rounded border border-gray-300" title="Other color…" style={{ background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}>
          <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={current || '#2563eb'} onChange={(e) => set(e.target.value)} aria-label="Other color" />
        </label>
      </div>
    </div>
  );
}

/** Layer picker; layers are created in the View menu. */
function LayerSelect({ value, onChange }: { value?: string; onChange: (layer: string | undefined) => void }) {
  const layers = useCurrentProject().layers ?? [];
  return (
    <label className="mb-2 block flex-1">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Layer</span>
      <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} title={layers.length ? '' : 'Create layers in the View menu'}>
        <option value="">None</option>
        {layers.map((l) => <option key={l.id} value={l.id}>{l.name}{l.visible ? '' : ' (hidden)'}</option>)}
      </select>
    </label>
  );
}

/** Hyperlink of an item: a web address (device web UI, ticket, KB article) or another page of this client. */
function LinkField({ nodeId, value }: { nodeId: string; value?: string }) {
  const pages = useCurrentProject().pages;
  const here = useCurrentPage().id;
  const update = useDiagram((s) => s.updateNodeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const follow = useFollowLink();
  const isPage = !!value?.startsWith(PAGE_LINK);
  const target = resolveLink(value);
  const invalid = !!value?.trim() && !target;
  const set = (link: string) => update(nodeId, { link: link || undefined });
  return (
    <div className="mb-2">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Link</span>
      <div className="flex gap-1">
        <select
          className="w-24 shrink-0 rounded border border-gray-300 px-1 py-1 text-sm"
          value={isPage ? value : ''}
          onChange={(e) => { snapshot(); set(e.target.value); }}
          aria-label="Link type"
        >
          <option value="">Web</option>
          {pages.filter((pg) => pg.id !== here).map((pg) => <option key={pg.id} value={`${PAGE_LINK}${pg.id}`}>Page: {pg.name}</option>)}
        </select>
        {!isPage && (
          <input
            className={`min-w-0 flex-1 rounded border px-2 py-1 text-sm outline-none ${invalid ? 'border-red-400' : 'border-gray-300 focus:border-blue-500'}`}
            value={value ?? ''}
            placeholder="https://… or 192.168.1.1"
            onFocus={armSnapshot}
            onChange={(e) => set(e.target.value)}
            aria-label="Link address"
          />
        )}
        {target && <button className="shrink-0 rounded border border-gray-300 px-2 text-xs text-blue-700 hover:bg-blue-50" onClick={() => follow(value)} title="Follow the link">Open</button>}
      </div>
      {invalid && <span className="text-[10px] text-red-600">Use a web address (https://…), mailto: or a host name / IP.</span>}
    </div>
  );
}

/** More hyperlinks for an item (Visio allows several): a name and an address each. */
function MoreLinks({ nodeId, links }: { nodeId: string; links?: ExtraLink[] }) {
  const update = useDiagram((s) => s.updateNodeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const follow = useFollowLink();
  const list = links ?? [];
  const set = (next: ExtraLink[]) => update(nodeId, { moreLinks: next.length ? next : undefined });
  return (
    <div className="mb-2">
      {list.map((l, i) => (
        <div key={i} className="mb-1 flex gap-1">
          <input className="w-24 shrink-0 rounded border border-gray-300 px-1.5 py-1 text-xs outline-none focus:border-blue-500" placeholder="Name" value={l.label ?? ''} onFocus={armSnapshot}
            onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, label: e.target.value || undefined } : x)))} aria-label="Link name" />
          <input className={`min-w-0 flex-1 rounded border px-1.5 py-1 text-xs outline-none ${l.address.trim() && !resolveLink(l.address) ? 'border-red-400' : 'border-gray-300 focus:border-blue-500'}`} placeholder="https://… or 192.168.1.1"
            value={l.address} onFocus={armSnapshot} onChange={(e) => set(list.map((x, j) => (j === i ? { ...x, address: e.target.value } : x)))} aria-label="Link address" />
          {resolveLink(l.address) && <button className="shrink-0 rounded border border-gray-300 px-1.5 text-[11px] text-blue-700 hover:bg-blue-50" onClick={() => follow(l.address)}>Open</button>}
          <button className="shrink-0 px-1 text-gray-400 hover:text-red-600" aria-label="Remove link" onClick={() => { snapshot(); set(list.filter((_, j) => j !== i)); }}>✕</button>
        </div>
      ))}
      <button className="text-[11px] text-blue-700 hover:underline" onClick={() => { snapshot(); set([...list, { address: '' }]); }}>+ Add another link</button>
    </div>
  );
}

/** Cable run length: typed, or measured from the drawing when the page has a scale. */
function CableLength({ id, data }: { id: string; data: CableData }) {
  const scale = useCurrentPage().scale;
  const update = useDiagram((s) => s.updateEdgeData);
  const snapshot = useDiagram((s) => s.snapshot);
  // Length of the drawn path (whatever its routing), read from the canvas.
  const drawn = (() => {
    if (!scale || typeof document === 'undefined') return '';
    const path = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`);
    const px = path?.getTotalLength?.();
    return px ? realLength(px, scale) : '';
  })();
  return (
    <div className="mb-2">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Length</span>
      <div className="flex gap-1">
        <input className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 text-sm outline-none focus:border-blue-500" value={data.length ?? ''} placeholder={drawn || 'e.g. 42 ft'}
          onFocus={armSnapshot} onChange={(e) => update(id, { length: e.target.value || undefined })} />
        {drawn && (
          <button className="shrink-0 rounded border border-gray-300 px-2 text-xs hover:bg-gray-50" onClick={() => { snapshot(); update(id, { length: drawn }); }} title="Use the length measured on the scaled drawing">
            Use {drawn}
          </button>
        )}
      </div>
      <label className="mt-1 flex items-center gap-1.5 text-xs text-gray-600">
        <input type="checkbox" checked={!!data.showLength} onChange={(e) => { snapshot(); update(id, { showLength: e.target.checked || undefined }); }} /> Show length on the cable
      </label>
      {!scale && <p className="text-[10px] text-gray-400">Set the page scale (right panel, nothing selected) to measure runs from the drawing.</p>}
    </div>
  );
}

/** The link's speed: set here, or worked out from its ports ("Automatic (10G)"); faster links are drawn heavier. */
function CableSpeed({ edge }: { edge: CableEdge }) {
  const page = useCurrentPage();
  const update = useDiagram((s) => s.updateEdgeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const data = (edge.data ?? { cable: 'Cat6' }) as CableData;
  const auto = linkSpeed({ ...edge, data: { ...data, speed: undefined } }, new Map(page.nodes.map((n) => [n.id, n])), getStencilNow);
  return (
    <label className="mb-2 block">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Speed <span className="font-normal text-gray-400">(line weight)</span></span>
      <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={parseSpeed(data.speed) ?? ''} onChange={(e) => { snapshot(); update(edge.id, { speed: e.target.value || undefined }); }}>
        <option value="">{auto ? `Automatic (${auto}, from its ports)` : 'Not known'}</option>
        {SPEEDS.map((v) => <option key={v} value={v}>{v === '100M' ? '100 Mb/s' : `${v.replace('G', '')} Gb/s`}</option>)}
      </select>
    </label>
  );
}

function CableProps({ edge }: { edge: CableEdge }) {
  const id = edge.id;
  const data = (edge.data ?? { cable: 'Cat6' }) as CableData;
  const update = useDiagram((s) => s.updateEdgeData);
  const snapshot = useDiagram((s) => s.snapshot);
  return (
    <>
      <div className="mb-3 text-[11px] uppercase tracking-wide text-gray-500">Cable</div>
      <label className="mb-2 block">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Type</span>
        <div className="grid grid-cols-2 gap-1">
          {(Object.keys(CABLE_STYLES) as CableType[]).map((c) => (
            <button
              key={c}
              onClick={() => { snapshot(); update(id, { cable: c }); }}
              className={`flex items-center gap-1.5 rounded border px-2 py-1 text-xs ${data.cable === c ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}
            >
              <svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke={CABLE_STYLES[c].color} strokeWidth="2.5" strokeDasharray={CABLE_STYLES[c].dash} /></svg>
              {c}
            </button>
          ))}
        </div>
      </label>
      <CableColorEditor edges={[edge]} />
      <Field label="Label" value={data.label} onChange={(v) => update(id, { label: v })} />
      <CableFunction edges={[edge]} />
      <CableLength id={id} data={data} />
      <CableSpeed edge={edge} />
      <CableAdviceBox edge={edge} />
      <label className="mb-2 block">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Change <span className="font-normal text-gray-400">(current vs proposed)</span></span>
        <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={data.change ?? ''} onChange={(e) => { snapshot(); update(id, { change: (e.target.value || undefined) as CableData['change'] }); }}>
          <option value="">As its devices (stays, unless a device is planned or retired)</option>
          <option value="new">New: the job adds it</option>
          <option value="remove">Remove: the job takes it out</option>
        </select>
      </label>
      <Field label="VLAN(s)" value={data.vlan} onChange={(v) => update(id, { vlan: v })} mono list={VLAN_LIST} />
      <VlanOptions />
      <div className="flex gap-2">
        <label className="mb-2 block flex-1">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Route</span>
          <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={data.route ?? 'step'} onChange={(e) => { snapshot(); update(id, { route: e.target.value as CableRoute }); }}>
            <option value="step">Right angles (around devices)</option>
            <option value="straight">Straight</option>
            <option value="curved">Curved</option>
          </select>
        </label>
        <label className="mb-2 block flex-1">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Arrows</span>
          <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={data.arrows ?? 'none'} onChange={(e) => { snapshot(); update(id, { arrows: e.target.value as CableArrows }); }}>
            <option value="none">None</option>
            <option value="end">At end</option>
            <option value="start">At start</option>
            <option value="both">Both ends</option>
          </select>
        </label>
      </div>
      <LayerSelect value={data.layer} onChange={(layer) => { snapshot(); update(id, { layer }); }} />
    </>
  );
}

/** The jacket colour to order, and what the cable should be (type, cord length) from what it connects, with Apply. */
function CableAdviceBox({ edge }: { edge: CableEdge }) {
  const project = useCurrentProject();
  const pg = useCurrentPage();
  const update = useDiagram((s) => s.updateEdgeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const data = (edge.data ?? { cable: 'Cat6' }) as CableData;
  const spots = useMemo(() => rackSpots(project), [project.racks]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!isPhysical(data.cable ?? 'Cat6')) return null;
  const adv = adviseCable(edge, pg.nodes, getStencil, spots, project.cableColors);
  const auto = adviseCable({ ...edge, data: { ...data, jacket: undefined } }, pg.nodes, getStencil, spots, project.cableColors).jacket;
  const patch: Partial<CableData> = { ...(adv.type ? { cable: adv.type } : {}), ...(adv.cordFt !== undefined ? { length: `${adv.cordFt} ft` } : {}) };
  const tips = [adv.type && `${adv.type}: ${adv.why}`, adv.cordFt !== undefined && `${adv.cordFt} ft cord (in the same rack)`].filter(Boolean) as string[];
  return (
    <>
      <label className="mb-2 block" title="The colour of the cable to order (Bill of Materials). Automatic follows what the cable does: blue data, yellow PoE, red uplinks, green WAN…">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Jacket colour</span>
        <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" aria-label="Jacket colour" value={data.jacket ?? ''}
          onChange={(e) => { snapshot(); update(edge.id, { jacket: (e.target.value || undefined) as Jacket | undefined }); }}>
          <option value="">Automatic ({jacketLabel(auto)?.toLowerCase() ?? 'none'})</option>
          {JACKETS.map((j) => <option key={j.value} value={j.value}>{j.label}</option>)}
        </select>
      </label>
      {tips.length > 0 && (
        <div className="mb-2 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900" role="note" aria-label="Cable recommendation">
          <div className="font-medium">Recommended</div>
          {tips.map((t) => <div key={t}>{t}</div>)}
          <button className="mt-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-xs hover:bg-amber-100" onClick={() => { snapshot(); update(edge.id, patch); }}>Apply</button>
        </div>
      )}
    </>
  );
}

const SWATCHES = ['transparent', '#ffffff', '#f3f4f6', '#dbeafe', '#dcfce7', '#fef9c3', '#fee2e2', '#ede9fe', '#93c5fd', '#374151', '#111827'];

function ShapeProps({ node }: { node: ShapeNode }) {
  const pageNodes = useCurrentPage().nodes;
  const update = useDiagram((s) => s.updateNodeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const d = node.data;
  const scale = useCurrentPage().scale;
  const set = (patch: Partial<ShapeData>) => { snapshot(); update(node.id, patch); };
  const swatchRow = (label: string, key: 'fill' | 'stroke' | 'textColor') => (
    <div className="mb-2">
      <span className="mb-0.5 block text-[11px] font-medium text-gray-500">{label}</span>
      <div className="flex flex-wrap gap-1">
        {SWATCHES.filter((c) => key !== 'textColor' || c !== 'transparent').map((c) => (
          <button
            key={c}
            onClick={() => set({ [key]: c })}
            className={`h-5 w-5 rounded border ${d[key] === c ? 'ring-2 ring-blue-500 ring-offset-1' : 'border-gray-300'}`}
            style={{ background: c === 'transparent' ? 'repeating-conic-gradient(#e5e7eb 0 25%, #fff 0 50%) 0 0/8px 8px' : c }}
            aria-label={c === 'transparent' ? 'None' : c}
            title={c === 'transparent' ? 'None' : c}
          />
        ))}
      </div>
    </div>
  );
  return (
    <>
      <div className="mb-3 text-[11px] uppercase tracking-wide text-gray-500">{d.kind === 'fixture' ? `Floor plan · ${fixtureDef(d.fixture)?.label ?? 'Fixture'}` : `Shape · ${d.kind}`}</div>
      {d.kind === 'fixture' && scale && node.width && node.height && (
        <p className="mb-2 text-[11px] text-gray-500">Size: {realLength(node.width, scale)} × {realLength(node.height, scale)}. Drag its handles to fit the room.</p>
      )}
      {d.kind === 'table' ? (
        <p className="mb-2 text-[11px] text-gray-500">Double-click a cell to type in it (Tab = next cell). Add or delete rows and columns on the Shape tab.</p>
      ) : (
      <label className="mb-2 block">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">{d.kind === 'fixture' && /^cubicle|^desk/.test(d.fixture ?? '') ? 'Seat or desk label, e.g. C-12 (or double-click)' : 'Text (or double-click the shape)'}</span>
        <textarea className="w-full rounded border border-gray-300 px-2 py-1 text-sm outline-none focus:border-blue-500" rows={3} value={d.text} onFocus={armSnapshot} onChange={(e) => update(node.id, { text: e.target.value })} />
      </label>
      )}
      <label className="mb-2 block">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Text size: {d.fontSize}px</span>
        <input type="range" min={8} max={48} className="w-full" value={d.fontSize} onPointerDown={snapshot} onChange={(e) => update(node.id, { fontSize: Number(e.target.value) })} />
      </label>
      {d.kind !== 'text' && swatchRow('Fill', 'fill')}
      {d.kind !== 'text' && swatchRow('Border', 'stroke')}
      {swatchRow('Text color', 'textColor')}
      {d.kind !== 'text' && d.kind !== 'table' && (
        <>
          <label className="mb-2 block">
            <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Fill transparency: {d.fillTransparency ?? 0}%</span>
            <input type="range" min={0} max={100} step={5} className="w-full" value={d.fillTransparency ?? 0} onPointerDown={snapshot} onChange={(e) => update(node.id, { fillTransparency: Number(e.target.value) || undefined })} />
          </label>
          <label className="mb-2 flex items-center gap-1.5 text-sm"><input type="checkbox" checked={!!d.gradient} onChange={(e) => set({ gradient: e.target.checked || undefined })} /> Gradient fill</label>
          <label className="mb-2 block">
            <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Line pattern</span>
            <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={patternOf(d)} onChange={(e) => set({ linePattern: e.target.value as LinePattern, dashed: undefined })}>
              {LINE_PATTERNS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          {d.kind === 'rect' && (
            <label className="mb-2 block">
              <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Rounded corners: {d.rounding ?? 0}px</span>
              <input type="range" min={0} max={40} className="w-full" value={d.rounding ?? 0} onPointerDown={snapshot} onChange={(e) => update(node.id, { rounding: Number(e.target.value) || undefined })} />
            </label>
          )}
        </>
      )}
      {d.kind === 'callout' && (
        <label className="mb-2 block">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Points to</span>
          <select className="w-full rounded border border-gray-300 px-1.5 py-1 text-sm" value={d.target ?? ''} onChange={(e) => set({ target: e.target.value || undefined })}>
            <option value="">Nothing (free text)</option>
            {pageNodes.filter((n) => n.id !== node.id && n.type !== 'backdrop' && n.type !== 'measure').map((n) => (
              <option key={n.id} value={n.id}>{n.type === 'device' ? n.data.name : n.type === 'zone' ? `Zone: ${n.data.title}` : n.type === 'shape' ? `Shape: ${n.data.text || n.data.kind}` : 'Note'}</option>
            ))}
          </select>
          <span className="text-[10px] text-gray-400">It moves along when you move what it points to.</span>
        </label>
      )}
      {d.kind === 'door' && (
        <div className="mb-2">
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={!!d.double} onChange={(e) => useDiagram.getState().setDoubleDoor(node.id, e.target.checked)} /> Double door</label>
          {!d.double && (
            <div className="mt-1 flex items-center gap-1 text-sm" role="group" aria-label="Hinge">
              <span className="mr-1 text-[11px] font-medium text-gray-500">Hinge</span>
              {([['Left', false], ['Right', true]] as const).map(([label, f]) => (
                <button key={label} aria-pressed={!!d.flip === f} className={`rounded border px-2 py-0.5 text-xs ${!!d.flip === f ? 'border-blue-400 bg-blue-50' : 'border-gray-300 hover:bg-gray-50'}`}
                  onClick={() => { if (!!d.flip !== f) set({ flip: f || undefined }); }}>{label}</button>
              ))}
            </div>
          )}
        </div>
      )}
      {d.kind === 'door' && (
        <label className="mb-2 block">
          <span className="mb-0.5 flex justify-between text-[11px] font-medium text-gray-500"><span>Open</span><span>{d.doorOpen ?? 100}%</span></span>
          <input type="range" min={0} max={100} step={5} className="w-full" value={d.doorOpen ?? 100} aria-label="How far the door is open"
            onChange={(e) => { const v = Number(e.target.value); set({ doorOpen: v >= 100 ? undefined : v }); }} />
        </label>
      )}
      {d.kind !== 'callout' && d.kind !== 'table' && (
        <div className="mb-2">
          <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Angle{d.kind === 'arrow' ? ' (0° points right)' : ''}</span>
          <div className="flex items-center gap-1">
            <input
              type="number" min={0} max={359} aria-label="Angle (degrees)" className="w-20 rounded border border-gray-300 px-1.5 py-1 text-sm" value={Math.round(d.rotation ?? 0)}
              onFocus={armSnapshot}
              onChange={(e) => set({ rotation: ((Number(e.target.value) % 360) + 360) % 360 })}
            />
            <span className="text-sm text-gray-500">°</span>
            {[0, 90, 180, 270].map((a) => (
              <button key={a} className={`rounded border px-1.5 py-0.5 text-xs ${Math.round(d.rotation ?? 0) === a ? 'border-blue-400 bg-blue-50' : 'border-gray-300 hover:bg-gray-50'}`} onClick={() => set({ rotation: a })}>{a}°</button>
            ))}
          </div>
          <input type="range" min={0} max={359} step={1} className="mt-1 w-full" aria-label="Turn (slider)" value={Math.round(d.rotation ?? 0)}
            onPointerDown={armSnapshot} onKeyDown={armSnapshot} onChange={(e) => set({ rotation: Number(e.target.value) })} />
          <span className="text-[10px] text-gray-400">Or drag the round handle above the selected shape all the way round (hold Shift for 15° steps).</span>
        </div>
      )}
      <LayerSelect value={d.layer} onChange={(layer) => set({ layer })} />
      <div className="mb-2"><PositionEditor id={node.id} /></div>
      <LinkField nodeId={node.id} value={d.link} />
      <MoreLinks nodeId={node.id} links={d.moreLinks} />
      <p className="mt-2 text-[10px] text-gray-400">Drag from a blue dot on its edge to draw an arrow to another shape or device.</p>
    </>
  );
}

/** Settings for the page on the canvas, including a floor plan / photo backdrop. */
function PageProps() {
  const pg = useCurrentPage();
  const { renamePage, setBackdrop, updateBackdrop, snapshot } = useDiagram.getState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const bd = pg.nodes.find((n): n is BackdropNode => n.type === 'backdrop');

  const onFile = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try {
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') await insertPdfBackdrop(f);
      else {
        const img = await loadImageFile(f);
        setBackdrop(img.dataUrl, img.width, img.height);
      }
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb-3 text-[11px] uppercase tracking-wide text-gray-500">Page · {pg.kind === 'floorplan' ? 'Floor plan' : pg.kind === 'logical' ? 'Logical network (drawn from the IP Plan and device IPs)' : 'Network diagram'}</div>
      <Field label="Page name" value={pg.name} onChange={(v) => renamePage(pg.id, v)} />
      <span className="mb-1 block text-[11px] font-medium text-gray-500">{pg.kind === 'floorplan' ? 'Floor plan image' : 'Background image (optional)'}</span>
      {bd ? (
        <div className="space-y-2 rounded border border-gray-200 p-2 text-xs">
          {/* eslint-disable-next-line @next/next/no-img-element -- preview of the user's image */}
          <img src={bd.data.image} alt="" className="max-h-24 w-full rounded object-contain" />
          <label className="block">
            Opacity {Math.round(bd.data.opacity * 100)}%
            <input type="range" min={10} max={100} className="w-full" value={Math.round(bd.data.opacity * 100)} onPointerDown={snapshot}
              onChange={(e) => updateBackdrop({ opacity: Number(e.target.value) / 100 })} />
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={bd.data.locked} onChange={(e) => updateBackdrop({ locked: e.target.checked })} />
            Locked (unlock to move or resize it)
          </label>
          <div className="flex gap-2">
            <button className="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onClick={() => fileRef.current?.click()}>Replace…</button>
            <button className="rounded border border-red-200 px-2 py-0.5 text-red-600 hover:bg-red-50" onClick={() => updateBackdrop(null)}>Remove</button>
          </div>
        </div>
      ) : (
        <button
          disabled={busy}
          className="w-full rounded border border-dashed border-gray-400 bg-gray-50 px-2 py-2 text-xs text-gray-700 hover:bg-gray-100 disabled:opacity-50"
          onClick={() => fileRef.current?.click()}
        >
          {busy ? 'Loading…' : '+ Add image (floor plan, site photo, PNG/JPG/SVG)'}
        </button>
      )}
      <input ref={fileRef} type="file" hidden accept=".png,.jpg,.jpeg,.webp,.svg,image/*,.pdf,application/pdf" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <ScaleProps />
    </>
  );
}

/** Drawing scale of the page, for dimension lines and cable lengths on floor plans. */
function ScaleProps() {
  const pg = useCurrentPage();
  const setPageScale = useDiagram((s) => s.setPageScale);
  const sc = pg.scale;
  // Per 100 diagram units, which is roughly one device width; easier to read than per pixel.
  const per100 = sc ? +(sc.perPx * 100).toPrecision(4) : '';
  return (
    <div className="mt-3">
      <span className="mb-1 block text-[11px] font-medium text-gray-500">Drawing scale</span>
      {sc ? (
        <div className="space-y-1 text-xs">
          <div className="flex items-center gap-1">
            100 units =
            <input className="w-16 rounded border border-gray-300 px-1 py-0.5" type="number" min={0} step="any" defaultValue={per100} key={`${per100}${sc.unit}`}
              onBlur={(e) => { const v = Number(e.target.value); if (v > 0) setPageScale({ ...sc, perPx: v / 100 }); }} aria-label="Real distance per 100 diagram units" />
            <select className="rounded border border-gray-300 px-1 py-0.5" value={sc.unit} onChange={(e) => setPageScale({ ...sc, unit: e.target.value as LengthUnit, perPx: e.target.value === sc.unit ? sc.perPx : e.target.value === 'm' ? sc.perPx * 0.3048 : sc.perPx / 0.3048 })} aria-label="Unit">
              <option value="ft">feet</option>
              <option value="m">metres</option>
            </select>
          </div>
          <div className="flex gap-3">
            <button className="text-blue-600 hover:underline" onClick={() => window.dispatchEvent(new Event(SET_SCALE_EVENT))}>Set again from the drawing…</button>
            <button className="text-gray-500 hover:underline" onClick={() => setPageScale(null)}>Remove</button>
          </div>
        </div>
      ) : (
        <>
          <button className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-700 hover:bg-gray-50" onClick={() => window.dispatchEvent(new Event(SET_SCALE_EVENT))}>
            Set scale… (click two points a known distance apart)
          </button>
          <p className="mt-1 text-[10px] text-gray-400">Lets dimension lines and cables show real lengths, e.g. for cable runs on a floor plan.</p>
        </>
      )}
    </div>
  );
}

function ProjectProps() {
  const p = useCurrentProject();
  const update = useDiagram((s) => s.updateProject);
  const devices = allDevices(p).length;
  const cables = p.pages.reduce((n, pg) => n + pg.edges.length, 0);
  return (
    <>
      <div className="mb-3 text-[11px] uppercase tracking-wide text-gray-500">Client</div>
      <Field label="Client name" value={p.name} onChange={(v) => update({ name: v })} />
      <Field label="Site" value={p.site} onChange={(v) => update({ site: v })} />
      <Field label="Address" value={p.address} onChange={(v) => update({ address: v })} />
      <Field label="On-site contact" value={p.contact} onChange={(v) => update({ contact: v })} />
      <Field label="Notes" value={p.notes} onChange={(v) => update({ notes: v })} area />
      <p className="mt-3 text-xs text-gray-500">{devices} devices · {cables} cables · {p.pages.length} page{p.pages.length === 1 ? '' : 's'}</p>
      <p className="mt-1 text-[10px] text-gray-400">Select a device or cable to edit it.</p>
      <hr className="my-4 border-gray-200" />
      <TitleBlockProps />
      <hr className="my-4 border-gray-200" />
      <div className="mb-1 text-[11px] uppercase tracking-wide text-gray-500">Header &amp; footer</div>
      <HeaderFooterEditor />
    </>
  );
}

/** The revision history: newest first; "New revision" adds the next one (A → B, 1 → 2) dated today. */
function RevisionHistory() {
  const tb = useCurrentProject().titleBlock;
  const update = useDiagram((s) => s.updateTitleBlock);
  const revs = tb?.revisions ?? [];
  const [note, setNote] = useState('');
  const add = () => {
    const first = !revs.length && tb?.revision ? [{ rev: tb.revision, date: tb.date || '', by: tb.author, note: 'Earlier revision' }] : [];
    const base = { ...tb!, revisions: first.length ? first : revs };
    update({ revisions: [...base.revisions, newRevision(base, note.trim() || (revs.length || first.length ? 'Updated' : 'Issued'))] });
    setNote('');
  };
  const edit = (i: number, patch: Partial<Revision>) => update({ revisions: revs.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  return (
    <div className="mt-3">
      <span className="mb-1 block text-[11px] font-medium text-gray-500">Revision history</span>
      <div className="flex gap-1">
        <input className="min-w-0 flex-1 rounded border border-gray-300 px-1.5 py-0.5 text-xs outline-none focus:border-blue-500" placeholder="What changed (e.g. Added Floor 2 switch)" value={note}
          onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button className="shrink-0 rounded bg-blue-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-blue-700" onClick={add} title={`Add revision ${nextRevision(currentRevision(tb))}, dated today`}>New revision</button>
      </div>
      {revs.length > 0 && (
        <table className="mt-1.5 w-full text-[11px]">
          <tbody>
            {[...revs].map((r, i) => ({ r, i })).reverse().map(({ r, i }) => (
              <tr key={i} className="border-t border-gray-100 align-top">
                <td className="w-8 py-0.5 pr-1 font-semibold">{r.rev}</td>
                <td className="w-20 py-0.5 pr-1 text-gray-500">{r.date}</td>
                <td className="py-0.5"><input className="w-full rounded border border-transparent px-0.5 hover:border-gray-300 focus:border-blue-500" value={r.note} onChange={(e) => edit(i, { note: e.target.value })} aria-label={`Revision ${r.rev} description`} /></td>
                <td className="w-4 py-0.5"><button className="text-gray-400 hover:text-red-600" title="Remove this revision" onClick={async () => { if (await ask(`Remove revision ${r.rev}${r.note ? ` ("${r.note}")` : ''} from the revision history? You can undo this with Ctrl+Z.`)) update({ revisions: revs.filter((_, k) => k !== i) }); }}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Title block printed along the bottom of every PDF and printed page. */
function TitleBlockProps() {
  const tb = useCurrentProject().titleBlock;
  const update = useDiagram((s) => s.updateTitleBlock);
  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wide text-gray-500">Title block</span>
        <label className="flex items-center gap-1 text-xs text-gray-700">
          <input type="checkbox" checked={!!tb?.show} onChange={(e) => update({ show: e.target.checked })} />
          Show
        </label>
      </div>
      {tb?.show ? (
        <>
          <Field label="Prepared by (your company)" value={tb.preparedBy} onChange={(v) => update({ preparedBy: v })} />
          <div className="flex gap-2">
            <Field label="Drawn by" value={tb.author} onChange={(v) => update({ author: v })} />
            {tb.revisions?.length
              ? <div className="mb-2 flex-1"><span className="mb-0.5 block text-[11px] font-medium text-gray-500">Revision</span><div className="px-1 py-1 text-sm font-semibold">{currentRevision(tb)}</div></div>
              : <Field label="Revision" value={tb.revision} onChange={(v) => update({ revision: v })} />}
          </div>
          <Field label="Document number" value={tb.docNumber} onChange={(v) => update({ docNumber: v || undefined })} />
          <label className="mb-2 block">
            <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Date</span>
            <input className="w-full rounded border border-gray-300 px-2 py-1 text-sm outline-none focus:border-blue-500" value={tb.date ?? ''} placeholder="Day of printing" onChange={(e) => update({ date: e.target.value })} />
          </label>
          <p className="text-[10px] text-gray-400">Printed along the bottom of every PDF and printed page, with the client, site, drawing name, sheet number (NW-01, RK-01…) and page number.</p>
          <RevisionHistory />
          <label className="mb-2 mt-3 flex items-start gap-2 text-xs text-gray-700">
            <input type="checkbox" className="mt-0.5" checked={tb.cover !== false} onChange={(e) => update({ cover: e.target.checked ? undefined : false })} />
            <span>PDF report as a document set<span className="block text-[10px] text-gray-400">A cover page, then an index of every sheet with its number and page, and the revision history.</span></span>
          </label>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-[11px] font-medium text-gray-500">Logo on the cover</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {tb.logo && <img src={tb.logo} alt="Logo" className="h-6 max-w-24 object-contain" />}
            <label className="cursor-pointer rounded border border-gray-300 px-1.5 py-0.5 text-[11px] hover:bg-gray-50">
              {tb.logo ? 'Change…' : 'Choose…'}
              <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                if (f.size > 1_500_000) { notify('Please pick a logo under 1.5 MB.'); return; }
                const r = new FileReader();
                r.onload = () => update({ logo: String(r.result) });
                r.readAsDataURL(f);
              }} />
            </label>
            {tb.logo && <button className="text-[11px] text-gray-500 hover:text-red-600" onClick={() => update({ logo: undefined })}>Remove</button>}
          </div>
        </>
      ) : (
        <p className="text-[10px] text-gray-400">Add a title block (client, site, drawing, prepared by, revision, date, page number) to PDF reports and printouts.</p>
      )}
    </>
  );
}

/** One value for several items: shows it when they all agree, else "(several)"; Enter or leaving the box applies it to all. */
function MultiField({ label, values, onSet, mono, type }: { label: string; values: string[]; onSet: (v: string) => void; mono?: boolean; type?: string }) {
  const common = values.every((v) => v === values[0]) ? values[0] : null;
  const [draft, setDraft] = useState<string | null>(null);
  // Esc leaves the box without applying (blur runs before the cleared draft is seen, so it is told).
  const cancelled = useRef(false);
  const apply = () => { if (!cancelled.current && draft !== null && draft !== common) onSet(draft); cancelled.current = false; setDraft(null); };
  return (
    <label className="mb-1.5 flex items-center gap-1">
      <span className="w-24 shrink-0 truncate text-xs text-gray-600" title={label}>{label}</span>
      <input className={`min-w-0 flex-1 rounded border border-gray-300 px-1.5 py-1 text-xs outline-none focus:border-blue-500 ${mono ? 'font-mono' : ''}`} type={type ?? 'text'}
        value={draft ?? common ?? ''} placeholder={common === null ? '(several values)' : ''}
        onChange={(e) => setDraft(e.target.value)} onBlur={apply}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.preventDefault(); cancelled.current = true; setDraft(null); (e.target as HTMLInputElement).blur(); } }} aria-label={label} />
    </label>
  );
}

/** Shape Data for several devices at once: the common fields and the client's own fields (Define Shape Data). */
function MultiDeviceData({ nodes }: { nodes: DeviceNode[] }) {
  const s = useDiagram.getState();
  const defs = (useCurrentProject().fieldDefs ?? []).filter((d) => d.label.trim());
  const ids = nodes.map((n) => n.id);
  const key = (x: string) => x.trim().toLowerCase();
  const extraOf = (n: DeviceNode, label: string) => n.data.extraFields?.find((f) => key(f.label) === key(label))?.value ?? '';
  // A field kept for one category of device (Define Shape Data) is shown and set only for the selected devices of it.
  const customStencils = useDiagram((x) => x.customStencils);
  const nodesFor = (def: { category?: string }) => (def.category ? nodes.filter((n) => findStencil(n.data.stencilId, customStencils)?.category === def.category) : nodes);
  const setExtra = (label: string, value: string, only: DeviceNode[] = nodes) => s.mapDevices(only.map((n) => n.id), (d) => {
    const list = d.extraFields ?? [];
    const has = list.some((f) => key(f.label) === key(label));
    const next = (has ? list.map((f) => (key(f.label) === key(label) ? { ...f, value } : f)) : [...list, { label, value }]).filter((f) => f.value !== '' || !defs.some((x) => key(x.label) === key(f.label)));
    return { extraFields: next.length ? next : undefined };
  });
  const statuses = nodes.map((n) => n.data.status ?? 'active');
  const field = (label: string, k: 'model' | 'location' | 'assetTag' | 'notes' | 'purchaseDate' | 'warrantyEnd' | 'endOfLife', type?: string) => (
    <MultiField label={label} type={type} values={nodes.map((n) => (n.data[k] as string | undefined) ?? '')} onSet={(v) => s.updateDevicesData(ids, { [k]: v || undefined })} />
  );
  const num = (label: string, k: 'powerW' | 'weightLb') => (
    <MultiField label={label} values={nodes.map((n) => (n.data[k] === undefined ? '' : String(n.data[k])))} mono
      onSet={(v) => { const n = parseMeasureText(v, k === 'powerW' ? 'W' : 'lb'); if (v.trim() === '' || n !== undefined) s.updateDevicesData(ids, { [k]: n }); }} />
  );
  return (
    <div className="mb-4 rounded border border-gray-200 p-2">
      <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-gray-500">Shape Data · {nodes.length} devices</div>
      <label className="mb-1.5 flex items-center gap-1">
        <span className="w-24 shrink-0 text-xs text-gray-600">Status</span>
        <select className="min-w-0 flex-1 rounded border border-gray-300 px-1 py-1 text-xs" value={statuses.every((v) => v === statuses[0]) ? statuses[0] : ''}
          onChange={(e) => e.target.value && s.updateDevicesData(ids, { status: e.target.value as DeviceNode['data']['status'] })}>
          <option value="" disabled>(several values)</option>
          {DEVICE_STATUSES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
      </label>
      {field('Model', 'model')}
      {field('Location', 'location')}
      {field('Asset tag', 'assetTag')}
      {field('Purchased', 'purchaseDate', 'date')}
      {field('Warranty ends', 'warrantyEnd', 'date')}
      {field('End of life', 'endOfLife', 'date')}
      {num('Power (W)', 'powerW')}
      {num('Weight (lb)', 'weightLb')}
      {defs.map((d) => {
        const ns = nodesFor(d);
        if (!ns.length) return null;
        const label = ns.length < nodes.length ? `${d.label} (${ns.length} of ${nodes.length})` : d.label;
        return d.type === 'list' || d.type === 'yesno' ? (
          <label key={d.id} className="mb-1.5 flex items-center gap-1">
            <span className="w-24 shrink-0 truncate text-xs text-gray-600" title={label}>{label}</span>
            {(() => { const vals = ns.map((n) => extraOf(n, d.label)); const c = vals.every((v) => v === vals[0]) ? vals[0] : '__several__'; return (
              <select className="min-w-0 flex-1 rounded border border-gray-300 px-1 py-1 text-xs" value={c} onChange={(e) => setExtra(d.label, e.target.value, ns)} aria-label={label}>
                <option value={'__several__'} disabled>(several values)</option>
                <option value="">—</option>
                {(d.type === 'yesno' ? ['Yes', 'No'] : d.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ); })()}
          </label>
        ) : (
          <MultiField key={d.id} label={label} values={ns.map((n) => extraOf(n, d.label))} onSet={(v) => setExtra(d.label, v, ns)} mono={d.type === 'text'} type={d.type === 'number' ? 'number' : d.type === 'date' ? 'date' : 'text'} />
        );
      })}
      <p className="text-[10px] text-gray-400">Changes apply to all {nodes.length} selected devices (one Ctrl+Z).</p>
    </div>
  );
}

/** Cable type, VLAN and length for several cables at once. */
function MultiCableData({ edges }: { edges: CableEdge[] }) {
  const s = useDiagram.getState();
  const ids = edges.map((e) => e.id);
  const data = edges.map((e) => (e.data ?? { cable: 'Cat6' }) as CableData);
  const type = data.every((d) => d.cable === data[0].cable) ? data[0].cable : null;
  return (
    <div className="mb-4 rounded border border-gray-200 p-2">
      <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-gray-500">{edges.length} cables</div>
      <div className="mb-2 grid grid-cols-2 gap-1">
        {(Object.keys(CABLE_STYLES) as CableType[]).map((c) => (
          <button key={c} onClick={() => s.updateEdgesData(ids, { cable: c })}
            className={`flex items-center gap-1.5 rounded border px-2 py-1 text-xs ${type === c ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}>
            <svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke={CABLE_STYLES[c].color} strokeWidth="2.5" strokeDasharray={CABLE_STYLES[c].dash} /></svg>
            {c}
          </button>
        ))}
      </div>
      <MultiField label="VLAN(s)" values={data.map((d) => d.vlan ?? '')} onSet={(v) => s.updateEdgesData(ids, { vlan: v || undefined })} mono />
      <MultiField label="Label" values={data.map((d) => d.label ?? '')} onSet={(v) => s.updateEdgesData(ids, { label: v || undefined })} />
      <CableFunction edges={edges} />
    </div>
  );
}

/**
 * What the cable is for (worked out from its ends unless chosen) and what text it shows (the client's choice under
 * Design → Cable Text unless set here). Works for one cable or several.
 */
function CableFunction({ edges }: { edges: CableEdge[] }) {
  const nodes = useCurrentPage().nodes;
  const clientTag: CableTag = useCurrentProject().display?.cableTag ?? 'label';
  const ids = edges.map((e) => e.id);
  const set = (patch: Partial<CableData>) => { const s = useDiagram.getState(); s.snapshot(); s.updateEdgesData(ids, patch); };
  const auto = (e: CableEdge) => edgeRole(nodes, { ...e, data: { ...(e.data ?? { cable: 'Cat6' }), role: undefined } }, getStencilNow);
  const roles = edges.map((e) => e.data?.role ?? '');
  const role = roles.every((r) => r === roles[0]) ? roles[0] : 'mixed';
  const autoNames = [...new Set(edges.map((e) => roleLabel(auto(e)) ?? 'none'))];
  const autoText = autoNames.length === 1 ? (autoNames[0] === 'none' ? 'nothing found' : autoNames[0]) : 'per cable';
  const tags = edges.map((e) => e.data?.tag ?? '');
  const tag = tags.every((t) => t === tags[0]) ? tags[0] : 'mixed';
  const sel = 'w-full rounded border border-gray-300 px-1.5 py-1 text-sm';
  return (
    <div className="flex gap-2">
      <label className="mb-2 block flex-1">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Function</span>
        <select className={sel} value={role} onChange={(e) => set({ role: (e.target.value || undefined) as CableRole | 'none' | undefined })} title="What the cable is for. Auto works it out from the devices and ports at its ends.">
          {role === 'mixed' && <option value="mixed" disabled>Mixed</option>}
          <option value="">Auto ({autoText})</option>
          {CABLE_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          <option value="none">None</option>
        </select>
      </label>
      <label className="mb-2 block flex-1">
        <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Text on cable</span>
        <select className={sel} value={tag} onChange={(e) => set({ tag: (e.target.value || undefined) as CableTag | undefined })} title="What the cable's tag shows. The client's setting is under Design → Cable Text.">
          {tag === 'mixed' && <option value="mixed" disabled>Mixed</option>}
          <option value="">As the client ({CABLE_TAGS.find((t) => t.value === clientTag)?.label})</option>
          {CABLE_TAGS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </label>
    </div>
  );
}
const getStencilNow = (id: string) => findStencil(id, useDiagram.getState().customStencils);

const LINE_PATTERNS: { value: LinePattern; label: string }[] = [
  { value: 'solid', label: 'Solid' }, { value: 'dash', label: 'Dash' }, { value: 'dot', label: 'Dot' }, { value: 'dashdot', label: 'Dash-dot' },
];

/** A device placed as another shape's back view: fold it into the front device (cables move to its back ports). */
function CombineWithFront({ nodeId, stencilId }: { nodeId: string; stencilId: string }) {
  const front = useDiagram((s) => {
    const p = s.projects[s.currentId];
    const pg = p?.pages.find((x) => x.nodes.some((n) => n.id === nodeId));
    return pg?.nodes.find((n) => n.type === 'device' && n.id !== nodeId && findStencil(n.data.stencilId, s.customStencils)?.back?.id === stencilId)?.id;
  });
  const name = useDiagram((s) => (front ? activePage(s.projects[s.currentId]).nodes.find((n) => n.id === front)?.data.name : undefined));
  if (!front) return null;
  return (
    <div className="mb-2 rounded border border-blue-200 bg-blue-50 p-2 text-[11px] text-blue-900">
      This is the back view of {String(name ?? 'another device')}: they can be one device with both pictures (the back shows in the rack&apos;s rear view).
      <button className="mt-1 block rounded border border-blue-300 bg-white px-2 py-0.5 text-xs text-blue-800 hover:bg-blue-100"
        onClick={() => { const id = useDiagram.getState().combineWithFront(nodeId); if (id) useDiagram.getState().selectOnlyNode(id); }}>
        Combine with {String(name ?? 'its front')}
      </button>
    </div>
  );
}

export function PropertiesPanel() {
  const p = useCurrentPage();
  const update = useDiagram((s) => s.updateNodeData);
  const selNodes = p.nodes.filter((n) => n.selected);
  const selEdges = p.edges.filter((e) => e.selected);

  let body: React.ReactNode;
  if (selNodes.length + selEdges.length > 1) {
    body = (
      <>
        <p className="mb-3 text-sm text-gray-500">{selNodes.length + selEdges.length} items selected</p>
        {selNodes.filter((n) => n.type === 'device').length > 1 && <MultiDeviceData nodes={selNodes.filter((n): n is DeviceNode => n.type === 'device')} />}
        {selEdges.length > 1 && <MultiCableData edges={selEdges} />}
        {selNodes.length > 1 && <ArrangeButtons />}
        {selNodes.some((n) => n.type === 'device') && (
          <div className="mt-4">
            <LabelEditor nodes={selNodes.filter((n): n is DeviceNode => n.type === 'device')} />
            <InfoBoxEditor nodes={selNodes.filter((n): n is DeviceNode => n.type === 'device')} />
          </div>
        )}
        {selEdges.length > 0 && <div className="mt-4"><CableColorEditor edges={selEdges} /></div>}
      </>
    );
  } else if (selNodes[0]?.type === 'device') {
    body = <DeviceProps node={selNodes[0]} />;
  } else if (selNodes[0]?.type === 'zone') {
    const z = selNodes[0];
    body = (
      <>
        <div className="mb-3 text-[11px] uppercase tracking-wide text-gray-500">Zone</div>
        <Field label="Title" value={z.data.title} onChange={(v) => update(z.id, { title: v })} />
        <div className="flex gap-1">
          {['#3b82f6', '#16a34a', '#dc2626', '#ea580c', '#7c3aed', '#6b7280'].map((c) => (
            <button key={c} onClick={() => update(z.id, { color: c })} className={`h-6 w-6 rounded ${z.data.color === c ? 'ring-2 ring-offset-1' : ''}`} style={{ background: c }} aria-label={c} />
          ))}
        </div>
        <PositionEditor id={z.id} />
        <p className="mt-3 text-xs text-gray-500">A zone is a container: dragging it moves everything inside it.</p>
        <button className="mt-1 rounded border border-gray-300 px-2 py-1 text-xs hover:bg-gray-50" onClick={() => useDiagram.getState().fitZoneToContents(z.id)}>
          Fit to contents
        </button>
        <div className="mt-3"><LinkField nodeId={z.id} value={z.data.link} /><MoreLinks nodeId={z.id} links={z.data.moreLinks} /></div>
      </>
    );
  } else if (selNodes[0]?.type === 'note') {
    body = <p className="text-sm text-gray-500">Edit the note text directly on the canvas.</p>;
  } else if (selEdges[0]) {
    body = <CableProps edge={selEdges[0]} />;
  } else if (selNodes[0]?.type === 'shape') {
    body = <ShapeProps node={selNodes[0]} />;
  } else if (selNodes[0]?.type === 'measure') {
    const m = selNodes[0];
    const len = Math.hypot(m.data.dx, m.data.dy);
    body = (
      <>
        <div className="mb-3 text-[11px] uppercase tracking-wide text-gray-500">{m.data.variant === 'wall' ? 'Wall' : m.data.variant === 'line' ? 'Line' : 'Dimension line'}</div>
        <p className="mb-2 text-sm">{p.scale ? realLength(len, p.scale) : `${Math.round(len)} units (no scale set)`}</p>
        {m.data.variant === 'line' && (
          <div className="mb-2 space-y-2">
            <div className="flex flex-wrap gap-1">
              {['#374151', '#000000', '#2563eb', '#16a34a', '#dc2626', '#ea580c', '#7c3aed', '#9ca3af'].map((c) => (
                <button key={c} onClick={() => { useDiagram.getState().snapshot(); update(m.id, { color: c }); }} className={`h-6 w-6 rounded ${(m.data.color ?? '#374151') === c ? 'ring-2 ring-offset-1' : ''}`} style={{ background: c }} aria-label={c} />
              ))}
            </div>
            <label className="block">
              <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Width: {m.data.thickness ?? 2}</span>
              <input type="range" min={1} max={12} className="w-full" value={m.data.thickness ?? 2} onPointerDown={() => useDiagram.getState().snapshot()} onChange={(e) => update(m.id, { thickness: Number(e.target.value) })} />
            </label>
            <div className="flex flex-wrap gap-3 text-sm">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!m.data.dashed} onChange={(e) => { useDiagram.getState().snapshot(); update(m.id, { dashed: e.target.checked || undefined }); }} /> Dashed</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!m.data.arrowStart} onChange={(e) => { useDiagram.getState().snapshot(); update(m.id, { arrowStart: e.target.checked || undefined }); }} /> Arrow at start</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!m.data.arrowEnd} onChange={(e) => { useDiagram.getState().snapshot(); update(m.id, { arrowEnd: e.target.checked || undefined }); }} /> Arrow at end</label>
            </div>
            <LayerSelect value={m.data.layer} onChange={(layer) => update(m.id, { layer })} />
          </div>
        )}
        {m.data.variant === 'wall' && (
          <label className="mb-2 block">
            <span className="mb-0.5 block text-[11px] font-medium text-gray-500">Thickness: {p.scale ? realLength(m.data.thickness ?? 8, p.scale) : `${m.data.thickness ?? 8} units`}</span>
            <input type="range" min={2} max={40} className="w-full" value={m.data.thickness ?? 8} onPointerDown={() => useDiagram.getState().snapshot()} onChange={(e) => update(m.id, { thickness: Number(e.target.value) })} />
          </label>
        )}
        {m.data.variant === 'wall' && <WallMaterialField node={m} />}
        <Field label="Label (optional)" value={m.data.label} onChange={(v) => update(m.id, { label: v || undefined })} />
        <p className="text-[10px] text-gray-400">Drag the line to move it; drag its blue ends to stretch it (hold Shift to keep it straight).</p>
        <hr className="my-4 border-gray-200" />
        <ScaleProps />
      </>
    );
  } else if (selNodes[0]?.type === 'backdrop') {
    body = <PageProps />;
  } else {
    body = (
      <>
        <PageProps />
        <hr className="my-4 border-gray-200" />
        <ProjectProps />
      </>
    );
  }

  const lockedOne = selNodes.length === 1 && selNodes[0].type !== 'backdrop' && selNodes[0].data.locked;
  const title = selNodes.length + selEdges.length === 0 ? 'Page & Client' : selEdges.length && !selNodes.length ? 'Cable' : 'Shape Data';
  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-gray-300 bg-white">
      <div className="flex h-7 shrink-0 items-center justify-between border-b border-gray-300 bg-[#f3f3f3] px-2 text-[12px] font-semibold text-gray-700">
        {title}
        <button className="rounded px-1 text-gray-500 hover:bg-gray-200" onClick={() => setPref('propsPane', false)} title="Close (View → Task Panes to reopen)" aria-label="Close pane">×</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
      {lockedOne && (
        <div className="mb-3 flex items-center justify-between rounded bg-gray-100 px-2 py-1 text-xs text-gray-700">
          Locked: it can&apos;t be moved or deleted.
          <button className="text-blue-600 hover:underline" onClick={() => useDiagram.getState().setSelectionLocked(false)}>Unlock</button>
        </div>
      )}
      {body}
      </div>
    </aside>
  );
}
