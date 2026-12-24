import { describeTrack } from './listening.js';
import { FITS, LIKELY, MOOD_OF } from './moods.js';
import { isFamiliar, KNOWN, RARE_VIEWS, searchLanguage, trackWeight } from './recommendations.js';
import { artistKeys, isHolidaySong, isReissue, isSong, nameParts, scriptOf, seasonOf, songKey, songKeysOf, versionOf } from './songs.js';
import { isSpanish } from './spanish.js';
import { DAY } from './util.js';

/**
 * My Vibe, the endless stream: which seeds to look at and which tracks play
 * next. The stream is rebuilt after every track, so a like, a skip or a dislike
 * changes what comes right after it. Pure: lib/my-vibe.js brings the data.
 */

/** The listener's settings. A missing or unknown value means "anything". */
export const SETTINGS = {
  activity: ['wake', 'road', 'work', 'workout', 'sleep'],
  character: ['favorite', 'unfamiliar', 'popular'],
  mood: ['energetic', 'happy', 'calm', 'sad'],
  language: ['uk', 'ru', 'es', 'foreign', 'instrumental'],
};

export function cleanSettings(input) {
  return Object.fromEntries(Object.entries(SETTINGS).map(([name, options]) => [name, options.includes(input?.[name]) ? input[name] : null]));
}

/** 0 for up to 10 thousand views, 1 for a billion. */
const popularity = views => Math.min(1, Math.max(0, (Math.log10(Math.max(1, views ?? 0)) - 4) / 5));

const fromCandidate = candidate => ({
  videoId: candidate.youtubeVideoId, title: candidate.title, channel: candidate.artist, channelId: candidate.channelId,
  thumbnail: candidate.thumbnailUrl, duration: candidate.duration, views: candidate.views, genres: candidate.genres,
  language: candidate.language, published: candidate.published,
});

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
  es: {
    wake: 'para despertar', road: 'para viajar', work: 'para trabajar', workout: 'para entrenar', sleep: 'para dormir',
    energetic: 'energéticas', happy: 'alegres', calm: 'tranquilas', sad: 'tristes',
  },
};
const NOUNS = {
  en: { any: 'songs', Hip_hop_music: 'rap songs', Rock_music: 'rock songs', Electronic_music: 'electronic music' },
  uk: { any: 'українські пісні', Hip_hop_music: 'український реп', Rock_music: 'український рок', Electronic_music: 'український електропоп' },
  ru: { any: 'русские песни', Hip_hop_music: 'русский рэп', Rock_music: 'русский рок', Electronic_music: 'русский электропоп' },
  es: { any: 'canciones', Hip_hop_music: 'rap', Rock_music: 'rock', Electronic_music: 'electrónica' },
};
/** "спокойные" (песни) -> "спокойный" (рэп), "спокійні" -> "спокійний", "tristes" -> "triste"; other words stay. */
const singular = word => word?.replace(/е$/u, 'й').replace(/і$/u, 'ий').replace(/as$/, 'o').replace(/es$/, 'e');

/** The genre at least 40 % of the loved tracks share, or 'any'. */
const mainGenre = genres => Object.keys(genres ?? {}).find(genre => genres[genre] >= 0.4 && NOUNS.en[genre]) ?? 'any';

/**
 * The searches behind the chosen activity, mood and language, in the
 * listener's own language, always among all songs and in the listener's genre.
 * Mood and activity are searched one after the other: a query with both finds
 * next to nothing. Then, for when YouTube finds too little, longer songs.
 */
export function topicTiers({ activity, mood, language }, profile, genres) {
  if (!activity && !mood && !language) return [];
  const spoken = searchLanguage(profile, language);
  const words = WORDS[spoken];
  const genre = language === 'instrumental' ? 'any' : mainGenre(genres);
  const noun = name => (language === 'instrumental' ? 'instrumental music' : NOUNS[spoken][name]);
  const seed = (parts, weight, short = true) => {
    const query = parts.filter(Boolean).join(' ');
    return { sourceKey: `mood:${short ? 'short:' : ''}${query}`, kind: 'topic', query, short, language: spoken, weight };
  };
  // In Spanish every word follows the noun.
  const phrase = (before, name, after) => (spoken === 'es' ? [noun(name), before, after, 'en español'] : [before, noun(name), after]);
  const pair = (before, after, weight) => [
    seed(phrase(words[before], 'any', words[after]), weight),
    ...(genre === 'any' ? [] : [seed(phrase(singular(words[before]), genre, singular(words[after])), 0.9 * weight)]),
  ];
  const tiers = mood && activity ? [pair(mood, null, 1), pair(null, activity, 0.8)]
    : activity ? [pair(null, activity, 1), pair(MOOD_OF[activity], null, 0.7)]
      : [pair(mood, null, 1)];
  tiers.push([seed(phrase(words[mood ?? MOOD_OF[activity]], 'any'), 0.6, false)]);
  return tiers;
}

