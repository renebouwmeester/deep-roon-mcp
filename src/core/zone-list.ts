// The zones as the extension API tells them: first all of them, then the changes. Kept apart from the connection
// (official.ts), so the tests can play Roon's messages.
import type { OfficialZone } from './official';

interface Change {
  zones_added?: OfficialZone[]; zones_changed?: OfficialZone[]; zones_removed?: string[];
  zones_seek_changed?: { zone_id: string; seek_position?: number }[];
}

/** Takes in a "Changed" message. Returns the zones that were added without what they play. Roon often announces a zone
 *  that comes back too early: "stopped", without now_playing, and sends no correction when it knows better. The queue was
 *  there, paused, while roon_now_playing said "stopped" (29 Dec 2026). So those are asked for once more, see fillIn. */
export function takeChange(zones: Map<string, OfficialZone>, data: Change): string[] {
  for (const z of data.zones_added ?? []) zones.set(z.zone_id, z);
  for (const z of data.zones_changed ?? []) zones.set(z.zone_id, z);
  for (const id of data.zones_removed ?? []) zones.delete(id);
  for (const s of data.zones_seek_changed ?? []) { const z = zones.get(s.zone_id); if (z?.now_playing) z.now_playing.seek_position = s.seek_position; }
  return (data.zones_added ?? []).map((z) => z.zone_id).filter((id) => zones.has(id) && !zones.get(id)!.now_playing);
}

/** The answer of get_zones, for the zones that were asked for; one that left in the meantime stays away. */
export function fillIn(zones: Map<string, OfficialZone>, ids: string[], fresh: OfficialZone[] = []): void {
  for (const z of fresh) if (ids.includes(z.zone_id) && zones.has(z.zone_id)) zones.set(z.zone_id, z);
}
