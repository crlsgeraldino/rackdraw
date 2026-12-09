// Interface size: how large the ribbon, panes and text are drawn (the drawing's own zoom is separate).
// A 15" laptop at Windows' 125-150% display scaling leaves about 1280x720 to work in, where 100% fills the screen
// with ribbon and panes; "auto" steps down on such screens. The choice is kept in ui.json in the data folder.
const fs = require('node:fs');
const path = require('node:path');

/** The sizes offered in View → Interface size. */
const SIZES = [0.8, 0.9, 1, 1.1, 1.25];

/** The size "auto" picks for a screen's work area (in Windows' scaled pixels). */
function autoScale(work) {
  const w = Number(work && work.width) || 0;
  const h = Number(work && work.height) || 0;
  if (!w || !h) return 1;
  if (w < 1300 || h < 760) return 0.8;
  if (w < 1500 || h < 900) return 0.9;
  return 1;
}

/** 'auto' or one of SIZES. Anything else (a damaged or hand-edited file) is 'auto'. */
function normalize(setting) {
  return typeof setting === 'number' && SIZES.includes(setting) ? setting : 'auto';
}

function factorFor(setting, work) {
  const s = normalize(setting);
  return s === 'auto' ? autoScale(work) : s;
}

function readSetting(dir) {
  try {
    return normalize(JSON.parse(fs.readFileSync(path.join(dir, 'ui.json'), 'utf8')).scale);
  } catch {
    return 'auto';
  }
}

function writeSetting(dir, setting) {
  const s = normalize(setting);
  fs.writeFileSync(path.join(dir, 'ui.json'), JSON.stringify({ scale: s }));
  return s;
}

module.exports = { SIZES, autoScale, normalize, factorFor, readSetting, writeSetting };
