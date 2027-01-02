import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { RoonError } from '../src/core/errors';
import { parseToolFilter } from '../src/core/tool-filter';
import { checkSource, collect } from '../src/roon/playlist-filter';
import { buildServer } from '../src/server';

/** A library of `n` tracks, 0 to n-1, that answers in pages and keeps the questions. */
function library(n: number) {
  const asked: [number, number][] = [];
  return { asked, page: async (limit: number, offset: number) => { asked.push([limit, offset]); return { total: n, rows: Array.from({ length: Math.max(0, Math.min(limit, n - offset)) }, (_, i) => offset + i) }; } };
}
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

// tracks in the library, tracks wanted, the questions, tracks that come back
const cases: [number, number, [number, number][], number][] = [
  [3, 1000, [[500, 0]], 3],
  [0, 1000, [[500, 0]], 0],
  [80, 20, [[20, 0]], 20],
  [500, 1000, [[500, 0]], 500],
  [501, 1000, [[500, 0], [500, 500]], 501],
  [2800, 1000, [[500, 0], [500, 500]], 1000],
  [2800, 700, [[500, 0], [500, 500]], 700],
];
for (const [n, want, questions, got] of cases) test(`${want} of ${n} tracks`, async () => {
  const l = library(n), r = await collect(want, l.page);
  assert.deepEqual(l.asked, questions); assert.equal(r.total, n); assert.deepEqual(r.rows, upTo(got), 'each once, in order');
});
test('a page that comes in incomplete is an error, not a shorter playlist', async () => {
  for (const at of [0, 500]) {
    const l = library(800);
    await assert.rejects(collect(1000, async (n, o) => { const p = await l.page(n, o); return o === at ? { ...p, rows: p.rows.slice(1) } : p; }), /nothing was made/);
  }
});
test('a library that changes between two pages is an error', async () => {
  const l = library(900);
  await assert.rejects(collect(1000, async (n, o) => { const p = await l.page(n, o); return o ? { total: 901, rows: [...p.rows, 1] } : p; }), /changed/);
});

test('keys or a filter, and a filter that says something', () => {
  checkSource(['1'], undefined);
  for (const f of [{ genre: 'Jazz' }, { live: false }, { limit: 50, sort: 'most_played' }, { limit: 20 }]) checkSource(undefined, f);
  const refused = (e: unknown) => e instanceof RoonError && e.kind === 'invalid';
  assert.throws(() => checkSource(undefined, undefined), refused);
  assert.throws(() => checkSource(['1'], { genre: 'Jazz' }), refused);
  for (const f of [{}, { sort: 'random' }, { genre: '' }, { favorites: false }, { ascending: true }]) assert.throws(() => checkSource(undefined, f), refused, JSON.stringify(f));
});

test('the tool: the filters of roon_tracks, and a misspelt one is refused by name', async () => {
  const server = buildServer(true, parseToolFilter(undefined, undefined)), client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    const tools = (await client.listTools()).tools, props = (name: string) => tools.find((t) => t.name === name)!.inputSchema.properties as Record<string, { properties?: object }>;
    const inFilter = Object.keys(props('roon_playlist_create').filter.properties!).sort();
    assert.deepEqual(inFilter, Object.keys(props('roon_tracks')).filter((k) => k !== 'offset' && k !== 'profile').sort());
    const say = async (args: object) => { const r = await client.callTool({ name: 'roon_playlist_create', arguments: { name: 'x', ...args } }); assert.equal(r.isError, true); return JSON.stringify(r.content); };
    assert.match(await say({ filter: { genre: 'Jazz', year_too: 1970 } }), /year_too/);
    assert.match(await say({ filter: { limit: 5000 } }), /1000/);
    assert.match(await say({}), /either keys or a filter/);
    assert.match(await say({ filter: {} }), /whole library/);
  } finally { await client.close(); await server.close(); }
});
