// Схема события: какие поля в нём есть, какого они вида и где лежат. Живёт таблицей в подключении, её правит человек.
//   | поле | вид | в событии |
// Код по этой таблице читает событие из одного подключения и собирает для другого. Модель здесь не участвует.
// Значения внутри процесса всегда строки в привычном виде: «12,5», «31.12.2026 14:05», «да». Список это массив таких строк.
export const EVENT_KINDS = {
  текст: "любой текст или номер",
  число: "число",
  "да/нет": "да или нет",
  дата: "день вида 31.12.2026",
  время: "день и время вида 31.12.2026 14:05",
  "один из": "выбор из готового списка, можно с кодами: новый = 1, оплачен = 2",
  всегда: "одно и то же значение: чужие события с другим значением пропускаем, в свои подставляем",
};
const low = (s) => String(s).toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ").trim();
const HERE = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const MAX = 1_000_000;

// ---------- схема ----------
export function parseSchema(md) {
  const errors = [];
  const rows = String(md ?? "").split("\n").filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((x) => x.replaceAll("\\|", "|").trim())).slice(2).filter((r) => r[0]);
  const fields = rows.map(([name, kind = "", at = ""]) => {
    const [head, ...more] = kind.split(";").map((x) => x.trim());
    const [, base, rest = ""] = head.match(/^([^:]*?)\s*(?::\s*(.*))?$/s);
    const f = { name, kind: low(base) || "текст", path: (at || name).split("."), list: false, empty: false, key: false, as: "", codes: null };
    const say = (why) => errors.push(`Поле «${name}»: ${why}`);
    if (f.kind === "один из") {
      f.codes = new Map(rest.split(",").map((x) => x.trim()).filter(Boolean).map((x) => {
        const [word, code = word] = x.split(/\s*=\s*/);
        const quoted = code.match(/^"(.*)"$/);
        return [word, quoted ? quoted[1] : code !== word && /^-?\d{1,15}$/.test(code) ? Number(code) : code];
      }));
      if (f.codes.size < 2) say("нужно хотя бы два варианта через запятую");
      if (new Set([...f.codes.values()].map(String)).size < f.codes.size) say("у двух вариантов один и тот же код");
    } else if (f.kind === "всегда") {
      if (!rest) say("после «всегда:» нужно значение");
      f.fixed = rest;
    } else if (rest) say(`непонятно «${rest}»`);
    if (!(f.kind in EVENT_KINDS)) say(`нет вида «${base}». Бывают: ${Object.keys(EVENT_KINDS).join(", ")}`);
    for (const m of more.map(low)) {
      if (m === "можно пусто") f.empty = true;
      else if (m === "ключ") f.key = true;
      else if (m === "строкой" && f.kind === "число") f.as = "строкой";
      else if (/^unix( мс)?$/.test(m) && f.kind === "время") f.as = m;
      else say(`непонятно «${m}»`);
    }
    f.list = f.path.some((p) => p.endsWith("[]"));
    if (f.path.filter((p) => p.endsWith("[]")).length > 1) say("список внутри списка пока не умею");
    if (f.path.some((p) => !p.replace(/\[\]$/, "") || /[[\]]/.test(p.replace(/\[\]$/, "")) || /^(__proto__|constructor|prototype)(\[\])?$/.test(p))) say(`путь «${at || name}» непонятен. Он вида order.id или items[].name`);
    if (/[:\n]/.test(name)) say("двоеточие в имени поля нельзя");
    if (f.key && (f.list || f.empty || f.kind === "всегда")) say("ключ это одно значение, которое есть всегда и у каждого события своё");
    return f;
  });
  if (!fields.length) errors.push("В схеме нет таблицы с полями. Вставьте пример события, и я заполню её сам.");
  if (new Set(fields.map((f) => low(f.name))).size < fields.length) errors.push("Два поля с одним именем");
  if (fields.filter((f) => f.key).length > 1) errors.push("Ключ может быть только один");
  // «a» и «a.b» вместе собрать нельзя: одно затрёт другое
  const paths = fields.map((f) => f.path.join("."));
  for (const p of paths) if (paths.some((q) => q !== p && (q.startsWith(`${p}.`) || q === `${p}[]` || q.startsWith(`${p}[].`))) || paths.filter((q) => q === p).length > 1) errors.push(`Путь «${p}» занят двумя полями`);
  return { fields, errors: [...new Set(errors)] };
}

