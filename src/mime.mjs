// Письмо изнутри: кодировки, заголовки, HTML, приглашения на встречи. Всё считает код, модель сюда не попадает.
// Байты в строку один к одному. TextDecoder("latin1") не годится: по стандарту это windows-1252, он портит байты 80-9F.
export const latin = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
};
const raw = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
export const str = (x) => (x == null ? "" : typeof x === "string" ? x : latin(x));

// Кодировка бывает не указана или указана неверно. Если текст не складывается, пробуем UTF-8, потом windows-1251.
export function decode(bytes, charset = "") {
  const name = charset.toLowerCase().replace(/^(cp|win)-?125/, "windows-125").trim();
  const read = (n) => {
    try {
      return new TextDecoder(n).decode(bytes);
    } catch {
      return null;
    }
  };
  const first = name && !/^(us-)?ascii$/.test(name) ? read(name) : null;
  const broken = (s) => s === null || s.slice(0, -1).includes("\ufffd"); // последний знак мог быть отрезан вместе с хвостом письма
  if (!broken(first)) return first.replace(/\ufffd$/, "");
  const utf = read("utf-8");
  return broken(utf) ? read("windows-1251") : utf.replace(/\ufffd$/, "");
}

export function unpack(bytes, encoding = "") {
  const e = encoding.toLowerCase();
  if (e === "base64") {
    const s = latin(bytes).replace(/[^A-Za-z0-9+/]/g, "");
    return raw(atob(s.slice(0, s.length - (s.length % 4 === 1 ? 1 : 0))));
  }
  if (e === "quoted-printable") {
    const s = latin(bytes).replace(/[ \t]+(?=\r?\n)/g, "").replace(/=\r?\n/g, "").replace(/=[0-9a-f]?$/i, "");
    return raw(s.replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))));
  }
  return bytes;
}

// «=?windows-1251?B?...?=» в теме и именах. Соседние куски склеиваются до раскодирования: буква бывает разрезана между ними.
export function words(value) {
  const s = str(value).replace(/\r?\n[ \t]+/g, " ");
  const out = s.replace(/(=\?[^?\s]+\?[bq]\?[^?]*\?=)(\s+(?==\?[^?\s]+\?[bq]\?[^?]*\?=))?/gi, "$1").replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=)+/gi, (run) => {
    const parts = [...run.matchAll(/=\?([^?\s*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi)].map(([, set, how, body]) => ({ set: set.toLowerCase(), bytes: how.toLowerCase() === "b" ? unpack(raw(body), "base64") : raw(body.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))) }));
    let text = "";
    for (let i = 0; i < parts.length; ) {
      const { set } = parts[i];
      const same = [];
      while (i < parts.length && parts[i].set === set) same.push(...parts[i++].bytes);
      text += decode(Uint8Array.from(same), set);
    }
    return raw8(text);
  });
  return unraw(out);
}
// Раскодированное прячем от повторного чтения как байтов: в одном заголовке бывают и куски, и голые байты.
const raw8 = (t) => `\u0001${encodeURIComponent(t)}\u0002`;
const unraw = (s) => s.split(/(\u0001[^\u0002]*\u0002)/).map((x) => (x[0] === "\u0001" ? decodeURIComponent(x.slice(1, -1)) : /[\x80-\xff]/.test(x) ? decode(raw(x)) : x)).join("").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

export function headers(bytes) {
  const out = {};
  for (const l of str(bytes).replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const m = l.match(/^([\w-]+):\s*(.*)$/);
    if (m) out[m[1].toLowerCase()] ??= m[2];
  }
  return out;
}

