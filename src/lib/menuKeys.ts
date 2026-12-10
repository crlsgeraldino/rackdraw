/**
 * Where the arrow keys go in a menu or a row of tabs: the item index to focus next, or null when the key is not one
 * of them. Wraps round at both ends; from nowhere (i = -1), Down goes to the first item and Up to the last.
 */
export function stepIndex(key: string, i: number, count: number, dir: 'vertical' | 'horizontal' = 'vertical'): number | null {
  if (count <= 0) return null;
  const next = dir === 'vertical' ? 'ArrowDown' : 'ArrowRight';
  const prev = dir === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === next) return i < 0 ? 0 : (i + 1) % count;
  if (key === prev) return i < 0 ? count - 1 : (i - 1 + count) % count;
  return null;
}

/**
 * The ARIA state of a button that opens a menu or panel: aria-haspopup and aria-expanded rather than aria-pressed
 * (inside a drop-down's trigger, or marked `caret`); an ordinary toggle keeps aria-pressed.
 */
export function popupAria(drop: { open: boolean } | null, active: boolean | undefined, caret?: boolean) {
  if (drop) return { 'aria-haspopup': 'true' as const, 'aria-expanded': drop.open };
  if (caret) return { 'aria-haspopup': 'menu' as const, 'aria-expanded': !!active };
  return { 'aria-pressed': active };
}
