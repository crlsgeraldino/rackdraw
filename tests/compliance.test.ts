/** Compliance scope: badges, the gaps an assessor would find, and data flows on the Logical network page. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { complianceIssues, endName, scopeBadge, type Compliance } from '../src/lib/compliance';
import { logicalLayout, logicalModel } from '../src/lib/logicalView';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, Project } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as AppNode;
const project = (vlans: Project['vlans'], compliance?: Compliance, nodes: AppNode[] = []): Project =>
  ({ id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, vlans, compliance, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges: [] }] }) as Project;

test('badges name the framework\'s scope', () => {
  assert.equal(scopeBadge('in', { framework: 'pci' }), 'IN SCOPE (CDE)');
  assert.equal(scopeBadge('in', { framework: 'hipaa' }), 'IN SCOPE (ePHI)');
  assert.equal(scopeBadge('in', { framework: 'custom', name: 'PII' }), 'IN SCOPE (PII)');
  assert.equal(scopeBadge('out', { framework: 'pci' }), 'OUT OF SCOPE');
  assert.equal(scopeBadge('in', undefined), undefined);
});

test('the usual gaps: guest Wi-Fi in scope, no firewall in front, unencrypted flow out, dangling ends', () => {
  const vlans = [
    { id: 'pos', vlan: '60', name: 'POS', subnet: '10.0.60.0/24', scope: 'in' as const },
    { id: 'wifi', vlan: '40', name: 'Guest Wi-Fi', subnet: '10.0.40.0/24', scope: 'in' as const },
  ];
  const c: Compliance = { framework: 'pci', flows: [
    { id: 'a', name: 'Backup', from: 'net:pos', to: 'ext:Cloud', encrypted: false },
    { id: 'b', name: 'Old', from: 'dev:gone', to: 'net:pos' },
  ] };
  // No router: nothing is shown in front of either in-scope network.
  const p = project(vlans, c, [dev('t1', 'workstation', { ip: '10.0.60.5' })]);
  const issues = complianceIssues(c, vlans, logicalModel(p, stencil), new Set(['t1']));
  const msgs = issues.map((i) => i.message).join('\n');
  assert.match(msgs, /Guest Wi-Fi is a guest \/ wireless network marked In scope/);
  assert.match(msgs, /No firewall or router is shown in front of VLAN 60 POS/);
  assert.match(msgs, /"Backup" leaves the network unencrypted/);
  assert.match(msgs, /"Old" points at something no longer in the client/);
  assert.equal(issues.find((i) => /unencrypted/.test(i.message))!.severity, 'error');
  // With a firewall as the gateway, the segmentation gap goes away.
  const withFw = project(vlans, c, [dev('t1', 'workstation', { ip: '10.0.60.5' }), dev('fw', 'firewall', { ip: '10.0.60.1' })]);
  assert.doesNotMatch(complianceIssues(c, vlans, logicalModel(withFw, stencil), new Set(['t1', 'fw'])).map((i) => i.message).join('\n'), /No firewall/);
});

test('flows become numbered links between networks, routers and outside parties; a device stands for its network', () => {
  const vlans = [{ id: 'pos', vlan: '60', name: 'POS', subnet: '10.0.60.0/24', scope: 'in' as const }, { id: 'srv', vlan: '50', name: 'Servers', subnet: '10.0.50.0/24' }];
  const nodes = [dev('fw', 'firewall', { ip: '10.0.60.1' }), dev('db', 'server', { ip: '10.0.50.10' })];
  const flows = [
    { id: 'a', name: 'Card', from: 'net:pos', to: 'ext:Payment processor', encrypted: true },
    { id: 'b', name: 'Sales', from: 'net:pos', to: 'dev:db', encrypted: true },
  ];
  const m = logicalModel(project(vlans, { framework: 'pci', flows }, nodes), stencil);
  const lay = logicalLayout(m, {}, undefined, flows);
  assert.deepEqual(lay.externals.map((x) => x.name), ['Payment processor']);
  assert.deepEqual(lay.flows.map((f) => [f.n, f.from, f.to]), [[1, 'lv:net:pos', 'lv:ext:Payment processor'], [2, 'lv:net:pos', 'lv:net:srv']]);
  assert.ok(lay.flowTable);
  assert.equal(endName('dev:db', m, (id) => (id === 'db' ? 'DB-01' : undefined)), 'DB-01');
  assert.equal(endName('net:pos', m, () => undefined), 'VLAN 60 POS');
});
