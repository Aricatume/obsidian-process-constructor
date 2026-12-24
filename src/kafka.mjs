// Kafka напрямую, по её родному протоколу. Чтение ничего не меняет на сервере: место, где остановились, помнит плагин,
// поэтому чужие группы читателей не задеты. Версии запросов подобраны так, чтобы понимали серверы от 0.11 до 4.
//   ctx: { connect, zlib, conn, zone }. connect это dial из pipes.mjs, zlib это модуль Node
import { FlowError, checked, near, pack, schemaOf, seal, sendOnce, sift } from "./flow.mjs";
import { Reader, bytesOf, i16, i32, i64, i8, join, stream, utf } from "./pipes.mjs";
import { unzip } from "./unzip.mjs";
import { readJson } from "./events.mjs";

export const GUARD = ["с шифрованием", "без шифрования, внутри своей сети"];
export const SIGN = ["без пароля", "PLAIN", "SCRAM-SHA-256", "SCRAM-SHA-512"];
const base = [
  { id: "servers", title: "Серверы", hint: "kafka1.company.ru:9092, kafka2.company.ru:9092", required: true },
  { id: "guard", title: "Защита", kind: "выбор", options: GUARD, required: true, value: GUARD[0] },
  { id: "sign", title: "Вход", hint: "Спросите у администратора. Если логина нет, выберите «без пароля»", kind: "выбор", options: SIGN, required: true, value: SIGN[2] },
  { id: "login", title: "Логин", required: false },
  { id: "secret", title: "Пароль", secret: true, required: false },
  { id: "topic", title: "Топик", hint: "orders.created", required: true },
  { id: "schema", title: "Схема события", hint: "Таблица полей события. Нажмите «Из примера», и она заполнится сама", kind: "схема", required: true },
];
export const IN = [...base, { id: "start", title: "С чего начать", kind: "выбор", options: ["только новые", "всё, что есть"], required: true, value: "только новые" }];
export const OUT = base;
export const STEPS_IN = [
  { say: "Спросите у администратора адреса серверов Kafka, имя топика и логин с правом только на чтение." },
  { say: "Впишите их сюда. Если Kafka открывается только из рабочей сети, включите VPN." },
  { say: "Нажмите «Из примера»: я посмотрю последние события и сам заполню таблицу полей. Для других читателей ничего не изменится." },
];
export const STEPS_OUT = [
  { say: "Спросите у администратора адреса серверов, имя топика и логин с правом писать в него." },
  { say: "Вставьте в «Из примера» такое событие, какое там ждут." },
  { say: "Перед каждой отправкой я покажу событие и подожду вашего «да». Отправленное из Kafka убрать нельзя." },
];

// ---------- байты Kafka ----------
const str = (s) => (s === null ? i16(-1) : join(i16(bytesOf(s).length), s));
const blob = (b) => join(i32(b.length), b);
const arr = (list, f) => join(i32(list.length), ...list.map(f));
const gets = (r) => {
  const n = r.i16();
  return n < 0 ? null : utf(r.take(n));
};
const getArr = (r, f) => Array.from({ length: Math.max(0, r.i32()) }, () => f(r));
function varint(r) {
  let n = 0n, s = 0n, b;
  do {
    b = r.u8();
    n |= BigInt(b & 127) << s;
    s += 7n;
  } while (b & 128);
  return Number((n >> 1n) ^ -(n & 1n));
}
const toVar = (x) => {
  let n = x >= 0 ? BigInt(x) * 2n : BigInt(-x) * 2n - 1n;
  const out = [];
  for (; n > 127n; n >>= 7n) out.push(Number(n & 127n) | 128);
  return Uint8Array.of(...out, Number(n));
};
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0x82f63b78 : n >>> 1;
  return n;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
