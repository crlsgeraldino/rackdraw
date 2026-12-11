'use client';

import type { FixtureKind } from '@/lib/fixtures';
import { notify } from '@/components/MessageHost';
import { drawingCables } from '@/lib/rackOnly';
import { sanitizeClip } from '@/lib/sanitize';
import { modalOpen, useModalOpen } from '@/lib/modal';
import {
  ConnectionMode,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
} from '@xyflow/react';
import { DEFAULT_SETUP, sheetSize } from '@/lib/pageSetup';
import '@xyflow/react/style.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FIND_EVENT } from '@/lib/events';
import { usePref } from '@/lib/prefs';
import type { AppNode, CableEdge, ShapeKind } from '@/lib/types';
import { askText, PromptHost } from './PromptHost';
import { ChoiceHost } from './ChoiceHost';
import { HelpHost, WhatsNewHost } from './HelpDialog';
import { WifiOverlay } from './WifiPlan';
import { SwitchConfigHost } from './SwitchConfigDialog';
import { PortMapHost } from './PortMapDialog';
import { ChangeLogHost, ChangeLogRecorder } from './ChangeLogDialog';
import { DesktopFiles } from './DesktopFiles';
import { Toast } from './Toast';
import { PasswordHost } from './PasswordHost';
import { FocusLayer } from './FocusLayer';
import { ImpactLayer } from './FailureImpact';
import { saveClient } from '@/lib/fileSave';
import { ChangeShapeDialog } from './ChangeShapeDialog';
import { VersionsDialog } from './VersionsDialog';
import { NumberShapesDialog } from './NumberShapesDialog';
import { DeviceTable } from './DeviceTable';
import { useFollowLink } from './NodeBadges';
import { AutoConnectArrows, captureCableRoutes, DrawOverlay, GuidesLayer, PresentBar, splitCableAtDrop } from './CanvasTools';
import { setPresenting, setTool, usePresenting, type DrawTool } from '@/lib/tools';
import { setPainter, usePainter } from '@/lib/tools';
import { EDIT_TEXT_EVENT, openHelp } from '@/lib/events';
import { parseLength, scaleFrom, SET_SCALE_EVENT } from '@/lib/units';
import { CLIP_MIME, getStencil, portTaken, useCurrentPage, useCurrentProject, useDiagram, type Clipboard } from '@/store/useDiagramStore';
import { activePage } from '@/lib/project';
import { insertPictureFile } from '@/lib/pictures';
import { itemAlt } from '@/lib/altText';
import { edgeTypes } from './CableEdgeView';
import { PageSheet, RULER, Rulers } from './CanvasPage';
import { CheckPanel, OPEN_CHECK_EVENT } from './CheckPanel';
import { NavigatorPanel } from './NavigatorPanel';
import { CommentsPanel, OPEN_COMMENTS_EVENT } from './CommentsPanel';
import { ContextMenu, editStencil, type MenuTarget } from './ContextMenu';
import { FindBar } from './FindBar';
import { nodeTypes } from './nodes';
import { logicalNodeTypes, useLogicalView } from './LogicalNodes';
import { RedundancyOverlay } from './RedundancyOverlay';
import { CameraViews } from './CameraViews';
import { cableChange, deviceChange, hiddenIn } from '@/lib/scenario';
import { pageOf } from '@/lib/project';
import type { NodeChange, NodeChangeset } from '@xyflow/react';

/** Every kind of canvas item, including a Logical network page's (made from the client's data). */
const ALL_NODE_TYPES = { ...nodeTypes, ...logicalNodeTypes };
import { PageTabs } from './PageTabs';
import { DND_TYPE, INSERT_SHAPE_EVENT, Palette } from './Palette';
import { PropertiesPanel } from './PropertiesPanel';
import { RackView } from './RackView';
import { Ribbon } from './ribbon/Ribbon';
import { StatusBar } from './StatusBar';
import { useDisplay } from './useDisplay';
import { Legend } from './ViewMenu';
import { ErrorBoundary, OtherTabScreen, RecoveryScreen, SaveBanner } from './SafetyNet';
import { useSaveStatus } from '@/lib/persistence';
import { safeFitView } from '@/lib/fit';

export function Btn({ children, onClick, disabled, title }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="whitespace-nowrap rounded px-2 py-1 text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

const inField = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable]');
/**
 * The keyboard is on a control outside the drawing (a ribbon tab or button, a page tab, a Shapes window item...),
 * reached with the keyboard: its arrow keys and Delete are its own, not the drawing's. After a mouse click on a
 * button the drawing keeps them (the focus ring isn't shown then), as before.
 */
const onChromeControl = (t: EventTarget | null) => t instanceof HTMLElement && t !== document.body && !t.closest('.react-flow') && t.matches(':focus-visible');
/** Back to the drawing (after Find): the selected item, else the canvas. */
const focusDrawing = () => setTimeout(() => {
  const at = document.activeElement;
  if (at && at !== document.body) return;
  const flow = document.querySelector<HTMLElement>('.react-flow');
  const sel = flow?.querySelector<HTMLElement>('.react-flow__node.selected[tabindex], .react-flow__edge.selected[tabindex]');
  if (sel) return sel.focus({ preventScroll: true });
  if (flow && !flow.hasAttribute('tabindex')) flow.setAttribute('tabindex', '-1');
  flow?.focus({ preventScroll: true });
}, 0);

