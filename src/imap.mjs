import { latin } from "./mime.mjs";
// Разговор с почтовым сервером по IMAP. Только чтение: папка открывается командой EXAMINE, письма берутся через BODY.PEEK,
// поэтому даже отметка «прочитано» не меняется. Соединение открывает вызывающий, здесь нет ни сокетов, ни Obsidian.
//   connect({ host, port }) -> { write(байты), onData(fn), onClose(fn), close() }
export class LinkError extends Error {
  constructor(say, code) {
    super(say);
    this.code = code; // адрес | сертификат | вход | связь | ответ | занято
  }
}
const bytesOf = (s) => new TextEncoder().encode(s);
export const base64 = (bytes) => btoa(latin(bytes));

const NET = [
  [/ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED/, "адрес", (h) => `Сервер «${h}» не найден. Проверьте адрес сервера и интернет.`],
  [/ECONNREFUSED/, "адрес", (h) => `«${h}» не принимает подключение на этом порту. Обычно для IMAP нужен порт 993.`],
  [/CERT|certificate|self.signed|ALTNAME/i, "сертификат", (h) => `Не получилось убедиться, что «${h}» настоящий: его сертификат неизвестен компьютеру. Пароль не отправлен. На рабочем сервере с этим поможет администратор.`],
  [/WRONG_VERSION|EPROTO|SSL|TLS/i, "адрес", (h) => `«${h}» отвечает без шифрования на этом порту. Нужен порт с шифрованием, обычно 993.`],
];
export function netError(e, host) {
  if (e instanceof LinkError) return e;
  const text = `${e?.code ?? ""} ${e?.message ?? ""}`;
  const [, code, say] = NET.find(([re]) => re.test(text)) ?? [, "связь", (h) => `Не получилось связаться с «${h}». Проверьте интернет и VPN.`];
  return new LinkError(say(host), code);
}

// ---------- разбор ответа ----------
// Ответ сервера это строка вперемежку с кусками байтов. Получаем вложенные списки: строка, байты, null или список.
export function parse(pieces) {
  let p = 0, i = 0;
  const text = () => (typeof pieces[p] === "string" ? pieces[p] : null);
  const list = (inner) => {
    const out = [];
    for (;;) {
      if (p >= pieces.length) return out;
      const s = text();
      if (s === null) {
        out.push(pieces[p++]);
        i = 0;
        continue;
      }
      if (i >= s.length) {
        p++;
        i = 0;
        continue;
      }
      const c = s[i];
      if (c === " ") i++;
      else if (c === "(") {
        i++;
        out.push(list(true));
      } else if (c === ")") {
        i++;
        if (inner) return out;
      } else if (c === '"') {
        let v = "";
        for (i++; i < s.length && s[i] !== '"'; i++) v += s[i] === "\\" ? s[++i] ?? "" : s[i];
        i++;
        out.push(v);
      } else {
        const from = i;
        let deep = 0; // BODY[HEADER.FIELDS (FROM TO)] это одно слово
        while (i < s.length && (deep || !/[ ()]/.test(s[i]))) {
          if (s[i] === "[") deep++;
          if (s[i] === "]") deep = Math.max(0, deep - 1);
          i++;
        }
        const w = s.slice(from, i);
        out.push(/^NIL$/i.test(w) ? null : w);
      }
    }
  };
  return list(false);
}

const LITERAL = /\{(\d+)\}$/;
const MAX = 60 * 1024 * 1024;

