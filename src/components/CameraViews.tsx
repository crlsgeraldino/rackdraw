'use client';

/*
 * Floor plans: every camera's field of view as a translucent cone from the camera (lib/cameraView.ts), so blind
 * spots show. Part of the drawing, so it prints and exports. Design → Camera Views turns the cones off.
 */
import { useNodesStore, ViewportPortal, type NodesStore } from '@xyflow/react';
import { useMemo } from 'react';
import { conePath, isCamera, viewOf } from '@/lib/cameraView';
import { DEFAULT_DISPLAY } from '@/lib/display';
import type { DeviceNode } from '@/lib/types';
import { getStencil, useCurrentPage, useCurrentProject } from '@/store/useDiagramStore';

export function CameraViews() {
  const project = useCurrentProject();
  const page = useCurrentPage();
  const on = page.kind === 'floorplan' && (project.display ?? DEFAULT_DISPLAY).showCameraViews !== false;
  const cams = useMemo(
    () => (on ? page.nodes.filter((n): n is DeviceNode => n.type === 'device' && n.data.showOn !== 'rack' && isCamera(n as DeviceNode, getStencil(n.data.stencilId))) : []),
    [on, page.nodes],
  );
  // Camera centres as drawn (React Flow's measured boxes), as a string so this re-renders only when they move.
  const ids = useMemo(() => new Set(cams.map((c) => c.id)), [cams]);
  const boxKey = useNodesStore((s: NodesStore) => {
    if (!ids.size) return '';
    const out: string[] = [];
    for (const id of ids) {
      const n = s.nodeLookup.get(id);
      if (!n || n.hidden) continue;
      out.push(`${id},${Math.round(n.internals.positionAbsolute.x + (n.measured.width ?? 0) / 2)},${Math.round(n.internals.positionAbsolute.y + (n.measured.height ?? 0) / 2)}`);
    }
    return out.join(';');
  });
  if (!cams.length || !boxKey) return null;
  const centre = new Map(boxKey.split(';').map((r) => { const [id, x, y] = r.split(','); return [id, { x: +x, y: +y }]; }));
  return (
    <ViewportPortal>
      <svg className="nc-camera-views pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} style={{ zIndex: 0 }} aria-hidden>
        {cams.map((c) => {
          const at = centre.get(c.id);
          if (!at) return null;
          const v = viewOf(c, page.scale);
          return (
            <path key={c.id} data-camera={c.id} d={conePath(at.x, at.y, v.direction, v.angle, v.px)}
              fill="#f59e0b" fillOpacity={0.16} stroke="#d97706" strokeOpacity={0.7} strokeWidth={1.2} strokeDasharray="5 3" />
          );
        })}
      </svg>
    </ViewportPortal>
  );
}
