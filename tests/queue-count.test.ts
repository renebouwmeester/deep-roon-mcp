import assert from 'node:assert/strict';
import test from 'node:test';
import { counted } from '../src/roon/control';

/** A queue whose count changes to each number after so many ms, as the Core sends it. */
function queue(start: number | undefined, ...later: [number, number][]) {
  let n = start; for (const [ms, to] of later) setTimeout(() => { n = to; }, ms);
  return () => n;
}
const time = async <T>(f: Promise<T>) => { const t = Date.now(), r = await f; return { r, ms: Date.now() - t }; };

test('added: the new count, as soon as it is there', async () => {
  const { r, ms } = await time(counted(queue(94, [100, 95]), 94, undefined, 600));
  assert.equal(r, 95); assert.ok(ms >= 90 && ms < 400, `${ms}`);
});

test('added, and it was there before we looked: no waiting', async () => {
  const { r, ms } = await time(counted(queue(95), 94, undefined, 600));
  assert.equal(r, 95); assert.ok(ms < 60, `${ms}`);
});

test('replaced: not the count of the old queue, nor one halfway', async () => {
  const { r } = await time(counted(queue(94, [50, 1], [150, 10]), 94, 10, 1500));
  assert.equal(r, 10);
});

test('replaced, but Roon took fewer: that number, after the time it was given', async () => {
  const { r, ms } = await time(counted(queue(94, [50, 8]), 94, 10, 300));
  assert.equal(r, 8); assert.ok(ms >= 290 && ms < 600, `${ms}`);
});

test('no count at all: undefined, and never longer than it was told', async () => {
  const { r, ms } = await time(counted(queue(undefined), undefined, undefined, 200));
  assert.equal(r, undefined); assert.ok(ms >= 190 && ms < 500, `${ms}`);
});