/** Tracks similar to a video. `label` names it in the caption shown to the listener. */
export function similarSeed(track, weight = 1) {
  return { sourceKey: `similar:${track.videoId}`, kind: 'similar', videoId: track.videoId, label: track.title ?? '', weight };
}

function hash(text) {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  return (value >>> 0) / 2 ** 32;
}

/** `count` of the values, others for every `moment`. */
export const someOf = (values, count, moment) => values.map(value => [hash(`${moment}:${value}`), value]).sort(([a], [b]) => a - b).slice(0, count).map(([, value]) => value);

/** A weighted choice of loved tracks to start from: stable within a day, new every day. */
export function dailyAnchors(tasteTracks, day, count = 4) {
  return tasteTracks
    .filter(track => track.title && trackWeight(track) > 0)
    .map(track => ({ track, order: hash(`${day}:${track.videoId}`) ** (1 / trackWeight(track)) }))
    .sort((a, b) => b.order - a.order)
    .slice(0, count)
    .map(({ track }) => track);
}

// ---------- the taste map ----------

/** The loved tracks whose similar tracks make up the taste map, the most loved first. */
export function tasteAnchors(tasteTracks, count = 40) {
  return tasteTracks.filter(track => track.title && isSong(track.title) && trackWeight(track) > 0)
    .sort((a, b) => trackWeight(b) - trackWeight(a) || a.videoId.localeCompare(b.videoId)).slice(0, count);
}

/** From this share of all lists on, a stranger's song is less a match than something YouTube shows everyone; at twice the share it hardly counts. */
export const HUB_SHARE = 0.3;
const hubFactor = (share, start = HUB_SHARE) => 1 - 0.9 * Math.min(1, Math.max(0, share - start) / start);
/** Among many lists the share is smaller: no song fits a wide taste everywhere. Too few lists tell nothing. */
const ownHubFactor = (lists, all) => (all < 8 ? 1 : hubFactor(lists / all, Math.min(HUB_SHARE, Math.max(0.15, 1.2 / Math.sqrt(all)))));

const affinityOf = (profile, artists) => artists.map(artist =>
  profile.artistAffinity.get(artist) ?? Math.max(...nameParts(artist).map(part => profile.artistAffinity.get(part) ?? 0)));
/** Those of the artists the listener loves something of, or named. */
function lovedOf(profile, artists) {
  const isLoved = artist => (profile.artistAffinity.get(artist) ?? 0) > KNOWN || Boolean(profile.leading?.has(artist));
  return artists.flatMap(artist => (isLoved(artist) ? [artist] : nameParts(artist).filter(isLoved)));
}

/**
 * What is close to the loved tracks. Songs of loved artists the listener does
 * not have yet are liked twice as often as those of strangers, so the map has
 * many of them. YouTube's lists of similar tracks are half noise: the same
 * evergreens turn up after any song. So a song counts for more when several
 * lists have it, when they have other songs of the artist too, and for less
 * when nearly every list has a stranger's song, or when it is in a language
 * the listener does not have.
 *
 * lists: anchor id -> candidates; found: candidates of searches for the
 * favourite artists; owned: the tracks the listener has; heard: keys of the
 * songs that cannot play for now; common: video id -> share of the lists of
 * all listeners with it. Returns candidates with a `score` from 0 to 1 and the
 * anchor's title, the best first.
 */
