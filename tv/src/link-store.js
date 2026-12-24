// Keeps the key of a signed-in television, so that newer data can reach it
// without a new QR code. In IndexedDB, because the private half of the key
// cannot be read out, only used, and localStorage takes nothing but text.

const NAME = 'link';

function request(mode, run) {
  return new Promise((resolve, reject) => {
    const opening = window.indexedDB.open('luna-tv', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(NAME);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction(NAME, mode);
      const asked = run(transaction.objectStore(NAME));
      transaction.oncomplete = () => { db.close(); resolve(asked.result || null); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

/** Without storage the television asks for the QR code each time its data gets too old. */
const orNull = promise => promise.catch(error => { console.warn('Television key', error); return null; });

export const loadLink = () => orNull(request('readonly', store => store.get(NAME)));
export const keepLink = link => orNull(request('readwrite', store => store.put(link, NAME)));
export const dropLink = () => orNull(request('readwrite', store => store.delete(NAME)));
