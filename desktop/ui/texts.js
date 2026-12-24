// What the program itself says, in the languages of the page it shows. The
// texts of the page are in public/i18n.js, those of the bot in
// tgcloud/lib/texts.js. Used by src/ and by the windows of ui/.
export const TEXTS = {
  ru: {
    connectTitle: 'Luna на ПК',
    connectCopy: 'Войди через Telegram, чтобы здесь были твои плейлисты, избранное и «Мой вайб».',
    connectStart: 'Подключить Telegram',
    connectAgain: 'Открыть Telegram ещё раз',
    connectStep: 'Сейчас в Telegram откроется Luna. Нажми там «Подключить».',
    connectNothing: 'Ничего не произошло?',
    connectChatCopy: 'Попробуй через чат с ботом. Нажми внизу «Старт» или «Запустить», а потом «💻 Подключить ПК» в самом новом сообщении.',
    connectChat: 'Открыть чат с ботом',
    connectCode: 'Или нажми в Telegram «Скопировать код» и вставь его сюда. Никому его не отправляй: он открывает твою библиотеку.',
    code: 'Код',
    signIn: 'Войти',
    telegramFailed: 'Не удалось открыть Telegram.',
    codeFailed: 'Код не подходит. Нажми «Открыть Telegram ещё раз» и скопируй новый.',
    linkWait: 'Подключаю…',
    linkDone: 'Готово! Можно закрыть эту вкладку и вернуться в Luna.',
    linkExpired: 'Эта ссылка уже не действует. Нажми «Открыть Telegram ещё раз» в Luna.',

    offlineTitle: 'Нет соединения',
    offlineCopy: 'Проверь интернет. Luna попробует ещё раз через несколько секунд.',

    startVibe: 'Включить «Мой вайб»',
    play: 'Слушать',
    pause: 'Пауза',
    next: 'Следующий трек',
    previous: 'Предыдущий трек',
    favorite: 'Избранное',
    seek: 'Перемотка',
    sound: 'Звук',
    volume: 'Громкость',
    open: 'Открыть Luna',

    update: 'Обновить до {version} и перезапустить',
    miniPlayer: 'Мини-плеер',
    miniRight: 'Справа, возле часов',
    miniLeft: 'Слева',
    miniOff: 'Выключить',
    openAtLogin: 'Запускать вместе с Windows',
    signOut: 'Выйти из аккаунта',
    version: 'Версия {version}',
    quit: 'Выйти',
    hiddenTitle: 'Luna играет дальше',
    hiddenCopy: 'Управляй музыкой на панели задач. Закрыть совсем: значок Luna возле часов → «Выйти».',
    expiredTitle: 'Нужно обновить вход',
    expiredCopy: 'Нажми, и Luna сделает это через Telegram.',
    updateTitle: 'Luna {version} готова',
    updateCopy: 'Установится сама, когда музыка не играет и окно закрыто. Нажми, чтобы обновить сейчас.',
  },
  uk: {
    connectTitle: 'Luna на ПК',
    connectCopy: 'Увійди через Telegram, щоб тут були твої плейлисти, улюблене і «Мій вайб».',
    connectStart: 'Підключити Telegram',
    connectAgain: 'Відкрити Telegram ще раз',
    connectStep: 'Зараз у Telegram відкриється Luna. Натисни там «Підключити».',
    connectNothing: 'Нічого не сталося?',
    connectChatCopy: 'Спробуй через чат із ботом. Натисни внизу «Розпочати», а потім «💻 Підключити ПК» у найновішому повідомленні.',
    connectChat: 'Відкрити чат із ботом',
    connectCode: 'Або натисни в Telegram «Скопіювати код» і встав його сюди. Нікому його не надсилай: він відкриває твою бібліотеку.',
    code: 'Код',
    signIn: 'Увійти',
    telegramFailed: 'Не вдалося відкрити Telegram.',
    codeFailed: 'Код не підходить. Натисни «Відкрити Telegram ще раз» і скопіюй новий.',
    linkWait: 'Підключаю…',
    linkDone: 'Готово! Можна закрити цю вкладку й повернутися в Luna.',
    linkExpired: 'Це посилання вже не діє. Натисни «Відкрити Telegram ще раз» у Luna.',

    offlineTitle: 'Немає з’єднання',
    offlineCopy: 'Перевір інтернет. Luna спробує ще раз за кілька секунд.',

    startVibe: 'Увімкнути «Мій вайб»',
    play: 'Слухати',
    pause: 'Пауза',
    next: 'Наступний трек',
    previous: 'Попередній трек',
    favorite: 'Улюблене',
    seek: 'Перемотування',
    sound: 'Звук',
    volume: 'Гучність',
    open: 'Відкрити Luna',

    update: 'Оновити до {version} і перезапустити',
    miniPlayer: 'Міні-плеєр',
    miniRight: 'Справа, біля годинника',
    miniLeft: 'Зліва',
    miniOff: 'Вимкнути',
    openAtLogin: 'Запускати разом із Windows',
    signOut: 'Вийти з акаунта',
    version: 'Версія {version}',
    quit: 'Вийти',
    hiddenTitle: 'Luna грає далі',
    hiddenCopy: 'Керуй музикою на панелі завдань. Закрити зовсім: значок Luna біля годинника → «Вийти».',
    expiredTitle: 'Потрібно оновити вхід',
    expiredCopy: 'Натисни, і Luna зробить це через Telegram.',
    updateTitle: 'Luna {version} готова',
    updateCopy: 'Встановиться сама, коли музика не гратиме й вікно буде закрите. Натисни, щоб оновити зараз.',
  },
  fr: {
    connectTitle: 'Luna sur PC',
    connectCopy: 'Connecte-toi avec Telegram pour retrouver ici tes playlists, tes favoris et « Mon vibe ».',
    connectStart: 'Connecter Telegram',
    connectAgain: 'Rouvrir Telegram',
    connectStep: 'Luna va s’ouvrir dans Telegram. Appuie là-bas sur « Connecter ».',
    connectNothing: 'Il ne se passe rien ?',
    connectChatCopy: 'Essaie par la discussion avec le bot. Appuie en bas sur « Démarrer », puis sur « 💻 Connecter le PC » dans le message le plus récent.',
    connectChat: 'Ouvrir la discussion avec le bot',
    connectCode: 'Ou appuie sur « Copier le code » dans Telegram et colle-le ici. Ne l’envoie à personne : il ouvre ta bibliothèque.',
    code: 'Code',
    signIn: 'Se connecter',
    telegramFailed: 'Impossible d’ouvrir Telegram.',
    codeFailed: 'Ce code ne convient pas. Clique sur « Rouvrir Telegram » et copie le nouveau.',
    linkWait: 'Connexion…',
    linkDone: 'C’est fait ! Tu peux fermer cet onglet et revenir dans Luna.',
    linkExpired: 'Ce lien n’est plus valable. Clique sur « Rouvrir Telegram » dans Luna.',

    offlineTitle: 'Pas de connexion',
    offlineCopy: 'Vérifie ta connexion internet. Luna réessaiera dans quelques secondes.',

    startVibe: 'Lancer « Mon vibe »',
    play: 'Lire',
    pause: 'Pause',
    next: 'Titre suivant',
    previous: 'Titre précédent',
    favorite: 'Favoris',
    seek: 'Position',
    sound: 'Son',
    volume: 'Volume',
    open: 'Ouvrir Luna',

    update: 'Passer à la version {version} et redémarrer',
    miniPlayer: 'Mini-lecteur',
    miniRight: 'À droite, près de l’horloge',
    miniLeft: 'À gauche',
    miniOff: 'Désactiver',
    openAtLogin: 'Lancer avec Windows',
    signOut: 'Se déconnecter',
    version: 'Version {version}',
    quit: 'Quitter',
    hiddenTitle: 'Luna continue de jouer',
    hiddenCopy: 'Contrôle la musique depuis la barre des tâches. Pour tout fermer : icône Luna près de l’horloge → « Quitter ».',
    expiredTitle: 'Connexion à renouveler',
    expiredCopy: 'Clique ici, et Luna le fera avec Telegram.',
    updateTitle: 'Luna {version} est prête',
    updateCopy: 'Elle s’installera seule quand la musique sera arrêtée et la fenêtre fermée. Clique pour mettre à jour maintenant.',
  },
};

/** The page starts in the same one. */
export const DEFAULT_LANGUAGE = 'ru';
export const isLanguage = language => Object.hasOwn(TEXTS, language);

/** `say(key, vars)` for a language: the text with its {vars} filled in. */
export const textsIn = language => (key, vars = {}) =>
  TEXTS[isLanguage(language) ? language : DEFAULT_LANGUAGE][key].replace(/\{(\w+)\}/g, (_match, name) => vars[name]);

/** Puts a window of ui/ into words: data-text, data-label (for screen readers), data-tip and data-hint. Returns `say`. */
export function translate(language, page = document) {
  const say = textsIn(language);
  page.documentElement.lang = language;
  for (const element of page.querySelectorAll('[data-text]')) element.textContent = say(element.dataset.text);
  for (const element of page.querySelectorAll('[data-label]')) element.setAttribute('aria-label', say(element.dataset.label));
  for (const element of page.querySelectorAll('[data-tip]')) element.title = say(element.dataset.tip);
  for (const element of page.querySelectorAll('[data-hint]')) element.placeholder = say(element.dataset.hint);
  return say;
}

/** The language a window was opened with: `?language=`. */
export const openedIn = () => new URLSearchParams(location.search).get('language') ?? DEFAULT_LANGUAGE;
