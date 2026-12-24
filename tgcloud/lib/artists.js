import { kv } from 'sdk';
import { nameKey, splitNames } from './songs.js';

/**
 * The artists My Vibe offers a new listener, by language. The channel is where
 * YouTube has their songs; without one they are found by a search, which costs
 * a hundred times more. Order: the name shown, the channel ID.
 */
const OFFERED = {
  uk: [
    ['Океан Ельзи', 'UCjJ-oj2aJTINILYLDv2MFEQ'],
    ['Скрябін', 'UCM-nxR-OkVDuMJw82YBRrnA'],
    ['KALUSH', 'UCWJULrY4qhbj0pqnNOrYETg'],
    ['SadSvit', 'UCClKCwSrVu5hwP5ZgzvgLhQ'],
    ['Жадан і Собаки', 'UC653Pej0hCWRoBI52lfhvXg'],
    ['Артем Пивоваров', 'UC0epWL_U_mWZtLJnWmutUyw'],
    ['THE HARDKISS', 'UCgJxsxqbS_lQ3Y-_gbEq-lA'],
    ['MONATIK', 'UCYfMttB5X1awKZFDZIL8uVw'],
    ['Wellboy', 'UCkI0W5JGR4eqJA-Qt1rNx1Q'],
    ['DOROFEEVA', 'UCVAbBvins_GOfl0O7FegnGQ'],
    ['Klavdia Petrivna', 'UCuqqkthaiNSg5NyQd_B8oVw'],
    ['YAKTAK', 'UCMMs0OvFlKwAh___uKNoB1w'],
    ['alyona alyona', 'UCX74kjhVcdu05Dm54BnQgyw'],
    ['Антитіла', 'UCaA2YF_NAtTOngsBRpZKieA'],
    ['Бумбокс', 'UCqNDUcjSClfL2QKx_W9HRmg'],
    ['Jerry Heil', 'UCCf5_svdP2LGjhgt6nfXXYg'],
  ],
  ru: [
    ['MACAN', 'UC7W-qfitCXK7GodvTne2VKQ'],
    ['Баста', 'UCthfjHehYgSyhf8ONjzJMUw'],
    ['HammAli & Navai', 'UCTw-VCsIbDE1V7lGyt4-m3w'],
    ['ANNA ASTI', 'UCT0lY7ZHQD7ecRiMpeyYHUQ'],
    ['Miyagi & Эндшпиль', 'UCApdP81v1rMFGiFUq-A7vBQ'],
    ['Скриптонит'],
    ['Макс Корж', 'UC1HJy3m76-yikrSMfljk21Q'],
    ['JONY', 'UC2p_NHNHVQXHBHwWz0Ft0PA'],
    ['MORGENSHTERN', 'UCWnqnojAgMdN0fQpr_xByJw'],
    ['Zivert', 'UCSSBxO-_qQgZq4tZhMQF1bQ'],
    ['Кино'],
    ['Король и Шут', 'UCKSClb5P4hMTmNeynTzEm7A'],
    ['Мот', 'UCKKsIRc-1LytrgiPLTKmNDQ'],
    ['The Limba', 'UCtOyXsp5nASzOuDyBCYCBbA'],
    ['Гуф', 'UCKfgKEH2uIy8rrQZcoTD6bQ'],
    ['Три дня дождя', 'UCL--XzbPTDS6MIJvO5R97ZQ'],
  ],
  en: [
    ['The Weeknd', 'UC0WP5P-ufpRfjbNrmOWwLBQ'],
    ['Billie Eilish', 'UCiGm_E4ZwYSHV3bcW1pnSeQ'],
    ['Eminem', 'UCfM3zsQsOnfWNUppiycmBuw'],
    ['Drake', 'UCByOQJjav0CUDwxCk-jVNRQ'],
    ['Dua Lipa', 'UC-J-KZfRV8c13fOCkhXdLiQ'],
    ['Rihanna', 'UCcgqSM4YEo5vVQpqwN-MaNw'],
    ['Imagine Dragons', 'UCT9zcQNlyht7fRlcjmflRSA'],
    ['Coldplay', 'UCDPM_n1atn2ijUwHd0NNRQw'],
    ['Bruno Mars', 'UCoUM-UJ7rirJYP8CQ0EIaHA'],
    ['Linkin Park', 'UCZU9T1ceaOgwfLRq7OKFU4Q'],
    ['Queen', 'UCiMhD4jzUqG-IgPzUmmytRQ'],
    ['Metallica', 'UCbulh9WdLtEXiooRcYK7SWw'],
    ['Ed Sheeran', 'UC0C-w0YjGpqDXGB8IHb662A'],
    ['Ariana Grande', 'UC9CoOnJkIBMdeijd9qYoT_g'],
    ['Travis Scott', 'UCtxdfwb9wfkoGocVUAJ-Bmg'],
    ['Taylor Swift', 'UCqECaJ8Gagnn7YCbPEzWH6g'],
  ],
};

const known = new Map(Object.entries(OFFERED).flatMap(([language, artists]) =>
  artists.map(([name, channelId = null]) => [nameKey(name), { language, channelId }])));

/** The channel of every offered artist, "HammAli & Navai" under both names. */
export const channelByArtist = new Map([...Object.values(OFFERED)].flat().flatMap(([name, channelId]) =>
  (channelId ? splitNames(name).map(part => [nameKey(part), channelId]) : [])));

/** The channels of the offered artists who mostly sing in `language`. */
export const channelsIn = language => (OFFERED[language] ?? OFFERED.en).flatMap(([, channelId]) => channelId ?? []);

/** The offer, the listener's own language first. */
export function offeredArtists(language) {
  const first = OFFERED[language] ? language : 'en';
  return [first, ...Object.keys(OFFERED).filter(key => key !== first)].map(key => ({ language: key, names: OFFERED[key].map(([name]) => name) }));
}

export const MAX_ARTISTS = 12;
const key = userId => `vibe-artists:${userId}`;

export const loadArtists = async userId => await kv.get(key(userId)) ?? [];
export const saveArtists = (userId, names) => kv.set(key(userId), names);

/** `[{ name, language, channelId }]`: what is known about the chosen artists. */
export const describeArtists = names => names.map(name => ({ name, language: null, channelId: null, ...known.get(nameKey(name)) }));
