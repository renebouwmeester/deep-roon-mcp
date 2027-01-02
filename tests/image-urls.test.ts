import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allImageUrls, withImageUrls } from '../src/core/image-urls';
import { discographyRow } from '../src/roon/library';

const BASE = 'http://192.168.1.10:9330', TEMPLATE = `${BASE}/image/{image}.jpg`;
const HEX = 'a'.repeat(32), OFFICIAL = `${BASE}/api/image/${HEX}?scale=fit&width=600&height=600`;

test('the setting', () => {
  for (const on of ['1', 'true', ' ON ']) assert.equal(allImageUrls(on), true, on);
  for (const off of [undefined, '', '0', 'off', 'no']) assert.equal(allImageUrls(off), false, String(off));
});
test('a list says once where its covers are, and filling in the key gives the address of before', () => {
  const answer = { total: 2, rows: [{ key: '1', image: 'doicaaaa' }, { key: '2', image: 'cmbfaaaa' }] };
  const short = withImageUrls(answer, BASE, false) as { image_url_template: string; rows: { image: string }[] };
  assert.deepEqual(short, { ...answer, image_url_template: TEMPLATE });
  const full = withImageUrls(answer, BASE, true) as { rows: { image_url: string }[] };
  assert.deepEqual(short.rows.map((r) => short.image_url_template.replace('{image}', r.image)), full.rows.map((r) => r.image_url));
});
test('deep in the answer, and several covers in one row', () => {
  assert.deepEqual(withImageUrls({ playlists: [{ images: ['a1', 'b2'] }] }, BASE, false), { playlists: [{ images: ['a1', 'b2'] }], image_url_template: TEMPLATE });
  assert.deepEqual(withImageUrls({ playlists: [{ images: ['a1', 'b2'] }] }, BASE, true), { playlists: [{ images: ['a1', 'b2'], image_urls: [`${BASE}/image/a1.jpg`, `${BASE}/image/b2.jpg`] }] });
});
test('what plays keeps its own address: that key lives somewhere else', () => {
  assert.deepEqual(withImageUrls({ zones: [{ image: HEX }] }, BASE, false), { zones: [{ image: HEX, image_url: OFFICIAL }] });
  assert.deepEqual(withImageUrls({ zones: [{ image: HEX, disc: { image: 'doicaaaa' } }] }, BASE, false), { zones: [{ image: HEX, disc: { image: 'doicaaaa' }, image_url: OFFICIAL }], image_url_template: TEMPLATE });
});
test('addresses that were already there stay, and without covers there is no template', () => {
  for (const same of [{ rows: [{ image_url: 'https://logo' }] }, { rows: [{ images: [], image_urls: ['https://tidal'] }] }, { rows: [{ key: '1', image: '' }] }, { ok: true }]) assert.deepEqual(withImageUrls(same, BASE, false), same);
});
test('a bare list has no place for a template: every row keeps its own', () => {
  assert.deepEqual(withImageUrls([{ image: 'doicaaaa' }], BASE, false), [{ image: 'doicaaaa', image_url: `${BASE}/image/doicaaaa.jpg` }]);
});
test('a discography row leaves out what the page says, and nothing else', () => {
  const row = { kind: 'album', key: '7', title: 'Facing You', artist: 'Keith Jarrett', source: 'Qobuz', year: 1972, label: 'ECM Records', genres: ['Jazz'], popularity: 0.7, image: 'doicaaaa', album_type: 'main' };
  assert.deepEqual(discographyRow(row, 'Keith Jarrett', false), { key: '7', title: 'Facing You', year: 1972, label: 'ECM Records', image: 'doicaaaa' });
  const duo = { ...row, artist: 'Keith Jarrett, Charlie Haden', album_type: 'ep' };
  assert.deepEqual(discographyRow(duo, 'Keith Jarrett', true), { key: '7', title: 'Facing You', artist: duo.artist, year: 1972, label: 'ECM Records', genres: ['Jazz'], popularity: 0.7, image: 'doicaaaa', album_type: 'ep' });
});
