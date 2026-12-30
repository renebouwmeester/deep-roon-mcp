import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ALL_KNOWN_TOOLS,
  ESSENTIAL_TOOLS,
  LIBRARY_WRITES,
  OFFICIAL_TOOLS,
  PLAYBACK,
  PLAYLIST_WRITE_TOOLS,
  READ_TOOLS,
  TOOL_GROUPS,
  filterWarnings,
  parseToolFilter,
} from '../src/core/tool-filter';
import { INSTRUCTIONS, buildServer, registerAllTools } from '../src/server';

interface SpyTool {
  name: string;
  annotations?: { readOnlyHint?: boolean };
}

function captureRegistered(internal: boolean): SpyTool[] {
  const registered: SpyTool[] = [];
  const spy = {
    registerTool: (name: string, cfg: { annotations?: { readOnlyHint?: boolean } }) => {
      registered.push({ name, annotations: cfg?.annotations });
    },
  };
  registerAllTools(spy as never, internal);
  return registered;
}

function withEnv<T>(patch: Record<string, string | undefined>, fn: () => T): T {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(patch)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of prev) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function withEnvAsync<T>(patch: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(patch)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of prev) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function inspectBuiltServer(
  internal: boolean,
  rawTools: string | undefined,
  readOnly: 'off' | 'library' | 'all' = 'off',
) {
  const filter = parseToolFilter(rawTools, undefined);
  const server = buildServer(internal, filter, readOnly);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'tool-filter-test', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const { tools } = await client.listTools();
    return {
      filter,
      names: tools.map((t) => t.name),
      instructions: client.getInstructions() ?? '',
    };
  } finally {
    await client.close();
    await server.close();
  }
}

test('exhaustive catalog: every registered tool belongs to a disjoint built-in group matching readOnlyHint', () => {
  const registered = withEnv({ DEEP_ROON_PLAYLIST_EDIT: '1', DEEP_ROON_DEBUG: '1' }, () => captureRegistered(true));
  const registeredNames = new Set(registered.map((t) => t.name));

  assert.equal(registered.length, registeredNames.size, 'duplicate tool registration detected');
  assert.equal(registeredNames.size, ALL_KNOWN_TOOLS.size);
  assert.ok(READ_TOOLS.has('roon_lyrics'));
  assert.ok(READ_TOOLS.has('roon_library_check'));
  assert.ok(LIBRARY_WRITES.has('roon_rescan'));

  for (const name of registeredNames) {
    assert.ok(ALL_KNOWN_TOOLS.has(name), `unclassified tool registered: ${name}`);
  }
  for (const name of ALL_KNOWN_TOOLS) {
    assert.ok(registeredNames.has(name), `stale tool in ALL_KNOWN_TOOLS: ${name}`);
  }

  for (const name of READ_TOOLS) {
    assert.ok(!PLAYBACK.has(name), `${name} in both READ_TOOLS and PLAYBACK`);
    assert.ok(!LIBRARY_WRITES.has(name), `${name} in both READ_TOOLS and LIBRARY_WRITES`);
  }
  for (const name of PLAYBACK) {
    assert.ok(!LIBRARY_WRITES.has(name), `${name} in both PLAYBACK and LIBRARY_WRITES`);
  }
  assert.equal(READ_TOOLS.size + PLAYBACK.size + LIBRARY_WRITES.size, registeredNames.size);

  for (const [group, members] of Object.entries(TOOL_GROUPS)) {
    assert.ok(!group.startsWith('roon_'), `group name must not start with roon_: ${group}`);
    for (const name of members) {
      assert.ok(registeredNames.has(name), `stale tool "${name}" in group "${group}"`);
    }
  }

  for (const { name, annotations } of registered) {
    if (READ_TOOLS.has(name)) {
      assert.equal(annotations?.readOnlyHint, true, `read tool "${name}" must declare readOnlyHint: true`);
    } else {
      assert.notEqual(annotations?.readOnlyHint, true, `non-read tool "${name}" must not declare readOnlyHint: true`);
    }
  }

  for (const name of PLAYLIST_WRITE_TOOLS) {
    assert.ok(LIBRARY_WRITES.has(name), `${name} must belong to LIBRARY_WRITES`);
  }
  for (const name of ESSENTIAL_TOOLS) {
    assert.ok(ALL_KNOWN_TOOLS.has(name), `${name} in ESSENTIAL_TOOLS missing from ALL_KNOWN_TOOLS`);
  }

  const official = withEnv({ DEEP_ROON_PLAYLIST_EDIT: '1', DEEP_ROON_DEBUG: '1' }, () => captureRegistered(false));
  assert.deepEqual(new Set(official.map((t) => t.name)), OFFICIAL_TOOLS);
  assert.ok(!official.some((t) => t.name === 'roon_debug'));
});

