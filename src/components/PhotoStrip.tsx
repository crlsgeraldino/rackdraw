'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadImageFile } from '@/lib/imageImport';
import { compactPhoto, MAX_PHOTOS, type Photo } from '@/lib/photos';
import { ask, notify } from './MessageHost';

const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * Photos of a device or rack: thumbnails, "Add photos" (or drop picture files here), and a viewer with the caption,
 * delete and previous / next. `onChange` gets the whole new list; the caller records one undo step per change.
 */
export function PhotoStrip({ photos, onChange, subject }: { photos: Photo[]; onChange: (next: Photo[]) => void; subject: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  const add = async (files: File[]) => {
    const pics = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));
    if (!pics.length) return;
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) { void notify(`${subject} already has ${MAX_PHOTOS} photos, the most one item can have.`); return; }
    setBusy(true);
    const added: Photo[] = [];
    const failed: string[] = [];
    for (const f of pics.slice(0, room)) {
      try {
        const img = await loadImageFile(f);
        if (img.dataUrl.startsWith('data:image/svg')) { failed.push(`${f.name} (use a photo: PNG, JPG or WebP)`); continue; }
        added.push({ id: `ph-${uid()}`, src: await compactPhoto(img.dataUrl), caption: f.name.replace(/\.[a-z0-9]+$/i, ''), at: Date.now() });
      } catch (e) {
        failed.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(false);
    if (added.length) onChange([...photos, ...added]);
    if (failed.length) void notify(`Not added:\n${failed.join('\n')}`);
    if (pics.length > room) void notify(`Only ${room} more photo${room === 1 ? '' : 's'} fit on ${subject} (${MAX_PHOTOS} at most).`);
  };

  return (
    <div
      className={`rounded border border-dashed p-1.5 ${over ? 'border-blue-400 bg-blue-50' : 'border-gray-300'}`}
      onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); setOver(false); void add([...e.dataTransfer.files]); }}
    >
      {photos.length > 0 && (
        <div className="mb-1.5 grid grid-cols-3 gap-1">
          {photos.map((ph, i) => (
            <button key={ph.id} type="button" className="group relative aspect-[4/3] overflow-hidden rounded border border-gray-200 bg-gray-100 hover:border-blue-400" onClick={() => setOpen(i)} title={ph.caption || 'Photo'} aria-label={`Photo ${i + 1}${ph.caption ? `: ${ph.caption}` : ''}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ph.src} alt={ph.caption || `Photo ${i + 1} of ${subject}`} className="h-full w-full object-cover" draggable={false} />
            </button>
          ))}
        </div>
      )}
      <button type="button" className="w-full rounded px-2 py-1 text-xs text-blue-700 hover:bg-blue-50 disabled:opacity-50" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Adding…' : photos.length ? '+ Add photos' : '+ Add photos (closet, labels, serial plate…) or drop them here'}
      </button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple className="hidden" aria-label={`Add photos to ${subject}`}
        onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void add(f); }} />
      {open !== null && photos[open] && (
        <PhotoViewer
          photos={photos}
          index={open}
          subject={subject}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          onCaption={(caption) => onChange(photos.map((p, i) => (i === open ? { ...p, caption: caption || undefined } : p)))}
          onDelete={async () => {
            if (!(await ask(`Delete this photo of ${subject}? You can undo this.`))) return;
            const next = photos.filter((_, i) => i !== open);
            onChange(next);
            setOpen(next.length ? Math.min(open, next.length - 1) : null);
          }}
        />
      )}
    </div>
  );
}

function PhotoViewer({ photos, index, subject, onIndex, onClose, onCaption, onDelete }: {
  photos: Photo[]; index: number; subject: string;
  onIndex: (i: number) => void; onClose: () => void; onCaption: (c: string) => void; onDelete: () => void;
}) {
  const ph = photos[index];
  const [caption, setCaption] = useState(ph.caption ?? '');
  useEffect(() => setCaption(ph.caption ?? ''), [ph.id, ph.caption]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => {
    // Captured before the canvas and the Racks view see the key: arrows go to the next photo, not the selected
    // device, and Delete never deletes the device behind the viewer.
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('[role=alertdialog]')) return; // the delete question answers its own keys
      const typing = (e.target as HTMLElement | null)?.tagName === 'INPUT';
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      else if (typing) return;
      else if (e.key === 'ArrowRight') { if (index < photos.length - 1) onIndex(index + 1); }
      else if (e.key === 'ArrowLeft') { if (index > 0) onIndex(index - 1); }
      else if (e.key !== 'Delete' && e.key !== 'Backspace' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.stopImmediatePropagation();
      if (e.key !== 'Escape') e.preventDefault();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [index, photos.length, onClose, onIndex]);
  const save = () => { if (caption !== (ph.caption ?? '')) onCaption(caption.trim()); };
  const nav = 'absolute top-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-2 text-xl text-white hover:bg-black/70 disabled:opacity-0';
  return createPortal(
    <div ref={box} tabIndex={-1} className="fixed inset-0 z-[1900] flex items-center justify-center bg-black/70 p-6 outline-none" role="dialog" aria-modal="true" aria-label={`Photos of ${subject}`} onMouseDown={(e) => { if (e.target === e.currentTarget) { save(); onClose(); } }}>
      <div className="flex max-h-full w-[min(1100px,96vw)] flex-col overflow-hidden rounded-lg bg-white shadow-2xl">
        <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-2 text-sm">
          <span className="font-semibold text-gray-900">{subject}</span>
          <span className="text-gray-500">Photo {index + 1} of {photos.length}{ph.at ? ` · added ${new Date(ph.at).toLocaleDateString()}` : ''}</span>
          <button type="button" className="ml-auto rounded px-2 py-0.5 text-xs text-red-600 hover:bg-red-50" onClick={onDelete}>Delete photo</button>
          <button type="button" className="rounded px-2 text-lg text-gray-500 hover:bg-gray-100" onClick={() => { save(); onClose(); }} aria-label="Close">×</button>
        </div>
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-gray-900">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ph.src} alt={ph.caption || `Photo ${index + 1} of ${subject}`} className="max-h-[70vh] max-w-full object-contain" />
          <button type="button" className={`${nav} left-2`} disabled={index === 0} onClick={() => { save(); onIndex(index - 1); }} aria-label="Previous photo">‹</button>
          <button type="button" className={`${nav} right-2`} disabled={index === photos.length - 1} onClick={() => { save(); onIndex(index + 1); }} aria-label="Next photo">›</button>
        </div>
        <label className="flex items-center gap-2 border-t border-gray-200 px-4 py-2 text-xs text-gray-600">
          Caption
          <input className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 text-sm text-gray-900 outline-none focus:border-blue-500" value={caption}
            onChange={(e) => setCaption(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} placeholder="What it shows, e.g. Label on the back" />
        </label>
      </div>
    </div>,
    document.body,
  );
}
