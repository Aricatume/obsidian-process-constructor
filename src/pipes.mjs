// Сеть для подключений с событиями. Модули Node передаёт вызывающий: require("tls"), require("net"), require("https"), require("http").
// Сертификат проверяется всегда, к встроенным центрам добавлены системные: на рабочих компьютерах без них никак.
import { FlowError, netError } from "./flow.mjs";

const trust = (tls) => {
  try {
    return { ca: [...tls.getCACertificates("default"), ...tls.getCACertificates("system")] };
  } catch {
    return {}; // в старых версиях такого списка нет, хватит встроенных
  }
};
// Соединение для шины: { host, port, secure } -> { write, onData, onClose, close }
export const dial = ({ tls, net }) => ({ host, port, secure }) => new Promise((ok, no) => {
  const s = secure ? tls.connect({ host, port, servername: /^[\d.]+$|:/.test(host) ? undefined : host, ...trust(tls) }) : net.connect({ host, port });
  const early = [];
  let data = (b) => void early.push(b), closed = () => {}, last = null;
  s.once(secure ? "secureConnect" : "connect", () => ok({
    write: (b) => void s.write(b),
    onData: (f) => {
      data = f;
      for (const b of early.splice(0)) f(b);
    },
    onClose: (f) => (closed = f),
    close: () => s.destroy(),
  }));
  s.on("data", (b) => data(b));
  s.on("error", (e) => no((last = e)));
  s.on("close", () => (no(last ?? new Error("closed")), closed(last)));
});

// Один запрос. Переадресацию не выполняет: иначе ключ уедет на чужой сервер. began: запрос успел уйти, значит мог сработать.
const MAX = 20 * 1024 * 1024;
export const web = ({ http, https, tls }) => ({ url, method = "GET", headers = {}, body, wait = 30_000 }) => new Promise((ok, no) => {
  const u = new URL(url);
  const safe = u.protocol === "https:";
  let began = false, over = false;
  const fail = (e) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    req?.destroy();
    no(Object.assign(netError(e, u.host), { began }));
  };
  const bytes = body === undefined ? null : new TextEncoder().encode(body);
  let req;
  const timer = setTimeout(() => fail(new FlowError(`«${u.host}» слишком долго молчит. Попробуйте ещё раз, проверьте интернет и VPN.`, "связь")), wait);
  try {
    req = (safe ? https : http).request(u, { method, agent: false, ...(safe && trust(tls)), headers: { ...headers, ...(bytes && { "Content-Length": bytes.length }) } }, (res) => {
      const parts = [];
      let size = 0;
      res.on("data", (b) => {
        parts.push(b);
        if ((size += b.length) > MAX) fail(new FlowError("Ответ сервера слишком большой, больше 20 МБ. Сузьте запрос.", "ответ"));
      });
      res.on("error", fail);
      res.on("aborted", () => fail(new Error("closed")));
      res.on("end", () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        const all = new Uint8Array(size);
        parts.reduce((at, b) => (all.set(b, at), at + b.length), 0);
        ok({ status: res.statusCode, headers: res.headers, text: new TextDecoder().decode(all) });
      });
    });
  } catch (e) {
    return fail(e.code === "ERR_INVALID_CHAR" || e.code === "ERR_INVALID_HTTP_TOKEN" ? new FlowError("В ключе или имени заголовка лишний знак. Скопируйте ещё раз, без пробелов и переносов.", "вход") : e);
  }
  req.on("socket", (s) => s.once(safe ? "secureConnect" : "connect", () => (began = true)));
  req.on("error", fail);
  req.end(bytes ?? undefined);
});

// Чтение по байтам поверх соединения, с ожиданием не дольше wait.
export async function stream(connect, { host, port, secure, wait = 20_000 }) {
  const slow = () => new FlowError(`«${host}» слишком долго молчит. Проверьте адрес, порт и VPN.`, "связь");
  let gone = false, late;
  const opening = Promise.resolve().then(() => connect({ host, port, secure }));
  opening.then((s) => gone && s.close(), () => {});
  let sock;
  try {
    sock = await Promise.race([opening, new Promise((_, no) => (late = setTimeout(() => ((gone = true), no(slow())), wait)))]);
  } catch (e) {
    throw netError(e, host);
  } finally {
    clearTimeout(late);
  }
  let buf = new Uint8Array(0), dead = null, poke = () => {};
  const chunks = [];
  let size = 0;
  sock.onData((b) => {
    chunks.push(b);
    size += b.length;
    poke();
  });
  sock.onClose((e) => {
    dead ??= e ? netError(e, host) : new FlowError(`«${host}» оборвал связь.`, "связь", { cut: true });
    poke();
  });
  return {
    write: (b) => {
      if (dead) throw dead;
      sock.write(b);
    },
    async read(n) {
      while (buf.length + size < n) {
        if (dead) throw dead;
        await new Promise((ok, no) => {
          const t = setTimeout(() => no((dead ??= slow())), wait);
          poke = () => (clearTimeout(t), ok());
        });
        poke = () => {};
      }
      if (size && buf.length < n) {
        const all = new Uint8Array(buf.length + size);
        all.set(buf);
        chunks.splice(0).reduce((at, b) => (all.set(b, at), at + b.length), buf.length);
        buf = all;
        size = 0;
      }
      const out = buf.subarray(0, n);
      buf = buf.subarray(n);
      return out;
    },
    close: () => sock.close(),
  };
}

// ---------- байты ----------
const enc = new TextEncoder(), dec = new TextDecoder();
export const utf = (b) => dec.decode(b);
export const bytesOf = (s) => (typeof s === "string" ? enc.encode(s) : s);
export const join = (...list) => {
  const all = list.map(bytesOf);
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  all.reduce((at, b) => (out.set(b, at), at + b.length), 0);
  return out;
};
const num = (size, set) => (n) => {
  const b = new Uint8Array(size);
  new DataView(b.buffer)[set](0, n);
  return b;
};
export const i8 = num(1, "setUint8"), i16 = num(2, "setInt16"), u16 = num(2, "setUint16"), i32 = num(4, "setInt32"), u32 = num(4, "setUint32");
const big = num(8, "setBigInt64");
export const i64 = (n) => big(BigInt(n));
export class Reader {
  constructor(b) {
    this.b = b;
    this.at = 0;
    this.v = new DataView(b.buffer, b.byteOffset, b.length);
  }
  #n(size, get) {
    const x = this.v[get](this.at);
    this.at += size;
    return x;
  }
  i8 = () => this.#n(1, "getInt8");
  u8 = () => this.#n(1, "getUint8");
  i16 = () => this.#n(2, "getInt16");
  u16 = () => this.#n(2, "getUint16");
  i32 = () => this.#n(4, "getInt32");
  u32 = () => this.#n(4, "getUint32");
  i64 = () => this.#n(8, "getBigInt64");
  take(n) {
    if (n < 0 || this.at + n > this.b.length) throw new RangeError("ответ обрывается");
    return this.b.subarray(this.at, (this.at += n));
  }
  get left() {
    return this.b.length - this.at;
  }
}