// Тот же расчёт, что у стандартного отправителя: события с одним ключом попадают в один раздел и не меняются местами
export function murmur2(b) {
  const M = 0x5bd1e995;
  let h = (0x9747b28c ^ b.length) | 0, i = 0;
  for (; i + 4 <= b.length; i += 4) {
    let k = b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
    k = Math.imul(k, M);
    k = Math.imul(k ^ (k >>> 24), M);
    h = Math.imul(h, M) ^ k;
  }
  const left = b.length - i;
  if (left > 2) h ^= b[i + 2] << 16;
  if (left > 1) h ^= b[i + 1] << 8;
  if (left > 0) h = Math.imul(h ^ b[i], M);
  h = Math.imul(h ^ (h >>> 13), M);
  return (h ^ (h >>> 15)) & 0x7fffffff;
}

function pile({ key, value, id, now }) {
  const field = (b) => (b ? join(toVar(b.length), b) : toVar(-1));
  const head = [["content-type", "application/json"], ["idempotency-key", id]];
  const body = join(i8(0), toVar(0), toVar(0), field(key && bytesOf(key)), field(bytesOf(value)), toVar(head.length), ...head.flatMap(([k, v]) => [field(bytesOf(k)), field(bytesOf(v))]));
  const tail = join(i16(0), i32(0), i64(now), i64(now), i64(-1), i16(-1), i32(-1), i32(1), toVar(body.length), body);
  const c = new Uint8Array(4);
  new DataView(c.buffer).setUint32(0, crc(tail));
  return join(i64(0), i32(9 + tail.length), i32(-1), i8(2), c, tail);
}
// Пачки событий -> { list, next }. Служебные записи и события отменённых транзакций пропускаем, но место двигаем и за них.
function unpile(bytes, from, dropped, zlib) {
  const list = [];
  const off = new Set();
  const waiting = [...dropped].sort((a, b) => (a.first < b.first ? -1 : 1));
  let at = 0, next = from;
  while (at + 61 <= bytes.length) {
    const r = new Reader(bytes.subarray(at));
    const first = r.i64(), size = r.i32();
    if (12 + size > r.b.length) break; // последняя пачка пришла не целиком, возьмём в следующий раз
    at += 12 + size;
    r.i32();
    if (r.i8() !== 2) throw new FlowError("В топике события в очень старом виде, такие не читаю.", "ответ");
    const sum = r.u32();
    if (crc(bytes.subarray(at - size + 9, at)) !== sum) throw new FlowError("Пачка событий пришла повреждённой. Попробуйте ещё раз.", "связь");
    const flags = r.i16(), lastDelta = r.i32(), time = Number(r.i64()), top = Number(r.i64()), maker = r.i64();
    r.take(6);
    const count = r.i32();
    const end = first + BigInt(lastDelta) + 1n;
    while (waiting.length && waiting[0].first < end) off.add(waiting.shift().maker);
    const service = flags & 32;
    const cancelled = flags & 16 && off.has(maker);
    if (service) off.delete(maker);
    if (!service && !cancelled && end > from) {
      const b = new Reader(unzip(flags & 7, r.take(r.left - (r.b.length - (12 + size))), zlib));
      for (let i = 0; i < count; i++) {
        const n = varint(b);
        const x = new Reader(b.take(n));
        x.i8();
        const dt = varint(x), offset = first + BigInt(varint(x));
        const k = varint(x);
        if (k > 0) x.take(k);
        const v = varint(x);
        if (offset >= from) list.push({ offset, date: flags & 8 ? top : time + dt, value: v < 0 ? null : x.take(v) });
      }
    }
    if (end > next) next = end;
  }
  return { list, next };
}

