// Почта и Телеграм на поддельных серверах. Ответы почты записаны с настоящего Dovecot: test/лента.json, письма собирает test/make.py
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import http from "node:http";
import * as M from "./src/mail.mjs";
import * as T from "./src/telegram.mjs";
import * as L from "./src/links.mjs";
import { htmlText, words, decode, events, eventText } from "./src/mime.mjs";
import { folderIn, folderOut, netError, parse } from "./src/imap.mjs";
import { secure } from "./src/sockets.mjs";

// ---------- почта ----------
const TAPE = JSON.parse(fs.readFileSync(new URL("./test/лента.json", import.meta.url)));
const PASSWORD = 'пароль"1\\2';
const conn = { kind: "other", email: "ivan@example.com", login: "ivan", host: "mail.example.com", port: "993", password: PASSWORD };
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
// Поддельный сервер. more меняет ответы, step режет их на куски, seen собирает команды.
function fake({ more = {}, step = 1400, seen = [], drop, hush } = {}) {
  const connect = async () => {
    let data, closed, over = false;
    const say = (s) => queueMicrotask(async () => {
      for (let i = 0; i < s.length && !over; i += step) {
        if (i) await null;
        data(bytes(s.slice(i, i + step)));
      }
    });
    let tag = "";
    return {
      onData(f) {
        data = f;
        say(more.hello ?? TAPE.hello);
      },
      onClose: (f) => (closed = f),
      close: () => (over = true),
      write(b) {
        const t = new TextDecoder().decode(b).trim();
        const m = t.match(/^(A\d+) (.*)$/s);
        if (m) tag = m[1];
        const key = m ? m[2] : "password";
        seen.push(key);
        if (hush?.test(key)) return;
        const right = m || atob(t) === String.fromCharCode(...new TextEncoder().encode(`\0ivan\0${PASSWORD}`));
        const res = (more[key] ?? (right ? TAPE[key] : TAPE.denied) ?? "TAG BAD unknown\r\n").replaceAll("TAG ", `${tag} `);
        if (drop?.test(key)) {
          data(bytes(res.slice(0, res.length / 2)));
          queueMicrotask(() => closed(null));
        } else say(res);
      },
    };
  };
  return { ctx: { connect, conn, zone: "Asia/Ho_Chi_Minh", wait: 200 }, seen };
}
const SINCE = { since: "2026-12-01" };