export function tasteMap({ anchors, lists, found, owned, heard = new Set(), profile, common = new Map(), size = 800, perArtist = { known: 40, stranger: 4 } }) {
  const songs = new Map();
  const songsOf = new Map();
  const keyOf = songKeysOf(owned);
  const ownedKeys = new Set([...owned].map(songKey));
  const usable = candidate => {
    const key = keyOf(fromCandidate(candidate));
    return isSong(candidate.title) && !ownedKeys.has(key) && !heard.has(key);
  };
  for (const anchor of anchors) {
    const weight = Math.sqrt(trackWeight(anchor));
    const seen = new Set([songKey(anchor)]);
    for (const candidate of (lists.get(anchor.videoId) ?? []).filter(usable)) {
      const track = fromCandidate(candidate);
      const key = songKey(track);
      if (seen.has(key)) continue;
      seen.add(key);
      const artists = artistKeys(track);
      const artist = artists[0] ?? key;
      songsOf.set(artist, (songsOf.get(artist) ?? new Set()).add(key));
      const value = weight * (1 - candidate.position / 100);
      const song = songs.get(key) ?? songs.set(key, { candidate, artist, known: lovedOf(profile, artists).length > 0, total: 0, best: 0, lists: 0 }).get(key);
      song.total += value;
      song.lists++;
      if (value > song.best) Object.assign(song, { best: value, label: anchor.title });
    }
  }
  const filled = anchors.filter(anchor => lists.get(anchor.videoId)?.length).length;
  for (const song of songs.values()) {
    const hub = song.known ? 1
      : Math.min(ownHubFactor(song.lists, filled), hubFactor(common.get(song.candidate.youtubeVideoId) ?? 0)) * (1 + 0.7 * languageFit(fromCandidate(song.candidate), profile));
    song.total *= hub * (0.6 + 0.4 * Math.min(1, (songsOf.get(song.artist).size - 1) / 3));
  }
  const top = Math.max(0, ...[...songs.values()].map(song => song.total)) || 1;
  const scored = new Map([...songs].map(([key, { candidate, artist, known, total, label }]) => [key, { candidate, artist, known, label, score: Math.sqrt(total / top) }]));
  for (const candidate of found.filter(usable)) {
    const track = fromCandidate(candidate);
    const key = songKey(track);
    const artist = artistKeys(track)[0] ?? key;
    const score = Math.max(0, ...affinityOf(profile, artistKeys(track))) * (0.8 - candidate.position / 100);
    if (score > (scored.get(key)?.score ?? 0)) scored.set(key, { candidate, artist, known: true, score });
  }

  const perName = new Map();
  return [...scored.values()].sort((a, b) => b.score - a.score).filter(({ artist, known }) => {
    perName.set(artist, (perName.get(artist) ?? 0) + 1);
    return perName.get(artist) <= perArtist[known ? 'known' : 'stranger'];
  }).slice(0, size).map(({ candidate: { sourceKey: _key, position: _position, ...candidate }, label, score }) => ({ ...candidate, ...(label ? { label } : {}), score: Math.round(score * 1000) / 1000 }));
}

// ---------- language ----------

const INSTRUMENTAL = /\b(?:instrumental|no vocals?|piano cover|guitar cover)\b|інструментал|инструментал|без слів|без слов/iu;

/**
 * Whether a track fits the language, judged by the letters of its title; for
 * Spanish see lib/spanish.js. `origin` settles unclear titles: 'topic' for a
 * source of songs in that language, 'similar' for a track similar to such a one.
 */
export function fitsLanguage(track, language, origin = null) {
  if (!language) return true;
  const text = `${track.title ?? ''} ${track.channel ?? ''}`;
  if (language === 'instrumental') return Boolean(origin) || INSTRUMENTAL.test(text);
  if (language === 'es') return isSpanish(track, origin === 'topic');
  const cyrillic = /\p{Script=Cyrillic}/u.test(text);
  const ukrainian = /[іїєґ]/iu.test(text);
  const russian = /[ыэъё]/iu.test(text);
  if (language === 'foreign') return !cyrillic;
  const [own, other] = language === 'uk' ? [ukrainian, russian] : [russian, ukrainian];
  return own || (!other && (origin === 'topic' || (origin === 'similar' && cyrillic)));
}

// ---------- the next tracks ----------

