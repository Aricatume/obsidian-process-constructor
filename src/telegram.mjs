// Отправка в Телеграм через бота. Два шага: prepare готовит сообщение, которое увидит человек, send отправляет ровно его после «да».
//   send(запрос) это requestUrl плагина. Токен живёт в адресе запроса, поэтому чужие ошибки наружу не пускаем: в них бывает адрес.
export class SendError extends Error {
  constructor(say, code) {
    super(say);
    this.code = code; // вход | чат | связь | подождать | текст | неизвестно | повтор
  }
}
const LIMIT = 4096; // столько знаков принимает Телеграм в одном сообщении
const PARTS = 10;

export const STEPS = [
  { say: "Откройте в Телеграме @BotFather, отправьте ему /newbot и придумайте боту имя. Он пришлёт токен: длинную строку с двоеточием.", link: "https://t.me/BotFather" },
  { say: "Вставьте токен сюда." },
  { say: "Напишите своему боту любое слово. Если бриф нужен в группе, добавьте бота туда и напишите в группе /start. Потом нажмите «Найти чат»." },
];
export const FIELDS = [
  { id: "token", title: "Токен бота", hint: "Его прислал BotFather, вида 123456:ABC-DEF", link: "https://t.me/BotFather", secret: true, required: true },
  { id: "chat", title: "Куда отправлять", hint: "Нажмите «Найти чат» или впишите @имя канала, где бот администратор", secret: false, required: true, find: "chats" },
];

