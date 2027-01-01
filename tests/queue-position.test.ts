import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectGraph } from '../src/intern/proto/objects';
import { BinaryWriter } from '../src/intern/proto/writer';
import { queueAt, toClear } from '../src/roon/control';

const frame = (cmd: number, w: BinaryWriter) => ({ cmd, isResponse: false, body: w.toBuffer() }) as unknown as Parameters<ObjectGraph['ingest']>[0];
type Push = { at?: number; count?: number; left?: number };

/** A queue after these pushes. What isn't named is left out, as the Core does. Types as the Core defines them: the index is an
 *  int that can be absent (10), the counts are plain ints (0). */
function queueAfter(...pushes: Push[]) {
  const g = new ObjectGraph(), def = new BinaryWriter().flexInt(9).string('Sooloos.Broker.Api.Queue').flexInt(3);
  ([['CurrentItemIndex', 10], ['Count', 0], ['TrackCountRemaining', 0]] as const).forEach(([n, t]) => def.string(`T::${n}`).integer(t));
  g.ingest(frame(7, def));
  pushes.forEach((p, i) => {
    const w = new BinaryWriter().flexInt(5).flexInt(9);
    if (p.at !== undefined) w.flexInt(1).boolean(true).integer(p.at);
    if (p.count !== undefined) w.flexInt(2).integer(p.count);
    if (p.left !== undefined) w.flexInt(3).integer(p.left);
    g.ingest(frame(i ? 5 : 3, w.flexInt(0)));
  });
  return g.getObject(5n)!;
}

// name, the pushes, the queue as it is now; what "clear played" and "clear what comes" take, what is shown as current and to come
const cases: [string, Push[], string, string, string, string][] = [
  ['index left out while tracks are to come: nothing is current, nothing is removed', [{ at: 2, count: 5, left: 3 }, { count: 3, left: 3 }], 'CDE', '', '', ''],
  ['index 0 is sent on the first track', [{ at: 2, count: 5, left: 3 }, { at: 0, count: 3, left: 3 }], 'CDE', '', 'DE', 'CDE'],
  ['in the middle', [{ at: 0, count: 4, left: 4 }, { at: 2, count: 4, left: 2 }], 'ABCD', 'AB', 'D', 'CD'],
  ['the queue has run out: nothing is current, nothing is removed', [{ at: 3, count: 4, left: 1 }, { count: 4 }], 'ABCD', '', '', ''],
  ['emptied', [{ at: 4, count: 5, left: 1 }, {}], '', '', '', ''],
  ['emptied, then two added', [{ at: 4, count: 5, left: 1 }, {}, { at: 0, count: 2, left: 2 }], 'XY', '', 'Y', 'XY'],
  ['run out, then two added', [{ at: 2, count: 3, left: 1 }, { count: 3 }, { at: 3, count: 5, left: 2 }], 'ABCXY', 'ABC', 'Y', 'XY'],
  ['a push with nothing in it while a track plays removes nothing', [{ at: 2, count: 5, left: 3 }, {}], 'ABCDE', '', '', ''],
];
for (const [name, pushes, now, played, coming, shown] of cases) test(`queue position: ${name}`, () => {
  const at = queueAt(queueAfter(...pushes)), refs = [...now];
  assert.deepEqual({ played: toClear(refs, at, true).join(''), coming: toClear(refs, at, false).join(''), shown: refs.slice(at ?? refs.length).join('') }, { played, coming, shown });
});