test('parser backward compatibility: empty, all/off/false/0/no (Claude Desktop checkbox) and essentials variants', async () => {
  for (const [raw, legacy] of [
    [undefined, undefined],
    ['', undefined],
    ['   ', undefined],
    ['all', undefined],
    ['ALL', undefined],
    ['off', undefined],
    ['OFF', undefined],
    ['false', undefined],
    ['FALSE', undefined],
    ['0', undefined],
    ['no', undefined],
    ['NO', undefined],
    ['false', '1'],
  ] as const) {
    const f = parseToolFilter(raw, legacy);
    assert.equal(f.active, false, `expected inactive for (${String(raw)}, ${String(legacy)})`);
    assert.equal(f.mode, 'all');
    assert.deepEqual(f.warnings, []);
    for (const name of ALL_KNOWN_TOOLS) assert.equal(f.allow(name), true);
  }

  await withEnvAsync({ DEEP_ROON_PLAYLIST_EDIT: undefined, DEEP_ROON_DEBUG: undefined }, async () => {
    const allWithFalse = await inspectBuiltServer(true, 'false', 'off');
    assert.equal(allWithFalse.names.length, 72);
    assert.equal(allWithFalse.instructions, INSTRUCTIONS);
    assert.ok(!allWithFalse.instructions.includes('DEEP_ROON_TOOLS'));
  });

  for (const [raw, legacy] of [
    ['essentials', undefined],
    ['ESSENTIALS', undefined],
    ['true', undefined],
    ['1', undefined],
    ['yes', undefined],
    [undefined, '1'],
    ['', 'true'],
  ] as const) {
    const f = parseToolFilter(raw, legacy);
    assert.equal(f.active, true);
    assert.equal(f.mode, 'essentials');
    assert.deepEqual(f.warnings, []);
    const allowed = [...ALL_KNOWN_TOOLS].filter((n) => f.allow(n));
    assert.deepEqual(new Set(allowed), ESSENTIAL_TOOLS);
  }
});

test('parser Option A: positive groups, individual tools, roon_status always kept, case/whitespace/commas', () => {
  const curated = parseToolFilter('read,playback,roon_playlist_create,roon_playlist_add_tracks', undefined);
  assert.equal(curated.active, true);
  assert.equal(curated.mode, 'custom');
  assert.deepEqual(curated.warnings, []);
  for (const name of READ_TOOLS) assert.equal(curated.allow(name), true);
  for (const name of PLAYBACK) assert.equal(curated.allow(name), true);
  assert.equal(curated.allow('roon_playlist_create'), true);
  assert.equal(curated.allow('roon_playlist_add_tracks'), true);
  for (const blocked of ['roon_dsp_set', 'roon_favorite', 'roon_tag_delete', 'roon_playlist_remove_tracks']) {
    assert.equal(curated.allow(blocked), false);
  }

  const toolsOnly = parseToolFilter('roon_search,roon_album,roon_playlist_create', undefined);
  assert.deepEqual(toolsOnly.warnings, []);
  assert.deepEqual(
    new Set([...ALL_KNOWN_TOOLS].filter((n) => toolsOnly.allow(n))),
    new Set(['roon_status', 'roon_search', 'roon_album', 'roon_playlist_create']),
  );

  const plusLyrics = parseToolFilter('essentials,roon_lyrics', undefined);
  assert.equal(plusLyrics.mode, 'custom');
  assert.deepEqual(plusLyrics.warnings, []);
  assert.deepEqual(
    new Set([...ALL_KNOWN_TOOLS].filter((n) => plusLyrics.allow(n))),
    new Set([...ESSENTIAL_TOOLS, 'roon_lyrics']),
  );

  const messy = parseToolFilter(' READ , Playback , ROON_PLAYLIST_CREATE ', undefined);
  assert.deepEqual(messy.warnings, []);
  assert.equal(messy.allow('roon_search'), true);
  assert.equal(messy.allow('roon_play'), true);
  assert.equal(messy.allow('roon_playlist_create'), true);
  assert.equal(messy.allow('roon_dsp_set'), false);

  const extraCommas = parseToolFilter('read, ,playback,', undefined);
  assert.deepEqual(extraCommas.warnings, []);
  assert.deepEqual(
    new Set([...ALL_KNOWN_TOOLS].filter((n) => extraCommas.allow(n))),
    new Set([...READ_TOOLS, ...PLAYBACK]),
  );
});

