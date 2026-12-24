// Почта как папка с файлами: список записей одного вида. Ничего не меняет и не удаляет, письма остаются непрочитанными.
import { LinkError, base64, folderIn, folderOut, openImap, parse, quoted } from "./imap.mjs";
import { decode, eventText, events, headers, htmlText, param, str, tidy, unpack, words } from "./mime.mjs";

const TEXT = 300_000; // столько байтов текста берём из одного письма для списка
const FILE = 25 * 1024 * 1024;
const STEP = 50;

const email = { id: "email", title: "Адрес почты", hint: "Например, ivan@yandex.ru", secret: false, required: true };
const pass = (hint, link) => ({ id: "password", title: "Пароль приложения", hint, link, secret: true, required: true });

// Виды почты. Новый сервис это одна запись: поля для окна, шаги для человека и подсказка на случай отказа.
export const MAILS = {
  gmail: {
    name: "Gmail", host: "imap.gmail.com", is: /@(gmail|googlemail)\.com$/i,
    steps: [
      { say: "Включите в аккаунте Google двухэтапную аутентификацию, если она ещё не включена.", link: "https://myaccount.google.com/security" },
      { say: "Создайте пароль приложения: придумайте название и нажмите «Создать». Google покажет 16 букв.", link: "https://myaccount.google.com/apppasswords" },
      { say: "Вставьте сюда адрес и эти 16 букв. Обычный пароль от Google не подойдёт." },
    ],
    fields: [{ ...email, hint: "Например, ivan@gmail.com" }, pass("16 букв, которые показал Google", "https://myaccount.google.com/apppasswords")],
    password: (s) => s.replace(/\s+/g, ""), // Google показывает пароль с пробелами
    denied: "Google не пустил. Нужен пароль приложения из 16 букв, обычный пароль не подходит. После смены пароля Google старые пароли приложений перестают работать, создайте новый. В рабочем аккаунте такие пароли может запретить администратор.",
  },
  yandex: {
    name: "Яндекс", host: "imap.yandex.ru", is: /@(yandex\.[a-z.]+|ya\.ru)$/i,
    steps: [
      { say: "В настройках Яндекс Почты откройте «Почтовые программы», включите «С сервера imap.yandex.ru по протоколу IMAP» и «Пароли приложений и OAuth-токены», сохраните.", link: "https://mail.yandex.ru/#setup/client" },
      { say: "Создайте пароль приложения для «Почты». Яндекс покажет его один раз.", link: "https://id.yandex.ru/security/app-passwords" },
      { say: "Вставьте сюда адрес и этот пароль. Обычный пароль от Яндекса не подойдёт." },
    ],
    fields: [email, pass("Его показал Яндекс, один раз", "https://id.yandex.ru/security/app-passwords")],
    login: (s) => (MAILS.yandex.is.test(s) ? s.split("@")[0] : s), // у почты на своём домене логин это весь адрес
    password: (s) => s.trim(),
    denied: "Яндекс не пустил. Проверьте две вещи: в настройках почты разрешён доступ по IMAP, и вставлен пароль приложения для «Почты», а не обычный. После включения IMAP подождите несколько минут.",
  },
  other: {
    name: "Другая почта",
    steps: [
      { say: "Найдите в справке своей почты «адрес сервера IMAP». На работе его знает администратор." },
      { say: "Если почта просит пароль приложения, создайте его в настройках почты. Обычный пароль тогда не подойдёт." },
    ],
    fields: [
      { ...email, hint: "Например, ivan@company.ru" },
      { id: "host", title: "Сервер входящей почты (IMAP)", hint: "Например, imap.company.ru", secret: false, required: true },
      { id: "port", title: "Порт", hint: "Обычно 993, с шифрованием", secret: false, required: false, value: "993" },
      { id: "login", title: "Логин", hint: "Только если он отличается от адреса почты. На рабочем сервере бывает вида COMPANY\\ivan", secret: false, required: false },
      { ...pass("Пароль приложения или обычный, смотря что требует почта"), title: "Пароль" },
    ],
    password: (s) => s,
    denied: "Сервер не принял логин или пароль. Проверьте их, а ещё не нужен ли пароль приложения и включён ли доступ по IMAP: на работе его иногда отключает администратор.",
  },
};
export const kindOf = (address) => Object.keys(MAILS).find((k) => MAILS[k].is?.test(address.trim())) ?? "other";

