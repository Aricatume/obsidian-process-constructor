// RabbitMQ напрямую, по его родному протоколу AMQP 0-9-1. Соединение короткое: пришли, забрали, сохранили, подтвердили, ушли.
//   ctx: { connect, conn, zone }. connect это dial из pipes.mjs
import { FlowError, checked, near, pack, schemaOf, sendOnce, sift } from "./flow.mjs";
import { Reader, bytesOf, i16, i64, i8, join, stream, u16, u32, utf } from "./pipes.mjs";

export const GUARD = ["с шифрованием", "без шифрования, внутри своей сети"];
const base = [
  { id: "host", title: "Сервер", hint: "rabbit.company.ru", required: true },
  { id: "guard", title: "Защита", hint: "Обычно порт 5671 с шифрованием, 5672 без него", kind: "выбор", options: GUARD, required: true, value: GUARD[0] },
  { id: "port", title: "Порт", hint: "Пусто: 5671 или 5672 по защите", required: false },
  { id: "vhost", title: "Раздел (vhost)", hint: "Пусто: общий раздел /", required: false },
  { id: "login", title: "Логин", required: true },
  { id: "secret", title: "Пароль", secret: true, required: true },
];
const schemaField = { id: "schema", title: "Схема события", hint: "Таблица полей события. Нажмите «Из примера», и она заполнится сама", kind: "схема", required: true };
export const IN = [...base, { id: "queue", title: "Очередь", hint: "Отдельная очередь для вас. Прочитанное из неё исчезает", required: true }, schemaField];
export const OUT = [...base,
  { id: "exchange", title: "Обменник (exchange)", hint: "Пусто: прямо в очередь, имя очереди впишите ниже", required: false },
  { id: "route", title: "Ключ маршрута или имя очереди", hint: "order.created", required: false }, schemaField];
export const STEPS_IN = [
  { say: "Попросите администратора отдельную очередь для вас, привязанную к нужным событиям. Чужую рабочую очередь брать нельзя: прочитанное из неё пропадёт для других." },
  { say: "Впишите сервер, логин, пароль и имя этой очереди." },
  { say: "Вставьте в «Из примера» одно событие, таблица полей заполнится сама." },
];
export const STEPS_OUT = [
  { say: "Узнайте у администратора обменник и ключ маршрута, куда отправлять события." },
  { say: "Вставьте в «Из примера» такое событие, какое там ждут." },
  { say: "Перед каждой отправкой я покажу событие и подожду вашего «да»." },
];

const short = (s) => {
  const b = bytesOf(s);
  if (b.length > 255) throw new FlowError(`Слишком длинное имя: «${s.slice(0, 40)}…»`, "адрес");
  return join(i8(b.length), b);
};
const long = (s) => join(u32(bytesOf(s).length), s);
const table = (o) => long(join(...Object.entries(o).flatMap(([k, v]) => [short(k), ...(typeof v === "boolean" ? ["t", i8(+v)] : typeof v === "object" ? ["F", table(v)] : ["S", long(v)])])));
const str = (r) => utf(r.take(r.u8()));
const PROPS = [[15, "type", str], [14, "encoding", str], [13, "headers", (r) => void r.take(r.u32())], [12, "mode", (r) => r.u8()], [11, "priority", (r) => r.u8()], [10, "correlation", str], [9, "reply", str], [8, "expiration", str], [7, "id", str], [6, "time", (r) => Number(r.i64())]];
const refuse = (code, text, conn) => {
  if (code === 403 || code === 530) return new FlowError(code === 403 && /login/i.test(text) ? "RabbitMQ не принял логин или пароль." : `RabbitMQ не пускает: «${text.slice(0, 200)}».`, "вход");
  if (code === 404) return new FlowError(/exchange/.test(text) ? `Обменника «${conn.exchange}» нет. Проверьте имя и раздел.` : `Очереди «${conn.queue ?? conn.route}» нет. Проверьте имя и раздел.`, "адрес");
  if (code === 405) return new FlowError("Эту очередь занял другой читатель.", "занято");
  return new FlowError(`RabbitMQ отказал: «${text.slice(0, 200)}».`, "ответ");
};

