// Existing-playlist edits use only signatures present in the upstream authoritative catalog.
// See docs/playlist-editing.md. Never retry a write or roll it back after an uncertain result.
import { createHash } from 'node:crypto';
import { isRef } from '../intern';
import { Arg, buildArgs } from '../intern/proto/serializer';
import { formatMethodSignature } from '../intern/catalog/signature';
import { withCore, RoonError } from '../core/session';
import { C, Any, field, obj, sourceOf, wait } from './graph';
import { playlistKey } from './tidal';
import { findTracks, requirePlayable } from './library';
import { allPlaylists } from './more';
import { readOnlyMode } from '../core/readonly';

// Roon's sparse objects omit default false values. Accept that default only for a declared bool,
// after snapshotOn has validated the full playlist identity and membership.
/** Where an editable playlist lives, by PlaylistType. Qobuz and TIDAL since 22 Dec 2026: Roon writes the edit through to
 *  the service. The services' own editorial playlists carry IsReadOnly; smart, imported and KKBox ones stay refused. */
export type Home = 'Roon' | 'TIDAL' | 'Qobuz';
const HOMES: Record<number, Home> = { 5: 'Roon', 10: 'TIDAL', 12: 'Qobuz' };
export function writablePlaylist(c: C, p: Any): boolean {
  const ro = field(p, 'IsReadOnly');
  const declaredBool = c.graph.types.get(p.typeId)?.members.some(m => m.name.endsWith('::IsReadOnly') && m.propType === 2) === true;
  return HOMES[field(p, 'Type')] !== undefined && (ro === false || (ro === undefined && declaredBool));
}

export interface Entry { id: string; key: string; oid: bigint; title?: string; source?: string }
export interface Snapshot { key: string; name: string; revision: string; entries: Entry[]; oid: bigint; service: bigint; writable: boolean; home?: Home }
export type Edit = { key: string; revision: string; confirm: true } & (
  { action: 'add'; keys: string[]; before?: string } |
  { action: 'remove'; items: string[] } |
  { action: 'reorder'; items: string[]; before?: string } |
  { action: 'rename'; name: string });
const invalid = (s: string): never => { throw new RoonError(s, 'invalid'); };
const trackKeyValid = (key: string) => /^(0|[1-9]\d{0,19})$/.test(key) && BigInt(key) <= 0xffffffffffffffffn;
const stable = (v: unknown): string => Buffer.isBuffer(v) ? v.toString('hex') : typeof v === 'bigint' ? v.toString() : typeof v === 'string' ? v : '';
export function revisionOf(key: string, name: string, entries: Pick<Entry, 'id' | 'key'>[]): string {
  return createHash('sha256').update(JSON.stringify([key, name, entries.map(e => [e.id, e.key])])).digest('hex');
}
/** The opt-in: '1' from the environment, 'true' from Claude Desktop's setting (0.5.7). */
export const playlistEditOn = () => ['1', 'true', 'on', 'yes'].includes((process.env.DEEP_ROON_PLAYLIST_EDIT ?? '').trim().toLowerCase());
function enabled() {
  if (readOnlyMode() !== 'off') invalid('Playlist editing is disabled by DEEP_ROON_READ_ONLY.');
  if (!playlistEditOn()) invalid('Playlist editing is experimental and disabled; see docs/playlist-editing.md.');
}