const BROWSER = "Почта Microsoft (Outlook, Hotmail, Microsoft 365) не пускает по паролю, только через вход в браузере. Так пока не умею. Пароль не отправлен.";
const MICROSOFT = /(^|\.)(outlook\.com|office365\.com|hotmail\.com|live\.com|outlook\.office365\.us)$/i;

function setup(conn) {
  const kind = MAILS[conn.kind];
  if (!kind) throw new LinkError("Неизвестный вид почты.", "адрес");
  for (const f of kind.fields) if (f.required && !String(conn[f.id] ?? "").trim()) throw new LinkError(`Не заполнено: ${f.title.toLowerCase()}.`, "вход");
  const address = conn.email.trim();
  const host = (kind.host ?? conn.host).trim().replace(/^\w+:\/\//, "").replace(/[/:].*$/, "");
  if (!/^[\p{L}\d.-]+$/u.test(host)) throw new LinkError("Адрес сервера должен быть вида imap.company.ru.", "адрес");
  const port = Number(conn.port || 993);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new LinkError("Порт это число, обычно 993.", "адрес");
  if (MICROSOFT.test(host) || MICROSOFT.test(address.split("@")[1] ?? "")) throw new LinkError(BROWSER, "вход");
  return { kind, host, port, login: conn.login?.trim() || (kind.login?.(address) ?? address), password: kind.password(conn.password) };
}

// Чужие слова сервера показываем короткими и без пароля.
const quote = (text, ...hide) => {
  let s = decode(Uint8Array.from(text, (c) => c.charCodeAt(0))).replace(/^\[[^\]]*\]\s*/, "").replace(/[\u0000-\u001f]/g, " ").trim();
  for (const h of hide) if (h) s = s.split(h).join("•••");
  return s.slice(0, 200);
};

async function enter({ connect, conn, wait }) {
  const { kind, host, port, login, password } = setup(conn);
  const imap = await openImap(connect, { host, port, wait });
  try {
    const caps = (await imap.run("CAPABILITY")).lines.map((l) => l[0]).filter((s) => /^CAPABILITY/i.test(s)).join(" ").toUpperCase().split(/\s+/);
    const simple = caps.includes("AUTH=PLAIN");
    if (!simple && caps.includes("LOGINDISABLED")) throw new LinkError(caps.some((c) => /^AUTH=(XOAUTH2|OAUTHBEARER)$/.test(c)) ? "Эта почта пускает только через вход в браузере, по паролю нельзя. Так пока не умею. Пароль не отправлен." : "Сервер не разрешает вход по паролю. Пароль не отправлен.", "вход");
    const plain = `\0${login}\0${password}`;
    const res = simple ? await imap.run("AUTHENTICATE PLAIN", [base64(new TextEncoder().encode(plain))]) : await imap.run(`LOGIN ${quoted(login)} ${quoted(password)}`);
    if (!res.ok) {
      const said = quote(res.text, password, base64(new TextEncoder().encode(plain)));
      if (/\[(UNAVAILABLE|INUSE|LIMIT)\]|too many|temporar/i.test(res.text)) throw new LinkError(`Сервер сейчас занят, попробуйте через несколько минут.${said ? ` Он ответил: «${said}».` : ""}`, "занято");
      throw new LinkError(`${kind.denied}${said ? ` Сервер ответил: «${said}».` : ""}`, "вход");
    }
    return imap;
  } catch (e) {
    await imap.close();
    throw e;
  }
}
const within = async (ctx, work) => {
  const imap = await enter(ctx);
  try {
    return await work(imap);
  } finally {
    await imap.close();
  }
};

