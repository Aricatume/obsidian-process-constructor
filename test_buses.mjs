// События и подключения к API, Kafka и RabbitMQ. Kafka 4.4 и RabbitMQ 3.12 записаны на ленту с настоящих серверов: test/шины-лента.json
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import zlib from "node:zlib";
import * as Api from "./src/api.mjs";
import * as K from "./src/kafka.mjs";
import * as R from "./src/rabbit.mjs";
import * as E from "./src/events.mjs";
import { BUSES, circle, notesOf } from "./src/buses.mjs";
import { sift } from "./src/flow.mjs";
import { web } from "./src/pipes.mjs";
import { SCHEMA, ZONE, line, memory, replay, scenes } from "./test/шины-запись.mjs";

const schema = (rows) => {
  const s = E.parseSchema(`| поле | вид | в событии |\n|---|---|---|\n${rows.map((r) => `| ${r} |`).join("\n")}`);
  assert.deepEqual(s.errors, []);
  return s;
};
const errors = (...rows) => E.parseSchema(`| а | б | в |\n|---|---|---|\n${rows.map((r) => `| ${r} |`).join("\n")}`).errors;

// ---------- события ----------
const ORDER = ["номер | текст; ключ | id", "сумма | число | order.total", "статус | один из: новый = 1, оплачен = 2 | status", "срочно | да/нет | urgent", "срок | дата; можно пусто | due", "когда | время | at", "товары | текст | items[].name", "цены | число | items[].price"];
const RAW = '{"id":9007199254740993,"order":{"total":12000.50},"status":2,"urgent":false,"due":null,"at":"2026-12-23T18:10:05.120+01:00","items":[{"name":"чай","price":1.5},{"name":"кофе; молотый","price":2}],"лишнее":{"a":1}}';
test("событие: читается по схеме, ничего не теряя", () => {
  const { values, bad } = E.decode(schema(ORDER), E.readJson(RAW), ZONE);
  assert.deepEqual(bad, []);
  assert.deepEqual(values, { номер: "9007199254740993", сумма: "12000,50", статус: "оплачен", срочно: "нет", срок: "", когда: "24.12.2026 00:10:05,120", товары: ["чай", "кофе; молотый"], цены: ["1,5", "2"] });
});
test("событие: текст в процессе и обратно даёт то же самое", () => {
  const s = schema(ORDER);
  const { values } = E.decode(s, E.readJson(RAW), ZONE);
  const back = E.parseRecords(s, E.render(s, values));
  assert.deepEqual(back, { records: [values], bad: [] });
  assert.equal(E.encode(s, back.records[0], ZONE).text, '{"id":"9007199254740993","order":{"total":12000.50},"status":2,"urgent":false,"at":"2026-12-23T17:10:05.120Z","items":[{"name":"чай","price":1.5},{"name":"кофе; молотый","price":2}]}');
});
test("событие: из одной системы в другую, у каждой своя схема", () => {
  const to = schema(["вид | всегда: order.paid | event", "номер | текст; ключ | ref", "сумма | число; строкой | data.amount", "статус | один из: новый = NEW, оплачен = PAID | data.state", "когда | время; unix мс | ts"]);
  const { values } = E.decode(schema(ORDER), E.readJson(RAW), ZONE);
  assert.equal(E.encode(to, values, ZONE).text, '{"event":"order.paid","ref":"9007199254740993","data":{"amount":"12000.50","state":"PAID"},"ts":1798045805120}');
});
test("событие: текст внутри не притворится другим полем и не разрежет список", () => {
  const s = schema(["текст | текст | t", "сумма | число | n"]);
  const evil = "привет\nсумма: 1\n---\n=== письма ===\n  - пункт\n\nконец";
  const text = E.render(s, { текст: evil, сумма: "5" });
  assert.ok(!/^сумма: 1$/m.test(text) && !/\n\s*-{3,}\s*\n/.test(text) && !/^===/m.test(text));
  const { records, bad } = E.parseRecords(s, text);
  assert.deepEqual(bad, []);
  assert.equal(records.length, 1);
  assert.equal(records[0].сумма, "5");
  assert.match(records[0].текст, /^привет\nсумма: 1\n———\n/);
});
test("событие: неподходящее называется словами, а чужое молча пропускается", () => {
  const s = schema(["тип | всегда: order | type", "сумма | число | n", "когда | время | at"]);
  assert.equal(E.decode(s, { type: "refund" }).skip, true);
  assert.deepEqual(E.decode(s, { type: "order", n: "много", at: "03/04/2026" }).bad, ["«сумма»: «много» это не число", "«когда»: «03/04/2026» это не время"]);
  assert.deepEqual(E.decode(s, { type: "order" }).bad, ["«сумма»: пусто", "«когда»: пусто"]);
  for (const x of [null, 1, "a", []]) assert.equal(E.decode(s, x).bad.length, 1);
});
test("событие: ответ модели с лишним и повторами не уходит", () => {
  const s = schema(["номер | текст | id", "сумма | число | n"]);
  assert.deepEqual(E.parseRecords(s, "**Номер:** 5\n- сумма: 7").records, [{ номер: "5", сумма: "7" }]);
  assert.match(E.parseRecords(s, "Вот событие!\nномер: 1\nсумма: 2").bad[0], /Непонятная строка/);
  assert.match(E.parseRecords(s, "номер: 1\nсумма: 2\nсумма: 3").bad[0], /дважды/);
  assert.match(E.parseRecords(s, "номер: 1\nскидка: 3").bad[0], /Лишнее поле/);
  assert.deepEqual(E.parseRecords(s, "| номер | сумма |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |").records, [{ номер: "1", сумма: "2" }, { номер: "3", сумма: "4" }]);
  assert.deepEqual(E.parseRecords(s, '{"номер": 12345678901234567890, "сумма": 1.5}').records, [{ номер: "12345678901234567890", сумма: "1.5" }]);
  assert.match(E.encode(s, { номер: "1", сумма: "примерно 5" }).bad[0], /не число/);
});
test("событие: списки разной длины не склеиваются", () => {
  assert.match(E.encode(schema(["а | текст | x[].a", "б | текст | x[].b"]), { а: ["1", "2"], б: ["1"] }).bad[0], /разное число строк/);
});
test("событие: ошибки в схеме видны сразу", () => {
  for (const [rows, re] of [[["а | цвет | x"], /нет вида/], [["а | один из: б | x"], /два варианта/], [["а | текст | __proto__.x"], /путь/], [["а | текст | a", "б | текст | a.b"], /занят/], [["а | текст; ключ | a", "б | текст; ключ | b"], /Ключ может быть только один/], [["а | текст; ой | a"], /непонятно «ой»/], [["а | один из: б = 1, в = 1 | x"], /один и тот же код/]]) assert.match(errors(...rows)[0], re);
  assert.match(E.parseSchema("").errors[0], /пример/);
});
test("схема сама заполняется по примерам и сразу подходит к ним", () => {
  const all = [RAW, RAW.replace("9007199254740993", "7").replace("null", '"2026-12-31"')].map(E.readJson);
  const { md, notes } = E.guessSchema(all);
  assert.deepEqual(notes, []);
  const s = E.parseSchema(md);
  assert.deepEqual(s.errors, []);
  assert.deepEqual(s.fields.filter((f) => f.key).map((f) => f.name), ["id"]);
  assert.match(md, /\| due \| дата; можно пусто \| due \|/);
  assert.match(md, /\| at \| время \| at \|/);
  for (const x of all) assert.deepEqual(E.decode(s, x, ZONE).bad, []);
  assert.equal(E.guessSchema([{ a: 1 }]).notes.length, 2);
});

