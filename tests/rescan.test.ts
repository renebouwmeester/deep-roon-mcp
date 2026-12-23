import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseFolders, folderOf, type Folder } from '../src/roon/rescan';
import { ObjectGraph } from '../src/intern/proto/objects';
import { BinaryWriter } from '../src/intern/proto/writer';

const f = (name: string, more: Partial<Folder> = {}): Folder => ({ id: name, oid: 1n, name, canScan: true, online: true, scanning: false, scanned: 0, files: 1, ...more });
const all = [f('Music', { path: '.../Music' }), f('Hi-Res'), f('TIDAL', { canScan: false })];

test('no name means every folder that can be scanned; a name or path picks one', () => {
  assert.deepEqual(chooseFolders(all).map((x) => x.name), ['Music', 'Hi-Res']);
  assert.deepEqual(chooseFolders(all, ' hi-res ').map((x) => x.name), ['Hi-Res']);
  assert.deepEqual(chooseFolders(all, '.../music').map((x) => x.name), ['Music']);
  assert.throws(() => chooseFolders(all, 'TIDAL'), /this Core has: \.\.\.\/Music, Hi-Res/);
  assert.throws(() => chooseFolders([f('TIDAL', { canScan: false })]), /no music folder/);
});

test('an update that leaves IsScanning out means the scan is over', () => {
  const g = new ObjectGraph(), names = ['DisplayName', 'IsScanning', 'ScannedFileCount'], types = [20, 2, 0];
  const frame = (cmd: number, w: BinaryWriter) => ({ cmd, isResponse: false, body: w.toBuffer() }) as unknown as Parameters<ObjectGraph['ingest']>[0];
  const def = new BinaryWriter().flexInt(9).string('Sooloos.Broker.Api.Location').flexInt(3);
  names.forEach((n, i) => def.string(`T::${n}`).integer(types[i]));
  g.ingest(frame(7, def));
  const push = () => new BinaryWriter().flexInt(5).flexInt(9).flexInt(1).string('Music');
  g.ingest(frame(3, push().flexInt(2).boolean(true).flexInt(3).integer(12).flexInt(0)));
  const o = g.getObject(5n)!;
  assert.equal(folderOf(o).scanning, true); assert.equal(folderOf(o).scanned, 12);
  g.ingest(frame(5, push().flexInt(0)));
  assert.equal(folderOf(o).scanning, false); assert.equal(folderOf(o).name, 'Music');
});
