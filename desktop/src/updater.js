// Online updates. New versions are published as releases of the GitHub
// repository; the installed app downloads them by itself and installs them
// while Luna is not in use, so nobody has to download an installer again.
import updater from 'electron-updater';

const FIRST_CHECK = 5_000;
const CHECK_EVERY = 2 * 3_600_000;
const IDLE_CHECK = 30_000;

/** `isIdle()`: nothing plays and no window is open. `onReady(version)`: downloaded, waiting for a quiet moment. */
export function startUpdates({ isIdle, beforeInstall, onReady }) {
  const { autoUpdater } = updater;
  autoUpdater.logger = null;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let ready = null;

  const check = () => { if (!ready) autoUpdater.checkForUpdates().catch(() => { /* Offline: the next check will do. */ }); };
  const install = () => {
    if (!ready) return;
    beforeInstall();
    autoUpdater.quitAndInstall(true, true);
  };
  autoUpdater.on('error', error => console.error('Update failed:', error?.message));
  autoUpdater.on('update-downloaded', ({ version }) => {
    ready = version;
    if (isIdle()) install();
    else onReady(version);
  });
  setTimeout(check, FIRST_CHECK);
  setInterval(check, CHECK_EVERY);
  setInterval(() => { if (ready && isIdle()) install(); }, IDLE_CHECK);

  return { version: () => ready, install };
}
