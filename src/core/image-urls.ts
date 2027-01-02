// Where the covers are. Roon has two kinds of image keys on the same port, not interchangeable: the official API's (32+
// hex, from the zone feed) at /api/image/<key>, and the internal library's (e.g. "doicaaaa") at /image/<key>.jpg.
//
// From 0.4.8 every `image` had its own `image_url` beside it (a forum tester: "how would I render the artwork from the
// Deep Roon image reference?"). Weighed on 2 Jan 2027: a fifth of every list, repeating the key that was already there,
// and an assistant reads it all. So a list now says it once, as `image_url_template`; the few official keys (what plays
// in the zones) keep their own. DEEP_ROON_IMAGE_URLS=1 puts an `image_url` beside every key again, for a client built on it.
export const allImageUrls = (raw = process.env.DEEP_ROON_IMAGE_URLS): boolean => /^(1|true|on|yes)$/i.test(raw?.trim() ?? '');

const official = (k: string) => /^[0-9a-f]{32,}$/.test(k);

/** The answer with the covers' addresses. `base` is the Core's web address, e.g. http://192.168.1.10:9330. An `image_url`
 *  or `image_urls` that is already there (a radio logo, TIDAL's playlist covers) stays. */
export function withImageUrls(answer: unknown, base: string, all = allImageUrls()): unknown {
  let template = false;
  const url = (k: string) => (official(k) ? `${base}/api/image/${k}?scale=fit&width=600&height=600` : `${base}/image/${k}.jpg`);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = walk(x);
    const own = (k: string) => { if (all || official(k)) return true; template = true; return false; };
    if (typeof o.image === 'string' && o.image && o.image_url === undefined && own(o.image)) o.image_url = url(o.image);
    if (Array.isArray(o.images) && o.image_urls === undefined) {
      const keys = (o.images as unknown[]).filter((k): k is string => typeof k === 'string' && k !== '');
      if (keys.length && keys.map(own).every(Boolean)) o.image_urls = keys.map(url);
    }
    return o;
  };
  const out = walk(answer);
  if (!template) return out;
  // An answer that is a bare list has no place for the template: then every row keeps its own.
  return out && typeof out === 'object' && !Array.isArray(out) ? { ...out, image_url_template: `${base}/image/{image}.jpg` } : withImageUrls(answer, base, true);
}
