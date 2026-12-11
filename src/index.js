const API = "https://api.telegram.org";
const OWNER_ID = "8704961764";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/setup") {
      if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
      try {
        const webhook = await fetch(`${API}/bot${env.BOT_TOKEN}/setWebhook`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            url: "https://vlfs-helper.damal-mas123456789.workers.dev/webhook",
            secret_token: env.WEBHOOK_SECRET,
            allowed_updates: ["message"]
          })
        });
        const webhookResult = await webhook.json();
        if (!webhookResult.ok) return Response.json(webhookResult, { status: 502 });
        const commands = [
          ["start","Запустить бота"],["help","Список команд"],
          ["ban","Забанить участника"],["unban","Разбанить по ID"],
          ["mute","Выдать мут"],["unmute","Снять мут"],["warn","Выдать предупреждение"],
          ["warnings","Список предупреждений"],["unwarn","Снять предупреждение"],
          ["kick","Исключить участника"],["purge","Удалить сообщения"],
          ["userinfo","Информация об участнике"],["promote","Назначить админа VLFS Helper"],
          ["demote","Снять роль админа VLFS Helper"],["admins","Список админов"]
        ].map(([command, description]) => ({ command, description }));
        const menu = await fetch(`${API}/bot${env.BOT_TOKEN}/setMyCommands`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ commands })
        });
        const menuResult = await menu.json();
        return Response.json({ webhook: webhookResult, commands: menuResult });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 502 });
      }
    }
    if (request.method === "GET" && url.pathname === "/") {
      return new Response("VLFS Helper is running.", { status: 200 });
    }
    if (request.method !== "POST" || url.pathname !== "/webhook") {
      return new Response("Not found", { status: 404 });
    }
    if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET || !env.DB) {
      return new Response("Bot is not configured", { status: 503 });
    }
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad request", { status: 400 });
    }

    try {
      if (update.message) await handleMessage(update.message, env);
      return Response.json({ ok: true });
    } catch (error) {
      console.error("Update handling failed:", error?.stack || error);
      if (update?.message?.chat?.id) {
        try {
          await reply(
            env,
            update.message.chat.id,
            "❌ Не удалось выполнить команду. Причина от Telegram: " + String(error?.message || "неизвестная ошибка").slice(0, 250),
            update.message.message_id
          );
        } catch (replyError) {
          console.error("Could not send error message:", replyError?.stack || replyError);
        }
      }
      return Response.json({ ok: true });
    }
  }
};