/** Readable text for other apps (tickets, email): one line per copied device, shape or note. */
function clipText(clip: Clipboard) {
  return clip.nodes
    .map((n) => {
      if (n.type === 'device') return [n.data.name, n.data.ip, n.data.model, n.data.serial].filter(Boolean).join('\t');
      if (n.type === 'shape') return n.data.text;
      if (n.type === 'note') return n.data.text;
      if (n.type === 'zone') return n.data.title;
      return '';
    })
    .filter(Boolean)
    .join('\r\n');
}

/** Copy/cut/paste of diagram items through the system clipboard (so it also works between RackDraw windows). */
function useClipboardEvents() {
  useEffect(() => {
    const { copySelected, cutSelected, paste } = useDiagram.getState();
    const put = (e: ClipboardEvent, clip: Clipboard | null) => {
      if (!clip) return;
      e.preventDefault();
      e.clipboardData?.setData(CLIP_MIME, JSON.stringify(clip));
      e.clipboardData?.setData('text/plain', clipText(clip));
    };
    const onCopy = (e: ClipboardEvent) => {
      if (!inField(e.target) && !window.getSelection()?.toString() && useDiagram.getState().view === 'diagram') put(e, copySelected());
    };
    const onCut = (e: ClipboardEvent) => {
      if (!modalOpen() && !inField(e.target) && !window.getSelection()?.toString() && useDiagram.getState().view === 'diagram') put(e, cutSelected());
    };
    const onPaste = (e: ClipboardEvent) => {
      if (modalOpen() || inField(e.target) || useDiagram.getState().view !== 'diagram') return;
      const raw = e.clipboardData?.getData(CLIP_MIME);
      // A screenshot or copied picture: put it on the page (Visio pastes pictures as shapes too).
      const file = !raw ? [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/')) : undefined;
      if (file) {
        e.preventDefault();
        void insertPictureFile(file);
        return;
      }
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as Clipboard;
        if (parsed?.format !== 'netcraft-clip') return;
        // Checked like a file: anything can be put on the clipboard.
        const clean = sanitizeClip(parsed);
        if (!clean) return;
        e.preventDefault();
        paste({ format: 'netcraft-clip', ...clean });
      } catch {
        // Not ours.
      }
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
}

/** Format Painter: the clicked item becomes the selection and gets the copied format. */
function paintOnto(kind: 'node' | 'edge', id: string) {
  const s = useDiagram.getState();
  const pageId = s.projects[s.currentId].activePageId;
  s.selectItem(pageId, kind, id);
  s.pasteFormat();
  if (!usePainter.getState().sticky) setPainter(false);
}

function Canvas() {
  const rf = useReactFlow<AppNode>();
  // Delete / Backspace never reach the drawing while a dialog is open over it.
  const dialogOpen = useModalOpen();
  const project = useCurrentProject();
  const page = useCurrentPage();
  const display = useDisplay();
  const painting = usePainter((p) => p.on);
  // Layer Properties: hidden layers are hidden on the canvas (and so in exports); locked layers can't be selected or
  // moved; non-printing layers are tagged so prints and picture exports leave them out.
  const layerProps = useMemo(() => {
    const locked = new Set<string>(), noPrint = new Set<string>();
    for (const l of project.layers ?? []) {
      if (l.locked) locked.add(l.id);
      if (l.print === false) noPrint.add(l.id);
    }
    return { locked, noPrint };
  }, [project.layers]);
  // Background page (Visio): its items are drawn behind this page's, and can't be selected or changed from here.
  const bgPage = page.backgroundId ? project.pages.find((p) => p.id === page.backgroundId && p.background) : undefined;
  const bg = useMemo(() => {
    if (!bgPage) return { nodes: [] as AppNode[], edges: [] as CableEdge[] };
    const fixed = { selected: false, selectable: false, draggable: false, connectable: false, deletable: false, focusable: false };
    return {
      nodes: bgPage.nodes.map((n) => ({
        ...n, ...fixed, id: `bg:${n.id}`, zIndex: -1000 + (n.zIndex ?? 0), className: 'nc-bg',
        ...(n.type === 'shape' && n.data.target ? { data: { ...n.data, target: `bg:${n.data.target}` } } : {}),
      }) as AppNode),
      edges: bgPage.edges.map((e) => ({ ...e, selected: false, selectable: false, deletable: false, focusable: false, id: `bg:${e.id}`, source: `bg:${e.source}`, target: `bg:${e.target}`, zIndex: -1000, className: 'nc-bg' })),
    };
  }, [bgPage]);
  // Review → Scenario: current / proposed / changes.
  const scenario = project.display?.scenario;
  const nodeById = useMemo(() => new Map(page.nodes.map((n) => [n.id, n])), [page.nodes]);
  // Icons with a cable on their bottom port: their label goes beside them (the cable would cross it below).
  const labelBeside = useMemo(() => {
    const out = new Set<string>();
    const leftBusy = new Set<string>(); // cabled on the left too: the name would sit on that cable, so it stays below
    const byId = new Map(page.nodes.map((n) => [n.id, n]));
    for (const e of page.edges) for (const [id, h] of [[e.source, e.sourceHandle], [e.target, e.targetHandle]] as const) {
      const n = byId.get(id);
      if (n?.type !== 'device' || n.data.labelOffset || !h) continue; // a dragged label stays where it was put
      const st = getStencil(n.data.stencilId);
      const side = st?.style === 'icon' ? st.ports.find((p) => p.id === h)?.side : undefined;
      if (side === 'bottom') out.add(id);
      else if (side === 'left') leftBusy.add(id);
    }
    for (const id of leftBusy) out.delete(id);
    return out;
  }, [page.nodes, page.edges]);
  // What the canvas got for each item last time: an item that hasn't changed is handed over as the very same object,
  // so React Flow doesn't redraw it (and its cables). Copying every item on every change made big pages slow.
  const derived = useRef(new Map<string, { src: AppNode; ctx: string; out: AppNode }>());
  const nodes = useMemo(() => {
    // Only items still shown are kept (the cache used to hold every item ever shown, on any page or client).
    const keep = new Map<string, { src: AppNode; ctx: string; out: AppNode }>();
    const list = [...bg.nodes, ...page.nodes].map((src) => {
      const layerOf = (src.type === 'device' || src.type === 'shape' || src.type === 'measure') ? src.data.layer : undefined;
      // Rack-only devices, and (Review → Scenario) what the chosen scenario leaves out, aren't drawn here.
      const rackOnly = (src.type === 'device' && src.data.showOn === 'rack') || hiddenIn(scenario, deviceChange(src));
      const ctx = `${rackOnly ? 1 : 0}${labelBeside.has(src.id) ? 1 : 0}${layerOf && display.hidden.has(layerOf) ? 1 : 0}${layerOf && layerProps.locked.has(layerOf) ? 1 : 0}${layerOf && layerProps.noPrint.has(layerOf) ? 1 : 0}`;
      const hit = derived.current.get(src.id);
      if (hit && hit.src === src && hit.ctx === ctx) { keep.set(src.id, hit); return hit.out; }
      let n = src;
      if (n.type === 'device') {
        const beside = labelBeside.has(n.id) || n.data.labelSide === 'left';
        if (beside || n.data.labelBeside) n = { ...n, data: { ...n.data, labelBeside: beside || undefined } };
      }
      const layer = (n.type === 'device' || n.type === 'shape' || n.type === 'measure') ? n.data.layer : undefined;
      // ScreenTip (Insert → ScreenTip): hover text. Devices show theirs in the quick info card instead.
      if (n.type !== 'device' && n.type !== 'backdrop' && n.data.tip) n = { ...n, domAttributes: { title: n.data.tip } } as AppNode;
      // Alt Text: what a screen reader says for the item.
      if (n.type !== 'backdrop') n = { ...n, ariaLabel: itemAlt(n) } as AppNode;
      // Protection → can't be selected: clicks go through to what's behind.
      if (n.type !== 'backdrop' && n.data.noSelect) n = { ...n, selectable: false, draggable: false, deletable: false, selected: false, className: [n.className, 'nc-noselect'].filter(Boolean).join(' ') } as AppNode;
      const out = ((): AppNode => {
        // Rack-only (patch panels…): drawn in the rack elevation, not here.
        if (rackOnly) return { ...n, hidden: true, selected: false };
        if (!layer) return n;
        if (display.hidden.has(layer)) return { ...n, hidden: true };
        const locked = layerProps.locked.has(layer), noPrint = layerProps.noPrint.has(layer);
        if (!locked && !noPrint) return n;
        return {
          ...n,
          ...(locked ? { selectable: false, draggable: false, deletable: false, selected: false } : {}),
          ...(noPrint ? { className: [n.className, 'nc-noprint'].filter(Boolean).join(' ') } : {}),
        } as AppNode;
      })();
      keep.set(src.id, { src, ctx, out });
      return out;
    });
    derived.current = keep;
    return list;
  }, [page.nodes, bg.nodes, display.hidden, layerProps, labelBeside, scenario]);
  // Cables through rack-only patch panels: one line from end to end, "via" the panels.
  const drawn = useMemo(() => drawingCables(page.nodes, page.edges, getStencil), [page.nodes, page.edges]);
  const edges = useMemo(
    () =>
      [...bg.edges, ...page.edges, ...drawn.via].map((e) => {
        if (drawn.hidden.has(e.id) || (scenario && hiddenIn(scenario, cableChange(e, nodeById)))) return { ...e, hidden: true, selected: false };
        const hidden = !!(e.data?.layer && display.hidden.has(e.data.layer));
        const locked = !!(e.data?.layer && layerProps.locked.has(e.data.layer));
        const noPrint = !!(e.data?.layer && layerProps.noPrint.has(e.data.layer));
        const arrows = e.data?.arrows ?? 'none';
        const lp = { ...(locked ? { selectable: false, deletable: false, selected: false } : {}), ...(noPrint ? { className: 'nc-noprint' } : {}) };
        if (!hidden && arrows === 'none') return locked || noPrint ? { ...e, ...lp } : e;
        // Arrowheads take the line's color.
        const marker = { type: MarkerType.ArrowClosed, color: display.cable(e.data).color, width: 16, height: 16 };
        return {
          ...e,
          ...lp,
          hidden,
          markerEnd: arrows === 'end' || arrows === 'both' ? marker : undefined,
          markerStart: arrows === 'start' || arrows === 'both' ? marker : undefined,
        };
      }),
    [page.edges, bg.edges, drawn, display, layerProps, scenario, nodeById],
  );
  // Logical network page: its networks, zones and routers are drawn from the client's data (not stored as items);
  // dragging one moves it here (`lvLive`) and saves where it was put when the drag ends.
  const [lvLive, setLvLive] = useState<Record<string, { x: number; y: number }>>({});
  const lvLiveRef = useRef(lvLive); // what the drag-end handler reads (the state may not have re-rendered yet)
  const lv = useLogicalView(page.kind === 'logical' ? project : null, page, lvLive);
  const canvasNodes = useMemo(() => (lv.nodes.length ? [...(lv.nodes as unknown as AppNode[]), ...nodes] : nodes), [lv.nodes, nodes]);
  const canvasEdges = useMemo(() => (lv.edges.length ? [...(lv.edges as unknown as CableEdge[]), ...edges] : edges), [lv.edges, edges]);
  const handleNodesChange = useCallback((changes: NodeChangeset<AppNode>) => {
    const all = changes.toArray();
    const mine = (c: NodeChange<AppNode>) => 'id' in c && c.id.startsWith('lv:');
    const moves = all.filter((c) => mine(c) && c.type === 'position' && c.position);
    if (moves.length) {
      lvLiveRef.current = { ...lvLiveRef.current, ...Object.fromEntries(moves.map((c) => [(c as { id: string }).id, (c as { position: { x: number; y: number } }).position])) };
      setLvLive(lvLiveRef.current);
    }
    for (const id of new Set(all.filter(mine).map((c) => (c as { id: string }).id))) changes.removeForNode(id);
    if (!changes.isEmpty()) useDiagram.getState().onNodesChange(changes);
  }, []);
  const { onEdgesChange, onConnect, addStencil, addZone, addNote, addShape, snapshot, deleteSelected, duplicateSelected } = useDiagram.getState();
  const [find, setFind] = useState<{ replace: boolean } | null>(null);
  const [checking, setChecking] = useState(false);
  const [comments, setComments] = useState<{ add: boolean } | null>(null);
  useEffect(() => {
    const open = (e: Event) => { setChecking(false); setComments({ add: !!(e as CustomEvent<{ add?: boolean }>).detail?.add }); };
    window.addEventListener(OPEN_COMMENTS_EVENT, open);
    return () => window.removeEventListener(OPEN_COMMENTS_EVENT, open);
  }, []);
  useEffect(() => {
    const open = (e: Event) => setFind({ replace: !!(e as CustomEvent<{ replace?: boolean }>).detail?.replace });
    window.addEventListener(FIND_EVENT, open);
    return () => window.removeEventListener(FIND_EVENT, open);
  }, []);
  const presenting = usePresenting((s) => s.on);
  const snap = usePref('snapToGrid');
  const gridSize = usePref('gridSize') || 20;
  const navPane = usePref('navPane');
  const reconnecting = useRef<string | null>(null); // cable whose end is being moved
  const follow = useFollowLink();
  const minimap = usePref('minimap') && !presenting;
  const rulers = usePref('rulers') && !presenting;
  // Opening a page: the whole drawing in view, never zoomed in past 100% (a page with one device stays at life
  // size); an empty page shows its first sheet. Once per page: adding the first device doesn't zoom in on it.
  const initialized = useNodesInitialized();
  const fittedPage = useRef<string | null>(null);
  useEffect(() => {
    if (fittedPage.current === page.id) return;
    const fitDrawing = () => {
      fittedPage.current = page.id;
      // The legend sits over the bottom-left corner of the canvas: keep the drawing clear of it.
      const legend = document.querySelector('.nc-legend')?.getBoundingClientRect();
      const left: `${number}px` | '4%' = legend && legend.width > 0 ? `${Math.round(legend.width + 24)}px` : '4%';
      void safeFitView(rf, { padding: { top: '4%', right: '4%', bottom: '4%', left }, maxZoom: 1 });
    };
    if (initialized) { fitDrawing(); return; }
    const t = setTimeout(() => {
      if (rf.getNodes().length) return; // still measuring: fitted once they are
      const el = document.querySelector<HTMLElement>('.react-flow');
      const W = el?.clientWidth ?? 0, H = el?.clientHeight ?? 0;
      if (!W || !H) return;
      fittedPage.current = page.id;
      const s = sheetSize(page.setup ?? DEFAULT_SETUP);
      const zoom = Math.min(1, (W * 0.92) / s.w, (H * 0.92) / s.h);
      void rf.setViewport({ x: (W - s.w * zoom) / 2, y: (H - s.h * zoom) / 2, zoom });
    }, 250);
    return () => clearTimeout(t);
  }, [page.id, page.setup, initialized, rf]);
  // Full Screen: fit each page to the screen.
  useEffect(() => {
    if (!presenting) return;
    const t = setTimeout(() => safeFitView(rf, { padding: 0.04, duration: 200 }), 120);
    return () => clearTimeout(t);
  }, [presenting, page.id, rf]);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  // "Set scale": the user clicks two points a known distance apart.
  const [calib, setCalib] = useState<{ x: number; y: number }[] | null>(null);
  useEffect(() => {
    const start = () => setCalib([]);
    window.addEventListener(SET_SCALE_EVENT, start);
    return () => window.removeEventListener(SET_SCALE_EVENT, start);
  }, []);
  useEffect(() => {
    if (!calib) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setCalib(null);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [calib]);
  // The crosshair layer over the canvas takes the clicks, so it zooms with the wheel itself (as the canvas does,
  // about the pointer): on a full-sheet plan you zoom in on the door you are measuring between the two clicks.
  const calibLayer = useRef<HTMLDivElement | null>(null);
  const calibOn = !!calib;
  useEffect(() => {
    const el = calibLayer.current;
    if (!calibOn || !el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const vp = rf.getViewport();
      const step = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002) * (e.ctrlKey ? 10 : 1);
      const zoom = Math.min(4, Math.max(0.1, vp.zoom * 2 ** step));
      const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
      void rf.setViewport({ x: vp.x + p.x * (vp.zoom - zoom), y: vp.y + p.y * (vp.zoom - zoom), zoom });
      setCalib((c) => (c ? [...c] : c)); // the points already clicked follow the zoom
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [calibOn, rf]);
  const calibClick = async (e: React.MouseEvent) => {
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
    const pts = [...(calib ?? []), p];
    if (pts.length < 2) return setCalib(pts);
    setCalib(null);
    const px = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const answer = await askText('How far apart are those two points in real life?\ne.g. 30 ft, 12\' 6", 9.5 m');
    if (answer === null) return;
    const d = parseLength(answer, page.scale?.unit ?? 'ft');
    const scale = d && scaleFrom(px, d);
    if (!scale) return notify('Could not read that distance. Try something like 30 ft or 9.5 m.');
    useDiagram.getState().setPageScale(scale);
  };
  const { selectItem } = useDiagram.getState();
  /** Right-click selects what's under the pointer (unless it's already part of the selection), then opens the menu. */
  const openMenu = (e: React.MouseEvent, target: MenuTarget) => {
    e.preventDefault();
    const pg = page;
    if (target.kind === 'node' && !pg.nodes.find((n) => n.id === target.id)?.selected) selectItem(pg.id, 'node', target.id);
    if (target.kind === 'edge' && !pg.edges.find((x) => x.id === target.id)?.selected) selectItem(pg.id, 'edge', target.id);
    setMenu(target);
  };
  useEffect(() => {
    const open = () => setChecking(true);
    window.addEventListener(OPEN_CHECK_EVENT, open);
    return () => window.removeEventListener(OPEN_CHECK_EVENT, open);
  }, []);
  useClipboardEvents();

  // Cable routes when a drag starts (for dropping an item onto a cable to split it).
  const routesAtDrag = useRef<Map<string, { x: number; y: number }[]> | null>(null);
  /** Puts a Shapes window item (a stencil id, or __zone / __note / __shape:kind…) on the page at `pos`. */
  const placeShape = useCallback((id: string, pos: { x: number; y: number }, dropped: boolean) => {
    if (id === '__zone') return addZone(pos);
    if (id === '__note') return addNote(pos);
    if (id === '__measure') return useDiagram.getState().addMeasure({ x: pos.x - 100, y: pos.y });
    if (id === '__wall') return useDiagram.getState().addMeasure({ x: pos.x - 150, y: pos.y }, 'wall');
    if (id.startsWith('__fixture:')) return useDiagram.getState().addFixture(id.slice(10) as FixtureKind, pos);
    if (id.startsWith('__shape:') || id.startsWith('__door:')) {
      if (id === '__door:double') addShape('door', pos, { double: true });
      else if (id === '__door:right') addShape('door', pos, { flip: true });
      else addShape(id.slice(8) as ShapeKind, pos);
      const made = activePage(useDiagram.getState().projects[useDiagram.getState().currentId]).nodes.at(-1);
      if (made) useDiagram.getState().snapDoorWindow(made.id);
      return;
    }
    const s = getStencil(id);
    if (!s) return;
    const routes = dropped ? captureCableRoutes() : null;
    addStencil(id, { x: pos.x - (s.width * s.scale) / 2, y: pos.y - (s.height * s.scale) / 2 });
    // Dropped across a cable: split it through the new device once it's drawn.
    const made = activePage(useDiagram.getState().projects[useDiagram.getState().currentId]).nodes.at(-1);
    if (made && routes) setTimeout(() => { if (splitCableAtDrop(rf, made.id, routes)) useDiagram.getState().selectIds([made.id]); }, 250);
  }, [rf, addStencil, addZone, addNote, addShape]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData(DND_TYPE);
    const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    // A picture dragged in from Explorer or a browser.
    const file = !id ? [...e.dataTransfer.files].find((f) => f.type.startsWith('image/') || /\.svg$/i.test(f.name)) : undefined;
    if (file) return void insertPictureFile(file, pos);
    if (!id) return;
    placeShape(id, pos, true);
  }, [rf, placeShape]);

  // The Shapes window from the keyboard (Enter / Insert on a shape): add it in the middle of the visible drawing,
  // selected, with the focus on it (the arrow keys then move it).
  useEffect(() => {
    const insert = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const box = document.querySelector('.react-flow')?.getBoundingClientRect();
      if (!id || !box) return;
      const before = new Set(activePage(useDiagram.getState().projects[useDiagram.getState().currentId]).nodes.map((n) => n.id));
      placeShape(id, rf.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }), false);
      const made = activePage(useDiagram.getState().projects[useDiagram.getState().currentId]).nodes.filter((n) => !before.has(n.id)).map((n) => n.id);
      if (!made.length) return;
      useDiagram.getState().selectIds(made);
      setTimeout(() => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(made[0])}"]`)?.focus({ preventScroll: true }), 50);
    };
    window.addEventListener(INSERT_SHAPE_EVENT, insert);
    return () => window.removeEventListener(INSERT_SHAPE_EVENT, insert);
  }, [rf, placeShape]);


  // Keyboard shortcuts (outside of text fields).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Not while a dialog is open over the drawing.
      if (modalOpen()) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      // Find works from anywhere, even while typing in a field.
      if (mod && !e.shiftKey && (key === 'f' || key === 'h')) {
        e.preventDefault();
        setFind({ replace: key === 'h' });
        return;
      }
      // Ctrl+S: save the client to its file (asks where the first time); Ctrl+Shift+S: Save As. Works while typing
      // in a field too (what was typed is already in the diagram), like Office.
      if (mod && !e.altKey && key === 's') { e.preventDefault(); void saveClient(e.shiftKey); return; }
      if (inField(e.target)) return;
      const s = useDiagram.getState();
      // Visio's keys: F2 edits the selected item's text, F1 opens Help. F2 on a page tab renames the page (handled there).
      if (e.key === 'F2') {
        if (e.defaultPrevented) return;
        const sel = activePage(s.projects[s.currentId]).nodes.filter((n) => n.selected && (n.type === 'device' || n.type === 'shape'));
        if (sel.length === 1) { e.preventDefault(); window.dispatchEvent(new CustomEvent(EDIT_TEXT_EVENT, { detail: sel[0].id })); }
        return;
      }
      if (e.key === 'F1') { e.preventDefault(); openHelp(); return; }
      if (e.key === 'Escape' && usePainter.getState().on) { setPainter(false); return; }
      if (!mod) return;
      // Ctrl+Shift+C / Ctrl+Shift+V: copy / paste formatting (Office).
      if (e.shiftKey && key === 'c') { e.preventDefault(); s.copyFormat(); return; }
      if (e.shiftKey && key === 'v') { e.preventDefault(); s.pasteFormat(); return; }
      // Ctrl+Page Down / Page Up: next / previous page (Visio).
      if (e.key === 'PageDown' || e.key === 'PageUp') {
        const proj = s.projects[s.currentId];
        const i = proj.pages.findIndex((x) => x.id === proj.activePageId);
        const j = i + (e.key === 'PageDown' ? 1 : -1);
        if (proj.pages[j]) { e.preventDefault(); s.setActivePage(proj.pages[j].id); }
        return;
      }
      const tools: Record<string, DrawTool | null> = { '1': null, '3': 'connector', '4': 'pencil', '6': 'line', '8': 'rect', '9': 'ellipse' };
      if (!e.shiftKey && key in tools) { e.preventDefault(); setTool(tools[key]); return; }
      if (!e.shiftKey && key === '2') { e.preventDefault(); const c = rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }); s.addShape('text', c); return; }
      if (e.shiftKey && key === 'w') { e.preventDefault(); safeFitView(rf, { padding: 0.1, duration: 200 }); return; }
      if (key === 'd' && !e.shiftKey) { e.preventDefault(); duplicateSelected(); }
      else if (key === 'g') { e.preventDefault(); if (e.shiftKey) s.ungroupSelected(); else s.groupSelected(); }
      else if (key === 'a' && !e.shiftKey) { e.preventDefault(); s.selectAll(); }
      else if (key === 'f' && e.shiftKey) { e.preventDefault(); s.orderSelected('front'); }
      else if (key === 'b' && e.shiftKey) { e.preventDefault(); s.orderSelected('back'); }
      else if (!e.shiftKey && (key === 'b' || key === 'i' || key === 'u')) {
        // Bold / italic / underline the selection's text (shapes, device labels, zones, notes, cable labels).
        const k = key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline';
        const pg = activePage(s.projects[s.currentId]);
        const items = [...pg.nodes.filter((n) => n.selected && n.type !== 'backdrop' && n.type !== 'measure').map((n) => n.data as Record<string, unknown>), ...pg.edges.filter((x) => x.selected).map((x) => (x.data ?? {}) as Record<string, unknown>)];
        if (!items.length) return;
        e.preventDefault();
        s.styleSelection({ text: { [k]: !items.every((d) => !!d[k]) } });
      } else if (e.shiftKey && (e.key === '>' || e.key === '<' || e.code === 'Period' || e.code === 'Comma')) {
        e.preventDefault();
        s.styleSelection({ text: { sizeDelta: e.key === '>' || e.code === 'Period' ? 2 : -2 } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [duplicateSelected, rf]);

  return (
    <div className={`relative flex-1 ${painting ? 'nc-painting' : ''}`} style={{ fontFamily: project.display?.font, ['--nc-page' as string]: project.display?.pageColor ?? '#ffffff' }} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={onDrop}>
      {rulers && <Rulers />}
      <div className="absolute inset-0" style={rulers ? { left: RULER, top: RULER } : undefined}>
      <ReactFlow<AppNode, CableEdge>
        key={page.id}
        nodes={canvasNodes}
        edges={canvasEdges}
        nodeTypes={ALL_NODE_TYPES}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={(c) => {
          const pg = activePage(useDiagram.getState().projects[useDiagram.getState().currentId]);
          // When moving a cable's end, the cable's own ports don't count.
          const moving = reconnecting.current;
          const others = moving ? { ...pg, edges: pg.edges.filter((e) => e.id !== moving) } : pg;
          return !portTaken(others, c.source, c.sourceHandle) && !portTaken(others, c.target, c.targetHandle);
        }}
        edgesReconnectable={!presenting}
        onReconnectStart={(_, edge) => { reconnecting.current = edge.id; }}
        onReconnectEnd={() => { reconnecting.current = null; }}
        onReconnect={(old, c) => useDiagram.getState().reconnectEdge(old.id, c)}
        nodesDraggable={!presenting}
        nodesConnectable={!presenting}
        elementsSelectable={!presenting}
        onNodeDragStart={(_, n, dragged) => { snapshot(); routesAtDrag.current = dragged.length === 1 && n.type !== 'backdrop' ? captureCableRoutes() : null; }}
        onNodeDragStop={(_, n, dragged) => {
          if (n.id.startsWith('lv:')) {
            // A logical page's item: keep where it was put (the drag's undo step was taken when it started).
            const moved = lvLiveRef.current;
            lvLiveRef.current = {};
            if (Object.keys(moved).length) useDiagram.getState().editPage((pg) => ({ ...pg, lvLayout: { ...(pg.lvLayout ?? {}), ...moved } }), false);
            setLvLive({});
            routesAtDrag.current = null;
            return;
          }
          if (dragged.length === 1 && !n.id.startsWith('bg:')) {
            // Doors and windows snap into walls; devices dropped on a cable split it.
            if (!useDiagram.getState().snapDoorWindow(n.id) && routesAtDrag.current) splitCableAtDrop(rf, n.id, routesAtDrag.current);
          }
          routesAtDrag.current = null;
        }}
        onNodeClick={(_, n) => {
          if (presenting && n.type !== 'backdrop' && n.data.link) follow(n.data.link);
          else if (usePainter.getState().on && n.type !== 'backdrop') paintOnto('node', n.id);
        }}
        onEdgeClick={(_, ed) => { if (usePainter.getState().on) paintOnto('edge', ed.id); }}
        onPaneClick={() => { if (usePainter.getState().on && !usePainter.getState().sticky) setPainter(false); }}
        onNodeContextMenu={(e, n) => { if (n.id.startsWith('lv:')) { e.preventDefault(); return; } openMenu(e, { kind: 'node', id: n.id, x: e.clientX, y: e.clientY }); }}
        onEdgeContextMenu={(e, ed) => openMenu(e, { kind: 'edge', id: ed.id, x: e.clientX, y: e.clientY })}
        onPaneContextMenu={(e) => openMenu(e as React.MouseEvent, { kind: 'pane', x: e.clientX, y: e.clientY })}
        onNodeDoubleClick={(_, n) => {
          if (n.id.startsWith('lv:dev:')) {
            // Go to the device on its own page.
            const id = n.id.slice('lv:dev:'.length);
            const home = pageOf(useDiagram.getState().projects[useDiagram.getState().currentId], id);
            if (home) useDiagram.getState().selectItem(home.id, 'node', id);
            return;
          }
          if (n.type === 'device') editStencil(n.data.stencilId, n.id);
        }}
        connectionMode={ConnectionMode.Loose}
        defaultEdgeOptions={{ type: 'cable' }}
        snapToGrid={snap}
        snapGrid={[gridSize / 2, gridSize / 2]}
        disableKeyboardA11y
        deleteKeyCode={dialogOpen ? null : ['Delete', 'Backspace']}
        multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
        minZoom={0.1}
        maxZoom={4}
        proOptions={{ hideAttribution: true }}
        style={{ background: '#d9dde3' }}
      >
        <PageSheet />
        <WifiOverlay />
        <GuidesLayer />
        <FocusLayer />
        <ImpactLayer />
        {!presenting && <AutoConnectArrows />}
        {/* Bottom-left: the top-left corner is where pages start, and the legend hid what was drawn there. */}
        <Panel position="bottom-left" style={{ pointerEvents: 'none' }}><Legend /></Panel>
        <RedundancyOverlay />
        <CameraViews />
        {minimap && <MiniMap pannable zoomable style={{ width: 170, height: 115 }} nodeColor={(n) => (n.type === 'zone' || n.type === 'backdrop' || n.type === 'measure' ? 'transparent' : n.type === 'note' ? '#fde68a' : '#374151')} />}
      </ReactFlow>
      {!presenting && <DrawOverlay />}
      {presenting && <PresentBar />}
      </div>
      {page.nodes.length === 0 && page.kind !== 'logical' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-lg border border-dashed border-gray-300 bg-white/80 px-6 py-4 text-center text-sm text-gray-500">
            {page.kind === 'floorplan'
              ? <>Add a floor plan image from the panel on the right, then drag devices onto it.</>
              : <>Drag a device from the left to start documenting <b>{project.name}</b>.</>}
          </div>
        </div>
      )}
      {find && <FindBar replaceMode={find.replace} onClose={() => { setFind(null); focusDrawing(); }} />}
      {checking && <CheckPanel onClose={() => setChecking(false)} />}
      {navPane && !presenting && <NavigatorPanel />}
      {comments && <CommentsPanel key={String(comments.add)} startAdding={comments.add} onClose={() => setComments(null)} />}
      {menu && <ContextMenu target={menu} onClose={() => setMenu(null)} />}
      {calib && (
        <div ref={calibLayer} className="absolute inset-0 z-30 cursor-crosshair" onClick={calibClick}>
          <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded bg-blue-600 px-3 py-1.5 text-sm text-white shadow">
            {calib.length ? 'Now click the second point' : 'Set scale: click the first of two points a known distance apart (e.g. both sides of a door)'} · Esc cancels
          </div>
          {calib.map((p, i) => {
            const host = (e: HTMLElement | null) => e?.parentElement?.getBoundingClientRect();
            const s = rf.flowToScreenPosition(p);
            return <span key={i} ref={(el) => { const r = host(el); if (el && r) { el.style.left = `${s.x - r.left - 5}px`; el.style.top = `${s.y - r.top - 5}px`; } }} className="pointer-events-none absolute h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-600 shadow" />;
          })}
        </div>
      )}
      <button onClick={deleteSelected} className="sr-only">Delete selected</button>
    </div>
  );
}

