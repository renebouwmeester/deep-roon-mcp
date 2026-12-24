import type { ReadOnly } from './readonly';
import { PLAYLIST_WRITES } from '../tools/playlist-edit';

// Explicit built-in tool groups (0.5.x): every registered tool belongs to exactly one of READ_TOOLS, PLAYBACK,
// or LIBRARY_WRITES so newly added tools can never silently fail open into `read`.
export const READ_TOOLS: ReadonlySet<string> = new Set([
  'roon_status', 'roon_debug',
  'roon_search', 'roon_new', 'roon_genres', 'roon_album', 'roon_track_files', 'roon_review', 'roon_bio', 'roon_artist',
  'roon_zones', 'roon_waveform', 'roon_lyrics', 'roon_now_playing', 'roon_radio', 'roon_history', 'roon_top', 'roon_profiles',
  'roon_queue', 'roon_cover',
  'roon_library', 'roon_focus', 'roon_library_check', 'roon_tracks', 'roon_artists', 'roon_works', 'roon_work',
  'roon_daily_picks', 'roon_mix', 'roon_new_for_you', 'roon_mixes',
  'roon_playlists', 'roon_tidal_playlists', 'roon_playlist', 'roon_playlist_snapshot',
  'roon_favorites', 'roon_listen_later', 'roon_tags', 'roon_album_tags',
  'roon_versions', 'roon_similar', 'roon_signal_path', 'roon_dsp', 'roon_devices',
]);

/** With DEEP_ROON_READ_ONLY=all also everything that plays, queues or switches a zone: Deep Roon only looks. */
export const PLAYBACK: ReadonlySet<string> = new Set([
  'roon_device_reset', 'roon_play', 'roon_play_tracks', 'roon_play_radio', 'roon_play_mix', 'roon_play_playlist',
  'roon_control', 'roon_seek', 'roon_volume', 'roon_settings',
  'roon_queue_jump', 'roon_queue_remove', 'roon_queue_move', 'roon_queue_clear',
  'roon_transfer', 'roon_group', 'roon_ungroup', 'roon_sleep', 'roon_standby',
]);

export const PLAYLIST_WRITE_TOOLS: ReadonlySet<string> = new Set(['roon_playlist_create', ...PLAYLIST_WRITES]);

/** The tools that write into the Core's library or settings through the internal protocol (0.5.0): left out with
 *  DEEP_ROON_READ_ONLY. Playback (a queue, a volume, a zone's state) passes; the library, playlists and DSP don't change. */
export const LIBRARY_WRITES: ReadonlySet<string> = new Set([
  ...PLAYLIST_WRITE_TOOLS,
  'roon_favorite', 'roon_radio_favorite', 'roon_listen_later_set', 'roon_library_add',
  'roon_dsp_set', 'roon_tag_albums', 'roon_tag_delete', 'roon_album_flags', 'roon_rescan',
]);

export const ESSENTIAL_TOOLS: ReadonlySet<string> = new Set([
  'roon_status', 'roon_search', 'roon_album', 'roon_review', 'roon_bio', 'roon_artist',
  'roon_zones', 'roon_now_playing', 'roon_play', 'roon_play_tracks', 'roon_control', 'roon_volume',
  'roon_queue', 'roon_playlists', 'roon_play_playlist', 'roon_daily_picks', 'roon_top',
]);

export const OFFICIAL_TOOLS: ReadonlySet<string> = new Set([
  'roon_status', 'roon_zones', 'roon_now_playing',
  'roon_control', 'roon_seek', 'roon_volume', 'roon_settings',
  'roon_transfer', 'roon_group', 'roon_ungroup', 'roon_standby', 'roon_cover',
]);

export const ALL_KNOWN_TOOLS: ReadonlySet<string> = new Set([
  ...READ_TOOLS,
  ...PLAYBACK,
  ...LIBRARY_WRITES,
]);

export const TOOL_GROUPS: Readonly<Record<string, ReadonlySet<string>>> = {
  essentials: ESSENTIAL_TOOLS,
  read: READ_TOOLS,
  playback: PLAYBACK,
  'playlist-write': PLAYLIST_WRITE_TOOLS,
  'library-write': LIBRARY_WRITES,
};

export interface ToolFilter {
  active: boolean;
  mode: 'all' | 'essentials' | 'custom';
  spec: string;
  allow(name: string): boolean;
  warnings: string[];
  explicitIncludes: ReadonlySet<string>;
  explicitGroups: ReadonlySet<string>;
}

const PASS_ALL: ToolFilter = {
  active: false,
  mode: 'all',
  spec: '',
  allow: () => true,
  warnings: [],
  explicitIncludes: new Set(),
  explicitGroups: new Set(),
};

