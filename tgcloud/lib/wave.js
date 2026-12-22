import { artistKey, normalizeText, titleKeywords, trackWeight } from './recommendations.js';

/**
 * My Vibe, the endless stream: which seeds to look at and which tracks play
 * next. The stream is rebuilt after every track, so a like, a skip or a dislike
 * changes what comes right after it. Pure: lib/my-vibe.js loads the data.
 */

/** The listener's settings. A missing or unknown value means "anything". */
export const SETTINGS = {
  activity: ['wake', 'road', 'work', 'workout', 'sleep'],
  character: ['favorite', 'unfamiliar', 'popular'],
  mood: ['energetic', 'happy', 'calm', 'sad'],
  language: ['uk', 'ru', 'foreign', 'instrumental'],
};

export function cleanSettings(input) {
  return Object.fromEntries(Object.entries(SETTINGS).map(([name, options]) => [name, options.includes(input?.[name]) ? input[name] : null]));
}

// ---------- seeds ----------

const WORDS = {
  en: {
    wake: 'morning', road: 'road trip', work: 'focus', workout: 'workout', sleep: 'sleep',
    energetic: 'energetic', happy: 'happy', calm: 'calm', sad: 'sad',
  },
  uk: {
    wake: 'ранкові', road: 'в дорогу', work: 'для роботи', workout: 'для тренування', sleep: 'для сну',
    energetic: 'енергійні', happy: 'веселі', calm: 'спокійні', sad: 'сумні',
  },
  ru: {
    wake: 'утренние', road: 'в дорогу', work: 'для работы', workout: 'для тренировки', sleep: 'для сна',
    energetic: 'энергичные', happy: 'весёлые', calm: 'спокойные', sad: 'грустные',
  },
};
const NOUN = { uk: 'українські пісні', ru: 'русские песни', instrumental: 'instrumental music' };

/** The search behind the chosen activity, mood and language, or null when none is chosen. */
export function topicSeed({ activity, mood, language }) {
  if (!activity && !mood && !language) return null;
  const words = WORDS[language] ?? WORDS.en;
  const query = [words[mood], NOUN[language] ?? 'songs', words[activity]].filter(Boolean).join(' ');
  return { sourceKey: `topic:${normalizeText(query)}`, kind: 'topic', query, weight: 1 };
}

/** Tracks similar to a video. `label` names it in the reason shown to the listener. */
export function similarSeed(track, weight = 1) {
  return { sourceKey: `similar:${track.videoId}`, kind: 'similar', videoId: track.videoId, label: track.title ?? '', weight };
}

function hash(text) {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  return (value >>> 0) / 2 ** 32;
}

/** A weighted choice of loved tracks to start from: stable within a day, new every day. */
export function dailyAnchors(tasteTracks, day, count = 4) {
  return tasteTracks
    .filter(track => track.title && trackWeight(track) > 0)
    .map(track => ({ track, order: hash(`${day}:${track.videoId}`) ** (1 / trackWeight(track)) }))
    .sort((a, b) => b.order - a.order)
    .slice(0, count)
    .map(({ track }) => track);
}

// ---------- language ----------

const INSTRUMENTAL = /\b(?:instrumental|no vocals?|piano cover|guitar cover)\b|інструментал|инструментал|без слів|без слов/iu;

/**
 * Whether a track fits the language, judged by the letters of its title.
 * `origin` settles unclear titles: 'topic' for a result of the search in that
 * language, 'similar' for a track similar to such a result.
 */
export function fitsLanguage(track, language, origin = null) {
  if (!language) return true;
  const text = `${track.title ?? ''} ${track.channel ?? ''}`;
  if (language === 'instrumental') return Boolean(origin) || INSTRUMENTAL.test(text);
  const cyrillic = /\p{Script=Cyrillic}/u.test(text);
  const ukrainian = /[іїєґ]/iu.test(text);
  const russian = /[ыэъё]/iu.test(text);
  if (language === 'foreign') return !cyrillic;
  const [own, other] = language === 'uk' ? [ukrainian, russian] : [russian, ukrainian];
  return own || (!other && (origin === 'topic' || (origin === 'similar' && cyrillic)));
}

// ---------- the next tracks ----------

/** Every fourth track is one the listener already loves, the rest are discoveries. */
const FAMILIAR_EVERY = 4;
const ARTIST_GAP = 25;
const TRACK_GAP = 100;
/** An artist played more often than this is not "unfamiliar" any more. */
const KNOWN_ARTIST_PLAYS = 5;

