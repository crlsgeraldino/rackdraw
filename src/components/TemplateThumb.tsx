'use client';

import { useMemo } from 'react';
import { templatePreview } from '@/lib/templatePreview';
import type { Project } from '@/lib/types';
import { getStencil } from '@/store/useDiagramStore';

/** A template's first page, drawn small, for File → New. `project` missing = the blank drawing. */
export function TemplateThumb({ project, label }: { project?: Pick<Project, 'pages' | 'racks'>; label: string }) {
  const pv = useMemo(() => (project ? templatePreview(project, getStencil) : undefined), [project]);
  const extra = pv && [pv.pages > 1 && `${pv.pages} pages`, pv.racks > 0 && `${pv.racks} rack${pv.racks === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  return (
    <div className="relative mb-1.5 aspect-[16/9] overflow-hidden rounded border border-gray-200 bg-[linear-gradient(#f1f5f9_1px,transparent_1px),linear-gradient(90deg,#f1f5f9_1px,transparent_1px)] bg-white bg-[size:10px_10px]">
      {pv && pv.items.length > 0 ? (
        <svg role="img" aria-label={`Preview of ${label}`} viewBox={pv.viewBox.join(' ')} preserveAspectRatio="xMidYMid meet" className="h-full w-full p-1.5">
          {pv.items.map((it, i) => it.kind === 'rect'
            ? <rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill} stroke={it.stroke} strokeWidth={it.dash ? 2 : 1.5} strokeDasharray={it.dash ? '8 5' : undefined} vectorEffect="non-scaling-stroke" />
            : <line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={it.color} strokeWidth={it.width >= 4 ? 3.5 /* a wall */ : 1.4} strokeDasharray={it.dash ? '6 4' : undefined} strokeLinecap="round" opacity={0.8} vectorEffect="non-scaling-stroke" />)}
        </svg>
      ) : (
        <div role="img" aria-label={`Preview of ${label}`} className="flex h-full items-center justify-center text-2xl text-gray-300">+</div>
      )}
      {extra && <span className="absolute bottom-1 right-1 rounded bg-white/90 px-1 text-[10px] text-gray-600 shadow-sm">{extra}</span>}
    </div>
  );
}
