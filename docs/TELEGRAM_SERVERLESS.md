# Telegram Serverless

Бот, база даних і Mini App працюють на серверах Telegram ([офіційна документація](https://core.telegram.org/bots/serverless)). Render, Neon і UptimeRobot після перемикання не потрібні.

## Щоденна робота

```text
npm run tg:dev       застосунок на http://127.0.0.1:8787 без бота, з тимчасовою базою і несправжнім YouTube
npm run tg:test      тести
npm run tg:deploy    перевірка коду, тести і викладення в Telegram
npx tgcloud migrate  застосувати зміни в tgcloud/schema.js до бази (окремо від викладення)
npx tgcloud tasks    черга задач і розклад
```

Після зміни команд бота один раз: `npx tgcloud run tasks/setup "{}"`. Адреса й ключ лишаються ті самі, а бот отримує команди й кнопку трьома мовами.

## Де що лежить

| Шлях | Що це |
|---|---|
| `public/` | Mini App. Викладається як є, без збірки |
| `public/i18n.js` | усі тексти застосунку трьома мовами, також для кодів від сервера (`why_…`, `note_…`, `error_…`) |
| `public/js/serverless-api.js` | які функції викликає Mini App |
| `tgcloud/endpoints/` | функції для Mini App (`POST /api/<назва>`) |
| `tgcloud/handlers/` | повідомлення і кнопки бота, логіка в `tgcloud/lib/bot.js`, тексти в `tgcloud/lib/texts.js` |
| `tgcloud/tasks/` | фонові задачі: синхронізація, оновлення даних YouTube, налаштування |
| `tgcloud/schema.js` | таблиці бази (SQLite) |
| `tgcloud.jsonc` | хостинг Mini App і розклад (UTC) |
| `scripts/local-tgcloud/` | локальна заміна платформи для `tg:dev` і тестів |

Обмеження платформи: у `tgcloud/` працює лише звичайний JavaScript без npm-пакетів, немає таймерів, змінних середовища, зовнішніх ключів. Адреса застосунку і ключ YouTube лежать у сховищі `kv`, їх записує `tasks/setup`.

## Перше перемикання

Спершу краще пройти все на тестовому боті: створіть його в @BotFather, і справжній бот на Render цього не помітить. Крок 1 для тестового бота пропустіть.

1. **Render:** призупиніть сервіс (Suspend). Інакше він після перезапуску забере бота назад, а нові зміни не потраплять у копію бази.
2. **@BotFather:** ваш бот → Serverless → увімкнути → CLI Access → скопіювати Access token.
3. У папці проекту (Node.js 22.15 або новіший):

   ```text
   npm install
   npx tgcloud login
   npx tgcloud fetch
   npx tgcloud push
   npx tgcloud migrate
   ```

   `login` попросить токен із кроку 2. `push` надрукує адресу застосунку, схожу на `https://app123.tgcloud.ai`.
4. Збережіть адресу і ключ YouTube Data API (він є у змінних Render, `YOUTUBE_API_KEY`):

   ```text
   npx tgcloud run tasks/setup "{ appOrigin: 'https://app123.tgcloud.ai', youtubeApiKey: 'КЛЮЧ' }"
   ```

5. Перенесіть бібліотеку. У файлі `.env` має бути `DATABASE_URL` з адресою Neon. Стара база лише читається, команду можна повторювати:

   ```text
   npm run tg:import
   ```

6. `npx tgcloud webhook sync`, потім `npx tgcloud webhook` має показати `in sync`.
7. **@BotFather:** вкажіть адресу застосунку як адресу Mini App і ввімкніть Main App (бот → Mini Apps) з тією самою адресою: через нього Luna для Windows оновлює вхід.
8. Перевірте `/start`, `/playlists`, відтворення, імпорт плейлиста і «Мій вайб».

**Повернутися назад:** Resume у Render, він сам забере бота. Зміни, зроблені після перемикання, у стару базу не потраплять.

Коли все працює, можна видалити `src/`, `prisma/`, `Dockerfile`, `docker-compose.yml`, `scripts/migrate-to-tgcloud.mjs` і `tgcloud/tasks/importData.js`.