const originOf = seed => (seed.kind === 'topic' ? 'topic' : seed.topic ? 'similar' : null);
const popularity = views => Math.min(1, Math.max(0, (Math.log10(Math.max(1, views ?? 0)) - 4) / 5));
const cap = (value, max) => Math.min(max, Math.max(-max, value));

/** Seeds whose tracks were skipped in this session fade, seeds of liked ones grow. */
function sessionSeedWeights(candidates, session, taste) {
  const factors = new Map();
  for (const candidate of candidates) {
    if (!session.has(candidate.youtubeVideoId)) continue;
    const signal = taste.get(candidate.youtubeVideoId);
    const factor = signal?.disliked ? 0.5 : signal?.liked ? 1.3 : signal?.skips ? 0.7 : 1;
    factors.set(candidate.sourceKey, (factors.get(candidate.sourceKey) ?? 1) * factor);
  }
  return factors;
}

function reasonFor(entry, profile) {
  if (entry.familiar) return entry.taste.liked ? 'З улюбленого' : 'З твоєї музики';
  if (entry.seed?.kind === 'topic') return 'Під твої налаштування';
  if (entry.seed?.kind === 'similar' && entry.seed.label) return `Схоже на «${entry.seed.label.slice(0, 80)}»`;
  const artist = profile.artists.find(feature => feature.key === entry.artist);
  if (artist) return `Бо ти слухаєш ${artist.label}`;
  return entry.seed?.kind === 'trending' ? 'Популярне зараз' : 'Нове для тебе';
}

/**
 * The scored pool.
 *
 * candidates: rows of the seeds (see toCandidate in lib/my-vibe.js)
 * tasteTracks: everything the listener liked, saved, finished, skipped or disliked
 * history: [{ videoId, title, channel, plays }], the last played first
 * session: video ids already played in this run, oldest first
 * strict: only tracks of the seeds fit (a mood, an activity or a start track is
 *   chosen, and nothing says whether a track from the library matches it)
 */
export function buildPool({ candidates, seeds, tasteTracks, profile, history, session, settings, strict, random = Math.random }) {
  const taste = new Map(tasteTracks.map(track => [track.videoId, track]));
  const played = new Set(session);
  const factors = sessionSeedWeights(candidates, played, taste);
  const seedByKey = new Map(seeds.map(seed => [seed.sourceKey, seed]));
  const plays = new Map();
  for (const track of history) plays.set(artistKey(track), (plays.get(artistKey(track)) ?? 0) + track.plays);
  const heard = new Set(history.map(track => track.videoId));
  const isFamiliar = track => Boolean(track && (track.liked || track.inPlaylist || track.finishes >= 2));

  const pool = new Map();
  for (const candidate of candidates) {
    const seed = seedByKey.get(candidate.sourceKey);
    if (!seed) continue;
    const value = seed.weight * (factors.get(candidate.sourceKey) ?? 1) * (1 - Math.min(candidate.position, 49) / 100);
    const entry = pool.get(candidate.youtubeVideoId);
    if (entry) {
      // Several seeds agree on the track.
      if (value > entry.base) Object.assign(entry, { base: value, seed });
      entry.agree += 0.2;
      if (entry.origin !== 'topic') entry.origin = originOf(seed) ?? entry.origin;
      continue;
    }
    pool.set(candidate.youtubeVideoId, {
      track: {
        videoId: candidate.youtubeVideoId, title: candidate.title, channel: candidate.artist, channelId: candidate.channelId,
        thumbnail: candidate.thumbnailUrl, duration: candidate.duration, views: candidate.views,
      },
      seed, base: value, agree: 0, origin: originOf(seed),
    });
  }
  if (!strict || settings.character === 'favorite') {
    for (const track of tasteTracks) {
      if (!isFamiliar(track) || !track.title || !track.available || pool.has(track.videoId)) continue;
      pool.set(track.videoId, { track, seed: null, base: 0.3, agree: 0, origin: null });
    }
  }

  const entries = [];
  for (const entry of pool.values()) {
    const { track } = entry;
    entry.taste = taste.get(track.videoId);
    entry.artist = artistKey(track);
    entry.familiar = isFamiliar(entry.taste);
    if (entry.taste?.disliked || profile.blockedArtists.has(entry.artist)) continue;
    if (!fitsLanguage(track, settings.language, entry.origin)) continue;
    if (settings.character === 'favorite' && !entry.familiar) continue;
    if (settings.character === 'unfamiliar' && (entry.familiar || heard.has(track.videoId) || (plays.get(entry.artist) ?? 0) > KNOWN_ARTIST_PLAYS)) continue;

    let keywords = 0;
    for (const token of titleKeywords(track.title, [entry.artist])) keywords += profile.keywordAffinity.get(token) ?? 0;
    entry.score = entry.base + entry.agree
      + 1.2 * (profile.artistAffinity.get(entry.artist) ?? 0)
      + 0.5 * (profile.channelAffinity.get(track.channelId) ?? 0)
      + 0.3 * cap(keywords, 2)
      + (entry.familiar ? 0.2 * cap(trackWeight(entry.taste), 5) : 0)
      + (settings.character === 'popular' ? 3 : settings.character === 'unfamiliar' ? 0 : 0.3) * popularity(track.views)
      + 0.4 * random();
    entry.skipped = (entry.taste?.skips ?? 0) > (entry.taste?.finishes ?? 0) && !entry.taste.liked;
    entry.reason = reasonFor(entry, profile);
    entries.push(entry);
  }
  return entries.sort((a, b) => b.score - a.score);
}