async function tg(env, method, payload) {
  const response = await fetch(`${API}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.description || `Telegram API error: ${method}`);
  return data.result;
}

async function reply(env, chatId, text, messageId) {
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text,
    ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {})
  });
}

async function handleMessage(message, env) {
  const chat = message.chat;
  const from = message.from;
  if (!chat || !from || chat.type === "private") return;

  await rememberMember(env, chat.id, from);
  if (!message.text) return;

  const text = message.text.trim();
  const parts = text.split(/\s+/);
  const rawCommand = parts[0].split("@")[0].toLowerCase();
  const aliases = {
    "бан": "/ban", "разбан": "/unban", "мут": "/mute", "размут": "/unmute",
    "варн": "/warn", "варны": "/warnings", "снятьварн": "/unwarn",
    "кик": "/kick", "очистить": "/purge", "инфо": "/userinfo", "помощь": "/help",
    "повысить": "/promote", "понизить": "/demote", "админы": "/admins"
  };
  if (!rawCommand.startsWith("/") && !aliases[rawCommand]) return;
  const command = aliases[rawCommand] || rawCommand;
  const args = parts.slice(1);
  const chatId = String(chat.id);

  if (command === "/start" || command === "/help") {
    return reply(env, chat.id, helpText(), message.message_id);
  }

  const roleCommand = ["/promote", "/demote", "/admins"].includes(command);
  if (roleCommand) {
    const telegramAdmin = await isTelegramAdmin(env, chat.id, from.id);
    if (command !== "/admins" && String(from.id) !== OWNER_ID && !telegramAdmin) {
      return reply(env, chat.id, "⛔ Повышать и снимать админов может главный владелец или администратор Telegram-чата.", message.message_id);
    }
    if (command === "/admins") {
      const rows = await env.DB.prepare("SELECT user_id,created_at FROM chat_admins WHERE chat_id=? ORDER BY created_at ASC").bind(chatId).all();
      const list = (rows.results || []).map((x, i) => `${i + 1}. ID ${x.user_id}`).join("\n");
      return reply(env, chat.id, "👮 Админы VLFS Helper в этом чате:\n" + (list || "Пока никого нет.") + `\n\nГлавный владелец: ${OWNER_ID}`, message.message_id);
    }
    const roleTarget = await resolveTarget(env, message, args[0]);
    if (!roleTarget) return usage(env, message, command + " (ответом на сообщение | @username | user_id)");
    if (String(roleTarget.id) === OWNER_ID) return reply(env, chat.id, "Этот пользователь — главный владелец. Его роль нельзя изменить.", message.message_id);
    if (command === "/promote") {
      await env.DB.prepare("INSERT OR IGNORE INTO chat_admins (chat_id,user_id,added_by) VALUES (?,?,?)").bind(chatId, String(roleTarget.id), String(from.id)).run();
      return reply(env, chat.id, `✅ ${mention(roleTarget)} назначен администратором VLFS Helper в этом чате.\nДля снятия роли: /demote ${roleTarget.id}`, message.message_id);
    }
    const removed = await env.DB.prepare("DELETE FROM chat_admins WHERE chat_id=? AND user_id=?").bind(chatId, String(roleTarget.id)).run();
    return reply(env, chat.id, removed.meta.changes ? `➖ С пользователя ${mention(roleTarget)} снята роль админа VLFS Helper.` : "У этого пользователя нет роли админа VLFS Helper.", message.message_id);
  }

  const allowed = await isChatAdmin(env, chat.id, from.id);
  if (!allowed) return reply(env, chat.id, "⛔ Команды модерации доступны только админам VLFS Helper или администраторам Telegram-чата.", message.message_id);

  const target = await resolveTarget(env, message, args[0]);
  const reason = args.slice(target?.consumed || 0).join(" ") || "Причина не указана";

  if (command === "/ban") {
    if (!target) return usage(env, message, "/ban (ответом на сообщение | @username | user_id) [причина]");
    await tg(env, "banChatMember", { chat_id: chat.id, user_id: target.id });
    return reply(env, chat.id, `🔨 Пользователь ${mention(target)} забанен.\nПричина: ${reason}`, message.message_id);
  }

  if (command === "/unban") {
    const id = target?.id || numericId(args[0]);
    if (!id) return usage(env, message, "/unban user_id");
    await tg(env, "unbanChatMember", { chat_id: chat.id, user_id: id, only_if_banned: true });
    return reply(env, chat.id, `✅ Пользователь ID ${id} разбанен.`, message.message_id);
  }

  if (command === "/mute") {
    if (!target) return usage(env, message, "/mute (reply | @username | user_id) [10м|2ч|1д] [причина]");
    const suppliedDuration = args[target.consumed];
    const duration = isDuration(suppliedDuration) ? parseDuration(suppliedDuration) : 3600;
    const muteReason = args.slice(target.consumed + (isDuration(suppliedDuration) ? 1 : 0)).join(" ") || "Причина не указана";
    const until = Math.floor(Date.now() / 1000) + duration;
    await tg(env, "restrictChatMember", {
      chat_id: chat.id,
      user_id: target.id,
      permissions: { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false, can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false, can_add_web_page_previews: false },
      use_independent_chat_permissions: true,
      until_date: until
    });
    return reply(env, chat.id, `🔇 ${mention(target)} получил мут на ${formatDuration(duration)}.\nПричина: ${muteReason}`, message.message_id);
  }

  if (command === "/unmute") {
    if (!target) return usage(env, message, "/unmute (reply | @username | user_id)");
    await tg(env, "restrictChatMember", {
      chat_id: chat.id, user_id: target.id,
      permissions: { can_send_messages: true, can_send_audios: true, can_send_documents: true, can_send_photos: true, can_send_videos: true, can_send_video_notes: true, can_send_voice_notes: true, can_send_polls: true, can_send_other_messages: true, can_add_web_page_previews: true }
    });
    return reply(env, chat.id, `🔊 Мут с пользователя ${mention(target)} снят.`, message.message_id);
  }

  if (command === "/warn") {
    if (!target) return usage(env, message, "/warn (reply | @username | user_id) [причина]");
    await env.DB.prepare("INSERT INTO warnings (chat_id,user_id,moderator_id,reason) VALUES (?,?,?,?)")
      .bind(chatId, String(target.id), String(from.id), reason).run();
    const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM warnings WHERE chat_id=? AND user_id=?")
      .bind(chatId, String(target.id)).first();
    return reply(env, chat.id, `⚠️ ${mention(target)} получил предупреждение №${count.total}.\nПричина: ${reason}`, message.message_id);
  }

  if (command === "/warnings") {
    if (!target) return usage(env, message, "/warnings (reply | @username | user_id)");
    const rows = await env.DB.prepare("SELECT id,reason,created_at FROM warnings WHERE chat_id=? AND user_id=? ORDER BY id DESC LIMIT 20")
      .bind(chatId, String(target.id)).all();
    const list = rows.results || [];
    return reply(env, chat.id, list.length
      ? `📋 Предупреждения ${mention(target)}:\n` + list.map((w, i) => `${i + 1}. #${w.id} — ${w.reason} (${w.created_at})`).join("\n")
      : "У пользователя нет предупреждений.", message.message_id);
  }

  if (command === "/unwarn") {
    if (!target || !args[target.consumed]) return usage(env, message, "/unwarn (reply | @username | user_id) номер");
    const warningId = Number(args[target.consumed]);
    if (!Number.isInteger(warningId) || warningId < 1) return usage(env, message, "Укажи номер предупреждения.");
    const result = await env.DB.prepare("DELETE FROM warnings WHERE id=? AND chat_id=? AND user_id=?")
      .bind(warningId, chatId, String(target.id)).run();
    return reply(env, chat.id, result.meta.changes ? "✅ Предупреждение снято." : "Предупреждение не найдено.", message.message_id);
  }

  if (command === "/kick") {
    if (!target) return usage(env, message, "/kick (reply | @username | user_id) [причина]");
    await tg(env, "banChatMember", { chat_id: chat.id, user_id: target.id });
    await tg(env, "unbanChatMember", { chat_id: chat.id, user_id: target.id, only_if_banned: true });
    return reply(env, chat.id, `👢 ${mention(target)} исключён.\nПричина: ${reason}`, message.message_id);
  }

  if (command === "/purge") {
    const count = Math.min(100, Math.max(1, Number(args[0]) || 10));
    let deleted = 0;
    const start = message.reply_to_message?.message_id || message.message_id;
    for (let id = start; id > Math.max(0, start - count); id--) {
      try { await tg(env, "deleteMessage", { chat_id: chat.id, message_id: id }); deleted++; } catch { /* message may be too old or unavailable */ }
    }
    return reply(env, chat.id, `🧹 Удалено сообщений: ${deleted}`, undefined);
  }

  if (command === "/userinfo") {
    if (!target) return usage(env, message, "/userinfo (reply | @username | user_id)");
    const known = await env.DB.prepare("SELECT username,first_name,last_name,last_seen_at FROM members WHERE chat_id=? AND user_id=?")
      .bind(chatId, String(target.id)).first();
    return reply(env, chat.id, `👤 Пользователь\nID: ${target.id}\nИмя: ${[known?.first_name, known?.last_name].filter(Boolean).join(" ") || target.first_name || "неизвестно"}\nUsername: ${known?.username ? "@" + known.username : "неизвестен"}\nПоследняя активность: ${known?.last_seen_at || "неизвестна"}`, message.message_id);
  }

  return reply(env, chat.id, "Неизвестная команда. Напиши /help", message.message_id);
}

