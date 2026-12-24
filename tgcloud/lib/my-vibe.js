import { artistsIn, channelsIn } from './artists.js';
import { RECOMMENDATIONS_TTL_MS } from './config.js';
import { loadHistory, loadPerson, loadPlays, loadTasteTracks, loadTrack } from './listener.js';
import { describeTrack, learn } from './listening.js';
import { saveMetadata } from './metadata.js';
import { FITS, moodFit, moodReader, usualMood } from './moods.js';
import { artistSeed, buildPreferenceProfile, chartSeeds, fallbackTiers, findChannel, isColdStart, isFamiliar, latestSeed, popularSeed, searchLanguage } from './recommendations.js';
import { LAST_WAVE_MS, loadSeedCandidates } from './seeds.js';
import { artistNames, nameKey } from './songs.js';
import { loadTasteMap, NO_TASTE } from './taste.js';
import { chunks, DAY, MINUTE } from './util.js';
import { buildPool, dailyAnchors, fitsLanguage, freshArtists, ownEvery, pickNext, similarSeed, someOf, strangerEvery, topicTiers, toTrack } from './wave.js';
import { hasSpareQuota } from './youtube.js';

/** What one request may ask YouTube for: a search costs 100 quota units, the rest 1 or 2. */
const SEARCHES_PER_REQUEST = 2;
const LOOKUPS_PER_REQUEST = 6;
/** Seeds are added until this many artists could play next, or this many tiers are loaded. */
const ENOUGH_ARTISTS = 12;
const MAX_TIERS = 10;
/**
 * What YouTube plays after a loved song is half noise, and after the song just
 * liked it is no better than after any other. So its lists may tip the scales
 * between songs that fit anyway, but not lead the stream.
 */
const SIMILAR_WEIGHT = 0.3;
/** After so many skips in a row, the track going on included, only safe choices are left. */
const CAREFUL_AFTER = 4;

/** Minutes ahead of UTC, for when the listener's own time is not known. */
const KYIV = 120;

/** So many big artists of a language show their latest songs at once: all of them would be too much to read. */
const ARTISTS_AT_ONCE = 10;
/** Others come after every track, and another ten minutes later at the start. */
const momentOf = (session, now) => session.at(-1) ?? Math.floor(now / (10 * MINUTE));

/**
 * Seeds for new popular songs in Spanish: the charts of the day with the latest
 * songs of some big artists, others after every track, then those of whoever is
 * in the charts, then the most viewed ones.
 */
function* hitTiers({ profile, session, now, pool }, steer) {
  const language = 'es';
  const offered = channelsIn(language);
  const loved = profile.artists.map(artist => artist.channelId).filter(channelId => offered.includes(channelId)).slice(0, ARTISTS_AT_ONCE / 2);
  const some = [...new Set([...loved, ...someOf(offered, ARTISTS_AT_ONCE, momentOf(session, now))])];
  const latest = channelId => ({ ...latestSeed({ channelId }), weight: 0.3, language });
  yield [...chartSeeds(profile, language), ...steer(SIMILAR_WEIGHT), ...some.map(latest)];
  const inCharts = [...new Set(pool().filter(entry => entry.seed?.kind === 'trending')
    .map(({ artists: [key], track }) => findChannel({ key }, [{ artist: track.channel, channelId: track.channelId }])).filter(Boolean))];
  yield* chunks(inCharts, LOOKUPS_PER_REQUEST).map(channels => channels.map(latest));
  yield* chunks([...some, ...inCharts], LOOKUPS_PER_REQUEST).map(channels => channels.map(channelId => ({ ...popularSeed({ channelId }, 0.3), language })));
  yield* fallbackTiers(profile, language);
}

/** With a mood so many artists come at once, each with the latest songs and the most viewed ones, and so many times. */
const SINGERS_AT_ONCE = 5;
const SINGER_TIERS = 4;

/**
 * Seeds for a mood in Spanish: the same charts with the songs of artists who
 * usually sing like that, the loved ones first, others after every track. What
 * does not seem to have the mood stays out, see buildPool.
 */
function* moodHitTiers({ settings, profile, session, now }, steer) {
  const language = 'es';
  const singers = artistsIn(language).map(({ name, channelId }) => ({ channelId, fit: moodFit(usualMood(name), settings) ?? 0 })).sort((a, b) => b.fit - a.fit);
  const fitting = singers.filter(singer => singer.fit >= FITS).map(singer => singer.channelId);
  const loved = profile.artists.map(artist => artist.channelId).filter(channelId => fitting.includes(channelId)).slice(0, 2);
  const order = [...new Set([...loved, ...someOf(fitting, fitting.length, momentOf(session, now)), ...singers.map(singer => singer.channelId)])];
  const songsOf = channelId => [latestSeed({ channelId }), popularSeed({ channelId })].map(seed => ({ ...seed, weight: 0.5, language }));
  const [first, ...others] = chunks(order, SINGERS_AT_ONCE).slice(0, SINGER_TIERS).map(channels => channels.flatMap(songsOf));
  yield [...chartSeeds(profile, language), ...steer(SIMILAR_WEIGHT), ...first];
  yield* others;
}

