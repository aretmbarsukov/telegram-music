// Deterministic answers for the YouTube Data API endpoints lib/youtube.js uses.
const catalog = [
  ['60ItHLz5WEA', 'Alan Walker - Faded', 'Alan Walker', 'PT3M32S'],
  ['9bZkp7q19f0', 'PSY - Gangnam Style', 'officialpsy', 'PT4M13S'],
  ['kJQP7kiw5Fk', 'Luis Fonsi - Despacito', 'Luis Fonsi', 'PT4M42S'],
  ['aqz-KE-bpKQ', 'Big Buck Bunny', 'Blender', 'PT9M56S'],
  ['podc0000001', 'Music podcast', 'Luna Demo', 'PT5M'],
  ['long0000001', 'Two hour mix', 'Luna Demo', 'PT2H'],
];
// Songs for My Vibe: 32 made-up artists in three languages, three songs each.
const NAMES = ['Північне сяйво', 'Тихий океан', 'Місто снів', 'Вільні птахи', 'Нічной эфир', 'Белый шум города', 'Чёрный кот', 'Синие крыши',
  'Neon Harbor', 'Paper Moons', 'Velvet Static', 'Glass Rivers', 'Copper Sky', 'Lunar Tides', 'Echo Garden', 'Silver Pines',
  'Amber Lane', 'Polar Lights', 'Wild Meadow', 'Static Bloom', 'Night Ferry', 'Golden Hour', 'Slow Comet', 'Tiny Planets',
  'Red Canyon', 'Blue Lantern', 'Quiet Storm', 'Summer Radio Club', 'Fern & Fox', 'Coral Drive', 'Ivory Coastline', 'Second Dawn'];
const SONGS = { uk: ['Світанок і ми', 'Дорога додому', 'Їхній голос'], ru: ['Ты и дождь', 'Рассвет был', 'Крылья'], en: ['Afterglow', 'Midnight Drive', 'Hold On'] };
const songs = NAMES.flatMap((name, artist) => SONGS[artist < 4 ? 'uk' : artist < 8 ? 'ru' : 'en'].map((song, index) =>
  [`song${String(artist).padStart(3, '0')}000${index}`, `${name} - ${song}`, name, `PT3M${10 + index}S`]));
const everything = [...catalog, ...songs];
const GENRES = ['Pop_music', 'Rock_music', 'Hip_hop_music'];
const channelIdOf = title => `UC${title.replace(/\s/g, '')}`;
const video = ([id, title, channelTitle, duration, views = 10_000 * (1 + (Number(id.slice(4, 7)) || 0) ** 3), { language, ageDays } = {}]) => ({
  id,
  snippet: {
    title, channelTitle, channelId: channelIdOf(channelTitle), liveBroadcastContent: 'none',
    ...(language ? { defaultAudioLanguage: language } : {}), ...(ageDays ? { publishedAt: new Date(Date.now() - ageDays * 86_400_000).toISOString() } : {}),
  },
  contentDetails: { duration },
  status: { embeddable: true, privacyStatus: 'public' },
  statistics: { viewCount: String(views) },
  ...(id.startsWith('song') ? { topicDetails: { topicCategories: ['Music', GENRES[Number(id.slice(4, 7)) % 3]].map(name => `https://en.wikipedia.org/wiki/${name}`) } } : {}),
});

export function createFakeYouTube() {
  const extra = [];
  const fake = {
    calls: [],
    fail: null, // { status, reason } makes every request fail
    // Ids of the mix of a video; null: YouTube has no mixes.
    similar: videoId => {
      const start = Math.max(0, songs.findIndex(([id]) => id === videoId));
      return Array.from({ length: 48 }, (_, index) => songs[(start + 1 + index) % songs.length][0]);
    },
    playlist: ['60ItHLz5WEA', '9bZkp7q19f0', 'kJQP7kiw5Fk'],
    /** Ids of the music charts by country; the others have the same one. */
    charts: {},
    /** One more video for a test; returns its id. `details`: { language, ageDays } */
    addSong(id, title, channel, views, details) {
      extra.push([id, title, channel, 'PT3M20S', views, details]);
      return id;
    },
    async fetch(raw) {
      const url = new URL(raw);
      const path = url.pathname.split('/').at(-1);
      fake.calls.push(path);
      if (fake.fail) return respond(fake.fail.status, { error: { errors: [{ reason: fake.fail.reason }] } });
      const params = url.searchParams;
      switch (path) {
        case 'playlists':
          return respond(200, { items: [{ id: params.get('id'), snippet: { title: 'Luna demo playlist' }, contentDetails: { itemCount: fake.playlist.length }, status: { privacyStatus: 'public' } }] });
        case 'playlistItems': {
          const listId = params.get('playlistId');
          if (/^UUL[PF]/.test(listId)) { // the popular and the latest videos of a channel
            const found = [...songs, ...extra].filter(([, , channel]) => channelIdOf(channel) === `UC${listId.slice(4)}`);
            if (listId.startsWith('UULF')) found.reverse();
            if (!found.length) return respond(404, { error: { errors: [{ reason: 'playlistNotFound' }] } });
            return respond(200, { items: found.map(([videoId]) => ({ contentDetails: { videoId } })) });
          }
          if (params.get('part') === 'contentDetails') { // the automatic mix of a video
            if (!fake.similar) return respond(404, { error: { errors: [{ reason: 'playlistNotFound' }] } });
            return respond(200, { items: fake.similar(listId.slice(2)).map(videoId => ({ contentDetails: { videoId } })) });
          }
          const start = Number(params.get('pageToken') ?? 0);
          const items = fake.playlist.slice(start, start + 50).map(id => {
            const [, title, channel] = everything.find(entry => entry[0] === id) ?? [id, `Track ${id}`, 'Luna Demo'];
            return { id: `item-${id}`, snippet: { title, channelTitle: 'Playlist owner', videoOwnerChannelTitle: channel, videoOwnerChannelId: channelIdOf(channel) }, contentDetails: { videoId: id } };
          });
          return respond(200, { items, ...(start + 50 < fake.playlist.length ? { nextPageToken: String(start + 50) } : {}) });
        }
        case 'videos': {
          const chart = fake.charts[params.get('regionCode')];
          const ids = params.get('id')?.split(',') ?? chart;
          const found = (ids ? [...everything, ...extra] : catalog).filter(entry => !ids || ids.includes(entry[0]));
          if (chart) found.sort((a, b) => chart.indexOf(a[0]) - chart.indexOf(b[0]));
          return respond(200, { items: found.map(video) });
        }
        case 'search':
          return respond(200, { items: (/[а-яіїєґ]/i.test(params.get('q')) ? songs.slice(0, 24) : [...catalog, ...songs.slice(24, 68)]).map(([videoId]) => ({ id: { videoId } })) });
        default:
          return respond(404, null);
      }
    },
  };
  return fake;
}

const respond = (status, body) => ({ ok: status === 200, status, json: async () => body });