/** The artists played last, the latest first. */
function recentArtists(pool, history, session) {
  const known = new Map([...pool.map(entry => [entry.track.videoId, entry.artist]), ...history.map(track => [track.videoId, artistKey(track)])]);
  const videos = [...new Set([...[...session].reverse(), ...history.map(track => track.videoId)])];
  return videos.map(id => known.get(id)).filter(Boolean).slice(0, ARTIST_GAP);
}

/** Artists that could play right now without repeating anything: is the pool rich enough? */
export function freshArtists(pool, history, session) {
  const recent = new Set([...session, ...history.slice(0, TRACK_GAP).map(track => track.videoId)]);
  const artists = new Set(recentArtists(pool, history, session));
  return new Set(pool.filter(entry => !recent.has(entry.track.videoId) && !entry.skipped && !artists.has(entry.artist)).map(entry => entry.artist)).size;
}

/**
 * The next `limit` tracks. The rules (no repeats, 25 tracks between two of the
 * same artist) are loosened step by step, so the stream never stops while the
 * pool has anything the listener did not dislike.
 */
export function pickNext(pool, { history, session, settings, limit }) {
  const artists = recentArtists(pool, history, session);
  const recentVideos = new Set(history.slice(0, TRACK_GAP).map(track => track.videoId));
  const played = new Set(session);
  const order = [...session];
  const picked = [];
  const repeatGap = Math.min(10, pool.length - 1);
  const levels = [
    { gap: ARTIST_GAP, allows: entry => !played.has(entry.track.videoId) && !recentVideos.has(entry.track.videoId) && !entry.skipped },
    { gap: 5, allows: entry => !played.has(entry.track.videoId) && !recentVideos.has(entry.track.videoId) && !entry.skipped },
    { gap: 1, allows: entry => !played.has(entry.track.videoId) && !entry.skipped },
    { gap: 0, allows: entry => !order.slice(Math.max(0, order.length - repeatGap)).includes(entry.track.videoId) },
  ];

  while (picked.length < limit) {
    const wantFamiliar = !settings.character && (session.length + picked.length) % FAMILIAR_EVERY === FAMILIAR_EVERY - 1;
    let choice;
    for (const { gap, allows } of levels) {
      const near = new Set(artists.slice(0, gap));
      const fitting = pool.filter(entry => allows(entry) && !picked.includes(entry) && !(entry.artist && near.has(entry.artist)));
      choice = (settings.character ? null : fitting.find(entry => entry.familiar === wantFamiliar)) ?? fitting[0];
      if (choice) break;
    }
    if (!choice) break;
    picked.push(choice);
    played.add(choice.track.videoId);
    order.push(choice.track.videoId);
    artists.unshift(choice.artist);
  }
  return picked.map(({ track, reason, familiar }) => ({
    videoId: track.videoId,
    title: track.title,
    channel: track.channel ?? null,
    channelId: track.channelId ?? null,
    thumbnail: track.thumbnail ?? null,
    duration: track.duration ?? null,
    availability: 'AVAILABLE',
    familiar,
    reason,
  }));
}
