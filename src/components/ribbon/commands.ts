/*
 * Search the ribbon's commands (Office's "Tell me" / Search box). The list is read from the ribbon itself, so every
 * button, checkbox and drop-down is found by its label, its tooltip, its group and its tab, with nothing to keep in
 * step by hand. Running a command goes to its tab, shows where it is, and uses it.
 */

export type CommandKind = 'button' | 'check' | 'select';

export interface Command {
  /** The ribbon tab ('home', 'view', …) or 'file' for the File page. */
  where: string;
  tabLabel: string;
  group: string;
  label: string;
  title: string;
  kind: CommandKind;
  disabled: boolean;
  checked?: boolean;
  /**
   * Commands that aren't a ribbon control in sight (Undo / Redo on the Quick Access Toolbar, every theme in the
   * Themes drop-down): run directly.
   */
  run?: () => void;
}

export interface Control { el: HTMLElement; kind: CommandKind; label: string; title: string; disabled: boolean; checked?: boolean; group: string }

const clean = (s: string | null | undefined) => (s ?? '').replace(/[▾▸…]/g, '').replace(/\s+/g, ' ').trim();

/** The group a control sits in (its label along the bottom), or '' outside a group. */
function groupOf(el: HTMLElement): string {
  const g = el.closest('.ribbon-group');
  if (g) return clean(g.lastElementChild?.textContent);
  // The File page: the heading above it ("Export").
  for (let n: Element | null = el; n; n = n.parentElement) {
    for (let p = n.previousElementSibling; p; p = p.previousElementSibling) if (p.tagName === 'H2') return clean(p.textContent);
  }
  return '';
}

/** Every command control inside `root`, in order. The same reading finds a command again when it is run. */
export function controlsIn(root: ParentNode): Control[] {
  const out: Control[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('button, label')) {
    if (el.tagName === 'BUTTON') {
      // Not commands: tab names, the File page's Back, recent-file rows.
      if (el.closest('label') || el.closest('li') || el.getAttribute('role') === 'tab') continue;
      const label = clean(el.getAttribute('aria-label') || el.textContent);
      if (!label || label.length > 80 || label === 'Back') continue;
      const own = el.getAttribute('title');
      out.push({ el, kind: 'button', label, title: clean(own && clean(own) !== label ? own : ''), disabled: (el as HTMLButtonElement).disabled, group: groupOf(el) });
      continue;
    }
    const box = el.querySelector<HTMLInputElement>('input[type=checkbox]');
    const select = el.querySelector<HTMLSelectElement>('select');
    if (box) {
      const label = clean(el.textContent);
      if (label) out.push({ el: box, kind: 'check', label, title: clean(el.getAttribute('title')), disabled: box.disabled, checked: box.checked, group: groupOf(el) });
    } else if (select) {
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ');
      const label = clean(select.getAttribute('aria-label') || own);
      if (label) out.push({ el: select, kind: 'select', label, title: clean(el.getAttribute('title')), disabled: select.disabled, group: groupOf(el) });
    }
  }
  return out;
}

/** The commands in one tab's controls, without repeats. */
export function commandsFrom(controls: Control[], where: string, tabLabel: string): Command[] {
  const seen = new Set<string>();
  const out: Command[] = [];
  for (const c of controls) {
    const key = `${c.group}|${c.kind}|${c.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ where, tabLabel, group: c.group, label: c.label, title: c.title, kind: c.kind, disabled: c.disabled, checked: c.checked });
  }
  return out;
}

/** Finds the control for a command among `controls` (the visible ribbon, once its tab is showing). */
export function findControl(controls: Control[], cmd: Pick<Command, 'group' | 'kind' | 'label'>): Control | undefined {
  return controls.find((c) => c.kind === cmd.kind && c.label === cmd.label && c.group === cmd.group)
    ?? controls.find((c) => c.kind === cmd.kind && c.label === cmd.label);
}

/** How well a command matches what was typed: every word must be somewhere in it; the label counts most. */
export function score(cmd: Command, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const label = cmd.label.toLowerCase();
  const rest = `${cmd.title} ${cmd.group} ${cmd.tabLabel}`.toLowerCase();
  const words = q.split(/\s+/);
  if (!words.every((w) => label.includes(w) || rest.includes(w))) return 0;
  let s = 1;
  if (label === q) s += 200;
  else if (label.startsWith(q)) s += 120;
  else if (label.includes(q)) s += 60;
  const labelWords = label.split(/[^a-z0-9]+/);
  for (const w of words) {
    if (labelWords.some((lw) => lw.startsWith(w))) s += 25;
    else if (label.includes(w)) s += 10;
    else if (cmd.title.toLowerCase().includes(w)) s += cmd.title.toLowerCase().indexOf(w) < 20 ? 7 : 4; // what the tooltip leads with
    else s += 2;
  }
  if (cmd.disabled) s -= 15;
  return s - label.length / 100;
}

/** The best matches first. */
export function searchCommands(all: Command[], query: string, max = 12): Command[] {
  return all
    .map((c) => ({ c, s: score(c, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, max)
    .map((x) => x.c);
}
