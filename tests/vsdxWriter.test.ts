/** The .vsdx package RackDraw writes: the parts real Visio needs before it will open the file at all. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { writeVsdx } from '../src/lib/visio/vsdxWriter';

const pkg = () => unzipSync(writeVsdx({
  title: 'T',
  media: {},
  pages: [
    { name: 'Background', width: 11, height: 8.5, background: true, shapes: [] },
    { name: 'Network', width: 11, height: 8.5, backPage: 0, shapes: [{ kind: 'rect', box: { x: 1, y: 1, w: 1, h: 1 }, fill: '#FFFFFF' }] },
  ],
}));

test('has the windows part Visio requires (without it Visio says "some parts are missing or invalid")', () => {
  const f = pkg();
  const win = strFromU8(f['visio/windows.xml']);
  assert.match(win, /<Window ID="0" WindowType="Drawing" ContainerType="Page" Page="1"/); // the first foreground page
  assert.match(strFromU8(f['visio/_rels/document.xml.rels']), /relationships\/windows" Target="windows.xml"/);
  assert.match(strFromU8(f['[Content_Types].xml']), /PartName="\/visio\/windows.xml" ContentType="application\/vnd.ms-visio.windows\+xml"/);
});

test('every part a relationship points at is in the package', () => {
  const f = pkg();
  for (const [name, bytes] of Object.entries(f)) {
    if (!name.endsWith('.rels')) continue;
    const base = name.replace(/_rels\/[^/]*\.rels$/, '');
    for (const [, target] of strFromU8(bytes).matchAll(/Target="([^"]+)"/g)) {
      const parts = (base + target).split('/');
      const resolved: string[] = [];
      for (const p of parts) {
        if (p === '..') resolved.pop();
        else resolved.push(p);
      }
      assert.ok(f[resolved.join('/')], `${name} points at ${target}, which is missing`);
    }
  }
});

test('cables are glued to their ports, and labels follow their device or cable, so moving a device in Visio keeps the drawing together', () => {
  const ports = [{ x: 0.2, y: 0.45, name: 'P1', side: 'bottom' as const }, { x: 1.8, y: 0.05, name: 'P2', side: 'top' as const }];
  const f = unzipSync(writeVsdx({
    media: { 'image1.png': new Uint8Array([1]) },
    pages: [{ name: 'Network', width: 8, height: 6, shapes: [
      { kind: 'line', key: 'c', points: [{ x: 1.2, y: 1.95 }, { x: 1.2, y: 3 }, { x: 4.8, y: 3 }, { x: 4.8, y: 4.05 }], glue: { begin: { key: 'a', port: 0 }, end: { key: 'b' } } },
      { kind: 'image', name: 'Switch A', key: 'a', box: { x: 1, y: 1.5, w: 2, h: 0.5 }, media: 'image1.png', ports },
      { kind: 'image', name: 'Switch B', key: 'b', box: { x: 3, y: 4, w: 2, h: 0.5 }, media: 'image1.png', ports },
      { kind: 'rect', name: 'Switch A label', follow: 'a', box: { x: 1, y: 2.1, w: 1, h: 0.2 }, fill: null },
      { kind: 'rect', name: 'Uplink', follow: { key: 'c', at: 'mid' }, box: { x: 2.8, y: 2.92, w: 0.4, h: 0.16 }, fill: null },
      { kind: 'line', name: 'Loose', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
    ] }],
  }));
  const xml = strFromU8(f['visio/pages/page1.xml']);
  // The connector: a 1D, right-angle-routed shape whose Begin follows connection point 1 of Sheet.2, End the centre of Sheet.3.
  assert.match(xml, /<Cell N="BeginX" V="1.2" F="PAR\(PNT\(Sheet.2!Connections.X1,Sheet.2!Connections.Y1\)\)"\/>/);
  assert.match(xml, /<Cell N="EndX" V="4.8" F="PAR\(PNT\(Sheet.3!PinX,Sheet.3!PinY\)\)"\/>/);
  assert.match(xml, /<Cell N="ObjType" V="2"\/><Cell N="ShapeRouteStyle" V="1"\/>/);
  assert.match(xml, /<Connect FromSheet="1" FromCell="BeginX" FromPart="9" ToSheet="2" ToCell="Connections.X1" ToPart="100"\/>/);
  assert.match(xml, /<Connect FromSheet="1" FromCell="EndX" FromPart="12" ToSheet="3" ToCell="PinX" ToPart="3"\/>/);
  // Glued-to shapes keep a plain universal name for the formulas, and their own name for people.
  assert.match(xml, /<Shape ID="2" NameU="Sheet.2" Name="Switch A"/);
  // Connection points point into the device from their side, so Visio routes the cable out that side.
  assert.match(xml, /<Row N="P1" IX="0"><Cell N="X" V="0.2"\/><Cell N="Y" V="0.05"\/><Cell N="DirX" V="0"\/><Cell N="DirY" V="1"\/>/);
  assert.match(xml, /<Row N="P2" IX="1"><Cell N="X" V="1.8"\/><Cell N="Y" V="0.45"\/><Cell N="DirX" V="0"\/><Cell N="DirY" V="-1"\/>/);
  // The label keeps its offset from its device; the cable label from the middle of its cable.
  assert.match(xml, /<Cell N="PinX" V="1.5" F="Sheet.2!PinX-0.5"\/><Cell N="PinY" V="3.8" F="Sheet.2!PinY-0.45"\/>/);
  assert.match(xml, /<Cell N="PinX" V="3" F="\(Sheet.1!BeginX\+Sheet.1!EndX\)\/2\+0"\/>/);
  // A line with no glue stays a plain 2D line.
  const loose = xml.slice(xml.indexOf('Name="Loose"'));
  assert.doesNotMatch(loose.slice(0, loose.indexOf('</Shape>')), /BeginX/);
});

test('zones and HA groups are Visio containers that list their devices (and each device its containers), as Visio saves them', () => {
  const dev = (key: string, x: number) => ({ kind: 'rect' as const, name: key, key, box: { x, y: 2, w: 1, h: 0.5 }, fill: '#FFFFFF' });
  const f = unzipSync(writeVsdx({
    media: {},
    pages: [{ name: 'Network', width: 11, height: 8.5, shapes: [
      { kind: 'rect', name: 'Server room', key: 'zone', container: true, members: ['a', 'b', 'gone'], box: { x: 0.5, y: 1, w: 6, h: 3 }, fill: null },
      { kind: 'rect', name: 'HA pair', key: 'ha', container: true, members: ['a'], box: { x: 0.8, y: 1.8, w: 1.5, h: 1 }, fill: null },
      { kind: 'rect', name: 'Server room heading', follow: 'zone', box: { x: 0.5, y: 1, w: 6, h: 0.3 }, fill: '#0EA5E9' },
      dev('a', 1), dev('b', 3),
    ] }],
  }));
  const xml = strFromU8(f['visio/pages/page1.xml']);
  const shape = (name: string) => { const i = xml.indexOf(`Name="${name}"`); return xml.slice(i, xml.indexOf('</Shape>', i)); };
  // A member that isn't on the page (left out of this view) is skipped.
  assert.match(shape('Server room'), /<Cell N="Relationships" V="0" F="SUM\(DEPENDSON\(1,Sheet.4!SheetRef\(\),Sheet.5!SheetRef\(\)\)\)"\/>/);
  assert.match(shape('Server room'), /<Row N="msvStructureType"><Cell N="Value" V="Container" U="STR"\/><\/Row>.*<Row N="msvSDContainerResize"><Cell N="Value" V="1"\/><\/Row>/);
  assert.match(shape('a'), /F="SUM\(DEPENDSON\(4,Sheet.1!SheetRef\(\),Sheet.2!SheetRef\(\)\)\)"/);
  assert.match(shape('b'), /F="SUM\(DEPENDSON\(4,Sheet.1!SheetRef\(\)\)\)"/);
  assert.match(shape('Server room heading'), /<Cell N="PinX" V="3.5" F="Sheet.1!PinX\+0"\/>/);
});
