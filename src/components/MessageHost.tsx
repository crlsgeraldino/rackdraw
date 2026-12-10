'use client';

import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useDialogFocus } from '@/lib/useDialogFocus';

/*
 * The app's own message and question boxes, in place of the browser's alert() and confirm(): they look like the rest
 * of RackDraw, name their buttons after what they do ("Delete", "Restore") and don't freeze the window.
 * notify() resolves when the message is closed; ask() resolves true for the action, false for Cancel.
 */

export interface AskOptions {
  /** The action button ("Delete"); by default the message's first word when it is a verb RackDraw asks about, else OK. */
  ok?: string;
  cancel?: string;
  /** A red action button, for something that removes things. */
  danger?: boolean;
}

interface Box { kind: 'notify' | 'ask'; message: string; ok: string; cancel?: string; danger: boolean; resolve: (v: boolean) => void }
const useBoxes = create<{ queue: Box[] }>(() => ({ queue: [] }));

/** The app tests answer every box at once (as they did the browser's), and read what it said from the console. */
const autoAnswer = () => typeof window !== 'undefined' && !!(window as unknown as { __rdAutoAnswer?: boolean }).__rdAutoAnswer;

const VERBS: Record<string, { label: string; danger?: boolean }> = {
  delete: { label: 'Delete', danger: true },
  remove: { label: 'Remove', danger: true },
  clear: { label: 'Clear', danger: true },
  restore: { label: 'Restore' },
  replace: { label: 'Replace' },
  move: { label: 'Move' },
  save: { label: 'Save' },
};

/** What the action button says for a question, when the caller doesn't say. */
export function actionFor(message: string): { label: string; danger: boolean } {
  const first = /^\s*([A-Za-z]+)/.exec(message)?.[1]?.toLowerCase() ?? '';
  const v = VERBS[first];
  return v ? { label: v.label, danger: !!v.danger } : { label: 'OK', danger: false };
}

function open(box: Omit<Box, 'resolve'>): Promise<boolean> {
  if (autoAnswer()) {
    console.info(`[rd-message] ${box.message}`);
    return Promise.resolve(true);
  }
  return new Promise((resolve) => useBoxes.setState((s) => ({ queue: [...s.queue, { ...box, resolve }] })));
}

/** A message with an OK button (instead of alert()). */
export function notify(message: string): Promise<void> {
  return open({ kind: 'notify', message, ok: 'OK', danger: false }).then(() => undefined);
}

/** A question: true for the action, false for Cancel, Esc or a click outside (instead of confirm()). */
export function ask(message: string, opts: AskOptions = {}): Promise<boolean> {
  const guess = actionFor(message);
  return open({ kind: 'ask', message, ok: opts.ok ?? guess.label, cancel: opts.cancel ?? 'Cancel', danger: opts.danger ?? (opts.ok ? false : guess.danger) });
}

export function MessageHost() {
  const box = useBoxes((s) => s.queue[0]);
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Tab stays in the message; focus goes back where it was when the last one closes.
  const dialogBox = useDialogFocus<HTMLDivElement>(!!box);
  useEffect(() => {
    // Enter does the safe thing: the action for a message, Cancel for a question that removes something.
    if (box) setTimeout(() => (box.danger ? cancelRef.current : okRef.current)?.focus(), 0);
  }, [box]);
  // Esc answers "no" wherever the focus is, before anything else in the window sees it.
  useEffect(() => {
    if (!box) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      useBoxes.setState((s) => ({ queue: s.queue.slice(1) }));
      box.resolve(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [box]);
  if (!box) return null;
  const done = (v: boolean) => {
    useBoxes.setState((s) => ({ queue: s.queue.slice(1) }));
    box.resolve(v);
  };
  const paras = box.message.split(/\n\s*\n/);
  return (
    <div className="fixed inset-0 z-[2500] flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) done(false); }}>
      <div
        ref={dialogBox}
        role="alertdialog"
        aria-modal="true"
        aria-label={paras[0].split('\n')[0].slice(0, 120)}
        className="w-[min(460px,94vw)] rounded-lg bg-white shadow-xl"
      >
        <div className="flex gap-3 px-5 pb-3 pt-4">
          <span aria-hidden className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm font-bold ${box.danger ? 'bg-red-100 text-red-700' : box.kind === 'ask' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
            {box.kind === 'ask' ? '?' : 'i'}
          </span>
          <div className="max-h-[60vh] min-w-0 flex-1 space-y-2 overflow-y-auto whitespace-pre-line break-words text-sm text-gray-800">
            {paras.map((p, i) => <p key={i} className={i === 0 ? 'font-medium text-gray-900' : 'text-gray-600'}>{p}</p>)}
          </div>
        </div>
        <div className="flex justify-end gap-2 rounded-b-lg border-t border-gray-100 bg-gray-50 px-4 py-2.5">
          {box.kind === 'ask' && (
            <button ref={cancelRef} type="button" className="rounded px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-200" onClick={() => done(false)}>{box.cancel}</button>
          )}
          <button
            ref={okRef}
            type="button"
            className={`rounded px-4 py-1.5 text-sm font-medium text-white ${box.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}
            onClick={() => done(true)}
          >
            {box.ok}
          </button>
        </div>
      </div>
    </div>
  );
}