test('parser fails closed on typos, unknown tokens, empty lists, and unsupported - exclusions while keeping roon_status', () => {
  for (const bad of [
    'esentials',
    'roon_playlist_creat',
    ',,,',
    '-',
    '-roon_device_reset',
    '-library-write',
  ]) {
    const f = parseToolFilter(bad, undefined);
    assert.equal(f.active, true);
    assert.ok(f.warnings.length > 0, `expected warning for "${bad}"`);
    const allowed = [...ALL_KNOWN_TOOLS].filter((n) => f.allow(n));
    assert.deepEqual(allowed, ['roon_status'], `expected only roon_status for "${bad}"`);
  }

  for (const partial of ['read,esentials', 'read,-roon_debug']) {
    const f = parseToolFilter(partial, undefined);
    assert.equal(f.active, true);
    assert.ok(f.warnings.length > 0, `expected warning for "${partial}"`);
    const allowed = [...ALL_KNOWN_TOOLS].filter((n) => f.allow(n));
    assert.deepEqual(new Set(allowed), READ_TOOLS, `expected READ_TOOLS for "${partial}"`);
  }
});

test('precedence and buildServer integration: safety flags always win over DEEP_ROON_TOOLS and roon_status stays registered', async () => {
  await withEnvAsync({ DEEP_ROON_PLAYLIST_EDIT: '1', DEEP_ROON_DEBUG: undefined }, async () => {
    const roLib = await inspectBuiltServer(true, 'read,playback,roon_playlist_create', 'library');
    assert.ok(!roLib.names.includes('roon_playlist_create'));
    assert.ok(roLib.names.includes('roon_play'));
    assert.ok(roLib.names.includes('roon_search'));
    assert.ok(filterWarnings(roLib.filter, { internal: true, readOnly: 'library', playlistEdit: true }).some((w) => w.includes('DEEP_ROON_READ_ONLY=library')));

    const roLibOnly = await inspectBuiltServer(true, 'read', 'library');
    assert.equal(roLibOnly.names.length, READ_TOOLS.size - 1);
    assert.ok(roLibOnly.instructions.includes('Read-only library (set by the user)'));
    assert.ok(roLibOnly.instructions.includes('DEEP_ROON_TOOLS'));
    assert.ok(!roLibOnly.instructions.includes('can play and control zones'));

    const roLibEssentials = await inspectBuiltServer(true, 'essentials', 'library');
    assert.ok(roLibEssentials.instructions.includes('Read-only library (set by the user)'));
    assert.ok(roLibEssentials.instructions.includes('can play and control zones'));
    assert.ok(roLibEssentials.instructions.includes('DEEP_ROON_TOOLS'));

    const roAll = await inspectBuiltServer(true, 'read,playback', 'all');
    assert.equal(roAll.names.length, READ_TOOLS.size - 1);
    for (const name of PLAYBACK) assert.ok(!roAll.names.includes(name));
    assert.ok(roAll.instructions.includes('Read-only (set by the user)'));

    const roAllPlaybackOnly = await inspectBuiltServer(true, 'playback', 'all');
    assert.deepEqual(roAllPlaybackOnly.names, ['roon_status']);

    const roAllCustom = await inspectBuiltServer(true, 'roon_search', 'all');
    assert.deepEqual(new Set(roAllCustom.names), new Set(['roon_status', 'roon_search']));
    assert.ok(roAllCustom.instructions.includes('Read-only (set by the user)'));
    assert.ok(roAllCustom.instructions.includes('DEEP_ROON_TOOLS'));
  });

  await withEnvAsync({ DEEP_ROON_PLAYLIST_EDIT: undefined, DEEP_ROON_DEBUG: undefined }, async () => {
    const noEdit = await inspectBuiltServer(true, 'read,roon_playlist_add_tracks', 'off');
    assert.ok(!noEdit.names.includes('roon_playlist_add_tracks'));
    assert.ok(filterWarnings(noEdit.filter, { internal: true, readOnly: 'off', playlistEdit: false }).some((w) => w.includes('DEEP_ROON_PLAYLIST_EDIT=1')));
  });

  await withEnvAsync({ DEEP_ROON_PLAYLIST_EDIT: '1', DEEP_ROON_DEBUG: undefined }, async () => {
    const curated = await inspectBuiltServer(true, 'read,playback,roon_playlist_create,roon_playlist_add_tracks', 'off');
    assert.equal(curated.names.length, 64);
    assert.ok(curated.names.includes('roon_playlist_create'));
    assert.ok(curated.names.includes('roon_playlist_add_tracks'));
    assert.ok(!curated.names.includes('roon_dsp_set'));
    assert.ok(!curated.names.includes('roon_playlist_remove_tracks'));
    assert.ok(curated.instructions.includes('DEEP_ROON_TOOLS'));

    const typo = await inspectBuiltServer(true, 'esentials', 'off');
    assert.deepEqual(typo.names, ['roon_status']);
    assert.ok(typo.instructions.includes('DEEP_ROON_TOOLS'));

    const officialSearch = await inspectBuiltServer(false, 'roon_search', 'off');
    assert.deepEqual(officialSearch.names, ['roon_status']);
    assert.ok(filterWarnings(officialSearch.filter, { internal: false, readOnly: 'off', playlistEdit: true }).some((w) => w.includes('DEEP_ROON_INTERNAL=off')));

    const officialRead = await inspectBuiltServer(false, 'read,roon_search', 'off');
    assert.deepEqual(new Set(officialRead.names), new Set(['roon_status', 'roon_zones', 'roon_now_playing', 'roon_cover']));
    assert.ok(filterWarnings(officialRead.filter, { internal: false, readOnly: 'off', playlistEdit: true }).some((w) => w.includes('DEEP_ROON_INTERNAL=off')));

    const debugWarn = filterWarnings(parseToolFilter('roon_status,roon_debug', undefined), {
      internal: true,
      readOnly: 'off',
      playlistEdit: true,
      debug: false,
    });
    assert.ok(debugWarn.some((w) => w.includes('DEEP_ROON_DEBUG=1')));

    const groupNoEdit = filterWarnings(parseToolFilter('read,playlist-write', undefined), {
      internal: true,
      readOnly: 'off',
      playlistEdit: false,
    });
    assert.ok(groupNoEdit.some((w) => w.includes('playlist-write') && w.includes('DEEP_ROON_PLAYLIST_EDIT=1')));

    const groupRoLib = filterWarnings(parseToolFilter('read,library-write', undefined), {
      internal: true,
      readOnly: 'library',
      playlistEdit: true,
    });
    assert.ok(groupRoLib.some((w) => w.includes('library-write') && w.includes('DEEP_ROON_READ_ONLY=library')));

    const groupRoAll = filterWarnings(parseToolFilter('read,playback', undefined), {
      internal: true,
      readOnly: 'all',
      playlistEdit: true,
    });
    assert.ok(groupRoAll.some((w) => w.includes('playback') && w.includes('DEEP_ROON_READ_ONLY=all')));

    const groupOfficial = filterWarnings(parseToolFilter('read,playlist-write', undefined), {
      internal: false,
      readOnly: 'off',
      playlistEdit: true,
    });
    assert.ok(groupOfficial.some((w) => w.includes('playlist-write') && w.includes('DEEP_ROON_INTERNAL=off')));

    const builtServer = buildServer(true, parseToolFilter('read', undefined), 'off');
    assert.equal(builtServer.registerTool, McpServer.prototype.registerTool);
  });
});