async function rememberMember(env, chatId, user) {
  await env.DB.prepare(`INSERT INTO members (chat_id,user_id,username,first_name,last_name,last_seen_at)
    VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(chat_id,user_id) DO UPDATE SET username=excluded.username, first_name=excluded.first_name, last_name=excluded.last_name, last_seen_at=CURRENT_TIMESTAMP`)
    .bind(String(chatId), String(user.id), user.username || null, user.first_name || null, user.last_name || null).run();
}

async function isTelegramAdmin(env, chatId, userId) {
  try {
    const member = await tg(env, "getChatMember", { chat_id: chatId, user_id: userId });
    return member.status === "creator" || member.status === "administrator";
  } catch { return false; }
}

async function isChatAdmin(env, chatId, userId) {
  if (String(userId) === OWNER_ID) return true;
  if (await isTelegramAdmin(env, chatId, userId)) return true;
  const row = await env.DB.prepare("SELECT 1 AS ok FROM chat_admins WHERE chat_id=? AND user_id=?").bind(String(chatId), String(userId)).first();
  return Boolean(row);
}

async function resolveTarget(env, message, token) {
  if (message.reply_to_message?.from) {
    const u = message.reply_to_message.from;
    return { id: u.id, username: u.username, first_name: u.first_name, consumed: 0 };
  }
  if (!token) return null;
  const id = numericId(token);
  if (id) return { id, consumed: 1 };
  if (token.startsWith("@")) {
    const row = await env.DB.prepare("SELECT user_id,username,first_name FROM members WHERE chat_id=? AND lower(username)=lower(?)")
      .bind(String(message.chat.id), token.slice(1)).first();
    if (row) return { id: Number(row.user_id), username: row.username, first_name: row.first_name, consumed: 1 };
  }
  return null;
}

