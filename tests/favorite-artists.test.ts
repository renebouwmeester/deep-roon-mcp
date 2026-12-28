import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectGraph } from '../src/intern/proto/objects';
import { BinaryWriter } from '../src/intern/proto/writer';
import { structSchema } from '../src/intern/generated/struct-schemas';
import { resultRow } from '../src/roon/graph';
import { HEART, dspParts, favorites } from '../src/roon/more';

test('every kind of heart has a link with the id, the Broker and the Source that favorite() fills in', () => {
  for (const { id, link } of Object.values(HEART)) {
    const s = structSchema(`Sooloos.Broker.Api.${link}`);
    assert.equal(s?.find((m) => m.shortName === id)?.propType, 1, link);
    assert.equal(s?.find((m) => m.shortName === 'Broker')?.propType, 23, link);
    assert.equal(s?.find((m) => m.shortName === 'Source')?.propType, 9, link);
  }
});
test('Focus on artists has the filter for hearts', () => {
  assert.equal(structSchema('Sooloos.Broker.Api.PerformerQueryCriteria')?.find((m) => m.shortName === 'RequireIsFavorite')?.propType, 2);
});
test('an artist row says favorite only for a heart of the profile in use', () => {
  const me = Buffer.alloc(16, 9), other = Buffer.alloc(16, 5), entry = (id: Buffer) => Buffer.concat([Buffer.from([1, 0]), id, Buffer.from([1, 0, 0])]);
  const row = (heart: Buffer) => resultRow({ graph: new ObjectGraph(), profile: () => me } as never, { typeName: 'Sooloos.Broker.Api.PerformerLite', fields: { 'T::PerformerId': 7n, 'T::Name': 'Someone', 'T::IsFavorite': heart } });
  assert.equal(row(Buffer.from([0])).favorite, undefined);
  assert.equal(row(entry(me)).favorite, true);
  assert.equal(row(entry(other)).favorite, undefined, 'someone else in the house');
});
test('favourite artists come from Roon only', async () => { await assert.rejects(favorites('qobuz', 5, 'artist'), /Roon only/); });

test('a DSP part that is switched off reads as off, though the merged fields still say on', () => {
  const g = new ObjectGraph(), c = { graph: g } as never;
  const frame = (cmd: number, w: BinaryWriter) => ({ cmd, isResponse: false, body: w.toBuffer() }) as unknown as Parameters<ObjectGraph['ingest']>[0];
  const def = new BinaryWriter().flexInt(9).string('Sooloos.Broker.Api.DspConfigItem').flexInt(2);
  [['SupportsRemove', 2], ['IsEnabled', 2]].forEach(([n, t]) => def.string(`T::${n}`).integer(t as number));
  g.ingest(frame(7, def));
  const push = () => new BinaryWriter().flexInt(5).flexInt(9).flexInt(1).boolean(true);
  const on = () => dspParts(c, { fields: { 'T::Items': { fields: { $items: [g.getObject(5n)] } } } })[0].on;
  g.ingest(frame(3, push().flexInt(2).boolean(true).flexInt(0)));
  assert.equal(on(), true);
  g.ingest(frame(5, push().flexInt(0)));       // switched off: IsEnabled left out
  assert.equal(on(), false);
});