// Имя файла: обычное, кусками (filename*0*) или с кодировкой внутри (UTF-8''...).
export function param(list, name) {
  const map = new Map();
  for (let i = 0; i + 1 < (list?.length ?? 0); i += 2) map.set(str(list[i]).toLowerCase(), str(list[i + 1]));
  if (map.has(name)) return words(map.get(name));
  const pieces = map.has(`${name}*`) ? [[`${name}*`, map.get(`${name}*`)]] : [];
  for (let i = 0; !map.has(`${name}*`); i++) {
    const k = [`${name}*${i}*`, `${name}*${i}`].find((x) => map.has(x));
    if (!k) break;
    pieces.push([k, map.get(k)]);
  }
  if (!pieces.length) return "";
  let set = "";
  const bytes = pieces.flatMap(([k, v], i) => {
    if (!k.endsWith("*")) return [...raw(v)];
    const m = i === 0 && v.match(/^([^']*)'[^']*'(.*)$/s);
    if (m) [, set, v] = m;
    return [...raw(v.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))))];
  });
  return decode(Uint8Array.from(bytes), set).trim();
}

const NAMED = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…", copy: "©", reg: "®", trade: "™", bull: "•", middot: "·", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", bdquo: "„", euro: "€", deg: "°", times: "×", rarr: "→", larr: "←", zwnj: "", zwj: "", shy: "", ensp: " ", emsp: " ", thinsp: " " };
const entity = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (all, x) => {
  if (x[0] !== "#") return NAMED[x] ?? NAMED[x.toLowerCase()] ?? all;
  const n = /^#x/i.test(x) ? parseInt(x.slice(2), 16) : Number(x.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
});
export const tidy = (s) => s.replace(/\r\n?/g, "\n").replace(/[\u200b-\u200f\u2060\ufeff\u034f\u00ad]/g, "").replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

