import assert from 'node:assert/strict';
import test from 'node:test';
import { RemotingClient } from '../src/intern/proto/remoting';

/** A Core that never answers, with short times: 40 ms for most questions, 200 ms for the heavy ones. */
async function patience(signature: string): Promise<number> {
  const client = new RemotingClient({ onData() {}, send() {} } as never, 40);
  (client as unknown as { slowTimeoutMs: number }).slowTimeoutMs = 200;
  const t = Date.now();
  await assert.rejects(client.callMethod(1n, signature, Buffer.alloc(0)), /timed out/);
  return Date.now() - t;
}

test('the queue gets the longer time: the first read brings everything that has played', async () => {
  const ms = await patience('Sooloos.Broker.Api.Queue::GetItems(Base.ResultCallback<System.Collections.Generic.IList<Sooloos.Broker.Api.TransportItem>>)');
  assert.ok(ms >= 190, `${ms}`);
});

test('other questions about the queue do not: a dead connection still shows soon', async () => {
  const ms = await patience('Sooloos.Broker.Api.Queue::MoveItems(Base.ResultCallback)');
  assert.ok(ms >= 35 && ms < 150, `${ms}`);
});
