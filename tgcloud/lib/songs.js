/** What a YouTube title says about a song: artists, version, language. Pure text rules. */

/** The stream looks at the same titles many times while it is built, so every answer is kept. */
function memo(compute, keyOf = value => value) {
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
/** One key for every spelling of a name: "Макс Корж" and "Max Korzh", "Наталья Могилевская" and "Наталія Могилевська". */
export const nameKey = memo(name => normalizeText(name).replace(/[а-яёіїєґ]/gu, letter => LETTERS[letter] ?? letter)
  .replace(/i{2,}/g, 'i').replace(/skaia(?= |$)/g, 'ska').replace(/x/g, 'ks'));

export function cleanChannelName(channel) {
  return channel
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+(official|music|tv)$/i, '')
    .trim();
}

const cleanTitle = title => title.replace(/#[\p{L}\p{N}_]+/gu, ' ').replace(/^\s*\d{1,2}[.)]\s+/, '').trim();
/** "Artist - Song" without the artist. */
const songPart = title => /^.{2,80}?\s+[-–—]\s+(.+)$/u.exec(title)?.[1] ?? title;
const FEATURED = /(?<![\p{L}\p{N}])(?:feat|ft|featuring)(?![\p{L}\p{N}])\.?\s*([^()[\]|]+)/iu;
const NAME_SEPARATOR = /\s*[,&+/;]\s*|\s+[xх×]\s+|\s+(?:feat|ft|featuring)\.?\s+/iu;
/** "HammAli & Navai" is two artists. */
export const splitNames = names => names.split(NAME_SEPARATOR).map(name => name.trim()).filter(name => normalizeText(name).length >= 2);

/**
 * Every artist of a track, the main one first: "A, B - Song (feat. C)" is A, B
 * and C. Without "Artist - Song" in the title it is the channel, minus its
 * "- Topic"/"VEVO" decorations.
 */
export const artistNames = memo(({ title, channel }) => {
  const text = cleanTitle(title ?? '');
  const before = /^(.{2,80}?)\s+[-–—|]\s+.+$/u.exec(text)?.[1];
  const names = splitNames(before ?? '');
  if (!names.length && channel) names.push(...splitNames(cleanChannelName(channel)).slice(0, 1));
  names.push(...splitNames(FEATURED.exec(text)?.[1].split(/\s+[-–—]\s+/)[0] ?? ''));
  return names.filter((name, index) => names.findIndex(other => nameKey(other) === nameKey(name)) === index);
}, byTitle);

export const artistKeys = memo(track => artistNames(track).map(nameKey), byTitle);

/** Words that name an upload or a version of a song, not the song. */
const VERSION_WORDS = new Set([
  'official', 'video', 'videoclip', 'music', 'audio', 'lyrics', 'lyric', 'visualizer', 'visualiser', 'clip', 'mood', 'mv', 'hd', 'hq', '4k', 'uhd',
  'remix', 'rmx', 'edit', 'version', 'remaster', 'remastered', 'slowed', 'reverb', 'sped', 'speed', 'up', 'nightcore', 'live', 'acoustic', 'cover', 'explicit',
  'премьера', 'прем', 'єра', 'премєра', 'клип', 'клипа', 'кліп', 'кліпу', 'кліпа', 'текст', 'аудио', 'аудіо', 'видео', 'відео', 'официальный', 'офіційний', 'официальное', 'офіційне',
  'ремикс', 'ремікс', 'кавер', 'песни', 'пісні', 'трека', 'треку',
]);

/**
 * The same song for every upload of it: "Artist - Song (Official Video)" and
 * "Artist - Song [Lyrics]" share a key, so the stream does not play both. A
 * title of three words or more is a key of its own, because uploads disagree
 * about which of the artists comes first.
 */
export const songKey = memo(track => {
  const title = cleanTitle(track.title ?? '').replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】/g, ' ').split(/\s+\|+\s+|\s+\/\/\s+/)[0].trim();
  const song = songPart(title).replace(FEATURED, ' ');
  const words = normalizeText(song).split(' ').filter(word => word && !VERSION_WORDS.has(word) && !/^(?:19|20)\d\d$/.test(word)).map(nameKey);
  const artist = words.length >= 3 ? '' : artistKeys(track)[0] ?? '';
  return `${artist}|${words.join(' ') || nameKey(track.title ?? '')}`;
}, byTitle);

const VERSIONS = {
  edit: /nightcore|sped[\s-]*up|speed[\s-]*up|slowed|reverb|bass\s*boost/iu,
  cover: /(?<!\p{L})(?:cover|кавер)(?!\p{L})/iu,
  live: /(?<!\p{L})(?:live|concert|концерт\p{L}*|наживо|вживую)(?!\p{L})/iu,
  remix: /remix|ремикс|ремікс|mash-?up|мэшап|мешап|bootleg/iu,
};

/** 'edit', 'cover', 'live', 'remix', or null for the song as it was released. */
export const versionOf = memo(title => Object.keys(VERSIONS).find(kind => VERSIONS[kind].test(title ?? '')) ?? null);

/** What nobody expects in a stream of songs. */
const NOT_A_SONG = /(?<!\p{L})(?:karaoke|432\s*hz|караоке|минусовка|мінусовка|8d|(?:type|trap|free)\s*beats?|(?:минус|мінус|бит|біт)\s+для|(?:рэп|реп)\s+(?:минус|мінус|бит|біт)|loop(?:ed)?|\d+\s*(?:hours?|часа?|часов|годин[аи]?)|non-?stop|megamix|mixtape|playlist|сборник|збірка|teaser|trailer|тизер|трейлер|snippet|сниппет|сніпет|сериал|серіал|tutorial|behind the scenes|how to play|(?:best|top|greatest) (?:songs|hits)|greatest hits|(?:лучши[ех]|популярны[ех]|найкращі|кращі|популярні)\s+(?:\p{L}+\s+){0,2}(?:пес[её]?н|пісн|хит|хіт)\p{L}*|(?:топ|top)[\s-]*\d+|мотивация|мотивація|в стиле|у стилі)(?!\p{L})/iu;
export const isSong = memo(title => !NOT_A_SONG.test(title ?? ''));

const HOLIDAY = /christmas|\bxmas\b|jingle bells?|\bsanta (?:claus|baby|tell me)|let it snow|sleigh ride|carol of the bells|happy new year|feliz navidad|нов(?:ый|ым) год|новогодн|рождеств|дед мороз|снегурочк|[её]лочк|нов(?:ий|им) р(?:ік|оком)|новорічн|різдв|дід мороз|ялинк|колядк|щедрик|щедрівк/iu;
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
