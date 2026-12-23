// Rescanning the Core's own music folders (Locations::ForceScan, 23 Dec 2026 — asked on the forum by steve_abbott): what
// Settings › Storage › "Force rescan" does. Roon answers at once and scans in the background; IsScanning, ScannedFileCount
// and MusicFileCount follow in the graph. Each look is its own question to the Core, so other tools don't wait for a scan.
import { Arg, buildArgs } from '../intern/proto/serializer';
import { withCore, RoonError } from '../core/session';
import { Any, C, dotnetDate, field, items, short, wait } from './graph';

const PARAMS = [{ type: 'Location', name: 'location' }, { type: 'ResultCallback', name: 'cb_result' }];
/** How long one call follows a scan; a large library takes longer, then a second call tells how far it is. */
const FOLLOW_MS = 20_000;

export interface Folder { id: string; oid: bigint; name: string; path?: string; canScan: boolean; online: boolean; offlineReason?: string; scanning: boolean; scanned: number; files: number; started?: string }

/** A Location as the Core last sent it. `last`, not `fields`: Roon leaves out what is back at false or 0, so the merged
 *  fields would keep a finished scan "scanning". */
export function folderOf(o: Any): Folder {
  const g = (n: string) => field(o.last ?? o.fields, n);
  const name = String(g('DisplayName') ?? g('Name') ?? '').trim(), focus = String(g('FocusDisplayName') ?? '').trim();
  const t = g('LastScanTime');
  return { id: String(g('LocationId') ?? o.oid), oid: o.oid, name: name || focus || 'Local', path: focus && focus !== name ? focus : undefined, canScan: g('SupportsForceScan') === true,
    online: g('IsOnline') === true, offlineReason: typeof g('OfflineReason') === 'string' ? g('OfflineReason') : undefined, scanning: g('IsScanning') === true,
    scanned: Number(g('ScannedFileCount') ?? 0), files: Number(g('MusicFileCount') ?? 0), started: t === undefined || t === null ? undefined : dotnetDate(t) };
}

/** The folders a name means: none = every folder Roon can scan; else its shown name or path (case ignored). */
export function chooseFolders(all: Folder[], wanted?: string): Folder[] {
  const can = all.filter((f) => f.canScan), want = wanted?.trim().toLowerCase();
  if (!can.length) throw new RoonError('This Core has no music folder of its own that can be rescanned (TIDAL and Qobuz have no rescan)', 'not_found');
  if (!want) return can;
  const hits = can.filter((f) => f.name.toLowerCase() === want || f.path?.toLowerCase() === want);
  if (!hits.length) throw new RoonError(`No music folder "${wanted}" to rescan; this Core has: ${can.map((f) => f.path ?? f.name).join(', ')}`, 'not_found');
  return hits;
}

const folders = (c: C): Folder[] => {
  const root = c.graph.findByType('Locations')[0];
  if (!root) throw new RoonError('This Core doesn\'t show its storage folders', 'unavailable');
  return items(c, field(root, 'Locations')).map(folderOf);
};

export async function rescan(wanted?: string) {
  const begun = Date.now();
  // Start them: a folder that is already scanning is only followed, so asking again doesn't begin a new scan.
  const before = await withCore(async (c) => {
    const out: (Folder & { was: 'started' | 'running' | 'offline' })[] = [];
    for (const f of chooseFolders(folders(c), wanted)) {
      if (!f.online) { out.push({ ...f, was: 'offline' }); continue; }
      if (f.scanning) { out.push({ ...f, was: 'running' }); continue; }
      const res = await short(c.call('Locations', 'ForceScan', PARAMS, buildArgs([Arg.ref(f.oid)]), c.serviceOid('Locations')), 8000);
      if (!res) throw new RoonError(`The Core didn't answer the rescan of "${f.name}" in time`, 'unavailable');
      if (!res.success) throw new RoonError(`Roon refused the rescan of "${f.name}" (${res.status})`);
      out.push({ ...f, was: 'started' });
    }
    return out;
  });
  const busy = before.filter((f) => f.was !== 'offline');
  // A scan that began has a new start time; it is done when it isn't scanning any more. A quick one can be over between two looks.
  const done = (b: Folder & { was: string }, n?: Folder) => !!n && !n.scanning && (b.was === 'running' || n.started !== b.started);
  let now: Folder[] = before;
  while (busy.length && Date.now() - begun < FOLLOW_MS) {
    await wait(300);
    now = await withCore(async (c) => folders(c));
    if (busy.every((b) => done(b, now.find((n) => n.id === b.id)))) break;
  }
  const rows = before.map((b) => {
    const n = now.find((x) => x.id === b.id) ?? b;
    if (b.was === 'offline') return { folder: b.name, path: b.path, status: 'offline', reason: b.offlineReason };
    const ready = done(b, n);
    return { folder: b.name, path: b.path, status: ready ? 'done' : 'scanning', ...(ready ? {} : { scanned_so_far: n.scanned }), music_files: n.files, music_files_before: b.files };
  });
  const open = rows.some((r) => r.status === 'scanning');
  return { folders: rows, ...(open ? { note: 'Still scanning in Roon. Ask again to see how far it is; that doesn\'t start a new scan while this one runs.' }
    : busy.length ? { note: 'Roon may still be adding and identifying new music for a moment after the scan.' } : {}) };
}