test('MCP tools/call rejects tools filtered out by DEEP_ROON_TOOLS', async () => {
  await withEnvAsync({ DEEP_ROON_PLAYLIST_EDIT: '1', DEEP_ROON_DEBUG: undefined }, async () => {
    const filter = parseToolFilter('read,playback,roon_playlist_create,roon_playlist_add_tracks', undefined);
    const server = buildServer(true, filter, 'off');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'tool-call-test', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const res = await client.callTool({ name: 'roon_dsp_set', arguments: { zone: 'x' } });
      assert.equal(res.isError, true);
      assert.match(JSON.stringify(res.content), /Tool roon_dsp_set not found/);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

test('an argument the tool does not have is refused by name, and nothing is run', async () => {
  await withEnvAsync({ DEEP_ROON_PLAYLIST_EDIT: '1', DEEP_ROON_DEBUG: '1' }, async () => {
    const server = buildServer(true, parseToolFilter(undefined, undefined), 'off');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'arguments-test', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      assert.equal(tools.length, ALL_KNOWN_TOOLS.size);
      for (const t of tools) {
        // The schema says so too, except for the tools without arguments: they ignore one.
        const names = Object.keys(t.inputSchema.properties ?? {});
        if (!names.length) { assert.notEqual(t.inputSchema.additionalProperties, false, t.name); continue; }
        assert.equal(t.inputSchema.additionalProperties, false, t.name);
        const res = await client.callTool({ name: t.name, arguments: { no_such: 1 } });
        assert.equal(res.isError, true, t.name);
        assert.ok(JSON.stringify(res.content).includes(`no argument \\"no_such\\"; it has: ${names.join(', ')}`), `${t.name}: ${JSON.stringify(res.content)}`);
      }
      const paging = await client.callTool({ name: 'roon_playlist', arguments: { key: 'aa', offset: 100 } });
      assert.match(JSON.stringify(paging.content), /no argument \\"offset\\"; it has: key, limit/);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

test('the fields older n8n versions send along pass, and the tool does not get them', async () => {
  const server = buildServer(true, parseToolFilter(undefined, undefined), 'off');
  const n8n = { sessionId: 's', action: 'sendMessage', chatInput: 'hi', toolCallId: 'call_1' };
  const tools = (server as unknown as { _registeredTools: Record<string, { inputSchema?: { safeParse(v: unknown): { success: boolean; data?: object; error?: unknown } } }> })._registeredTools;
  const parse = (name: string, args: object) => tools[name].inputSchema!.safeParse(args);

  const plain = parse('roon_playlist', { key: 'aa' });
  const withFields = parse('roon_playlist', { ...n8n, key: 'aa' });
  assert.equal(withFields.success, true, JSON.stringify(withFields.error));
  assert.deepEqual(withFields.data, plain.data);

  // Next to them, an unknown argument is still refused, and only that one is named.
  const mixed = parse('roon_playlist', { ...n8n, key: 'aa', offset: 100 });
  assert.equal(mixed.success, false);
  assert.match(JSON.stringify(mixed.error), /no argument \\+"offset\\+"; it has: key, limit/);

  // `action` is roon_control's own argument: there it is checked like any other.
  assert.equal(parse('roon_control', { zone: 'x', action: 'pause' }).success, true);
  assert.equal(parse('roon_control', { zone: 'x', action: 'sendMessage' }).success, false);
});
