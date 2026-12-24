import { isoDurationToSeconds } from './util.js';

/** What a YouTube title says about a song: artists, version, language. Pure text rules. */

/** The stream looks at the same titles many times while it is built, so every answer is kept. */
export function memo(compute, keyOf = value => value) {
  const known = new Map();
  return value => {
    const key = keyOf(value);
    if (!known.has(key)) {
      if (known.size >= 20_000) known.clear();
      known.set(key, compute(value));
    }
    return known.get(key);
  };
}
const byTitle = ({ title, channel }) => `${title}\n${channel}`;

export function normalizeText(value) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=[\p{L}\p{N}])['’ʼ`](?=[\p{L}\p{N}])/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LETTERS = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', ё: 'e', є: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
};
/** One key for every spelling of a name: "Макс Корж" and "Max Korzh", "Наталья Могилевская" and "Наталія Могилевська", "ROSALÍA" and "Rosalia". */
export const nameKey = memo(name => normalizeText(name).replace(/[а-яёіїєґ]/gu, letter => LETTERS[letter] ?? letter)
  .replace(/[à-ɏ]/g, letter => letter.normalize('NFD').replace(/\p{M}/gu, ''))
  .replace(/i{2,}/g, 'i').replace(/skaia(?= |$)/g, 'ska').replace(/x/g, 'ks'));

export function cleanChannelName(channel) {
  return channel
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+(official|music|tv)$/i, '')
    .trim();
}

/** Without hashtags and a number in front; the first dash of "Artist- Song" gets its space. */
const cleanTitle = title => title.replace(/#[\p{L}\p{N}_]+/gu, ' ').replace(/^\s*\d{1,2}[.)]\s+/, '').replace(/^([^-–—]*[\p{L}\p{N})])([-–—]\s)/u, '$1 $2').trim();
/** "Artist - Song" without the artist. */
const songPart = title => /^.{2,80}?\s+[-–—]\s+(.+)$/u.exec(title)?.[1] ?? title;
const FEATURED = /(?<![\p{L}\p{N}])(?:feat|ft|featuring)(?![\p{L}\p{N}])\.?\s*([^()[\]|]+)/iu;
const NAME_SEPARATOR = /\s*[,&+/;❌]\s*|\s+[xх×]\s+|\s+(?:feat|ft|featuring)\.?\s+/iu;
/** "HammAli & Navai" is two artists. */
export const splitNames = names => names.split(NAME_SEPARATOR).map(name => name.trim()).filter(name => normalizeText(name).length >= 2);
/** "Баста и Бумбокс" may be two artists, but "Король и Шут" is one: the key of the name, then those of its parts. */
export function nameParts(key) {
  const parts = key.split(/ (?:i|and|y) /);
  return parts.length > 1 ? [key, ...parts] : parts;
}

/** YouTube's channels for songs without an artist and for collections. */
const NOBODY = /^(?:release|various artists)\s*-\s*topic$/i;
/** On an artist's own "- Topic" channel the title is only the song: "Доедешь - пиши" is by nobody called "Доедешь". */
const isTopic = channel => /\s-\s*topic$/i.test(channel ?? '') && !NOBODY.test(channel);

/** Whose channel it is. */
function ownersOf(channel) {
  if (!channel || NOBODY.test(channel)) return [];
  const names = splitNames(cleanChannelName(channel));
  return isTopic(channel) ? names : names.slice(0, 1);
}

const isName = (name, owner) => name === owner || name.startsWith(`${owner} `) || name.replaceAll(' ', '') === owner.replaceAll(' ', '');

/** The title as "Artist - Song", also when it is "Song - Artist" on the channel of the artist. */
function inOrder({ title, channel }) {
  const text = cleanTitle(title ?? '');
  const [, before, after] = /^(.{2,80}?)\s+[-–—]\s+(.+)$/u.exec(text) ?? [];
  const [owner] = ownersOf(channel).map(nameKey);
  if (!owner || !after) return text;
  const names = after.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/\s+[|/]+\s+/)[0].trim();
  const has = part => splitNames(part).some(name => isName(nameKey(name), owner));
  return has(names) && !has(before) ? `${names} - ${before}` : text;
}

/** The names before the dash of "Artist - Song" and "Artist (ft. Another) - Song". */
function namesBefore(text, channel) {
  const before = /^(.{2,80}?)\s+[-–—|]\s+.+$/u.exec(text)?.[1] ?? '';
  const names = splitNames(before.replace(/[([]\s*((?:feat|ft|featuring)\.?\s[^)\]]+)[)\]]/iu, '$1'));
  if (!isTopic(channel)) return names;
  const owners = ownersOf(channel).map(nameKey);
  return names.some(name => owners.includes(nameKey(name))) ? names : [];
}