test("почта: список одного вида, все кодировки читаются", async () => {
  const { items, more } = await M.list(fake().ctx, SINCE);
  assert.equal(items.length, 6);
  assert.equal(more, false);
  for (const x of items) for (const k of ["id", "name", "date", "from", "type", "text", "files"]) assert.ok(k in x, k);
  const by = (s) => items.find((x) => x.name.includes(s));
  assert.equal(by("Созвон").from, "Мария Лебедева <maria@example.com>");
  assert.match(by("Созвон").name, /прислать вопросы заранее$/);
  assert.equal(by("Старая программа").text, "Письмо без кодировки.\nВторая строка."); // windows-1251 без указания
  assert.equal(by("Fwd").text, "Смотри ниже."); // koi8-r
  assert.match(by("без темы").text, /^Большая новость/); // вместо «Open in browser»
});
test("почта: HTML превращается в текст, скрытое убрано, ссылка на звонок цела", async () => {
  const { items } = await M.list(fake().ctx, SINCE);
  assert.equal(items.find((x) => x.name === "Счёт").text, "Здравствуйте, Иван!\n\nСчёт № 15 на 12 000 руб.\nОплатить до пятницы.\n\nТовар | Цена\nКабель | 300\n\nВойти в звонок (https://zoom.us/j/123?a=1&b=2)");
});
test("почта: приглашение читает код, время переводится в пояс человека", async () => {
  const { items } = await M.list(fake().ctx, SINCE);
  const x = items.find((i) => i.events.length);
  assert.match(x.text, /^Встреча: Бриф с подрядчиком, этап 2\nКогда: чт, 24\.12\.2026, 14:00–15:00 \(Asia\/Ho_Chi_Minh\)\nГде: Переговорная 3\nОрганизатор: Пётр Орлов\n\nЖду всех/);
  assert.deepEqual(x.files, [{ name: "повестка.pdf", size: 5130, bytes: null }]); // логотип из подписи не файл
  assert.equal(L.meetings(items, "Europe/Moscow")[0].text.split("\n")[1], "Когда: чт, 24.12.2026, 10:00–11:00 (Europe/Moscow)");
});
test("почта: open приносит вложение байт в байт, вложенное письмо тоже", async () => {
  const { ctx } = fake();
  const { items } = await M.list(ctx, SINCE);
  const x = await M.open(ctx, items.find((i) => i.events.length).id);
  const want = [..."%PDF-1.4\n"].map((c) => c.charCodeAt(0)).concat(Array.from({ length: 5120 }, (_, i) => i % 256));
  assert.deepEqual([...x.files[0].bytes], want);
  const fwd = await M.open(ctx, items.find((i) => i.name.startsWith("Fwd")).id);
  assert.match(new TextDecoder().decode(fwd.files[0].bytes), /inner body/);
});
test("почта: ничего не меняет на сервере", async () => {
  const { ctx, seen } = fake();
  const { items } = await M.list(ctx, SINCE);
  await M.open(ctx, items[0].id);
  await M.folders(ctx);
  for (const c of seen) assert.match(c, /^(password|CAPABILITY|AUTHENTICATE PLAIN|EXAMINE |UID SEARCH |UID FETCH |LIST |LOGOUT)/);
  assert.ok(!seen.some((c) => /(?<!\.PEEK)\[/.test(c)));
});
test("почта: ответ, разрезанный по байту", async () => {
  assert.equal((await M.list(fake({ step: 1 }).ctx, SINCE)).items.length, 6);
});
test("почта: отбор и предел, лишнее не теряется молча", async () => {
  const { ctx } = fake();
  const two = await M.list(ctx, { ...SINCE, limit: 2 });
  assert.equal(two.items.length, 2);
  assert.equal(two.more, true);
  assert.equal((await M.list(ctx, { ...SINCE, filter: { from: "орлов" } })).items.length, 1);
  assert.equal((await M.list(ctx, { ...SINCE, filter: { subject: ["созвон", "СЧЕТ"] } })).items.length, 2);
  assert.equal((await M.list(fake({ more: { "UID SEARCH SINCE 11-Dec-2026": TAPE["UID SEARCH SINCE 30-Nov-2026"] } }).ctx, { since: "2026-12-12T07:00:00Z" })).items.length, 3);
});
test("почта: пустой ящик и пустая папка", async () => {
  const none = fake({ more: { 'EXAMINE "INBOX"': "* 0 EXISTS\r\n* OK [UIDVALIDITY 1] ok\r\nTAG OK\r\n" } });
  assert.deepEqual(await M.list(none.ctx, SINCE), { items: [], more: false });
  assert.match((await M.check(none.ctx)).say, /пока пусто/);
  assert.deepEqual((await M.list(fake().ctx, { filter: { folder: "Проекты A&B" } })).items, []);
  assert.ok((await M.folders(fake().ctx)).includes("Проекты A&B"));
});
test("почта: отказы понятны и без пароля", async () => {
  const cases = [
    [{ ctx: { ...fake().ctx, conn: { ...conn, password: "нет" } } }, "вход", /не принял логин или пароль/],
    [fake({ more: { password: `TAG NO [AUTHENTICATIONFAILED] bad password ${String.fromCharCode(...new TextEncoder().encode(PASSWORD))}\r\n` } }), "вход", /•••/],
    [fake({ more: { password: "TAG NO [UNAVAILABLE] Temporary failure\r\n" } }), "занято", /через несколько минут/],
    [fake({ more: { CAPABILITY: "* CAPABILITY IMAP4rev1 LOGINDISABLED AUTH=XOAUTH2\r\nTAG OK\r\n" } }), "вход", /в браузере/],
    [fake({ more: { hello: "HTTP/1.1 400 Bad Request\r\n" } }), "адрес", /не почтовый сервер/],
    [fake({ more: { hello: "* BYE Too many connections\r\n" } }), "занято", /Too many/],
    [fake({ drop: /EXAMINE/ }), "связь", /оборвал/],
    [fake({ hush: /EXAMINE/ }), "связь", /молчит/],
    [{ ctx: { ...fake().ctx, connect: async () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" })) } }, "адрес", /не найден/],
    [{ ctx: { ...fake().ctx, connect: () => new Promise(() => {}) } }, "связь", /молчит/],
  ];
  for (const [{ ctx }, code, say] of cases) {
    const r = await M.check(ctx);
    assert.equal(r.ok, false);
    assert.equal(r.code, code, r.say);
    assert.match(r.say, say);
    assert.ok(!r.say.includes(PASSWORD));
  }
  await assert.rejects(M.list(fake({ drop: /UID FETCH/ }).ctx, SINCE), /оборвал/);
});
test("почта: Microsoft отвечаем сразу, пароль никуда не уходит", async () => {
  let asked = 0;
  const connect = async () => asked++;
  for (const c of [{ ...conn, email: "ivan@outlook.com" }, { ...conn, host: "outlook.office365.com" }]) assert.match((await M.check({ connect, conn: c })).say, /Microsoft/);
  assert.equal(asked, 0);
});
test("почта: письмо пропало или папку пересоздали", async () => {
  await assert.rejects(M.open(fake().ctx, "1:1:INBOX"), /больше нет/);
});
test("почта: приглашение не теряется за шестьюдесятью обычными письмами", async () => {
  const HEAD = "(UID INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])";
  const old = TAPE[`UID FETCH 6,5,4,3,2,1 ${HEAD}`];
  const plain = Array.from({ length: 60 }, (_, i) => 160 - i);
  const row = (n) => `* ${n} FETCH (UID ${n} INTERNALDATE "20-Dec-2026 06:30:00 +0000" BODYSTRUCTURE ("text" "plain" ("charset" "utf-8") NIL NIL "7bit" 5 1 NIL NIL NIL NIL) BODY[HEADER.FIELDS (FROM SUBJECT)] {30}\r\nFrom: a@b.ru\r\nSubject: news\r\n\r\n)\r\n`;
  const more = {
    "UID SEARCH SINCE 30-Nov-2026": `* SEARCH 1 2 3 4 5 6 ${[...plain].reverse().join(" ")}\r\nTAG OK\r\n`,
    [`UID FETCH ${plain.slice(0, 50).join(",")} ${HEAD}`]: `${plain.slice(0, 50).map(row).join("")}TAG OK\r\n`,
    [`UID FETCH ${[...plain.slice(50), 6, 5, 4, 3, 2, 1].join(",")} ${HEAD}`]: plain.slice(50).map(row).join("") + old,
  };
  const { items, more: left } = await M.list(fake({ more }).ctx, { ...SINCE, limit: 1, events: true });
  assert.deepEqual([items.length, left, items[0].events.length > 0], [1, false, true]);
});

test("почта: Gmail и Яндекс знают свои правила входа", async () => {
  const got = [];
  const run = async (c) => {
    const f = fake({ more: { password: "TAG NO no\r\n" } });
    await M.check({ ...f.ctx, connect: async (o) => (got.push(o.host), f.ctx.connect()), conn: c });
    const b = f.seen[f.seen.indexOf("password")];
    return b;
  };
  const f = fake({ more: { CAPABILITY: "* CAPABILITY IMAP4rev1\r\nTAG OK\r\n" } });
  await M.check({ ...f.ctx, conn: { kind: "gmail", email: "i@gmail.com", password: "abcd efgh ijkl mnop" } });
  assert.ok(f.seen.includes('LOGIN "i@gmail.com" "abcdefghijklmnop"'));
  const y = fake({ more: { CAPABILITY: "* CAPABILITY IMAP4rev1\r\nTAG OK\r\n" } });
  await M.check({ ...y.ctx, conn: { kind: "yandex", email: "ivan@yandex.ru", password: "pp" } });
  assert.ok(y.seen.includes('LOGIN "ivan" "pp"'));
  await run({ kind: "gmail", email: "i@gmail.com", password: "x" });
  assert.deepEqual(got, ["imap.gmail.com"]);
  assert.deepEqual(["a@gmail.com", "a@ya.ru", "a@yandex.com", "a@firm.ru"].map(M.kindOf), ["gmail", "yandex", "yandex", "other"]);
});
test("почта: настоящий сокет, сервер без шифрования", async () => {
  const s = net.createServer((c) => (c.on("error", () => {}), c.write("* OK hi\r\n"))).listen(0, "127.0.0.1");
  await new Promise((ok) => s.once("listening", ok));
  const r = await M.check({ connect: secure(await import("node:tls")), conn: { ...conn, host: "127.0.0.1", port: String(s.address().port) }, wait: 3000 });
  s.close();
  assert.equal(r.code, "адрес", r.say);
  assert.match(r.say, /без шифрования/);
});
test("мелочи письма", () => {
  assert.equal(words("=?utf-8?B?0J/RgNC40LI=?= =?utf-8?B?0LXRgg==?="), "Привет");
  assert.equal(words("=?utf-8?Q?=D0=9F?= =?utf-8?Q?=D1=80?= and =?bad"), "Пр and =?bad");
  assert.equal(decode(new TextEncoder().encode("Привет"), "windows-1252x"), "Привет");
  assert.equal(folderOut(folderIn("Тест & <x>")), "Тест & <x>");
  assert.deepEqual(parse(['1 FETCH (BODY[HEADER.FIELDS (A B)] "q\\"x" (NIL 5))']), ["1", "FETCH", ["BODY[HEADER.FIELDS (A B)]", 'q"x', [null, "5"]]]);
  assert.equal(htmlText("<ul><li>раз</li><li>два &lt;b&gt;</li></ul>3 < 5"), "- раз\n- два <b>\n3 < 5");
  assert.equal(netError(Object.assign(new Error(), { code: "ECONNREFUSED" }), "h").code, "адрес");
  const ev = (s) => events(`BEGIN:VCALENDAR\n${s}\nEND:VCALENDAR`)[0];
  assert.match(eventText(ev("BEGIN:VEVENT\nSUMMARY:A\nDTSTART;TZID=Europe/Berlin:20260701T090000\nEND:VEVENT"), "UTC"), /07:00/); // летнее время
  assert.match(eventText(ev("BEGIN:VEVENT\nSUMMARY:A\nDTSTART;TZID=Мой пояс:20260701T090000\nEND:VEVENT"), "UTC"), /09:00 по времени «Мой пояс»/);
  assert.match(eventText(ev("BEGIN:VEVENT\nSUMMARY:A\nDTSTART;VALUE=DATE:20260701\nEND:VEVENT"), "UTC"), /01\.07\.2026, весь день/);
  const one = (off, date) => ({ date, events: [{ id: "x", title: "t", start: { at: 0 }, off }] });
  assert.equal(L.meetings([one(true, "2026-02"), one(false, "2026-01")], "UTC").length, 0); // отменили позже
});

// ---------- Телеграм ----------
const TOKEN = `123456:${"Ab-_".repeat(9)}`;
async function bot(handler) {
  const got = [];
  const s = http.createServer((req, res) => {
    let b = "";
    req.on("data", (x) => (b += x));
    req.on("end", () => {
      const method = req.url.split("/").pop();
      const body = JSON.parse(b || "{}");
      got.push({ method, body });
      const r = req.url !== `/bot${TOKEN}/${method}` ? [401, { ok: false, description: "Unauthorized" }] : handler(method, body, got.filter((x) => x.method === method).length);
      if (!r) return req.socket.destroy();
      res.writeHead(r[0]).end(typeof r[1] === "string" ? r[1] : JSON.stringify(r[1]));
    });
  }).listen(0, "127.0.0.1");
  await new Promise((ok) => s.once("listening", ok));
  const send = async (q) => {
    const res = await fetch(q.url.replace("https://api.telegram.org", `http://127.0.0.1:${s.address().port}`), { method: q.method, body: q.body, headers: { "content-type": q.contentType } });
    return { status: res.status, text: await res.text() };
  };
  const pauses = [];
  return { got, pauses, stop: () => (s.closeAllConnections(), s.close()), ctx: { send, conn: { token: TOKEN, chat: "77" }, pause: async (ms) => void pauses.push(ms) } };
}
const ok = (result = {}) => [200, { ok: true, result }];
const no = (code, description, parameters) => [code, { ok: false, error_code: code, description, parameters }];
const journal = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v) };
};
const sending = (b) => b.got.filter((x) => x.method === "sendMessage");

test("телеграм: проверка и поиск чата ничего не отправляют", async () => {
  const b = await bot((m) => ok(m === "getMe" ? { username: "brief_bot" } : m === "getChat" ? { id: 77, first_name: "Иван" } : [{ update_id: 1, message: { chat: { id: 77, type: "private", first_name: "Иван" } } }, { update_id: 2, my_chat_member: { chat: { id: -100, type: "supergroup", title: "Склад" } } }]));
  assert.match((await T.check(b.ctx)).say, /@brief_bot на связи, отправлять будет сюда: Иван/);
  assert.match((await T.check({ ...b.ctx, conn: { token: TOKEN } })).say, /Найти чат/);
  assert.deepEqual(await T.chats(b.ctx), [{ id: "-100", title: "Склад", kind: "группа" }, { id: "77", title: "Иван", kind: "личный чат" }]);
  assert.ok(!b.got.some((x) => x.method === "sendMessage" || "offset" in x.body));
  b.stop();
});
test("телеграм: уходит ровно то, что показали, и один раз", async () => {
  const b = await bot(() => ok());
  const sent = journal();
  const p = T.prepare({ conn: b.ctx.conn, title: "Иван", key: "прогон 1", text: "# Бриф\n\n- **10:00** созвон, my_file_name\n- [Zoom](https://zoom.us/j/1)" });
  assert.equal(b.got.length, 0);
  assert.equal(p.say, "Отправить в Телеграм, Иван?");
  assert.equal((await T.send(b.ctx, p, { sent })).ok, true);
  assert.equal((await T.send(b.ctx, p, { sent })).repeat, true);
  assert.equal(sending(b).length, 1);
  const { text, entities, chat_id } = sending(b)[0].body;
  assert.equal(chat_id, "77");
  assert.equal(text, "Бриф\n\n• 10:00 созвон, my_file_name\n• Zoom");
  assert.deepEqual(entities.map((e) => [e.type, text.substr(e.offset, e.length)]), [["bold", "Бриф"], ["bold", "10:00"], ["text_link", "Zoom"]]);
  await assert.rejects(T.send(b.ctx, { ...p, parts: [{ text: "другое", entities: [] }] }, { sent }), /изменились/);
  await assert.rejects(T.send({ ...b.ctx, conn: { ...b.ctx.conn, chat: "5" } }, p, { sent }), /изменились/);
  await assert.rejects(T.send(b.ctx, T.prepare({ conn: b.ctx.conn, key: "прогон 1", text: "другой" }), { sent }), /другой текст/);
  await assert.rejects(T.send(b.ctx, p), /журнала/);
  assert.throws(() => T.prepare({ conn: b.ctx.conn, text: "x" }), /ключа/);
  assert.throws(() => T.prepare({ conn: b.ctx.conn, text: " \n", key: "k" }), /пустой/);
  b.stop();
});
test("телеграм: двойное нажатие", async () => {
  const b = await bot(() => ok());
  const sent = journal();
  const p = T.prepare({ conn: b.ctx.conn, key: "k", text: "раз" });
  const r = await Promise.allSettled([T.send(b.ctx, p, { sent }), T.send(b.ctx, p, { sent })]);
  assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(sending(b).length, 1);
  b.stop();
});
test("телеграм: обрыв посреди отправки, сам не повторяет", async () => {
  const b = await bot((m, x, n) => (n === 1 ? null : ok()));
  const sent = journal();
  const p = T.prepare({ conn: b.ctx.conn, key: "k", text: "раз" });
  await assert.rejects(T.send(b.ctx, p, { sent }), (e) => e.code === "неизвестно" && !e.message.includes(TOKEN));
  await assert.rejects(T.send(b.ctx, p, { sent }), /неизвестно, дошло ли/);
  assert.equal(sending(b).length, 1);
  assert.equal((await T.send(b.ctx, p, { sent, again: true })).ok, true);
  b.stop();
});
test("телеграм: длинное делится, после отказа уходят только остальные части", async () => {
  let shut = true;
  const b = await bot((m, x) => (shut && x.text.startsWith("Б") ? no(403, "Forbidden: bot was blocked by the user") : ok()));
  const sent = journal();
  const p = T.prepare({ conn: b.ctx.conn, key: "k", text: `${"А".repeat(3000)}\n\n${"Б".repeat(3000)}` });
  assert.deepEqual(p.parts.map((x) => x.text.length), [3000, 3000]);
  await assert.rejects(T.send(b.ctx, p, { sent }), /заблокирован.*Дошло сообщений: 1 из 2/);
  shut = false;
  await T.send(b.ctx, p, { sent });
  assert.deepEqual(sending(b).map((x) => x.body.text[0]).join(""), "АББ");
  assert.ok(b.pauses.length > 0);
  b.stop();
});
test("телеграм: просят подождать, ждём и отправляем", async () => {
  const b = await bot((m, x, n) => (n === 1 ? no(429, "Too Many Requests: retry after 3", { retry_after: 3 }) : ok()));
  await T.send(b.ctx, T.prepare({ conn: b.ctx.conn, key: "k", text: "раз" }), { sent: journal() });
  assert.deepEqual(b.pauses, [3000]);
  b.stop();
});
test("телеграм: отказы понятны и без токена", async () => {
  const say = async (r, c = {}) => {
    const b = await bot(() => r);
    const x = await T.check({ ...b.ctx, conn: { ...b.ctx.conn, ...c } });
    b.stop();
    assert.equal(x.ok, false);
    assert.ok(!x.say.includes(TOKEN) && !(c.token && x.say.includes(c.token)), x.say);
    return x.say;
  };
  assert.match(await say(ok(), { token: "мой токен" }), /не похоже на токен/);
  assert.match(await say(ok(), { token: `9:${"z".repeat(30)}` }), /не узнал токен/);
  assert.match(await say(no(400, "Bad Request: chat not found")), /не виден/);
  assert.match(await say(no(400, `странное ${TOKEN}`)), /•••/);
  assert.match(await say([502, "<html>"]), /сбой/);
  const off = await T.check({ conn: { token: TOKEN, chat: "1" }, send: async (q) => { throw new Error(`net::ERR_NAME_NOT_RESOLVED ${q.url}`); } });
  assert.match(off.say, /VPN/);
  assert.equal(off.code, "связь");
  assert.ok(!off.say.includes(TOKEN));
});
test("телеграм: режем по словам и не рвём смайлы и выделение", () => {
  const long = T.toTelegram(`**${"слово ".repeat(300).trim()}** ${"😀".repeat(3000)}`);
  const parts = T.cut(long);
  for (const p of parts) {
    assert.ok(p.text.length <= 4096);
    assert.ok(!/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(p.text));
    for (const e of p.entities) assert.ok(e.offset >= 0 && e.offset + e.length <= p.text.length && e.length > 0);
  }
  assert.equal(parts.map((p) => p.text).join("").replace(/\s/g, ""), long.text.replace(/\s/g, ""));
  assert.equal(T.toTelegram("| а | б |\n|---|---|\n| 1 | 2 |").text, "| а | б |\n| 1 | 2 |");
  assert.equal(T.toTelegram("2 * 3 * 4 и [[папка/Склад]] и [x] сделано").text, "2 * 3 * 4 и Склад и [x] сделано");
  assert.throws(() => T.prepare({ conn: { chat: "1" }, key: "k", text: "а".repeat(50_000) }), /слишком длинный/);
});

// ---------- описание ----------
test("описание: из полей можно построить окно и вопросы", () => {
  for (const l of Object.values(L.LINKS)) {
    for (const f of [...l.fields]) assert.deepEqual(["id", "title", "hint", "secret", "required"].filter((k) => !(k in f)), [], `${l.id} ${f.id}`);
    assert.ok(l.fields.some((f) => f.secret) && l.steps.length && l.check);
    assert.ok(l.role === "источник" ? l.take || (l.list && l.open) : l.prepare && l.send);
  }
  assert.deepEqual(L.lacks(L.LINKS.other.fields, { email: "a@b.ru" }).map((f) => f.id), ["host", "password"]);
  assert.deepEqual(L.lacks(L.LINKS.gmail.asks, {}), []);
});

test("телеграм: сообщения боту сначала сохранены, потом отмечены; команды и чужие события не берём", async () => {
  const say = (n, text, more) => ({ update_id: n, message: { message_id: n, date: 1_800_000_000 + n, from: { first_name: "Аня", username: "anya" }, chat: { id: 77, type: "private", first_name: "Аня" }, text, ...more } });
  const all = [say(1, "/start"), ...Array.from({ length: 120 }, (_, i) => say(i + 2, `заявка ${i + 1}`)), say(130, undefined, { voice: {} }), { update_id: 131, my_chat_member: { chat: { id: 5 } } }];
  const log = [];
  const b = await bot((m, { offset = 0 }) => (log.push(`спросил ${offset}`), ok(all.filter((u) => u.update_id >= offset).slice(0, 100))));
  const kept = [];
  await T.read(b.ctx, { keep: async (l) => (log.push(`сохранил ${l.length}`), kept.push(...l)) });
  assert.deepEqual(log, ["спросил 0", "сохранил 99", "спросил 101", "сохранил 22"]);
  assert.deepEqual([kept.length, kept[0].text, kept[0].from, kept.at(-1).text], [121, "заявка 1", "Аня, @anya", "[голосовое]"]);
  b.stop();
});
