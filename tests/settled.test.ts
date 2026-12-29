import assert from 'node:assert/strict';
import test from 'node:test';
import { settled } from '../src/intern/proto/client';

function graph(names: string[]) {
  const objects = new Map(names.map((n, i) => [i, n]));
  return { objects, add: (n: string) => objects.set(objects.size, n), findByType: (t: string) => [...objects.values()].filter((x) => x === t) };
}
const time = async (f: Promise<void>) => { const t = Date.now(); await f; return Date.now() - t; };
const ALL = ['Profile', 'Library', 'Transport'];

test('everything there: a short moment, not the whole time', async () => { const ms = await time(settled(graph(ALL), 1500)); assert.ok(ms >= 90 && ms < 500, `${ms}`); });

test('something needed is missing: it waits for it', async () => {
  const g = graph(['Library', 'Transport']); setTimeout(() => g.add('Profile'), 200);
  const ms = await time(settled(g, 1500)); assert.ok(ms >= 280 && ms < 900, `${ms}`);
});

test('objects still coming in: it waits until they stop', async () => {
  const g = graph(ALL); let n = 0; const t = setInterval(() => { g.add('Zone'); if (++n === 8) clearInterval(t); }, 40);
  const ms = await time(settled(g, 1500)); assert.ok(ms >= 380 && ms < 1100, `${ms}`);
});

test('never longer than it was told', async () => { const ms = await time(settled(graph([]), 250)); assert.ok(ms >= 240 && ms < 500, `${ms}`); });
