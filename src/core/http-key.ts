// DEEP_ROON_KEY (1 Jan 2027): an optional key for Deep Roon over HTTP. With a key set, every request needs
// `Authorization: Bearer <key>`. Without one, all stays as it was. It keeps other people and devices on the home network
// out; it is not made for the internet, because HTTP sends the key readable.
import { createHash, timingSafeEqual } from 'crypto';

/** The key from the setting: undefined when there is none. Throws on one that can't work, so a mistake never leaves the
 *  server open. The message never holds the key itself. */
export function httpKey(raw = process.env.DEEP_ROON_KEY): string | undefined {
  if (!raw) return undefined;   // an empty setting, as in the README examples, is no key
  const key = raw.trim();
  if (!key) throw new Error('DEEP_ROON_KEY holds only spaces: give it a key, or leave it out');
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('DEEP_ROON_KEY can only hold plain letters, digits and signs, without spaces');
  return key;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Does this Authorization header carry the key? Compared in constant time, whatever the length. */
export function keyFits(header: string | undefined, key: string): boolean {
  const m = /^Bearer +(\S+) *$/i.exec(header ?? '');
  return !!m && timingSafeEqual(digest(m[1]), digest(key));
}

/** What to say at the start, if anything. */
export function keyWarning(key: string | undefined, loopback: boolean): string | undefined {
  if (!key) return loopback ? undefined : 'anyone on your network can use Deep Roon: set DEEP_ROON_KEY to ask for a key';
  return key.length < 16 ? 'DEEP_ROON_KEY is short: 16 characters or more is harder to guess' : undefined;
}
