'use client';

import { CONTACT_HEADER, firstContact, RENEWAL_HEADER, renewalRows, renewalTable } from './clientInfo';
import { currentRevision } from './docSet';
import { getStencil } from '@/store/useDiagramStore';
import { RACK_TABLE, rackOverview, rackTableRows } from './rackOverview';
import { photoForReport, photoSubjects } from './photos';
import { writeDocx, type DocBlock } from './docx';
import { bomTableRows, cablePathRows, CHANGE_TABLE, complianceTables, connectionRows, reportAccessLines, reportContacts, REVISION_TABLE, revisionRows, deviceRows, ipPlanRows, lifecycleTableRows, patchingRows, PORT_MAP_TABLE, portMapTableRows, portRows, rackRows, recentChangeRows, pageSheetTitle, renderRack, siteRowsForReport, type PageRenderer } from './export';
import { pageAlt, rackAlt } from './altText';
import type { Project } from './types';

/**
 * "Export to Word" (like Visio's): a documentation report the MSP can edit and send — client details, a picture
 * of every page, rack elevations, and the device, connection, rack and port tables.
 */

// Picture area in inches on a Letter page with margins and a heading: landscape for pages, portrait for racks.
const LAND = { w: 9.6, h: 6.2 }, PORT = { w: 7.1, h: 8.7 }, PHOTO = { w: 6.5, h: 4.2 };