/** A fresh, complete membership query. No display limit, filtered rows or name fallback. */
export async function snapshotOn(c: C, key: string, timeoutMs = 3000): Promise<Snapshot> {
  if (!/^(?:[0-9a-f]{2})+$/i.test(key)) invalid('Use the exact playlist key from roon_playlists.');
  const service = c.graph.findByType('Playlists')[0];
  if (!service) throw new RoonError('No playlists service', 'unavailable');
  const got = await c.call('Playlists', 'GetPlaylist', [{ type: 'Sooid', name: 'id' }, { type: 'ResultCallback<Playlist>', name: 'cb' }], buildArgs([Arg.sooid(Buffer.from(key, 'hex'))]), service.oid);
  if (!got.success) throw new RoonError(`Cannot read playlist (${got.status})`);
  const ref = c.graph.decodeReturnValue(Uint8Array.from(got.payload));
  if (!isRef(ref)) throw new RoonError('Playlist read returned no object');
  const end = Date.now() + timeoutMs;
  let p: Any;
  for (;;) {
    p = obj(c, ref);
    if (p && field(p, 'Name') !== undefined && playlistKey(p).toLowerCase() === key.toLowerCase()) break;
    if (Date.now() >= end) break;
    await wait(40);
  }
  if (!p || playlistKey(p).toLowerCase() !== key.toLowerCase() || typeof field(p, 'Name') !== 'string') throw new RoonError('Incomplete playlist identity');
  const result = await c.call('Playlist', 'GetItems', [{ type: 'ResultCallback<Query<PlaylistItem>>', name: 'cb' }], Buffer.alloc(0), p.oid);
  // InvalidOperation is Roon's answer for a smart playlist: nothing is wrong with the connection, so it stays open.
  if (!result.success) throw new RoonError(`Cannot read playlist items (${result.status})`, result.status === 'InvalidOperation' ? 'invalid' : 'roon');
  const query = c.graph.decodeReturnValue(Uint8Array.from(result.payload));
  for (;;) {
    const q = obj(c, query); const f = q?.fields;
    if (f && Number.isInteger(f.$count) && f.$count >= 0 && Array.isArray(f.$items) && f.$items.length === f.$count) {
      const entries: Entry[] = [];
      for (const ref of f.$items) {
        const item = obj(c, ref); const track = obj(c, field(item, 'Track'));
        const id = stable(field(item, 'PlaylistItemId')); const trackKey = stable(field(track, 'TrackId'));
        if (!item || typeof item.oid !== 'bigint' || !id || !trackKeyValid(trackKey)) break;
        entries.push({ id, key: trackKey, oid: item.oid, title: field(track, 'Title'), source: sourceOf(track, obj(c, field(track, 'Album'))) });
      }
      const count = field(p, 'ItemCount');
      if (entries.length === f.$count && count === entries.length && new Set(entries.map(e => e.id)).size === entries.length) {
        const name = field(p, 'Name'); const canonicalKey = playlistKey(p);
        return { key: canonicalKey, name, entries, oid: p.oid, service: service.oid,
          writable: writablePlaylist(c, p), home: HOMES[field(p, 'Type')],
          revision: revisionOf(canonicalKey, name, entries) };
      }
    }
    if (Date.now() >= end) break;
    await wait(40);
  }
  throw new RoonError('Playlist membership is incomplete; no edit was attempted.');
}
export const publicSnapshot = (s: Snapshot) => ({ key: s.key, name: s.name, revision: s.revision, writable: s.writable, service: s.home,
  total: s.entries.length, items: s.entries.map(({ id, key }, i) => ({ n: i + 1, id, key })) });
export const playlistSnapshot = (key: string) => withCore(async c => publicSnapshot(await snapshotOn(c, key)));

