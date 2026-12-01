import { test } from 'node:test';
import assert from 'node:assert/strict';
import { structSchema } from '../src/intern/generated/struct-schemas';

// Oct 2026: with only EditValue defined for EditOptionalVal<bool>, the Core never answered a Library::Edit of an album
// flag. The closed wrapper needs the same five members as EditOptionalVal<int> (1 Dec 2026).
test('EditOptionalVal<bool> has the full schema, its EditValue a nullable bool', () => {
  const int = structSchema('Sooloos.Broker.Api.EditOptionalVal<int>')!;
  const bool = structSchema('Sooloos.Broker.Api.EditOptionalVal<bool>');
  assert.ok(bool, 'no schema for EditOptionalVal<bool>');
  assert.deepEqual(bool.map((m) => m.shortName), int.map((m) => m.shortName));
  const value = bool.find((m) => m.shortName === 'EditValue')!;
  assert.equal(value.propType, 12);
  assert.equal(value.name, 'bool? Sooloos.Broker.Api.EditOptionalVal<bool>::EditValue');
  for (const m of bool.filter((x) => x.shortName !== 'EditValue')) assert.equal(m.propType, int.find((x) => x.shortName === m.shortName)!.propType);
});

test('the album flags are AlbumEdit members of that wrapper type', () => {
  const edit = structSchema('Sooloos.Broker.Api.AlbumEdit')!;
  for (const f of ['IsBootleg', 'IsLive', 'IsCompilation', 'ContainsExplicitContent', 'IsUserHidden']) {
    assert.equal(edit.find((m) => m.shortName === f)?.name, `Sooloos.Broker.Api.EditOptionalVal<bool> Sooloos.Broker.Api.AlbumEdit::${f}`);
  }
});
