// Signing in on a television. The TV shows a QR code with a one-time secret;
// the bot opens the Mini App with it, and after the person confirms, the
// signed Telegram data goes to the TV through a public relay (ntfy.sh). The
// platform answers no request without Telegram's signature, so the TV cannot
// ask our own server for it. The relay sees only a random name and AES-GCM
// ciphertext: name, key and the code to compare all come from the secret,
// which it never gets.

const encoder = new TextEncoder();

export const toBase64Url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const fromBase64Url = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));

const hash = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));

/** 16 random bytes: together with "tv_" they fit into Telegram's 64 characters of a start link. */
export const createSecret = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)));

/** The secret of `?tv=<secret>`, or null. */
export const readTvSecret = search => /^[\w-]{22}$/.exec(new URLSearchParams(search).get('tv') || '')?.[0] ?? null;

/** What both sides make of the secret: the relay's `topic`, the `key` and the `code` that people compare. */
export async function deriveLink(secret) {
  const [topic, key, code] = await Promise.all(['topic', 'key', 'code'].map(use => hash(`luna-tv:${use}:${secret}`)));
  return {
    topic: `luna-tv-${Array.from(topic.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('')}`,
    key: await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']),
    code: String((code[0] * 65_536 + code[1] * 256 + code[2]) % 10_000).padStart(4, '0'),
  };
}

export async function seal({ key }, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(data))));
  return `${toBase64Url(iv)}.${toBase64Url(box)}`;
}

/** The data of a box, or null when it was not made with this key: anybody may write to a topic. */
export async function unseal({ key }, text) {
  try {
    const [iv, box] = String(text).split('.').map(fromBase64Url);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, box)));
  } catch {
    return null;
  }
}