const ARTIST_GAP = 25;
/** New songs of loved artists are liked far more often than those of strangers, so these artists come round sooner: after so many tracks at least and at most, or the most loved one would come like clockwork. */
const KNOWN_GAP = { least: 6, most: 12 };
/** Every play of an artist among so many last ones makes room for the others, and so does every one from the same direction. */
const ARTIST_MEMORY = 40;
const ARTIST_FATIGUE = 0.2;
const DIRECTION_MEMORY = 5;
const DIRECTION_FATIGUE = 0.35;
/** Plays before a song may return: a loved one is welcome earlier than a discovery. */
export const TRACK_GAP = { familiar: 100, discovery: 300 };
/** How much chance may change the order: without it there is nothing new to learn from. */
const SURPRISE = 0.25;
/** An artist played more often than this is not "unfamiliar" any more. */
const KNOWN_ARTIST_PLAYS = 5;

/** A genre, a version or little known songs with this share of the loved tracks are usual ones. A language needs more: a few foreign songs do not ask for a foreign stream. */
const USUAL_SHARE = 0.15;
const USUAL_LANGUAGE = 0.35;

/** A song known to have the wished mood goes before what only the search for it found. */
const MOOD_WEIGHT = 1.5;
/** All songs of a channel or a chart come with these seeds, so with a mood only those that have it are let in. */
const FIT_NEEDED = { popular: FITS, latest: LIKELY, trending: LIKELY };

/** What many people play now goes first where the charts lead the stream, and what is new. Half of the newness is gone after so many days. */
const HIT_WEIGHT = 2;
const NEW_WEIGHT = 0.8;
const NEW_DAYS = 90;
/** The age of a song nobody knows the date of. */
const LONG_AGO = 730;
/** A song is new for so many days, see `isNew` in pickNext. */
const NEW_FOR = 365;
/** Hits are drawn by lot from so many of the best ones, as long as they are no more than this worse than the very best: or every start would play the same biggest one first. */
const LOT = { songs: 8, worse: 1 };

const ageOf = (track, now) => (track.published && !isReissue(track.title) ? Math.max(3, (now - track.published) / DAY) : LONG_AGO);
const hitValue = (track, age) => HIT_WEIGHT * popularity(30 * track.views / age) + NEW_WEIGHT * 2 ** (-age / NEW_DAYS);

/** A seed with a language, like a chart, is a source of songs in it. */
const originOf = seed => (seed.kind === 'topic' || seed.language ? 'topic' : seed.topic ? 'similar' : null);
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

function partOfDay(time) {
  const hour = new Date(time).getUTCHours();
  return hour < 5 || hour > 22 ? 'night' : hour < 11 ? 'morning' : hour < 17 ? 'day' : 'evening';
}

/** From this effect of the hour on, it is what speaks for a track. */
const TELLING = 0.4;

/** Why a track plays, for the app to put into words: a `code` and the names that belong to it, see `why_…` in public/i18n.js. */
function reasonFor(entry, profile, now, strict) {
  if (entry.familiar) return { code: entry.taste?.liked ? 'liked' : 'own' };
  if (entry.seed?.kind === 'topic' || entry.fitting) return { code: 'settings' };
  if (entry.moment > TELLING) return { code: partOfDay(now) };
  const names = strict ? [] : entry.loved.map(key => profile.artists.find(artist => artist.key === key)?.label).filter(Boolean);
  if (names.length) return { code: 'artists', names: names.slice(0, 2).join(' & ') };
  const label = entry.seed?.kind === 'similar' ? entry.seed.label : entry.label;
  if (label) return { code: 'similar', title: label.slice(0, 80) };
  return { code: entry.seed?.kind === 'trending' ? 'chart' : entry.seed?.kind === 'latest' ? 'latest' : 'new' };
}

/** From 10 December to the old New Year on 14 January. */
function isHolidayTime(time) {
  const [month, day] = [new Date(time).getUTCMonth(), new Date(time).getUTCDate()];
  return month === 11 ? day >= 10 : month === 0 && day <= 14;
}

/** A search for a mood also brings workouts, sermons and games with music in them: their topics are not only music. */
const isOnlyMusic = genres => (genres ?? []).every(genre => /music|jazz|blues|reggae/i.test(genre));

/** 1 for a song about the season it is now, -1 for one about the opposite season. */
function seasonFit(title, time) {
  const season = seasonOf(title);
  return season === null ? 0 : [1, 0, -1, 0][(season - Math.floor((new Date(time).getUTCMonth() + 1) % 12 / 3) + 4) % 4];
}

