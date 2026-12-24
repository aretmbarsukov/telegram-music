# Luna для телевізора

Два застосунки, LG (webOS) і Android TV, показують ту саму сторінку `/tv.html` з хостингу. Тож зміни інтерфейсу приходять на телевізор самі, а перевстановлювати застосунок треба лише після змін у `tv/webos/` або `tv/android/`.

`/tv.html`, `/tv/app.js` і `/tv/app.css` у `public/` **зібрані**: їх робить `npm run tv:build` з `public/index.html`, `public/js/` і `tv/src/`. Після зміни в будь-якому з них запусти його знову й закоміть результат, інакше впаде `tv.test.js`. Плеєр лишається один: `public/js/main.js`; телевізор додає свій вигляд і пульт.

```text
npm run tg:dev          локальний сервер; http://127.0.0.1:8787/tv.html (стрілки, Enter, Esc замість пульта; ?connect показує вхід)
npm run tv:build        сторінка для телевізорів
npm run tv:lg           tv/release/ai.tgcloud.luna_<версія>_all.ipk
npm run tv:android      tv/release/luna-tv.apk (потрібні JDK і Android SDK, див. android/build.mjs)
```

## Встановити на LG

Потрібен телевізор 2020 року або новіший (webOS 5+).

1. На телевізорі: LG Content Store → **Developer Mode** → увійти з безкоштовним акаунтом LG Developer → Dev Mode Status **ON** → Key Server **ON**.
2. На комп’ютері в тій самій мережі: [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop) → Add device → IP телевізора і Passphrase з екрана.
3. Apps → Install → вибрати `.ipk`.

Режим розробника LG має строк. Коли він скінчиться, LG видалить Luna: продовжуй його кнопкою **Extend** у застосунку Developer Mode.

## Встановити на Android TV

Відкрити `luna-tv.apk` на телевізорі (з флешки або через «Send files to TV») і дозволити встановлення з цього джерела. Або `adb install luna-tv.apk`. Потрібен Android 6+ з Android System WebView 68+.

Оновлення встановиться поверх, лише якщо його підписано тим самим ключем. Ключ **не** лежить у репозиторії: `LUNA_KEYSTORE` і `LUNA_KEYSTORE_PASSWORD` вказують на нього. Нова версія потребує більших `VERSION` і `VERSION_CODE` в `android/build.mjs`, а для LG `version` в `webos/appinfo.json`.

## Пульт

- Стрілки й OK. Довге OK на треку відкриває його меню. Назад закриває верхнє, веде назад, а на головній питає, чи вийти.
- Кнопки ▶ ⏸ ⏭ ⏮ працюють усюди, ⏩ ⏪ перемотують на 10 секунд; на лінії часу це роблять ← →.
- Хвилина без натискань: відкривається великий плеєр, ще 8 секунд, і лишаються обкладинка, назва й час.
- «Кліп» у великому плеєрі показує відео замість обкладинки.
- Коли застосунок сховано, музика стає на паузу: YouTube не можна грати без картинки.

## Вхід

Telegram на телевізорі немає, а сервер не відповідає без підпису Telegram. Тому телевізор показує QR-код з відкритою половиною одноразового ключа → бот (`/start tv_<ключ>`) дає кнопку Mini App → людина звіряє 4 цифри й підтверджує → Mini App шифрує підписані дані Telegram (ECDH P-256, AES-GCM) → `tgcloud/endpoints/connectTv.js` кладе їх на [ntfy.sh](https://ntfy.sh) → телевізор забирає й розшифровує. ntfy.sh, сторонній сервіс, бачить лише випадкову назву й шифр. Відкрити його може тільки цей телевізор: знімка QR-коду для цього замало. Код: `public/js/tv-link.js`, `src/connect.js`.

Скільки часу платформа Telegram приймає ці дані, не задокументовано: на 401 телевізор знову покаже QR-код.

## Код

- `src/focus.js` вибирає сусіда для стрілки, `src/remote.js` робить решту пульта, `src/shell.js` перебудовує сторінку, `src/compat.js` дає старим телевізорам те, чого їм бракує.
- `src/tv.css`: 1rem = 1/120 ширини. Chromium 68 не знає `gap` у flex, `inset`, `aspect-ratio`, `color-mix`, `:is`, а кнопка там не може бути grid.
- `android/`: одна Activity з WebView без бібліотек. Сторінка викликає `window.lunaAndroid`, застосунок викликає `lunaTv.back()` і `lunaTv.media(…)`. Встановлені версії живуть довго, тож ці назви мають працювати й далі.
- `.github/workflows/tv.yml` встановлює APK на віртуальний Android TV 12 і 14 і проходить його кнопками пульта (`android/test.mjs`).
