/**
 * Every rack of a client on one screen (Data → Racks Overview, like netTerrain's or Hudu's rack views): how full it
 * is, its power against its circuit and UPS, heat, weight, free switch ports, and what needs attention (nearly full,
 * a circuit or UPS above 80 %, short UPS runtime). Pure: the dialog, the reports and the tests use the same rows.
 */
import { findFreeU, usedUnits } from './rack';
import { portMap } from './portMap';
import { isPassThrough } from './trace';
import { fmtRuntime, rackPower } from './rackPower';
import type { DeviceNode, Project, StencilDef } from './types';

export type Level = 'ok' | 'warn' | 'bad';

export interface RackOverviewRow {
  id: string;
  name: string;
  location: string;
  units: number;
  usedU: number;
  /** Tallest free block, in U (what still fits). */
  largestFreeU: number;
  /** 0–1. */
  space: number;
  devices: number;
  powerW: number;
  btu: number;
  weightLb: number;
  /** Load on its circuit, 0–1+ (missing: no circuit entered). */
  circuit?: number;
  circuitText: string;
  /** The most loaded UPS, 0–1+, and the shortest runtime (minutes). */
  ups?: number;
  runtimeMin?: number;
  upsText: string;
  /** Switch ports (RJ45 / SFP) with nothing plugged in, on switches in this rack. */
  freePorts: number;
  photos: number;
  checks: { level: Level; text: string }[];
  level: Level;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function rackOverview(p: Project, stencil: (id: string) => StencilDef | undefined): RackOverviewRow[] {
  const devices = new Map(p.pages.flatMap((pg) => pg.nodes).filter((n): n is DeviceNode => n.type === 'device').map((n) => [n.id, n]));
  return (p.racks ?? []).map((r) => {
    // Blanking panels fill a gap that equipment can still go into: free space, not used.
    const open = { ...r, items: r.items.filter((it) => it.kind !== 'blank') };
    const usedU = usedUnits(open);
    let largestFreeU = 0;
    for (let h = r.units - usedU; h >= 1; h--) if (findFreeU(open, h, 'full') !== null) { largestFreeU = h; break; }
    const pw = rackPower(p, r, stencil);
    let freePorts = 0;
    for (const it of r.items) {
      const d = it.nodeId ? devices.get(it.nodeId) : undefined;
      const st = d && stencil(d.data.stencilId);
      // As Sites and the Port Map count them: active switches only, a port is free when nothing is plugged in, noted
      // or up on it, and it isn't disabled.
      if (!d || !st || st.category !== 'Switching' || isPassThrough(d, st)) continue;
      freePorts += portMap(p, d.id, stencil)?.free ?? 0;
    }
    const space = r.units ? usedU / r.units : 0;
    const circuit = pw.circuit?.pct;
    const worst = pw.ups.length ? pw.ups.reduce((a, b) => (b.pct > a.pct ? b : a)) : undefined;
    const runtimeMin = pw.ups.length ? Math.min(...pw.ups.map((u) => u.runtimeMin)) : undefined;
    const checks: RackOverviewRow['checks'] = [];
    if (usedU >= r.units) checks.push({ level: 'bad', text: 'Full' });
    else if (space >= 0.9) checks.push({ level: 'warn', text: `Nearly full: ${r.units - usedU}U free` });
    if (circuit !== undefined && circuit > 1) checks.push({ level: 'bad', text: `Circuit overloaded (${pct(circuit)})` });
    else if (circuit !== undefined && circuit > 0.8) checks.push({ level: 'warn', text: `Circuit above 80% (${pct(circuit)})` });
    if (worst && worst.pct > 1) checks.push({ level: 'bad', text: `${worst.name} overloaded (${pct(worst.pct)})` });
    else if (worst && worst.pct > 0.8) checks.push({ level: 'warn', text: `${worst.name} above 80% (${pct(worst.pct)})` });
    if (runtimeMin !== undefined && runtimeMin < 5 && !(worst && worst.pct > 1)) checks.push({ level: 'warn', text: `UPS runtime about ${fmtRuntime(runtimeMin)}` });
    // The power cords' own findings (a PDU overloaded, no redundancy, equipment not plugged in); a UPS overload is
    // already the line above.
    for (const w of pw.cords?.warnings ?? []) {
      if (pw.ups.some((u) => w.startsWith(`${u.name} is overloaded`))) continue;
      checks.push({ level: /overloaded/.test(w) ? 'bad' : 'warn', text: w });
    }
    const level: Level = checks.some((c) => c.level === 'bad') ? 'bad' : checks.length ? 'warn' : 'ok';
    return {
      id: r.id, name: r.name, location: r.location ?? '', units: r.units, usedU, largestFreeU, space,
      devices: r.items.filter((it) => it.kind === 'device').length,
      powerW: pw.totalW, btu: pw.btu, weightLb: pw.weightLb,
      circuit, circuitText: pw.circuit ? `${pw.circuit.amps} A / ${pw.circuit.volts} V${pw.circuit.redundant ? ' A+B' : ''}: ${pct(pw.circuit.pct)}` : '',
      ups: worst?.pct, runtimeMin, upsText: pw.ups.map((u) => `${u.name} ${pct(u.pct)}, ~${fmtRuntime(u.runtimeMin)}`).join('; '),
      freePorts, photos: r.photos?.length ?? 0, checks, level,
    };
  });
}

/** The overview as report rows (PDF, Word, print, CSV). */
export const RACK_TABLE = ['Rack', 'Space', 'Power', 'Heat', 'Weight', 'Circuit load', 'UPS load and runtime', 'Free switch ports', 'Check'];
export function rackTableRows(rows: RackOverviewRow[]): string[][] {
  return rows.map((r) => [
    [r.name, r.location].filter(Boolean).join(' – '),
    `${r.usedU} of ${r.units}U (${r.largestFreeU}U free together)`,
    r.powerW ? `${r.powerW} W` : '', r.btu ? `${r.btu} BTU/h` : '', r.weightLb ? `${r.weightLb} lb` : '',
    r.circuitText, r.upsText, String(r.freePorts), r.checks.map((c) => c.text).join('; ') || 'OK',
  ]);
}