/** 0 for what the listener often has, down to -1 for what the listener has nothing of. */
const fit = (share, usual = USUAL_SHARE) => Math.min(1, share / usual) - 1;

/** `genres`: the share of every genre among the loved tracks; a song may have several. */
const genreFit = (own, genres) => (own?.length && genres ? fit(Math.max(...own.map(genre => genres[genre] ?? 0))) : 0);

/** How usual the language of a track is for the listener. */
const languageFit = (track, profile) => (profile.languages ? fit(profile.languages[scriptOf(track)], USUAL_LANGUAGE) : 0);

/** A stranger's song should be in a language the listener has, and one that many know, unless the listener looks for others. */
function strangerFit(track, profile, settings) {
  const rare = settings.character === 'unfamiliar' ? 1 : profile.rare ?? 0;
  return (settings.language ? 0 : 1.5 * languageFit(track, profile))
    + (track.views ? 0.6 * (1 - rare) * popularity(track.views) + (track.views < RARE_VIEWS ? 0.6 * fit(rare) : 0) : 0);
}

/**
 * The scored pool, one entry per song.
 *
 * candidates: rows of the seeds (see toCandidate in lib/seeds.js)
 * tasteTracks: everything the listener liked, saved, finished, skipped or disliked
 * map, genres: the listener's taste map (see tasteMap) and genres, empty until they are built
 * common: see tasteMap
 * history: [{ videoId, title, channel, plays }], the last played first
 * session: video ids already played in this run, oldest first
 * model: what the plays say about what fits now (see learn in lib/listening.js); near: see describeTrack there
 * strict: only tracks of the seeds fit (a mood, an activity or a start track is
 *   chosen, see isStrict in lib/my-vibe.js), and those known to have the mood
 * fitOf: tells how well a track has the wished mood, see moodFit in lib/moods.js; null when none is wished
 * now: the listener's local time
 */