// ---------- разговор ----------
const why = (code, conn) => {
  const t = conn.topic.trim();
  return {
    1: ["Место в топике уже удалено по сроку хранения.", "место"],
    3: [`Топика «${t}» нет, или у логина нет права его видеть. Проверьте имя.`, "адрес"],
    5: ["Kafka сейчас выбирает главный сервер. Попробуйте через минуту.", "подождать"],
    6: ["Kafka сменила главный сервер. Попробуйте ещё раз.", "подождать"],
    7: ["Kafka не дождалась подтверждения.", "неизвестно"],
    10: ["Событие слишком большое для этого топика.", "текст"],
    17: [`Имя топика «${t}» не подходит.`, "адрес"],
    19: ["Kafka сейчас без запасных серверов и ничего не принимает.", "подождать"],
    20: ["Kafka записала событие, но не подтвердила копии.", "неизвестно"],
    29: [`У логина нет прав на топик «${t}».`, "вход"],
    32: ["Kafka не приняла время события. Проверьте, верно ли идут часы на компьютере.", "ответ"],
    87: ["Kafka отклонила событие. Возможно, топику нужен ключ: допишите «; ключ» полю в схеме.", "текст"],
  }[code] ?? [`Kafka ответила отказом, код ${code}.`, "ответ"];
};
const fail = (code, conn) => {
  const [say, kind] = why(code, conn);
  return new FlowError(say, kind, kind === "подождать" ? { after: 3 } : {});
};
const b64 = (b) => btoa(String.fromCharCode(...b));
const un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function talk(ctx, host, port) {
  const { conn } = ctx;
  const s = await stream(ctx.connect, { host, port, secure: conn.guard !== GUARD[1], wait: ctx.wait });
  let n = 0;
  const ask = async (api, version, body) => {
    const id = ++n;
    s.write(blob(join(i16(api), i16(version), i32(id), str("process-constructor"), body)));
    const size = new Reader(await s.read(4)).i32();
    if (size < 4 || size > 128 * 1024 * 1024) throw new FlowError(`На «${host}:${port}» отвечает не Kafka, или порт с другой защитой.`, "адрес");
    const r = new Reader(await s.read(size));
    if (r.i32() !== id) throw new FlowError("Kafka ответила неожиданно.", "ответ");
    return r;
  };
  const closed = (e) => {
    throw e.cut ? new FlowError(`«${host}:${port}» сразу закрыл связь. Скорее всего, не совпала защита или вход. Проверьте порт, «Защита» и «Вход».`, "вход") : e;
  };
  const token = async (b) => {
    const r = await ask(36, 0, blob(bytesOf(b)));
    const bad = r.i16();
    gets(r);
    if (bad) throw new FlowError("Kafka не приняла логин или пароль.", "вход");
    return utf(r.take(Math.max(0, r.i32())));
  };
  try {
    if (conn.sign !== SIGN[0]) {
      const { login = "", secret = "", sign } = conn;
      if (!login.trim() || !secret) throw new FlowError("Впишите логин и пароль или выберите вход «без пароля».", "вход");
      const hello = await ask(17, 1, str(sign)).catch(closed);
      if (hello.i16()) throw new FlowError(`Сервер не знает вход «${sign}». Он принимает: ${getArr(hello, gets).join(", ")}.`, "вход");
      if (sign === "PLAIN") await token(`\0${login}\0${secret}`).catch(closed);
      else {
        // SCRAM: пароль по сети не идёт, а сервер в ответ доказывает, что тоже его знает
        const hash = sign.replace("SCRAM-", "");
        const mine = ctx.nonce?.() ?? b64(crypto.getRandomValues(new Uint8Array(18)));
        const first = `n=${login.trim().replaceAll("=", "=3D").replaceAll(",", "=2C")},r=${mine}`;
        const got = await token(`n,,${first}`).catch(closed);
        const p = Object.fromEntries(got.split(",").map((x) => [x[0], x.slice(2)]));
        if (!p.r?.startsWith(mine) || !(p.i >= 4096)) throw new FlowError("Сервер неправильно начал проверку пароля. Вход остановлен.", "вход");
        const salted = await crypto.subtle.importKey("raw", bytesOf(secret.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]).then((k) => crypto.subtle.deriveBits({ name: "PBKDF2", hash, salt: un64(p.s), iterations: Number(p.i) }, k, Number(hash.slice(4))));
        const mac = async (key, text) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash }, false, ["sign"]), bytesOf(text)));
        const key = await mac(salted, "Client Key");
        const last = `c=biws,r=${p.r}`;
        const all = `${first},${got},${last}`;
        const sign_ = await mac(await crypto.subtle.digest(hash, key), all);
        const fin = await token(`${last},p=${b64(key.map((x, i) => x ^ sign_[i]))}`).catch(closed);
        if (fin !== `v=${b64(await mac(await mac(salted, "Server Key"), all))}`) throw new FlowError("Сервер не доказал, что он настоящий. Вход остановлен.", "вход");
      }
    }
  } catch (e) {
    s.close();
    throw e;
  }
  return { ask, closed, close: s.close };
}

