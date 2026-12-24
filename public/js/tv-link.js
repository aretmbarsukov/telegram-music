// Signing in on a television. The TV shows a QR code with the public half of a
// one-time key; the bot opens the Mini App with it, and after the person
// confirms, the signed Telegram data goes to the TV through a public relay
// (ntfy.sh). The platform answers no request without Telegram's signature, so
// the TV cannot ask our own server for it. Only the TV has the private half:
// neither the relay nor somebody who took a picture of the screen can open
// the box.
// Telegram's signed data is good for about a day. The TV keeps its key, and
// each Luna that opens in Telegram or on the computer sends it newer data.

const encoder = new TextEncoder();
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };

const toBase64Url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const fromBase64Url = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
const toHex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const exportPoint = async key => new Uint8Array(await crypto.subtle.exportKey('raw', key));

/** Who signed data belongs to and when Telegram signed it, in Unix seconds. */
export function readSignature(initData) {
  const fields = new URLSearchParams(initData);
  let userId = null;
  try { userId = JSON.parse(fields.get('user')).id; } catch { /* No data yet. */ }
  return { userId, signedAt: Number(fields.get('auth_date')) || 0 };
}

/** The id of `?tv=<id>`, or null. */
export const readTvId = search => /^[\w-]{43}$/.exec(new URLSearchParams(search).get('tv') || '')?.[0] ?? null;

/** What both sides make of the id: the relay's `topic` and the `code` that people compare. */
export async function readLink(id) {
  const [topic, code] = await Promise.all(['topic', 'code'].map(async use => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(`luna-tv:${use}:${id}`)))));
  return { id, topic: `luna-tv-${toHex(topic.slice(0, 16))}`, code: String((code[0] * 65_536 + code[1] * 256 + code[2]) % 10_000).padStart(4, '0') };
}

/** On the television. The id is only the x of its key: a whole one is too long for Telegram's 64 characters of a start link. */
export async function createLink() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  return { ...await readLink(toBase64Url((await exportPoint(publicKey)).slice(1, 33))), privateKey };
}

/** The point of P-256 with this x. Either of the two will do: ECDH uses only the x of its result. */
function pointFrom(id) {
  const x = fromBase64Url(id);
  // BigInt() instead of literals: the page for old televisions is built from this file too.
  const p = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  const b = BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');
  const [zero, one, two, three, four] = [0, 1, 2, 3, 4].map(BigInt);
  const bigX = BigInt(`0x${toHex(x)}`);
  const square = (bigX * bigX * bigX - three * bigX + b) % p;
  let y = one;
  for (let base = square, power = (p + one) / four; power > zero; power /= two) {
    if (power % two === one) y = y * base % p;
    base = base * base % p;
  }
  const hex = y.toString(16).padStart(64, '0');
  // A wrong x has no y; importKey() refuses the point then.
  return Uint8Array.from([4, ...x, ...hex.match(/../g).map(byte => parseInt(byte, 16))]);
}

async function sharedKey(publicKey, privateKey, use) {
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256));
  const key = await crypto.subtle.digest('SHA-256', Uint8Array.from([...encoder.encode('luna-tv:key:'), ...secret]));
  return crypto.subtle.importKey('raw', key, 'AES-GCM', false, [use]);
}

/** On the phone: a box that only the television behind the link can open. */
export async function seal({ id }, data) {
  const own = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  const key = await sharedKey(await crypto.subtle.importKey('raw', pointFrom(id), CURVE, false, []), own.privateKey, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(data))));
  return [await exportPoint(own.publicKey), iv, box].map(toBase64Url).join('.');
}

/** The data of a box, or null when it is not for this television: anybody may write to a topic. */
export async function unseal({ privateKey }, text) {
  try {
    const [point, iv, box] = String(text).split('.').map(fromBase64Url);
    const key = await sharedKey(await crypto.subtle.importKey('raw', point, CURVE, false, []), privateKey, 'decrypt');
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, box)));
  } catch {
    return null;
  }
}
