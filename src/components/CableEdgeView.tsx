'use client';

import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, getStraightPath, useReactFlow, useReactFlowStoreApi, type EdgeProps, type NodesStore } from '@xyflow/react';
import { memo, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { roundedPath, routeOrthogonal, type Obstacle, type Pt, type Side } from '@/lib/router';
import { INFO_GAP, overlaySize, overlayVersion, subscribeOverlays } from '@/lib/overlays';
import { ObstacleIndex, type ObstacleBox } from '@/lib/obstacleIndex';
import { lookStyle, type AppNode, type CableEdge, type DeviceData } from '@/lib/types';
import { getStencil, useDiagram } from '@/store/useDiagramStore';
import { cableText, deviceIndex, edgeRole, endPortName, type CableTag } from '@/lib/cableRole';
import { linkSpeed, SPEED_WIDTH } from '@/lib/redundancy';
import { cableChange, CHANGE_COLOR } from '@/lib/scenario';
import { activePage } from '@/lib/project';
import { JUMP_R, liveJumpsFor, liveJumpsRev, liveLaneIndex, publishDrawn, publishRoute, separateParallel, subscribeRoutes } from '@/lib/jumps';
import { useDisplay } from './useDisplay';

/** Items cables steer around: devices, notes and drawing shapes (not zones or the backdrop). */
const BLOCKING = new Set(['device', 'note', 'shape']);

/** How far (px) around a cable's two ends obstacles still count: the router's search grows into this area. */
const NEAR = 400;

/**
 * Every obstacle box on the canvas (items, device labels, info boxes) with a spatial index, worked out once per change
 * of the canvas and shared by all cables: each cable used to walk every item itself, on every change (cables × items
 * each time, which hung pages with thousands of devices). When nothing that matters moved, the same index is kept, so
 * each cable's own obstacle key is reused without looking at the boxes at all.
 */
let boxCache: { s: NodesStore; ov: number; index: ObstacleIndex } | null = null;
function obstacleIndex(s: NodesStore): ObstacleIndex {
  const ov = overlayVersion();
  if (boxCache && boxCache.s === s && boxCache.ov === ov) return boxCache.index;
  const boxes: ObstacleBox[] = [];
  const add = (id: string, x: number, y: number, w: number, h: number) =>
    boxes.push({ id, x, y, w, h, text: `${id},${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)};` });
  for (const n of s.nodeLookup.values()) {
    if (n.hidden || !BLOCKING.has(n.type ?? '')) continue;
    const w = n.measured?.width, h = n.measured?.height;
    if (!w || !h) continue;
    const { x, y } = n.internals.positionAbsolute;
    add(n.id, x, y, w, h);
    if (n.type !== 'device') continue;
    // A device's label and info box sit outside its box; steer around them too (see DeviceLabel / DeviceInfoBox).
    const d = n.data as DeviceData;
    const label = overlaySize(`${n.id}|label`);
    if (label) {
      const o = d.labelOffset ?? { x: 0, y: 0 };
      const icon = !!getStencil(d.stencilId) && getStencil(d.stencilId)!.style === 'icon';
      if (icon && d.labelBeside) add(`${n.id}#label`, x - 8 - label.w + o.x, y + h / 2 - label.h / 2 + o.y, label.w, label.h);
      else add(`${n.id}#label`, (icon ? x + w / 2 - label.w / 2 : x) + o.x, y + h + 4 + o.y, label.w, label.h);
    }
    const info = d.infoBox?.show ? overlaySize(`${n.id}|info`) : undefined;
    if (info) {
      const o = d.infoBox?.offset ?? { x: 0, y: 0 };
      add(`${n.id}#info`, x + w + INFO_GAP + o.x, y + o.y, info.w, info.h);
    }
  }
  const fresh = new ObstacleIndex(boxes);
  const index = fresh.sameAs(boxCache?.index ?? null) ? boxCache!.index : fresh;
  boxCache = { s, ov, index };
  return index;
}

/** Ids of the items being dragged, worked out once per change of the canvas (not once per cable). */
let dragCache: { s: NodesStore; ids: Set<string> } | null = null;
function draggingIds(s: NodesStore): Set<string> {
  if (dragCache?.s === s) return dragCache.ids;
  const ids = new Set<string>();
  for (const n of s.nodeLookup.values()) if (n.dragging) ids.add(n.id);
  dragCache = { s, ids };
  return ids;
}

/** Changes of the canvas and of label / info box sizes (one subscription for both). */
function subscribeCanvas(store: { subscribe(cb: () => void): () => void }, cb: () => void) {
  const a = store.subscribe(cb), b = subscribeOverlays(cb);
  return () => { a(); b(); };
}

// Parsed obstacle lists, by key (cables near each other often share one), with the routes found among them: a cable
// whose ends and surroundings are back where they were (undo, switching back to a page, a look switched back) gets
// its route without searching again.
const cache = new Map<string, { list: Obstacle[]; routes: Map<string, Pt[] | null> }>();
function obstaclesFor(key: string) {
  const hit = cache.get(key);
  if (hit) return hit;
  const list = key.split(';').filter(Boolean).map((s) => {
    const [id, x, y, w, h] = s.split(',');
    // Labels and info boxes ("<device>#…") get a smaller gap so cables can still pass between them and the device.
    return { id, left: +x, top: +y, right: +x + +w, bottom: +y + +h, clearance: id.includes('#') ? 6 : undefined };
  });
  if (cache.size > 6000) cache.clear();
  const entry = { list, routes: new Map<string, Pt[] | null>() };
  cache.set(key, entry);
  return entry;
}

/** routeOrthogonal, remembered per obstacle list (same inputs, same route). */
function cachedRoute(a: Pt & { side: Side }, b: Pt & { side: Side }, key: string, ownA: string, ownB: string): Pt[] | null {
  const entry = obstaclesFor(key);
  const k = `${a.x},${a.y},${a.side},${b.x},${b.y},${b.side},${ownA},${ownB}`;
  if (entry.routes.has(k)) return entry.routes.get(k)!;
  const r = routeOrthogonal(a, b, entry.list, ownA, ownB);
  if (entry.routes.size > 200) entry.routes.clear();
  entry.routes.set(k, r);
  return r;
}

function CableEdgeView(props: EdgeProps<CableEdge>) {
  const { id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerStart, markerEnd, sourceHandleId, targetHandleId } = props;
  const route = data?.route ?? 'step';
  // While something is being dragged, cables don't re-route (that made dragging on big pages jerky): a cable on the
  // dragged item follows it as a plain right-angle line, the others keep their routes. All re-route on the drop.
  // Both values below are read straight from the canvas store, so a cable only re-renders when its own value changes
  // (not on every change of the canvas, nor whenever any label anywhere is measured).
  const { nodesStore } = useReactFlowStoreApi();
  const subscribe = useCallback((cb: () => void) => subscribeCanvas(nodesStore, cb), [nodesStore]);
  const dragState = useSyncExternalStore(subscribe, () => {
    const ids = draggingIds(nodesStore.getState());
    return !ids.size ? 0 : ids.has(source) || ids.has(target) ? 2 : 1;
  }, () => 0);
  // The obstacles near this cable, as a string (only right-angle cables are routed around devices).
  const keyMemo = useRef<{ index: ObstacleIndex | null; win: string; key: string }>({ index: null, win: '', key: '' });
  const liveKey = useSyncExternalStore(subscribe, () => {
    if (route !== 'step' || dragState !== 0) return null;
    const index = obstacleIndex(nodesStore.getState());
    const win = { left: Math.min(sourceX, targetX) - NEAR, top: Math.min(sourceY, targetY) - NEAR, right: Math.max(sourceX, targetX) + NEAR, bottom: Math.max(sourceY, targetY) + NEAR };
    const winKey = `${win.left},${win.top},${win.right},${win.bottom}`;
    const m = keyMemo.current;
    if (m.index !== index || m.win !== winKey) keyMemo.current = { index, win: winKey, key: index.keyFor(win) };
    return keyMemo.current.key;
  }, () => null);
  const lastKey = useRef('');
  if (liveKey !== null) lastKey.current = liveKey;
  const key = liveKey ?? lastKey.current;
  const frozen = useRef<Pt[] | null>(null);

  // Corner points of a right-angle route around obstacles (null: not routed, or no clear path).
  const pts = useMemo(() => {
    if (route !== 'step' || source === target || dragState === 2) return null;
    // Another item is moving: keep this route as it was (its ends haven't moved).
    if (dragState === 1 && frozen.current) return frozen.current;
    const r = cachedRoute(
      { x: sourceX, y: sourceY, side: sourcePosition as Side },
      { x: targetX, y: targetY, side: targetPosition as Side },
      key,
      source,
      target,
    );
    return r && r.length > 1 ? r : null;
  }, [route, key, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, dragState]);
  if (dragState === 0) frozen.current = pts;

  // Line jumps: share this route with the other cables and hop over the ones crossing it.
  const display = useDiagram((s) => s.projects[s.currentId]?.display);
  const jumpsOn = display?.lineJumps !== false;
  const jumpStyle = display?.jumpStyle ?? 'arc', jumpR = display?.jumpSize ?? JUMP_R, corners = display?.cableCorners ?? 8;
  // Every right-angle route is shared: for line jumps and for spacing parallel cables apart.
  useEffect(() => {
    // A cable on the item being dragged keeps its last shared route until the drop (no churn for the others).
    if (dragState !== 2) publishRoute(id, pts);
  }, [id, pts, dragState]);
  useEffect(() => () => { publishRoute(id, null); publishDrawn(id, null); }, [id]);
  // Spread into lanes where it would run on top of other cables. Worked out again whenever any cable's route changes,
  // but this cable re-renders only when its own lanes change (every cable used to re-render for every change).
  const lanedMemo = useRef<{ pts: Pt[] | null; ver: number; out: Pt[] | null }>({ pts: null, ver: -1, out: null });
  const laned = useSyncExternalStore(subscribeRoutes, () => {
    const m = lanedMemo.current, { rev: ver, idx } = liveLaneIndex();
    if (m.pts === pts && m.ver === ver) return m.out;
    const next = pts ? separateParallel(id, pts, idx) : null;
    const out = m.pts === pts && samePts(m.out, next) ? m.out : next;
    lanedMemo.current = { pts, ver, out };
    return out;
  }, () => null);
  useEffect(() => {
    publishDrawn(id, laned);
  }, [id, laned]);

  // Line jumps over the cables drawn across this one: the same way, re-rendering only when its own hops change.
  const jumpsMemo = useRef<{ laned: Pt[] | null; ver: number; look: string; key: string; out: Map<number, number[]> | undefined }>({ laned: null, ver: -1, look: '', key: '', out: undefined });
  const jumps = useSyncExternalStore(subscribeRoutes, () => {
    if (!laned || !jumpsOn) return undefined;
    const m = jumpsMemo.current, ver = liveJumpsRev(), look = `${jumpR}/${corners}`;
    if (m.laned === laned && m.ver === ver && m.look === look) return m.out;
    const next = liveJumpsFor(id, laned, jumpR, corners);
    const key = [...next].map(([k, xs]) => `${k}:${xs.join(',')}`).join(';');
    const out = m.laned === laned && m.key === key ? m.out : next;
    jumpsMemo.current = { laned, ver, look, key, out };
    return out;
  }, () => undefined);

  const [path, labelX, labelY] = useMemo((): [string, number, number] => {
    const pos = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition };
    if (route === 'straight') return getStraightPath(pos).slice(0, 3) as [string, number, number];
    if (route === 'curved') return getBezierPath(pos).slice(0, 3) as [string, number, number];
    if (laned) {
      const { d, mid } = roundedPath(laned, corners, jumps, jumpR, jumpStyle);
      return [d, mid.x, mid.y];
    }
    // No clear path (e.g. devices overlapping): fall back to a plain right-angle line.
    return getSmoothStepPath({ ...pos, borderRadius: 8, offset: 16 }).slice(0, 3) as [string, number, number];
  }, [route, laned, jumps, jumpStyle, jumpR, corners, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition]);

  const rf = useReactFlow();
  const update = useDiagram((s) => s.updateEdgeData);
  const snapshot = useDiagram((s) => s.snapshot);
  const dragging = useRef(false);
  const baseStyle = useDisplay().cable(data);
  // Faster links are drawn heavier (unless this cable has its own weight): its speed, or its ports' (lib/redundancy).
  const speed = useDiagram((s) => {
    const p = s.projects[s.currentId];
    return p ? linkSpeed({ source, target, sourceHandle: sourceHandleId, targetHandle: targetHandleId, data }, deviceIndex(activePage(p).nodes) as Map<string, AppNode>, getStencil) : undefined;
  });
  const sped = speed && !data?.weight ? { ...baseStyle, width: SPEED_WIDTH[speed] } : baseStyle;
  // Review → Scenario → Changes: a new cable green, one being taken out red and dashed.
  const change = useDiagram((s) => {
    const p = s.projects[s.currentId];
    return p?.display?.scenario === 'changes' ? cableChange({ source, target, data }, deviceIndex(activePage(p).nodes) as Map<string, AppNode>) : undefined;
  });
  const style = change ? { ...sped, color: CHANGE_COLOR[change], dash: change === 'remove' ? '7 4' : sped.dash } : sped;
  // Text on the cable: the client's choice (Design → Cable Text) unless this cable has its own; the function is only
  // worked out when the text shows it (a string from the store, so the cable re-draws only when it changes).
  const tag: CableTag = useDiagram((s) => data?.tag ?? s.projects[s.currentId]?.display?.cableTag ?? 'label');
  const role = useDiagram((s) => {
    if (tag !== 'role' && tag !== 'role-type') return undefined;
    const p = s.projects[s.currentId];
    return p ? edgeRole(activePage(p).nodes, { source, target, sourceHandle: sourceHandleId, targetHandle: targetHandleId, data }, getStencil) : undefined;
  });
  const text = cableText(data, role, tag);
  // Text position along the cable (Visio lets you drag connector text); the middle unless moved. Where the middle
  // would cover a device or its name (e.g. after Tidy packs rows close), the text slides along the cable to the
  // nearest clear spot.
  const at = data?.labelAt;
  const labelPt = useMemo(() => {
    if (at !== undefined) return pointAlong(path, at);
    const mid = { x: labelX, y: labelY };
    if (!laned || !text) return mid;
    return clearLabelSpot(path, mid, text.length, obstaclesFor(key).list);
  }, [path, at, labelX, labelY, laned, text, key]);
  const straightLine = useMemo(() => [{ x: sourceX, y: sourceY }, { x: targetX, y: targetY }], [sourceX, sourceY, targetX, targetY]);
  // Design → Cable Text → port names at the ends: the port each end plugs into, a little way along the cable.
  const endName = (nodeId: string, handle?: string | null) => (s: ReturnType<typeof useDiagram.getState>) => {
    const p = s.projects[s.currentId];
    if (!p?.display?.cablePorts) return '';
    const n = deviceIndex(activePage(p).nodes).get(nodeId);
    return endPortName(n, n ? getStencil(n.data.stencilId) : undefined, handle);
  };
  const portA = useDiagram(endName(source, sourceHandleId));
  const portB = useDiagram(endName(target, targetHandleId));
  // Measured along the route's corner points when there are some (the SVG path measuring this used was most of the
  // time Tidy took on big pages); curves and fallback lines are measured on the drawn path.
  const shape: Pt[] | string = laned ?? (route === 'straight' ? straightLine : path);
  const ends = useMemo(() => {
    if (!portA && !portB) return null;
    const m = typeof shape === 'string' ? measurePath(shape) : measureLine(shape);
    const len = m.getTotalLength();
    if (!Number.isFinite(len) || len < 1) return null;
    // Where a cable leaves its device vertically (cables side by side under a switch or above a server), the port
    // name is written along the cable so neighbours' names don't sit on top of each other; it starts just clear of
    // the device. Elsewhere it sits a little way along the cable, level.
    const at = (name: string, fromStart: boolean) => {
      const textLen = name.length * 4.9 + 4;
      const probeAt = (d: number) => m.getPointAtLength(fromStart ? d : len - d);
      const p0 = probeAt(2), p1 = probeAt(Math.min(len / 2, 10));
      const vertical = Math.abs(p1.y - p0.y) > Math.abs(p1.x - p0.x);
      const d = Math.min(len / 2.2, vertical ? 5 + textLen / 2 : Math.min(22, len / 4));
      const pt = probeAt(d);
      return { x: pt.x, y: pt.y, vertical };
    };
    return { a: at(portA, true), b: at(portB, false) };
  }, [shape, portA, portB]);

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerStart={markerStart}
        markerEnd={markerEnd}
        style={{
          stroke: style.color,
          strokeWidth: selected ? style.width + 2 : style.width,
          strokeDasharray: style.dash,
        }}
      />
      {text && (
        <EdgeLabelRenderer>
          <div
            data-edge-label={id}
            className="nodrag nopan pointer-events-auto absolute cursor-move whitespace-nowrap rounded border bg-white px-1.5 py-0.5 text-[10px] shadow-sm"
            style={{ transform: `translate(-50%, -50%) translate(${labelPt.x}px, ${labelPt.y}px)`, borderColor: style.color, color: style.color, ...lookStyle(data ?? {}) }}
            title="Drag along the cable to move the text · double-click to centre it"
            onPointerDown={(e) => {
              if (e.button !== 0 || id.startsWith('bg:')) return;
              e.stopPropagation();
              snapshot();
              dragging.current = true;
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!dragging.current) return;
              const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
              update(id, { labelAt: Math.round(nearestAlong(path, p) * 1000) / 1000 });
            }}
            onPointerUp={() => { dragging.current = false; }}
            onPointerCancel={() => { dragging.current = false; }}
            onDoubleClick={(e) => { e.stopPropagation(); snapshot(); update(id, { labelAt: undefined }); }}
          >
            {text}
          </div>
        </EdgeLabelRenderer>
      )}
      {ends && (
        <EdgeLabelRenderer>
          {([[portA, ends.a], [portB, ends.b]] as const).map(([name, pt], i) => name && (
            <div
              key={i}
              data-edge-label={id}
              className="nodrag nopan pointer-events-none absolute whitespace-nowrap rounded-sm border bg-white px-0.5 font-mono text-[8px] leading-tight"
              style={{ transform: `translate(-50%, -50%) translate(${pt.x}px, ${pt.y}px)${pt.vertical ? ' rotate(-90deg)' : ''}`, borderColor: style.color, color: '#374151' }}
            >
              {name}
            </div>
          ))}
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const samePts = (a: Pt[] | null, b: Pt[] | null) => !!a && !!b && a.length === b.length && a.every((p, i) => p.x === b[i].x && p.y === b[i].y);

/** A hidden SVG path for measuring cable paths (length, points along them). */
let probe: SVGPathElement | null = null;
function measurePath(d: string) {
  if (!probe) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden');
    probe = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.appendChild(probe);
    document.body.appendChild(svg);
  }
  probe.setAttribute('d', d);
  return probe;
}

/**
 * Where a cable's middle text goes: the middle when that is clear of the obstacles (devices, their names and info
 * boxes), else the nearest clear point along the cable (staying off its ends), else the middle.
 */
function clearLabelSpot(d: string, mid: { x: number; y: number }, chars: number, obstacles: Obstacle[]) {
  const hw = (chars * 5.6 + 12) / 2, hh = 10;
  const clear = (p: { x: number; y: number }) => !obstacles.some((o) => p.x + hw > o.left && p.x - hw < o.right && p.y + hh > o.top && p.y - hh < o.bottom);
  if (clear(mid)) return mid;
  for (let k = 1; k <= 7; k++) {
    for (const t of [0.5 - k * 0.05, 0.5 + k * 0.05]) {
      const p = pointAlong(d, t);
      if (clear(p)) return p;
    }
  }
  return mid;
}

/** Length of a polyline and points along it (what measurePath gives for an SVG path, without the DOM). */
export function measureLine(points: Pt[]) {
  const lens = points.slice(1).map((p, k) => Math.hypot(p.x - points[k].x, p.y - points[k].y));
  const total = lens.reduce((a, b) => a + b, 0);
  return {
    getTotalLength: () => total,
    getPointAtLength: (d: number) => {
      let rest = Math.max(0, Math.min(total, d));
      for (let k = 0; k < lens.length; k++) {
        if (rest <= lens[k] || k === lens.length - 1) {
          const t = lens[k] ? Math.min(1, rest / lens[k]) : 0;
          return { x: points[k].x + (points[k + 1].x - points[k].x) * t, y: points[k].y + (points[k + 1].y - points[k].y) * t };
        }
        rest -= lens[k];
      }
      return { x: points[0]?.x ?? 0, y: points[0]?.y ?? 0 };
    },
  };
}

/** Point a fraction `t` of the way along an SVG path. */
export function pointAlong(d: string, t: number) {
  const p = measurePath(d);
  const pt = p.getPointAtLength(Math.max(0, Math.min(1, t)) * p.getTotalLength());
  return { x: pt.x, y: pt.y };
}

/** Fraction along the path of the point nearest to `q` (kept off the very ends). */
function nearestAlong(d: string, q: { x: number; y: number }) {
  const p = measurePath(d);
  const len = p.getTotalLength();
  let best = 0.5, bestD = Infinity;
  for (let i = 0; i <= 200; i++) {
    const pt = p.getPointAtLength((i / 200) * len);
    const dd = (pt.x - q.x) ** 2 + (pt.y - q.y) ** 2;
    if (dd < bestD) { bestD = dd; best = i / 200; }
  }
  return Math.max(0.05, Math.min(0.95, best));
}

export const edgeTypes = { cable: memo(CableEdgeView) };
