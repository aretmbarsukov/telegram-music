# Telegram Music

A mobile-first Telegram music library for managing YouTube playlists. The original browser prototype is preserved and served by the new Fastify application.

## Local development

Requirements: Node.js 22+ and npm. For a zero-setup preview with Fastify routes, Prisma, temporary PostgreSQL (PGlite), and mocked YouTube data:

```powershell
npm install
npm run dev:demo
```

Open `http://127.0.0.1:8787`. Create a playlist or import `https://www.youtube.com/playlist?list=PLdemo123`. The demo database is in memory and resets when stopped.

For persistent local data, start a PostgreSQL service, copy `.env.example` to `.env`, set `DATABASE_URL`, then run:

```powershell
npm install
npm run db:generate
npx prisma migrate deploy
npm run dev
```

1. Install dependencies: `npm install`.
2. Copy `.env.example` to `.env`; adjust values if needed. The sample database password is for local development only.
3. Start PostgreSQL: `docker compose up -d postgres`.
4. Generate Prisma client and apply schema: `npm run db:generate`, then `npm run db:push` (or use `npm run db:migrate -- --name init` for migration-based development).
5. Start the API and UI: `npm run dev`.
6. Open `http://127.0.0.1:8787`. Local API calls use the development-only identity from `DEV_AUTH_USER_ID`.

The sample `.env.example` explicitly enables `DEV_AUTH_ENABLED=true` and `YOUTUBE_MOCK_MODE=true` for local development. Set both to `false` in production; the application refuses to start in production if either is enabled. Dev identity is accepted only when the server has the toggle enabled and only for `DEV_AUTH_USER_ID`. On localhost, the frontend checks `/api/health` before using that identity. In Telegram it sends `initData` as `Authorization: tma …` and the server verifies its signature and age.

API errors are displayed and do not switch the app to browser-local prototype data. The standalone browser prototype remains available outside localhost/Telegram contexts.

## YouTube Data API