async function open(ctx) {
  const { conn } = ctx;
  const secure = conn.guard !== GUARD[1];
  const host = conn.host.trim();
  const s = await stream(ctx.connect, { host, port: Number(conn.port) || (secure ? 5671 : 5672), secure, wait: ctx.wait });
  let max = 131072;
  const frame = (type, ch, body) => s.write(join(i8(type), u16(ch), u32(body.length), body, i8(0xce)));
  const say = (ch, cls, m, ...args) => frame(1, ch, join(u16(cls), u16(m), ...args));
  const next = async () => {
    for (;;) {
      const h = new Reader(await s.read(7));
      const type = h.u8(), ch = h.u16(), size = h.u32();
      if (type === 65) throw new FlowError(`На «${host}» отвечает не RabbitMQ или старая версия.`, "адрес");
      if (type > 8 || size > 64 * 1024 * 1024) throw new FlowError(`На «${host}» отвечает не RabbitMQ. Проверьте адрес, порт и защиту.`, "адрес");
      const body = (await s.read(size + 1)).subarray(0, size);
      if (type === 8) continue;
      if (type !== 1) return { type, body };
      const r = new Reader(body);
      const id = `${r.u16()}.${r.u16()}`;
      if (id === "10.50" || id === "20.40") {
        const e = refuse(r.u16(), str(r), conn);
        say(ch, ch ? 20 : 10, ch ? 41 : 51);
        throw e;
      }
      if (id === "10.60" || id === "10.61") continue; // сервер занят и просит подождать
      return { type, id, r };
    }
  };
  const want = async (id) => {
    const f = await next();
    if (f.id !== id) throw new FlowError("RabbitMQ ответил неожиданно.", "ответ");
    return f.r;
  };
  // После метода идёт заголовок, потом тело кусками
  const content = async () => {
    const h = new Reader((await next()).body);
    h.take(4);
    const size = Number(h.i64());
    const flags = h.u16();
    const props = {};
    for (const [bit, name, get] of PROPS) if (flags & (1 << bit)) props[name] = get(h);
    const parts = [];
    for (let n = 0; n < size; n += parts.at(-1).length) parts.push((await next()).body);
    return { props, body: join(...parts) };
  };
  try {
    s.write(join("AMQP", Uint8Array.of(0, 0, 9, 1)));
    const start = await want("10.10");
    start.take(2);
    start.take(start.u32());
    const ways = utf(start.take(start.u32())).split(" ");
    if (!ways.includes("PLAIN")) throw new FlowError(`Сервер не принимает вход по логину и паролю, только ${ways.join(", ")}.`, "вход");
    say(0, 10, 11, table({ product: "process-constructor", capabilities: { authentication_failure_close: true, publisher_confirms: true, "basic.nack": true } }), short("PLAIN"), long(join(i8(0), conn.login, i8(0), conn.secret)), short("en_US"));
    const tune = await want("10.30").catch((e) => {
      throw e.cut ? new FlowError("RabbitMQ не принял логин или пароль.", "вход") : e;
    });
    const channels = tune.u16();
    max = Math.min(max, tune.u32() || max);
    say(0, 10, 31, u16(channels), u32(max), u16(0));
    say(0, 10, 40, short((conn.vhost ?? "").trim() || "/"), short(""), i8(0));
    await want("10.41");
    say(1, 20, 10, short(""));
    await want("20.11");
  } catch (e) {
    s.close();
    throw e;
  }
  return {
    say: (...a) => say(1, ...a), want, next, content,
    body(cls, props, bytes) {
      frame(2, 1, join(u16(cls), u16(0), i64(bytes.length), props));
      for (let at = 0; at < bytes.length; at += max - 8) frame(3, 1, bytes.subarray(at, at + max - 8));
    },
    async queue(name) {
      say(1, 50, 10, i16(0), short(name), i8(1), table({})); // passive: только спросить, ничего не создавать
      const r = await want("50.11");
      str(r);
      return { waiting: r.u32(), readers: r.u32() };
    },
    async close() {
      try {
        say(0, 10, 50, u16(200), short("bye"), u16(0), u16(0));
        for (;;) if ((await next()).id === "10.51") break;
      } catch { /* сервер вправе закрыть первым */ }
      s.close();
    },
  };
}
const using = async (ctx, f) => {
  const c = await open(ctx);
  try {
    return await f(c);
  } finally {
    await c.close();
  }
};
const free = (q, name) => {
  if (q.readers) throw new FlowError(`Очередь «${name}» уже читает другая программа. Если читать вместе, часть событий до неё не дойдёт. Попросите отдельную очередь.`, "занято");
};

