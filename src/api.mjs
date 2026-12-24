// Любой сервис с обычным HTTP API и ответами в JSON: забрать события и отправить событие.
//   ctx: { web, conn, zone }. web это запрос из pipes.mjs, conn это поля подключения вместе с ключом и текстом схемы.
import { dig, readJson } from "./events.mjs";
import { FlowError, checked, near, pack, schemaOf, sendOnce, sift } from "./flow.mjs";

export const AUTH = ["без ключа", "ключ (Bearer)", "свой заголовок", "логин и пароль"];
const DAY = 86_400_000;
const PAGES = 10;
const signIn = [
  { id: "auth", title: "Как сервер вас узнаёт", hint: "Это написано в описании API. Чаще всего «ключ (Bearer)»", kind: "выбор", options: AUTH, required: true, value: AUTH[1] },
  { id: "login", title: "Логин или имя заголовка", hint: "Для «свой заголовок» это имя, например X-Api-Key. Для «логин и пароль» это логин", required: false, when: (v) => AUTH.indexOf(v.auth) > 1 },
  { id: "secret", title: "Ключ или пароль", hint: "Хранится в секретном хранилище Obsidian", secret: true, required: false, when: (v) => v.auth !== AUTH[0] },
];
const schemaField = { id: "schema", title: "Схема события", hint: "Таблица полей события. Нажмите «Из примера», и она заполнится сама", kind: "схема", required: true };
export const IN = [
  { id: "url", title: "Адрес запроса", hint: "https://сервер/api/orders?from={с}&page={страница}. Вместо {с} встанет время прошлого запуска, вместо {страница} номер страницы. Можно без них", required: true },
  ...signIn,
  { id: "list", title: "Где в ответе список", hint: "Например data.items. Пусто: найду сам", required: false },
  schemaField,
  { id: "start", title: "С чего начать", kind: "выбор", options: ["только новые", "всё, что есть"], required: true, value: "только новые" },
];
export const OUT = [
  { id: "url", title: "Адрес запроса", hint: "https://сервер/api/orders", required: true },
  { id: "method", title: "Способ", hint: "Есть в описании API. Обычно POST", kind: "выбор", options: ["POST", "PUT", "PATCH"], required: true, value: "POST" },
  ...signIn, schemaField,
];
export const STEPS_IN = [
  { say: "Возьмите в описании API адрес, который отдаёт список: заказы, заявки, сообщения." },
  { say: "Вставьте адрес и ключ. Если ключа нет, попросите у администратора ключ только на чтение." },
  { say: "Нажмите «Из примера»: я сделаю один запрос и сам заполню таблицу полей." },
];
export const STEPS_OUT = [
  { say: "Возьмите в описании API адрес, который принимает новую запись, и пример того, что туда отправляют." },
  { say: "Вставьте адрес и ключ, а пример вставьте в «Из примера»." },
  { say: "Перед каждой отправкой я покажу событие и подожду вашего «да»." },
];