/** Seeds in the order they are needed. `pool()` is what the previous tiers brought. */
function* seedTiers({ settings, strict, start, taste, genres, plays, profile, session, now, pool }) {
  // The last tracks of this run the listener liked or heard lead the way.
  const good = [...new Map(plays.filter(play => play.current && play.outcome > 0 && (settings.language !== 'es' || fitsLanguage(play, 'es'))).map(play => [play.videoId, play])).values()].slice(-3).reverse();
  const steer = weight => good.map(track => ({ ...similarSeed(track, weight), topic: strict }));

  if (start) {
    yield [{ ...similarSeed(start), topic: true }, ...steer(0.8)];
    const [artist] = artistNames(start);
    if (!artist) return;
    // YouTube has no list for a new song yet. Then the artist's other songs lead the way.
    const key = nameKey(artist);
    const others = () => pool().filter(entry => entry.artists[0] === key && !entry.skipped).slice(0, 4);
    const channelId = profile.artists.find(known => known.key === key)?.channelId ?? findChannel({ key }, [{ artist: start.channel, channelId: start.channelId }]);
    if (channelId) yield [popularSeed({ channelId }, 0.8), latestSeed({ channelId })];
    if (!others().length) yield [artistSeed(artist, 0.8)];
    yield others().map(entry => ({ ...similarSeed(entry.track, 0.5), topic: true }));
    return;
  }
  if (settings.language === 'es' && !strict) {
    yield* hitTiers({ profile, session, now, pool }, steer);
    return;
  }
  const topics = topicTiers(settings, profile, genres);
  if (topics.length) {
    if (hasMood(settings) && settings.language === 'es') yield* moodHitTiers({ settings, profile, session, now }, steer);
    else if (hasMood(settings) && settings.language !== 'instrumental') {
      yield steer(1);
      // Of the artists everyone knows, the songs known to have the mood: two units each, against a hundred for a search.
      yield* chunks(channelsIn(searchLanguage(profile, settings.language)), LOOKUPS_PER_REQUEST).map(channels => channels.map(channelId => popularSeed({ channelId }, 0.8)));
    }
    yield [...topics[0], ...steer(strict ? 1 : SIMILAR_WEIGHT)];
    yield* topics.slice(1);
    // A song just skipped is no example of what the listener wants.
    yield pool().filter(entry => !entry.skipped).slice(0, 4).map(entry => ({ ...similarSeed(entry.track, 0.5), topic: true }));
    if (strict) return;
  }
  const anchors = dailyAnchors(taste, Math.floor(now / DAY)).map(track => similarSeed(track, 0.8 * SIMILAR_WEIGHT));
  yield [...(topics.length ? [] : steer(SIMILAR_WEIGHT)), ...anchors, ...(settings.character === 'popular' ? chartSeeds(profile, settings.language) : [])];
  yield* fallbackTiers(profile, settings.language);
}

const hasMood = settings => Boolean(settings.mood || settings.activity);

/** Whether only tracks of the seeds fit, because nothing says whether a track from the library matches the wish. */
const isStrict = ({ settings, start }) => Boolean(start || hasMood(settings) || settings.language === 'instrumental');

/**
 * The settings, then what to fall back to when nothing new fits them. The
 * language stays: another one is never what the listener meant. `note` is told
 * when the stream goes on to the next wish.
 */
function widerWishes(settings, start) {
  const wishes = [{ settings, start }];
  if (settings.character === 'favorite') {
    wishes[0].note = 'favorites_over';
    wishes.push({ settings: { ...settings, character: null }, start });
  }
  if (start || hasMood(settings)) {
    const last = wishes.at(-1);
    last.note ??= 'settings_over';
    wishes.push({ settings: { ...last.settings, mood: null, activity: null }, start: null });
  }
  return wishes;
}

/**
 * The next tracks of My Vibe, chosen from what the listener did up to now.
 * The Mini App asks again after every track and replaces what is queued.
 * utcOffset: of the listener, in minutes
 * `why` of a track and `note` are codes: the app has the words for them in its
 * languages, see `why_…` and `note_…` in public/i18n.js.
 */