export interface Plan { name: string; entries: Pick<Entry, 'id' | 'key'>[]; selected: Entry[]; anchor?: Entry; noop: boolean }
export function planEdit(s: Snapshot, edit: Edit): Plan {
  if (edit.confirm !== true) invalid('Explicit confirmation is required.');
  if (!s.writable) invalid('This playlist cannot be edited: only your own Roon, Qobuz and TIDAL playlists can, not smart, imported or editorial ones.');
  if (s.key !== edit.key || s.revision !== edit.revision) invalid('Playlist changed since the snapshot; read a fresh snapshot and review the edit.');
  let name = s.name; let entries: Pick<Entry, 'id' | 'key'>[] = s.entries.slice(); let selected: Entry[] = [];
  if (edit.action === 'rename') {
    if (!edit.name.trim() || edit.name.length > 500) invalid('Choose a nonempty name of at most 500 characters.');
    name = edit.name;
  } else if (edit.action === 'add') {
    if (!edit.keys.length || edit.keys.length > 200 || edit.keys.some(k => !trackKeyValid(k))) invalid('Provide 1–200 valid track keys.');
    // Qobuz keeps a track once per playlist: Roon shows the second copy, and the next sync with Qobuz drops it (22 Dec 2026).
    if (s.home === 'Qobuz') {
      const there = new Set(s.entries.map(e => e.key)); const twice = edit.keys.filter((k, i) => there.has(k) || edit.keys.indexOf(k) !== i);
      if (twice.length) invalid(`Qobuz keeps a track only once in a playlist; already there or given twice: ${[...new Set(twice)].join(', ')}. Leave those out.`);
    }
    const at = edit.before === undefined ? entries.length : entries.findIndex(e => e.id === edit.before);
    if (at < 0) invalid('Insertion anchor is no longer in the playlist.');
    entries.splice(at, 0, ...edit.keys.map(key => ({ id: '', key })));
  } else {
    if (!edit.items.length || edit.items.length > 200 || new Set(edit.items).size !== edit.items.length) invalid('Provide 1–200 distinct playlist item ids.');
    // Selected occurrences keep their original playlist order (not caller order).
    selected = s.entries.filter(e => edit.items.includes(e.id));
    if (selected.length !== edit.items.length) invalid('A selected item is no longer in the playlist.');
    entries = entries.filter(e => !edit.items.includes(e.id));
    if (edit.action === 'reorder') {
      if (edit.before !== undefined && edit.items.includes(edit.before)) invalid('The anchor cannot be one of the moved items.');
      const at = edit.before === undefined ? entries.length : entries.findIndex(e => e.id === edit.before);
      if (at < 0) invalid('Move anchor is no longer in the playlist.');
      entries.splice(at, 0, ...selected);
    }
  }
  const anchor = 'before' in edit && edit.before !== undefined ? s.entries.find(e => e.id === edit.before) : undefined;
  const noop = name === s.name && JSON.stringify(entries.map(e => [e.id, e.key])) === JSON.stringify(s.entries.map(e => [e.id, e.key]));
  return { name, entries, selected, anchor, noop };
}
/** `untranslated`: how many added tracks Roon said the service doesn't have. */
export function matchesPlan(after: Snapshot, before: Snapshot, plan: Plan, untranslated = 0): boolean {
  if (after.key !== before.key || after.name !== plan.name || after.entries.length !== plan.entries.length - untranslated) return false;
  // Existing occurrence identities must survive, including duplicate tracks. New rows receive new ids from Roon.
  const oldIds = new Set(before.entries.map(e => e.id));
  // In a Qobuz or TIDAL playlist Roon replaces an added track by that service's own version: another key in the same place.
  const translates = before.home === 'Qobuz' || before.home === 'TIDAL';
  let expected = plan.entries;
  if (untranslated) { const first = expected.findIndex(e => !e.id); expected = expected.filter((_, i) => i < first || i >= first + untranslated); }
  return after.entries.every((e, i) => expected[i].id ? e.id === expected[i].id && e.key === expected[i].key
    : !oldIds.has(e.id) && (translates || e.key === expected[i].key));
}
/** What was added, as it now stands in the playlist — with the title, so a replaced version can be checked. */
function addedRows(after: Snapshot, before: Snapshot, keys: string[]) {
  const oldIds = new Set(before.entries.map(e => e.id));
  const rows = after.entries.flatMap((e, i) => oldIds.has(e.id) ? [] : [{ n: i + 1, id: e.id, key: e.key, title: e.title, source: e.source }]);
  return rows.map((r, i) => rows.length === keys.length && r.key !== keys[i] ? { ...r, asked_key: keys[i] } : r);
}
export interface EditIO {
  read(): Promise<Snapshot>;
  validateTracks(keys: string[]): Promise<unknown>;
  write(before: Snapshot, plan: Plan, edit: Edit): Promise<number | void>;   // how many added tracks the service doesn't have
  pause(): Promise<unknown>;
  /** Whether another playlist already has this name: Roon refuses a rename onto it (overwrite=false). */
  nameTaken?(name: string, key: string): Promise<boolean>;
}
/** Injected IO makes refusal, partial application and delayed pushes testable without a live Core. */
export async function executeEdit(io: EditIO, edit: Edit, attempts?: number) {
  const before = await io.read(); const plan = planEdit(before, edit);
  if (plan.noop) return { ok: true, verified: true, unchanged: true, ...publicSnapshot(before) };
  if (edit.action === 'add') await io.validateTracks(edit.keys);
  // Said plainly before writing, instead of an 'uncertain' after Roon's refusal (0.5.7).
  if (edit.action === 'rename' && io.nameTaken && await io.nameTaken(plan.name, before.key)) invalid(`Another playlist is already called "${plan.name}"; choose another name.`);
  // Recheck after asynchronous validation, before issuing the single write.
  const checked = await io.read();
  if (checked.revision !== before.revision || !checked.writable) invalid('Playlist changed before the write; read a fresh snapshot.');
  const finalPlan = planEdit(checked, edit);
  const streaming = checked.home === 'Qobuz' || checked.home === 'TIDAL';
  const tries = attempts ?? (streaming ? 40 : 12);   // a service takes longer to show an edit
  let uncertain: unknown; let missing = 0;
  try { missing = (await io.write(checked, finalPlan, edit)) || 0; } catch (e) { uncertain = e; }
  if (missing && edit.action === 'add' && missing >= edit.keys.length) return { ok: false, verified: false, outcome: 'not_available', key: edit.key,
    note: `${checked.home ?? 'The service'} doesn't have ${edit.keys.length === 1 ? 'this track' : 'any of these tracks'}; nothing was added.` };
  let after: Snapshot | undefined;
  for (let i = 0; i < tries; i++) {
    try {
      after = await io.read();
      if (matchesPlan(after, checked, finalPlan, missing)) return { ok: true, verified: true,
        ...(edit.action === 'add' && streaming ? { added: addedRows(after, checked, edit.keys) } : {}), not_available: missing || undefined,
        note: uncertain ? 'The write response was uncertain; a fresh read verified the exact requested result.'
          : missing ? `${checked.home} doesn't have ${missing} of the ${finalPlan.entries.length - checked.entries.length} tracks; the others were added.` : undefined,
        ...publicSnapshot(after) };
    } catch { /* The write may have happened; only a complete matching read can confirm it. */ }
    if (i + 1 < tries) await io.pause();
  }
  return { ok: false, verified: false, outcome: 'uncertain', key: edit.key,
    note: (after && after.revision === checked.revision ? 'Roon accepted the edit but the playlist looks unchanged; it may still arrive. ' : '')
      + 'The requested result could not be verified. Do not retry automatically. Read a fresh snapshot and inspect Roon before another edit.',
    observed: after ? publicSnapshot(after) : undefined };
}
export async function writeOn(c: C, s: Snapshot, p: Plan, edit: Edit): Promise<number> {
  const selected = Arg.collection(p.selected.map(e => buildArgs([Arg.ref(e.oid)])));
  const at = [Arg.enum_(p.anchor ? 3 : 1), Arg.ref(p.anchor?.oid ?? 0n)]; // Before / End (authoritative enum)
  const playlist = { type: 'Playlist', name: 'playlist' };
  const collection = { type: 'IEnumerable<PlaylistItem>', name: 'items' };
  const where = [{ type: 'InsertionPoint', name: 'insertionpoint' }, { type: 'PlaylistItem', name: 'relative_to_item' }];
  if (edit.action === 'remove') {
    // There is no ResultCallback overload; asking for a reply would hang.
    c.remoting.callMethodNoReply(s.service, formatMethodSignature('Playlists', 'RemoveItems', [playlist, collection]), buildArgs([Arg.ref(s.oid), selected]));
    return 0;
  }
  const method = edit.action === 'add' ? 'InsertMedia' : edit.action === 'reorder' ? 'MoveItems' : 'Rename';
  const params = edit.action === 'add' ? [playlist, { type: 'IEnumerable<long>', name: 'mediaids' }, ...where, { type: 'ResultCallback<PlaylistInsertionResult>', name: 'cb' }]
    : edit.action === 'reorder' ? [playlist, collection, ...where, { type: 'ResultCallback', name: 'cb' }]
    : [playlist, { type: 'string', name: 'name' }, { type: 'bool', name: 'overwrite_on_duplicate_name' }, { type: 'ResultCallback', name: 'cb' }];
  const args = edit.action === 'add' ? [Arg.ref(s.oid), Arg.collection(edit.keys.map(k => buildArgs([Arg.long(BigInt(k))]))), ...at]
    : edit.action === 'reorder' ? [Arg.ref(s.oid), selected, ...at] : [Arg.ref(s.oid), Arg.str(edit.name), Arg.bool(false)];
  const result = await c.call('Playlists', method, params, buildArgs(args), s.service);
  if (!result.success) throw new RoonError(`Roon refused playlist edit (${result.status}); checking the saved result.`);
  if (edit.action !== 'add' || !result.payload?.length) return 0;
  // PlaylistInsertionResult { TotalTrackCount, UntranslatedTrackCount }; Roon leaves a zero out.
  try { return Number(field(obj(c, c.graph.decodeReturnValue(Uint8Array.from(result.payload))), 'UntranslatedTrackCount') ?? 0) || 0; } catch { return 0; }
}
export const playlistEdit = (edit: Edit) => {
  enabled();
  return withCore(c => executeEdit({ read: () => snapshotOn(c, edit.key), validateTracks: async keys => requirePlayable(c, await findTracks(c, keys), keys),
    write: (s, p, e) => writeOn(c, s, p, e), pause: () => wait(150),
    nameTaken: async (name, key) => allPlaylists(c).list.some(p => playlistKey(p).toLowerCase() !== key.toLowerCase()
      && String(field(p, 'Name') ?? '').trim().toLowerCase() === name.trim().toLowerCase()) }, edit));
};
