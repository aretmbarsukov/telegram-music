// The standalone /web PWA was removed on 2026-12-12. Browsers that installed
// it still have this worker registered at scope "/", so this version clears
// its caches and unregisters itself instead of intercepting the Mini App.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(key => caches.delete(key)));
    await self.registration.unregister();
  })());
});
