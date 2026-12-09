/** The question box names its action button after what the question does. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { actionFor } from '../src/components/MessageHost';

describe('question buttons', () => {
  it('a removing question gets a red button named after it', () => {
    assert.deepEqual(actionFor('Delete rack "Rack A"? The devices stay on the diagram.'), { label: 'Delete', danger: true });
    assert.deepEqual(actionFor('Remove VLAN 10 Users from the IP plan?'), { label: 'Remove', danger: true });
    assert.deepEqual(actionFor('Clear the whole change log of Acme?'), { label: 'Clear', danger: true });
  });
  it('other actions are named but not red; anything else is OK', () => {
    assert.deepEqual(actionFor('Restore 2 clients from the backup?'), { label: 'Restore', danger: false });
    assert.deepEqual(actionFor('Replace "a" with "b" in 3 fields?'), { label: 'Replace', danger: false });
    assert.deepEqual(actionFor('"Acme.rackdraw" is already open'), { label: 'OK', danger: false });
    assert.deepEqual(actionFor('Start with an empty workspace?'), { label: 'OK', danger: false });
  });
});
