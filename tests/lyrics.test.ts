import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lyrics, lyricsOf, seconds } from '../src/roon/lyrics';

const d = (o: Record<string, string>) => ({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => ['string Sooloos.Broker.Api.Lyrics::' + k, v])) });
test('plain, timed and empty lyrics', () => {
  assert.deepEqual(lyricsOf(d({ Text: 'la\nla', Publisher: 'P' })), { synced: false, text: 'la\nla', lrc: undefined, author: undefined, publisher: 'P' });
  assert.equal(lyricsOf(d({ Text: 'la', LRC: '[00:01.20] la' }))?.synced, true);
  assert.equal(lyricsOf(d({ Text: 'la', LRC: 'la' }))?.synced, false);
  for (const x of [d({}), d({ Text: '  ' }), undefined]) assert.equal(lyricsOf(x), undefined);
});
test('Windows line endings become plain ones, in text and lrc', () => {
  const l = lyricsOf(d({ Text: 'la\r\n\r\nla', LRC: '[00:01.20] la\r\n[00:02.40] la' }));
  assert.equal(l?.text, 'la\n\nla'); assert.equal(l?.lrc, '[00:01.20] la\n[00:02.40] la'); assert.equal(l?.synced, true);
});
test('a position in seconds', () => { assert.equal(seconds('4:05'), 245); assert.equal(seconds('1:02:03'), 3723); assert.equal(seconds(undefined), undefined); });
test('exactly one of track_key and zone, before any connection', async () => { await assert.rejects(lyrics(), /either/); await assert.rejects(lyrics('1', 'Kitchen'), /either/); });