function numericId(value) {
  return /^-?\d{5,20}$/.test(String(value || "")) ? Number(value) : null;
}
function isDuration(value) { return Boolean(value && parseDuration(value)); }
function parseDuration(value) {
  const match = String(value || "").match(/^(\d+)(м|мин|m|h|ч|д|d)$/i);
  if (!match) return null;
  const n = Number(match[1]);
  if (n < 1) return null;
  const unit = match[2].toLowerCase();
  const seconds = ["м", "мин", "m"].includes(unit) ? n * 60 : ["h", "ч"].includes(unit) ? n * 3600 : n * 86400;
  return seconds <= 366 * 86400 ? seconds : null;
}
function formatDuration(seconds) {
  if (seconds % 86400 === 0) return `${seconds / 86400} д.`;
  if (seconds % 3600 === 0) return `${seconds / 3600} ч.`;
  return `${seconds / 60} мин.`;
}
function mention(user) {
  return user.username ? "@" + user.username : (user.first_name || String(user.id)) + " (ID: " + user.id + ")";
}
function escapeHtml(value) { return String(value).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
async function usage(env, message, text) { return reply(env, message.chat.id, "Использование: " + text, message.message_id); }
function helpText() {
  return [
    "🛡 VLFS Helper — команды модерации",
    "",
    "/ban — бан участника",
    "/unban ID — разбан по ID",
    "/mute — мут (например: /mute @user 10м флуд)",
    "/unmute — снять мут",
    "/warn — выдать предупреждение",
    "/warnings — список предупреждений",
    "/unwarn — снять предупреждение по номеру",
    "/kick — исключить участника",
    "/purge 10 — удалить сообщения",
    "/userinfo — информация об участнике",
    "/promote — назначить админа VLFS Helper (ответом или ID)",
    "/demote — снять роль админа VLFS Helper",
    "/admins — список админов VLFS Helper",
    "",
    "Цель можно указать ответом на её сообщение, через @username (если бот уже видел пользователя) или числовым ID.",
    "Главный владелец VLFS Helper: " + OWNER_ID,
    "Команды модерации доступны админам VLFS Helper и администраторам Telegram. Боту нужны права администратора."
  ].join("\n");
}
