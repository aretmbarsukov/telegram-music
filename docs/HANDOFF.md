# Handoff — 2026-12-22

## The phone as a remote control — 2026-12-24

- Owner request: control Luna on the television and on the laptop from the phone, because the TV's remote is not always handy and the laptop may be far away.
- Luna on a phone or tablet (`isHandheld` in `main.js`) shows the player it controls in the place of its own: `queue.mirror()`, `state.playback` and `sound` come from there, and every action asks `remote.send(…)` first, which is false when nothing is controlled. **A new action of the player needs the same line**, and its name in `COMMANDS` (`tgcloud/lib/remote.js`) and `remoteCommands`. Its own queue comes back with "Here" in the list of devices.
- Televisions, the Windows app and the Mini App on computers report to `reportPlayer` every 5 s (10 s after ten idle minutes, 1 s while a phone looks) and get the commands with the answer. Everything lies in `cache`, so there is no migration. The platform documents neither pushes nor limits for requests; ntfy.sh allows too few messages a day for this.
- A command carries an id; `done` in the report says which was the last. Until then the phone keeps showing what it asked for. After 30 s of silence a player counts as closed. Commands older than 30 s are dropped.
- These calls are `quiet`: they never ask to sign in and show no banner. After a 401 a player stops them until `bootstrap()` runs again.
- Checked in Chromium with a television, a computer and a phone, a small phone, a phone held sideways and a tablet next to each other on the local server, with a stand-in for YouTube: "next" arrived in under half a second. **Not checked: real devices, the real server and its delays, the page inside Telegram.** The Mini App on a computer may answer late, or drop out of the list, while its window is hidden and silent, because browsers slow such pages down.

## Luna for televisions — 2026-12-24

- Owner request: a TV app that installs on LG through Developer Mode and on Android TV as an APK, a version made for televisions with every function; the interface may change for televisions only.
- Everything is in `tv/`; read `tv/README.md` first. Both apps are thin and open `/tv.html` of the hosting, which `npm run tv:build` makes from `public/` and `tv/src/`. **After a change in `public/index.html`, `public/js/` or `public/i18n.js` run it and commit the result**, or `tv.test.js` fails.
- `main.js` knows a television only as `tv` (`tv-bridge.js`): it takes the layout of a phone (menus, the big player), draws long lists 60 rows at a time, and exports `app` for the remote control.
- Signing in: QR code, bot, Mini App, then the encrypted Telegram data through ntfy.sh, because the platform answers nothing without Telegram's signature. `connectTv` is the new endpoint; `tgcloud.jsonc` lets the page listen to ntfy.sh.
- Checked with a simulated remote control in Chromium 67, 80, 88 and a current one, at 1920 × 1080 and 960 × 540, in both themes, with a stand-in for YouTube and for the relay. The real ntfy.sh handed a box over in 0.3 s and lets pages of other sites listen. **Not checked: a real television, the sign-in with the real bot, and how long Telegram accepts the data.** `.github/workflows/tv.yml` drives the APK on virtual Android TV 12 and 14: passed on 2026-12-24, with a stand-in for YouTube, which refuses GitHub's computers.
- Live: b5f3156 as revision 14 (found on the bot on 2026-12-24; not recorded who pushed it), then cb2dfd3 with the PC sign-in fix as revision 15 the same day. Later deploys have to contain cb2dfd3; pushing b5f3156 brings revision 14 back. The hosting answers `/tv.html` with a 308; the start page of the LG app was checked against such a redirect.
- Owner request (2026-12-24): no signing in every day. Telegram's server takes the signed data for less than 27 hours and only Telegram can sign new data, so every Luna that opens in Telegram or in the Windows app sends its own data to the televisions of that person (`renewTelevisions()` in `public/js/main.js`, `tgcloud/lib/televisions.js`, `tv/src/connect.js`; how: `tv/README.md`). Tested with a stand-in relay, not yet live. A television that signed in before this version has to scan the code once more. `tgcloud/` changes without a migration.

## What is live

- Since 2026-12-24, 10:44 UTC the bot runs merge commit 275c7a9 (revision 12): this branch up to fa2f333 (loved artists first, the layout for phones) with the PC sign-in and PC app of PR #21. The next version has to contain it; pushing 5dfd98a brings revision 11 back.
- Waiting for the owner's go-ahead: one language at a time, My Vibe in Spanish, moods and activities that know the songs. No change of the database. After that push run `npx tgcloud run tasks/setup "{}"` once.

## One language at a time — 2026-12-24

- Owner report: the app was in Russian, but My Vibe said «Під твої налаштування». Whatever came from the server was in Ukrainian: the captions of tracks, the notes of My Vibe, errors, and the whole bot.
- The server sends no words to the app any more, only codes: `why` of a track (`{ code, names | title }`), `note` of My Vibe, and `code` in the parameters of an `EndpointError` (the list is `ERRORS` in `tgcloud/lib/errors.js`; its English messages are for the log). The words are in `public/i18n.js` as `why_…`, `note_…` and `error_…` in Russian, Ukrainian and French. A new code needs its words there; tests compare both sides, and look for texts written straight into the code. An unknown code (of a server newer than the page) shows nothing, or "something went wrong" for an error.
- The fields got new names on purpose (`reason` and `notice` before): a page still open from the version before shows no caption instead of "[object Object]".
- `main.js` keeps what stays on the page as an error or as `[key, vars]` and puts it into words when it draws (`inWords`), so a change of the language is seen at once, also in the middle of a track.
- The bot has its texts in `tgcloud/lib/texts.js`. It writes in `users.language`: the app tells its language with `getMe` when it opens and when it is changed there. Before somebody opens the app, the bot takes the language of their Telegram (Russian for others than these three). `lib/chat-menu.js` then sets the commands and the button beside the message field for that one chat and remembers in the cache that it did. What Telegram shows to everybody else comes from `tasks/setup`: after a change of the commands run `npx tgcloud run tasks/setup "{}"` once.
- The app itself still starts in Russian for new people, whatever language their Telegram has.
- Checked in Chromium, at 1280 px and as a phone, with marks around every translation: no text without marks is left except names, titles and links. Titles that YouTube gives to missing videos ("Deleted video") are translated, too.

## My Vibe in Spanish, new popular songs first — 2026-12-24

- Owner request: "a Spanish My Vibe, so that new popular songs come out there". It is one more language in the settings of My Vibe. Somebody whose Telegram is in Spanish gets its charts and searches without a choice.
- New hits lead: the music charts of Spain, Mexico, Argentina and Colombia (kept for a day), the latest songs of ten of the 78 Spanish-speaking artists with a known channel (`artists.js`; others after every track and at every start), then the latest and the most viewed songs of whoever is in the charts (`hitTiers` in `my-vibe.js`). `hitValue` in `wave.js` ranks by views a month and by age. The next song is drawn by lot from the eight best (`LOT`), because the biggest hit was first in 24 of 26 starts before.
- Whether a song is Spanish: the language YouTube tells, a list of singers and the words of the title vote (`spanish.js`). Names of artists are no words, or "Lana Del Rey" would be Spanish. In a chart only what speaks against Spanish counts.
- With a mood or an activity (`moodHitTiers`): the same charts next to the latest and most viewed songs of artists who usually sing like that. A new song is in no list of moods, so its singer and the words of its title have to do (`TITLE_SAYS` in `moods.js`: 88 % of the known Spanish songs with a word like "olvidar" or "soledad" are sad), and less is asked of it (`LIKELY`) than of an old song (`FITS`). By the known songs, about two of three let in that way have the mood. After every old song a new one has its turn (`isNew` in `pickNext`): by the score alone the old ones, whose mood is known, won nearly always, and "happy" had no new song at all.
- Searches for sad or calm songs of the last months are no source: lyric copies, shorts and lullabies.
- Checked three times read-only with the real YouTube. Without a mood 39 of the 40 songs in eight starts were new, all Spanish, with six different first songs. With moods and activities 32 of 60 were new, the moods mostly right by title; about half of the new calm ones are acoustic or orchestral versions of older songs. A request took 190 to 800 ms.
- The channel IDs were looked up by handle and checked by the most viewed songs. Ivan Cornejo, Xavi, Rels B, Álvaro de Luna, Marco Antonio Solís, Cris MJ, El Alfa, L-Gante and Oscar Maydon have none, because only strangers were found under their names.

## Moods and activities know the songs — 2026-12-24

- YouTube has no word for the mood of a song, and its search for one brings whatever has the word in its title. So `tgcloud/lib/song-moods.js` holds 3367 well-known songs of 414 artists (1900 of them in Spanish), labelled by hand on two scales: calm or energetic, sad or happy. `moods.js` reads it. Every upload of a song gets its label; a slowed version counts as calmer, a remix as livelier. For the other songs the labelled ones of the same artist speak, and those in the same lists of similar tracks (`near` of the taste map).
- With a mood or an activity the stream is now the usual one, but only with songs that fit: new songs of loved artists, about every 7th the listener's own. When fewer than 12 artists could play, the popular songs of the offered artists in the listener's language come in (2 quota units each, only those known to fit), and only then the searches of before (100 units each). What only a search found plays when nothing better is there, and what is known to be the opposite never does, not even when the wish gets wider.
- "Sad" alone leaves out angry songs; together with "workout" it means just those.
- An activity without a mood has its own idea of what fits (`FIT_FOR` in `moods.js`): waking up wants happy and neither loud nor sleepy, the road lively and never sad, work calm with the sad songs last, a workout energy, sleep calm. Before, each was just one of the four moods: the road and a workout "energetic", work and sleep "calm".
- Children's songs and white noise are no songs for the stream (`NOT_A_SONG`).
- To check a change on the real library without a deploy: `npx tgcloud run tasks/tryVibe "{ settings: { mood: 'calm' }, count: 20 }"` runs the local code and returns the reason, title and channel of what would play for the listener with the most plays. It records no plays.
- Of 189 songs the owner really played, 25 % have a label and 30 % more get a mood from their artist alone. Moods are not used without a wish: in 218 first plays a song in the mood of the last liked one was not liked more often than another.
- A new well-known song needs one entry in `song-moods.js`; a test checks its form.

## A layout for phones, and the playing track of My Vibe — 2026-12-24

- Owner requests on the evening of 23 December: another look for the block under the pause, a smoother background, a time line that moves smoothly, and every phone version usable "with all problems in mind". The last one ends the rule "computers only" of 12 December; the background tricks removed then stay removed, and `player-ui.test.js` still forbids them.
- Until now a phone got the page of the computer, squeezed: titles of a few letters, buttons that waited for a pointer above them, no way to language and look. `app.css` now has three blocks. "Fingers" (`(hover: none), (max-width: 760px)`) makes everything at least 44 px high, plays the whole row and moves its buttons into a menu behind the dots. "Phones" (`(max-width: 760px), (max-height: 500px) and (hover: none)`, the same query as `phone` in `main.js`) has the menu at the bottom, a small player and the player over the whole screen. "Sideways" (`(max-height: 500px) and (min-width: 560px) and (hover: none)`) puts the menu on the left. Tablets keep the page of the computer with the rows for fingers.
- `public/js/gestures.js`: up and down open and close the player, left and right change the track, a finger drags the lines of the queue by their handle. A long press on a row opens its menu (Android sends `contextmenu`, an iPhone does not). `openMenu` in `main.js` builds the menus from the buttons that a computer shows, so a new button of a row appears in both.
- Telegram: its back button closes what lies on top first and goes home when there is nothing to go back to; `disableVerticalSwipes` keeps Telegram from dragging the page away; `--safe-top` and `--safe-bottom` in `tokens.css` join the insets of the browser and of Telegram. Fields have 16 px, because an iPhone zooms into smaller ones. The search opens the keyboard by itself only where there is a mouse, and the bars leave while somebody types.
- `youtube-player.js` sends `blocked` when the phone wants a tap on the video before it sounds (`onAutoplayBlocked`, or 8 seconds without a start). Then the hidden video comes to the middle of the screen with a line that says so. Telegram's own apps should not need this; it is a safety net.
- The big picture of the open player is `maxresdefault.jpg` when the video has one, else the small cover.
- `public/js/play-line.js` moves every line of time with one browser animation as long as the track and corrects it only when the player is more than 0.4 s away. In My Vibe the block of the playing track is that line: it fills from the left. The light behind draws every picture of a 60 Hz screen (every second one at 120 or 144 Hz) in at most 200 thousand pixels, fewer where the graphics card is slow.
- Long lists: rows out of sight are skipped (`content-visibility`), and a like changes only its hearts instead of building the list anew. With 1000 rows and a processor six times slower than the test machine, a like took 1 s before and nothing measurable now, starting a track 1 s before and 0.14 s now; opening such a list still takes about 1 s.
- Checked in Chromium with touch at 320 × 480 to 430 × 840, sideways at 640 × 300 and 844 × 340, as a tablet and as a narrow window with a mouse, in both themes, with very long titles; every gesture was sent as real touches. Not checked: a real phone, the page inside Telegram on a phone, and how fast the light is there.

## My Vibe plays loved artists first — 2026-12-24