Create/configure a Google Cloud project and enable YouTube Data API v3. Put its key in the server-side `YOUTUBE_API_KEY` variable, never in browser code. The app imports public playlists only. API request attempts are reserved against a daily budget (default 9,000 units, configurable up to 10,000), and API retry/rate limits are bounded. Read the current official [YouTube Data API documentation](https://developers.google.com/youtube/v3) and [Developer Policies](https://developers.google.com/youtube/terms/developer-policies); configure and review the quota before real use. The worker refreshes metadata before day 30. Failed refresh marks cache stale; expiry clears only YouTube cache fields and preserves tracks, playlist entries, favorites, history and local titles. A later successful preview or sync restores metadata by video ID.

The home page also provides track search through the official Data API. Search is restricted to YouTube's Music category and embeddable videos, then checked against the returned video details for public visibility, non-live status, and a duration between 1 and 10 minutes; common podcast, radio, review, and film titles are excluded. These API metadata and title heuristics narrow results but cannot guarantee semantic music classification. Each search can use 100 quota units for `search.list` plus 1 for `videos.list`, and the authenticated route is rate-limited. Results play through the desktop player's HTML5 audio engine and can be saved to a selected personal playlist; the API reports existing playlist membership and rejects duplicates. No media is downloaded by default; the opt-in download path described below is limited to explicit playlist actions.

## Telegram bot and Mini App

Send `/web` to the bot to get a direct magic link and an “Open player” button for the lightweight standalone player. It opens `/web.html`, signs the user in with a 30-day token kept in the URL fragment/localStorage, and offers playlist selection and background playback. The responsive installable PWA includes search, favorites (stored on that device), shuffle/repeat, a sleep timer, keyboard shortcuts, and in-page playback controls. The web player streams audio and does not download tracks. Desktop browsers can install it as a window, and phones/tablets can add it to the home screen. Playback uses the server audio stream; no YouTube iframe is opened.

See the step-by-step [Telegram setup guide](docs/TELEGRAM_SETUP.md) for creating the bot, setting `BOT_TOKEN`, configuring the Mini App menu button, exposing local development over HTTPS, and choosing polling or production webhook mode. Bot handlers and the Fastify Mini App use the same Prisma `DATABASE_URL` and `User` rows. The backend verifies Telegram Mini App `initData` using the bot token. Never enable development identity in production.

## Playlist export and background listening

Every bot playlist card offers one-tap actions:

- **▶️ Слухати все** opens the Mini App with `?play=<playlistId>` and starts the queue.
- **🎧 Слухати у фоні** opens the original playlist in YouTube Music for synced playlists, or an official temporary YouTube playlist (`watch_videos?video_ids=…`, up to 50 videos) for local playlists. Locked-screen playback is provided by the official YouTube app and requires YouTube Premium; the Mini App itself pauses when its page is hidden.
- **⬇️ Завантажити .m3u** sends an extended M3U file containing official YouTube links. It is a portable link list, not an audio download.

The Mini App is a desktop-first player for Telegram Desktop and Telegram Web: a left sidebar (Home, My Vibe, Search, playlists, Import), a scrolling main view, an optional queue pane, and a sticky bottom player bar. Audio plays through two plain HTML5 `<audio>` elements (`public/js/audio-engine.js`) pointed at the Fastify proxy `/api/tracks/:id/audio-stream`; the next queued track is preloaded on the second element. Playback therefore needs `AUDIO_STREAM_PROVIDER_URL` (or locally downloaded audio); without it the UI shows a warning. When a stream fails (typically an expired signed URL) the player requests `?fresh=1` up to two times and resumes at the same position before skipping the track, and the proxy itself re-resolves once when the upstream answers 401/403/410. Keyboard: Space play/pause, ←/→ seek 5 s (Shift: 15 s), M mute. There are no background/lock-screen workarounds; background listening stays inside the official YouTube apps via the bot's link. The web player streams audio and does not save tracks.

For browser background playback, configure a working `AUDIO_STREAM_PROVIDER_URL`; if it is unavailable, the web player automatically uses the official YouTube player so the track still starts. The official YouTube app or YouTube Music handles locked-screen playback according to the user's YouTube plan.

The served UI uses modular `public/css/tokens.css` and `public/css/app.css`: Telegram theme variables with dark fallbacks, safe-area-aware mobile layout, skeleton loading states, track-cover fallbacks, and a glass-effect mini-player. The `(специально для Мухаммада)` / `(спеціально для Мухаммада)` dedication was removed; only the French `(spécialement pour Muhammad)` remains.

## Мой вайб / Мій вайб

`/vibe` in the bot and the **Мой вайб** tab in the Mini App build a personal selection from the user's liked tracks, playback history, and playlists. Favorites carry more profile weight than history; matching channels, title words, and duration shape the ranking, and already-liked tracks are removed when other recommendations exist. The UI serves batches of up to 20 tracks and automatically requests more as the active vibe queue nears its end, excluding tracks already queued. Discovery uses official YouTube Data API `search.list` pages for up to two favorite channels and caches each user's candidate pool for 10 minutes. Each search page costs 100 quota units; a refill request reads at most two pages and only when the current pool is nearly exhausted. If the daily budget or search is unavailable, the app continues with available library results and shows a notice. Vibe recommendations link to YouTube and do not save audio files.

## Background sync

In production (`NODE_ENV=production`), the API process starts the periodic sync loop itself, checking for due jobs every minute. A process-level overlap guard prevents two cycles from running at once, and the existing database claim prevents concurrent syncs of the same source. Render deployment therefore uses one web service for the API, Telegram webhook, and sync loop. For local development, `npm run worker` is still available as a separate process. Manual sync is available in the playlist page or through `/sync` in the bot.

## Render Free deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the one-service Render setup, HTTPS webhook and Mini App configuration, secure environment variables, and optional five-minute UptimeRobot monitor. Render Free sleeps after inactivity, so an external monitor may reduce cold starts but cannot guarantee 24/7 service or an SLA.

## Checks

- `npm run lint`
- `npm run typecheck`
- `npm test`
- `npm run build`
- `npx prisma validate`

Database-backed integration checks require PostgreSQL. Live Telegram and YouTube integration checks also require user-provided credentials. The Render Free service is deployed at [telegram-music-mhem.onrender.com](https://telegram-music-mhem.onrender.com); its homepage and health endpoint returned HTTP 200. Telegram commands, real YouTube import, and audible playback still need live verification. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for deployment and free-plan limits.