/**
 * Every artist of a track, the main one first: "A, B - Song (feat. C)" is A, B
 * and C. Without "Artist - Song" in the title it is the channel, minus its
 * "- Topic"/"VEVO" decorations. Empty when nothing names one.
 */
export const artistNames = memo(({ title, channel }) => {
  const text = inOrder({ title, channel });
  const names = namesBefore(text, channel);
  if (!names.length) names.push(...ownersOf(channel));
  names.push(...splitNames(FEATURED.exec(text)?.[1].split(/\s+[-–—]\s+/)[0] ?? ''));
  return names.filter((name, index) => names.findIndex(other => nameKey(other) === nameKey(name)) === index);
}, byTitle);

export const artistKeys = memo(track => artistNames(track).map(nameKey), byTitle);

/** The title without the names of the artists: "Lana Del Rey" does not tell in what language she sings, nor what the song is about. */
export const wordsAlone = memo(track => artistNames(track).reduce((title, name) => title.replaceAll(name, ' '), track.title ?? ''), byTitle);

/** Words that name an upload or a version of a song, not the song. */
const VERSION_WORDS = new Set([
  'official', 'video', 'videoclip', 'music', 'audio', 'lyrics', 'lyric', 'visualizer', 'visualiser', 'clip', 'mood', 'mv', 'hd', 'hq', '4k', 'uhd',
  'remix', 'rmx', 'edit', 'version', 'remaster', 'remastered', 'slowed', 'reverb', 'sped', 'speed', 'up', 'nightcore', 'live', 'acoustic', 'cover', 'explicit',
  'премьера', 'прем', 'єра', 'премєра', 'клип', 'клипа', 'кліп', 'кліпу', 'кліпа', 'текст', 'аудио', 'аудіо', 'видео', 'відео', 'официальный', 'офіційний', 'официальное', 'офіційне',
  'ремикс', 'ремікс', 'кавер', 'песни', 'пісні', 'трека', 'треку',
  'oficial', 'letra', 'visualizador',
]);

/** The words of a song's name, without the artists and what names the upload. */
const songWords = memo(({ title, channel }) => {
  const text = inOrder({ title, channel }).replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】/g, ' ').split(/\s+\|+\s+|\s+\/\/\s+/)[0].trim();
  const song = isTopic(channel) && !namesBefore(text, channel).length ? text : songPart(text);
  return normalizeText(song.replace(FEATURED, ' ')).split(' ').filter(word => word && !VERSION_WORDS.has(word) && !/^(?:19|20)\d\d$/.test(word)).map(nameKey);
}, byTitle);

/**
 * The same song for every upload of it: "Artist - Song (Official Video)" and
 * "Artist - Song [Lyrics]" share a key, so the stream does not play both. A
 * title of three words or more is a key of its own, because uploads disagree
 * about which of the artists comes first.
 */
export const songKey = memo(track => {
  const words = songWords(track);
  const artist = words.length >= 3 ? '' : artistKeys(track)[0] ?? '';
  return `${artist}|${words.join(' ') || nameKey(track.title ?? '')}`;
}, byTitle);

/** The name of the song alone, to find it in a list of the known ones of an artist. */
export const songName = track => songWords(track).join(' ');

/** The lengths of two uploads of one recording differ by no more than this, in seconds. */
const SAME_LENGTH = 2;

/** Whether the title or an artist's own channel says who sings. */
const isSigned = memo(({ title, channel }) => isTopic(channel) || namesBefore(cleanTitle(title ?? ''), channel).length > 0, byTitle);

/**
 * A songKey that also knows the songs of `tracks` from an upload that does not
 * say who sings: with the same name and length it is the same recording.
 */
export function songKeysOf(tracks) {
  const describe = track => ({ name: songWords(track).join(' '), seconds: isoDurationToSeconds(track.duration), signed: isSigned(track) });
  const byName = new Map();
  for (const track of tracks) {
    const { name, ...details } = describe(track);
    if (name && details.seconds > 0) byName.set(name, [...byName.get(name) ?? [], { key: songKey(track), ...details }]);
  }
  return track => {
    const key = songKey(track);
    const { name, seconds, signed } = describe(track);
    const copies = (byName.get(name) ?? []).filter(other => other.key === key || (!(signed && other.signed) && Math.abs(other.seconds - seconds) <= SAME_LENGTH));
    return copies.length && copies.every(other => other.key !== key) ? copies[0].key : key;
  };
}

const VERSIONS = {
  edit: /nightcore|sped[\s-]*up|speed[\s-]*up|slowed|reverb|bass\s*boost/iu,
  cover: /(?<!\p{L})(?:cover|кавер)(?!\p{L})/iu,
  live: /(?<!\p{L})(?:live|concert|концерт\p{L}*|наживо|вживую|en (?:vivo|directo))(?!\p{L})/iu,
  remix: /remix|ремикс|ремікс|mash-?up|мэшап|мешап|bootleg/iu,
};