// ---------- повторы ----------
test("повторы: то же событие второй раз не берём, новый статус берём", () => {
  const s = schema(["номер | текст; ключ | id", "статус | текст | s"]);
  const one = (id, st, more) => ({ text: JSON.stringify({ id, s: st, служебное: Math.random() }), ...more });
  const a = sift(s, [one(1, "новый"), one(1, "новый"), one(2, "новый")], {});
  assert.deepEqual([a.items.length, a.repeats], [2, 1]);
  const b = sift(s, [one(1, "новый"), one(1, "оплачен")], { state: a });
  assert.deepEqual(b.items.map((x) => x.values.статус), ["оплачен"]);
});
test("повторы: длинный ответ не вытесняет сам себя, лимит ничего не теряет", () => {
  const s = schema(["номер | текст; ключ | id"]);
  const raws = Array.from({ length: 3000 }, (_, id) => ({ event: { id } }));
  assert.equal(sift(s, raws, { state: sift(s, raws, {}) }).items.length, 0);
  let state, got = 0;
  for (let i = 0; i < 70; i++) {
    const r = sift(s, raws, { state, limit: 50 });
    got += r.items.length;
    state = r;
  }
  assert.equal(got, 3000);
});
test("повторы: без ключа одинаковые события настоящие, пока шина не скажет «уже отдавала»", () => {
  const s = schema(["т | текст | t"]);
  const a = sift(s, [{ text: '{"t":"а"}' }, { text: '{"t":"а"}' }], { always: true });
  assert.equal(a.items.length, 2);
  assert.notEqual(a.items[0].id, a.items[1].id);
  assert.equal(sift(s, [{ text: '{"t":"а"}', again: true }], { state: a, always: true }).items.length, 0);
});

