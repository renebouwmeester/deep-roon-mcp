import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectGraph } from '../src/intern/proto/objects';
import { BinaryWriter } from '../src/intern/proto/writer';
import { field } from '../src/roon/graph';
import { queueClear, toClear } from '../src/roon/control';

// A zone whose Roon Radio is turned off: the Core's next push leaves AutoSwim out. The merged `fields` keep the old true;
// `last` (what zones.ts reads the settings from) does not.
const frame = (cmd: number, w: BinaryWriter) => ({ cmd, isResponse: false, body: w.toBuffer() }) as unknown as Parameters<ObjectGraph['ingest']>[0];

test('a zone push without AutoSwim means Roon Radio is off, though the merged fields still say on', () => {
  const g = new ObjectGraph(), names = ['Name', 'AutoSwim', 'Shuffle'], types = [20, 2, 2];
  const def = new BinaryWriter().flexInt(9).string('Sooloos.Broker.Api.Zone').flexInt(3);
  names.forEach((n, i) => def.string(`T::${n}`).integer(types[i]));
  g.ingest(frame(7, def));
  const push = () => new BinaryWriter().flexInt(5).flexInt(9).flexInt(1).string('USB');
  g.ingest(frame(3, push().flexInt(2).boolean(true).flexInt(3).boolean(true).flexInt(0)));   // Radio on, shuffle on
  const z = g.getObject(5n)!;
  assert.equal(field(z.last ?? z, 'AutoSwim'), true);
  g.ingest(frame(5, push().flexInt(3).boolean(true).flexInt(0)));                              // Radio off: AutoSwim left out
  assert.equal(field(z, 'AutoSwim'), true, 'the merged fields keep the old value (the bug)');
  assert.equal(field(z.last ?? z, 'AutoSwim'), undefined, 'the last push does not');
  assert.equal(field(z.last ?? z, 'Shuffle'), true, 'what is still on stays on');
});

test('an output push without IsStandby means it is awake, though the merged fields still say standby', () => {
  const g = new ObjectGraph();
  const def = new BinaryWriter().flexInt(9).string('Sooloos.Broker.Api.Endpoint').flexInt(2);
  [['Name', 20], ['IsStandby', 2]].forEach(([n, t]) => def.string(`T::${n}`).integer(t as number));
  g.ingest(frame(7, def));
  const push = () => new BinaryWriter().flexInt(5).flexInt(9).flexInt(1).string('DAC');
  g.ingest(frame(3, push().flexInt(2).boolean(true).flexInt(0)));                               // in standby
  const e = g.getObject(5n)!;
  assert.equal(field(e.last ?? e, 'IsStandby'), true);
  g.ingest(frame(5, push().flexInt(0)));                                                       // woken: IsStandby left out
  assert.equal(field(e, 'IsStandby'), true, 'the merged fields keep the old value (the bug)');
  assert.equal(field(e.last ?? e, 'IsStandby'), undefined, 'the last push does not');
});

test('clear takes what comes after the playing track', () => assert.deepEqual(toClear(['a', 'b', 'c', 'd'], 1, false), ['c', 'd']));
test('clear played takes only what is before the playing track', () => assert.deepEqual(toClear(['a', 'b', 'c', 'd'], 2, true), ['a', 'b']));
test('clear played with nothing played takes nothing', () => assert.deepEqual(toClear(['a', 'b'], 0, true), []));
test('clear played can keep the last ones', () => {
  assert.deepEqual(toClear(['a', 'b', 'c', 'd', 'e'], 3, true, 2), ['a']);
  assert.deepEqual(toClear(['a', 'b', 'c'], 2, true, 5), [], 'fewer played than to keep');
});
test('everything and played together are refused before Roon is asked', async () => {
  await assert.rejects(queueClear('Zone', true, true), /not both/);
});
