/**
 * Pixels per CSS pixel for a picture going on paper (PDF, print, Word, slides): enough for about 5000 px along its
 * longer side (~500 dpi on a letter sheet, so lines and small port labels stay sharp when printed or zoomed), never
 * below the screen's 2×, and kept within what a browser canvas can hold.
 */
export function printScale(width: number, height: number) {
  const long = Math.max(width, height, 1);
  const want = Math.max(2, Math.min(8, 5000 / long));
  const cap = Math.min(14000 / long, Math.sqrt(100e6 / Math.max(1, width * height)));
  return Math.max(0.5, Math.min(want, cap));
}