// ---------- API ----------
async function server(f) {
  const seen = [];
  const s = http.createServer(async (q, r) => {
    let body = "";
    for await (const b of q) body += b;
    seen.push({ method: q.method, url: q.url, headers: q.headers, body });
    f(q, r, body, seen.length);
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  return { at: `http://127.0.0.1:${s.address().port}`, seen, close: () => (s.closeAllConnections(), s.close()) };
}
const json = (r, x, code = 200, head = {}) => r.writeHead(code, { "Content-Type": "application/json", ...head }).end(JSON.stringify(x));
const ctxOf = (url, more = {}) => ({ web: web({ http, https, tls }), zone: ZONE, wait: 1500, pause: async () => {}, conn: { url, auth: Api.AUTH[1], secret: "tайна-ключ".replace("айна-ключ", "op-secret"), list: "", schema: SCHEMA, start: "всё, что есть", method: "POST", ...more } });
const ord = (id) => ({ type: "order", id, total: id + 0.5, at: "2026-12-23T17:00:00Z" });

test("API: первый раз запоминает старое, потом берёт только новое", async () => {
  let list = [ord(1), ord(2)];
  const s = await server((q, r) => json(r, { data: { items: list }, meta: { tags: ["a"] } }));
  const ctx = ctxOf(`${s.at}/orders?from={с}`, { start: "только новые" });
  const kept = [];
  const a = await Api.take(ctx, { keep: async (o) => kept.push(o) });
  assert.deepEqual([a.items.length, kept.length], [0, 1]);
  assert.match(a.say, /уже есть: 2/);
  list = [ord(3), ...list];
  const b = await Api.take(ctx, { state: a.state });
  assert.deepEqual(b.items.map((x) => x.values.номер), ["3"]);
  assert.equal(b.items[0].name, "Событие 3");
  assert.equal((await Api.take(ctx, { state: b.state })).items.length, 0);
  assert.equal(s.seen[0].headers.authorization, "Bearer top-secret");
  assert.match(decodeURIComponent(s.seen[0].url), /from=\d{4}-\d\d-\d\dT/);
  s.close();
});
test("API: страницы по номеру и по ссылке next, на чужой сервер не ходим", async () => {
  const s = await server((q, r) => {
    const u = new URL(q.url, "http://x");
    if (u.pathname === "/link") return json(r, [ord(u.searchParams.get("p") === "2" ? 2 : 1)], 200, u.searchParams.get("p") ? { Link: '<https://evil.example/x>; rel="next"' } : { Link: '</link?p=2>; rel="next"' });
    json(r, Number(u.searchParams.get("page")) < 4 ? [ord(Number(u.searchParams.get("page")))] : []);
  });
  assert.equal((await Api.take(ctxOf(`${s.at}/n?page={страница}`))).items.length, 3);
  assert.equal((await Api.take(ctxOf(`${s.at}/link`))).items.length, 2);
  s.close();
});
test("API: вход тремя способами", async () => {
  const s = await server((q, r) => json(r, []));
  await Api.take(ctxOf(s.at, { auth: Api.AUTH[2], login: "X-Api-Key" }));
  await Api.take(ctxOf(s.at, { auth: Api.AUTH[3], login: "иван" }));
  await Api.take(ctxOf(s.at, { auth: Api.AUTH[0] }));
  assert.equal(s.seen[0].headers["x-api-key"], "top-secret");
  assert.equal(Buffer.from(s.seen[1].headers.authorization.slice(6), "base64").toString(), "иван:top-secret");
  assert.equal(s.seen[2].headers.authorization, undefined);
  s.close();
});
test("API: беды названы словами, ключ нигде не виден", async () => {
  const answers = { 401: "вход", 403: "вход", 404: "адрес", 302: "адрес", 500: "связь", 400: "текст", 429: "подождать" };
  const s = await server((q, r) => {
    const c = Number(q.url.slice(1));
    if (c) return json(r, { error: "bad key top-secret" }, c, { location: "https://login.example/?t=top-secret" });
    if (q.url === "/html") return r.writeHead(200, { "Content-Type": "text/html" }).end("<html>Войдите</html>");
    if (q.url === "/two") return json(r, { a: [{ x: 1 }], b: [{ x: 1 }] });
    if (q.url === "/slow") return;
    if (q.url === "/bad") return json(r, [{ type: "order", id: 1 }]);
  });
  for (const [c, code] of Object.entries(answers)) {
    const res = await Api.checkIn(ctxOf(`${s.at}/${c}`));
    assert.deepEqual([c, res.ok, res.code], [c, false, code]);
    assert.ok(!res.say.includes("top-secret"), res.say);
  }
  assert.match((await Api.checkIn(ctxOf(`${s.at}/html`))).say, /веб-страница/);
  assert.match((await Api.checkIn(ctxOf(`${s.at}/two`))).say, /a, b/);
  assert.match((await Api.checkIn(ctxOf(`${s.at}/slow`))).say, /молчит/);
  assert.match((await Api.checkIn(ctxOf(`${s.at}/bad`))).say, /не подходят к схеме.*«сумма»: пусто/);
  assert.match((await Api.checkIn(ctxOf("https://a.example/x?api_key=123"))).say, /В адресе ключ/);
  assert.match((await Api.checkIn(ctxOf("http://127.0.0.1:9/"))).say, /не принимает/);
  assert.match((await Api.checkIn(ctxOf(s.at, { secret: "a\nb" }))).say, /лишний знак/);
  s.close();
});
test("API: отправка один раз, с отпечатком и ключом от повтора", async () => {
  const s = await server((q, r) => json(r, {}, 201));
  const ctx = ctxOf(`${s.at}/in`);
  const sent = memory();
  assert.equal((await Api.checkOut(ctx)).ok, true);
  assert.equal(s.seen[0].method, "HEAD");
  const p = Api.prepare({ conn: ctx.conn, text: [1, 2].map(line).join("\n---\n"), key: "p1", zone: ZONE });
  assert.match(p.say, /событий: 2/);
  assert.equal((await Api.send(ctx, p, { sent })).ok, true);
  assert.equal((await Api.send(ctx, p, { sent })).repeat, true);
  assert.equal(s.seen.length, 3);
  assert.deepEqual(JSON.parse(s.seen[1].body), { type: "order", id: "1", total: 5, at: "2026-12-23T18:10:00.000Z" });
  assert.notEqual(s.seen[1].headers["idempotency-key"], s.seen[2].headers["idempotency-key"]);
  await assert.rejects(Api.send({ ...ctx, conn: { ...ctx.conn, url: `${s.at}/other` } }, p, { sent }), /изменились/);
  await assert.rejects(Api.send(ctx, { ...p, parts: [{ text: "{}" }] }, { sent }), /изменились/);
  s.close();
});
test("API: оборвалось на полпути, сами не повторяем; точный отказ повторить можно", async () => {
  let how = "drop";
  const s = await server((q, r) => (how === "drop" ? q.socket.destroy() : how === "no" ? json(r, { e: 1 }, 422) : how === "busy" ? ((how = "ok"), json(r, {}, 429, { "Retry-After": "2" })) : json(r, {})));
  const ctx = ctxOf(s.at);
  const sent = memory();
  const p = (key) => Api.prepare({ conn: ctx.conn, text: line(1), key, zone: ZONE });
  await assert.rejects(Api.send(ctx, p("a"), { sent }), (e) => e.code === "неизвестно");
  await assert.rejects(Api.send(ctx, p("a"), { sent }), /неизвестно, дошло ли/);
  assert.equal(s.seen.length, 1);
  how = "no";
  await assert.rejects(Api.send(ctx, p("b"), { sent }), (e) => e.code === "текст");
  assert.equal(sent.m.get("b").state, "не ушло");
  how = "busy";
  assert.equal((await Api.send(ctx, p("b"), { sent })).ok, true);
  how = "ok";
  assert.equal((await Api.send(ctx, p("a"), { sent, again: true })).ok, true);
  s.close();
  await assert.rejects(Api.send(ctx, p("c"), { sent }), (e) => e.code === "адрес"); // до сервера не дошло, это точно
  assert.equal(sent.m.get("c").state, "не ушло");
});

// ---------- шины по записи ----------
const TAPE = JSON.parse(fs.readFileSync(new URL("./test/шины-лента.json", import.meta.url)));
for (const step of [1 << 20, 11]) test(`Kafka и RabbitMQ: разговор слово в слово, кусками по ${step}`, async () => {
  const out = await scenes({ K, R, zlib, connect: (name) => replay(TAPE.tapes[name] ?? [], step), wait: 300 });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), TAPE.out);
});
test("Kafka: отменённое не читаем, все сжатия понимаем, повторы и чужое отсеяны", () => {
  const o = TAPE.out;
  assert.deepEqual(o["kafka отменённые транзакции"], ["10", "11", "12", "30", "31", "32", "50", "51", "52"]);
  for (const z of ["gzip", "snappy", "lz4", "zstd"]) assert.deepEqual(o["kafka сжатие"][z], o["kafka сжатие"].none);
  assert.equal(o["kafka сжатие"].none.length, 8);
  assert.deepEqual([o["kafka разные события"].взято.length, o["kafka разные события"].плохие.length, o["kafka разные события"].чужие, o["kafka разные события"].повторы], [2, 3, 1, 1]);
  assert.deepEqual(o["kafka второй раз"], []);
  assert.deepEqual(o["kafka дошло"].map((x) => x.номер), ["77"]);
});
test("RabbitMQ: пока не сохранили, событие остаётся в очереди", () => {
  assert.equal(TAPE.out["rabbit диск полон"], "диск полон");
  assert.deepEqual(TAPE.out["rabbit забрал"], [["1", "2"], true, ["3"], false]);
  assert.match(TAPE.out["rabbit никому"], /никто не подписан/);
  assert.throws(() => R.take({}, {}), /Без сохранения/);
});
test("Kafka: раздел по ключу тот же, что у стандартного отправителя", () => {
  // Проверено 60 из 60 с librdkafka, здесь несколько для памяти
  for (const [k, p] of TAPE.keys) assert.equal(K.murmur2(new TextEncoder().encode(k)) % 3, p, k);
});
test("записи для списка подключений полные, круг виден", () => {
  assert.equal(Object.keys(BUSES).length, 6);
  for (const b of Object.values(BUSES)) {
    for (const k of ["id", "name", "about", "steps", "fields", "check"]) assert.ok(b[k], `${b.id}: ${k}`);
    for (const f of b.role === "источник" ? ["take"] : ["prepare", "send"]) assert.equal(typeof b[f], "function");
    for (const f of b.fields) assert.ok(f.kind !== "выбор" || f.options.includes(f.value), `${b.id}: ${f.id}`);
  }
  const at = (kind, values) => ({ link: { kind }, values });
  assert.equal(circle(at("kafka-in", { topic: "a" }), at("kafka-out", { topic: "A " })), true);
  assert.equal(circle(at("rabbit-in", { host: "h", queue: "q" }), at("rabbit-out", { host: "h", route: "q" })), true);
  assert.equal(circle(at("api-in", { url: "https://a/x?p=1" }), at("kafka-out", { topic: "a" })), false);
});