// ---------- точный JSON ----------
// Длинный номер 9007199254740993 обычный разбор молча портит. Берём его буквами из исходного текста.
class Exact {
  constructor(source) {
    this.source = source;
  }
}
export function readJson(text) {
  return JSON.parse(text, (_, v, c) => (typeof v !== "number" ? v : c?.source === undefined ? (Number.isInteger(v) && !Number.isSafeInteger(v) ? new Exact("") : v) : String(v) === c.source ? v : new Exact(c.source)));
}
const numeric = (v) => (typeof v === "number" ? String(v) : v instanceof Exact ? v.source : null);

// ---------- время ----------
const two = (n, w = 2) => String(n).padStart(w, "0");
function wall(ms, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second, ((ms % 1000) + 1000) % 1000);
}
export function toMs(local, zone) {
  let ms = local;
  for (let i = 0; i < 3; i++) ms += local - wall(ms, zone);
  return wall(ms, zone) === local ? ms : null; // такого времени не было: в этот час переводили часы
}
const day = (y, m, d) => {
  const t = new Date(Date.UTC(+y, m - 1, +d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === +d ? t.getTime() : null;
};
export function sayTime(ms, zone) {
  const d = new Date(wall(ms, zone));
  const s = d.getUTCSeconds(), f = d.getUTCMilliseconds();
  return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${s || f ? `:${two(s)}` : ""}${f ? `,${two(f, 3)}` : ""}`;
}
// Любая привычная запись -> { ms } точный момент или { day } просто день. Ничего не угадывает: 03/04/2026 непонятно.
function moment(v, zone) {
  const n = numeric(v);
  if (n !== null) return /^\d{9,10}(\.\d+)?$/.test(n) ? { ms: Math.round(Number(n) * 1000) } : /^\d{12,13}$/.test(n) ? { ms: Number(n) } : null;
  if (typeof v !== "string") return null;
  const m = v.trim().match(/^(?:(\d{4})-(\d{2})-(\d{2})|(\d{2})\.(\d{2})\.(\d{4}))(?:[T ]+(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i);
  if (!m) return null;
  const at = m[1] ? day(m[1], m[2], m[3]) : day(m[6], m[5], m[4]);
  if (at === null) return null;
  if (m[7] === undefined) return { day: at };
  if (+m[7] > 23 || +m[8] > 59 || +(m[9] ?? 0) > 59) return null;
  const local = at + (+m[7] * 3600 + +m[8] * 60 + +(m[9] ?? 0)) * 1000 + Number(two(m[10] ?? "0", 1).padEnd(3, "0").slice(0, 3));
  if (!m[11]) {
    const ms = toMs(local, zone);
    return ms === null ? null : { ms };
  }
  const z = m[11].match(/([+-])(\d{2}):?(\d{2})/);
  return { ms: z ? local - (z[1] === "+" ? 1 : -1) * (+z[2] * 60 + +z[3]) * 60_000 : local };
}
const sayDay = (ms) => sayTime(ms, "UTC").slice(0, 10);

// ---------- одно значение ----------
const NUMBER = /^[-−+]?\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?$/;
const short = (v) => {
  const s = typeof v === "string" ? v : v instanceof Exact ? v.source : JSON.stringify(v) ?? "";
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
};
const NONE = { bad: "пусто" };
// Чужое значение -> наша строка
function read(f, v, zone) {
  if (v === undefined || v === null || v === "") return f.empty ? { v: "" } : NONE;
  const n = numeric(v);
  if (n === "") return { bad: "слишком длинное число, обновите Obsidian" };
  switch (f.kind) {
    case "текст":
      if (typeof v === "string") return { v: v.normalize("NFC").replace(/\r\n?/g, "\n") };
      return n !== null || typeof v === "boolean" ? { v: n ?? String(v) } : { bad: "там не текст, а вложенные поля" };
    case "число": {
      const s = n ?? (typeof v === "string" ? v.trim() : "");
      if (/e/i.test(s) && n !== null) {
        const full = String(Number(s));
        return /e|Inf/i.test(full) ? { bad: `«${short(s)}» слишком большое или маленькое` } : { v: full.replace(".", ",") };
      }
      return NUMBER.test(s) ? { v: s.replace(/[ \u00a0\u202f+]/g, "").replace("−", "-").replace(".", ",") } : { bad: `«${short(v)}» это не число` };
    }
    case "да/нет": {
      const yes = v === true || (typeof v !== "object" && /^(true|1|да|yes)$/i.test(String(v)));
      return yes || v === false || (typeof v !== "object" && /^(false|0|нет|no)$/i.test(String(v))) ? { v: yes ? "да" : "нет" } : { bad: `«${short(v)}» это не «да» и не «нет»` };
    }
    case "дата": {
      const m = moment(v, zone);
      return m ? { v: m.ms === undefined ? sayDay(m.day) : sayTime(m.ms, zone).slice(0, 10) } : { bad: `«${short(v)}» это не дата` };
    }
    case "время": {
      const m = moment(v, zone);
      return m?.ms !== undefined ? { v: sayTime(m.ms, zone) } : { bad: m ? `«${short(v)}» это день без времени` : `«${short(v)}» это не время` };
    }
    case "один из": {
      const s = n ?? String(v);
      const hit = [...f.codes].find(([, code]) => String(code) === s) ?? [...f.codes].find(([word, code]) => word === code && low(word) === low(s));
      return hit ? { v: hit[0] } : { bad: `«${short(v)}» нет среди вариантов` };
    }
    default:
      return { v: n ?? String(v) };
  }
}
// Наша строка -> значение для чужой системы
function write(f, s, zone) {
  if (f.kind === "всегда") return { v: f.fixed };
  const t = String(s ?? "").trim();
  if (!t) return f.empty ? { v: undefined } : NONE;
  switch (f.kind) {
    case "число": {
      if (!NUMBER.test(t)) return { bad: `«${short(t)}» это не число` };
      const plain = t.replace(/[ \u00a0\u202f+]/g, "").replace("−", "-").replace(",", ".").replace(/^(-?)0+(?=\d)/, "$1");
      if (f.as) return { v: plain };
      if (String(Number(plain)) === plain) return { v: Number(plain) };
      if (JSON.rawJSON) return { v: JSON.rawJSON(plain) };
      return plain.replace(/\D/g, "").length > 15 ? { bad: "слишком длинное число, обновите Obsidian" } : { v: Number(plain) };
    }
    case "да/нет":
      return /^(да|нет)$/i.test(t) ? { v: /^да$/i.test(t) } : { bad: `«${short(t)}» это не «да» и не «нет»` };
    case "дата": {
      const m = moment(t, zone);
      return m ? { v: (m.ms === undefined ? sayDay(m.day) : sayTime(m.ms, zone).slice(0, 10)).split(".").reverse().join("-") } : { bad: `«${short(t)}» это не дата вида 31.12.2026` };
    }
    case "время": {
      const m = moment(t, zone);
      if (m?.ms === undefined) return { bad: `«${short(t)}» это не время вида 31.12.2026 14:05` };
      return { v: f.as === "unix" ? Math.floor(m.ms / 1000) : f.as ? m.ms : new Date(m.ms).toISOString() };
    }
    case "один из": {
      const hit = [...f.codes].find(([word]) => low(word) === low(t));
      return hit ? { v: hit[1] } : { bad: `«${short(t)}» нет среди вариантов: ${[...f.codes.keys()].join(", ")}` };
    }
    default:
      return { v: String(s).trim() };
  }
}

// ---------- событие целиком ----------
const step = (v, name) => (v && typeof v === "object" && !(v instanceof Exact) && Object.hasOwn(v, name) ? v[name] : undefined);
export function dig(v, path) {
  for (let i = 0; i < path.length; i++) {
    if (path[i].endsWith("[]")) {
      const list = step(v, path[i].slice(0, -2));
      return list === undefined || list === null ? undefined : Array.isArray(list) ? list.map((x) => dig(x, path.slice(i + 1))) : { wrong: true };
    }
    v = step(v, path[i]);
  }
  return v;
}
// -> { values, bad: [строки], skip }. skip: событие другого типа, оно не наше.
export function decode(schema, event, zone = HERE()) {
  const values = {};
  const bad = [];
  if (!event || typeof event !== "object" || Array.isArray(event)) return { values, bad: ["это не событие с полями"], skip: false };
  for (const f of schema.fields.filter((x) => x.kind === "всегда")) if (read(f, dig(event, f.path), zone).v !== f.fixed) return { values, bad, skip: true };
  for (const f of schema.fields) {
    const got = dig(event, f.path);
    if (f.list) {
      if (got !== undefined && !Array.isArray(got)) bad.push(`«${f.name}»: там не список`);
      else if (!got?.length && !f.empty) bad.push(`«${f.name}»: пусто`);
      else values[f.name] = (got ?? []).map((x, i) => {
        const r = read(f, x, zone);
        if (r.bad) bad.push(`«${f.name}», ${i + 1}: ${r.bad}`);
        return r.v ?? "";
      });
      continue;
    }
    const r = read(f, got, zone);
    if (r.bad) bad.push(`«${f.name}»: ${r.bad}`);
    else values[f.name] = r.v;
  }
  return { values, bad, skip: false };
}
export function encode(schema, values, zone = HERE()) {
  const event = {};
  const bad = [];
  for (const f of schema.fields) {
    const put = (v, i = 0) => {
      let at = event;
      f.path.forEach((p, n) => {
        const last = n === f.path.length - 1;
        if (!p.endsWith("[]")) return last ? (at[p] = v) : (at = at[p] ??= {});
        const list = (at[p.slice(0, -2)] ??= []);
        if (last) list[i] = v;
        else at = list[i] ??= {};
      });
    };
    const s = values[f.name];
    if (f.list) {
      const all = Array.isArray(s) ? s : s ? [s] : [];
      if (!all.length && !f.empty) bad.push(`«${f.name}»: пусто`);
      all.forEach((x, i) => {
        const r = write(f, x, zone);
        if (r.bad) bad.push(`«${f.name}», ${i + 1}: ${r.bad}`);
        else if (r.v !== undefined) put(r.v, i);
      });
      continue;
    }
    const r = Array.isArray(s) ? { bad: "нужно одно значение, а не список" } : write(f, s, zone);
    if (r.bad) bad.push(`«${f.name}»: ${r.bad}`);
    else if (r.v !== undefined) put(r.v);
  }
  // Поля одного списка должны сойтись по длине, иначе цена уедет к чужому товару
  const groups = Map.groupBy ? Map.groupBy(schema.fields.filter((f) => f.list), root) : schema.fields.filter((f) => f.list).reduce((m, f) => m.set(root(f), [...(m.get(root(f)) ?? []), f]), new Map());
  for (const [, fs] of groups) if (new Set(fs.map((f) => [values[f.name] ?? []].flat().length)).size > 1) bad.push(`${fs.map((f) => `«${f.name}»`).join(" и ")}: разное число строк`);
  return { event, bad, text: bad.length ? "" : JSON.stringify(event) };
}
const root = (f) => f.path.slice(0, f.path.findIndex((p) => p.endsWith("[]")) + 1).join(".");

// ---------- событие как текст в процессе ----------
// Строки «поле: значение». Продолжение значения всегда с отступом, поэтому текст внутри события не притворится другим полем
// и не разрежет список событий чертой «---».
export function render(schema, values) {
  const calm = (s) => s.replace(/^(\s*)-{3,}(\s*)$/gm, "$1———$2").replaceAll("\n", "\n  ");
  return schema.fields.filter((f) => f.kind !== "всегда").map((f) => {
    const v = values[f.name];
    return Array.isArray(v) ? `${f.name}:${v.map((x) => `\n  - ${calm(x).replaceAll("\n", "\n  ")}`).join("")}` : `${f.name}: ${calm(v ?? "")}`.trimEnd();
  }).join("\n");
}

// Ответ процесса -> записи. Понимает строки «поле: значение», таблицу и JSON. Одна запись это одно событие.
export function parseRecords(schema, text) {
  const fields = schema.fields.filter((f) => f.kind !== "всегда");
  const of = (name) => fields.find((f) => low(f.name) === low(name));
  const t = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  const bad = [];
  if (!t) return { records: [], bad: ["Отправлять нечего: текст пустой."] };
  if (/^[{[]/.test(t)) {
    try {
      const all = [readJson(t)].flat();
      return { records: all.map((r) => {
        const own = r && typeof r === "object" ? r : {};
        for (const k of Object.keys(own)) if (!of(k)) bad.push(`Лишнее поле «${short(k)}»`);
        return Object.fromEntries(fields.map((f) => {
          const k = Object.keys(own).find((x) => low(x) === low(f.name));
          const one = (v) => (v === true ? "да" : v === false ? "нет" : v === null || v === undefined ? "" : numeric(v) ?? String(v));
          return [f.name, Array.isArray(own[k]) ? own[k].map(one) : one(own[k])];
        }));
      }), bad };
    } catch { /* не JSON, читаем строками */ }
  }
  const lines = t.split("\n");
  const rows = lines.filter((l) => /^\s*\|.*\|\s*$/.test(l)).map((l) => l.trim().slice(1, -1).split(/(?<!\\)\|/).map((x) => x.replaceAll("\\|", "|").trim()));
  if (rows.length > 2 && /^[\s:|-]+$/.test(rows[1].join("|"))) {
    if (lines.some((l) => l.trim() && !/^\s*\|/.test(l) && !/^#/.test(l))) bad.push("Рядом с таблицей есть лишний текст");
    // Таблица «поле | значение» из строки «Достань поля» это одно событие
    if (rows[0].map(low).join() === "поле,значение" && !of("поле")) return parseRecords(schema, rows.slice(2).map(([k, v]) => `${k}: ${v}`).join("\n"));
    const head = rows[0].map((h) => (of(h) ? of(h) : (bad.push(`Лишняя колонка «${short(h)}»`), null)));
    return { records: rows.slice(2).map((r) => Object.fromEntries(head.map((f, i) => f && [f.name, f.list ? (r[i] ?? "").split(/\s*;\s*/).filter(Boolean) : r[i] ?? ""]).filter(Boolean))), bad };
  }
  const records = t.split(/\n\s*-{3,}\s*\n/).map((part) => {
    const rec = {};
    let on = null;
    for (const l of part.split("\n")) {
      if (/^\s+\S/.test(l) && on) {
        const s = l.replace(/^ {1,2}|^\t/, "");
        if (on.list) {
          const item = s.match(/^\s*[-*•](?:\s+(.*))?$/);
          if (item && !s.startsWith("  ")) rec[on.name].push(item[1] ?? "");
          else if (rec[on.name].length) rec[on.name][rec[on.name].length - 1] += `\n${s.replace(/^ {1,2}/, "")}`;
          else bad.push(`«${on.name}»: каждое значение с новой строки, после черты «-»`);
        } else rec[on.name] += `\n${s}`;
        continue;
      }
      if (!l.trim() || /^#/.test(l)) continue;
      const m = l.replace(/^\s*[-*•]\s+/, "").match(/^\s*(?:\*\*)?([^:*]+?)(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/);
      const f = m && of(m[1]);
      if (!f) {
        bad.push(m ? `Лишнее поле «${short(m[1])}»` : `Непонятная строка «${short(l.trim())}»`);
        on = null;
      } else if (f.name in rec) bad.push(`Поле «${f.name}» записано дважды`);
      else {
        rec[f.name] = f.list ? m[2].split(/\s*;\s*/).filter(Boolean) : m[2];
        on = f;
      }
    }
    return rec;
  });
  return { records, bad: [...new Set(bad)] };
}

// ---------- схема по примеру ----------
// Человек вставляет одно или несколько настоящих событий, таблица заполняется сама. Что видно лишь по одному примеру, честно говорим.
export function guessSchema(samples) {
  const all = samples.filter((x) => x && typeof x === "object" && !Array.isArray(x));
  const found = new Map();
  const walk = (v, path, n) => {
    if (Array.isArray(v)) {
      if (path.some((p) => p.endsWith("[]"))) return;
      const to = [...path.slice(0, -1), `${path.at(-1)}[]`];
      v.forEach((x) => walk(x, to, n));
    } else if (v && typeof v === "object" && !(v instanceof Exact)) for (const [k, x] of Object.entries(v)) !/[.[\]|]/.test(k) && walk(x, [...path, k], n);
    else {
      const id = path.join(".");
      if (!found.has(id)) found.set(id, { path, values: [], in: new Set() });
      if (v !== null && v !== "") found.get(id).values.push(v), found.get(id).in.add(n);
    }
  };
  all.forEach((x, n) => walk(x, [], n));
  const kindOf = (vs) => {
    if (!vs.length) return "текст";
    if (vs.every((v) => typeof v === "boolean")) return "да/нет";
    if (vs.every((v) => typeof v === "string")) {
      const m = vs.map((v) => moment(v, "UTC"));
      return m.every((x) => x?.ms !== undefined) ? "время" : m.every((x) => x?.day !== undefined) ? "дата" : "текст";
    }
    return "";
  };
  const list = [...found.values()];
  const isId = (f) => /^(id|uuid|guid|.*[_-]?(event|message|msg)_?-?id|номер)$/i.test(f.path.at(-1));
  const ids = list.filter((f) => isId(f) && f.in.size === all.length && !f.path.some((p) => p.endsWith("[]")) && new Set(f.values.map((v) => numeric(v) ?? v)).size === all.length);
  const key = ids.find((f) => /event|message|msg/i.test(f.path.at(-1))) ?? ids.sort((a, b) => a.path.length - b.path.length)[0];
  const used = new Set();
  const fields = list.map((f) => {
    let kind = kindOf(f.values);
    const last = f.path.at(-1).replace("[]", "");
    if (!kind) kind = f.values.every((v) => numeric(v) !== null) ? (/(_at|At|time|timestamp|date)$/.test(last) && f.values.every((v) => moment(v, "UTC")) ? `время; unix${String(numeric(f.values[0])).length > 11 ? " мс" : ""}` : f === key || /id$/i.test(last) ? "текст" : "число") : "текст";
    let name = last.replace(/:/g, " ");
    for (let n = 2; used.has(low(name)); n++) name = f.path.slice(-n).join(" ").replaceAll("[]", "").replace(/:/g, " ") + (n > f.path.length ? ` ${n}` : "");
    used.add(low(name));
    return { name, kind: `${kind}${f === key ? "; ключ" : f.in.size < all.length ? "; можно пусто" : ""}`, path: f.path.join(".") };
  });
  const cell = (s) => String(s).replaceAll("|", "\\|");
  return {
    md: `## Поля события\n\n| поле | вид | в событии |\n|---|---|---|\n${fields.map((f) => `| ${cell(f.name)} | ${cell(f.kind)} | ${cell(f.path)} |`).join("\n")}\n`,
    notes: [all.length < 2 && "Пример один. Не видно, какие поля бывают пустыми: допишите им «; можно пусто».", !key && "Не нашёл номер события. Допишите «; ключ» тому полю, которое у каждого события своё. Без него повторы видны хуже."].filter(Boolean),
  };
}
// Человек вставил пример: одно событие, список или по одному на строке
export function samplesOf(text) {
  const t = String(text).trim();
  try {
    return [readJson(t)].flat();
  } catch {
    try {
      return t.split("\n").filter((l) => l.trim()).map((l) => readJson(l));
    } catch {
      return null;
    }
  }
}
export const tooBig = (text) => text.length > MAX;