export async function openImap(connect, { host, port = 993, wait = 30_000 }) {
  let sock;
  let dead = null;
  let timer;
  let poke = () => {};
  let buf = new Uint8Array(1 << 16);
  let from = 0, to = 0, seen = 0;
  const fail = (e) => {
    dead ??= e;
    poke();
  };
  const add = (chunk) => {
    if (to + chunk.length > buf.length) {
      const next = to - from + chunk.length > buf.length ? new Uint8Array((to - from + chunk.length) * 2) : buf;
      next.set(buf.subarray(from, to));
      seen -= from;
      to -= from;
      from = 0;
      buf = next;
    }
    buf.set(chunk, to);
    to += chunk.length;
    poke();
  };
  const slow = () => new LinkError(`«${host}» слишком долго молчит. Попробуйте ещё раз, проверьте интернет и VPN.`, "связь");
  const more = () => {
    if (dead) return Promise.reject(dead);
    return new Promise((ok, no) => {
      timer = setTimeout(() => (fail(slow())), wait);
      poke = () => {
        clearTimeout(timer);
        poke = () => {};
        dead ? no(dead) : ok();
      };
    });
  };
  const line = async () => {
    seen = Math.max(seen, from);
    for (;;) {
      const at = buf.subarray(seen, to).indexOf(10);
      if (at >= 0) {
        const s = latin(buf.subarray(from, seen + at)).replace(/\r$/, "");
        from = seen = seen + at + 1;
        return s;
      }
      seen = to;
      if (to - from > MAX) throw new LinkError("Сервер прислал непонятный ответ.", "ответ");
      await more();
    }
  };
  const take = async (n) => {
    if (n > MAX) throw new LinkError("Письмо слишком большое.", "ответ");
    while (to - from < n) await more();
    const out = buf.slice(from, from + n);
    from = seen = from + n;
    return out;
  };
  const answer = async () => {
    const pieces = [];
    for (;;) {
      const s = await line();
      const m = s.match(LITERAL);
      if (!m) {
        pieces.push(s);
        return pieces;
      }
      pieces.push(s.slice(0, m.index), await take(Number(m[1])));
    }
  };

  let n = 0;
  // Возвращает { ok, text, lines }. secret: ответы на «+», например имя и пароль.
  const run = async (command, secret = []) => {
    const tag = `A${++n}`;
    sock.write(bytesOf(`${tag} ${command}\r\n`));
    const lines = [];
    let bye = "";
    for (;;) {
      let got;
      try {
        got = await answer();
      } catch (e) {
        throw bye && e.code === "связь" ? new LinkError(`Сервер закончил разговор: ${bye}`, "связь") : e;
      }
      const s = got[0];
      if (s.startsWith("+")) {
        sock.write(bytesOf(`${secret.shift() ?? "*"}\r\n`));
        continue;
      }
      const m = s.match(new RegExp(`^${tag} (OK|NO|BAD)\\b ?(.*)$`, "i"));
      if (m) return { ok: m[1].toUpperCase() === "OK", text: m[2], lines };
      if (/^\* BYE/i.test(s)) bye = s.slice(6).trim().slice(0, 200);
      if (s.startsWith("* ")) lines.push([s.slice(2), ...got.slice(1)]);
    }
  };

  try {
    let gone = false;
    let late;
    const opening = Promise.resolve(connect({ host, port }));
    opening.then((s) => gone && s.close(), () => {});
    sock = await Promise.race([opening, new Promise((_, no) => (late = setTimeout(() => ((gone = true), no(slow())), wait)))]).finally(() => clearTimeout(late));
    sock.onData(add);
    sock.onClose((e) => fail(e ? netError(e, host) : new LinkError(`«${host}» оборвал связь. Попробуйте ещё раз.`, "связь")));
    const hello = await line();
    if (!/^\* (OK|PREAUTH)/i.test(hello)) throw new LinkError(/^\* BYE/i.test(hello) ? `Сервер не пускает: ${hello.slice(6).trim().slice(0, 200)}` : `На «${host}» отвечает не почтовый сервер IMAP. Проверьте адрес и порт.`, /^\* BYE/i.test(hello) ? "занято" : "адрес");
  } catch (e) {
    sock?.close();
    throw netError(e, host);
  }
  return {
    run,
    async close() {
      try {
        if (!dead) await run("LOGOUT");
      } catch { /* сервер вправе закрыть связь первым */ }
      dead ??= new LinkError("Соединение закрыто.", "связь");
      sock.close();
    },
  };
}

// Имена папок кроме латиницы в IMAP пишутся своим видом base64.
export const folderIn = (name) => name.replace(/&/g, "&-").replace(/[^\x20-\x7e]+/g, (s) => {
  const b = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    b[2 * i] = s.charCodeAt(i) >> 8;
    b[2 * i + 1] = s.charCodeAt(i) & 255;
  }
  return `&${base64(b).replace(/=+$/, "").replace(/\//g, ",")}-`;
});
export const folderOut = (name) => name.replace(/&([^-]*)-/g, (all, s) => {
  if (!s) return "&";
  try {
    const b = atob(s.replace(/,/g, "/"));
    let out = "";
    for (let i = 0; i + 1 < b.length; i += 2) out += String.fromCharCode((b.charCodeAt(i) << 8) | b.charCodeAt(i + 1));
    return out;
  } catch {
    return all;
  }
});
export const quoted = (s) => {
  if (/[\r\n\0]/.test(s)) throw new LinkError("В имени или пароле есть перенос строки. Скопируйте ещё раз, без него.", "вход");
  return `"${s.replace(/[\\"]/g, "\\$&")}"`;
};