const hide = (conn, s) => [conn.secret, conn.secret && encodeURIComponent(conn.secret)].filter(Boolean).reduce((t, k) => t.split(k).join("•••"), String(s));
function address(conn, put = {}) {
  let s = conn.url.trim();
  for (const [k, v] of Object.entries(put)) s = s.replaceAll(`{${k}}`, encodeURIComponent(v));
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new FlowError("Это не похоже на адрес. Он начинается с https://", "адрес");
  }
  if (!/^https?:$/.test(u.protocol)) throw new FlowError("Адрес должен начинаться с https://", "адрес");
  if (u.username || u.password || [...u.searchParams].some(([k, v]) => v && /^(access_?|auth_?|api_?)?(token|key|password|secret|apikey)$/i.test(k))) throw new FlowError("В адресе ключ или пароль, там его увидят другие. Уберите его из адреса и впишите в поле «Ключ или пароль».", "вход");
  return u.href;
}
function headers(conn) {
  const secret = (conn.secret ?? "").trim(), login = (conn.login ?? "").trim();
  if (conn.auth === AUTH[0]) return {};
  if (!secret) throw new FlowError("Не вписан ключ или пароль.", "вход");
  if (conn.auth === AUTH[1]) return { Authorization: `Bearer ${secret}` };
  if (!login) throw new FlowError(conn.auth === AUTH[2] ? "Впишите имя заголовка, например X-Api-Key." : "Впишите логин.", "вход");
  if (conn.auth === AUTH[2]) return { [login]: secret };
  return { Authorization: `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${login}:${secret}`)))}` };
}
const warnOf = (conn) => {
  const u = new URL(address(conn, { с: "2026-01-01", страница: 1 }));
  return u.protocol === "http:" && conn.auth !== AUTH[0] && !near(u.hostname) ? " Осторожно: адрес без шифрования (http), ключ по дороге могут увидеть. Попросите адрес на https." : "";
};

async function call(ctx, url, more = {}) {
  const { conn } = ctx;
  let res;
  const host = new URL(url).host;
  const sends = more.method && !["GET", "HEAD"].includes(more.method);
  try {
    res = await ctx.web({ url, wait: ctx.wait, ...more, headers: { Accept: "application/json", ...headers(conn), ...more.headers } });
  } catch (e) {
    if (e instanceof FlowError && sends && e.began) throw new FlowError(hide(conn, e.message), "неизвестно");
    throw e;
  }
  const { status } = res;
  if (status < 300) return res;
  if (more.method === "HEAD") return res;
  const why = /html/i.test(res.headers["content-type"] ?? "") ? "" : hide(conn, res.text).replace(/\s+/g, " ").trim().slice(0, 200);
  const tail = why ? ` Ответ сервера: «${why}».` : "";
  if (status < 400) throw new FlowError(`«${host}» отправляет на другой адрес: ${hide(conn, res.headers.location ?? "").slice(0, 200)}. Ключ туда не передаю. Если это верный адрес, впишите его.`, "адрес");
  if (status === 401) throw new FlowError("Сервер не узнал ключ. Проверьте ключ и способ, которым он передаётся.", "вход");
  if (status === 403) throw new FlowError(`У ключа нет прав на этот запрос.${tail}`, "вход");
  if (status === 404 || status === 405) throw new FlowError(`По этому адресу на «${host}» такого запроса нет. Сверьте адрес с описанием API.`, "адрес");
  if (status === 429) {
    const at = res.headers["retry-after"];
    const wait = /^\d+$/.test(at ?? "") ? Number(at) : Math.ceil((Date.parse(at) - Date.now()) / 1000);
    throw new FlowError("Сервер просит подождать: слишком много запросов подряд.", "подождать", { after: wait > 0 ? wait : 5 });
  }
  if (status >= 500) throw new FlowError(`На «${host}» сбой, код ${status}.${tail}`, sends ? "неизвестно" : "связь");
  throw new FlowError(`Сервер не принял запрос, код ${status}.${tail}`, "текст");
}

function listOf(conn, res) {
  let json;
  try {
    json = readJson(res.text);
  } catch {
    throw new FlowError(/^\s*</.test(res.text) ? "Вместо данных пришла веб-страница. Проверьте адрес: нужен адрес API, а не сайта." : "Ответ пришёл не в JSON, такое пока не читаю.", "ответ");
  }
  const at = (conn.list ?? "").trim();
  if (at) {
    const got = dig(json, at.replace(/\[\]$/, "").split("."));
    if (!Array.isArray(got)) throw new FlowError(`В ответе нет списка «${at}».`, "ответ");
    return got;
  }
  if (Array.isArray(json)) return json;
  const found = [];
  const look = (v, path) => {
    if (!v || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      if (Array.isArray(x)) found.push([[...path, k].join("."), x]);
      else if (path.length < 2) look(x, [...path, k]);
    }
  };
  look(json, []);
  const real = found.filter(([, x]) => x.some((y) => y && typeof y === "object"));
  if (real.length === 1) return real[0][1];
  if (!real.length && found.length === 1 && !found[0][1].length) return [];
  throw new FlowError(found.length ? `В ответе несколько списков или ни одного подходящего: ${found.map(([k]) => k).slice(0, 6).join(", ")}. Впишите нужный в «Где в ответе список».` : "В ответе нет списка. Впишите, где он лежит.", "ответ");
}

const nextOf = (res, url) => {
  const m = String(res.headers.link ?? "").match(/<([^>]+)>\s*;[^,]*rel="?next"?/i);
  if (!m) return null;
  const u = new URL(m[1], url);
  return u.origin === new URL(url).origin ? u.href : null; // на чужой сервер ключ не понесём
};
async function collect(ctx, { from, pages = PAGES, now = Date.now() }) {
  const { conn } = ctx;
  const at = (n) => address(conn, { с: new Date(from ?? now - 7 * DAY).toISOString(), страница: n });
  const paged = conn.url.includes("{страница}");
  const out = [];
  let url = at(1), more = false, was = "";
  for (let n = 1; url; n++) {
    if (n > pages) {
      more = true;
      break;
    }
    const res = await call(ctx, url);
    const list = listOf(conn, res);
    if (paged && (!list.length || res.text === was)) break; // страницы кончились или сервер номер не понимает
    was = res.text;
    out.push(...list);
    url = paged ? at(n + 1) : nextOf(res, url);
  }
  return { list: out, more };
}

// keep(пачка) обязан надёжно сохранить события и новое состояние. Только после этого забор считается состоявшимся.
export async function take(ctx, { state, limit = 50, days = 7, now = Date.now(), keep } = {}) {
  const schema = schemaOf(ctx.conn);
  const got = await collect(ctx, { from: state?.from ?? now - days * DAY, now });
  const raws = got.list.map((event) => ({ event }));
  const first = !state && ctx.conn.start !== "всё, что есть";
  const s = sift(schema, raws, { state, zone: ctx.zone, limit: first ? Infinity : limit, now });
  const more = s.more || got.more;
  const out = {
    items: first ? [] : s.items, broken: first ? [] : s.broken, skipped: s.skipped, repeats: s.repeats, more: first ? false : more,
    // Нахлёст в 10 минут: событие могло появиться, пока шёл прошлый запрос. Повтор отсеется.
    state: { seen: s.seen, from: more && !first ? state?.from ?? now - days * DAY : now - 600_000 },
    say: first ? `Запомнил, что уже есть: ${s.items.length}. Дальше буду брать только новое.` : "",
  };
  await keep?.(out);
  return out;
}
export const samples = async (ctx) => (await collect(ctx, { pages: 1 })).list.slice(0, 20);

export const checkIn = checked(async (ctx) => {
  const schema = schemaOf(ctx.conn);
  const { list } = await collect(ctx, { pages: 1 });
  const s = sift(schema, list.map((event) => ({ event })), { zone: ctx.zone });
  if (s.broken.length && !s.items.length) throw new FlowError(`Сервер ответил, но события не подходят к схеме: ${s.broken[0].why}.`, "схема");
  return { say: `Сервер отвечает. Событий сейчас: ${list.length}, подходят к схеме: ${s.items.length}${s.broken.length ? `, не подходят: ${s.broken.length} (${s.broken[0].why})` : ""}.${warnOf(ctx.conn)}` };
});

// Проверка ничего не отправляет: спрашивает только заголовки.
export const checkOut = checked(async (ctx) => {
  schemaOf(ctx.conn);
  const res = await call(ctx, address(ctx.conn), { method: "HEAD" });
  if (res.status === 401) throw new FlowError("Сервер не узнал ключ. Проверьте ключ и способ, которым он передаётся.", "вход");
  return { say: `Сервер на связи. Примет ли он само событие, станет видно при первой отправке.${warnOf(ctx.conn)}` };
});
const whereOf = (conn) => [conn.method || "POST", address(conn)];
export const prepare = (a) => pack({ ...a, title: a.title || new URL(address(a.conn)).host, kind: "api", where: whereOf(a.conn) });
export const send = (ctx, p, how) => {
  const [method, url] = whereOf(ctx.conn);
  return sendOnce(ctx, p, how, [method, url], (part, _, id) => call(ctx, url, { method, body: part.text, headers: { "Content-Type": "application/json", "Idempotency-Key": id } }));
};
