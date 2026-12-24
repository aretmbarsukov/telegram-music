import { cache, fetch } from 'sdk';

// Published by .github/workflows/desktop.yml; desktop/README.md says how to release.
const RELEASES = 'https://github.com/aretmbarsukov/telegram-music/releases/latest';
const KEY = 'pc-app:url';

/** Link to the newest Luna for Windows installer; the releases page when GitHub does not answer. */
export async function getPcAppUrl() {
  const saved = await cache.get(KEY);
  if (saved) return saved;
  try {
    // The same file tells installed copies about updates.
    const response = await fetch(`${RELEASES}/download/latest.yml`);
    const file = response.ok && /^path: (Luna-Setup-[\d.]+\.exe)\s*$/m.exec(await response.text())?.[1];
    if (!file) throw new Error(`No installer in latest.yml (${response.status})`);
    const url = `${RELEASES}/download/${file}`;
    await cache.set(KEY, url, { ttl: 600 });
    return url;
  } catch (error) {
    console.error('Luna for Windows link', error?.message);
    return RELEASES;
  }
}
