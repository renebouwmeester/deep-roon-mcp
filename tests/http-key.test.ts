import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { httpKey, keyFits, keyWarning } from '../src/core/http-key';

const KEY = 'correct-horse-battery-staple';

test('the key from the setting', () => {
  assert.equal(httpKey(''), undefined, 'an empty setting, as in the README examples, is no key');
  assert.equal(httpKey(` ${KEY}\n`), KEY, 'pasted with a space or a line end');
  for (const bad of ['   ', 'two words', 'clé-de-sol-123456']) {
    assert.throws(() => httpKey(bad), (e: Error) => !bad.trim() || !e.message.includes(bad), 'refused, without showing the key');
  }
});

test('the Authorization header', () => {
  for (const good of [`Bearer ${KEY}`, `bearer ${KEY}`, `Bearer  ${KEY} `]) assert.equal(keyFits(good, KEY), true, good);
  for (const bad of [undefined, '', 'Bearer', 'Bearer ', KEY, `Basic ${KEY}`, `Bearer ${KEY}x`, `Bearer ${KEY.slice(1)}`, `Bearer ${KEY.toUpperCase()}`, `Bearer ${KEY} ${KEY}`]) {
    assert.equal(keyFits(bad, KEY), false, String(bad));
  }
});

test('the warnings at the start', () => {
  assert.equal(keyWarning(undefined, true), undefined);
  assert.match(keyWarning(undefined, false)!, /DEEP_ROON_KEY/);
  assert.match(keyWarning('short', false)!, /16/);
  assert.equal(keyWarning(KEY, false), undefined);
});

// The real server, without a Core: tools/list needs none.
const freePort = () => new Promise<number>((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => done(p)); }); });
function start(port: number, key?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, DEEP_ROON_HTTP: `127.0.0.1:${port}`, DEEP_ROON_NO_UPDATE_CHECK: '1', DEEP_ROON_INTERNAL: 'off', ROON_HOST: '127.0.0.1:9' };
  delete env.DEEP_ROON_KEY; delete env.DEEP_ROON_TOOLS; delete env.DEEP_ROON_READ_ONLY;
  if (key !== undefined) env.DEEP_ROON_KEY = key;
  const child = spawn(process.execPath, [path.join(__dirname, 'server.cjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const ended = new Promise<number | null>((done) => child.on('exit', done));
  const ready = new Promise<void>((done) => { const see = (d: Buffer) => { out += d; if (out.includes('ready (http')) done(); }; child.stdout.on('data', see); child.stderr.on('data', see); });
  return { child, ready, ended, out: () => out };
}
const ask = (port: number, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}/mcp`, {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
});

test('over HTTP with a key: only who has it gets in', { timeout: 20000 }, async () => {
  const port = await freePort(), s = start(port, KEY);
  try {
    await Promise.race([s.ready, s.ended.then(() => { throw new Error(s.out()); })]);
    for (const h of [{}, { authorization: 'Bearer wrong' }] as Record<string, string>[]) {
      const r = await ask(port, h);
      assert.equal(r.status, 401); assert.equal(r.headers.get('www-authenticate'), 'Bearer'); assert.doesNotMatch(await r.text(), /roon_/);
    }
    const r = await ask(port, { authorization: `Bearer ${KEY}` });
    assert.equal(r.status, 200); assert.match(await r.text(), /roon_zones/);
    assert.equal((await ask(port, { authorization: `Bearer ${KEY}`, origin: 'http://example.com' })).status, 403, 'a browser stays out, also with the key');
    assert.ok(!s.out().includes(KEY), 'the key is never in the log');
  } finally { s.child.kill(); await s.ended; }
});

test('over HTTP without a key: as it was', { timeout: 20000 }, async () => {
  const port = await freePort(), s = start(port);
  try {
    await Promise.race([s.ready, s.ended.then(() => { throw new Error(s.out()); })]);
    const r = await ask(port); assert.equal(r.status, 200); await r.text();
  } finally { s.child.kill(); await s.ended; }
});

test('a key that can\'t work stops the server instead of leaving it open', { timeout: 20000 }, async () => {
  const s = start(await freePort(), '   ');
  assert.equal(await s.ended, 1); assert.match(s.out(), /DEEP_ROON_KEY/); assert.ok(!s.out().includes('ready (http'));
});
