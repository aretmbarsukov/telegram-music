export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** ISO string for a stored unix-ms timestamp. */
export const iso = ms => (ms == null ? null : new Date(ms).toISOString());

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Row id: sortable time prefix + random tail. Not a secret, so Math.random is enough. */
export function newId() {
  let id = Date.now().toString(36);
  while (id.length < 24) id += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return id;
}

/** SQLite caps the variables of one statement, so big lists go in chunks. */
export function chunks(list, size) {
  const result = [];
  for (let index = 0; index < list.length; index += size) result.push(list.slice(index, index + size));
  return result;
}

/** UTF-8 bytes without relying on TextEncoder, which the runtime does not document. */
export function utf8(value) {
  const binary = unescape(encodeURIComponent(value));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

/** Convert the ISO-8601 durations returned by the YouTube Data API to seconds. */
export function isoDurationToSeconds(value) {
  if (!value) return -1;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) return -1;
  const [, days, hours, minutes, seconds] = match;
  if (!days && !hours && !minutes && !seconds) return -1;
  return Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
}
