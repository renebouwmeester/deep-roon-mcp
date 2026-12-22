// "Which of these tracks are in my library?" for a whole list in one call (22 Dec 2026): one Focus query per track, about
// ten milliseconds each. Roon's title filter ignores punctuation but also finds parts of words and doesn't know that
// "Song (Album Version)" is "Song", so the decision is made here, on the titles.
import { withCore, RoonError } from '../core/session';
import { Any, C, clean, field, obj, resultRow } from './graph';
import { text, virtualQuery } from './focus';
import { findTracks } from './library';

export interface Asked { key?: string; title?: string; artist?: string; album?: string }
/** Lower case, no accents, no punctuation. */
export const norm = (s: unknown): string => String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’‘`´]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const TAIL = /\s*(?:[([][^()[\]]*[)\]]|\s[-–—]\s[^-–—]*\b(?:remaster(?:ed)?|version|live|mono|stereo|edit|mix|remix|demo|take|acoustic|instrumental)\b[^-–—]*)\s*$/i;
/** The title without what trails it: "(Album Version)", "[Live]", "- 2011 Remaster". */
export function baseTitle(t: string): string {
  let s = t.trim();
  for (;;) { const n = s.replace(TAIL, '').trim(); if (!n || n === s) return s; s = n; }
}
/** What makes it another recording: live, demo, a remix … A remaster or "Album Version" doesn't. */
export function versionOf(t: string): string {
  const tail = norm(t.trim().slice(baseTitle(t).length));
  return [...new Set(tail.match(/\b(live|remix|mix|demo|acoustic|instrumental|mono|alternate|take|edit|rehearsal|outtake)\b/g) ?? [])].sort().join(' ');
}
const noThe = (s: string) => s.replace(/^the /, '');
/** The names in "A, B", "A feat. B", "A / B": Roon files the track under one of them, mostly the first. */
export const artistNames = (a: string): string[] => { const l = a.split(/\s*(?:,|;|\/|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i).map((x) => x.trim()).filter(Boolean); return l.length ? l.slice(0, 3) : [a.trim()]; };
const artistFits = (row: Any, artist: string): boolean => {
  const wants = artistNames(artist).map((x) => noThe(norm(x))).filter(Boolean), have = [row.artist, row.track_artist].filter(Boolean).map((x) => noThe(norm(x)));
  if (!wants.length) return true;
  return have.some((h) => wants.some((w) => ` ${h} `.includes(` ${w} `)) || (h.length > 0 && ` ${noThe(norm(artist))} `.includes(` ${h} `)));
};
/** The best row for what was asked, or undefined: the same title (without version words) by the same artist. */
export function bestMatch(rows: Any[], asked: Asked): Any | undefined {
  const want = norm(baseTitle(asked.title ?? '')), v = versionOf(asked.title ?? ''), al = norm(baseTitle(asked.album ?? ''));
  const fits = rows.filter((r) => norm(baseTitle(r.title)) === want && (!asked.artist || artistFits(r, asked.artist)));
  const score = (r: Any) => (versionOf(r.title) === v ? 4 : 0) + (al && norm(baseTitle(r.album ?? '')) === al ? 2 : 0)
    + (asked.artist && [r.artist, r.track_artist].some((x) => noThe(norm(x)) === noThe(norm(asked.artist))) ? 1 : 0);
  return fits.sort((a, b) => score(b) - score(a))[0];
}

async function look(c: C, a: Asked): Promise<Any | undefined> {
  const title = text('TrackTitleTextFilter', baseTitle(a.title!));
  for (const name of a.artist ? artistNames(a.artist) : []) {
    const r = await virtualQuery(c, 'Track', [title, text('TrackMainPerformerTextFilter', name.replace(/^the /i, ''))], 50, 0, (o) => resultRow(c, o));
    const hit = bestMatch(r.rows, a); if (hit) return hit;
  }
  // Filed under another artist (a compilation, an ensemble), or no artist given: the title alone, judged by the names on the row.
  const r = await virtualQuery(c, 'Track', [title], 100, 0, (o) => resultRow(c, o));
  return bestMatch(r.rows, a);
}

export const libraryCheck = (list: Asked[]) => {
  const bad = list.findIndex((a) => !a.key && !a.title?.trim());
  if (bad >= 0) throw new RoonError(`Track ${bad + 1} has neither a key nor a title`, 'invalid');
  return withCore((c) => checkOn(c, list));
};
export async function checkOn(c: C, list: Asked[]) {
  const keys = [...new Set(list.map((a) => a.key).filter((k): k is string => !!k))];
  const known = new Map<string, Any>();
  if (keys.length) (await findTracks(c, keys, true)).forEach((t, i) => { if (t) known.set(keys[i], t); });
  const rows: Any[] = [];
  for (const [i, a] of list.entries()) {
    const r: Any = { n: i + 1 };
    let ask = a;
    if (a.key) {
      const t = known.get(a.key);
      if (!t) { rows.push({ ...r, key: a.key, in_library: false, note: 'Roon doesn\'t know this key' }); continue; }
      const row = resultRow(c, t); ask = { title: row.title, artist: row.artist, album: row.album };
      // Source: Local = 1 — in the library, also for an album added from Qobuz or TIDAL.
      if (field(t, 'Source') === 1 || field(obj(c, field(t, 'Album')), 'Source') === 1) { rows.push({ ...r, title: row.title, artist: row.artist, in_library: true, library_key: row.key, album: row.album, source: row.source }); continue; }
    }
    const hit = await look(c, ask);
    Object.assign(r, { title: ask.title, artist: ask.artist ? clean(ask.artist) : undefined, in_library: !!hit });
    if (hit) {
      Object.assign(r, { library_key: hit.key, album: hit.album, source: hit.source });
      if (hit.title !== ask.title) r.library_title = hit.title;
      if (!ask.artist) r.library_artist = hit.track_artist ?? hit.artist;
      if (versionOf(hit.title) !== versionOf(ask.title!)) r.other_version = true;
    }
    rows.push(r);
  }
  const n = rows.filter((r) => r.in_library).length;
  return { total: rows.length, in_library: n, missing: rows.length - n, tracks: rows };
}