export function htmlText(html) {
  let s = html.replace(/<!--[\s\S]*?(-->|$)/g, "").replace(/<(script|style|head|title|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, " ");
  // Скрытый текст человек в письме не видит, значит и процессу он не нужен.
  s = s.replace(/<(div|span|p|td)\b[^>]*style\s*=\s*("[^"]*display\s*:\s*none[^"]*"|'[^']*display\s*:\s*none[^']*')[^>]*>(?:(?!<\1\b)[\s\S])*?<\/\1\s*>/gi, " ");
  s = s.replace(/\s+/g, " ");
  s = s.replace(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, a, b, inner) => {
    const url = entity(a ?? b).trim();
    const label = entity(inner.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    return /^https?:\/\//i.test(url) && url.length <= 200 && label && !label.includes(url.replace(/^https?:\/\//i, "").replace(/\/$/, "")) ? `${inner} (${url.replace(/&/g, "&amp;")})` : inner;
  });
  // \u0003 новая строка, \u0004 новый абзац. Подряд они сливаются в одно, иначе вёрстка превращается в дыры.
  s = s.replace(/<li\b[^>]*>/gi, "\u0003- ").replace(/<\/t[dh]\s*>\s*(?=<t[dh]\b)/gi, " | ").replace(/<br\b[^>]*>/gi, "\n").replace(/<\/?(p|h[1-6]|blockquote|pre|table)\b[^>]*>|<hr\b[^>]*>/gi, "\u0004").replace(/<\/?(div|tr|ul|ol|li|section|article|header|footer)\b[^>]*>/gi, "\u0003");
  s = s.replace(/<\/?[a-z!][^>]*>/gi, "").replace(/\s*[\u0003\u0004][\s\u0003\u0004]*/g, (x) => (x.includes("\u0004") ? "\n\n" : "\n"));
  return tidy(entity(s)).replace(/^[| ]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- приглашения ----------
const offset = (zone, at) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
};
const known = (zone) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en-US", { timeZone: zone }));
  } catch {
    return false;
  }
};
const plain = (s) => (s ?? "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

export function events(ics) {
  const lines = ics.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n").map((l) => {
    const m = l.match(/^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^;:"]*)(?:,"[^"]*")*)*):(.*)$/);
    return m && { name: m[1].toUpperCase(), more: Object.fromEntries([...m[2].matchAll(/;([\w-]+)=("[^"]*"|[^;:]*)/g)].map((x) => [x[1].toUpperCase(), x[2].replace(/^"|"$/g, "")])), value: m[3] };
  }).filter(Boolean);
  const method = lines.find((l) => l.name === "METHOD")?.value.toUpperCase() ?? "";
  // Свои названия поясов (их пишет Outlook) понимаем, если в самом письме указан один сдвиг без летнего времени.
  const shifts = new Map();
  let zone = "";
  for (const l of lines) {
    if (l.name === "BEGIN" && l.value === "VTIMEZONE") zone = "";
    if (l.name === "TZID") shifts.set((zone = l.value), new Set());
    if (l.name === "TZOFFSETTO" && zone) shifts.get(zone).add(l.value);
  }
  const moment = (l) => {
    if (!l) return null;
    const m = l.value.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/);
    if (!m) return null;
    const day = `${m[1]}-${m[2]}-${m[3]}`;
    if (!m[4]) return { day };
    const wall = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
    if (m[7]) return { at: wall };
    const id = l.more.TZID ?? "";
    if (id && known(id)) {
      const first = wall - offset(id, wall);
      return { at: wall - offset(id, first) };
    }
    const own = [...(shifts.get(id) ?? [])];
    const s = own.length === 1 && own[0].match(/^([+-])(\d\d)(\d\d)/);
    if (s) return { at: wall - (s[1] === "-" ? -1 : 1) * (s[2] * 60 + +s[3]) * 60_000 };
    return { wall: `${day} ${m[4]}:${m[5]}`, zone: id };
  };
  const out = [];
  let cur = null;
  let deep = 0;
  for (const l of lines) {
    if (l.name === "BEGIN" && l.value === "VEVENT") cur = {};
    else if (l.name === "BEGIN" && cur) deep++; // напоминание внутри встречи
    else if (l.name === "END" && deep) deep--;
    else if (l.name === "END" && l.value === "VEVENT" && cur) {
      const who = (x) => x && (x.more.CN || x.value.replace(/^mailto:/i, ""));
      const v = (k) => plain(cur[k]?.value);
      const start = moment(cur.DTSTART);
      if (start) out.push({ id: [v("UID"), v("RECURRENCE-ID")].filter(Boolean).join(" "), title: v("SUMMARY") || "без названия", start, end: moment(cur.DTEND), where: v("LOCATION"), host: who(cur.ORGANIZER) ?? "", repeats: Boolean(cur.RRULE), off: method === "CANCEL" || v("STATUS").toUpperCase() === "CANCELLED", reply: method === "REPLY" });
      cur = null;
    } else if (cur && !deep) cur[l.name] ??= l;
  }
  return out;
}

export function eventText(e, zone) {
  const show = (m, more) => new Intl.DateTimeFormat("ru-RU", { timeZone: zone, ...more }).format(m);
  const date = { day: "2-digit", month: "2-digit", year: "numeric", weekday: "short" };
  const clock = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  const say = (m) => (m.day ? `${m.day.split("-").reverse().join(".")}, весь день` : m.at !== undefined ? `${show(m.at, date)}, ${show(m.at, clock)}` : `${m.wall}${m.zone ? ` по времени «${m.zone}»` : ""}`);
  const same = e.end?.at !== undefined && e.start.at !== undefined && show(e.end.at, date) === show(e.start.at, date);
  const till = e.end?.at !== undefined && e.start.at !== undefined ? `–${same ? show(e.end.at, clock) : say(e.end)}` : "";
  return [`${e.off ? "Встреча отменена" : e.reply ? "Ответ на приглашение" : "Встреча"}: ${e.title}`, `Когда: ${say(e.start)}${till}${e.start.at !== undefined ? ` (${zone})` : ""}${e.repeats ? ", повторяется" : ""}`, e.where && `Где: ${e.where}`, e.host && `Организатор: ${e.host}`].filter(Boolean).join("\n");
}
