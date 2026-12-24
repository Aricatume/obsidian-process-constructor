// Разговор с настоящим сервером на ленту и обратно. Записать заново: node test/шины-записать.mjs (нужны свои Kafka и RabbitMQ).
// При проверке лента сверяет и то, что отправляем мы: изменился хоть байт запроса, тест скажет.
import assert from "node:assert/strict";
const hex = (b) => Buffer.from(b).toString("base64");

export const record = (dial, tape) => async (at) => {
  const s = await dial(at);
  const talk = [];
  tape.push(talk);
  const put = (who, b) => (talk.at(-1)?.[0] === who ? (talk.at(-1)[1] = Buffer.concat([talk.at(-1)[1], b])) : talk.push([who, Buffer.from(b)]));
  return { write: (b) => (put("я", b), s.write(b)), onData: (f) => s.onData((b) => (put("он", b), f(b))), onClose: s.onClose, close: s.close };
};
export const pack = (tape) => tape.map((t) => t.map(([who, b]) => [who, hex(b)]));

// step режет ответы на мелкие куски: так сеть и делает
export const replay = (tape, step = 7) => {
  let n = 0;
  return async () => {
    const talk = tape[n++].map(([who, b]) => [who, Buffer.from(b, "base64")]);
    let data = () => {}, sent = Buffer.alloc(0), at = 0, over = false;
    const go = () => {
      while (at < talk.length && !over) {
        const [who, b] = talk[at];
        if (who === "я") {
          if (sent.length < b.length) return;
          assert.deepEqual(sent.subarray(0, b.length), b, "запрос изменился");
          sent = sent.subarray(b.length);
        } else for (let i = 0; i < b.length; i += step) data(new Uint8Array(b.subarray(i, i + step)));
        at++;
      }
    };
    return { write: (b) => ((sent = Buffer.concat([sent, b])), queueMicrotask(go)), onData: (f) => ((data = f), go()), onClose: () => {}, close: () => (over = true) };
  };
};

export const SCHEMA = "| поле | вид | в событии |\n|---|---|---|\n| тип | всегда: order | type |\n| номер | текст; ключ | id |\n| сумма | число | total |\n| когда | время | at |";
export const ZONE = "Asia/Ho_Chi_Minh";
export const NOW = Date.parse("2026-12-23T18:00:00Z");
export const memory = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => void m.set(k, structuredClone(v)) };
};
export const line = (n) => `номер: ${n}\nсумма: 5\nкогда: 24.12.2026 01:10`;
// Одни и те же шаги для записи и для проверки. connect(имя) даёт соединение
export async function scenes({ K, R, zlib, connect, wait = 3000 }) {
  const out = {};
  const kc = { servers: "127.0.0.1:9094", guard: K.GUARD[1], sign: "SCRAM-SHA-256", login: "ivan", secret: "secret-1", schema: SCHEMA, start: "всё, что есть" };
  const k = (name, topic, more) => ({ connect: connect(name), zlib, zone: ZONE, wait, nonce: () => "проверка".length + "abcdef", now: () => NOW, conn: { ...kc, topic, ...more } });
  const rc = { host: "127.0.0.1", guard: R.GUARD[1], port: "", vhost: "", login: "ivan", secret: "secret-1", queue: "mine", exchange: "", route: "mine", schema: SCHEMA };
  const r = (name, more) => ({ connect: connect(name), zone: ZONE, wait, conn: { ...rc, ...more } });
  const say = (e) => `${e.code}: ${e.message}`;
  const sent = memory();

  out["kafka отменённые транзакции"] = (await K.take(k("k1", "tx"), {})).items.map((x) => x.values.номер);
  const mix = await K.take(k("k2", "orders"), { now: NOW });
  out["kafka разные события"] = { взято: mix.items.map((x) => x.values), плохие: mix.broken.map((x) => x.why), чужие: mix.skipped, повторы: mix.repeats };
  out["kafka второй раз"] = (await K.take(k("k3", "orders"), { state: mix.state })).items;
  out["kafka сжатие"] = {};
  for (const z of ["none", "gzip", "snappy", "lz4", "zstd"]) out["kafka сжатие"][z] = (await K.take(k(`k4-${z}`, `z-${z}`), {})).items.map((x) => [x.values.номер, x.values.сумма]);
  const p = K.prepare({ conn: k("", "out").conn, text: line(77), key: "k", zone: ZONE });
  out["kafka отправка"] = [(await K.send(k("k5", "out"), p, { sent })).say, (await K.send(k("k5-нет", "out"), p, { sent })).repeat];
  out["kafka дошло"] = (await K.take(k("k6", "out"), {})).items.map((x) => x.values);
  out["kafka пароль"] = (await K.checkIn(k("k7", "orders", { secret: "нет" }))).say;
  out["kafka нет топика"] = (await K.checkIn(k("k8", "netu"))).say;

  out["rabbit отправка"] = (await R.send(r("r1"), R.prepare({ conn: rc, text: [1, 2, 3].map(line).join("\n---\n"), key: "r", zone: ZONE }), { sent })).say;
  const lost = r("r2", { exchange: "amq.topic", route: "nobody" });
  out["rabbit никому"] = await R.send(lost, R.prepare({ conn: lost.conn, text: line(1), key: "r2", zone: ZONE }), { sent }).catch(say);
  out["rabbit диск полон"] = await R.take(r("r3"), { limit: 2, keep: async () => { throw new Error("диск полон"); } }).catch((e) => e.message);
  let state;
  const keep = async (o) => (state = o.state);
  const first = await R.take(r("r4"), { limit: 2, keep });
  const rest = await R.take(r("r5"), { state, keep });
  out["rabbit забрал"] = [first.items.map((x) => x.values.номер), first.more, rest.items.map((x) => x.values.номер), rest.more];
  out["rabbit проверки"] = [(await R.checkIn(r("r6"))).say, (await R.checkIn(r("r7", { secret: "x" }))).say, (await R.checkIn(r("r8", { queue: "nope" }))).say, (await R.checkIn(r("r9", { queue: "busy" }))).say, (await R.checkOut(r("r10", { exchange: "amq.topic" }))).say];
  return out;
}