// Подключение ко всей Kafka: спрашиваем любой из серверов, где лежат разделы топика, дальше идём к их хозяевам.
async function using(ctx, f) {
  const { conn } = ctx;
  const topic = conn.topic.trim();
  const list = conn.servers.split(/[\s,;]+/).filter(Boolean).map((x) => {
    const m = x.replace(/^\w+:\/\//, "").match(/^\[?([^\]]+?)\]?(?::(\d+))?$/);
    return [m[1], Number(m[2] ?? 9092)];
  });
  const links = new Map();
  const to = async (host, port) => {
    const id = `${host}:${port}`;
    if (!links.has(id)) links.set(id, await talk(ctx, host, port));
    return links.get(id);
  };
  try {
    let first, last;
    for (const [h, p] of list) {
      try {
        first = await to(h, p);
        break;
      } catch (e) {
        last = e;
        if (e.code === "вход" || e.code === "сертификат") break;
      }
    }
    if (!first) throw last ?? new FlowError("Впишите адрес сервера.", "адрес");
    const r = await first.ask(3, 4, join(arr([topic], str), i8(0))).catch(first.closed); // 0: опечатка в имени не создаст новый топик
    r.i32();
    const hosts = new Map(getArr(r, () => {
      const id = r.i32(), host = gets(r), port = r.i32();
      gets(r);
      return [id, [host, port]];
    }));
    gets(r);
    r.i32();
    const [t] = getArr(r, () => {
      const bad = r.i16();
      gets(r);
      r.i8();
      return { bad, parts: getArr(r, () => {
        const part = { bad: r.i16(), id: r.i32(), leader: r.i32() };
        getArr(r, () => r.i32());
        getArr(r, () => r.i32());
        return part;
      }) };
    });
    if (t.bad) throw fail(t.bad, conn);
    const parts = t.parts.sort((a, b) => a.id - b.id);
    const lead = async (p) => {
      if (!hosts.has(p.leader)) throw fail(5, conn);
      const [h, port] = hosts.get(p.leader);
      try {
        return await to(h, port);
      } catch (e) {
        throw e.code === "адрес" || e.code === "связь" ? new FlowError(`${e.message} Этот адрес назвала сама Kafka. Он должен открываться с вашего компьютера: спросите администратора про advertised.listeners.`, e.code) : e;
      }
    };
    const offsets = async (time) => {
      const out = new Map();
      for (const p of parts) {
        const r2 = await (await lead(p)).ask(2, 2, join(i32(-1), i8(1), arr([p], () => join(str(topic), arr([p], () => join(i32(p.id), i64(time)))))));
        r2.i32();
        r2.i32();
        gets(r2);
        r2.i32();
        r2.i32();
        const bad = r2.i16();
        if (bad) throw fail(bad, conn);
        r2.i64();
        out.set(p.id, r2.i64());
      }
      return out;
    };
    // Читает раздел с места from, не больше max событий. next: место после последнего взятого
    const read = async (p, from, max) => {
      const c = await lead(p);
      const list = [];
      let next = from;
      for (;;) {
        const r3 = await c.ask(1, 4, join(i32(-1), i32(500), i32(1), i32(8 << 20), i8(1), i32(1), str(topic), i32(1), i32(p.id), i64(next), i32(4 << 20)));
        r3.i32();
        r3.i32();
        gets(r3);
        r3.i32();
        r3.i32();
        const bad = r3.i16();
        r3.i64();
        const end = r3.i64(); // дальше идут события незаконченных транзакций, их ждём
        const dropped = getArr(r3, () => ({ maker: r3.i64(), first: r3.i64() }));
        if (bad) throw fail(bad, conn);
        const got = unpile(r3.take(Math.max(0, r3.i32())), next, dropped, ctx.zlib);
        const stuck = got.next === next;
        for (const x of got.list) {
          if (list.length >= max) return { list, next: list.at(-1).offset + 1n, more: true };
          list.push(x);
        }
        next = got.next;
        if (stuck || next >= end) return { list, next, more: next < end };
        if (list.length >= max) return { list, next, more: true };
      }
    };
    return await f({ topic, parts, lead, offsets, read });
  } finally {
    for (const c of links.values()) c.close();
  }
}

// Confluent кладёт перед событием пять служебных байтов, а само событие часто не в JSON
const textOf = (v) => (v[0] === 0 && v.length > 5 ? (v[5] === 123 || v[5] === 91 ? { text: utf(v.subarray(5)) } : { text: "", bad: "событие в виде Avro или Protobuf, пока читаю только JSON" }) : { text: utf(v) });

export function take(ctx, { state, limit = 50, now = Date.now(), keep } = {}) {
  const schema = schemaOf(ctx.conn);
  return using(ctx, async (k) => {
    // Другой топик или другие серверы: старые места там ничего не значат
    const same = state?.topic === k.topic;
    const pos = new Map(same ? Object.entries(state.at).map(([p, o]) => [Number(p), BigInt(o)]) : []);
    const save = (more) => ({ topic: k.topic, at: Object.fromEntries([...pos].map(([p, o]) => [p, String(o)])), seen: [], ...more });
    if (!same && ctx.conn.start !== "всё, что есть") {
      for (const [p, o] of await k.offsets(-1)) pos.set(p, o);
      const out = { items: [], broken: [], skipped: 0, repeats: 0, more: false, state: save(), say: "Запомнил место в топике. Дальше буду брать только новые события." };
      await keep?.(out);
      return out;
    }
    const earliest = await k.offsets(-2), latest = await k.offsets(-1);
    let lost = 0n, reset = false;
    for (const p of k.parts) {
      const low = earliest.get(p.id), have = pos.get(p.id);
      if (have === undefined) pos.set(p.id, low); // раздел новый, читаем его с начала
      else if (have < low) {
        lost += low - have;
        pos.set(p.id, low);
      } else if (have > latest.get(p.id)) {
        reset = true;
        pos.set(p.id, low); // топик создали заново
      }
    }
    // Начинаем каждый раз с другого раздела, чтобы один большой не заслонил остальные
    const turn = (state?.turn ?? 0) % k.parts.length;
    const raws = [];
    let more = false;
    const order = [...k.parts.slice(turn), ...k.parts.slice(0, turn)].filter((p) => pos.get(p.id) < latest.get(p.id));
    for (const [i, p] of order.entries()) {
      const room = limit - raws.length;
      if (room <= 0) {
        more = true;
        break;
      }
      const got = await k.read(p, pos.get(p.id), Math.ceil(room / (order.length - i)));
      more ||= got.more;
      pos.set(p.id, got.next);
      for (const x of got.list) if (x.value) raws.push({ ...textOf(x.value), id: `${k.topic}/${p.id}/${x.offset}`, date: x.date, from: k.topic });
    }
    raws.sort((a, b) => a.date - b.date);
    const s = sift(schema, raws, { state: same ? state : null, zone: ctx.zone, now });
    const out = {
      items: s.items, broken: s.broken, skipped: s.skipped, repeats: s.repeats, more, state: save({ seen: s.seen, turn: turn + 1 }),
      say: [lost > 0n && `Kafka уже удалила по сроку хранения событий: до ${lost}. Их не вернуть. Запускайте чаще.`, reset && "Топик создали заново, читаю его с начала."].filter(Boolean).join(" "),
    };
    await keep?.(out);
    return out;
  });
}
// Последние события для таблицы полей. Ничьё место в топике не сдвигается.
export const samples = (ctx, n = 5) => using(ctx, async (k) => {
  const low = await k.offsets(-2), high = await k.offsets(-1);
  const out = [];
  for (const p of k.parts) {
    const from = high.get(p.id) - BigInt(n) > low.get(p.id) ? high.get(p.id) - BigInt(n) : low.get(p.id);
    if (from < high.get(p.id)) out.push(...(await k.read(p, from, n * 2)).list);
  }
  const texts = out.filter((x) => x.value).sort((a, b) => b.date - a.date).slice(0, n).map((x) => textOf(x.value));
  if (texts.length && texts.every((t) => t.bad)) throw new FlowError(`Последнее в топике: ${texts[0].bad}.`, "ответ");
  return texts.flatMap((t) => {
    try {
      return [readJson(t.text)];
    } catch {
      return [];
    }
  });
});

const guard = (conn) => (conn.guard === GUARD[1] && conn.sign === "PLAIN" && !conn.servers.split(/[\s,;]+/).filter(Boolean).every((s) => near(s.replace(/:\d+$/, ""))) ? " Осторожно: пароль идёт без шифрования. Годится только внутри рабочей сети или VPN." : "");
export const checkIn = checked(async (ctx) => {
  schemaOf(ctx.conn);
  return using(ctx, async (k) => {
    const low = await k.offsets(-2), high = await k.offsets(-1);
    const n = k.parts.reduce((s, p) => s + high.get(p.id) - low.get(p.id), 0n);
    if (n) await k.read(k.parts.find((p) => high.get(p.id) > low.get(p.id)), low.get(k.parts.find((p) => high.get(p.id) > low.get(p.id)).id), 1); // право читать видно только на чтении
    return { say: `Топик «${k.topic}» на связи, событий в нём: ${n ? `около ${n}` : "пока нет"}. Проверка ничего не изменила.${guard(ctx.conn)}` };
  });
});
export const checkOut = checked(async (ctx) => {
  schemaOf(ctx.conn);
  return using(ctx, async (k) => {
    for (const p of k.parts) await k.lead(p);
    return { say: `Топик «${k.topic}» на связи. Есть ли право писать, станет видно при первой отправке.${guard(ctx.conn)}` };
  });
});
const whereOf = (conn) => [conn.servers.trim(), conn.topic.trim()];
export const prepare = (a) => pack({ ...a, title: a.title || a.conn.topic.trim(), kind: "kafka", where: whereOf(a.conn) });
export const send = (ctx, p, how) => sendOnce(ctx, p, how, whereOf(ctx.conn), (part, _, id) => using(ctx, async (k) => {
  const to = k.parts[murmur2(bytesOf(part.key || seal(id))) % k.parts.length];
  const c = await k.lead(to);
  let r;
  try {
    r = await c.ask(0, 3, join(str(null), i16(-1), i32(15_000), arr([to], () => join(str(k.topic), arr([to], () => join(i32(to.id), blob(pile({ key: part.key, value: part.text, id, now: ctx.now?.() ?? Date.now() }))))))));
  } catch (e) {
    throw new FlowError(e.message, "неизвестно");
  }
  r.i32();
  gets(r);
  r.i32();
  r.i32();
  const bad = r.i16();
  if (bad) throw fail(bad, ctx.conn);
}));
