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
  es: [
    ['Bad Bunny', 'UCmBA_wu8xGg1OfOkfW13Q0Q'],
    ['KAROL G', 'UCZuPJZ2kGFdlbQu1qotZaHw'],
    ['Quevedo', 'UCYEmGiiM21tGuCEtDJTfP1w'],
    ['Feid', 'UCoMlNw7o21I7LqL4OsjSYAg'],
    ['Rauw Alejandro', 'UC_Av98lDjf5KvFib5elhpYg'],
    ['ROSALÍA', 'UCQt9awGIFZeldFsATZNeJag'],
    ['Aitana', 'UCtakZatUqY-XaihWfMnz07w'],
    ['Shakira', 'UCYLNGLIzMhRTi6ZOLjAPSmw'],
    ['Anuel AA', 'UCRI7hheejBbWS6etTNwMT0g'],
    ['Myke Towers', 'UCLk8IJ1TwI7Xl7UUfAD8xPQ'],
    ['Ozuna', 'UCjIA3wwhi0QjSOXAZwOXbPA'],
    ['J Balvin', 'UCt-k6JwNWHMXDBGm9IYHdsg'],
    ['Romeo Santos', 'UCyxbZF7_PK4nLiexj0kkCNg'],
    ['Peso Pluma', 'UCzrM_068Odho89mTRrrxqbA'],
    ['Bizarrap', 'UCmS75G-98QihSusY7NfCZtw'],
    ['Morat', 'UCvQwfdlOR55OO82gFWJCnWQ'],
    ['Lola Indigo', 'UCX-dnA-fM_Udj_XyUY1XNnA'],
    ['Ana Mena', 'UCL2Z6dm0rDoV_er7y30TuRw'],
    ['Omar Montes', 'UC-1BnbAPgInTpJiEi3z2d4A'],
    ['JC Reyes', 'UCca7FqUEssNMZueJT8Jn4KA'],
    ['Dellafuente', 'UCwNXmdL8oVfJgXXHE6gk7_Q'],
    ['Maluma', 'UCFkoPRmuxqr37jvGmmpzhzQ'],
    ['Sebastián Yatra', 'UCssFxr-IdIa-wpG3jUXYrmw'],
    ['Manuel Turizo', 'UC5Jn-9jqrVvKm9Hx0WW8Pgw'],
    ['Beéle', 'UCYAQgXVSRzUeNo34-RJOWUw'],
    ['Kapo', 'UCMuUGNq6D6FJXVss3yayfpQ'],
    ['Blessd', 'UCb164jMdHd94O34bASFbI3Q'],
    ['Ryan Castro', 'UCU4Zw6BTodIqGYUpvlaLD5A'],
    ['Eladio Carrion', 'UC0_95MpNlRz9x7JmsXBClZA'],
    ['Mora', 'UCv0Gdfwyin6w3vbpZnEpmrQ'],
    ['Omar Courtz', 'UCNE09tmvAQYCixy5cY_zo9A'],
    ['De La Rose', 'UCjT-0Qw3dMkqh5a1-9FC3fg'],
    ['Young Miko', 'UCcsuP-RU90LNZBluSJNJXiQ'],
    ['Emilia', 'UC4osEqmcQL5d1UYJVft-klA'],
    ['TINI', 'UCJusEPcWIH9EyYSCqGP-1ew'],
    ['Maria Becerra', 'UCEcb76oxfjpX5eGysQCHvcA'],
    ['Nicki Nicole', 'UCEMoAW9Qk0HrZqLxV5BFhDw'],
    ['Duki', 'UCJUYcEdvnYFGajHBW0Nao3w'],
    ['Trueno', 'UCR8xLrhLmZoMirYnjj4zEWg'],
    ['Fuerza Regida', 'UCFLI6KAjrKRtydD7KqiYvAw'],
    ['Natanael Cano', 'UCW2_ESwKrYgSjqQjrR09n0g'],
    ['Junior H', 'UCRRmSKkhOKEO6vIBaxG-ejA'],
    ['Tito Double P', 'UCj1EfO3tUyVxOPnWlyKCBBQ'],
    ['Grupo Frontera', 'UCKsN6xyJ2w8g7p4p9apXkYQ'],
  ],
};
/** So many of a language are offered; of the others only the songs are looked up. */
const SHOWN = 16;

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
  return [first, ...Object.keys(OFFERED).filter(key => key !== first)].map(key => ({ language: key, names: OFFERED[key].slice(0, SHOWN).map(([name]) => name) }));
}

export const MAX_ARTISTS = 12;
const key = userId => `vibe-artists:${userId}`;

export const loadArtists = async userId => await kv.get(key(userId)) ?? [];
export const saveArtists = (userId, names) => kv.set(key(userId), names);

/** `[{ name, language, channelId }]`: what is known about the chosen artists. */
export const describeArtists = names => names.map(name => ({ name, language: null, channelId: null, ...known.get(nameKey(name)) }));