/** Parse `DEEP_ROON_TOOLS` (with `DEEP_ROON_ESSENTIALS` fallback). Fails closed on unknown tokens while always keeping `roon_status`. */
export function parseToolFilter(
  raw = process.env.DEEP_ROON_TOOLS,
  legacyEssentials = process.env.DEEP_ROON_ESSENTIALS,
): ToolFilter {
  const rawTrimmed = (raw ?? '').trim();
  const legacyTrimmed = (legacyEssentials ?? '').trim();
  const effective = rawTrimmed || (/^(essentials|true|1|yes)$/i.test(legacyTrimmed) ? 'essentials' : '');
  if (!effective || /^(off|false|0|no|all)$/i.test(effective)) return PASS_ALL;

  const normalized = /^(true|1|yes)$/i.test(effective) ? 'essentials' : effective;
  const parts = normalized.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0) {
    return {
      active: true,
      mode: 'custom',
      spec: rawTrimmed,
      allow: (name) => name === 'roon_status',
      warnings: [`DEEP_ROON_TOOLS="${rawTrimmed}" contains no valid tokens; exposing only roon_status`],
      explicitIncludes: new Set(),
      explicitGroups: new Set(),
    };
  }

  const warnings: string[] = [];
  const included = new Set<string>();
  const explicitIncludes = new Set<string>();
  const explicitGroups = new Set<string>();

  for (const token of parts) {
    if (token.startsWith('-')) {
      warnings.push(`unknown token "${token}" in DEEP_ROON_TOOLS (exclusions are not supported)`);
      continue;
    }
    if (token.startsWith('roon_')) {
      if (!ALL_KNOWN_TOOLS.has(token)) {
        warnings.push(`unknown tool "${token}" in DEEP_ROON_TOOLS`);
      } else {
        included.add(token);
        explicitIncludes.add(token);
      }
      continue;
    }
    const group = Object.prototype.hasOwnProperty.call(TOOL_GROUPS, token) ? TOOL_GROUPS[token] : undefined;
    if (!group) {
      warnings.push(`unknown tool group "${token}" in DEEP_ROON_TOOLS (known groups: ${Object.keys(TOOL_GROUPS).join(', ')})`);
    } else {
      explicitGroups.add(token);
      for (const name of group) included.add(name);
    }
  }

  if (included.size === 0) {
    warnings.push(`DEEP_ROON_TOOLS="${rawTrimmed}" matched no valid tools; exposing only roon_status`);
  }
  included.add('roon_status');

  const isEssentials = parts.length === 1 && parts[0] === 'essentials' && warnings.length === 0;
  return {
    active: true,
    mode: isEssentials ? 'essentials' : 'custom',
    spec: parts.join(','),
    allow: (name: string) => included.has(name),
    warnings,
    explicitIncludes,
    explicitGroups,
  };
}

/** Collect parser warnings plus conflicts between explicit tool entries in `DEEP_ROON_TOOLS` and other safety flags. */
export function filterWarnings(
  filter: ToolFilter,
  opts: { internal: boolean; readOnly: ReadOnly; playlistEdit: boolean; debug?: boolean },
): string[] {
  const out = [...filter.warnings];
  for (const name of filter.explicitIncludes) {
    if (opts.readOnly !== 'off' && LIBRARY_WRITES.has(name)) {
      out.push(`"${name}" in DEEP_ROON_TOOLS is blocked by DEEP_ROON_READ_ONLY=${opts.readOnly}`);
    } else if (opts.readOnly === 'all' && PLAYBACK.has(name)) {
      out.push(`"${name}" in DEEP_ROON_TOOLS is blocked by DEEP_ROON_READ_ONLY=all`);
    } else if (!opts.internal && !OFFICIAL_TOOLS.has(name)) {
      out.push(`"${name}" in DEEP_ROON_TOOLS requires Roon's internal protocol (DEEP_ROON_INTERNAL=off)`);
    } else if (PLAYLIST_WRITES.includes(name) && !opts.playlistEdit) {
      out.push(`"${name}" in DEEP_ROON_TOOLS requires DEEP_ROON_PLAYLIST_EDIT=1`);
    } else if (name === 'roon_debug' && !opts.debug) {
      out.push('"roon_debug" in DEEP_ROON_TOOLS requires DEEP_ROON_DEBUG=1');
    }
  }
  for (const group of filter.explicitGroups) {
    if (group === 'library-write' || group === 'playlist-write') {
      if (opts.readOnly !== 'off') {
        out.push(`group "${group}" in DEEP_ROON_TOOLS is blocked by DEEP_ROON_READ_ONLY=${opts.readOnly}`);
      } else if (!opts.internal) {
        out.push(`group "${group}" in DEEP_ROON_TOOLS requires Roon's internal protocol (DEEP_ROON_INTERNAL=off)`);
      } else if (group === 'playlist-write' && !opts.playlistEdit) {
        out.push('group "playlist-write" in DEEP_ROON_TOOLS only includes roon_playlist_create without DEEP_ROON_PLAYLIST_EDIT=1');
      }
    } else if (group === 'playback' && opts.readOnly === 'all') {
      out.push('group "playback" in DEEP_ROON_TOOLS is blocked by DEEP_ROON_READ_ONLY=all');
    }
  }
  return out;
}
