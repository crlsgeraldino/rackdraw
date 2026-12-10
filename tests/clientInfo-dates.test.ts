/* f11: a renewal date written in UTC keeps its day in every time zone. */
import { it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cleanRenewals } from '@/lib/clientInfo';
it('utc date keeps its day', () => {
  const r = cleanRenewals([{ id: 'a', kind: 'domain', name: 'x', expires: '2026-12-10T00:00:00Z' }]);
  assert.equal(r?.[0].expires, '2026-12-10');
});
