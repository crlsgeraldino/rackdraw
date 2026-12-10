/** Keyboard and accessibility (f14): menus' arrow keys, drop-down ARIA, and every dialog wired for focus. */
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { popupAria, stepIndex } from '../src/lib/menuKeys';

const SRC = join(import.meta.dirname, '..', 'src', 'components');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith('.tsx') ? [join(dir, d.name)] : []));
const read = (f: string) => readFileSync(f, 'utf8');

describe('menu and tab arrow keys', () => {
  it('Down / Up move and wrap round; Home / End go to the ends', () => {
    assert.equal(stepIndex('ArrowDown', 0, 3), 1);
    assert.equal(stepIndex('ArrowDown', 2, 3), 0);
    assert.equal(stepIndex('ArrowUp', 0, 3), 2);
    assert.equal(stepIndex('Home', 2, 3), 0);
    assert.equal(stepIndex('End', 0, 3), 2);
  });
  it('from no item, Down is the first and Up the last', () => {
    assert.equal(stepIndex('ArrowDown', -1, 4), 0);
    assert.equal(stepIndex('ArrowUp', -1, 4), 3);
  });
  it('tabs use Left / Right; other keys and empty menus give nothing', () => {
    assert.equal(stepIndex('ArrowRight', 1, 3, 'horizontal'), 2);
    assert.equal(stepIndex('ArrowLeft', 0, 3, 'horizontal'), 2);
    assert.equal(stepIndex('ArrowDown', 0, 3, 'horizontal'), null);
    assert.equal(stepIndex('Enter', 0, 3), null);
    assert.equal(stepIndex('ArrowDown', -1, 0), null);
  });
});

describe('drop-down buttons', () => {
  it('a drop-down trigger says it has a popup and whether it is open, not "pressed"', () => {
    assert.deepEqual(popupAria({ open: false }, true), { 'aria-haspopup': 'true', 'aria-expanded': false });
    assert.deepEqual(popupAria({ open: true }, false), { 'aria-haspopup': 'true', 'aria-expanded': true });
    assert.deepEqual(popupAria(null, true, true), { 'aria-haspopup': 'menu', 'aria-expanded': true });
  });
  it('an ordinary toggle stays a pressed button', () => {
    assert.deepEqual(popupAria(null, true), { 'aria-pressed': true });
  });
});

describe('dialogs take the keyboard focus', () => {
  it('every modal dialog uses useDialogFocus (focus in, Tab kept inside, focus back on close)', () => {
    // The photo viewer focuses itself and captures its own keys.
    const own = new Set(['PhotoStrip.tsx']);
    const missing = files(SRC)
      .filter((f) => /(?<!\[)aria-modal="true"/.test(read(f)) && !own.has(f.split(/[\\/]/).pop()!))
      .filter((f) => !/useDialogFocus</.test(read(f)))
      .map((f) => f.split(/[\\/]/).pop());
    assert.deepEqual(missing, []);
  });
  it('as many dialog refs as modal dialogs in each file', () => {
    for (const f of files(SRC)) {
      const s = read(f);
      const dialogs = (s.match(/(?<!\[)aria-modal="true"/g) ?? []).length;
      if (!dialogs || /PhotoStrip|MessageHost/.test(f)) continue;
      const hooked = (s.match(/useDialogFocus<\w+>\(/g) ?? []).length;
      assert.ok(hooked >= dialogs, `${f}: ${dialogs} dialogs, ${hooked} useDialogFocus`);
    }
  });
  it('Edit shape and the text prompt close with Escape wherever the focus is', () => {
    for (const name of ['StencilEditor.tsx', 'PromptHost.tsx', 'PasswordHost.tsx', 'ChangeShapeDialog.tsx']) {
      assert.match(read(join(SRC, name)), /useEscape\(/, name);
    }
  });
  it('a dialog in the hidden copy of the ribbon (command search) leaves the focus alone', () => {
    assert.match(read(join(SRC, '..', 'lib', 'useDialogFocus.ts')), /closest\('\[hidden\]'\)/);
  });
});

describe('shortcuts', () => {
  const editor = read(join(SRC, 'Editor.tsx'));
  it('Ctrl+S is handled before the "typing in a field" gate', () => {
    const save = editor.indexOf("key === 's') { e.preventDefault(); void saveClient(e.shiftKey)");
    const gate = editor.indexOf('if (inField(e.target)) return;', editor.indexOf('// Keyboard shortcuts (outside of text fields).'));
    assert.ok(save > 0 && gate > 0 && save < gate);
  });
  it('F2 already handled (a page tab renaming) is left alone', () => {
    assert.match(editor, /e\.key === 'F2'\) \{\s*if \(e\.defaultPrevented\) return;/);
  });
  it('Ctrl+K / Alt+Q, Ctrl+P and Ctrl+F1 wait while a dialog is open', () => {
    assert.match(read(join(SRC, 'ribbon', 'CommandSearch.tsx')), /if \(modalOpen\(\)\) return;/);
    assert.match(read(join(SRC, 'ribbon', 'Ribbon.tsx')), /const behind = modalOpen\(\);/);
  });
});
