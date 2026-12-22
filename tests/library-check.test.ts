import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artistNames, baseTitle, bestMatch, libraryCheck, norm, versionOf } from '../src/roon/check';

test('titles compare without accents, punctuation and trailing notes', () => {
  assert.equal(norm('Tryin’ to Get to Heaven'), norm("tryin' to get to heaven")); assert.equal(norm('Águas de Março'), 'aguas de marco');
  for (const [t, b] of [['Heaven (Album Version)', 'Heaven'], ['Heaven - 2011 Remaster', 'Heaven'], ['Heaven [Live] (Remastered)', 'Heaven'], ['(Are You) the One', '(Are You) the One'],
    ['Symphony No. 5 - II. Andante', 'Symphony No. 5 - II. Andante'], ['(Interlude)', '(Interlude)']]) assert.equal(baseTitle(t), b);
});
test('a remaster is the same recording, a live take is not', () => {
  assert.equal(versionOf('So What (Remastered)'), ''); assert.equal(versionOf('So What - Live at Newport'), 'live'); assert.equal(versionOf('So What (Live)'), 'live'); assert.equal(versionOf('Live and Let Die'), '');
});
test('names in one artist field', () => assert.deepEqual(artistNames('Sufjan Stevens / Timo Andres feat. X'), ['Sufjan Stevens', 'Timo Andres', 'X']));
const rows = [
  { key: '1', title: 'So What (Live)', artist: 'Miles Davis', album: 'In Tokyo' }, { key: '2', title: 'So What (Remastered)', artist: 'Miles Davis', album: 'Kind of Blue' },
  { key: '3', title: 'So What', artist: 'Miles Davis Quintet', album: 'Essential' }, { key: '4', title: 'So What Now', artist: 'Miles Davis', album: 'X' }, { key: '5', title: 'So What', artist: 'Various Artists', track_artist: 'P!nk', album: 'Hits' }];
const key = (a: any) => bestMatch(rows, a)?.key;
test('the asked version and album win; part of a title or another artist never matches', () => {
  assert.equal(key({ title: 'So What (Live)', artist: 'Miles Davis' }), '1'); assert.equal(key({ title: 'So What', artist: 'Miles Davis', album: 'Kind of Blue' }), '2');
  assert.equal(key({ title: 'So What', artist: 'The Miles Davis Quintet' }), '3'); assert.equal(key({ title: 'So What', artist: 'P!nk' }), '5');
  assert.equal(key({ title: 'So', artist: 'Miles Davis' }), undefined); assert.equal(key({ title: 'So What', artist: 'Bill Evans' }), undefined);
});
test('a row without a key or title is refused before any connection', () => assert.throws(() => libraryCheck([{ title: 'A' }, { artist: 'B' }]), /Track 2/));
