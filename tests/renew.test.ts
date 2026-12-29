import assert from 'node:assert/strict';
import test from 'node:test';
import { Renewer, RENEW_AT, RENEW_PAUSE_MS } from '../src/core/renew';

type Conn = { name: string; graph: { objects: { size: number } } };
const conn = (name: string, size = 0): Conn => ({ name, graph: { objects: { size } } });
function setup(size: number) {
  const s = { client: conn('old', size) as Conn | null, now: 0, dialled: 0, closed: [] as string[], failed: [] as string[],
    queue: Promise.resolve() as Promise<unknown>, next: async () => conn(`new${s.dialled}`) as Conn };
  const r = new Renewer<Conn>({ current: () => s.client, dial: () => { s.dialled++; return s.next(); }, now: () => s.now,
    between: (f) => { const t = s.queue.then(f); s.queue = t; return t; },
    use: (next, old) => { s.client = next; s.closed.push(old.name); }, drop: (c) => { s.closed.push(c.name); }, failed: (e) => { s.failed.push(e.message); } });
  return { s, r };
}

test('a small connection stays', async () => { const { s, r } = setup(RENEW_AT - 1); await r.check(); assert.equal(s.dialled, 0); });

test('a big one is replaced, and the old one closed', async () => {
  const { s, r } = setup(RENEW_AT); await r.check();
  assert.equal(s.client?.name, 'new1'); assert.deepEqual(s.closed, ['old']);
});

test('a question under way keeps its connection', async () => {
  const { s, r } = setup(RENEW_AT); let done!: () => void;
  s.queue = new Promise<void>((f) => { done = f; });
  const check = r.check(); await new Promise((f) => setTimeout(f, 5));
  assert.equal(s.client?.name, 'old'); assert.deepEqual(s.closed, []);
  done(); await check; assert.equal(s.client?.name, 'new1');
});

test('one at a time, and not again within the pause', async () => {
  const { s, r } = setup(RENEW_AT); await Promise.all([r.check(), r.check()]); assert.equal(s.dialled, 1);
  s.client!.graph.objects.size = RENEW_AT * 4; await r.check(); assert.equal(s.dialled, 1);
  s.now = RENEW_PAUSE_MS; await r.check(); assert.equal(s.dialled, 2);
});

test('closed in the meantime: the new one is closed too, not used', async () => {
  const { s, r } = setup(RENEW_AT); s.next = async () => { s.client = null; return conn('late'); };
  await r.check(); assert.equal(s.client, null); assert.deepEqual(s.closed, ['late']);
});

test('shutting down while it connects', async () => {
  const { s, r } = setup(RENEW_AT); s.next = async () => { r.stop(); return conn('late'); };
  await r.check(); assert.deepEqual(s.closed, ['late']);
});

test('no connection: the old one stays, and nothing throws', async () => {
  const { s, r } = setup(RENEW_AT); s.next = async () => { throw new Error('no answer'); };
  await r.check(); assert.equal(s.client?.name, 'old'); assert.deepEqual(s.closed, []); assert.deepEqual(s.failed, ['no answer']);
});
