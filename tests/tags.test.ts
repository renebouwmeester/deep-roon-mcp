import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseTag } from '../src/roon/tags';
import { structSchema } from '../src/intern/generated/struct-schemas';

const tags = ['Cherry Red', 'Cherry Red (box sets)', 'Target CDs', 'Late Night', 'Night Drive'];
const pick = (w: string) => chooseTag(tags, w, (t) => t);
test('an exact name wins over tags that contain it, case ignored', () => { assert.equal(pick('cherry red'), 'Cherry Red'); assert.equal(pick(' TARGET CDS '), 'Target CDs'); });
test('part of a name counts only when it fits one tag', () => {
  assert.equal(pick('target'), 'Target CDs'); assert.throws(() => pick('night'), /more than one tag: Late Night, Night Drive/);
});
test('an unknown or empty name never falls back to a tag', () => {
  assert.throws(() => pick('blue'), /No tag called "blue".*Cherry Red/); assert.throws(() => pick('  '), /tag name/); assert.throws(() => chooseTag([], 'x', String), /none/);
});
test('Focus has the tag filter for albums and tracks', () => {
  for (const k of ['Album', 'Track']) assert.equal(structSchema(`Sooloos.Broker.Api.${k}QueryCriteria`)?.find((m) => m.shortName === 'RequireTags')?.propType, 23);
});