export function buildPool({ candidates, seeds, tasteTracks, map = [], genres = null, common = new Map(), profile, history, session, settings, strict, model = null, near = new Map(), fitOf = null, now = Date.now(), random = Math.random }) {
  const taste = new Map(tasteTracks.map(track => [track.videoId, track]));
  const factors = sessionSeedWeights(candidates, new Set(session), taste);
  const seedByKey = new Map(seeds.map(seed => [seed.sourceKey, seed]));
  const ownLanguage = searchLanguage(profile);
  const hasTopic = seeds.some(seed => seed.kind === 'topic');
  const owned = new Map();
  const dislikedSongs = new Set();
  const skippedSongs = new Set();
  const titled = tasteTracks.filter(track => track.title);
  const keyOf = songKeysOf(titled);
  for (const track of titled) {
    const key = songKey(track);
    if (track.disliked) dislikedSongs.add(key);
    else if (isFamiliar(track)) owned.set(key, track);
    else if (track.skips > track.finishes) skippedSongs.add(key);
  }
  const plays = new Map();
  const lastPlayed = new Map();
  history.forEach((track, index) => {
    const [artist] = artistKeys(track);
    if (artist) plays.set(artist, (plays.get(artist) ?? 0) + track.plays);
    if (!lastPlayed.has(songKey(track))) lastPlayed.set(songKey(track), index);
  });

  const suits = track => fitOf?.(track) >= FITS;
  // Whoever chose Spanish wants what is new and popular, with a mood as well.
  const hits = settings.language === 'es' && (!strict || Boolean(fitOf));

  const pool = new Map();
  const add = (track, details) => {
    const key = keyOf(track);
    if (!pool.has(key)) pool.set(key, { track, key, seed: null, base: 0, closeness: 0, origin: null, ...details });
    return pool.get(key);
  };
  // The listener's own upload of a song goes first, so it wins over a stranger's.
  for (const [, track] of owned) if (track.available && (!strict || settings.character === 'favorite' || suits(track))) add(track, { base: 0.2 });
  for (const candidate of candidates) {
    const seed = seedByKey.get(candidate.sourceKey);
    if (!seed || !isSong(candidate.title) || (seed.kind === 'topic' && !isOnlyMusic(candidate.genres))) continue;
    if (strict && fitOf && FIT_NEEDED[seed.kind] && !(fitOf(fromCandidate(candidate)) >= FIT_NEEDED[seed.kind])) continue;
    const hub = seed.kind === 'similar' ? hubFactor(common.get(candidate.youtubeVideoId) ?? 0) : 1;
    const value = hub * seed.weight * (factors.get(candidate.sourceKey) ?? 1) * (1 - Math.min(candidate.position, 49) / 100);
    const entry = add(fromCandidate(candidate));
    // Seeds that agree on a song add up, each next one a little less.
    entry.base = Math.max(entry.base, value) + 0.3 * Math.min(entry.base, value);
    if (!entry.seed || value > entry.best) Object.assign(entry, { best: value, seed });
    entry.needed = Math.min(entry.needed ?? FITS, FIT_NEEDED[seed.kind] ?? FITS);
    if (entry.origin !== 'topic') entry.origin = originOf(seed) ?? entry.origin;
  }
  for (const candidate of map) {
    const track = fromCandidate(candidate);
    if (strict && !pool.has(keyOf(track)) && !suits(track)) continue;
    Object.assign(add(track), { closeness: candidate.score, label: candidate.label });
  }

  const entries = [];
  for (const entry of pool.values()) {
    const { track, key } = entry;
    entry.taste = owned.get(key) ?? taste.get(track.videoId);
    entry.artists = artistKeys(track);
    entry.familiar = owned.has(key);
    if (dislikedSongs.has(key) || entry.taste?.disliked || entry.artists.some(artist => profile.blockedArtists.has(artist))) continue;
    // "Баста - Урбан" has no letter only Russian has: for a listener of mostly Russian songs it is one.
    if (!fitsLanguage(track, settings.language, entry.origin ?? (ownLanguage === settings.language ? 'similar' : null))) continue;
    if ((!strict || hasTopic) && !isHolidayTime(now) && isHolidaySong(track.title)) continue;
    if (settings.character === 'favorite' && !entry.familiar) continue;
    const fits = fitOf?.(track) ?? 0;
    if (fits <= -FITS / 2) continue; // Known to be the opposite.
    entry.fitting = fits >= FITS;
    entry.sure = !strict || !fitOf || fits >= (entry.needed ?? FITS);
    entry.loved = lovedOf(profile, entry.artists);
    const known = entry.loved.length > 0;
    if (settings.character === 'unfamiliar' && (entry.familiar || known || lastPlayed.has(key) || (plays.get(entry.artists[0]) ?? 0) > KNOWN_ARTIST_PLAYS)) continue;

    const [main = 0, ...others] = affinityOf(profile, entry.artists);
    entry.kind = entry.familiar ? 'own' : known ? 'known' : 'stranger';
    const age = ageOf(track, now);
    entry.isNew = hits && age <= NEW_FOR;
    const version = versionOf(track.title);
    // Next to a chosen mood, a song that is only similar to a find of the search
    // must not win by general taste, or every mood would play the same songs.
    const offTopic = hasTopic && entry.origin === 'similar';
    const effects = model?.effect(describeTrack(track, { near: near.get(track.videoId), own: entry.familiar, known: entry.familiar ? null : known })) ?? {};
    entry.score = entry.base + (offTopic ? 0.4 : known ? 0.6 : 1) * entry.closeness - (offTopic ? 0.4 : 0)
      + Object.values(effects).reduce((sum, effect) => sum + effect, 0)
      + (settings.character === 'unfamiliar' ? Math.min(0, main) : main) + 0.3 * Math.max(0, ...others)
      + MOOD_WEIGHT * fits
      + 0.2 * seasonFit(track.title, now)
      + SURPRISE * random()
      + (entry.familiar
        // Among the loved tracks, those not heard for a while go first.
        ? 0.2 * cap(trackWeight(entry.taste), 4) + 0.4 * Math.min(1, (lastPlayed.get(key) ?? 300) / 300)
        : 0.5 * genreFit(track.genres, genres)
          + (hits ? hitValue(track, age) : 0)
          + (version ? 0.7 * fit(profile.versions[version] ?? 0) : 0)
          + (settings.character === 'popular' ? 3 : 0) * popularity(track.views)
          + (known ? 0 : strangerFit(track, profile, settings)));
    entry.skipped = !entry.familiar && skippedSongs.has(key);
    entry.direction = entry.seed?.sourceKey ?? entry.label ?? null;
    entry.moment = effects.moment;
    entry.why = reasonFor(entry, profile, now, strict);
    entries.push(entry);
  }
  return entries.sort((a, b) => b.score - a.score);
}

