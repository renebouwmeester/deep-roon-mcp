// The lyrics Roon itself has for a track (Library::GetLyrics, 22 Dec 2026 — issue #8: a display that scrolls along with
// what Roon plays). Only what the connected Core returns: no other source, no fallback, nothing stored.
import { Arg, buildArgs } from '../intern/proto/serializer';
import { withCore, RoonError } from '../core/session';
import { pickByName } from '../core/namematch';
import { Any, clean, duration, field, obj, short } from './graph';
import { findTracks } from './library';
import { nowPlaying } from './zones';

const PARAMS = [{ type: 'TrackBase', name: 'track' }, { type: 'ResultCallback<Lyrics>', name: 'cb_result' }];
/** "4:05" or "1:02:03" in seconds. */
export const seconds = (t: unknown): number | undefined => (typeof t === 'string' && /^\d+(:\d\d)+$/.test(t) ? t.split(':').reduce((s, x) => s * 60 + Number(x), 0) : undefined);

/** Roon's Lyrics struct { Text, LRC, Author, Publisher } as the tool returns it; undefined when it holds no words. */
export function lyricsOf(d: Any): { synced: boolean; text?: string; lrc?: string; author?: string; publisher?: string } | undefined {
  const s = (n: string) => { const v = field(d, n); return typeof v === 'string' && v.trim() ? v.replace(/\r\n?/g, '\n') : undefined; }; // Roon sends Windows line endings
  const text = s('Text'), lrc = s('LRC');
  if (!text && !lrc) return undefined;
  return { synced: /^\s*\[\d+:\d+/m.test(lrc ?? ''), text, lrc, author: s('Author'), publisher: s('Publisher') };
}

/** By track key, or for what plays in a zone (then with the position, to start scrolling at the right line). */
export async function lyrics(key?: string, zone?: string) {
  if (!!key === !!zone) throw new RoonError('Give either a track_key or a zone', 'invalid');
  let now: Any;
  if (zone) {
    const z = pickByName((await nowPlaying()).zones as Any[], zone, (x) => String(x.zone));
    if (!z) throw new RoonError(`No Roon zone called "${zone}"`, 'not_found');
    now = { zone: z.zone, state: z.state, position: z.position, position_seconds: seconds(z.position) };
    if (!z.track_key) return { ...now, title: z.title, artist: z.artist, lyrics: null, note: z.state === 'stopped' ? 'Nothing plays in this zone.' : 'This zone plays a stream from outside Roon\'s library and services (radio or audio input); Roon has no track for it, so no lyrics.' };
    key = z.track_key as string;
  }
  return withCore(async (c) => {
    const [tr] = await findTracks(c, [key!]);
    const al = obj(c, field(tr, 'Album')), l = field(tr, 'LengthSeconds');
    const head = { ...now, track_key: key, title: field(tr, 'Title'), artist: clean(field(al, 'PerformedBy') ?? ''), album: field(al, 'Title'), length: typeof l === 'number' ? duration(l) : undefined };
    const none = { ...head, lyrics: null, note: 'Roon has no lyrics for this track.' };
    const res = await short(c.call('Library', 'GetLyrics', PARAMS, buildArgs([Arg.ref(tr.oid)]), c.serviceOid('Library')), 8000);
    if (!res) throw new RoonError('The Core didn\'t answer the lyrics request in time', 'unavailable');
    if (!res.success) { if (/NotFound/i.test(String(res.status))) return none; throw new RoonError(`Roon refused the lyrics (${res.status})`); }
    const found = res.payload.length ? lyricsOf(obj(c, c.graph.decodeReturnValue(Uint8Array.from(res.payload)))) : undefined;
    return found ? { ...head, lyrics: found } : none;
  });
}
