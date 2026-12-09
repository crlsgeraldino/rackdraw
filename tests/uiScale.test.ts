/** View → Interface size: what "auto" picks for a screen, and the saved setting. */
import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const ui = createRequire(import.meta.url)('../electron/uiScale.cjs') as {
  SIZES: number[];
  autoScale: (w: { width: number; height: number }) => number;
  factorFor: (s: unknown, w: { width: number; height: number }) => number;
  readSetting: (dir: string) => 'auto' | number;
  writeSetting: (dir: string, s: unknown) => 'auto' | number;
};

describe('interface size', () => {
  it('auto is smaller on laptop screens, 100% on desktop monitors', () => {
    assert.equal(ui.autoScale({ width: 1280, height: 672 }), 0.8, '15" 1080p at 150%');
    assert.equal(ui.autoScale({ width: 1366, height: 728 }), 0.8, '1366×768 laptop');
    assert.equal(ui.autoScale({ width: 1536, height: 824 }), 0.9, '15" 1080p at 125%');
    assert.equal(ui.autoScale({ width: 1440, height: 860 }), 0.9);
    assert.equal(ui.autoScale({ width: 1920, height: 1032 }), 1, '24" 1080p at 100%');
    assert.equal(ui.autoScale({ width: 0, height: 0 }), 1, 'unknown screen: 100%');
  });
  it('a chosen size wins over auto; anything unknown is auto', () => {
    assert.equal(ui.factorFor(1.1, { width: 1280, height: 672 }), 1.1);
    assert.equal(ui.factorFor('auto', { width: 1280, height: 672 }), 0.8);
    assert.equal(ui.factorFor(3, { width: 1920, height: 1032 }), 1, 'not an offered size');
    assert.equal(ui.factorFor('big', { width: 1920, height: 1032 }), 1);
  });
  it('the setting survives a restart; a damaged file means auto', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rd-ui-'));
    assert.equal(ui.readSetting(dir), 'auto', 'no file yet');
    ui.writeSetting(dir, 0.9);
    assert.equal(ui.readSetting(dir), 0.9);
    ui.writeSetting(dir, 'auto');
    assert.equal(ui.readSetting(dir), 'auto');
    writeFileSync(join(dir, 'ui.json'), '{not json');
    assert.equal(ui.readSetting(dir), 'auto');
  });
});