/** Every which track is one the listener already has, or one of an artist the listener has nothing of. The rest are new songs of loved artists. */
const OWN_EVERY = 7;
const STRANGER_EVERY = 7;
/** What is new is worth something, but a stranger's song must reach this score, and may only be so much worse than the best one of a loved artist. */
const MATCH = 0.4;
const WORSE = 0.8;

/**
 * Someone who hears such tracks to the end gets more of them, someone who skips
 * them hardly any. The last few tracks and the plays at this hour are too few to
 * tell: they once made the least liked kind come most often.
 */
function every(often, model, name, other) {
  const { usual } = model.effect([[name, 1], [other, -1]]);
  return Math.min(12, Math.max(2, Math.round(often * 2 ** (-1.5 * usual))));
}
/** For pickNext. */
export const ownEvery = model => every(OWN_EVERY, model, 'own:true', 'own:false');
export const strangerEvery = model => every(STRANGER_EVERY, model, 'known:false', 'known:true');

/** How often every value is there. */
function tally(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** Songs and artists played last, the latest first. */
function recentPlays(pool, history, session) {
  const known = new Map(history.map(track => [track.videoId, { key: songKey(track), artists: artistKeys(track) }]));
  for (const { track, key, artists, direction, isNew } of pool) known.set(track.videoId, { key, artists, direction, isNew });
  const videos = new Set([...[...session].reverse(), ...history.slice(0, TRACK_GAP.discovery).map(track => track.videoId)]);
  return [...videos].map(id => known.get(id) ?? { key: id, artists: [] });
}

/** Whether a song was not played lately. `recent`: see recentPlays. */
function freshness(recent) {
  const heard = new Map();
  recent.forEach(({ key }, index) => { if (!heard.has(key)) heard.set(key, index); });
  return entry => !entry.skipped && (heard.get(entry.key) ?? Infinity) >= TRACK_GAP[entry.familiar ? 'familiar' : 'discovery'];
}

/** Artists that could play right now without repeating anything: is the pool rich enough? What is only similar to a song with the wished mood does not count. */
export function freshArtists(pool, history, session) {
  const recent = recentPlays(pool, history, session);
  const isFresh = freshness(recent);
  const artists = new Set(recent.slice(0, ARTIST_GAP).flatMap(play => play.artists));
  return new Set(pool.filter(entry => (entry.sure || entry.origin === 'topic') && isFresh(entry) && !artists.has(entry.artists[0])).map(entry => entry.artists[0])).size;
}

/**
 * Adds tracks to `picked` until there are `limit`. Only songs not played
 * lately, at least five tracks after another one of the artist: when a pool has
 * no more of them, the caller should look further rather than play in a circle.
 * With `repeat` the pool is all there is, so the songs played longest ago return.
 * own: `{ every, since }`, every which track is one the listener already has and
 *   how many of this run came after the last one
 * strangers: the same for artists the listener has nothing of, as long as one
 *   fits well enough; without it they compete with the known ones by the score
 * careful: the listener skips one track after the other: no strangers now
 */
export function pickNext(pool, { picked = [], history, session, settings, limit, own = { every: OWN_EVERY, since: session.length }, strangers = null, careful = false, repeat = false, random = Math.random }) {
  const recent = [...[...picked].reverse(), ...recentPlays(pool, history, session)];
  const chosen = new Set(picked.map(entry => entry.key));
  const isFresh = freshness(recent);
  const best = (entries, rate) => {
    let top;
    let most = -Infinity;
    for (const entry of entries) {
      const value = rate(entry);
      if (value > most) [top, most] = [entry, value];
    }
    return top;
  };
  const byLot = (entries, rate) => {
    const rated = entries.map(entry => ({ entry, value: rate(entry) })).sort((a, b) => b.value - a.value).slice(0, LOT.songs);
    const good = rated.filter(({ value }) => value >= rated[0].value - LOT.worse);
    return good[Math.floor(random() * good.length)]?.entry;
  };
  // Only where hits are wanted something is marked as new.
  const hits = pool.some(entry => entry.isNew);
  const lastPlayed = entry => {
    const index = recent.findIndex(({ key }) => key === entry.key);
    return index < 0 ? recent.length : index;
  };

  const gaps = new Map();
  const knownGap = artist => {
    if (!gaps.has(artist)) gaps.set(artist, KNOWN_GAP.least + Math.floor(random() * (KNOWN_GAP.most - KNOWN_GAP.least + 1)));
    return gaps.get(artist);
  };

  picked = [...picked];
  const isDue = (kind, slot) => {
    const last = [...picked].reverse().findIndex(entry => entry.kind === kind);
    return (last < 0 ? slot.since + picked.length : last) >= slot.every - 1;
  };
  /** Without `strangers` a chosen mood or track says what fits. */
  const matches = ({ kind, score, sure }) => sure !== false && (kind !== 'stranger' || !strangers || score >= MATCH);
  const NEW = ['known', 'stranger'];
  const ANY = ['own', ...NEW];
  while (picked.length < limit) {
    // Tracks in a row from one direction sound like one long song, and so does an artist heard all the time.
    const directions = tally(recent.slice(0, DIRECTION_MEMORY).map(({ direction }) => direction).filter(Boolean));
    const plays = tally(recent.slice(0, ARTIST_MEMORY).map(({ artists }) => artists[0]).filter(Boolean));
    const value = entry => entry.score - DIRECTION_FATIGUE * (directions.get(entry.direction) ?? 0) - ARTIST_FATIGUE * (plays.get(entry.artists[0]) ?? 0);
    const [wanted, instead] = settings.character ? [ANY, ANY]
      : isDue('own', own) ? [['own'], ANY]
        : !strangers ? [NEW, NEW]
          : !careful && isDue('stranger', strangers) ? [['stranger'], NEW] : [['known'], NEW];
    // While all loved artists wait for their turn, a stranger that fits fills in. When none fits, one of them comes a little sooner.
    const tries = careful ? [[wanted, ARTIST_GAP], [['known'], 5], [['own'], ARTIST_GAP], [ANY, ARTIST_GAP], [ANY, 5]]
      : [[wanted, ARTIST_GAP, matches], [instead, ARTIST_GAP, matches], [['known'], KNOWN_GAP.least], [instead, ARTIST_GAP], [ANY, ARTIST_GAP], [instead, 5], [ANY, 5]];
    // Where hits are wanted, a new song has its turn after every old one: of old ones the mood is known, so by the score alone hardly a new one would come.
    if (hits && !careful && !recent[0]?.isNew) tries.unshift(...[wanted, instead].map(kinds => [kinds, ARTIST_GAP, entry => entry.isNew && matches(entry)]));
    if (repeat) tries.push([ANY, 1], [ANY, 0]);
    const tracksSince = new Map();
    recent.slice(0, ARTIST_GAP).forEach(({ artists }, index) => { for (const artist of artists) if (!tracksSince.has(artist)) tracksSince.set(artist, index); });
    const find = (kinds, gap, suits = () => true) => (hits ? byLot : best)(pool.filter(entry => kinds.includes(entry.kind) && suits(entry) && isFresh(entry) && !chosen.has(entry.key)
      && !entry.artists.some(artist => tracksSince.get(artist) < (entry.kind === 'stranger' ? gap : Math.min(gap, knownGap(artist))))), value);
    let choice;
    for (const [kinds, gap, suits] of tries) if ((choice = find(kinds, gap, suits))) break;
    if (wanted[0] === 'stranger' && choice?.kind === 'stranger') {
      const known = find(['known'], ARTIST_GAP);
      if (known?.score > choice.score + WORSE) choice = known;
    }
    if (!choice && repeat) choice = best(pool.filter(entry => !chosen.has(entry.key) && entry.key !== recent[0]?.key), lastPlayed);
    if (!choice) break;
    picked.push(choice);
    chosen.add(choice.key);
    recent.unshift(choice);
  }
  return picked;
}

/** What the Mini App gets for a picked entry of the pool. */
export const toTrack = ({ track, why, familiar }) => ({
  videoId: track.videoId,
  title: track.title,
  channel: track.channel ?? null,
  channelId: track.channelId ?? null,
  thumbnail: track.thumbnail ?? null,
  duration: track.duration ?? null,
  availability: 'AVAILABLE',
  familiar,
  why,
});
