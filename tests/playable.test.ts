import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectGraph } from '../src/intern/proto/objects';
import { BinaryWriter } from '../src/intern/proto/writer';
import { RoonError } from '../src/core/errors';
import { field, type C } from '../src/roon/graph';
import { requirePlayable } from '../src/roon/library';

const frame = (cmd: number, w: BinaryWriter) => ({ cmd, isResponse: false, body: w.toBuffer() }) as unknown as Parameters<ObjectGraph['ingest']>[0];
/** Tracks as the Core sends them: true flags are there, false ones are left out. */
function core(flags: string[] = ['IsAvailable', 'IsPlayable']) {
  const g = new ObjectGraph();
  const def = new BinaryWriter().flexInt(9).string('Sooloos.Broker.Api.TrackLite').flexInt(2 + flags.length);
  [['TrackId', 20], ['Title', 20], ...flags.map((f) => [f, 2])].forEach(([n, t]) => def.string(`T::${n}`).integer(t as number));
  g.ingest(frame(7, def));
  const push = (oid: number, key: string, on: string[], cmd = 3) => {
    const w = new BinaryWriter().flexInt(oid).flexInt(9).flexInt(1).string(key).flexInt(2).string(`Song ${key}`);
    flags.forEach((f, i) => { if (on.includes(f)) w.flexInt(3 + i).boolean(true); });
    g.ingest(frame(cmd, w.flexInt(0)));
    return g.getObject(BigInt(oid))!;
  };
  return { c: { graph: g } as unknown as C, push };
}
const both = ['IsAvailable', 'IsPlayable'];
const refused = (names: RegExp) => (e: unknown) => e instanceof RoonError && e.kind === 'invalid' && names.test(e.message);

test('playable tracks pass', () => {
  const { c, push } = core(); const tracks = [push(5, '11', both), push(6, '22', both)];
  requirePlayable(c, tracks, ['11', '22']);
});
for (const on of [['IsAvailable'], ['IsPlayable'], []]) test(`a track with only [${on}] is refused by name, once, and the good one isn't named`, () => {
  const { c, push } = core(); const good = push(5, '11', both), bad = push(6, '22', on);
  assert.throws(() => requirePlayable(c, [good, bad, bad], ['11', '22', '22']), refused(/: Song 22 \(22\)\. /));
});
test('withdrawn while connected: the last push counts, though the merged fields still say available', () => {
  const { c, push } = core(); push(5, '11', both); const t = push(5, '11', ['IsPlayable'], 5);
  assert.equal(field(t, 'IsAvailable'), true, 'the merged fields keep the old value');
  assert.throws(() => requirePlayable(c, [t], ['11']), refused(/Song 11/));
});
test('of two objects for one track the newer one counts', () => {
  const { c, push } = core(); const old = push(5, '11', []); push(6, '11', both);
  requirePlayable(c, [old], ['11']);
});
test('a flag this Core does not declare is not held against the track', () => {
  const { c, push } = core(['IsAvailable']); requirePlayable(c, [push(5, '11', ['IsAvailable'])], ['11']);
});
