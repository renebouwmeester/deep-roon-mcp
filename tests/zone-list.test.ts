import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OfficialZone } from '../src/core/official';
import { fillIn, takeChange } from '../src/core/zone-list';

const zone = (id: string, state: string, line1?: string): OfficialZone =>
  ({ zone_id: id, display_name: id, state, outputs: [], ...(line1 ? { now_playing: { seek_position: 62, three_line: { line1 } } } : {}) });
const list = (...z: OfficialZone[]) => new Map(z.map((x) => [x.zone_id, x]));

test('a zone that comes back as "stopped" without its track is asked for again, and then is right', () => {
  const zones = list(zone('KEF', 'paused', 'Bach'));
  const ask = takeChange(zones, { zones_added: [zone('Mac', 'stopped')] });
  assert.deepEqual(ask, ['Mac']);
  fillIn(zones, ask, [zone('KEF', 'stopped'), zone('Mac', 'paused', 'Satie')]);
  assert.equal(zones.get('Mac')!.state, 'paused');
  assert.equal(zones.get('Mac')!.now_playing!.three_line!.line1, 'Satie');
  assert.equal(zones.get('KEF')!.state, 'paused', 'only the zones that were asked for');
});
test('a zone that comes back with its track is not asked for', () =>
  assert.deepEqual(takeChange(list(), { zones_added: [zone('Mac', 'paused', 'Satie')] }), []));
test('a change or a position alone asks for nothing', () => {
  const zones = list(zone('Mac', 'playing', 'Satie'));
  assert.deepEqual(takeChange(zones, { zones_seek_changed: [{ zone_id: 'Mac', seek_position: 70 }] }), []);
  assert.equal(zones.get('Mac')!.now_playing!.seek_position, 70);
  assert.deepEqual(takeChange(zones, { zones_changed: [zone('Mac', 'stopped')] }), []);
});
test('a zone that left before the answer stays away', () => {
  const zones = list(), ask = takeChange(zones, { zones_added: [zone('Mac', 'stopped')] });
  takeChange(zones, { zones_removed: ['Mac'] });
  fillIn(zones, ask, [zone('Mac', 'paused', 'Satie')]);
  assert.equal(zones.size, 0);
});
test('no answer leaves the list as it was', () => {
  const zones = list(), ask = takeChange(zones, { zones_added: [zone('Mac', 'stopped')] });
  fillIn(zones, ask, undefined);
  assert.equal(zones.get('Mac')!.state, 'stopped');
});