- Owner report: "My Vibe" chose terribly after the last change, only skips. The owner's plays say why. New songs by artists they love are liked in 36 to 45 % of the first plays, songs by unknown artists in 13 to 18 %, and 77 % of the unknown ones in My Vibe were skipped within ten seconds. Yet the learning version played more and more strangers: every play lowered an artist (`fatigue`), each skip pushed the loved artists further down, and a stranger with a loose link to one loved song could win. Plays do not wear a loved artist out: those heard often in the last 40 tracks were liked as much as the others.
- `wave.js` now fills the stream by kind. The rule is a new song of a loved artist; about every 7th track is one of the listener's own and about every 7th a stranger (`OWN_EVERY`, `STRANGER_EVERY`; what the listener usually likes moves both between every 2nd and every 12th). A stranger's song plays only with a real match (`MATCH`): similar to several loved songs, in a language and genre the listener has, and known to people. The same goes for one that only fills in while all loved artists wait for their turn: when none fits, a loved artist comes a little sooner. After four quick skips in a row (`CAREFUL_AFTER` in `my-vibe.js`) no strangers come until something is heard.
- An artist returns after 6 to 12 tracks, drawn anew each time, a stranger after 25. The last 5 tracks push the next one towards other directions, the last 40 only slightly towards other artists.
- The taste map takes 40 artists (24 before). A map with other rules is built anew (`RULES` in `taste.js`).
- Names and copies (`songs.js`): "Баста и Бумбокс" are two artists; an upload that does not say who sings is the same recording as another with the same name and length (2 seconds apart at most); a "Topic" channel names the artist, "Release" and "Various Artists" name nobody.
- The settings: "unfamiliar" leaves out every loved artist, and the broad searches follow the chosen language.
- The player takes any answer that is still useful (`public/js/turns.js`). With quick skips the answers used to be thrown away, because a newer request had already begun, and the old queue played on.
- Checked four times on the owner's real library without a deploy: of the first 100 tracks 77 to 84 were new songs of loved artists, 11 to 13 the listener's own, 5 to 10 of strangers; no copies, no foreign strangers; a request took about 170 ms, as before. In "unfamiliar" no loved artist came, but only about the first seven of twenty fitted well, and a chosen language other than the usual one was hardly checked. In the made-up world with 96 listeners it is better than the live version by 0.13 ± 0.04 (value 0.78 against 0.67). Both say nothing certain about real people: watch the share of skips.
- The owner's first 12 tracks in it (24 December, 10:48 to 11:27 UTC): 8 new songs of loved artists, 5 of them liked, 1 of the owner's own, and 3 of strangers, all left within 15 seconds. Before, 29 % of the new songs were liked. The three strangers came in a row from the search for "songs for the road", which the version with known moods replaces.

## Colours of the track and a new player bar — 2026-12-23

- Owner requests, on a picture of the new background: a nicer pause, "not one colour but depending on the track and its vibe", and a bottom bar that is more stylish, more practical and comfortable to use.
- `public/js/track-colours.js` gives every track three colours and a pace. The hues come from its cover: `i.ytimg.com/vi/<id>/default.jpg` (3 KB; the server allows other pages to read the pixels), looked at in OKLCH without black bars, grey and most of the skin tones. Hues the cover lacks lie beside its own. The vibe sets how strong, how light and how fast: the mood chosen for My Vibe, otherwise words of the title (Russian, Ukrainian, English; about every seventh title has one), otherwise the usual. It also gives the hues for covers without colours, each track a little different.
- Compared by eye with 30 covers of the owner's library: 15 fit, 1 partly, none is wrong, 14 have no colour of their own (black and white). The first version was too strict with pale covers: 6 fitted, 5 were wrong. The limits in `readCover` come from these covers.
- `dress()` puts the colours on `#wave` (while My Vibe plays) and on `#player-bar` as `--wave-a`, `-b`, `-c`, `--wave-pace`, 0.4 s after the track changes, because a track that cannot be played is skipped at once. The light reads them when the element's style changes. Where two lights meet, the nearer one now gives the colour: mixed evenly, orange and teal were grey.
- The bar is a panel with the track's glow. The seek line runs across the whole bar and shows the time under the pointer; buttons are 44 px; the wheel over the volume changes it by 5; the cover and title open the playlist or My Vibe that plays; ▶ and Space with nothing chosen start My Vibe (a track chosen while it loads keeps playing). Below 900 px the volume opens above its button (by finger: the first tap opens it, the next one mutes), below 760 px the bar has two rows. Signs are drawn in a sprite in `index.html` (`icon()` in `format.js`), because Windows shows ⏮ ⏭ 🔊 as coloured emoji.
- Do not put `backdrop-filter` on what lies over the light: near the lower edge it takes in the white of the light theme, and it is work for every picture.
- Checked in Chromium at 360 to 1280 px in both themes, and in Edge on the owner's PC with real tracks: 36 pictures a second, longest gap 29 ms, 15 % of the graphics card with the video playing. Small text on the light has at least 4.9 to 1 with 33 colour sets around the colour wheel, the big title at least 2.7 to 1 without its shadow.
- Live since the same day, 23:03 UTC, with the PC sign-in of PR #21 (merge commit 5dfd98a, revision 11); later deploys have to contain that commit. Front end only, so pushing 0ed5939 brings the old look back. All 20 files under `public/` were compared with it and the live page opens without script errors. Not checked: the look inside Telegram on the owner's account.

## Living light behind My Vibe — 2026-12-23

- Owner request: make the background of My Vibe "in this style, but better". Read as: keep the glowing violet, pink and blue light on dark (no example was attached).
- `public/js/vibe-light.js` draws it with WebGL: three lights in the mood's colours (`--wave-a`, `-b`, `-c` in `app.css`), bent by simplex noise so that they flow like silk. It flows faster while music plays, swells at every new track and sits behind the play button. The section now fills the whole pane under the top bar.
- Kept light on purpose: at most 260 thousand pixels scaled up by the browser, 30 to 40 pictures a second, 10 in the PC app while its window has no focus (that page keeps running when hidden). It stops when the page is left. Without WebGL, or with software WebGL only, the old blurred circles stay; with reduced motion a still picture is drawn.
- The light is kept dim behind the words. Measured in 14 moments of every mood: small text at least 4.7 to 1, the big title about 3 to 1. The colours for "energetic" and "happy" changed, because amber with mint turned muddy.
- On the owner's PC (AMD Radeon, Edge, 144 Hz screen): 36 pictures a second, longest gap 30 ms, about 11 % of the graphics card and 20 to 30 % of one core more than the home page.

## My Vibe learns from every play — 2026-12-23