/** 'edit', 'cover', 'live', 'remix', or null for the song as it was released. */
export const versionOf = memo(title => Object.keys(VERSIONS).find(kind => VERSIONS[kind].test(title ?? '')) ?? null);

/** What nobody expects in a stream of songs. */
const NOT_A_SONG = /(?<!\p{L})(?:karaoke|432\s*hz|караоке|минусовка|мінусовка|8d|(?:type|trap|free)\s*beats?|(?:минус|мінус|бит|біт)\s+для|(?:рэп|реп)\s+(?:минус|мінус|бит|біт)|loop(?:ed)?|\d+\s*(?:hours?|часа?|часов|годин[аи]?)|non-?stop|megamix|mixtape|playlist|сборник|збірка|teaser|trailer|тизер|трейлер|snippet|сниппет|сніпет|сериал|серіал|tutorial|behind the scenes|how to play|(?:best|top|greatest) (?:songs|hits)|greatest hits|(?:лучши[ех]|популярны[ех]|найкращі|кращі|популярні)\s+(?:\p{L}+\s+){0,2}(?:пес[её]?н|пісн|хит|хіт)\p{L}*|(?:топ|top)[\s-]*\d+|мотивация|мотивація|в стиле|у стилі|дет(?:ские|ская)\s+песн\p{L}*|дитяч[іа]\s+пісн\p{L}*|для\s+(?:детей|малышей|дітей|малюків|малят)|nursery rhymes?|kids songs?|enganchad[oa]s?|(?:mix|lo mejor|lo m[aá]s nuevo)\s+(?:de\s+)?(?:reggaet[oó]n|cumbia|salsa|bachata|merengue|vallenato|corridos|banda|m[uú]sica|20\d\d)|(?:reggaet[oó]n|cumbia|salsa|bachata|merengue|vallenato|corridos|banda|latino)\s+mix|grandes [eé]xitos|cap[ií]tulo\s+\d+|(?:white noise|белый шум|білий шум)\s+(?:for|для))(?!\p{L})/iu;
export const isSong = memo(title => !NOT_A_SONG.test(title ?? ''));

const HOLIDAY = /christmas|\bxmas\b|jingle bells?|\bsanta (?:claus|baby|tell me)|let it snow|sleigh ride|carol of the bells|happy new year|feliz navidad|нов(?:ый|ым) год|новогодн|рождеств|дед мороз|снегурочк|[её]лочк|нов(?:ий|им) р(?:ік|оком)|новорічн|різдв|дід мороз|ялинк|колядк|щедрик|щедрівк/iu;
/** Whether the channel is one of the artists named in the title. */
export const isOwnSong = ({ title, channel }) => ownersOf(channel).some(owner => nameKey(title).replaceAll(' ', '').includes(nameKey(owner).replaceAll(' ', '')));
/** A copy of a song with its words, uploaded by somebody else: old songs come back that way as new ones. */
export const isLyricCopy = ({ title, channel }) => /(?<!\p{L})(?:letra|lyrics?)(?!\p{L})/iu.test(title ?? '') && !isOwnSong({ title, channel });

/** An old song that came out again: its date and its views say nothing about what is new. */
export const isReissue = memo(title => /remaster|versi[oó]n original|(?<!\d)(?:19\d|20[01])\d(?!\d)/iu.test(title ?? ''));

/** Songs for the New Year and Christmas, which nobody wants to hear in July. */
export const isHolidaySong = memo(title => HOLIDAY.test(title ?? ''));

const SEASONS = [
  /(?<!\p{L})(?:winter|snow|зим|сн[іе]г|мороз|метел|заметіл|хуртовин|вьюг)/iu,
  /(?<!\p{L})(?:spring(?!\p{L})|весн|весен)/iu,
  /(?<!\p{L})(?:summer|л[іе]том?(?!\p{L})|л[іе]тн|влітку)/iu,
  /(?<!\p{L})(?:autumn|ос[іе]н)/iu,
];
/** The season a song is about: 0 for winter to 3 for autumn, null when its title names none or several. */
export const seasonOf = memo(title => {
  const named = SEASONS.flatMap((words, season) => (words.test(songPart(title ?? '')) ? [season] : []));
  return named.length === 1 ? named[0] : null;
});

/** The language of a title, as far as its letters tell. */
export const scriptOf = memo(track => {
  const text = `${track.title ?? ''} ${track.channel ?? ''}`;
  if (/[^\P{L}\p{Script=Latin}\p{Script=Cyrillic}]|[әғқңөұүһҳҷӣӯ]/iu.test(text)) return 'other';
  if (/[іїєґ]/iu.test(text)) return 'uk';
  if (/[ыэъё]/iu.test(text)) return 'ru';
  return /\p{Script=Cyrillic}/u.test(text) ? 'cyrillic' : 'latin';
}, byTitle);
