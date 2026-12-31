import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { registerReadTools } from './tools/read';
import { registerControlTools } from './tools/control';
import { registerLibraryTools } from './tools/library';
import { registerStatusTool } from './tools/status';
import { type ReadOnly } from './core/readonly';
import { LIBRARY_WRITES, PLAYBACK, type ToolFilter } from './core/tool-filter';
import { version } from '../package.json';

export const INSTRUCTIONS = `Deep Roon MCP connects to the user's own Roon Core (music player software, with Qobuz and/or TIDAL behind it when the user has them).
- Albums, tracks and artists come with a \`key\`; keys stay valid between calls — no need to search again.
- Reviews and biographies are Roon's own texts: when asked for them, show them in full with the author's name.
- What plays changes all the time: read roon_now_playing afresh before describing it.
- "Daily Mixes" are Roon's own (roon_mixes); the user's TIDAL mixes (My Mix 1 …, My Daily Discovery) are roon_tidal_playlists with shelf my_mixes, and their tracks can be read with roon_playlist.
- Unofficial: this uses Roon's internal protocol, which a Roon update can change; if a tool says so, tell the user to check for an update.`;

export interface ServerOptions {
  playlistEdit?: boolean;
  debug?: boolean;
}

export function registerAllTools(server: McpServer, internal: boolean, opts?: ServerOptions): void {
  registerStatusTool(server, internal, opts?.debug);
  registerReadTools(server, internal);
  registerControlTools(server, internal);
  if (internal) registerLibraryTools(server, opts?.playlistEdit);
}

/** Fields that n8n before January 2026 sends along with a call from its chat: it passed on the whole incoming item. They
 *  pass, and a tool never sees them. */
const CLIENT_FIELDS = new Set(['sessionId', 'action', 'chatInput', 'toolCallId']);

/** An argument a tool doesn't have is an error. Zod drops it without a word otherwise, and the caller takes the answer for
 *  what it asked: a script paging roon_playlist with an `offset` got the first page again and again. A tool without any
 *  arguments stays lenient: some clients send a dummy one there. */
function strictArguments(cfg: { inputSchema?: z.ZodRawShape }) {
  const names = Object.keys(cfg.inputSchema ?? {});
  if (!names.length) return cfg;
  const unknown = (args: object) => Object.keys(args).filter((k) => !names.includes(k) && !CLIENT_FIELDS.has(k));
  const inputSchema = z.looseObject(cfg.inputSchema!)
    .refine((args) => !unknown(args).length, {
      error: (issue) => `no argument ${unknown(issue.input as object).map((k) => `"${k}"`).join(', ')}; it has: ${names.join(', ')}`,
      when: () => true, // also when a required one is missing: it may just be misspelt
    })
    .overwrite((args) => Object.fromEntries(Object.entries(args).filter(([k]) => names.includes(k))) as typeof args)
    .meta({ additionalProperties: false });
  return { ...cfg, inputSchema };
}

/** The server with its tools, as the switches say. */
export function buildServer(internal: boolean, toolFilter: ToolFilter, readOnly: ReadOnly = 'off', opts?: ServerOptions): McpServer {
  let instructions = INSTRUCTIONS;
  if (readOnly === 'all') {
    instructions += '\n- Read-only (set by the user): Deep Roon only looks — it can\'t play, queue, change a zone, or change the library. Say so when asked.';
  } else if (readOnly === 'library') {
    instructions += toolFilter.mode === 'custom'
      ? '\n- Read-only library (set by the user): Deep Roon can\'t change the library, playlists, hearts, Listen Later or DSP. Say so when asked.'
      : '\n- Read-only library (set by the user): Deep Roon can play and control zones, but it can\'t change the library, playlists, hearts, Listen Later or DSP. Say so when asked.';
  }
  if (toolFilter.active) {
    instructions += '\n- Tool filter (set by the user via DEEP_ROON_TOOLS): only the enabled subset of tools is exposed — don\'t promise anything you don\'t have a tool for; say it isn\'t enabled.';
  }
  const server = new McpServer({ name: 'deep-roon-mcp', title: 'Deep Roon MCP', version, websiteUrl: 'https://github.com/renebouwmeester/deep-roon-mcp' }, { instructions });
  const keep = (name: string) => toolFilter.allow(name) && !(readOnly !== 'off' && LIBRARY_WRITES.has(name)) && !(readOnly === 'all' && PLAYBACK.has(name));
  const target = {
    registerTool: (name: string, cfg: { inputSchema?: z.ZodRawShape }, cb: unknown) => {
      if (!keep(name)) return undefined;
      return (server.registerTool as Function).call(server, name, strictArguments(cfg), cb);
    },
  } as unknown as McpServer;
  registerAllTools(target, internal, opts);
  return server;
}