function dataUrlBytes(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function fit(w: number, h: number, box = LAND) {
  const k = Math.min(box.w / (w / 96), box.h / (h / 96), 1.5);
  return { wIn: (w / 96) * k, hIn: (h / 96) * k };
}

export async function exportWordReport(p: Project, renderPage: PageRenderer): Promise<Uint8Array> {
  const blocks: DocBlock[] = [];
  const media: Record<string, Uint8Array> = {};
  const add = (url: string, w: number, h: number, box = LAND, alt?: string) => {
    const name = `image${Object.keys(media).length + 1}.png`;
    media[name] = dataUrlBytes(url);
    blocks.push({ kind: 'image', media: name, ...fit(w, h, box), alt });
  };

  blocks.push({ kind: 'title', text: p.name });
  const details: [string, string | undefined][] = [
    ['Site', p.site], ['Address', p.address], ['On-site contact', p.contact || firstContact(p)],
    ['Prepared by', p.titleBlock?.preparedBy], ['Drawn by', p.titleBlock?.author], ['Revision', currentRevision(p.titleBlock)],
    ['Date', p.titleBlock?.date || new Date().toLocaleDateString()],
  ];
  blocks.push({ kind: 'table', header: ['Detail', 'Value'], rows: details.filter(([, v]) => v).map(([k, v]) => [k, v!]), widths: [0.25, 0.75] });
  if (p.notes) blocks.push({ kind: 'para', text: p.notes });

  for (const pg of p.pages) {
    const img = await renderPage(pg);
    if (!img) continue;
    blocks.push({ kind: 'pageBreak' }, { kind: 'h1', text: pageSheetTitle(p, pg) });
    add(img.url, img.width, img.height, LAND, pageAlt(p, pg));
  }
  // Racks are tall: they go on portrait pages, like a Visio rack diagram; the tables go back to landscape.
  const racks = p.racks ?? [];
  for (const [i, rack] of racks.entries()) {
    const img = await renderRack(p, rack);
    blocks.push(i === 0 ? { kind: 'section', landscape: false } : { kind: 'pageBreak' }, { kind: 'h1', text: `Rack: ${[rack.name, rack.location].filter(Boolean).join(' – ')}` });
    add(img.url, img.width, img.height, PORT, rackAlt(p, rack));
  }
  // Site photos of devices and racks, each with its caption (as JPEG: Word can't show WebP).
  for (const s of photoSubjects(p)) {
    blocks.push({ kind: 'pageBreak' }, { kind: 'h1', text: `Photos: ${s.title}` });
    for (const [i, ph] of s.photos.entries()) {
      try {
        const img = await photoForReport(ph.src, 1200);
        const name = `photo${Object.keys(media).length + 1}.jpg`;
        media[name] = dataUrlBytes(img.url);
        blocks.push({ kind: 'image', media: name, ...fit(img.width, img.height, PHOTO), alt: ph.caption || `Photo ${i + 1} of ${s.title}` });
      } catch { continue; }
      blocks.push({ kind: 'para', text: ph.caption || `Photo ${i + 1}`, color: '555555', sizePt: 9 });
    }
  }
  let portrait = racks.length > 0;

  const table = (title: string, header: string[], rows: (string | number)[][], widths?: number[]) => {
    if (!rows.length) return;
    blocks.push(portrait ? { kind: 'section', landscape: true } : { kind: 'pageBreak' }, { kind: 'h1', text: title }, { kind: 'table', header, rows: rows.map((r) => r.map((c) => String(c ?? ''))), widths });
    portrait = false;
  };
  table('Contacts', CONTACT_HEADER, reportContacts(p), [0.17, 0.15, 0.13, 0.2, 0.08, 0.27]);
  table('Site access', ['Topic', 'Details'], reportAccessLines(p), [0.2, 0.8]);
  table('Devices', ['Page', 'Name', 'Type', 'Model', 'IP', 'Serial', 'Asset tag', 'Rack / location'],
    deviceRows(p).map((d) => [d.page, d.name, d.type, d.model, d.ip, d.serial, d.assetTag, d.rack || d.location]), [0.1, 0.16, 0.14, 0.13, 0.11, 0.13, 0.09, 0.14]);
  if (p.vlans?.length) {
    const ip = ipPlanRows(p);
    table('IP plan', ['VLAN', 'Name', 'Subnet', 'Gateway', 'DHCP range', 'Use', 'Next free'], ip.plan.map((r) => [r.vlan, r.name, r.subnet, r.gateway, r.dhcp, r.use, r.next]), [0.07, 0.15, 0.15, 0.12, 0.2, 0.2, 0.11]);
    table('IP addresses', ['IP', 'Device', 'VLAN', 'Check'], ip.ips.map((r) => [r.ip, r.device, r.vlan, r.check]), [0.15, 0.35, 0.25, 0.25]);
  }
  {
    const lc = lifecycleTableRows(p);
    table('Lifecycle', ['Device', 'Model', 'Serial', 'Purchased', 'Warranty ends', 'End of life', 'State'], lc.devices.map((r) => [r.device, r.model, r.serial, r.purchase, r.warranty, r.eol, r.state]), [0.17, 0.17, 0.12, 0.1, 0.16, 0.16, 0.12]);
    table('Circuits', ['On', 'Carrier', 'Circuit ID', 'Type', 'Bandwidth', 'Support phone', 'Contract ends'], lc.circuits.map((r) => [r.device, r.carrier, r.circuitId, r.kind, r.bandwidth, r.support, r.contractEnd]), [0.16, 0.16, 0.14, 0.16, 0.1, 0.14, 0.14]);
  }
  {
    const ct = complianceTables(p);
    if (ct) {
      table(ct.scope.title, ct.scope.header, ct.scope.rows, [0.08, 0.22, 0.18, 0.14, 0.38]);
      table(ct.flows.title, ct.flows.header, ct.flows.rows, [0.04, 0.18, 0.19, 0.19, 0.12, 0.1, 0.18]);
    }
  }
  table('Renewals', RENEWAL_HEADER, renewalTable(renewalRows(p)), [0.12, 0.2, 0.11, 0.09, 0.1, 0.05, 0.07, 0.07, 0.19]);
  table('Racks', RACK_TABLE, rackTableRows(rackOverview(p, getStencil)), [0.11, 0.13, 0.07, 0.09, 0.06, 0.13, 0.18, 0.07, 0.16]);
  table('Patching', ['Rack', 'Position', 'Device', 'Port', 'To device', 'Port', 'Where', 'Cable', 'VLAN'],
    patchingRows(p).map((r) => [r.rack, r.fromPosition, r.fromDevice, r.fromPort, r.toDevice, r.toPort, r.toWhere, r.cable, r.vlan]), [0.11, 0.08, 0.17, 0.07, 0.17, 0.07, 0.13, 0.1, 0.1]);
  table('Cable paths', ['From', 'Via (patch panels)', 'To', 'Jack / notes', 'Cables'], cablePathRows(p).map((r) => [r.from, r.via, r.to, r.notes, r.cables]), [0.2, 0.3, 0.2, 0.15, 0.15]);
  table('Bill of materials', ['Section', 'Qty', 'Unit', 'Item', 'Detail'], bomTableRows(p).bom, [0.15, 0.07, 0.06, 0.35, 0.37]);
  table('Port capacity', ['Device', 'Model', 'Ports', 'Used', 'Free', 'PoE W / budget', 'Check'], bomTableRows(p).capacity, [0.18, 0.24, 0.07, 0.07, 0.07, 0.12, 0.25]);
  { const st = siteRowsForReport(p); table('Sites', st.header, st.rows, [0.12, 0.06, 0.06, 0.06, 0.07, 0.12, 0.09, 0.04, 0.08, 0.16, 0.07, 0.07]); }
  table('Port maps (ports in use)', PORT_MAP_TABLE, portMapTableRows(p), [0.16, 0.08, 0.22, 0.18, 0.06, 0.07, 0.08, 0.15]);
  table('Recent changes (90 days)', CHANGE_TABLE, recentChangeRows(p), [0.14, 0.08, 0.28, 0.5]);
  table('Connections', ['Page', 'From', 'Port', 'To', 'Port', 'Cable', 'Function', 'VLAN', 'Length', 'Label'],
    connectionRows(p).map((c) => [c.page, c.fromDevice, c.fromPort, c.toDevice, c.toPort, c.cable, c.role, c.vlan, c.length, c.label]), [0.09, 0.15, 0.07, 0.15, 0.07, 0.08, 0.1, 0.07, 0.08, 0.14]);
  table('Rack contents', ['Rack', 'Position', 'Depth', 'Item', 'Model', 'Serial', 'Asset tag', 'Power'],
    rackRows(p).map((r) => [r.rack, r.position, r.depth, r.item, r.model, r.serial, r.assetTag, r.powerW === '' ? '' : `${r.powerW} W`]));
  table('Port notes', ['Device', 'Port', 'Uplink', 'Link', 'Connected to', 'IP', 'VLAN', 'Notes'],
    portRows(p).map((r) => [r.device, r.port, r.uplink, r.link, r.connectedTo, r.ip, r.vlan, r.notes]), [0.14, 0.07, 0.07, 0.12, 0.2, 0.11, 0.06, 0.23]);
  table('Revision history', REVISION_TABLE, revisionRows(p), [0.08, 0.14, 0.18, 0.6]);

  return writeDocx({ blocks, media, title: p.name, landscape: true });
}