async function look(imap, folder = "INBOX") {
  const res = await imap.run(`EXAMINE ${quoted(folderIn(folder))}`);
  if (!res.ok) throw new LinkError(`Папка «${folder}» в почте не нашлась.`, "ответ");
  const all = res.lines.map((l) => l[0]).join("\n");
  return { count: Number(all.match(/^(\d+) EXISTS/im)?.[1] ?? 0), age: all.match(/UIDVALIDITY (\d+)/i)?.[1] ?? "0" };
}

// Ответы FETCH в виде Map: номер письма -> { название: значение }
async function fetch(imap, uids, what) {
  const res = await imap.run(`UID FETCH ${uids} (UID ${what})`);
  if (!res.ok) throw new LinkError(`Сервер не отдал письма: «${quote(res.text)}».`, "ответ");
  const out = new Map();
  for (const l of res.lines) {
    if (!/^\d+ FETCH /i.test(l[0])) continue;
    const row = parse(l)[2] ?? [];
    const o = {};
    for (let i = 0; i + 1 < row.length; i += 2) o[str(row[i]).toUpperCase().replace(/<\d+>$/, "")] = row[i + 1];
    if (o.UID) out.set(o.UID, { ...out.get(o.UID), ...o });
  }
  return out;
}

// ---------- устройство письма ----------
// Сервер сам говорит, из каких частей письмо. Поэтому качаем только текст, а вложения по просьбе.
export function layout(tree, path = "", inside = "") {
  if (!Array.isArray(tree)) return [];
  if (Array.isArray(tree[0])) {
    const kids = tree.filter(Array.isArray);
    const n = tree.findIndex((x) => !Array.isArray(x));
    const sub = str(tree[n]).toLowerCase();
    return kids.slice(0, n < 0 ? kids.length : n).flatMap((k, i) => layout(k, path ? `${path}.${i + 1}` : `${i + 1}`, sub === "alternative" || !inside ? `${sub}:${path}` : inside));
  }
  const type = `${str(tree[0])}/${str(tree[1])}`.toLowerCase();
  const at = type.startsWith("text/") ? 9 : type === "message/rfc822" ? 11 : 8;
  const [how, more] = Array.isArray(tree[at]) ? tree[at] : [];
  let name = param(more, "filename") || param(tree[2], "name");
  const attached = str(how).toLowerCase() === "attachment";
  const text = /^text\/(plain|html|calendar)$/.test(type) && !attached && (!name || type === "text/calendar");
  // Картинки из подписи и оформления файлами не считаем.
  const decor = !attached && type.startsWith("image/") && (tree[3] || !name);
  if (!name && !text) name = type === "message/rfc822" ? "письмо.eml" : `вложение ${path || 1}${{ "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "text/calendar": ".ics", "text/plain": ".txt", "text/html": ".html" }[type] ?? ""}`;
  return [{ path: path || "1", type, charset: param(tree[2], "charset"), encoding: str(tree[5]), size: Number(tree[6]) || 0, name: name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-150), text, decor, group: inside.startsWith("alternative") ? inside : "" }];
}
const real = (p) => (p.encoding.toLowerCase() === "base64" ? Math.floor((p.size / 78) * 57) : p.size);

// ---------- письмо в запись ----------
const sender = (h) => words(h.from).replace(/^"(.*)"\s*(?=<)/, "$1 ");
// Обычный цикл: на вложении в двадцать мегабайт Uint8Array.from с функцией заметно подвешивает окно
const latin = (s) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};
const isIcs = (p) => p.type === "text/calendar" || p.type === "application/ics" || /\.ics$/i.test(p.name);

