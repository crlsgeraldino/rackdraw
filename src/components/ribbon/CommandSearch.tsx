'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { commandsFrom, controlsIn, searchCommands, type Command } from './commands';
import { Icon } from './icons';
import { modalOpen } from '@/lib/modal';

/**
 * The search box in the title bar (Alt+Q or Ctrl+K, like Office's "Tell me"). While it is open the ribbon renders
 * every tab out of sight (`hidden`, see Ribbon), and the commands are read from that copy.
 */
export function CommandSearch({ open, setOpen, hidden, run, extra = [] }: {
  open: boolean;
  setOpen: (v: boolean) => void;
  /** The hidden copy of the tabs: one element per tab with data-cmd-where and data-cmd-tab. */
  hidden: React.ReactNode;
  run: (c: Command) => void;
  /** Commands that aren't a control in the tabs (they carry their own `run`). */
  extra?: Command[];
}) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState<Command[]>([]);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const copy = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      // Not behind a dialog: the search would open out of reach and take the focus from it.
      if (modalOpen()) return;
      if ((e.altKey && !e.ctrlKey && k === 'q') || ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k === 'k')) {
        e.preventDefault();
        setOpen(true);
        setTimeout(() => input.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [setOpen]);

  // Read the commands from the hidden tabs once they have rendered.
  useLayoutEffect(() => {
    if (!open) return;
    const read = () => {
      if (!copy.current) return;
      const list: Command[] = [];
      for (const t of copy.current.querySelectorAll<HTMLElement>('[data-cmd-where]')) {
        list.push(...commandsFrom(controlsIn(t), t.dataset.cmdWhere!, t.dataset.cmdTab!));
      }
      setAll(list);
    };
    read();
    // Some controls appear once they have loaded (Interface size asks the desktop app): read again whenever the
    // hidden copy changes, however long that takes.
    let t: ReturnType<typeof setTimeout> | undefined;
    const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(read, 30); });
    if (copy.current) mo.observe(copy.current, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => { mo.disconnect(); clearTimeout(t); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', down);
    return () => window.removeEventListener('mousedown', down);
  }, [open, setOpen]);

  const found = useMemo(() => searchCommands([...all, ...extra], q), [all, extra, q]);
  const pick = (c: Command | undefined) => {
    if (!c || c.disabled) return;
    setOpen(false);
    setQ('');
    if (c.run) c.run();
    else run(c);
  };

  return (
    <div ref={box} className="relative">
      <div className="flex h-6 w-[min(260px,22vw)] items-center gap-1.5 rounded-md bg-white/15 px-2 text-white/90 focus-within:bg-white focus-within:text-slate-700 hover:bg-white/25">
        <Icon name="find" size={13} />
        <input
          ref={input}
          value={q}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); setQ(''); input.current?.blur(); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(found.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); pick(found[at]); }
          }}
          placeholder="Search commands (Alt+Q)"
          aria-label="Search commands"
          role="combobox"
          aria-controls="nc-command-list"
          aria-expanded={open && found.length > 0}
          className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-white/70 focus:placeholder:text-slate-400"
        />
      </div>
      {open && <div ref={copy} hidden aria-hidden>{hidden}</div>}
      {open && q.trim() && (
        <div id="nc-command-list" role="listbox" aria-label="Commands" className="absolute right-0 top-7 z-[1700] w-[380px] overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-slate-800 shadow-xl ring-1 ring-black/5">
          {found.length === 0 && <div className="px-3 py-2 text-xs text-slate-500">No command matches “{q.trim()}”. Help (F1) explains every tab.</div>}
          {found.map((c, i) => (
            <button
              key={`${c.where}|${c.group}|${c.kind}|${c.label}`}
              type="button"
              role="option"
              aria-selected={i === at}
              aria-disabled={c.disabled}
              onMouseEnter={() => setAt(i)}
              onClick={() => pick(c)}
              className={`flex w-full items-start gap-2 px-3 py-1.5 text-left ${i === at ? 'bg-blue-50' : ''} ${c.disabled ? 'cursor-default opacity-50' : ''}`}
            >
              <span className="mt-0.5 w-3 shrink-0 text-center text-[11px] text-blue-700">{c.kind === 'check' ? (c.checked ? '✓' : '') : c.kind === 'select' ? '▾' : ''}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{c.label}</span>
                <span className="block truncate text-[11px] text-slate-500">
                  {[c.tabLabel, c.group].filter(Boolean).join(' › ')}{c.disabled ? ' · needs a selection or a diagram' : c.title ? ` · ${c.title}` : ''}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
