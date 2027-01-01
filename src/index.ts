// Deep Roon MCP — an MCP server for Roon over stdio. It talks to the user's own Roon Core on the local network: the
// extension API (9330) for the Core's identity, and Roon's internal protocol (9332) for everything the official API
// doesn't reach. Nothing leaves the network except what the MCP client sends to its model.
//
//   ROON_HOST=<address>[:port]   the Core, when it can't be found on the network (another subnet, a VPN)
//   ROON_PROFILE=<name>          the Roon profile to use (history, Home, favourites, Listen Later); empty = the first
//   DEEP_ROON_HTTP=[host:]port   serve MCP over HTTP (Streamable HTTP, stateless, POST /mcp) instead of stdio — for a
//                                client that can't start a local process. Without DEEP_ROON_KEY there is no
//                                authentication: keep it on 127.0.0.1 (the default host) or behind something that has
//                                it. A browser can't reach it either: a request
//                                with an Origin header is refused, and on a loopback host only a loopback Host header is
//                                accepted (against DNS rebinding); bodies over 4 MB are refused.
//   DEEP_ROON_KEY=<key>          over HTTP: only requests with `Authorization: Bearer <key>` (core/http-key.ts)
import http from 'http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildServer, type ServerOptions } from './server';
import { httpKey, keyFits, keyWarning } from './core/http-key';
import { readOnlyMode, type ReadOnly } from './core/readonly';
import { filterWarnings, parseToolFilter, type ToolFilter } from './core/tool-filter';
import { playlistEditOn } from './roon/playlist-edit';
import { afterFirstConnect, findTarget, shutdown } from './core/session';
import { checkForUpdate, selfTest } from './core/status';
import { runSelfTest } from './roon/selftest';
import { log } from './core/log';
import { version } from '../package.json';
export type { ReadOnly };

/** MCP over HTTP: each POST to /mcp gets a fresh server and transport (stateless) — the Core connection, the keys and the
 *  pairing live in the process and are shared. */
function serveHttp(spec: string, internal: boolean, toolFilter: ToolFilter, readOnly: ReadOnly, opts: ServerOptions): void {
  const m = /^(?:(.+):)?(\d+)$/.exec(spec.trim());
  if (!m) { log(`DEEP_ROON_HTTP should be [host:]port, not "${spec}"`); process.exit(1); }
  const host = m[1] || '127.0.0.1', port = Number(m[2]);
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
  const key = httpKey();
  const okHost = (h: string | undefined) => !loopback || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h ?? '');
  const handle = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (req.url?.split('?')[0] !== '/mcp') { res.writeHead(404).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }).end(); return; }
    // Not from a browser (15 Nov 2026): a web page could POST here (a CORS-simple text/plain body) or rebind a name to
    // 127.0.0.1 and read the answers. MCP clients don't send Origin; browsers always do on a cross-site POST.
    if (req.headers.origin || !okHost(req.headers.host)) { res.writeHead(403).end('Forbidden'); req.resume(); return; }
    if (key && !keyFits(req.headers.authorization, key)) { res.writeHead(401, { 'www-authenticate': 'Bearer' }).end('Unauthorized'); req.resume(); return; }
    const chunks: Buffer[] = []; let size = 0;
    for await (const c of req) { size += (c as Buffer).length; if (size > 4 * 1024 * 1024) { res.writeHead(413).end('Too large'); req.destroy(); return; } chunks.push(c as Buffer); }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400).end('Parse error'); return; }
    const server = buildServer(internal, toolFilter, readOnly, opts);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
    await server.connect(transport); await transport.handleRequest(req, res, body);
  };
  // The whole request in one try (15 Nov 2026): a client that dropped mid-body made the body read reject outside the old
  // try — an unhandled rejection, and Node ends the process (Roon gone for every client until a restart).
  const web = http.createServer((req, res) => {
    handle(req, res).catch((e) => { log(`http: ${(e as Error).message}`); if (!res.headersSent) { try { res.writeHead(500).end(); } catch { /* gone */ } } });
  });
  const warning = keyWarning(key, loopback);
  if (warning) log(`warning: ${warning}`);
  web.listen(port, host, () => log(`${version} ready (http://${host}:${port}/mcp${key ? ', with a key' : ''})`));
}

async function main(): Promise<void> {
  // The switches (the bundle's settings, or the environment):
  //   DEEP_ROON_INTERNAL=off   only the official extension API — Roon's internal protocol stays closed
  //   DEEP_ROON_TOOLS=<list>   built-in groups (essentials, read, playback, playlist-write, library-write) and/or roon_* tools
  const internal = !/^(off|false|0|no)$/i.test(process.env.DEEP_ROON_INTERNAL ?? '');
  const toolFilter = parseToolFilter();
  //   DEEP_ROON_READ_ONLY=library   (or 1/true/yes) nothing changes the library, playlists, hearts or DSP; =all: also no playback
  const readOnly: ReadOnly = readOnlyMode();
  const playlistEdit = playlistEditOn();
  const debug = process.env.DEEP_ROON_DEBUG === '1';
  const serverOpts: ServerOptions = { playlistEdit, debug };
  for (const warning of filterWarnings(toolFilter, { internal, readOnly, playlistEdit, debug })) {
    log(`warning: ${warning}`);
  }
  // A backstop: one stray rejection must not end the server for every client.
  process.on('unhandledRejection', (e) => log(`unhandled: ${(e as Error)?.message ?? String(e)}`));
  if (internal) afterFirstConnect(() => selfTest(runSelfTest));
  checkForUpdate().catch(() => {});
  const toolsSummary = toolFilter.mode === 'essentials' ? ', essentials' : toolFilter.mode === 'custom' ? `, tools=${toolFilter.spec}` : '';
  log(`${internal ? 'internal protocol on' : 'internal protocol OFF — official API only'}${toolsSummary}${readOnly === 'off' ? '' : readOnly === 'all' ? ', READ-ONLY (looks only)' : ', read-only library'}`);
  const httpSpec = process.env.DEEP_ROON_HTTP;
  if (httpSpec) serveHttp(httpSpec, internal, toolFilter, readOnly, serverOpts);
  else {
    await buildServer(internal, toolFilter, readOnly, serverOpts).connect(new StdioServerTransport());
    log(`${version} ready (stdio)`);
    process.stdin.on('close', () => { shutdown(); process.exit(0); });
  }
  // Find the Core and connect the extension right away, so Deep Roon MCP shows up in Roon's Settings → Extensions.
  findTarget().catch((e) => log(`no Roon Core yet: ${(e as Error).message}`));
  const stop = () => { shutdown(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

main().catch((e) => { log(`fatal: ${(e as Error).message}`); process.exit(1); });