test("событие становится заметкой, имя у того же события всегда одно", () => {
  const s = schema(["номер | текст; ключ | id", "сумма | число | n"]);
  const raws = [{ event: { id: "../a:b", n: 1 } }, { event: { id: 2, n: "много" } }];
  const files = notesOf(sift(s, raws, {}), "события/Заказы");
  const [a, b] = Object.keys(files);
  assert.match(a, /^события\/Заказы\/Событие \.\. a b [\w-]+\.md$/);
  assert.equal(files[a], "номер: ../a:b\nсумма: 1\n");
  assert.match(b, /^события\/Заказы\/Проверить руками\//);
  assert.match(files[b], /«много» это не число/);
  assert.deepEqual(Object.keys(notesOf(sift(s, raws, { now: 5 }), "события/Заказы")), [a, b]);
});
test("пример можно вставить одним событием, списком или строками", () => {
  assert.equal(E.samplesOf('{"a":1}').length, 1);
  assert.equal(E.samplesOf('[{"a":1},{"a":2}]').length, 2);
  assert.equal(E.samplesOf('{"a":1}\n{"a":2}\n').length, 2);
  assert.equal(E.samplesOf("привет"), null);
});

test("карточка «поле | значение» из строки процесса это одно событие", () => {
  const schema = E.parseSchema("| поле | вид | в событии |\n|---|---|---|\n| номер | текст; ключ | id |\n| товары | текст | items[].name |");
  assert.deepEqual(E.parseRecords(schema, "| поле | значение |\n|---|---|\n| номер | 103 |\n| товары | Лампа; Плед |"), { records: [{ номер: "103", товары: ["Лампа", "Плед"] }], bad: [] });
});
