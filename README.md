# VLFS Helper

Русскоязычный Telegram-бот для модерации групп. Развёртывание: Cloudflare Workers + D1.

## Возможности первой версии
- Команды с `/`: `/help`, `/ban`, `/unban`, `/mute`, `/unmute`, `/warn`, `/warnings`, `/unwarn`, `/kick`, `/purge`, `/userinfo`, `/promote`, `/demote`, `/admins`.
- Поддерживаются и slash-команды (`/mute`), и русские текстовые алиасы (`Мут`, `Бан`, `Варн`, `Кик`, `Размут`, `Разбан`). Команды можно писать ответом на сообщение нарушителя или с аргументом `@username` / числовым Telegram ID.
- Бот запоминает username и ID участников, когда видит их сообщения. Telegram Bot API не предоставляет универсального метода поиска произвольного участника группы по username: для надёжной модерации используйте reply или ID, либо ранее замеченный username.
- Роли VLFS Helper отдельны от ролей Telegram: главный владелец `8704961764` имеет доступ во всех чатах; в каждом чате можно назначать локальных админов через `/promote` и снимать через `/demote`.
- Права самого бота проверяются Telegram при выполнении действия; для реального бана/мута/удаления бот должен быть администратором группы.
- Предупреждения и известные участники сохраняются в D1.

## Команды

Русские варианты тоже работают обычным текстом: `Мут @username 10м флуд`, `Бан @username реклама`, `Варн @username причина`, `Кик @username причина`, `Размут @username`, `Разбан 123456789`.
- `/ban @username [причина]` — бан.
- `/unban <user_id>` — разбан по ID.
- `/mute @username [10м|2ч|1д] [причина]` — мут (по умолчанию 1 час).
- `/unmute @username` — снять мут.
- `/warn @username [причина]` — предупреждение.
- `/warnings @username` — список предупреждений.
- `/unwarn @username <номер>` — удалить предупреждение по номеру.
- `/kick @username [причина]` — исключить (пользователь сможет вернуться по ссылке).
- `/purge [количество]` — удалить до 100 сообщений, включая команду.
- `/userinfo @username` — известная боту информация об участнике.
- `/promote` — назначить админа VLFS Helper (ответом на сообщение или ID).
- `/demote` — снять роль админа VLFS Helper.
- `/admins` — список админов VLFS Helper в чате.

Для целевого пользователя можно вместо аргумента ответить командой на его сообщение.

## Локальная проверка
```bash
npm install
npx wrangler d1 create vlfs-helper-db
# вставьте database_id в wrangler.toml
npx wrangler d1 execute vlfs-helper-db --file=./schema.sql
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
npx wrangler deploy
```

Webhook уже развёрнут: `https://vlfs-helper.damal-mas123456789.workers.dev/webhook`. После добавления `BOT_TOKEN` установите webhook:
```bash
curl -X POST "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" \
  -d "url=https://YOUR-WORKER.workers.dev/webhook" \
  -d "secret_token=$WEBHOOK_SECRET" \
  -d 'allowed_updates=["message"]'
```
Секрет webhook должен совпадать с `WEBHOOK_SECRET`. Добавьте бота в группу и выдайте ему права администратора на блокировку, ограничение участников и удаление сообщений.

## Переменные и секреты
- `BOT_TOKEN` — секрет Telegram-бота.
- `WEBHOOK_SECRET` — уже создан в Cloudflare как secret; его значение нужно передать Telegram при установке webhook.
- `DB` — binding Cloudflare D1 (настраивается в wrangler.toml).

Не коммитьте токен бота в репозиторий.
