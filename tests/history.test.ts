import assert from 'node:assert/strict';
import test from 'node:test';
import { exportPlayHistory, HistoryExportClient } from '../src/intern/history-export';
import { RemotingClient } from '../src/intern/proto/remoting';
import { structArg } from '../src/intern/proto/structs';

// A Core in small: every query makes elements of its own, and sends a play only the first time.
const EPOCH = 621355968000000000n, API = 'Sooloos.Broker.Api.';
function core(plays: { id: number; title: string; at: number }[]) {
  const objects = new Map<string, any>(); let next = 1000n; let page: number[] = []; const calls: string[] = [];
  const put = (oid: bigint, typeName: string, fields: Record<string, unknown>) => { if (!objects.has(String(oid))) objects.set(String(oid), { oid, typeId: 0, typeName: API + typeName, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`x ${API}T::${k}`, v])) }); };
  const flex = (n: bigint) => { const out: number[] = [Number(n & 127n)]; for (n >>= 7n; n > 0n; n >>= 7n) out.unshift(Number(n & 127n) | 128); return Buffer.from(out); };
  const element = (oid: bigint, p: { id: number; title: string; at: number }) => {
    const play = BigInt(p.id * 10);
    put(play + 2n, 'AlbumLite', { Title: 'Album', PerformedBy: 'Artist' }); put(play + 1n, 'TrackLite', { Title: p.title, Album: { $ref: play + 2n }, LengthSeconds: 100 });
    put(play, 'HistoryPlay', { HistoryPlayId: BigInt(p.id), Time: EPOCH + BigInt(p.at) * 10_000_000n, Track: { $ref: play + 1n }, SecondsPlayed: 50 });
    objects.set(String(oid), { oid, typeId: 0, typeName: `${API}VirtualQueryElement<${API}HistoryPlay>`, fields: { [`${API}HistoryPlay ${API}VirtualQueryElement<${API}HistoryPlay>::Data`]: { $ref: play } } });
  };
  // the real type table: it refuses a type that is declared twice in different ways
  const types = new RemotingClient({ send: () => {}, onData: () => {} } as never);
  const client = {
    graph: { findByType: (n: string) => [...objects.values()].filter((o) => o.typeName.endsWith(`.${n}`)), getObject: (o: bigint | number) => objects.get(String(o)) },
    profile: () => Buffer.alloc(16), structArg: (t: string, f: never[]) => structArg(types, t, f),
    call: async () => { const q = next++; put(q, 'VirtualHistoryPlayQuery', { Count: plays.length }); return { success: true, status: '', payload: flex(q) }; },
    remoting: { callMethodNoReply: (_o: unknown, s: string) => { calls.push(/::(\w+)/.exec(s)![1]); },
      callMethod: async (_o: unknown, s: string, args: Buffer) => { calls.push(/::(\w+)/.exec(s)![1]); page = [args[0]]; for (const p of plays.slice(page[0] * 2, page[0] * 2 + 2)) element(next++, p); return { success: true, status: '', payload: Buffer.alloc(0) }; } },
  };
  return { client: client as unknown as HistoryExportClient, calls, plays, objects };
}
const P = [1, 2, 3, 4, 5].map((id) => ({ id, title: `Song ${id}`, at: 1000 - id }));
const read = (c: HistoryExportClient, limit: number) => exportPlayHistory(c, { limit, pageSize: 2, timeoutMs: 60, pollIntervalMs: 2 });

test('a second read on the same connection gives the same plays', async () => {
  const { client } = core(P); const a = await read(client, 5), b = await read(client, 5);
  assert.deepEqual(a.events.map((e) => e.title), ['Song 1', 'Song 2', 'Song 3', 'Song 4', 'Song 5']); assert.deepEqual(b.events, a.events); assert.equal(b.duplicates, 0);
});

test('a play since then is there, and an earlier longer read does not leak in', async () => {
  const k = core([...P]); await read(k.client, 5); k.plays.unshift({ id: 9, title: 'New', at: 2000 });
  assert.deepEqual((await read(k.client, 2)).events.map((e) => e.title), ['New', 'Song 1']);
});

test('with and without dates, in any order, on one connection', async () => {
  const { client } = core(P); const d = new Date('2024-06-01T00:00:00Z');
  for (const dates of [{}, { maxDate: d }, { minDate: d }, { minDate: d, maxDate: d }, {}]) assert.equal((await exportPlayHistory(client, { limit: 5, pageSize: 2, timeoutMs: 60, pollIntervalMs: 2, ...dates })).events.length, 5);
});

test('the same song twice is two plays', async () => {
  const { client } = core([{ id: 1, title: 'Again', at: 20 }, { id: 2, title: 'Again', at: 10 }]);
  assert.equal((await read(client, 10)).events.length, 2);
});

test('every page is given back once, and the query closed', async () => {
  const { client, calls } = core(P); await read(client, 5);
  assert.deepEqual(calls, ['RetainPage', 'ReleasePage', 'RetainPage', 'ReleasePage', 'RetainPage', 'ReleasePage', 'Dispose']);
});
