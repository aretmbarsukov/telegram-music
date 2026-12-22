import { kv } from 'sdk';

export const YOUTUBE_DAILY_QUOTA_LIMIT = 9_000; // of the default 10,000 units per day
export const RECOMMENDATIONS_TTL_MS = 7 * 24 * 3_600_000;
export const RECOMMENDATIONS_REGION = 'UA';

// The platform has no environment variables, so the two values that must not be
// in the repository live in `kv`. tasks/setup.js writes them.
const KEYS = { appOrigin: 'config:appOrigin', youtubeApiKey: 'config:youtubeApiKey' };

/** The Mini App address, e.g. "https://app123.tgcloud.ai", or null before setup. */
export const getAppOrigin = () => kv.get(KEYS.appOrigin);
export const getYouTubeApiKey = () => kv.get(KEYS.youtubeApiKey);

export async function saveConfig(values) {
  for (const [name, key] of Object.entries(KEYS)) {
    if (values[name]) await kv.set(key, values[name]);
  }
}