const NOT_SENT = /ERR_(NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|CONNECTION_REFUSED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED|CERT_\w+)|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH/;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function call({ send, conn }, method, body) {
  const token = (conn.token ?? "").trim();
  if (!/^\d+:[\w-]{20,}$/.test(token)) throw new SendError("Это не похоже на токен бота. Скопируйте его из сообщения BotFather целиком, он вида 123456:ABC-DEF.", "вход");
  let res;
  try {
    res = await send({ url: `https://api.telegram.org/bot${token}/${method}`, method: "POST", contentType: "application/json", body: JSON.stringify(body ?? {}), throw: false });
  } catch (e) {
    const sure = NOT_SENT.test(`${e?.code ?? ""} ${e?.message ?? ""} ${e?.cause?.code ?? ""}`);
    throw new SendError("Телеграм не отвечает. Проверьте интернет. Если Телеграм у вас открывается только через VPN, включите его для всего компьютера.", sure ? "связь" : "неизвестно");
  }
  let json = null;
  try {
    json = JSON.parse(res.text);
  } catch { /* разберём по коду ниже */ }
  if (json?.ok) return json.result;
  if (!json || res.status >= 500) throw new SendError(`Вместо Телеграма ответило что-то другое или у него сбой (код ${res.status}).`, "неизвестно");
  const why = String(json.description ?? "").split(token).join("•••").slice(0, 200);
  if (res.status === 401 || res.status === 404) throw new SendError("Телеграм не узнал токен. Скопируйте его у BotFather ещё раз. Если токен перевыпускали, старый больше не работает.", "вход");
  if (res.status === 429) throw Object.assign(new SendError("Телеграм просит подождать: слишком много сообщений подряд.", "подождать"), { after: Number(json.parameters?.retry_after) || 5 });
  if (json.parameters?.migrate_to_chat_id) throw new SendError("Группа переехала, у неё новый номер. Нажмите «Найти чат» и выберите её заново.", "чат");
  if (/chat not found/i.test(why)) throw new SendError("Такой чат боту не виден. Напишите боту первое сообщение сами или добавьте его в группу, потом нажмите «Найти чат».", "чат");
  if (/blocked by the user|deactivated/i.test(why)) throw new SendError("Бот заблокирован в этом чате. Откройте его в Телеграме и нажмите «Запустить».", "чат");
  if (/kicked|not a member|not enough rights|need administrator|CHAT_WRITE_FORBIDDEN|can't initiate/i.test(why)) throw new SendError("Бот не может писать в этот чат. Добавьте его туда, а в канале сделайте администратором.", "чат");
  throw new SendError(`Телеграм не принял запрос: «${why}».`, "текст");
}

const titleOf = (c) => c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || (c.username ? `@${c.username}` : String(c.id));

// Ничего не отправляет: только узнаёт бота и чат.
export async function check(ctx) {
  try {
    const me = await call(ctx, "getMe");
    if (!ctx.conn.chat) return { ok: false, say: `Бот @${me.username} на связи. Осталось выбрать, куда отправлять: напишите ему любое слово и нажмите «Найти чат».`, code: "чат", bot: me.username };
    const chat = await call(ctx, "getChat", { chat_id: ctx.conn.chat });
    return { ok: true, say: `Бот @${me.username} на связи, отправлять будет сюда: ${titleOf(chat)}.`, bot: me.username, title: titleOf(chat) };
  } catch (e) {
    return { ok: false, say: e instanceof SendError ? e.message : "Не получилось прочитать ответ Телеграма.", code: e.code };
  }
}

// ---------- прочитать, что написали боту ----------
// Телеграм отдаёт не больше сотни за раз, следующую сотню только после отметки «прочитано», а непрочитанное хранит сутки.
// Поэтому keep(сообщения) сначала сохраняет, и только потом ставим отметку. Последняя пачка остаётся без отметки и придёт ещё раз: повтор узнаётся по id.
const KINDS = [["photo", "фото"], ["voice", "голосовое"], ["audio", "аудио"], ["video", "видео"], ["video_note", "кружок"], ["document", "файл"], ["sticker", "стикер"], ["location", "место на карте"], ["contact", "контакт"], ["poll", "опрос"]];
export function messageOf(u) {
  const m = u.message ?? u.edited_message ?? u.channel_post ?? u.edited_channel_post;
  if (!m?.chat) return null;
  const what = KINDS.filter(([k]) => m[k]).map(([k, name]) => `[${name}${m[k].file_name ? ` ${m[k].file_name}` : ""}]`).join(" ");
  const text = [what, m.text ?? m.caption ?? ""].filter(Boolean).join(" ").trim();
  if (!text || /^\/start(@\w+)?$/.test(text)) return null;
  const who = m.from ? titleOf(m.from) : titleOf(m.chat);
  const chat = m.chat.type === "private" ? "" : titleOf(m.chat);
  return { id: `${m.chat.id}/${m.message_id}${m.edit_date ? `/${m.edit_date}` : ""}`, name: chat ? `${who}, «${chat}»` : who, from: [who, m.from?.username && `@${m.from.username}`].filter(Boolean).join(", "), date: new Date((m.edit_date ?? m.date) * 1000).toISOString(), text, files: [] };
}
export async function read(ctx, { keep }) {
  let offset;
  for (let n = 0; n < 50; n++) {
    let list;
    try {
      list = await call(ctx, "getUpdates", { limit: 100, timeout: 0, ...(offset && { offset }) });
    } catch (e) {
      if (/webhook|terminated by other/i.test(e.message)) throw new SendError("Этот бот уже работает в другой программе. Создайте для процессов отдельного бота.", "чат");
      throw e;
    }
    await keep(list.map(messageOf).filter(Boolean));
    if (list.length < 100) return;
    offset = Math.max(...list.map((u) => u.update_id)) + 1;
  }
}

// Чаты, где боту недавно писали. Читаем без отметки о прочтении, сообщения остаются на месте.
export async function chats(ctx) {
  let list;
  try {
    list = await call(ctx, "getUpdates", { limit: 100, timeout: 0 });
  } catch (e) {
    if (/webhook|terminated by other/i.test(e.message)) throw new SendError("Этот бот уже работает в другой программе. Создайте для процессов отдельного бота.", "чат");
    throw e;
  }
  const found = new Map();
  for (const u of list) {
    const c = (u.message ?? u.edited_message ?? u.channel_post ?? u.my_chat_member)?.chat;
    if (c) found.set(c.id, { id: String(c.id), title: titleOf(c), kind: { private: "личный чат", channel: "канал" }[c.type] ?? "группа" });
  }
  return [...found.values()].reverse();
}

// ---------- сообщение ----------
// Разметку заметки переводим в оформление Телеграма: он принимает чистый текст и список «с какого знака что выделено».
// Так ни одна звёздочка или скобка в тексте не ломает отправку.
const INLINE = /`([^`\n]+)`|\*\*(\S(?:[^\n]*?\S)?)\*\*|(?<![\p{L}\d_*])[*_](\S(?:[^\n*_]*[^\s*_])?)[*_](?![\p{L}\d_*])|!?\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gu;
export function toTelegram(md) {
  let text = "";
  const marks = [];
  const mark = (type, from, more) => text.length > from && marks.push({ type, offset: from, length: text.length - from, ...more });
  const inline = (s) => {
    let at = 0;
    for (const m of s.matchAll(INLINE)) {
      text += s.slice(at, m.index);
      const from = text.length;
      if (m[1]) (text += m[1]), mark("code", from);
      else if (m[2]) inline(m[2]), mark("bold", from);
      else if (m[3]) (text += m[3]), mark("italic", from);
      else if (m[4]) text += m[5] ?? m[4].split("/").pop();
      else (text += m[6]), mark("text_link", from, { url: m[7] });
      at = m.index + m[0].length;
    }
    text += s.slice(at);
  };
  const lines = md.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").trim().split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (i) text += "\n";
    const from = text.length;
    let m;
    if (/^\s*```/.test(l) || /^\s*\|.*\|\s*$/.test(l)) {
      const code = /^\s*```/.test(l);
      const keep = [];
      if (!code) keep.push(l);
      while (++i < lines.length && (code ? !/^\s*```/.test(lines[i]) : /^\s*\|.*\|\s*$/.test(lines[i]))) keep.push(lines[i]);
      if (!code) i--;
      text += keep.filter((x) => code || !/^[\s|:-]+$/.test(x)).join("\n");
      mark("pre", from);
    } else if ((m = l.match(/^#{1,6}\s+(.+)$/))) {
      const n = marks.length;
      inline(m[1]);
      marks.splice(n, marks.length, ...marks.slice(n).filter((x) => x.type !== "bold"));
      mark("bold", from);
    } else if ((m = l.match(/^(\s*)[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/))) {
      text += `${m[1]}${m[2] === undefined ? "•" : m[2] === " " ? "☐" : "☑"} `;
      inline(m[3]);
    } else inline(l.replace(/^>\s?/, ""));
  }
  return { text, entities: marks };
}

// Длинное делим по абзацам, потом по строкам, потом по словам. Оформление переезжает вместе со своим куском.
export function cut({ text, entities }, limit = LIMIT) {
  const out = [];
  for (let at = 0; at < text.length; ) {
    while (/\s/.test(text[at] ?? "")) at++;
    if (at >= text.length) break;
    let to = Math.min(text.length, at + limit);
    if (to < text.length) {
      const room = text.slice(at, to + 1);
      const by = ["\n\n", "\n", " "].map((x) => room.lastIndexOf(x)).find((n) => n > limit / 3);
      if (by) to = at + by;
      else if (/[\ud800-\udbff]/.test(text[to - 1])) to--;
    }
    const body = text.slice(at, to).trimEnd();
    const end = at + body.length;
    const start = at;
    if (body) out.push({ text: body, entities: entities.filter((e) => e.offset < end && e.offset + e.length > start).map((e) => {
      const a = Math.max(e.offset, start), b = Math.min(e.offset + e.length, end);
      return { ...e, offset: a - start, length: b - a };
    }) });
    at = to;
  }
  return out;
}

// Отпечаток того, что показали человеку. Если текст потом изменился, отправки не будет.
const print = (p) => {
  let a = 5381, b = 52711;
  for (const c of JSON.stringify([p.key, p.chat, p.parts])) {
    a = (Math.imul(a, 33) ^ c.charCodeAt(0)) >>> 0;
    b = (Math.imul(b, 31) + c.charCodeAt(0)) >>> 0;
  }
  return `${a.toString(36)}-${b.toString(36)}`;
};

// key: один на одно намерение отправить, например номер прогона и шага. С тем же ключом второй раз не уйдёт.
export function prepare({ conn, text, key, title }) {
  if (!key) throw new SendError("Нет ключа от повторной отправки.", "повтор");
  if (!conn.chat) throw new SendError("Не выбрано, куда отправлять. Откройте подключение и нажмите «Найти чат».", "чат");
  const parts = cut(toTelegram(String(text ?? "")));
  if (!parts.length) throw new SendError("Отправлять нечего: текст пустой.", "текст");
  if (parts.length > PARTS) throw new SendError(`Текст слишком длинный: вышло бы сообщений ${parts.length}, а больше ${PARTS} подряд не отправляю. Сократите его.`, "текст");
  const p = { kind: "telegram", key: String(key), chat: String(conn.chat), title: title ?? String(conn.chat), parts, say: `Отправить в Телеграм, ${title ?? conn.chat}${parts.length > 1 ? `, сообщений: ${parts.length}` : ""}?` };
  return Object.freeze({ ...p, print: print(p) });
}

// Журнал sent: { get(key), set(key, value) }, хранит плагин, живёт дольше прогона.
//   { state: "идёт" | "ушло" | "не ушло", parts: сколько частей точно дошло }
// Перед каждой частью ставим «идёт». Если связь пропала на полпути, узнать, дошло ли, нельзя, и сами повторять не будем.
const busy = new Set();
export async function send(ctx, p, { sent, again = false } = {}) {
  if (!sent?.get || !sent?.set) throw new SendError("Нет журнала отправок.", "повтор");
  if (!p?.key || p.print !== print(p) || p.chat !== String(ctx.conn.chat)) throw new SendError("Сообщение или чат изменились после показа. Посмотрите его ещё раз.", "повтор");
  if (busy.has(p.key)) throw new SendError("Это сообщение уже отправляется.", "повтор");
  busy.add(p.key);
  try {
    const was = await sent.get(p.key);
    // Под тем же ключом уже отправляли что-то другое: продолжать с середины чужого текста нельзя.
    if (was && was.print !== p.print) throw new SendError("С этим ключом уже отправляли другой текст. Нужна новая отправка.", "повтор");
    if (was?.state === "ушло") return { ok: true, repeat: true, say: "Это сообщение уже отправлено, второй раз не отправляю." };
    if (was?.state === "идёт" && !again) throw new SendError("В прошлый раз связь пропала во время отправки, и неизвестно, дошло ли сообщение. Посмотрите в Телеграме. Если его там нет, отправьте ещё раз.", "неизвестно");
    let done = was?.parts ?? 0;
    const note = (state) => sent.set(p.key, { state, parts: done, print: p.print });
    for (; done < p.parts.length; done++) {
      if (done) await (ctx.pause ?? pause)(1100); // в один чат не чаще сообщения в секунду
      await note("идёт");
      for (let n = 0; ; n++) {
        try {
          await call(ctx, "sendMessage", { chat_id: p.chat, ...p.parts[done], link_preview_options: { is_disabled: true } });
          break;
        } catch (e) {
          if (e.code === "подождать" && e.after <= 60 && n < 3) {
            await (ctx.pause ?? pause)(e.after * 1000);
            continue;
          }
          if (e.code === "неизвестно") throw new SendError(`${e.message} Неизвестно, дошло ли сообщение${p.parts.length > 1 ? ` ${done + 1} из ${p.parts.length}` : ""}: посмотрите в Телеграме, прежде чем отправлять ещё раз.`, "неизвестно");
          await note("не ушло");
          throw done ? new SendError(`${e.message} Дошло сообщений: ${done} из ${p.parts.length}, при повторе отправлю остальные.`, e.code) : e;
        }
      }
    }
    await note("ушло");
    return { ok: true, say: `Отправлено: ${p.title}.` };
  } finally {
    busy.delete(p.key);
  }
}