async function record(imap, row, { age, folder, zone, whole }) {
  const h = headers(row[Object.keys(row).find((k) => k.startsWith("BODY[HEADER"))]);
  const parts = layout(row.BODYSTRUCTURE);
  const subject = words(h.subject) || "без темы";
  const bad = [];
  const calendars = parts.filter((p) => isIcs(p) && p.size < TEXT);
  const texts = parts.filter((p) => p.text && p.type !== "text/calendar");
  const files = parts.filter((p) => !p.text && !p.decor);
  const loads = new Map([...texts, ...calendars].map((p) => [p.path, TEXT]));
  const body = new Map();
  if (loads.size) {
    const got = (await fetch(imap, row.UID, [...loads].map(([p, n]) => `BODY.PEEK[${p}]<0.${n}>`).join(" "))).get(row.UID) ?? {};
    for (const p of loads.keys()) if (got[`BODY[${p}]`] != null) body.set(p, got[`BODY[${p}]`]);
  }
  const bytes = (p) => unpack(typeof body.get(p.path) === "string" ? latin(body.get(p.path)) : body.get(p.path) ?? new Uint8Array(), p.encoding);
  const read = (p) => {
    const s = decode(bytes(p), p.charset);
    return p.type === "text/html" ? htmlText(s) : tidy(s);
  };
  // Одно и то же письмо часто лежит дважды: простым текстом и в HTML. Берём текст, а если в нём отписка вроде «откройте в браузере», берём HTML.
  const chosen = [];
  const done = new Set();
  for (const p of texts) {
    if (p.group && done.has(p.group)) continue;
    const same = p.group ? texts.filter((x) => x.group === p.group) : [p];
    done.add(p.group);
    const bare = same.filter((x) => x.type === "text/plain").map(read).filter(Boolean).join("\n\n");
    const rich = same.filter((x) => x.type === "text/html").map(read).filter(Boolean).join("\n\n");
    chosen.push(!bare || (bare.length < 200 && rich.length > bare.length * 3) ? rich || bare : bare);
  }
  if (texts.some((p) => p.size > TEXT)) bad.push("письмо очень длинное, взято только начало");
  const meetings = [];
  for (const p of calendars) for (const e of events(decode(bytes(p), p.charset || "utf-8"))) if (!meetings.some((x) => x.id && x.id === e.id && JSON.stringify(x.start) === JSON.stringify(e.start))) meetings.push(e);
  const out = [];
  for (const p of files) {
    const f = { name: p.name || "файл", size: real(p), bytes: null };
    if (whole) {
      if (p.size > FILE * 1.4) bad.push(`файл «${f.name}» больше 25 МБ, не взят`);
      else {
        const got = (await fetch(imap, row.UID, `BODY.PEEK[${p.path}]`)).get(row.UID)?.[`BODY[${p.path}]`];
        if (got == null) bad.push(`файл «${f.name}» сервер не отдал`);
        else f.bytes = unpack(typeof got === "string" ? latin(got) : got, p.encoding);
        if (f.bytes) f.size = f.bytes.length;
      }
    }
    out.push(f);
  }
  return {
    id: `${age}:${row.UID}:${folder}`,
    name: subject,
    date: new Date(when(row.INTERNALDATE)).toISOString(),
    from: sender(h),
    type: "письмо",
    text: [...meetings.map((e) => eventText(e, zone)), ...chosen.filter(Boolean)].join("\n\n"),
    files: out,
    events: meetings,
    bad,
  };
}
const when = (s) => {
  const t = Date.parse(str(s).trim().replace(/^(\d{1,2})-(\w{3})-(\d{4})/, "$1 $2 $3"));
  return Number.isNaN(t) ? 0 : t;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const flat = (s) => s.toLowerCase().replaceAll("ё", "е");
const some = (need, text) => {
  const list = [need ?? []].flat().map((x) => flat(String(x).trim())).filter(Boolean);
  return !list.length || list.some((x) => flat(text).includes(x));
};
const HEAD = "INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)]";

// ---------- что видит плагин ----------
// ctx: { connect, conn, zone, wait }. conn: значения полей и kind. Пароль приходит только здесь.
export async function check(ctx) {
  try {
    return await within(ctx, async (imap) => {
      const { count } = await look(imap);
      return { ok: true, say: count ? `Связь есть. Писем во входящих: ${count}.` : "Связь есть. Во входящих пока пусто." };
    });
  } catch (e) {
    return { ok: false, say: e instanceof LinkError ? e.message : "Не получилось прочитать ответ сервера.", code: e.code };
  }
}

export const folders = (ctx) => within(ctx, async (imap) => {
  const res = await imap.run('LIST "" "*"');
  return res.lines.map((l) => (/^LIST /i.test(l[0]) ? parse(l) : null)).filter((x) => x && !x[1].some?.((f) => /^\\Noselect$/i.test(f))).map((x) => folderOut(str(x[3])));
});

// since: дата или число миллисекунд. filter: { from, subject, folder, unread }; from и subject строка или список, хватает одного совпадения.
// events: только письма с приглашениями. Их видно по устройству письма, поэтому лимит считает приглашения, а не всю почту.
// more: подходящих писем больше, чем limit. Молча мы их не теряем.
export const list = (ctx, { since, limit = 50, filter = {}, events: only = false } = {}) => within(ctx, async (imap) => {
  const folder = filter.folder || "INBOX";
  const { count, age } = await look(imap, folder);
  const from = since == null ? null : new Date(since).getTime();
  if (Number.isNaN(from)) throw new LinkError("Непонятно, с какого дня брать письма.", "ответ");
  if (!count) return { items: [], more: false };
  // Сервер ищет по дням своего пояса, поэтому берём с запасом, а точную границу проверяем сами. Слова тоже ищем сами: с кириллицей серверы ошибаются.
  const d = from === null ? null : new Date(from - 86_400_000);
  const res = await imap.run(`UID SEARCH ${[d && `SINCE ${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`, filter.unread && "UNSEEN"].filter(Boolean).join(" ") || "ALL"}`);
  if (!res.ok) throw new LinkError(`Сервер не смог найти письма: «${quote(res.text)}».`, "ответ");
  const uids = res.lines.flatMap((l) => (/^SEARCH/i.test(l[0]) ? l[0].match(/\d+/g) ?? [] : [])).map(Number).sort((a, b) => b - a);
  const found = [];
  for (let i = 0; i < uids.length && found.length <= limit; i += STEP) {
    const rows = await fetch(imap, uids.slice(i, i + STEP).join(","), HEAD);
    for (const row of [...rows.values()].sort((a, b) => b.UID - a.UID)) {
      const h = headers(row[Object.keys(row).find((k) => k.startsWith("BODY[HEADER"))]);
      if (only && !layout(row.BODYSTRUCTURE).some(isIcs)) continue;
      if ((from === null || when(row.INTERNALDATE) >= from) && some(filter.from, words(h.from)) && some(filter.subject, words(h.subject))) found.push(row);
    }
  }
  const items = [];
  for (const row of found.slice(0, limit)) items.push(await record(imap, row, { age, folder, zone: ctx.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }));
  return { items: items.sort((a, b) => b.date.localeCompare(a.date)), more: found.length > limit };
});

// То же письмо, но вместе с содержимым вложений.
export const open = (ctx, id) => within(ctx, async (imap) => {
  const m = String(id).match(/^(\d+):(\d+):(.+)$/s);
  if (!m) throw new LinkError("Непонятный номер письма.", "ответ");
  const { age } = await look(imap, m[3]);
  const row = age === m[1] ? (await fetch(imap, m[2], HEAD)).get(m[2]) : null;
  if (!row) throw new LinkError("Этого письма в папке больше нет: его удалили или переложили.", "ответ");
  return record(imap, row, { age, folder: m[3], zone: ctx.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, whole: true });
});
