/**
 * Pixels per CSS pixel for a picture going on paper (PDF, print, Word, slides): enough for about 5000 px along its
 * longer side (~500 dpi on a letter sheet, so lines and small port labels stay sharp when printed or zoomed); bigger
 * drawings get the screen's 2× until the picture would pass 6000 px along its longer side, then 6000 px, but never
 * below 1× (text as sharp as on screen at 100%). Always within PRINT_MAX_PIXELS and what a browser canvas can hold.
 * (Bigger drawings used to stay at 2× whatever their size: a wide page became a 12,000 px picture, and Word and
 * PowerPoint files of 170 MB.)
 */
export const PRINT_MAX_PIXELS = 25e6;
const SHARP_LONG = 5000;
const BIG_LONG = 6000;

export function printScale(width: number, height: number) {
  const long = Math.max(width, height, 1);
  const want = Math.min(8, SHARP_LONG / long);
  const floor = Math.min(2, Math.max(1, BIG_LONG / long));
  const cap = Math.min(14000 / long, Math.sqrt(PRINT_MAX_PIXELS / Math.max(1, width * height)));
  return Math.max(0.5, Math.min(Math.max(want, floor), cap));
}
