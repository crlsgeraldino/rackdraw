/** Search commands: which commands match what was typed, best first. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { searchCommands, type Command } from '../src/components/ribbon/commands';

const c = (label: string, title = '', group = '', tabLabel = 'Home', disabled = false): Command =>
  ({ where: tabLabel.toLowerCase(), tabLabel, group, label, title, kind: 'button', disabled });
const ALL = [
  c('Reports', 'Device reports with the fields you pick, to Excel, Word or CSV', 'Reports', 'Data'),
  c('Word report (.docx)', 'An editable report: every page and table', 'Export', 'File'),
  c('IP Plan', 'VLANs, subnets and gateways', 'Network', 'Data'),
  c('Table', 'A table on the page, e.g. VLANs, circuits or an IP plan', 'Tables', 'Insert'),
  c('Pan & Zoom', '', 'Show', 'View'),
  c('Zoom In', '', 'Zoom', 'View'),
  c('Group', 'Group the selection', 'Arrange', 'Home', true),
];
const labels = (q: string) => searchCommands(ALL, q).map((x) => x.label);

describe('search commands', () => {
  it('every word must match; the label counts most', () => {
    assert.deepEqual(labels('word report'), ['Word report (.docx)', 'Reports']);
    assert.deepEqual(labels('zoom'), ['Zoom In', 'Pan & Zoom']);
    assert.deepEqual(labels('pan zoom'), ['Pan & Zoom']);
  });
  it('tooltips find commands whose label says something else', () => {
    assert.deepEqual(labels('vlan'), ['IP Plan', 'Table'], 'what a tooltip leads with counts more');
  });
  it('commands that need a selection come after the rest, and nothing matches nothing', () => {
    assert.deepEqual(labels('group'), ['Group']);
    assert.deepEqual(labels(''), []);
    assert.deepEqual(labels('zzqx'), []);
  });
});