export default function Editor() {
  // Saved diagrams load asynchronously from IndexedDB; wait so edits aren't made to the placeholder project.
  const [hydrated, setHydrated] = useState(() => useDiagram.persist.hasHydrated());
  useEffect(() => {
    if (hydrated) return;
    const unsub = useDiagram.persist.onFinishHydration(() => setHydrated(true));
    if (useDiagram.persist.hasHydrated()) setHydrated(true);
    return unsub;
  }, [hydrated]);
  const view = useDiagram((s) => s.view);
  const loadError = useSaveStatus((s) => s.loadError);
  const otherTab = useSaveStatus((s) => s.otherTab);
  // Version History: keep a start-of-day copy of the client that opens.
  useEffect(() => {
    if (!hydrated) return;
    void useDiagram.getState().loadVersions().then(() => useDiagram.getState().autoVersion(useDiagram.getState().currentId));
  }, [hydrated]);
  const presenting = usePresenting((s) => s.on);
  const shapesPane = usePref('shapesPane');
  const deviceTable = usePref('deviceTable');
  const propsPane = usePref('propsPane');

  // Undo/redo work in both views (outside of text fields, which have their own undo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (inField(e.target) || modalOpen()) return;
      const mod = e.ctrlKey || e.metaKey;
      const { undo, redo } = useDiagram.getState();
      // Full Screen (F5): arrows / Page Up / Page Down change page, Esc ends.
      if (e.key === 'F5') { e.preventDefault(); useDiagram.getState().setView('diagram'); setPresenting(true); return; }
      if (usePresenting.getState().on) {
        const p = useDiagram.getState();
        const proj = p.projects[p.currentId];
        const pages = proj.pages.filter((x) => !x.background);
        const i = pages.findIndex((x) => x.id === proj.activePageId);
        if (e.key === 'Escape') setPresenting(false);
        else if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key) && i < pages.length - 1) p.setActivePage(pages[i + 1].id);
        else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key) && i > 0) p.setActivePage(pages[i - 1].id);
        else return;
        e.preventDefault();
        return;
      }
      // Arrow keys nudge the selection: one grid step, or one pixel with Shift (like Visio). Not when a menu, a tab
      // row or another control has used them (a right-click menu open, a ribbon tab focused from the keyboard).
      if (!mod && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && useDiagram.getState().view === 'diagram') {
        if (e.defaultPrevented || onChromeControl(e.target) || document.querySelector('[role="menu"]')) return;
        const step = e.shiftKey ? 1 : 10;
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key as 'ArrowLeft']!;
        e.preventDefault();
        useDiagram.getState().nudgeSelection(d[0], d[1]);
        return;
      }
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    // Delete / Backspace on a ribbon or QAT button reached with the keyboard: not the drawing's (React Flow listens
    // on the document, after this).
    const guardDelete = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && !inField(e.target) && onChromeControl(e.target) && (e.target as Element).closest('header, [role="tablist"], [aria-label="Shapes"]')) e.stopPropagation();
    };
    window.addEventListener('keydown', guardDelete, true);
    // Leaving the browser's full screen (Esc / F11) ends Full Screen too.
    const onFs = () => { if (!document.fullscreenElement && usePresenting.getState().on) setPresenting(false); };
    document.addEventListener('fullscreenchange', onFs);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keydown', guardDelete, true); document.removeEventListener('fullscreenchange', onFs); };
  }, []);

  if (otherTab) return <OtherTabScreen kind={otherTab} />;
  if (loadError) return <RecoveryScreen error={loadError} />;
  if (!hydrated) return <div className="flex h-screen items-center justify-center text-sm text-gray-500">Loading your diagrams…</div>;

  return (
    <ErrorBoundary>
    <ReactFlowProvider>
      <div className="flex h-screen flex-col bg-gray-50 text-gray-900">
        <SaveBanner />
        {!presenting && <Ribbon />}
        {view === 'racks' && !presenting ? (
          <RackView />
        ) : (
          <div className="flex min-h-0 flex-1">
            {shapesPane && !presenting && <Palette />}
            <div className="flex min-w-0 flex-1 flex-col">
              <Canvas />
              {deviceTable && !presenting && <DeviceTable />}
              {!presenting && <PageTabs />}
            </div>
            {propsPane && !presenting && <PropertiesPanel />}
          </div>
        )}
        {!presenting && <StatusBar />}
        <PromptHost />
        <ChoiceHost />
        <HelpHost />
        <SwitchConfigHost />
        <WhatsNewHost />
        <PortMapHost />
        <ChangeLogHost />
        <ChangeLogRecorder />
        <DesktopFiles />
        <Toast />
        <PasswordHost />
        <ChangeShapeDialog />
        <VersionsDialog />
        <NumberShapesDialog />
      </div>
    </ReactFlowProvider>
    </ErrorBoundary>
  );
}
