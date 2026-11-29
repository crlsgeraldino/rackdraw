'use client';

/*
 * The canvas items of a Logical network page (lib/logicalView.ts): zone bands, network (VLAN / subnet) boxes and the
 * ISP / router devices, made from the client's data on every change. They can be dragged (positions are saved on the
 * page) but not edited here; double-click a device to go to it on its own page.
 */
import { Handle, Position, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { useMemo } from 'react';
import { IconArt } from '@/lib/stencils';
import { logicalKind, logicalSrc } from '@/lib/logicalIcon';
import { logicalLayout, logicalModel, LV, type LvMember, type LvSubnet } from '@/lib/logicalView';
import type { Page, Project } from '@/lib/types';
import { getStencil } from '@/store/useDiagramStore';

const hidden = { opacity: 0, width: 6, height: 6, minWidth: 0, minHeight: 0, border: 0 };

/** A device's picture: its icon, or the network symbol of a front-panel device. */
export function DevicePicture({ stencilId, size }: { stencilId: string; size: number }) {
  const st = getStencil(stencilId);
  if (!st || st.style === 'icon') return <IconArt id={st?.id ?? 'server'} size={size} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={logicalSrc(logicalKind(st))} alt="" draggable={false} style={{ maxWidth: size, maxHeight: size }} className="pointer-events-none select-none" />;
}

type ZoneData = { label: string; color: string };
function LvZoneView({ data }: NodeProps<Node<ZoneData>>) {
  return (
    <div className="nc-lv-zone h-full w-full rounded-lg border-2" style={{ borderColor: data.color, background: `${data.color}0d` }}>
      <div className="px-3 pt-1.5 text-[12px] font-bold uppercase tracking-wider" style={{ color: data.color }}>{data.label}</div>
    </div>
  );
}

type NetData = { net: LvSubnet };
function LvNetView({ data }: NodeProps<Node<NetData>>) {
  const s = data.net;
  const shown = s.members.slice(0, LV.maxRows);
  const sub = [s.cidr, s.gateway && `GW ${s.gateway}`].filter(Boolean).join(' · ');
  return (
    <div className="nc-lv-net h-full w-full overflow-hidden rounded-md border bg-white shadow-sm" style={{ borderColor: s.color }}>
      <Handle type="target" position={Position.Top} id="t" style={hidden} />
      <div className="px-2.5 py-1.5 text-white" style={{ background: s.color, height: LV.header - 8 }}>
        <div className="truncate text-[13px] font-bold">{s.vlan ? `VLAN ${s.vlan} · ` : ''}{s.name}</div>
        <div className="truncate font-mono text-[10.5px] opacity-95">{sub || (s.inferred ? 'from device IPs' : 'no subnet set')}</div>
        {s.dhcp && <div className="truncate font-mono text-[10.5px] opacity-90">DHCP {s.dhcp}</div>}
      </div>
      <div className="px-2 pt-1.5">
        {shown.map((m) => <MemberRow key={m.id} m={m} />)}
        {s.members.length > shown.length && <div className="text-[11px] text-gray-500" style={{ height: LV.row }}>+ {s.members.length - shown.length} more</div>}
        {!s.members.length && <div className="text-[11px] italic text-gray-400" style={{ height: LV.row }}>No devices with an IP here yet</div>}
      </div>
    </div>
  );
}

function MemberRow({ m }: { m: LvMember }) {
  return (
    <div className="flex items-center gap-1.5 text-[11.5px] text-gray-800" style={{ height: LV.row }}>
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center"><DevicePicture stencilId={m.stencilId} size={18} /></span>
      <span className="min-w-0 flex-1 truncate">{m.name}</span>
      {m.ip && <span className="shrink-0 font-mono text-[10.5px] text-gray-500">{m.ip}</span>}
    </div>
  );
}

type DevData = { dev: LvMember };
function LvDevView({ data }: NodeProps<Node<DevData>>) {
  const d = data.dev;
  return (
    <div className="nc-lv-dev flex h-full w-full flex-col items-center justify-start text-center" title="Double-click to go to this device">
      <Handle type="target" position={Position.Top} id="t" style={hidden} />
      <div className="flex h-[58px] w-full items-center justify-center"><DevicePicture stencilId={d.stencilId} size={64} /></div>
      <div className="mt-0.5 max-w-full truncate text-[12px] font-semibold text-gray-900">{d.name}</div>
      {d.ip && <div className="font-mono text-[10.5px] text-gray-500">{d.ip}</div>}
      <Handle type="source" position={Position.Bottom} id="b" style={hidden} />
    </div>
  );
}

function LvEmptyView() {
  return (
    <div className="w-[420px] rounded-lg border-2 border-dashed border-gray-300 bg-white/90 p-4 text-[13px] text-gray-600">
      <div className="mb-1 font-semibold text-gray-800">Nothing to draw yet</div>
      This page draws the client&apos;s networks by itself. Add VLANs and subnets in <b>Data → IP Plan</b>, or give devices IP addresses,
      and they appear here grouped into zones, with the firewall above them.
    </div>
  );
}

export const logicalNodeTypes = { lvZone: LvZoneView, lvNet: LvNetView, lvDev: LvDevView, lvEmpty: LvEmptyView };

/** The logical page's canvas items for the client, with dragged positions applied (saved ones, then `live`). */
export function useLogicalView(project: Project | null, page: Page, live: Record<string, { x: number; y: number }>) {
  const model = useMemo(() => (project ? logicalModel(project, getStencil) : null), [project]);
  return useMemo(() => {
    if (!model) return { nodes: [] as Node[], edges: [] as Edge[] };
    if (!model.subnets.length && !model.routers.length && !model.internet.length) {
      return { nodes: [{ id: 'lv:empty', type: 'lvEmpty', position: { x: 0, y: 0 }, data: {}, selectable: false, draggable: false }] as Node[], edges: [] as Edge[] };
    }
    const lay = logicalLayout(model, { ...(page.lvLayout ?? {}), ...live });
    const fixed = { selectable: false, connectable: false, deletable: false, focusable: false };
    const nodes: Node[] = [
      ...lay.zones.map((z) => ({ id: `lv:zone:${z.id}`, type: 'lvZone', position: { x: z.box.x, y: z.box.y }, width: z.box.w, height: z.box.h, zIndex: -10, data: { label: z.label, color: z.color }, ...fixed })),
      ...lay.subnets.map((s) => ({ id: `lv:net:${s.key}`, type: 'lvNet', position: { x: s.box.x, y: s.box.y }, width: s.box.w, height: s.box.h, data: { net: model.subnets.find((x) => x.key === s.key)! }, ...fixed })),
      ...lay.devices.map((d) => {
        const dev = [...model.internet, ...model.routers].find((x) => x.id === d.id)!;
        return { id: `lv:dev:${d.id}`, type: 'lvDev', position: { x: d.box.x, y: d.box.y }, width: d.box.w, height: d.box.h, data: { dev }, ...fixed };
      }),
    ];
    const edges: Edge[] = lay.links.map((l) => ({
      id: l.id, source: l.from, target: l.to, sourceHandle: 'b', targetHandle: 't', type: 'smoothstep',
      style: { stroke: l.color, strokeWidth: 2.5 }, label: l.label,
      labelStyle: { fontSize: 11, fontFamily: 'ui-monospace, monospace', fill: '#111827' },
      labelBgStyle: { fill: '#fff', stroke: l.color, strokeWidth: 1 }, labelBgPadding: [4, 2] as [number, number], labelBgBorderRadius: 3,
      selectable: false, deletable: false, focusable: false,
    }));
    return { nodes, edges };
  }, [model, page.lvLayout, live]);
}