// Событие уходит из очереди только после keep. Упало раньше, значит RabbitMQ отдаст его снова с пометкой «уже отдавал».
export function take(ctx, { state, limit = 50, now = Date.now(), keep } = {}) {
  if (!keep) throw new FlowError("Без сохранения забирать из очереди нельзя: события пропадут.", "повтор");
  const schema = schemaOf(ctx.conn);
  return using(ctx, async (c) => {
    const queue = ctx.conn.queue.trim();
    const q = await c.queue(queue);
    free(q, queue);
    const raws = [];
    let last = null, left = q.waiting;
    while (raws.length < limit) {
      c.say(60, 70, i16(0), short(queue), i8(0));
      const f = await c.next();
      if (f.id === "60.72") {
        left = 0;
        break;
      }
      if (f.id !== "60.71") throw new FlowError("RabbitMQ ответил неожиданно.", "ответ");
      last = f.r.i64();
      const again = f.r.u8() > 0;
      str(f.r);
      str(f.r);
      left = f.r.u32();
      const { props, body } = await c.content();
      const coded = props.encoding && !/^(utf-?8|identity)$/i.test(props.encoding);
      raws.push({ text: coded ? "" : utf(body), again, from: queue, date: props.time ? props.time * (props.time > 1e11 ? 1 : 1000) : undefined, bad: coded ? `событие сжато (${props.encoding}), такое пока не читаю` : undefined });
    }
    const s = sift(schema, raws, { state, zone: ctx.zone, always: true, now });
    const out = { items: s.items, broken: s.broken, skipped: s.skipped, repeats: s.repeats, more: left > 0, state: { seen: s.seen }, say: "" };
    await keep(out);
    if (last !== null) {
      c.say(60, 80, i64(last), i8(1));
      await c.queue(queue); // дождались ответа, значит подтверждение дошло
    }
    return out;
  });
}

const open_ = (conn) => (conn.guard === GUARD[1] && !near(conn.host.trim()) ? " Осторожно: пароль идёт без шифрования. Годится только внутри рабочей сети или VPN." : "");
export const checkIn = checked(async (ctx) => {
  schemaOf(ctx.conn);
  const q = await using(ctx, (c) => c.queue(ctx.conn.queue.trim()));
  free(q, ctx.conn.queue.trim());
  return { say: `Очередь на связи, ждут событий: ${q.waiting}. Проверка ничего не забрала.${open_(ctx.conn)}` };
});
export const checkOut = checked(async (ctx) => {
  const { conn } = ctx;
  schemaOf(conn);
  whereOf(conn);
  const ex = (conn.exchange ?? "").trim();
  await using(ctx, async (c) => {
    if (!ex) return c.queue(conn.route.trim());
    c.say(40, 10, i16(0), short(ex), short("direct"), i8(1), table({}));
    await c.want("40.11");
  });
  return { say: `RabbitMQ на связи, ${ex ? `обменник «${ex}»` : `очередь «${conn.route.trim()}»`} на месте. Проверка ничего не отправила.${open_(conn)}` };
});

const whereOf = (conn) => {
  const ex = (conn.exchange ?? "").trim(), route = (conn.route ?? "").trim();
  if (!ex && !route) throw new FlowError("Впишите обменник или имя очереди.", "адрес");
  return [conn.host.trim(), (conn.vhost ?? "").trim() || "/", ex, route];
};
export const prepare = (a) => {
  const where = whereOf(a.conn);
  return pack({ ...a, title: a.title || where[2] || where[3], kind: "rabbit", where });
};
export async function send(ctx, p, how) {
  const where = whereOf(ctx.conn);
  const [, , ex, route] = where;
  let c = null;
  try {
    return await sendOnce(ctx, p, how, where, async (part, _, id) => {
      if (!c) {
        c = await open(ctx);
        c.say(85, 10, i8(0)); // сервер подтверждает каждое событие
        await c.want("85.11");
      }
      const flags = (1 << 15) | (1 << 12) | (1 << 7);
      try {
        c.say(60, 40, i16(0), short(ex), short(route), i8(1)); // mandatory: если событие никому не нужно, вернуть
        c.body(60, join(u16(flags), short("application/json"), i8(2), short(id)), bytesOf(part.text));
        let lost = false;
        for (;;) {
          const f = await c.next();
          if (f.id === "60.50") {
            await c.content();
            lost = true;
          } else if (f.id === "60.80" && !lost) return;
          else if (f.id === "60.80") throw new FlowError(`Событие никуда не попало: на «${route || ex}» никто не подписан. Проверьте ключ маршрута.`, "адрес");
          else if (f.id === "60.120") throw new FlowError("RabbitMQ не принял событие.", "ответ");
        }
      } catch (e) {
        // Отказ сервера это точное «нет». Обрыв и тишина это «неизвестно».
        throw e instanceof FlowError && e.code !== "связь" ? e : new FlowError(e.message, "неизвестно");
      }
    });
  } finally {
    await c?.close();
  }
}