export async function getMyVibe(userId, { limit = 5, settings = {}, session = [], trackId = null, utcOffset = KYIV, now = Date.now() } = {}) {
  const until = Date.now() + LAST_WAVE_MS;
  const [history, person] = await Promise.all([loadHistory(userId), loadPerson(userId)]);
  const taste = await loadTasteTracks(userId, history, now);
  const profile = buildPreferenceProfile(taste, person);
  const coldStart = isColdStart(profile);
  const start = trackId ? await loadTrack(trackId, taste) : null;
  const { map, near: stored, genres, common } = coldStart ? NO_TASTE : await loadTasteMap(userId, now);
  const plays = await loadPlays(userId, taste, { playing: session.at(-1), now });
  if (start && !session.includes(trackId)) session = [trackId, ...session];
  // A mood or a start track is a new direction: what was played before it says nothing about it.
  if (isStrict({ settings, start })) for (const play of plays) play.current &&= session.includes(play.videoId);
  if (start?.title) { // Choosing a track to start from is as good as a like.
    const first = plays.findIndex(play => play.current);
    plays.splice(first < 0 ? plays.length : first, 0, { ...start, at: now, own: null, known: null, quick: false, outcome: 2, current: true });
  }
  let note = coldStart ? 'choose' : undefined;

  const budget = { searches: await hasSpareQuota() ? SEARCHES_PER_REQUEST : 0, lookups: LOOKUPS_PER_REQUEST, until };
  const seeds = [];
  const candidates = [];
  const loadedKeys = new Set();
  let tiers = 0;
  const local = time => time + utcOffset * MINUTE;
  // The taste map knows in which lists its songs are, the seeds of today add theirs. A chart is such a list, too: some listeners skip a whole country.
  const near = new Map(Object.entries(stored));
  let model;
  const relearn = added => {
    for (const { sourceKey, youtubeVideoId, position } of added) {
      const [kind, id] = sourceKey.split(/:(.*)/s);
      if (kind === 'similar' || kind === 'trending') near.set(youtubeVideoId, [...(near.get(youtubeVideoId) ?? []).filter(([other]) => other !== id), [id, 1 - position / 100]]);
    }
    model = learn(plays.map(play => ({ ...play, at: local(play.at), features: describeTrack(play, { near: near.get(play.videoId), own: play.own, known: play.known }) })), local(now));
  };
  relearn([]);
  let pool = [];
  let picked = [];
  // A song liked in this run was new when it played.
  const has = new Set(taste.filter(isFamiliar).map(track => track.videoId));
  for (const play of plays) if (play.current && play.own === false) has.delete(play.videoId);
  const since = isKind => {
    const last = [...session].reverse().findIndex(isKind);
    return last < 0 ? session.length : last;
  };
  const strange = new Set(plays.filter(play => play.current && play.known === false).map(play => play.videoId));
  const slots = { own: since(id => has.has(id)), strangers: since(id => strange.has(id)) };
  const goodAt = [...plays].reverse().findIndex(play => !play.quick || !play.current);
  const careful = (goodAt < 0 ? plays.length : goodAt) >= CAREFUL_AFTER;
  // When everything that fits the settings was played, the stream goes on with
  // less strict settings instead of playing the same few songs in a circle.
  for (const [index, wish] of widerWishes(settings, start).entries()) {
    const strict = isStrict(wish);
    const rebuild = () => {
      // Even a wider wish leaves out what is the opposite of the chosen mood.
      let fitOf = null;
      if (hasMood(settings)) {
        const found = [...map, ...candidates].map(({ youtubeVideoId, title, artist }) => ({ videoId: youtubeVideoId, title, channel: artist }));
        const moodOf = moodReader([...taste, ...history, ...found].filter(track => track.title), near);
        fitOf = track => moodFit(moodOf(track), settings);
      }
      pool = buildPool({ candidates, seeds, tasteTracks: taste, map, genres, common: new Map(common), profile, history, session, settings: wish.settings, strict, model, near, fitOf, now: local(now) });
    };
    const isRich = () => freshArtists(pool, history, session) >= ENOUGH_ARTISTS;
    rebuild();
    const ownOnly = wish.settings.character === 'favorite' && !strict;
    if (!ownOnly && !(index > 0 && isRich())) {
      for (const tier of seedTiers({ settings: wish.settings, strict, start: wish.start, taste, genres, plays, profile, session, now, pool: () => pool })) {
        const fresh = tier.filter(seed => !loadedKeys.has(seed.sourceKey) && loadedKeys.add(seed.sourceKey));
        if (fresh.length) {
          const loaded = await loadSeedCandidates(fresh, budget, now);
          seeds.push(...fresh);
          candidates.push(...loaded.candidates);
          relearn(loaded.candidates);
          if (loaded.note) note = loaded.note;
          rebuild();
          tiers++;
        }
        if (tiers >= MAX_TIERS || isRich()) break;
      }
    }
    picked = pickNext(pool, {
      picked, history, session, settings: wish.settings, limit, careful,
      own: { every: ownEvery(model), since: slots.own },
      // A chosen mood or track leads by itself.
      strangers: strict ? null : { every: strangerEvery(model), since: slots.strangers },
    });
    if (picked.length >= limit) break;
    if (wish.note) note ??= wish.note;
  }
  picked = pickNext(pool, { picked, history, session, settings: {}, limit, repeat: true });
  // The history, the likes and the profile need to know the new tracks. They may
  // come from the seed cache, so they count as fetched a cache lifetime ago.
  const known = new Set(taste.filter(track => track.title).map(track => track.videoId));
  await saveMetadata(picked.map(entry => entry.track).filter(track => !known.has(track.videoId)), now - RECOMMENDATIONS_TTL_MS);
  return { tracks: picked.map(toTrack), coldStart, ...(note ? { note } : {}) };
}
