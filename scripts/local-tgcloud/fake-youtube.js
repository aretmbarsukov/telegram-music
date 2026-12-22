// Deterministic answers for the YouTube Data API endpoints lib/youtube.js uses.
const catalog = [
  ['60ItHLz5WEA', 'Alan Walker - Faded', 'Alan Walker', 'PT3M32S'],
  ['9bZkp7q19f0', 'PSY - Gangnam Style', 'officialpsy', 'PT4M13S'],
  ['kJQP7kiw5Fk', 'Luis Fonsi - Despacito', 'Luis Fonsi', 'PT4M42S'],
  ['aqz-KE-bpKQ', 'Big Buck Bunny', 'Blender', 'PT9M56S'],
  ['podc0000001', 'Music podcast', 'Luna Demo', 'PT5M'],
  ['long0000001', 'Two hour mix', 'Luna Demo', 'PT2H'],
];
const video = ([id, title, channelTitle, duration]) => ({
  id,
  snippet: { title, channelTitle, channelId: `UC${channelTitle.replace(/\W/g, '')}`, liveBroadcastContent: 'none' },
  contentDetails: { duration },
  status: { embeddable: true, privacyStatus: 'public' },
});

export function createFakeYouTube() {
  const fake = {
    calls: [],
    fail: null, // { status, reason } makes every request fail
    playlist: ['60ItHLz5WEA', '9bZkp7q19f0', 'kJQP7kiw5Fk'],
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
          const start = Number(params.get('pageToken') ?? 0);
          const items = fake.playlist.slice(start, start + 50).map(id => {
            const [, title, channel] = catalog.find(entry => entry[0] === id) ?? [id, `Track ${id}`, 'Luna Demo'];
            return { id: `item-${id}`, snippet: { title, channelTitle: 'Playlist owner', videoOwnerChannelTitle: channel, videoOwnerChannelId: `UC${channel.replace(/\W/g, '')}` }, contentDetails: { videoId: id } };
          });
          return respond(200, { items, ...(start + 50 < fake.playlist.length ? { nextPageToken: String(start + 50) } : {}) });
        }
        case 'videos': {
          const ids = params.get('id')?.split(',');
          return respond(200, { items: catalog.filter(entry => !ids || ids.includes(entry[0])).map(video) });
        }
        case 'search':
          return respond(200, { items: catalog.map(([videoId]) => ({ id: { videoId } })) });
        default:
          return respond(404, null);
      }
    },
  };
  return fake;
}

const respond = (status, body) => ({ ok: status === 200, status, json: async () => body });
