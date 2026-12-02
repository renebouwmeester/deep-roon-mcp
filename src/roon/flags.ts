// Album flags (1 Dec 2026, a forum user: "enable Roon's Bootleg flag on each of my bootlegs … and the Live flag").
// Roon's yes/no flags on an album — bootleg, live, compilation, explicit, hidden — set, unset or cleared (back to what
// Roon's metadata says) through Library::Edit, many albums in one call. Every album is read before and after
// (Library::GetAlbumEditInfo). IsPick stays out: it is Roon's own (AllMusic's) choice, not the user's.
import { withCore, RoonError } from '../core/session';
import type { AlbumFlag } from '../intern/proto/client';
import { Any, C, field, wait } from './graph';
import { findAlbum } from './library';

export type FlagValue = boolean | 'clear';
export type FlagName = 'bootleg' | 'live' | 'compilation' | 'explicit' | 'hidden';
const WIRE: Record<FlagName, AlbumFlag> = { bootleg: 'IsBootleg', live: 'IsLive', compilation: 'IsCompilation', explicit: 'ContainsExplicitContent', hidden: 'IsUserHidden' };
const INFO: Record<FlagName, 'isBootleg' | 'isLive' | 'isCompilation' | 'containsExplicitContent' | 'isUserHidden'> =
  { bootleg: 'isBootleg', live: 'isLive', compilation: 'isCompilation', explicit: 'containsExplicitContent', hidden: 'isUserHidden' };
const CHUNK = 100;

const invalid = (s: string): never => { throw new RoonError(s, 'invalid'); };

async function flagsOf(c: C, al: Any, names: FlagName[]) {
  const info = await c.getAlbumEditInfo(al.oid);
  const out: Partial<Record<FlagName, { value: boolean; metadata: boolean }>> = {};
  for (const n of names) { const f = info[INFO[n]]; out[n] = { value: f.value === true, metadata: f.metadataValue === true }; }
  return out;
}

/** Set (true/false) or clear flags on albums by key; `confirm` after the user agreed. Read back per album. */
/** Above COMPACT albums only the counts and the albums that didn't come through (2 Dec 2026: 2,800 rows of "false → true" cost
 *  the forum user most of a token window); `details` gives every row. */
const COMPACT = 20;
export async function setAlbumFlags(keys: string[], flags: Partial<Record<FlagName, FlagValue>>, confirm: boolean, details = false) {
  const names = (Object.keys(flags) as FlagName[]).filter((n) => flags[n] !== undefined);
  if (!names.length) invalid('Which flag? bootleg, live, compilation, explicit or hidden — true, false or "clear".');
  if (!confirm) invalid('This changes the library: pass confirm: true, after the user agreed to these albums and these flags.');
  const unique = [...new Set(keys.map((k) => k.trim()).filter(Boolean))];
  if (!unique.length) invalid('No album keys.');
  if (unique.length > 500) invalid('At most 500 albums at a time.');
  return withCore(async (c) => {
    const albums: Any[] = [];
    for (const k of unique) albums.push(await findAlbum(c, k));
    const before = new Map<string, Awaited<ReturnType<typeof flagsOf>>>();
    for (const a of albums) before.set(String(field(a, 'AlbumId')), await flagsOf(c, a, names));
    const wire = Object.fromEntries(names.map((n) => [WIRE[n], flags[n]])) as Partial<Record<AlbumFlag, FlagValue>>;
    for (let i = 0; i < albums.length; i += CHUNK) {
      const part = albums.slice(i, i + CHUNK);
      const res = await c.editAlbumFlags(part.map((a) => ({ albumId: BigInt(String(field(a, 'AlbumId'))), flags: wire })));
      if (!res.success) throw new RoonError(`Roon refused the change (${res.status})${i ? ` after ${i} albums` : ''}`);
    }
    await wait(500);
    let ok = 0, changed = 0;
    const rows = [];
    for (const a of albums) {
      const key = String(field(a, 'AlbumId'));
      const after = await flagsOf(c, a, names);
      const good = names.every((n) => after[n]!.value === (flags[n] === 'clear' ? after[n]!.metadata : flags[n]));
      if (good) ok++;
      const was = before.get(key)!;
      if (names.some((n) => was[n]!.value !== after[n]!.value)) changed++;
      if (good && !details && unique.length > COMPACT) continue;
      rows.push({ key, title: field(a, 'Title'),
        ...Object.fromEntries(names.map((n) => [n, was[n]!.value === after[n]!.value ? after[n]!.value : `${was[n]!.value} → ${after[n]!.value}`])),
        ...(good ? {} : { note: 'not as asked' }) });
    }
    const compact = !details && unique.length > COMPACT;
    return { flags: Object.fromEntries(names.map((n) => [n, flags[n]])), albums: unique.length, confirmed: ok, changed, unchanged: unique.length - changed,
             ...(compact ? { rows_shown: 'only the albums that did not read back as asked (pass details: true for all)' } : {}),
             ...(ok < unique.length ? { note: `Roon said ok; ${unique.length - ok} album(s) didn't read back as asked` } : {}),
             ...(names.includes('hidden') && flags.hidden === true ? { hidden_note: 'Hidden albums leave the library views; the same keys bring them back with hidden: false or "clear".' } : {}),
             rows };
  });
}
