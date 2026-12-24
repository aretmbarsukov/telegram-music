# Project instructions

Read `docs/HANDOFF.md` and `docs/NEXT_AGENT_PROMPT.md` before continuing work. Keep this document factual: never claim an integration works without credentials and a real test. Use only YouTube Data API for metadata. On 2026-12-12 the owner asked to rebuild the Telegram Mini App as a desktop player; after deployment the owner turned the server audio stream off, so the Mini App plays only through the official YouTube IFrame Player API. The standalone `/web` player was removed. On 2026-12-23 the owner asked to adapt the Mini App to every phone as well; the background tricks removed on 2026-12-12 stay removed. On 2026-11-29 the owner requested an opt-in server-side playlist download path using yt-dlp; see docs/HANDOFF.md — it is the only exception to the former "never download or extract media" rule, and the IFrame remains the fallback. Keep secrets out of source control. Update handoff notes after meaningful changes.

## Telegram Serverless

Since 2026-12-22 the backend is being moved to Telegram Serverless: `tgcloud/` replaces `src/`. Read `docs/TELEGRAM_SERVERLESS.md` first, and `node_modules/@tgcloud/cli/src/templates/docs/tgcloud-sdk.md` for the SDK. Code in `tgcloud/` is plain JavaScript that may import only `sdk`, `sdk/db` and other `tgcloud/` files (relative path with `.js`): no npm packages, Node or browser globals, timers, foreign keys or transactions. Run `npm run lint` and `npm run tg:test` after a change. Never read or commit `.tgcloud/`.

## Luna for Windows

`desktop/` is the Windows app; read `desktop/README.md`. It shows the live `public/` page, so changes to `window.lunaDesktop` must keep working with installed versions.

## Luna for televisions

`tv/` holds the apps for LG and Android TV; read `tv/README.md`. `public/tv.html` and `public/tv/` are generated: run `npm run tv:build` after a change in `public/index.html`, `public/i18n.js`, `public/js/` or `tv/src/`, and commit the result. Never commit the key that signs the APK.