- Owner request: the best possible choice for the moment of listening: where people stay longer, which type they like, time of day and season.
- His plays (400, of them 119 new tracks from My Vibe) showed what matters: of new songs by artists he loves he liked 51 %, of strangers' 12 %; without rap 16 %, with it 34 %. Saved songs in the stream were mostly skipped at once. After a like the next track is liked twice as often as after a quick skip.
- The Mini App measures how long a track is really heard (`play-meter.js`; jumps do not count) and reports it at half of the track and when it ends: `PATCH /api/history/:id` = `setPlayTime`. `playback_history` has `heard`, `duration` and `source` ('vibe'), `youtube_metadata` has `genres` and `views`: nullable columns, so `migrate` comes before the full `push`. The signals `finish` and `skip` are not sent any more; old counters still count.
- `lib/listening.js` gives every play an outcome from -2 (disliked) over -1 (skipped at once) and 1 (heard) to 2 (liked) and explains it by artist, genre, language, version, fame, "own or new" and the loved tracks it is similar to: what usually goes well (half-life 60 days), what goes well around this hour on such days (there the same weeks a year ago count as much as plays from two months ago), and what goes well in this run. The sum moves the score of every candidate, how often own songs come (every 2nd to every 12th) and is rebuilt after every track, at half of a track and after a like.
- Until half of a track was heard, the next tracks are chosen as if it gets skipped.
- A read-only run on the owner's real library before the deploy showed three faults, now fixed: a stream by a track took that track for a skipped one and moved away from it; streams by a track or a mood were led by what was played before they began; the lists for a mood had a workout video and a church choir (YouTube's topics tell: only music topics stay). A new song without a YouTube mix now leads to the artist's other songs and what is similar to them.
- Artists the listener loves return after 8 tracks instead of 25. The taste map takes 24 artists (12 before), finds their own channels among similar tracks and adds their latest videos (`latest:<channel id>`, playlist `UULF…`, not documented by Google). A real check found songs, talk shows and adverts in that list, so it keeps only titles like "Artist - Song" from 10 thousand views on; `popular:` still needs 300 thousand. Songs for the New Year and Christmas play from 10 December to 14 January only; a song whose title names a season comes a little sooner in that season and later in the opposite one (`seasonOf`).
- Compared in a made-up world (invented artists, songs and 96 listeners whose reactions were set to match the owner's numbers), two days each: 44 % of the new tracks liked instead of 29 %, 32 % skipped at once instead of 48 %. This is a model, not proof for real people.
- On the platform `Date.now()` stands still while code computes and moves on with requests, so a run cannot measure its own computing time. A build may take up to 40 short runs.
- Live since 2026-12-23, 21:58 UTC, with the PC sign-in and PC app of PR #21 (merge commit 0ed5939); later deploys have to contain that commit. All modules and static files were compared with it. On the owner's library the first build took three runs of about 0.4 s and a stream of ten tracks 0.2 s. Not checked yet: that plays inside Telegram store `heard`.

## Port to Telegram Serverless — 2026-12-22

- Owner request: move the project to "tg serverless" (Telegram's own hosting, https://core.telegram.org/bots/serverless) and continue development there. Guide: `docs/TELEGRAM_SERVERLESS.md`.
- `tgcloud/` is a full port of the bot, API, sync and My Vibe to the platform SDK. `src/` (Fastify + Prisma on Render) is unchanged and only kept for a rollback; make new backend changes in `tgcloud/`.
- `public/` serves both: on `*.tgcloud.ai` (or when `/api/health` says `serverless`) `serverless-api.js` maps each REST request to an endpoint, elsewhere the REST API is used.
- Schema changes against PostgreSQL: the Telegram ID is the user key, settings are columns of `users`, `Track` is gone (rows hold the video ID), the quota counter is in `kv`. `SyncHistory` was write-only and is not carried over.
- Dropped: the server audio stream and yt-dlp downloads (unused by the UI, impossible on the platform) and the old `/api/vibe` engine; the bot's `/vibe` now uses the same engine as the Mini App.
- Fixed on the way (new backend only): the bot's "Слухати у фоні" link used the database ID instead of the YouTube playlist ID; imported tracks showed the playlist owner instead of the artist's channel; sync no longer erases known durations.
- Verified: `npm test`, lint, and the Mini App in headless Chromium against `npm run tg:dev`. The local SDK stand-in is drizzle-orm over node:sqlite. Live on @lunaa_musicbot since 2026-12-22 (Render suspended, library copied from Neon); the bot chat and playback in Telegram are still for the owner to confirm.
- YouTube mixes (`RD…`) are endless and made a sync run out of time, so they take the first 50 tracks and sync once a day.

## Luna for Windows — 2026-12-23

- Owner request: a convenient PC app with a mini-player on the taskbar that grows on hover and controls playback. It lives in `desktop/` (Electron, own package.json); see `desktop/README.md`.
- The window loads the live Mini App page. `public/js/desktop-bridge.js` connects it to `window.lunaDesktop`: state for the mini-player, its commands, and the `Authorization: TMA` header (the format telegram-web-app.js uses).
- Signing in needs both the changed `public/` and `tgcloud/lib/bot.js` (`/start pc_…`) on the live bot. Live since the same day (commit 2c063f8, `push` only).
- `desktop/test/smoke.mjs` drives the real app against `scripts/dev-tgcloud.mjs`; in GitHub Actions it runs the **installed** app on a Windows desktop with real mouse moves and clicks and a stubbed YouTube, also with Windows' text size at 114 % and after a full-screen window covered the taskbar.
- Owner report on 1.0.0: the strip's buttons and hover did nothing. Found with a real mouse on GitHub's Windows Server 2025: a window with `focusable: false` gets no clicks after `hide()` + `show()` (electron/electron#56379), and the strip hides under every full-screen game. With throttling left on, Chromium's occlusion tracker also kept hover from it for seconds. Now the windows move below the screen instead of hiding, occlusion tracking is off, and hover comes from Windows (`WindowFromPoint`), not from page events. Hover failing in 1.0.0 was never reproduced, so ask the owner. Playwright's debugger hides these bugs: test the mouse with `desktop/test/mouse.mjs`. Windows' "Text size" makes the scale fractional, so compare window bounds with a tolerance.
- Owner request: no manual downloads. `desktop/src/updater.js` (electron-updater) takes new versions from the latest **published** GitHub release; `desktop/test/update.mjs` checks a real self-update in GitHub Actions. How to release: `desktop/README.md`. 1.0.0 has no updater, so it needs one last manual install.
- 1.0.2 tells the page through `lunaDesktop.onShown(handler)` whether its window can be seen: once after loading, then at every change (closed to the tray, minimized, covered by a full-screen program on the same screen). The light of My Vibe needs it to stay smooth beside other windows and to stop during a game.
- Owner request (2026-12-24): everything in the language chosen in the app. From 1.0.2 the program itself (mini-player, tray menu, sign-in window, notifications) follows the page: `desktop/ui/texts.js` holds its texts, and the preload script tells the main process of every `luna:lang` event, so the page needed no change. A test keeps texts out of the other files.
- Owner report (2026-12-24): Luna on the laptop signed itself out and signing in again did not work. Telegram's server had taken the data signed on 2026-12-23 at 13:35 UTC for less than 27 hours; after that every call gets a 401 without a reason, and only Telegram can sign new data. From 1.0.3 the program asks for it by itself (`renew()`), and `connectPc()` in `public/js/main.js` answers a computer it knows without a question. This needs the page of this commit on the bot and the Main App switched on in @BotFather, so publish 1.0.3 only after both. Televisions are signed out after the same time.
- Owner request: get the PC app through Telegram. `/pc`, the button under `/start`, `t.me/<bot>?start=pc` and "Luna для Windows" in the Mini App's sidebar (only on Windows) link to the newest published installer; `tgcloud/lib/pc-app.js` reads its name from `latest.yml`. The installer is over 50 MB, so the bot can't send the file itself. Live since 2026-12-23 (commit c7fca7f, `push` only, then `tasks/setup` with `{}` for the bot's menu).
- Not verified: signing in through the real Telegram, how long the platform accepts the same init data, and real YouTube playback in the app.

## My Vibe for everybody: named artists, cheaper lookups — 2026-12-23

- Owner request: pick better tracks for people, not only for the owner. Counts per user (no titles) showed that five of six users had nothing to learn from.
- A new listener is asked for favourite artists (up to 12; button "Виконавці" for everybody). `getVibeArtists` / `setVibeArtists`, kept in `kv` as `vibe-artists:<user id>`, no schema change. The offer with channel IDs is in `tgcloud/lib/artists.js`; Скриптонит and Кино have no ID on purpose, because their channels lack the hits. A named artist weighs more than one like, and the third to fifth biggest songs of each lead to similar ones (YouTube puts anything next to the very biggest). Until ten tracks are loved, the named artists return after 8 tracks instead of 25 and other languages count a little less.
- Without enough tracks the search language comes from the named artists, then from Telegram's language, instead of English.
- `popular:<channel id>`: the 50 most viewed videos of a channel (playlist `UULP…`, not documented by Google, checked with 51 channels) for 2 quota units instead of 101 for a search. "- Topic" channels have none. An artist with under 5 songs found that way is still searched for, at most 4 per build. Songs filed outside the Music category count when the title reads "Artist - Song" (all of YAKTAK's are).
- Skipping a liked or saved song is no longer a signal against it: the owner likes a track and moves on.
- Songs that turn up in most lists of similar tracks count much less: the owner skipped all of them. The stored lists of everybody tell too: a song in at least half of them is held back for all (`loadCommon`; three songs were in all 73 lists). A song just skipped no longer leads to similar ones.
- When the day's searches are used up, the taste map is still built from the cheap lookups and rebuilt after 6 hours.
- Dry runs with real YouTube data for three made-up new listeners: 17 or 18 of 20 songs fitted (judged by reading the titles), against 8 to 13 in the first version. Live since the same day with the PC download of PR #21 (merge commit 7afcd56).

## My Vibe no longer plays in a circle — 2026-12-23

- Owner report: about ten tracks went round and round. The live data showed 12 of the owner's own songs, some back after exactly nine others: most likely "Favourite" with "Russian", which left 9 songs, because only titles with ы, э, ъ or ё counted as Russian. "Happy" with "Work" left one video, a compilation.
- `getMyVibe` now goes on with wider settings when nothing new fits (`widerWishes`: favourites, then new songs like them; then without mood and activity; the language always stays) and says so in the notice. A song returns after 300 plays, a loved one after 100, and only when everything was played does the one played longest ago return.
- Mood and activity are searched separately: the four real searches with both ("... для работы") had found 0 or 1 usable songs. An activity falls back to the mood it asks for.
- A Cyrillic title without telling letters counts as Russian or Ukrainian according to what the listener mostly has.
- The player's "repeat queue" is ignored in My Vibe.
- Live since the same day with the PC sign-in of PR #21 (merge commit c64690a). Four replays of 30 tracks on the live library, "Favourite, Russian, happy, work" among them, gave 30 different tracks each. In "Favourite" about a third of them are the listener's own.

## Better track choice in My Vibe — 2026-12-23

- Owner request: choose tracks for My Vibe even better. Read-only data of the live bot showed why it was weak: an automatic YouTube mix (`RD…`) among the playlists counted as the listener's own taste, "MACAN, ALBLAK 52" was a third artist, "Гуф" and "Guf" were two, several favourites had no title, and YouTube's lists of similar tracks repeat the same evergreens after any song.
- `tgcloud/lib/songs.js` reads titles: all artists of a track, both spellings of a name, one key for every upload of a song, versions (remix, slowed, cover, live) and the language. The stream never plays two uploads of one song.
- Taste map: the task `buildTaste`, queued by My Vibe once a day per listener, looks up what is similar to the 40 most loved tracks and searches for the 6 favourite artists, then ranks the songs (`tasteMap` in `wave.js`). It is kept as `taste:<user id>` in `recommendation_seeds`; there is no schema change. The first build costs up to about 700 quota units, a repeat within a week a few units.
- The platform stopped a dry run with `tgcloud run` after 3 seconds; tasks and endpoints are treated the same, which is not measured. So a build does up to 8 lookups and 1 search per run, stores each wave of 5 seeds before the next, starts no wave after 1.2 s and queues the next run (15 at most).
- Scoring also uses the languages, genres (`topicDetails` of the YouTube API) and versions the listener has. Automatic mixes do not count; frequent plays do. Old likes fade to a half.
- Mood and activity are searched in the listener's language, once among all songs and once in the listener's genre, for songs under 4 minutes, the most viewed first, and nothing under 300 thousand views. Four real searches showed why: sorted by relevance, or below about 300 thousand views, such words bring up beats, sport clips and generated songs.
- Live on the bot since 2026-12-23 (commit 1d2b28d, `push` only). The CLI printed "Bot API request failed" at the end, yet all modules matched the commit. The first build ran through in about 12 seconds. "Workout" still played the same songs as the plain stream, so songs merely similar to a find now rank below the finds; this fix (61215ea) is live since the same day: 2 of 8 workout tracks are shared with "Unfamiliar" instead of 6. Known leftovers: a training video with music under it still passes for a workout song, a new session on the same day starts with nearly the same tracks until something is played, "Sad" was not checked live, and it is not confirmed live that My Vibe queues the daily build by itself.
- A skip in the second half of a track is no longer a signal against it.

## My Vibe as an endless personal stream — 2026-12-22

- Owner request: make "My Vibe" pick music the way Yandex Music's "Моя волна" does. The behaviour is modelled on Yandex's public articles (habr.com/ru/companies/yandex/articles/845680); their catalogue, models, name and artwork are not used.
- `tgcloud/lib/wave.js` (pure) picks the next 5 tracks and the Mini App asks again after every track, like and dislike, replacing what waits in the queue (`PlayerQueue.replaceUpcoming`; tracks the listener queued stay). Inputs: likes, playlists, finished/skipped/disliked tracks, play history, the ids of this run and the settings.
- Rules: 25 tracks between two of one artist, no repeats within 100 plays, about one loved track in four, two dislikes switch an artist off, seeds whose tracks were skipped fade within the run. The rules loosen step by step instead of stopping the stream.
- Settings: activity, character, mood, language (saved in `luna:settings-v1.vibe`), plus "vibe by track" (✦ on a track row). YouTube reports neither mood nor language: mood and activity come from a search and tracks similar to its results, language from the letters of the title.
- Similar tracks come from YouTube's automatic mix (`playlistItems` of `RD<videoId>`, 1 quota unit). Google does not document this, so an artist search (100 units) is the fallback, and My Vibe stops searching once 60 % of the daily quota is used.
- New table `track_signals`; endpoints `addSignal` and a changed `getMyVibe` (POST, settings and session instead of a cursor). The old `src/` backend does not have them, so My Vibe works only on `tgcloud/`.
- Verified with the local tests and headless Chromium against `npm run tg:dev` with a stubbed `YT`. Deployed to the live bot on 2026-12-22 (`push` + `migrate`): the real YouTube API answers the mix requests and the stream returns tracks. Not verified: playback in Telegram.

# Handoff — 2026-12-12

## Desktop media keys — 2026-12-12

- Owner report: headset buttons and the Windows media overlay could pause but not skip. The YouTube iframe alone only exposes play/pause.
- New `public/js/media-keys.js` (`bindMediaSession`) registers Media Session handlers in the top frame: play, pause, stop, next, previous, seek. They drive Luna's queue (`step(±1)`; previous restarts the track after 3 s, like the Prev button). It also publishes title/channel/thumbnail, playback state and position. Handlers are cleared on `unmount()`.
- This is for desktop media keys only; the mobile background hacks stay removed (no visibility/deactivated pauses, wake lock, etc.).
- Verified: `npm test` (100), lint; headless demo with a stubbed `YT`: nexttrack/previoustrack/pause handlers moved the queue and updated `playbackState`. Not tested on real Windows/Telegram Desktop hardware keys.

## Endless My Vibe — 2026-12-12

- Owner request: My Vibe must not stop after a batch; it should keep playing without the listener doing anything.
- Server: `seedPlan()` orders every seed into tiers (tier 0 = the top seeds, then the remaining artists/channels and keyword pairs, then the regional chart, then `CURATED_QUERIES` genres). Pages concatenate tier rankings, so earlier pages never shift; a tier is loaded only when paging reaches it, and at most 2 tiers may call YouTube per request. Empty YouTube answers are cached as a marker row (`youtubeVideoId = '-'`, `position = -1`). Once every tier is used, pages start over from the top (`cycled: true`). `nextCursor` is always set while anything exists.
- Mini App: when the vibe queue has ≤3 tracks left it appends the next page (two tries); at the very end with nothing new it restarts the vibe list instead of stopping.
- Verified: `npm test` (96), lint, typecheck; demo: "More" advances the cursor and cycles. Demo-only note: the PGlite socket sometimes returns `08P01` on parallel requests at page load (also hits `/api/playlists`); real Postgres is unaffected.

## My Vibe recommendation engine — 2026-12-12

- Owner spec: a recommendation engine for the "My Vibe" tab. New `src/recommendations.ts`, route `GET /api/recommendations/my-vibe` (`limit` 1–50, `cursor` or `page`, Zod, strict) and `POST`/`DELETE /api/tracks/:id/like` (`:id` is the YouTube video ID, like the other track routes).
- Likes reuse the existing `Favorite` table (it already has a `(userId, trackId)` key and `createdAt`), so no `UserTrackLike` model was added and the ♥ button and the new endpoints share one source of truth.
- Scoring: liked track 2.0, playlist track 1.0 (a track counts once per source). Features: artist (title "Artist - Song" or channel name without "- Topic"/"VEVO"), channel ID, title keywords. Up to 3 seeds (top artists/channels + one keyword pair). Output excludes everything in the user's playlists and likes, deduplicates across seeds, and slightly penalises repeated artists.
- Cache: `CachedRecommendation` rows per user-independent `sourceKey` (`artist:…`, `channel:…`, `keywords:…`, `trending:UA`). Valid rows (`expiresAt > now`) never hit YouTube; missing seeds are searched in parallel (`search.list type=video videoCategoryId=10`) and resolved with one `videos.list` per 50 IDs, then stored for `RECOMMENDATIONS_CACHE_TTL_HOURS` (default 168). Concurrent requests for the same seed share one fetch. If YouTube fails, expired rows for that seed are served and the response is `degraded`.
- Cold start (no likes, no playlists, or no metadata for them) and "nothing new" fall back to the regional chart (`videos.list chart=mostPopular videoCategoryId=10`, `RECOMMENDATIONS_REGION`, default `UA`, 1 quota unit). Errors return an empty list with a notice, never a 500.
- `YouTubeMetadata` gained a nullable `channelId`, filled from `videos.list`, `search.list` and `playlistItems` (`videoOwnerChannelId`) when YouTube returns it.
- Migration `0004_my_vibe_recommendations` is additive only (new table + nullable column). Owner chose automatic migrations: `npm start` now runs `scripts/migrate-deploy.mjs` (`prisma migrate deploy`, Neon direct host, exits non-zero on failure so Render keeps the old deploy). Verified on a local PostgreSQL 16 seeded with 0001–0003 from main: 0004 applied, a second run is a no-op, an unreachable DB stops `npm start`.
- The Mini App's My Vibe tab now uses the new endpoint with cursor paging ("More" and the queue auto-extend). The old `/api/vibe` route stays for now.
- Verification: `npm test` (unit tests for weighting/scoring/seeds/cache; integration test with mocked YouTube for cold start, likes, exclusion, dedup, one-batch fetching, cache hit with zero YouTube calls under 300 ms, cursor/page paging, validation), typecheck, lint; demo screenshot of the tab. Not verified against the real YouTube API or the production database.

## Audio stream turned off in the Mini App — 2026-12-12

- Owner request: the server audio stream is not needed. The Mini App now plays only through the official YouTube IFrame Player API (`public/js/youtube-player.js`, off-screen 200×200 stage driven by Luna's player bar). `audio-engine.js`, `stream-resolver.js`, `playback.js` and their tests were removed; there is no next-track preloading or fresh-URL retry any more. Queue, shuffle/repeat, reorder, keyboard shortcuts and listener cleanup are unchanged.
- The server `/api/tracks/:id/audio-stream` endpoint and `AUDIO_STREAM_PROVIDER_URL` support were left in place (unused by the UI); the owner can unset the variable on Render.


## YouTube fallback after the desktop deploy — 2026-12-12

- After PR #10 was deployed, the owner reported that every track skipped in Telegram. Production `/api/health` showed `audioProviderConfigured: true` and `audioStreamEnabled: true`, so the provider is set but its streams don't play (most likely the resolved googlevideo URL is bound to the resolver's IP or the resolver is bot-checked). Render logs were not available to confirm.
- New `public/js/youtube-fallback.js` (official IFrame Player API in an off-screen 200×200 stage, driven by Luna's player bar) and `public/js/playback.js` (chooses the source per track). If the HTML5 stream errors before anything played, the track switches to the YouTube player instead of skipping, and the rest of the browser session (sessionStorage `luna:prefer-youtube`) goes straight to YouTube. A stream that expires mid-track is still retried with `fresh=1` first. YouTube errors (e.g. 101/150 embedding disabled) skip the track.
- CSP/Permissions-Policy again allow `www.youtube.com` scripts/frames for this fallback.
- Verified with `npm test` (97/97) and headless Chromium against the demo with a broken provider and a stubbed `YT` API: fallback starts, Next loads the next video, Space pauses. Real YouTube playback inside Telegram is not verified.


## Desktop player rebuild of the Mini App — 2026-12-12

- Owner spec: turn the Mini App into a Spotify-style desktop player for Telegram Desktop/Web, drop mobile background playback workarounds, use plain HTML5 audio with a queue.
- `public/index.html`, `public/css/app.css`, `public/css/tokens.css` were rewritten: CSS Grid shell (sidebar · main · optional queue pane / sticky player bar), dark default theme with optional light, breakpoints at 1280 (queue floats), 1100, 900 (icon rail) and 680 px (two-row player bar). `--app-height` follows `Telegram.WebApp.viewportStableHeight`.
- `public/js/main.js` was rewritten around hash routes (`#/home`, `#/vibe`, `#/search`, `#/playlists`, `#/playlist/<id>`, `#/favorites`, `#/recent`). Audio state lives outside the views, so navigation never interrupts playback. All DOM listeners are delegated and registered once with one AbortSignal; `unmount()` aborts them and destroys the engine.
- New modules: `audio-engine.js` (two `<audio>` elements, preload + swap, fresh-URL retry with resume position, autoplay unlock on first gesture, `destroy()`), `stream-resolver.js` (proxy URL builder, retry budget of 2 per track), `keyboard.js` (Space / ←→ / M), `format.js`. `player-queue.js` gained the stateful `PlayerQueue` (shuffle with order restore, repeat off/queue/one, move/remove/playNext/enqueue, unavailable tracks).
- Removed: YouTube IFrame player, haptic feedback and `disableVerticalSwipes`, Media Session handlers, `visibilitychange`/`pagehide`/`deactivated` pause hacks and the 1 s `isActive` poll, service-worker registration from the Mini App, settings sheet (glass/video sliders), `player.js`, `player-errors.js`, `player-volume.js`, `seek-bar.js`, `store.js`, `ui-render.js`. `web-player.js` lost its `navigator.audioSession` and Media Session lock-screen code. The bot's "🎧 Слухати у фоні" link, `.m3u` export, Prisma schema and playlist API are unchanged.
- Server: `resolveDirectAudio(id, { fresh })` + `invalidateDirectAudio(id)`; `/api/tracks/:id/audio-stream` honours `fresh=1` and re-resolves once when the upstream answers 401/403/410. In local dev (`DEV_AUTH_ENABLED`, non-production) the stream also accepts `?devUserId=` because `<audio>` cannot send headers.
- Follow-up (owner decision): the standalone `/web` phone PWA was removed entirely: `web.html`, `web-player.js/.css`, manifest, icons, the bot `/web` command, and web-token auth (`Bearer` / `?webToken=`). `sw.js` is now a kill switch that clears caches and unregisters itself for browsers that installed the PWA. Haptics and `disableVerticalSwipes` were removed from the Mini App. The CSP no longer allows YouTube frames/scripts.
- **Playback now requires `AUDIO_STREAM_PROVIDER_URL`** (or downloaded audio). Without it the Mini App shows a warning banner and tracks fail; there is no IFrame fallback in the Mini App any more.
- Verification: `npm test` 95/95, lint, typecheck. Headless Chromium against `npm run dev:demo` with a local fake provider serving a WAV: layout at 1024×768, 1280×800, 1920×1080, 800×700, 420×720 with no horizontal overflow; playback continued across Home → Vibe → Search → Favorites → Playlists with the same element; Space/→ worked; queue reorder, preloaded next, and a simulated media error recovering via `fresh=1`. Not verified inside Telegram Desktop itself or with a real YouTube resolver.

# Handoff — 2026-11-29

## Clean video stage and Liquid Glass settings — 2026-12-01

- The Mini App player is now a "clean clip": the official IFrame runs with `controls: 0, modestbranding: 1, rel: 0, disablekb: 1, fs: 0, iv_load_policy: 3, cc_load_policy: 0`, the iframe is `pointer-events: none`, and a transparent `#player-shield` covers the stage so clicks, hovers, and the YouTube chrome never reach it. A poster (`#player-poster` + `#player-poster-image`) shows the track thumbnail before playback and while paused, which also covers YouTube's pause overlay. A 2.6s `is-intro` cover hides the transient title/share overlay YouTube paints at the start of each clip.
- Autoplay that the browser blocks with sound now falls back to muted playback (`onAutoplayBlocked` plus a 1.4s state check). Unmuting clears the fallback flag, and the playback message explains that sound is off.
- New custom volume panel (`#volume-panel`) with a slider, mute toggle, and close button, opened from the dock's speaker button. Volume and mute are part of the same persisted settings object and are applied to both the IFrame player and the native-audio path.
- New settings sheet (`#settings-dialog`, `<dialog>` + modal styling): theme (light/dark/system), Liquid Glass intensity 0–100, interface size 85–120%, reduced animations, volume + mute, playback speed 0.5–2×, video brightness 70–130%, video contrast 70–130%, and "reset to defaults". The action row is sticky on mobile.
- Settings persist in `localStorage` under `luna:settings-v1`. `theme-boot.js` reads the same key before the first stylesheet so the theme, glass variables, UI scale, and reduced-motion flag apply on first paint. `applyTelegramTheme(webApp, resolveScheme)` takes an optional preference resolver: an explicit light/dark choice wins, `system` still follows Telegram (`colorScheme`) or `prefers-color-scheme`; it returns the sync function so the settings panel can re-paint the Telegram chrome.
- Glass intensity drives `--glass-blur`, `--glass-alpha`, `--glass-sat`, and `--glass-shine`; UI size drives `--ui-scale` (CSS `zoom` on `body`); video brightness/contrast drive a CSS `filter` on the player iframe. Sidebar, topbar, hero cards, search, playlist cards, dialogs, dock, mobile tab bar, and toasts now share the same translucent `--glass-*` treatment.
- i18n strings for the settings sheet and volume controls were added in ru/uk/fr. The UI still uses Luna's own palette, never `--tg-theme-*`.
- Cache versions bumped: `theme-boot.js?v=2`, `tokens.css?v=11`, `app.css?v=18`, `i18n.js?v=10`, `main.js?v=21`, service-worker shell `luna-web-v16`.
- Verification: `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test` (72/72) pass. Checked against the local demo server (`npm run dev:demo`, mocked YouTube) in Chrome at 1905×911 and a 390×844 mobile viewport: light/dark themes, glass 0–90, UI scale 85–120, speed/brightness/contrast, volume/mute, reset, and reload persistence all work. The playing stage shows no YouTube chrome; the iframe still plays real YouTube embeds. No live Telegram/device verification was possible.

## Vibe that keeps flowing — 2026-12-01

- `/api/vibe` no longer returns the same top-ranked tracks on every call. Each user cache entry now remembers which tracks it already served (`served`, last 240 ids) and `responsePage()` hands out unseen tracks first, only recycling the oldest ones once the whole pool has been shown. The full ranked pool is kept (up to 500 tracks) instead of being truncated to one batch.
- `exclude` paging and the player's Vibe queue share that memory, so "next" and "more" never repeat a track while fresh ones exist. When the unseen pool drops below a batch the server extends it by fetching the next YouTube search page (max 2 pages per request) before answering.
- Refreshing (`?refresh=1`) re-ranks with extra jitter and keeps the previously discovered pool plus the channel page tokens, so a refresh both reshuffles and continues discovery from where it stopped instead of starting over.
- Mini App: new "Показати ще" (`data-vibe-more`, `vibeMore` in ru/uk/fr) button appends the next batch via `?exclude=`, and entering the Vibe tab auto-refreshes when the data is older than 15 minutes. The existing refresh button still replaces the list with a fresh batch. When a page has no unseen tracks left the response sets `exhausted` and the UI explains that the wave is used up instead of silently repeating tracks.
- Cache versions bumped: `i18n.js?v=8`, `main.js?v=19`, service-worker shell `luna-web-v15`.
- Covered by three new `src/vibe.test.ts` cases (paging without repeats, refresh returns a different batch, `exclude` is honoured) and a `player-ui.test.js` assertion for the new button. `npm test` passes 71/71; lint, typecheck, and build are clean. Verified against the local demo server with YouTube mocks only: first page 20 tracks, "Показати ще" added 6 more with zero overlap, and the next click showed the "no new tracks" notice.

## Centered playback dock and Apple-style polish — 2026-11-30

- Fixed the bottom player drifting off-center on wide desktop windows. The Mini App `.player-bar` and the PWA `.player-dock` are now centered with `left: 50%; transform: translateX(-50%)`, capped widths (760px / 820px), and symmetric three-column grids with a fixed 320px transport column, so Play stays in the middle of the window at every width. Progress rows are capped at 260px and centered.
- Mobile keeps the two-row dock: Mini App at `max-width: 700px` (380px cap, 320px controls, 240px progress) and PWA at `max-width: 520px` (420px cap). Removed the old asymmetric `left/right` overrides at every breakpoint.
- Visual pass: square 1:1 playlist covers, hidden duplicate cover captions, softer hero, 44px pill buttons, larger section headings, tighter display tracking, and an Apple-style mobile tab bar (translucent blur, 19px icons, 10px labels, accent active state).
- Added theme-aware hero tokens (`--hero-bg`, `--hero-ink`, `--hero-muted`, `--hero-accent`) so the hero is dark in the PWA/Mini App dark theme instead of a bright white card.
- The Mini App now mirrors Telegram's light/dark mode but not its palette: `applyTelegramTheme()` sets `data-theme` from `webApp.colorScheme`, updates the `theme-color` meta and Telegram header/background chrome, and listens for `themeChanged`; outside Telegram it follows `prefers-color-scheme`. `theme-boot.js` applies the same choice before the stylesheets to avoid a first-paint flash. The PWA keeps its existing light/dark toggle.
- Removed every `--tg-theme-*` colour from `tokens.css`; Luna now always paints its own Apple-style palette (`#f5f5f7`/`#ffffff` light, `#000000`/`#1c1c1e` dark, system blue accent), so custom Telegram themes can no longer clash with the UI.
- Bumped `tokens.css` to `v=9`, `app.css` to `v=13`, `web-player.css` to `v=9`, and the service-worker shell cache to `luna-web-v13`.
- Verified with the local demo server at 320–1920px: play button center matches the viewport center at every width, no horizontal overflow, light and dark themes. Lint, typecheck, build, and the full `npm test` suite pass (67/67).
- Removed stale download-feature tests left behind by commit `94563b6` (bot download button + `POST /api/playlists/:id/download`), and dropped the now-unused `startDownload` dependency from the bot. Live Telegram/device verification remains owner-only.

## Apple-inspired visual refresh — 2026-11-30

- Replaced the Mini App token sheet and both Mini App/PWA stylesheets with a new restrained Apple-inspired system: SF/system typography, neutral light surfaces, system-blue accents, crisp dividers, and translucent playback docks. The PWA keeps its light/dark toggle; the Mini App uses the same palette and only takes light/dark from Telegram (see the 2026-12-01 note above).
- Updated stylesheet cache versions and the Mini App browser theme color.
- Visual appearance inside Telegram and on installed devices has not been checked; no tests/build were run for this visual-only refresh.

## Faster playback and installed web player — 2026-11-30

- Track stream URL resolution is now single-flight per video ID: concurrent Play and prefetch calls share one yt-dlp/provider resolution and one cached result.
- Opening a playlist in the Telegram app starts background URL preparation for its first three tracks. The standalone web player does the same when it opens a playlist or Vibe queue and warms the next track during playback. This should remove resolver wait time after a track is prepared; cold network/provider and audio-buffer delays can still exceed one second.
- Follow-up after owner feedback: Telegram Mini App no longer switches to direct audio just because yt-dlp is enabled. It uses the official YouTube IFrame by default and uses native audio only with an explicitly configured `AUDIO_STREAM_PROVIDER_URL`; yt-dlp resolution was the likely cause of the newly introduced 10–20 second delay. The standalone `/web.html` player continues using direct audio streams.
- The standalone PWA now publishes Media Session metadata and play, pause, previous, next, and seek actions for supported lock screens/headsets. The web audio element uses automatic preload. Existing manifest and install flow still use the bot's `/web` token and the user's playlist API.
- Cache versions were bumped for the updated web shell/player.
- No production credentials or deployed service were available, so background lock-screen controls and cold-start timing remain unverified on real devices.
- The `/web` response now includes the actual magic URL as clickable message text as well as the URL button. The command only issues user-specific links in private chats. The standalone site is intentionally limited to selecting the account's playlists and listening controls; Vibe and editing actions belong to the Telegram app.
- Production webhook diagnosis: Render received Telegram POST updates, but every handler returned 500 because the grammY bot was never initialized (`Bot not initialized!`). `src/server.ts` now calls `await bot.init()` before creating/listening on the webhook server. Push this fix and then confirm a fresh `/start` or `/web` works; the provided log predates this fix.
- Follow-up UI/audio work: `/web.html` was redesigned for iOS/Android phones, tablets, and desktop with light/dark themes, playlist and track search, responsive artwork/player dock, Media Session controls, local favorites, sleep timer, and keyboard shortcuts. The web player streams audio only; it must not download or cache track audio, run background prefetches, or show audio preparation controls. `/web` stays a secondary standalone player. The Telegram Mini App is the root URL and the Telegram menu button is labeled `Music`; don't point the menu button at `/web.html`. The Mini App playlist-action menu was removed; playlist deletion is available in Library cards, with confirmation. The dock retains playback controls.
- The latest hosted audio failure was a 502 during stream URL resolution, not a token/API library error. The web player now falls back to the official embedded player instead of downloading audio. Browser/device playback still needs a real-device check after deploy.
- Follow-up after the owner reported YouTube's “Sign in to confirm you're not a bot” response: direct audio now relies only on `AUDIO_STREAM_PROVIDER_URL`; the server no longer falls back to yt-dlp extraction or starts it at boot. Telegram Mini App always uses the official IFrame Player for fast initial play. The standalone web player races its background-capable audio stream against a 1.8-second timeout and falls back to the official embedded YouTube player if the stream is unavailable. The fallback ensures playback in the page but cannot promise lock-screen/background playback; that requires a working browser audio stream or the official YouTube/YouTube Music app under the user's plan.

## Playlist controls consolidated in player panel — 2026-11-30

- Removed the separate floating playlist action bar that crowded the playlist view. Playlist actions now live in a contextual “•••” menu inside the existing bottom player panel; standard play/pause/previous/next controls remain in that panel. The menu includes play-all, shuffle, background link, download, add, sync, rename, and delete where applicable.
- Delete still opens the existing confirmation dialog and removes the playlist from the account after confirmation.
- Bumped the app CSS and JavaScript cache versions. Lint, typecheck, and build passed; live Telegram UI remains unverified.

## Playlist audio download into the bot — 2026-11-29 (WORK IN PROGRESS)

**Status: code complete and locally verified; not deployed, not live-verified.** Committed locally on `main`; not pushed. This section supersedes the earlier "no media download" constraint in `AGENTS.md`, `README.md`, and `NEXT_AGENT_PROMPT.md` for this opt-in feature only. The official YouTube IFrame remains the default fallback.

### What is already implemented

- `src/audio-store.ts` (new): yt-dlp binary resolution/download (`data/bin/yt-dlp*` or `YTDLP_BIN`), audio download into `AUDIO_STORAGE_DIR` (default `data/audio`), video-ID-keyed files (`.m4a`/`.mp3`/etc.), in-memory download jobs with a global FIFO queue, job cleanup after 1 hour, and `createLocalAudioStream()` with HTTP Range/`416` support.
- `src/audio-provider.ts`: `AUDIO_STREAM_PROVIDER_URL` still wins; otherwise yt-dlp resolves a direct stream. `isAudioStreamAvailable()` now also checks yt-dlp (tests bypass it via `NODE_ENV=test`). `prepareAudioProvider()` pre-downloads the binary at startup outside tests.
- `src/config.ts`: new env vars `AUDIO_STORAGE_DIR`, `AUDIO_MAX_TRACK_MB` (default 25), `AUDIO_DOWNLOAD_TIMEOUT_MS` (default 180000), `YTDLP_ENABLED` (default true), `YTDLP_BIN`.
- `src/routes/tracks.routes.ts`: `/api/tracks/:id/audio-stream` serves a downloaded local file first (Range), then the provider/yt-dlp stream, then the UI falls back to the IFrame. `/prefetch` skips already downloaded tracks.
- `src/routes/downloads.routes.ts` (new): authenticated `POST /api/playlists/:playlistId/download` (202 + job), `GET /api/playlists/:playlistId/download` (204 when no job), `GET /api/downloads/:jobId`. Jobs are owner-scoped; rate limit 5/hour on POST.
- `src/routes/playlists.routes.ts`: playlist detail items now include `track.downloaded`.
- `src/bot.ts`: new `⬇️ Завантажити треки` (`playlist:download:<id>`) button in the playlist card; starts the job, answers the callback immediately, reports the final summary in chat. `startDownload` is injectable for tests.
- `public/js/main.js`: same download button in the Mini App playlist view, POST + 2s polling with progress, refresh of playlist detail when done. Native audio UI fixes: play/pause re-render, volume control in native mode, seek-back in native mode, mini player toggle state.
- `scripts/ensure-ytdlp.mjs` (new), `package.json`: `npm run ytdlp`, `npm run setup`; `start` no longer uses Unix `&`, `build` no longer curls/chmods (cross-platform Windows/Linux).
- `.gitignore`: `data/`, `yt-dlp`, `yt-dlp.exe`. `Dockerfile`: installs `ffmpeg` alongside yt-dlp.
- Tests: `src/bot.test.ts` (button + download handler), `src/integration.test.ts` (local Range streaming, `downloaded` flag, job isolation). `npm test` **64/64**, `npm run lint`, `npm run typecheck`, `npm run build` all pass locally.

### Not done / next agent must do

1. **Deploy and live-verify.** Nothing is pushed yet for these changes. Pushing `main` triggers the Render deploy (owner's decision). After deploy, check `/health` → `audioStreamEnabled`, then in a real Telegram chat press `⬇️ Завантажити треки`, wait for the summary, and play a track from the Mini App. No bot token/initData/YouTube key was available locally, so live Telegram/YouTube behavior is **unverified**.
2. **Persistence.** Render Free has an ephemeral filesystem: downloaded audio in `data/audio` is lost on restart/redeploy. Decide with the owner: persistent disk (paid), re-download on demand, or external object storage. Local Docker Compose currently has no volume for `/app/data`; add one if local persistence is needed.
3. **Operational limits.** Files are shared by video ID across users; no per-user quota or retention/cleanup of old audio files exists. `AUDIO_MAX_TRACK_MB=25` and the download timeout bound each track. Job state is in-memory only (lost on restart). Confirm the owner accepts storing downloaded media and its licensing/ToS implications.
4. **Docs/config follow-up:** `.env.example`, `README.md`, and `NEXT_AGENT_PROMPT.md` were updated in this commit; re-check them if behavior changes. Old handoff entries below still describe the earlier iframe-only design and are historical.

## Background playback stop fix — 2026-11-29

- The owner reported that audio kept playing after hiding/closing the Telegram Mini App. `visibilitychange`/`pagehide` only paused the YouTube IFrame; the new native `<audio>` path was not stopped.
- Added `pausePlaybackOnHidden()` in `public/js/main.js`: clears `nativeAudioPlayIntent`, pauses `nativeAudio`, updates Media Session state, and pauses the IFrame. It is called on `document.hidden` and on `pagehide`.
- Bumped the main.js cache buster to `?v=8` in `public/index.html` and added regression assertions in `player-ui.test.js`. `npm test` 64/64, lint, typecheck and build pass. Live Telegram behavior still needs owner verification.

## Telegram deactivated workaround — 2026-11-29

- The owner confirmed audio still continued in the background after minimizing the real Telegram Mini App. Official Bot API 8.0 provides `WebApp.isActive` and the `deactivated`/`activated` events, which Telegram fires when a Mini App is minimized — DOM `visibilitychange`/`pagehide` are not reliable there.
- Added `telegram?.onEvent?.("deactivated", pausePlaybackOnHidden)` and a 1-second guard that pauses native audio when `document.hidden` or `telegram.isActive === false`. Bumped `main.js` cache buster to `?v=9`; regression assertions added in `player-ui.test.js`.
- Checks: `npm test` 64/64, lint, typecheck, build pass. Owner must re-verify inside Telegram after the new deploy; this cannot be tested locally without real `initData`.
- If the Mini App still shows the old build, fully close it (swipe it away) and relaunch from the bot menu. The next workaround would be adding a cache-busting query parameter to the bot's Mini App URLs.

## Standalone PWA player + magic link — 2026-11-29 (stage 1 of 3)

Owner confirmed they want all three planned items, done sequentially:
1. **Done in this stage:** lightweight web player outside Telegram, with playlists + Vibe, launched from a bot magic link; installable as a PWA on PC and phone.
2. Next: bottom action bar in the playlist detail view (listen in TG, background, download, etc.).
3. Next: instant Play and offline caching in the Telegram player.

### Implemented

- `src/auth.ts`: `createWebToken()` / `validateWebToken()` — HMAC-signed, 30-day identity token. `authenticate()` now accepts `Authorization: Bearer <token>` and `?webToken=` on routes that already allow query auth (audio streams). Telegram `tma` auth is unchanged.
- `src/bot.ts`: `/web` command sends an `InlineKeyboard.url` button with `APP_ORIGIN/web.html#tk=<token>`. The token lives in the URL fragment so it is not sent in HTTP requests; the page moves it to localStorage and strips the hash.
- `public/web.html`, `public/js/web-player.js`, `public/css/web-player.css`: standalone player. Shows playlists, playlist tracks, a Vibe button and a compact bottom player. Uses only Bearer-auth API calls, never YouTube iframe. The audio element streams from `/api/tracks/:id/audio-stream?webToken=...`.
- `public/manifest.webmanifest`, `public/icon-192.png`, `public/icon-512.png`, `public/sw.js`: installable PWA (standalone window on desktop, add-to-home-screen on phones), cache-first shell, install button driven by `beforeinstallprompt` with manual instructions when the browser does not fire it.
- `src/server.ts`: `web.html`, `sw.js`, `manifest.webmanifest` and `js/*` are served `no-store`.
- Tests: web token round-trip/expiry/tampering in `src/auth.test.ts`, `/web` button in `src/bot.test.ts`, Bearer/query auth integration in `src/integration.test.ts`. `npm test` **67/67**, lint, typecheck, build pass.

### Not yet verified

- No real bot token was available, so the full `/web` → install → play flow needs owner verification in Telegram. Smoke-test the deployed `/web.html` in a normal browser (it should show the message asking to open `/web` in the bot, with no console errors).
- Offline audio caching is **not** in this stage; the service worker only caches the app shell.

## Playlist bottom action bar — 2026-11-29 (stage 2 of 3)

- All playlist actions were moved out of the hero into a fixed, horizontally scrollable `.playlist-action-bar` rendered by `renderDetail()` in `public/js/main.js`: play, shuffle, background listen (🎧), download tracks (⬇️), add track, sync, rename, delete. Buttons carry `title` labels for accessibility and keep their existing `data-*` handlers.
- The bar sits above the existing bottom player dock (`bottom: calc(104px + env(safe-area-inset-bottom))`) and is hidden with the playlist view.
- Cache bumped: `main.js?v=10`, `app.css?v=8`. Regression assertions added in `player-ui.test.js`.
- Checks: `npm test` 67/67, lint, typecheck, build pass. Visual verification in the live public demo (browser) pending deploy.

## Instant play and offline audio — 2026-11-29 (stage 3 of 3)

- `playTrack()` no longer shows the "Завантажуємо офіційний YouTube плеєр…" message when native audio is available, so pressing Play starts immediately.
- `GET /api/tracks/:id/audio-stream` marks locally downloaded audio with `X-Luna-Local-Audio: 1`. `public/sw.js` caches only those full (200) responses under a query-free key, and serves offline requests — including Range requests — from the cache. Provider streams and YouTube IFrame content are never cached for offline use.
- The Mini App (`public/js/main.js`) now registers `/sw.js` too; the standalone PWA already did. Cache buster `main.js?v=11`; service worker shell cache bumped to v2.
- Checks: `npm test` 67/67, lint, typecheck, build pass; integration test asserts the local-audio header. Browser verification of offline Range serving pending deploy.
- Limitation: only tracks the user explicitly downloaded in Telegram can play offline. Browser autoplay policy still requires a user gesture for the first Play.

## External audio provider — 2026-11-20

- Added opt-in `AUDIO_STREAM_PROVIDER_URL` configuration and `src/audio-provider.ts` with a 2-hour in-memory cache.
- Added authenticated prefetch and Range-proxy endpoints for direct audio streams. The stream accepts validated Telegram `initData` from its query string for native `<audio>` requests, disables route URL logging and caching, and forwards byte ranges. With no provider URL configured, the existing YouTube IFrame fallback remains active.
- Added the persistent `#native-audio-player` element and native `<audio>` mode in `public/js/main.js`, including 20-second prefetch, automatic queue advance, Media Session metadata/actions, and seek position updates.
- Direct provider availability is reported by `/api/health` as `audioProviderConfigured`; no provider credentials or resolved stream URLs are returned to the frontend.
- Native audio startup now keys off `audioStreamEnabled`, reports `play()` and media-element error details in a toast, and invokes playback synchronously from the Play click handler. `/` and `/js/*` responses are non-cacheable; local client assets use `?v=7`.
- Audio stream failures are logged as warning categories/statuses without request URLs or `initData`; successful responses enforce byte-range headers and use only recognized `audio/mp4`/`audio/mpeg` upstream MIME types. Native audio failures show media/network state and fall back to the official YouTube IFrame.
- CSP explicitly allows same-origin, blob, data, and HTTPS media. Native `<audio>` uses `preload=none`, no `crossorigin`, and error toasts include `currentSrc` path with `initData` removed.
- Native playback intent survives `AbortError` during buffer loads; `canplay` resumes playback, and the same stream is not reloaded while loading or playing. IFrame readiness only cues a visual preview when native audio is active.
- No resolver format changes were made: YouTube media extraction remains disallowed by project constraints.

## Modular frontend and API decomposition — 2026-11-20

- Added `public/js/main.js` as the only browser module entrypoint. The former monolithic `public/app.js` is now loaded from `/js/main.js`; utility modules live in `public/js/player-queue.js`, `player-errors.js`, `player-volume.js`, and `seek-bar.js`.
- Added client modules `api.js`, `store.js`, `player.js`, `ui-render.js`, and `telegram-bridge.js`. Telegram SDK initialization and haptic/BackButton helpers are isolated without changing existing API calls or player behavior.
- Split Fastify handlers into `src/routes/auth.routes.ts`, `tracks.routes.ts`, `playlists.routes.ts`, `vibe.routes.ts`, and `webhook.routes.ts`; `src/routes/shared.ts` centralizes auth and Zod schemas, while `src/routes/error-handler.ts` prevents production stack-trace responses.
- Updated unit-test imports and lint targets to use modular JavaScript paths.
- Final checks: `npm test` 60/60, `npm run build`, `npm run lint`, and `npm run typecheck` passed.

## Frontend and Docker single-source refactor

- `public/` is now the only source of truth for all browser assets. The duplicate root copies of `app.js`, `index.html`, `i18n.js`, CSS files, seek-bar helpers, and player helpers were removed.
- `scripts/copy-assets.mjs` was removed. The build now only compiles TypeScript; it does not copy or synchronize frontend files.
- Fastify static registration continues to serve `public/` at `/`. Player tests and client module tests import or read files exclusively from `public/`; lint targets `public/app.js`, `public/player-queue.js`, and `public/player-volume.js`.
- Added a multi-stage `Dockerfile`, `.dockerignore`, and a local `app` service in `docker-compose.yml`. Compose starts PostgreSQL, waits for its healthcheck, runs `npx prisma migrate deploy`, and then starts the application.
- `npm test` passed 60/60 and `npm run build` passed after the refactor. Docker CLI was not available in this environment, so image and Compose validation could not run locally.

## CSS modularization — 2026-11-20

- Consolidated the old `public/styles.css`, `public/minimal.css`, `public/clarity.css`, `public/api-states.css`, and `public/nav-fix.css` into `public/css/tokens.css` and `public/css/app.css`.
- `tokens.css` maps Telegram theme variables to dark fallbacks and defines shared color, spacing, radius, font, shadow, and viewport tokens. (Superseded 2026-12-01: the palette is Luna-owned and only light/dark comes from Telegram.)
- `app.css` provides mobile safe-area spacing, Telegram stable viewport height, search skeletons, image fallbacks, glass player surfaces, full-player transitions, and a 44px tap-target player layout without cascade `!important` rules.

## Player width and search playback follow-up

- Capped the full player page at 800px and changed the bottom player into a centered dock with 16px side margins, a 380px maximum on mobile, and a 760px maximum on desktop. Mobile controls remain capped at 320px; the progress row is independently centered and capped at 240px. The visible track and fill are 3px high while the padded seek target remains large enough for touch. The home-page search panel now appears immediately after the hero. Root and `public/` assets are synchronized.
- Corrected search result queue context so playback uses the found search results as its queue, without marking the queue as a Vibe queue.
- Narrowed the entire bottom fixed player into a centered dock: max-width 380px on mobile, 760px on desktop, with 16px side margins. Restored the two-column mobile grid so the transport controls retain their full 44px targets instead of shrinking. At browser widths 324px and 568px, dock widths measured 277px and 380px; transport controls were 44px each and neither dock overflowed the viewport. Cache-busted `minimal.css` as `20261117-2`.
- The seekbar had no independent width limit: its `flex: 1` expanded it to the full 320px controls row. Center its mobile row at 240px maximum so the visible progress track no longer fills the dock. Cache-busted `minimal.css` as `20261117-3`.
- The broad-looking seekbar came from a CSS cascade: `minimal.css` reset the progress element's `background-clip`, painting the 32px padded touch target as a thick pill. The element background is now transparent; its track and fill render at 3px while the 32px hit target is preserved. Cache-busted `minimal.css` as `20261117-4`.
- YouTube's native IFrame controls cannot be restyled from app CSS. Hide them with the official IFrame Player API's `controls: 0`; playback and seeking remain available via the app's own controls and its 3px seekbar. Cache-busted `app.js` as `20261117-2`.
- Browser verification on the local demo at 568×944: the search form was visible, searching “Faded Alan Walker” returned the playable Faded result, clicking play kept `view-player` active while playback ran, and measured player controls/progress row were 320px. The page width was 521px and document scroll width 553px, below the 568px viewport.
- Demo mock search now marks only Faded as embeddable; this avoids presenting mock-only results that the IFrame player rejects. This is fixture behavior only, not a claim about live YouTube embed availability.
- No live YouTube credentials were used. Search and playback were exercised against the local demo and YouTube IFrame API; audible output and Telegram WebView behavior were not verified.

# Handoff — 2026-11-16

## YouTube music search and playlist saving

- Added authenticated `GET /api/youtube/search?q=...`, rate-limited to 10 requests/minute. It calls the official Data API `search.list` with Music category and embeddable-video filters, then `videos.list` to verify public visibility, embeddability, non-live status, and 1–10 minute duration. Common podcast, review, reaction, interview, radio, and film titles are excluded as a best-effort heuristic; this cannot guarantee semantic classification. Search uses up to 101 quota units per request and caches returned public metadata through the existing YouTube metadata helper.
- The home page now has a translated search form and destination-playlist selector. Results reuse the existing `data-track` player action and official IFrame Player API. Each result includes a save/check button; the search response reports only the signed-in user's playlist membership, and saves use the existing duplicate-protected playlist-track endpoint.
- Updated `i18n.js`, `minimal.css`, and the CSS/JS cache versions. Build copies canonical root assets into `public/`.
- Verification: `npm run lint`, `npm run typecheck`, `npm test` (60/60), and its production TypeScript/frontend build passed. Tests stub YouTube responses; no real YouTube key or Telegram credentials were used, so live search/playback remain unverified.

## Player input, seekbar, and vibe queue update — 2026-11-16

- The compact bottom player now uses shrinkable grid tracks and explicit `min-width: 0`, `max-width: 100%`, and border-box sizing for its controls and progress row. Tablet widths also reduce side padding. The `minimal.css` cache version is `20261116-8`.
- Direct pointer/touch interaction with the YouTube iframe is disabled in `minimal.css`; playback still uses the official IFrame Player API, with seeking and transport through the app controls. This supersedes the earlier change that restored the iframe's own controls.
- Vibe recommendations now return up to 20 tracks per request. The server caches a larger per-user candidate pool for 10 minutes and lazily advances official YouTube Data API `search.list` page tokens when the remaining unqueued candidates cannot fill a batch. Each refill reads at most two search pages to bound quota use. The Mini App prefetches a batch when four or fewer tracks remain and automatically continues when the queue ends; already queued IDs are excluded. Search pagination is quota-accounted by the existing API wrapper.
- Favorites still carry more profile weight than history (3 versus 1.2). Favoriting/unfavoriting invalidates the user's cached profile; liked tracks are omitted when other recommendations exist, but remain available as a fallback if no other candidates can be found.
- `README.md`, `src/vibe.test.ts`, `src/youtube.test.ts`, `src/integration.test.ts`, and `player-ui.test.js` were updated. Actual local checks: lint and typecheck passed; build and tests passed (**57/57**). Build syncs the changed frontend assets into `public/`.
- No live YouTube API key or Telegram credentials were used, so real search-page continuation and Telegram playback remain unverified.

## Mobile tap-target and player-control fixes — 2026-11-16

- Reproduced the phone report at 390×844 with touch (`playwright-core` in a temp folder, not a dependency). Navigation, quick-card modals, playlist actions, track play/favorite, and vibe were already working; the remaining failures were concrete sizing/overlay defects.
- `#queue-toggle` computed to **12×2 px** with `font-size: 0`, because the mobile rule in `styles.css` `.queue-button,.queue-button span{font-size:0}` also zeroed the icon and the button kept `1px 6px` padding. It is now a 44×44 target; only its text label is visually hidden with the clip technique, so the accessible name remains.
- Phone transport controls measured 23–34 px (`shuffle` 23×24, `previous`/`next` 29×24, `play-toggle` 34×34, `repeat` 24×24, `now-fav` 36×36). `minimal.css` now gives the queue, transport controls, play toggle, `#now-fav`, row play/heart, and playlist/stage actions at least 40–44 px. The mobile player bar is 152 px tall (grid rows 58/74) to fit them without overlap.
- The mobile player page could not scroll its last stage-controls row out from under the fixed bar: with 196 px bottom padding the maximum scroll was 66 px while the bar top was 648 px, and `stage-favorite`/add-to-playlist sat at y≈699. Mobile `.shell` and `body.is-player-view .shell` now use `calc(240px + safe-bottom)`; at 390×844 the player view scrolls 451–472 px and every stage control hit-tests above the bar.
- `.player-stage::after` was a transparent `pointer-events: auto` overlay and `.youtube-player` had `pointer-events: none !important`, so YouTube's official iframe controls were visible but dead. `minimal.css` hides the overlay and restores `pointer-events: auto`; the served `.youtube-player` iframe measured 358×201 on mobile and 926×520 on desktop with pointer events enabled. This retains the official YouTube player and does not add any custom overlay or media handling.
- Modal buttons were re-checked with real mobile taps: create playlist → playlist view; cancel closes; add track → modal closes and the row/count update; import preview switches the submit label to “Імпортувати”. A second import of the same playlist correctly returns the 409 “already in your library” message.
- Bot inline callbacks were audited: `playlist:list`, `playlist:<id>`, `playlist:m3u:<id>`, `playlist:sync:<id>`, `setting:interval:*`, `setting:notifications:toggle`, and `vibe:refresh` all have handlers. The generic `^playlist:([\w-]+)$` regex cannot swallow the `m3u`/`sync` suffixes because `:` is not in `[\w-]`.
- `index.html` bumps `minimal.css` to `?v=20261116-7` so stale phone caches pick up the fix. `player-ui.test.js` adds a 56th test asserting the 44 px queue target, hidden stage overlay, interactive iframe, 240 px scroll clearance, and root/`public` CSS equality.
- Actual checks after the changes: `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` passed (**56/56**). Mobile checks at 390×844 reported no page errors and working queue, transport, stage-control, playlist, and modal actions. Desktop at 1296×900 still renders the 5 desktop nav views and the 926×520 iframe. Real Telegram WebView and audible playback remain unverified without the owner's token and device.
- Code commit `0eb4d94` (“fix: make mobile player controls tappable”) contains the CSS, HTML cache bump, served copies, and test.

---

## Frontend recovery, minimalist theme, playlist export, and background listening

- Restored the complete frontend from commit `abfbd89` and treated the root `app.js`/`index.html`/CSS as canonical. `scripts/copy-assets.mjs` copies them into `public/` during `npm run build`; it now also copies `minimal.css`.
- Removed `nav.js`, which duplicated navigation, called `stopPropagation`, and blocked `app.js` view and player-state updates. Navigation is handled by the delegated listener in `app.js`.
- Fixed real defects found through the browser/API: CSP-blocked inline `onclick`; `DELETE`/bodyless `POST` requests incorrectly sending `Content-Type: application/json`; a `history` variable that shadowed `window.history` and broke `?play=` deep links; track deletion leaving gaps in `position`; missing `itemId` in playlist responses; playlist `updatedAt` not changing on item/import/sync changes; wrong ordered `before` query during sync; and missing `trustProxy`.
- Added `src/playlist-export.ts`. `buildM3u()` writes official YouTube links only, `playlistFileName()` sanitizes the Telegram filename, `loadPlaylistExport()` loads a user-scoped playlist in position order, and `backgroundPlaybackUrl()` builds an official YouTube Music/YouTube link. No media is downloaded or extracted.
- The bot playlist menu now has `▶️ Слухати все`, `🎧 Слухати у фоні`, `⬇️ Завантажити .m3u`, `🔄 Синхронізувати`, and `⬅️ До плейлистів`. `🎧` opens the source playlist in YouTube Music, or a temporary official YouTube playlist (`watch_videos?video_ids=…`, up to 50 items) for local playlists. Locked-screen playback is provided by the official YouTube app and requires YouTube Premium; the Mini App itself pauses when hidden.
- The Mini App playlist page has the same `🎧 Слухати у фоні` action. It calls `Telegram.WebApp.openLink()` when available and falls back to a normal browser tab.
- New `minimal.css` (loaded last): neutral flat surfaces, system fonts, no gradients/orbs/yellow highlights, compact hero, text-labelled neutral covers, quiet player, and a compact mini-player strip. `index.html` cache version is `20261116-6`.
- The `(специально для Мухаммада)` / `(спеціально для Мухаммада)` dedication is empty for `ru` and `uk`. Only French `(spécialement pour Muhammad)` remains, in both the sidebar and the home hero; `:empty` rules hide it elsewhere.
- Added “Мой вайб” / “Мій вайб” in `src/vibe.ts`: builds a profile from the user's favourites, playback history, and playlists, weights favourite channels and title words, adds duration similarity, excludes already-liked tracks from the top, and caps one channel at five tracks. Discovery uses official YouTube Data API `search.list` for up to two favourite channels (100 quota units per search), caches results for 10 minutes per user, and falls back to the user's own library with a visible notice when search is unavailable or over budget. No media is downloaded or extracted.
- API and bot integration: `GET /api/vibe` (auth, user-scoped, `?refresh=1`, 10/min route limit); favourite POST/DELETE invalidate the per-user vibe cache. Bot `/vibe` replies with the top tracks as official YouTube links plus “▶️ Увімкнути вайб” (Mini App `?view=vibe`) and “🔄 Оновити добірку” (`vibe:refresh`). `/help` and the command list include `/vibe`.
- Mini App vibe UI: sidebar and mobile nav item, `view-vibe` section with summary pills, refresh and “Увімкнути вайб” actions, per-track reason text, `?view=vibe` deep link, and a 5-column mobile nav. Translations added for `ru`, `uk`, and `fr`. A track row now accepts optional reasons and the crumb is locked so i18n re-apply cannot overwrite the current view title.
- Verification on 2026-11-16: `npm run typecheck`, `npm run lint`, `npm run build`, and `npm test` passed (55/55). Browser checks at 1296px confirmed the vibe page, summary pills, per-track reasons, “Включить вайб” opening the player with a 3-item queue, the locked “Мій вайб” crumb, and no console errors. A demo `/api/vibe` returned 3 tracks with `seeds.favorites=2`, `seeds.channels=2`, `degraded=false`. No real Telegram token or YouTube API key was available, so bot and real playback remain unverified.
- Git was installed with winget (`2.56.0`). The checkout was initialized, `origin` fetched, and the working tree reset to `origin/main` (`f464bfe`) so this work commits on top of the existing GitHub history. `.env` is ignored and the staged diff was scanned for Google API keys, bot tokens, and PostgreSQL credential URIs with no matches. Commit `900c92c` was pushed to `origin/main` on 2026-11-16 (`f464bfe..900c92c`); this docs update follows in a second commit.

---

# Handoff — 2026-11-08

## Render Free deployment

- The user selected Render Free, with no card or paid add-ons. Private GitHub repo: `aretmbarsukov/telegram-music`, branch `main`. Render web service `telegram-music` was created in Frankfurt from commit `ca51017` using `npm ci && npm run db:generate && npm run build`, `npm start`, Free compute, and health path `/health`.
- Public URL: `https://telegram-music-mhem.onrender.com`. Actual HTTP checks on 2026-11-08: `GET /` returned 200 and the Luna HTML; `GET /health` returned 200 with `{"ok":true,"service":"telegram-music"}`; `GET /api/health` returned 200 with dev auth disabled and YouTube mock disabled; unauthenticated `GET /api/playlists` returned 401 as expected. This verifies the live app/API process and auth boundary, not Telegram command handling or YouTube import/playback.
- Render logs showed the server listening and the Telegram webhook registration success message. The startup code configures bot commands and the Mini App menu button before registering the webhook. Bot commands have not yet been exercised from Telegram.
- Render environment fields were populated by the owner. No secret values belong in this document. A prior accessibility inspection accidentally emitted environment credential values and current Mini App `initData` in tool output; the owner was informed and asked to continue without rotation. Do not inspect, repeat, log, or commit any credential values. The currently open Telegram Mini App still pointed to the old temporary Cloudflare URL and showed “Сервер недоступний”; reopen via the bot's updated menu button to obtain a fresh app session and test the Render URL.
- Production Fastify exposes the shallow public `GET /health`; `GET /api/health` remains for local dev-auth detection. When explicit `APP_ORIGIN` and `TELEGRAM_WEBHOOK_URL` are absent, config uses Render's `RENDER_EXTERNAL_URL` for HTTPS app/webhook setup. The generated URL above is the expected base URL. Explicit URL env vars are still recommended in Render after creation.
- Production Fastify starts the periodic sync loop in-process; no separate Render worker is needed. It scans each minute, uses a process-level overlap guard and atomic per-source sync claim, and stops the timer during shutdown. Local `npm run worker` remains supported.
- `docs/DEPLOYMENT.md` covers build/start, environment variables, webhook, health, monitor setup, updates, and Free plan limits. The user will create the optional UptimeRobot/cron-job.org account; no monitor is currently configured.
- Actual local checks on 2026-11-08 after the deployment URL fallback change: `npm run lint`, `npm run typecheck`, `npm test` (32/32), and `npm run build` passed. These tests used PGlite/mocks and are not live Telegram or YouTube verification.
- `.env` was ignored by Git (`git check-ignore -v .env` returned `.gitignore:3:.env .env`) and excluded from commits. Secret scan covered 56 candidate files and committed history without finding Google API-key or Telegram bot-token patterns or an unrecognized PostgreSQL credential URI. Initial commits: `8b48b60`, `89d385a`, `ca51017`; private `main` was pushed to GitHub.
- Render Free sleeps after 15 minutes idle, may take about a minute to cold-start, and has 750 shared instance-hours per workspace/month. A 5-minute ping may reduce sleeping but does not guarantee uptime; a 31-day always-on month uses 744 hours before other workspace services.
- Verified from Render logs: server listening and Telegram webhook registration completed; `configureMenuButton` is awaited before that registration. Still unverified: actual `/start`, `/playlists`, `/sync`, `/settings` interactions; a fresh Render-backed Mini App session; real YouTube playlist import; audible iframe playback inside Telegram; external monitor. Verify these before claiming them as working.

## Neon PostgreSQL provisioning and verification

- Created Neon project `telegram-music` in `aws-eu-central-1` (Europe), PostgreSQL 17, with 0.25 CU default compute. The project is `red-snow-45600364`. The Neon account billing tier was not inspected; review Neon usage/billing in its console if needed.
- Created a separate Neon branch named `integration-tests` (`br-polished-smoke-b9bb8y4v`) for integration tests. The production/default branch was used only for migration deployment and read-only migration status/schema-diff checks; integration fixtures were written only to the separate test branch.
- Retrieved the direct (unpooled) TLS connection string using Neon CLI and saved it as `DATABASE_URL` in the project `.env`. The URL is intentionally not recorded here. `.gitignore` contains `.env`; this workspace has no `.git` directory, so Git's tracked/ignore status could not be verified with Git commands.
- Actual commands: `npm install` succeeded (305 packages audited; npm reported 4 moderate vulnerabilities); `npm run db:generate` succeeded; `npx prisma migrate deploy` applied `0001_init`, `0002_separate_youtube_cache`, and `0003_bot_notifications` successfully to Neon PostgreSQL 17.
- Actual checks: `npx prisma migrate status` reported `Database schema is up to date!`; `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` reported `No difference detected.`
- The Neon test branch already had all three migrations applied before tests. With `NEON_TEST_DATABASE_URL` set to that branch's direct connection string, `npm test` passed 31/31, including import/sync, cache cleanup preserving playlists/local tracks/favorites/history, playlist CRUD, playback history, and notification settings. YouTube calls were mocked. No test data was written to the default branch.
- Final checks after the integration-test adapter change: `npm run lint`, `npm run typecheck`, `npm test` (31/31 on Neon branch), and `npm run build` all succeeded. Native PostgreSQL migration and integration validation are now completed on PostgreSQL 17, closing the prior general native-PostgreSQL migration risk. PostgreSQL 16 compatibility specifically was not tested.
- The earlier Docker-unavailable notes below describe the state before Neon was provisioned; they are historical and superseded by this verification. No real Telegram or YouTube API credentials were used.

## Telegram bot implementation update

- Replaced the top-level-only polling bot with an import-safe `createMusicBot` factory. Commands: `/start` upserts the shared Telegram user and settings then greets; `/help`, `/app`, `/playlists`, `/sync`, `/add`, and `/settings` now perform their described actions. Playlist rows are inline callback buttons scoped to the requesting Telegram account.
- HTTPS `APP_ORIGIN` is sent as a `web_app` inline button. On bot startup, the code registers command suggestions and the chat menu web app button with Bot API `setMyCommands` and `setChatMenuButton`. HTTP origins use a normal URL button; Telegram Mini App launch requires the documented HTTPS tunnel URL.
- `/settings` offers 15/30/60/120-minute sync intervals and a persisted new-track-notification toggle. Interval choices update the user's `UserSettings` and all their YouTube sources. Migration `0003_bot_notifications` adds `notificationsEnabled` with a `true` default; both PGlite demo and integration setup apply it.
- Successful sync results now include newly added source tracks. The periodic worker, Mini App manual-sync endpoint, and bot `/sync` invoke the notifier. It sends at most one grouped message per playlist, truncates long lists, suppresses messages when that user's preference is off, and catches Telegram send failures without marking sync as failed.
- Polling remains the local `npm run bot` mode (`BOT_MODE=polling`); it clears any previous webhook without dropping pending updates. Production `BOT_MODE=webhook` is handled by Fastify: it registers `POST /telegram/webhook`, sets the webhook URL with Telegram `secret_token`, and checks `X-Telegram-Bot-Api-Secret-Token` with a constant-time comparison before passing updates to grammY. Production config requires a token, HTTPS Mini App and webhook URLs, webhook secret, and webhook mode; dev auth and mocked YouTube remain forbidden in production.
- `BOT_TOKEN` is now the documented name and `TELEGRAM_BOT_TOKEN` remains a supported alias used by Mini App `initData` verification. Bot and API use the same `DATABASE_URL`/Prisma `User` rows.
- Added grammY `handleUpdate` command tests using Bot API transformers and fake database delegates, notification grouping/preference tests, a webhook secret Fastify test, and a PGlite migration/default test. No valid token was used. During an early test run the integration process's deliberately invalid `integration-test-token` reached Telegram's API and returned 404; no valid token/message was involved. The notification sender was changed to make real sends impossible in `NODE_ENV=test` unless a sender is explicitly injected. The final test run passed.
- Local setup documentation is in `docs/TELEGRAM_SETUP.md`, covering BotFather, `.env`, shared PostgreSQL, Cloudflare Quick Tunnel/ngrok, Mini App menu setup, polling, and production webhook env.
- Final actual checks on 2026-11-08: lint, typecheck, build passed; tests passed (31/31). No real bot token was configured, so Telegram menu setup, polling against Telegram, and webhook registration have not been live-verified.
- `npm run dev:demo` does not share its in-memory PGlite instance with the separate polling process; use the persistent local PostgreSQL instructions when verifying that bot and Mini App see the same account data.

## YouTube IFrame player update

- Added official YouTube IFrame Player API playback to the player view. Standard player controls are explicitly enabled; the embed is responsive with a 200px minimum height. Hidden-page and `pagehide` events pause playback.
- Playlist detail now has Play and Shuffle actions. Clicking a track in a playlist starts a queue in that playlist's context; clicking tracks elsewhere starts a one-track queue. Queue helpers support Fisher–Yates shuffle, next/previous, repeat queue/one, and skipping unavailable IDs. Queue behavior has six automated tests.
- IFrame errors 100, 101, and 150 show a status message and automatically advance to the next available queue entry. When no entries remain, the error and terminal state remain visible. Player view links to the original YouTube watch page.
- `PLAYING` state records playback through user-scoped `POST /api/history`; on API startup the frontend loads `GET /api/history` into Recently Played. Existing visibility pause behavior remains and page close now also requests pause.
- Mock YouTube playlist now contains three real public video IDs: `M7lc1UVf-VE` (the video used in Google's IFrame API example), `jNQXAC9IVRw`, and `aqz-KE-bpKQ`. The current embed permissions of all candidates were not live-tested here; IFrame errors are handled by the player. No YouTube API credentials were used.
- Mirrored `app.js`, `index.html`, `styles.css`, and the new `player-queue.js` to `public/`; source and served copies were hash-matched at copy time.
- Actual checks on 2026-11-08: `npm run lint` passed; `npm run typecheck` passed; `npm test` passed (23/23); `npm run build` passed. These checks do not constitute live playback verification. No mobile screenshot or real Telegram/YouTube session was captured.
- Demo server smoke check: `npm run dev:demo` built successfully but its server start returned `EADDRINUSE` on `127.0.0.1:8787`. The already-running process (PID 3688, `node scripts/dev-demo.mjs`) was left untouched. HTTP checks against it returned `/api/health` 200 with dev auth and YouTube mock enabled, served the module/player error UI and player queue module (200). This confirms the existing demo server responds with updated static files; it does not confirm actual iframe playback.
- To run the disposable local demo: `npm run dev:demo`, then open `http://127.0.0.1:8787`. Import `https://www.youtube.com/playlist?list=PLdemo123`, open it, then use Play or Shuffle. Try row Play, next/previous, shuffle, repeat, and the original-video link. Stop the server with Ctrl+C; PGlite demo data resets.

## Current next steps

- In Telegram, close the stale Mini App from the former Cloudflare tunnel, then launch the Mini App again from `@lunaa_musicbot`'s menu button. The open old session showed “Сервер недоступний”. Test `/start`, `/playlists`, `/sync`, and `/settings`; do not expose secrets while diagnosing logs.
- Create the owner's five-minute UptimeRobot HTTP monitor for `https://telegram-music-mhem.onrender.com/health`; this account was not created by the agent and cannot guarantee continuous uptime.
- Verify real public YouTube playlist import and audible IFrame playback in Telegram Mini App. Do not claim these work based only on `/health` or build success.
- Continue account-data deletion/privacy work. Native PostgreSQL migration and integration tests were verified on Neon PostgreSQL 17; exact PostgreSQL 16 compatibility remains unverified.

## Frontend/backend integration update

- The served `public/` frontend now uses the Fastify API on localhost and in Telegram for playlist list/detail, create, rename, delete, YouTube import, single-video preview/add, and manual sync. Search and sorting remain in the UI over the API-provided playlist list. Playlist details show item availability, duration, sync status, and last-success time.
- Telegram requests send the raw Web App `initData` in `Authorization: tma ...`; backend HMAC/freshness validation remains authoritative. Local dev auth now requires `DEV_AUTH_ENABLED=true` and the matching `DEV_AUTH_USER_ID`. The toggle defaults off and the app refuses production startup if development auth or YouTube mock mode is enabled. The frontend reads `/api/health` before sending the local development header.
- API connection/auth errors, loading, empty playlist, and no-search-results states are visible. An API failure no longer flips localhost/Telegram sessions to browser-local prototype storage. Video links and playlist links are distinguished in the import/add dialogs.
- Added `YOUTUBE_MOCK_MODE=true` deterministic server-side fixtures for playlist preview/import/sync and arbitrary valid video links. No key or outbound YouTube request is needed in this mode. Mock IDs are preview/test data; IFrame playback availability for them is not guaranteed.
- Added `npm run dev:demo`: it applies both migrations to an in-memory PGlite database, starts the same Fastify API, enables explicit local auth and YouTube mocks, and resets its database on stop. The persistent setup remains available with a local PostgreSQL and `npx prisma migrate deploy`.
- Copied `app.js`, `index.html`, and `api-states.css` to `public/`; verified SHA-256 hashes of root and served copies matched at the time of copying.
- Actual verification: lint, typecheck, build, and tests pass (16/16). The running `dev:demo` server also passed HTTP smoke requests for health, playlist create, mock YouTube import, and playlist details (4 imported tracks; first title `Moonlight Walk`; source status `SUCCESS`).
- Requested visual review could not run: the browser local-origin permission gate declined navigation to `http://127.0.0.1:8787`. No screenshot was captured and no alternate browser path was attempted.
- At the time of this frontend integration checkpoint, no real Telegram token or YouTube API key was configured. The later Render deployment is recorded at the top of this file. Favorites REST persistence remains outstanding; playback history GET/POST is implemented and integration-tested.

## Integration test update

- Added `src/integration.test.ts`, which boots an ephemeral PGlite PostgreSQL-in-WASM instance, applies migrations `0001` and `0002`, and connects the application through PGlite's PostgreSQL wire-protocol socket. Tests mock `fetch` and reject unexpected external requests.
- The integration scenario verifies public playlist import, duplicate-video deduplication, sync additions/removals/reordering, preservation of a locally added item and custom title, and cross-user playlist isolation using signed Telegram `initData` for the second user.
- `src/server.ts` now exports `createApp()` so Fastify injection tests can exercise routes without listening as the production entry point. Production startup remains enabled when the built server file is run directly.
- Added ESLint for the existing browser `app.js`; TypeScript source is checked by `typecheck`/build because the available TypeScript ESLint parser does not support the repository's TypeScript 7 compiler.
- Added cache-maintenance integration coverage: the test creates a user, playlist, local track, favorite, playback-history row, and 31-day-old YouTube metadata; it invokes the worker's real `maintainYouTubeMetadata` function with mocked failed YouTube fetches. It verifies metadata becomes `EXPIRED` and fields are cleared while the playlist, item, track, favorite, history, and local title remain.
- `prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code` ran using a pair of temporary PGlite servers for the configured datasource and shadow datasource. Actual output: `Loaded Prisma config from prisma.config.ts.`, `No difference detected.`, exit code `0`.
- Historical Docker availability check: `docker version` failed because PowerShell reported `docker` is not recognized as a command, so no `postgres:16` container was started at that time. This was superseded by the Neon PostgreSQL 17 verification at the top of this file; only PostgreSQL 16-specific compatibility remains unverified.
- No existing or production database was contacted or reset. No real YouTube request was made.
- Actual checks on 2026-11-08: `npm run lint`, `npm run typecheck`, `npm run build` passed; `npm test` passed (13/13, including PGlite route and cache-cleanup scenarios).

## Current status

Implemented a safe split between YouTube API cache and user-owned tracks/memberships. The user explicitly prohibited deleting compositions or related user data. Cache expiry now clears only metadata columns; it never deletes `Track`, `PlaylistItem`, `Favorite`, or `PlaybackHistory` records. A successful sync or video preview rehydrates cache by stable YouTube video ID.

## Design changes

- `Track` contains stable `youtubeVideoId` identity only; favorites and playback history refer to this stable row.
- `PlaylistItem.customTitle` stores the user's local title separately from YouTube metadata.
- `YouTubeMetadata` stores video title, channel, thumbnail, duration and freshness state. It has no foreign key to `Track`, so cache cleanup cannot cascade.
- `YouTubeSource` stores remote title/artwork and metadata status separately from the optional user playlist title/artwork.
- Migration `prisma/migrations/0002_separate_youtube_cache/migration.sql` creates the independent cache table, copies current API metadata into it, preserves legacy local item labels as user custom titles, and drops cached columns from `Track`. Existing playlist title labels are retained.
- Worker checks cache before 25 days; failed refresh marks it `STALE` and retries after six hours. At/after 30 days, only cached title/channel/thumbnail/duration are cleared and the row is marked `EXPIRED`. Unavailable videos clear cache fields and become `UNAVAILABLE` while user relations remain.
- Manual preview/sync can restore expired metadata by ID. The playlist page displays stale/expired cache state.

## Checks completed this turn

- Static review of migration `0002_separate_youtube_cache`: it creates an independent metadata cache, backfills it from legacy Track metadata before dropping those old metadata columns, preserves legacy local item titles in `PlaylistItem.customTitle`, and makes playlist titles nullable without clearing existing values. It contains no deletion of Track, PlaylistItem, Favorite, or PlaybackHistory rows and adds no cache-to-user-data foreign key/cascade.
- `npx prisma validate` passed using a placeholder `DATABASE_URL`; this validates the schema, not connectivity.
- Unit tests cover stale-vs-expired cache decisions and assert the expiry update contains only cache fields, without track/favorite references.
- Historical note (superseded by the Neon verification above): migrations `0001` and `0002` had been applied in ephemeral PGlite, while Docker was unavailable. Neon PostgreSQL 17 now has all three migrations deployed and the integration suite has run against an isolated Neon branch. No existing user database was reset.

## Remaining blockers

- **Resolved:** native PostgreSQL migration deployment, migration status/schema diff, and the integration suite have been verified on Neon PostgreSQL 17. PostgreSQL 16-specific compatibility is not verified. Never reset production or cascade-delete user data.
- The live Render URL and owner-entered production credentials are now configured, but Telegram commands, real YouTube import, and audible playback remain unverified. The public HTTPS URL is `https://telegram-music-mhem.onrender.com`.
- Metadata rehydration by video ID remains untested against a database/API integration fixture.
- Account data deletion route, privacy policy, external monitoring, and direct verification of production Telegram/YouTube integrations remain outstanding.
- Favorites REST persistence remains incomplete. Playback-history GET/POST API and user scoping are implemented and covered by integration tests; frontend uses these endpoints for Recently Played.

## Continue

Read `AGENTS.md`, `README.md`, this file and `docs/NEXT_AGENT_PROMPT.md`. Neon PostgreSQL 17 migration and integration verification is complete on 2026-11-08; do not rerun destructive setup or use the default Neon branch for fixture tests. If PostgreSQL 16 compatibility is required, use a new disposable isolated instance. Continue account-data deletion/privacy work, favorites API persistence, and metadata restoration coverage by stable video ID. Never add cache cleanup that deletes user relations.

## Production YouTube playback fix — 2026-11-08

- Root causes found and fixed in commit `accfaef` (deployed to Render): the playlist renderer omitted stored YouTube thumbnails, and the static IFrame API script could finish before the module installed `onYouTubeIframeAPIReady`. The API is now loaded after registering the callback; the player has a visible timeout/error state and uses a user click to start playback. Error codes 2, 5, 100, 101, and 150 have explicit messages/skip handling; code 153 and unknown errors stop with a message.
- Added a restrictive CSP and browser policies. Live `GET /` on `https://telegram-music-mhem.onrender.com/` returned 200 with `script-src` including `https://www.youtube.com`, frame sources `https://www.youtube.com` and `https://www.youtube-nocookie.com`, thumbnail sources `https://i.ytimg.com` and `https://*.ytimg.com`, `data:`, Telegram connect/script origins, and Telegram Web frame ancestors. `Permissions-Policy` allows autoplay/encrypted-media only for self and the two YouTube frame origins. `Referrer-Policy` is `strict-origin-when-cross-origin`. `X-Frame-Options` is absent; CSP `frame-ancestors` supplies the Telegram Web/self allowlist. No global protection was disabled.
- Live `GET /health`: HTTP 200, `{"ok":true,"service":"telegram-music"}`. Render dashboard showed deploy `accfaef` as Live.
- Live browser test on the same Render host: clicked the demo `Gangnam Style` track (PSY official channel, video ID `9bZkp7q19f0`) and then clicked play. The official iframe loaded the titled video, exposed YouTube's standard controls, showed the verified `officialpsy` channel and 20.6M subscriber count, and playback progress advanced from 0:05 to 0:06; UI reported playback. This confirms video load and playing state through this host, but browser tooling did not independently verify audible sound or test within Telegram's in-app webview.
- Browser console check returned no captured error/warning entries during this playback. The browser interface did not provide a network waterfall, so no claim is made about a full per-request network-error audit.
- Integration tests verify a mocked YouTube preview returns `videoId` and a valid `i.ytimg.com` thumbnail URL, the API persists and returns both fields, and the YouTube metadata cache retains the thumbnail. The public non-Telegram browser session is the local demo mode, not an authenticated production account; real YouTube Data API import in Telegram was not re-tested.
- Added CSP and Permissions/Referrer header integration assertions. Actual local checks after the fix: `npm run lint`, `npm run typecheck`, `npm test` (36/36), and `npm run build` passed. Commit `accfaef` is pushed to private `main`.
- Remaining verification: relaunch the Mini App from Telegram's menu to exercise the current Render URL in Telegram WebView, import/add a real YouTube video there and confirm thumbnail/API data, then verify audible playback on a device. The IFrame was visually loaded and playing in desktop browser, but audio output itself and the Telegram WebView were not verified.

## Video-first player and compact mode — 2026-11-08

- Commits `ae9ee3e`, `a8a5fd5`, `409cf32`, and `68d89e5` implement and refine the player; Render dashboard confirmed `68d89e5` live. The player view now places the official YouTube IFrame first at full content width with 16:9 sizing and `min-height:200px`, followed by title/channel, shuffle, previous/play/pause/next, repeat, favorite, add-to-playlist, queue, and links to YouTube and YouTube Music. A Premium hint directs background playback to the official apps; the Mini App itself still pauses on hidden/pagehide.
- The mini mode keeps the same iframe node mounted in its original DOM location and changes its layout, avoiding iframe reparenting/reload. When browsing home/library/other views it stays visible at a measured 317×200 px in the 390×844 mobile viewport used for the browser check. On Render, the public demo Gangnam Style video played via the official iframe; after switching from player to home and library, the playback clock advanced from 0:08 to 0:12 and the iframe remained visible. This was a desktop browser with a mobile viewport, not Telegram's actual WebView.
- That Render page showed the standalone local prototype (`Локальний прототип`) and bundled sample video. No real user-imported YouTube playlist, authenticated Telegram account session, Telegram mobile WebView, or audible output was tested. Do not describe these as verified; next verify them by reopening the bot Mini App and playing a user's real imported playlist.
- Added user-scoped `GET /api/favorites`, `POST /api/favorites/:videoId`, and `DELETE /api/favorites/:videoId`; the UI now loads/saves favorites through the API. Integration test verifies cache metadata, favorite removal, and isolation between two users. Existing playlist-track endpoint powers “Додати в плейлист”. No schema migration was needed.
- Added no background playback, audio extraction, yt-dlp, player overlays, or branding concealment. YouTube's own iframe controls and branding remain visible. Player queue tests and error/skip tests remain in the suite.
- Actual checks after the final source changes: `npm run lint`, `npm run typecheck`, `npm test` (37/37), `npm run build`, and `git diff --check` passed. Render `/` and `/health` returned HTTP 200 after deployment. Root and `public/` copies of the HTML/JS/CSS were synchronized; the asset URLs are versioned to avoid a stale player stylesheet after deployment.
- Latest implementation commit `68d89e5` was pushed to private `main` and confirmed live on Render. Follow-up docs commit will be pushed separately.

## Mini App library initialization fix — 2026-11-08

- Fixed the reported `Cannot set properties of null (setting 'textContent')` on library startup. After the mini-player markup was simplified, `renderPlayer()` still tried to set `#mini-player-title` and `#mini-player-channel`; `render()` runs before any current track exists, so that stale access threw during API bootstrap and was shown as a library connection error. Removed those detached-node writes.
- Added `player-ui.test.js` to check static player selector IDs against the served HTML and to assert the root/public HTML copies match. Bumped the module URL to `app.js?v=player-video-first-fix` to avoid reusing an older cached module.
- Actual checks after the fix: `npm run lint`, `npm run typecheck`, `npm test` (38/38), and `npm run build` passed.
- Pushed commit `6b1c8ad` to private `main`. Live checks: Render `GET /` returned 200 and referenced the versioned JS; the JS response no longer contains the removed mini-player IDs; `/health` returned 200. Reloading the public Render browser page produced no captured console errors/warnings. This is not a Telegram-account-authenticated Mini App session; ask the owner to close and reopen the Mini App to validate the library against its current session without inspecting or logging `initData`.
