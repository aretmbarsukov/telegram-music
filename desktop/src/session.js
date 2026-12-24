// The signed Telegram init data this computer signs in with. It is kept
// encrypted with the Windows account key (DPAPI) and never leaves the app
// except in requests to Luna's own server.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** The init data when it looks like Telegram's, else null. The server checks the signature. */
export function cleanInitData(value) {
  if (typeof value !== 'string' || value.length > 8_192 || !/^[\x21-\x7e]+$/.test(value)) return null;
  const fields = new URLSearchParams(value);
  if (!fields.get('hash') || !fields.get('auth_date')) return null;
  try {
    return JSON.parse(fields.get('user')).id ? value : null;
  } catch {
    return null;
  }
}

/** When Telegram signed it, in milliseconds. */
export const signedAt = initData => Number(new URLSearchParams(initData).get('auth_date')) * 1_000;
/** The Telegram id of its person. */
export const userOf = initData => JSON.parse(new URLSearchParams(initData).get('user')).id;

export function createSession({ file, safeStorage }) {
  let initData = null;
  return {
    get: () => initData,
    async load() {
      try {
        const { result } = await safeStorage.decryptStringAsync(await readFile(file));
        initData = cleanInitData(result);
      } catch {
        initData = null; // First start, or a file from another Windows account.
      }
      return initData;
    },
    async save(value) {
      initData = value;
      if (!await safeStorage.isAsyncEncryptionAvailable()) return; // Signed in until the app closes.
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, await safeStorage.encryptStringAsync(value));
    },
    async clear() {
      initData = null;
      await rm(file, { force: true });
    },
  };
}
