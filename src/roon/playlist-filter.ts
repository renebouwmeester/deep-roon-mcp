// A playlist straight from filters (2 Jan 2027, forum: "way too slow", about simple playlist filters). Until now an
// assistant read the tracks a hundred at a time and wrote every key out again; the tools answered in a fraction of a
// second, the reading and writing took the time. Here the keys never leave Deep Roon.
import { withCore, RoonError } from '../core/session';
import { Any, field } from './graph';
import { trackQuery, TrackFilters, virtualQuery } from './focus';
import { unplayable } from './library';
import { createPlaylist } from './more';

export const PLAYLIST_MAX = 1000;
const PAGE = 500;

export interface PlaylistFilter extends TrackFilters { sort?: string; ascending?: boolean; limit?: number }

/** All rows up to `want`, page after page. Fewer than the count promised is an error: no playlist beats half a playlist. */
export async function collect<T>(want: number, page: (limit: number, offset: number) => Promise<{ total: number; rows: T[] }>): Promise<{ total: number; rows: T[] }> {
  const size = Math.min(want, PAGE);   // the same size for every page: Roon counts in pages
  const rows: T[] = []; let total = 0;
  for (let offset = 0; offset < want; offset += size) {
    const p = await page(size, offset);
    if (offset && p.total !== total) throw new RoonError('The library changed while Deep Roon was reading it, so nothing was made. Try again.');
    total = p.total;
    if (p.rows.length !== Math.max(0, Math.min(size, total - offset))) throw new RoonError('Roon didn\'t send all the tracks in time, so nothing was made. Try again.');
    rows.push(...p.rows);
    if (offset + size >= total) break;
  }
  return { total, rows: rows.slice(0, want) };
}

/** What to make it from: keys or a filter, and a filter that says something (not the whole library by accident). */
export function checkSource(keys: string[] | undefined, filter: PlaylistFilter | undefined): void {
  if (!keys === !filter) throw new RoonError('Give either keys or a filter', 'invalid');
  const says = ([k, v]: [string, unknown]) => v !== undefined && v !== '' && k !== 'sort' && k !== 'ascending' && !(k === 'favorites' && v === false);   // favorites: false filters nothing
  if (filter && !Object.entries(filter).some(says)) {
    throw new RoonError('An empty filter is the whole library: give at least one filter, or a limit', 'invalid');
  }
}

export async function playlistFromFilter(name: string, filter: PlaylistFilter) {
  const { sort, ascending, limit, ...f } = filter;
  return withCore(async (c) => {
    const { members, matched } = await trackQuery(c, f, sort, ascending);   // once, so "random" keeps its seed from page to page
    const { total, rows } = await collect(limit ?? PLAYLIST_MAX, (n, offset) =>
      virtualQuery(c, 'Track', members, n, offset, (o: Any) => ({ key: String(field(o, 'TrackId') ?? ''), o }), PAGE));
    const found = rows.filter((r) => r.key);
    const bad = new Set(unplayable(c, found.map((r) => r.o), found.map((r) => r.key)).map((x) => x.k));
    const keys = found.map((r) => r.key).filter((k) => !bad.has(k));
    if (!keys.length) throw new RoonError(total ? 'None of the tracks that match can be played, so no playlist was made' : 'No tracks in the library match, so no playlist was made', 'not_found');
    return { ...(await createPlaylist(c, name, keys)), tracks_matching: total, left_out_unavailable: bad.size || undefined, matched };
  });
}
