// Формулы Excel: разбор, сдвиг ссылок, счёт. Чего движок не знает, то он честно называет, а не угадывает.
import { addr, colName, colNo, split } from "./xlsx.mjs";

export class Unknown extends Error {}
const E = (err) => ({ err });
const isErr = (v) => v !== null && typeof v === "object" && "err" in v;
const DIV = E("#DIV/0!"), VAL = E("#VALUE!"), REF = E("#REF!"), NUM = E("#NUM!"), NA = E("#N/A"), NAME = E("#NAME?");
const CONSTS = { "#DIV/0!": DIV, "#VALUE!": VAL, "#REF!": REF, "#NUM!": NUM, "#N/A": NA, "#NAME?": NAME, "#NULL!": E("#NULL!") };

// ---------- разбор ----------
const QUOTED = "'(?:[^']|'')+'";
const TOKEN = new RegExp([
  String.raw`(?<space>\s+)`,
  String.raw`(?<str>"(?:[^"]|"")*")`,
  String.raw`(?<err>#(?:DIV/0!|VALUE!|REF!|NUM!|N/A|NAME\?|NULL!))`,
  String.raw`(?<sheet>(?:${QUOTED}|[\p{L}_][\p{L}\d_.]*)!)`,
  String.raw`(?<area>\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![\p{L}\d_(])|\$?\d+:\$?\d+)`,
  String.raw`(?<ref>\$?[A-Z]{1,3}\$?\d{1,7}(?![\p{L}\d_(.]))`,
  String.raw`(?<num>(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?)`,
  String.raw`(?<fn>[\p{L}_][\p{L}\d_.]*(?=\())`,
  String.raw`(?<name>[\p{L}_\\][\p{L}\d_.]*)`,
  String.raw`(?<op><>|<=|>=|[-+*/^&=<>%(),;:{}])`,
].join("|"), "uy");
function tokens(src) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(src);
    if (!m) throw new Unknown(`не разобрал «${src.slice(at, at + 20)}»`);
    const [kind, text] = Object.entries(m.groups).find(([, v]) => v !== undefined);
    out.push({ kind, text, at });
  }
  return out;
}
const refParts = (t) => t.match(/^(\$?)([A-Z]+)(\$?)(\d+)$/);

// Формула, протянутая на dr строк и dc столбцов
export function shift(src, dr, dc) {
  const move = (abs, n, d) => (abs ? n : n + d);
  return tokens(src).map(({ kind, text }) => {
    if (kind === "ref") {
      const [, a, c, b, r] = refParts(text);
      const [y, x] = [move(b, Number(r), dr), move(a, colNo(c), dc)];
      return y < 1 || x < 1 ? "#REF!" : `${a}${colName(x)}${b}${y}`;
    }
    if (kind === "area") return text.split(":").map((p) => {
      const [, a, x] = p.match(/^(\$?)(\w+)$/);
      return /\d/.test(x) ? `${a}${move(a, Number(x), dr)}` : `${a}${colName(move(a, colNo(x), dc))}`;
    }).join(":");
    return text;
  }).join("");
}

// Формула, где вместо адресов подписи: name(лист | null, адрес или область)
export function inWords(src, name) {
  const list = tokens(src);
  let sheet = null;
  let out = "";
  for (let i = 0; i < list.length; i++) {
    const { kind, text } = list[i];
    if (kind === "sheet") sheet = unquote(text);
    else if (kind === "ref") {
      const range = list[i + 1]?.text === ":" && list[i + 2]?.kind === "ref";
      out += name(sheet, (range ? `${text}:${list[i + 2].text}` : text).replaceAll("$", ""));
      if (range) i += 2;
      sheet = null;
    } else {
      out += `${sheet ? `${sheet}!` : ""}${text}`;
      sheet = null;
    }
  }
  return out;
}
const unquote = (t) => (t.startsWith("'") ? t.slice(1, -2).replaceAll("''", "'") : t.slice(0, -1));

const LEVEL = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };
export function parse(src) {
  const all = tokens(src);
  for (let i = 1; i < all.length - 1; i++) // пробел между двумя ссылками это пересечение
    if (all[i].kind === "space" && /^(ref|area)$/.test(all[i - 1].kind) && /^(ref|area|sheet)$/.test(all[i + 1].kind)) throw new Unknown("пересечение областей через пробел");
  const list = all.filter((t) => t.kind !== "space");
  let i = 0;
  const is = (t) => list[i]?.kind === "op" && list[i].text === t;
  const eat = (t) => {
    if (!is(t)) throw new Unknown(`ожидал «${t}» в «${src.slice(0, 60)}»`);
    i++;
  };
  const expr = (min = 1) => {
    let a = unary();
    while (list[i]?.kind === "op" && LEVEL[list[i].text] >= min) {
      const op = list[i++].text;
      a = { t: "op", op, a, b: expr(LEVEL[op] + 1) };
    }
    return a;
  };
  const unary = () => {
    if (is("-") || is("+")) {
      const op = list[i++].text;
      const a = unary();
      return op === "-" ? { t: "neg", a } : { t: "pos", a };
    }
    let a = atom();
    while (is("%")) {
      i++;
      a = { t: "pct", a };
    }
    return a;
  };
  const atom = () => {
    const x = list[i++];
    if (!x) throw new Unknown("формула оборвана");
    switch (x.kind) {
      case "num": return { t: "val", v: Number(x.text) };
      case "str": return { t: "val", v: x.text.slice(1, -1).replaceAll('""', '"') };
      case "err": return { t: "val", v: CONSTS[x.text] };
      case "sheet": {
        const s = unquote(x.text);
        if (/\[/.test(s)) throw new Unknown("ссылка на другую книгу");
        const a = atom();
        if (a.t !== "ref") {
          if (a.t === "val") return a;
          throw new Unknown("имя с листом");
        }
        return { ...a, sheet: s };
      }
      case "ref": {
        const [r, c] = split(x.text.replaceAll("$", ""));
        if (is(":")) {
          if (list[i + 1]?.kind !== "ref") throw new Unknown("область с вычисляемым концом");
          const [r2, c2] = split(list[i + 1].text.replaceAll("$", ""));
          i += 2;
          return { t: "ref", box: [Math.min(r, r2), Math.min(c, c2), Math.max(r, r2), Math.max(c, c2)] };
        }
        return { t: "ref", box: [r, c, r, c], one: true };
      }
      case "area": {
        const [a, b] = x.text.replaceAll("$", "").split(":");
        return { t: "ref", box: /\d/.test(a) ? [Number(a), 1, Number(b), Infinity] : [1, colNo(a), Infinity, colNo(b)] };
      }
      case "fn": {
        const fn = x.text.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, "");
        eat("(");
        const args = [];
        while (!is(")")) {
          args.push(is(",") || is(")") ? { t: "none" } : expr());
          if (is(",")) {
            i++;
            if (is(")")) args.push({ t: "none" });
          } else if (!is(")")) throw new Unknown(`не разобрал аргументы ${fn}`);
        }
        eat(")");
        if (!(fn in FN) && !(fn in LAZY)) throw new Unknown(`функция ${fn}`);
        return { t: "fn", fn, args };
      }
      case "name":
        if (/^(true|false)$/i.test(x.text)) return { t: "val", v: /^true$/i.test(x.text) };
        return { t: "name", name: x.text.toLowerCase() };
      default:
        if (x.text === "(") {
          const a = expr();
          if (is(",")) throw new Unknown("объединение областей");
          eat(")");
          return a;
        }
        if (x.text === "{") {
          const rows = [[]];
          while (!is("}")) {
            if (is(";")) rows.push([]), i++;
            else if (is(",")) i++;
            else {
              const a = unary();
              rows.at(-1).push(a.t === "neg" ? -a.a.v : a.v);
            }
          }
          i++;
          return { t: "val", v: rows };
        }
        throw new Unknown(`лишнее «${x.text}»`);
    }
  };
  const tree = expr();
  if (i < list.length) throw new Unknown(`лишнее «${list[i].text}»`);
  return tree;
}

// ---------- значения ----------
const one = (v) => (Array.isArray(v) ? v[0]?.[0] ?? null : v);
const num = (v) => {
  v = one(v);
  if (isErr(v)) throw v;
  if (v === null || v === "") {
    if (v === "") throw VAL;
    return 0;
  }
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  const t = v.trim().replace(/[\s\u00a0]/g, "").replace(",", ".");
  const p = t.endsWith("%");
  const n = Number(p ? t.slice(0, -1) : t);
  if (t === "" || Number.isNaN(n)) throw VAL;
  return p ? n / 100 : n;
};
const str = (v) => {
  v = one(v);
  if (isErr(v)) throw v;
  return v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? String(Number(v.toPrecision(15))) : v;
};
const bool = (v) => {
  v = one(v);
  if (isErr(v)) throw v;
  if (typeof v === "string") {
    if (/^(true|false)$/i.test(v)) return /^true$/i.test(v);
    throw VAL;
  }
  return !!v;
};
const flat = (args) => args.flatMap((a) => (Array.isArray(a) ? a.flat() : [a]));
// Числа из областей: текст и пустое пропускаются, ошибка ломает всё, как в Excel
const nums = (args) => {
  const out = [];
  for (const a of args) {
    if (Array.isArray(a)) for (const r of a) for (const v of r) {
      if (isErr(v)) throw v;
      if (typeof v === "number") out.push(v);
    } else if (a !== undefined) out.push(num(a));
  }
  return out;
};
const rank = (v) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
const cmp = (a, b) => {
  if (a === null) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === null) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === "string") return (a = a.toLowerCase()) < (b = b.toLowerCase()) ? -1 : a > b ? 1 : 0;
  // Excel сравнивает числа по пятнадцати знакам, поэтому 0,1+0,2 у него равно 0,3
  return typeof a === "number" ? Number(a.toPrecision(15)) - Number(b.toPrecision(15)) : a - b;
};
// Почти ноль после вычитания Excel считает нулём
const near = (r, a) => (r !== 0 && Math.abs(r) < Math.abs(a) * 1e-15 ? 0 : r);
const calc = (op, a, b) => {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  try {
    switch (op) {
      case "+": return near(num(a) + num(b), num(a));
      case "-": return near(num(a) - num(b), num(a));
      case "*": return num(a) * num(b);
      case "/": return num(b) === 0 ? DIV : num(a) / num(b);
      case "^": {
        if (num(a) === 0 && num(b) <= 0) return num(b) === 0 ? NUM : DIV;
        const r = num(a) ** num(b);
        return Number.isFinite(r) ? r : NUM;
      }
      case "&": return str(a) + str(b);
      case "=": return cmp(a, b) === 0;
      case "<>": return cmp(a, b) !== 0;
      case "<": return cmp(a, b) < 0;
      case ">": return cmp(a, b) > 0;
      case "<=": return cmp(a, b) <= 0;
      case ">=": return cmp(a, b) >= 0;
    }
  } catch (e) {
    if (isErr(e)) return e;
    throw e;
  }
};
const spread = (f, a, b) => {
  if (!Array.isArray(a) && !Array.isArray(b)) return f(a, b);
  const [A, B] = [Array.isArray(a) ? a : [[a]], Array.isArray(b) ? b : [[b]]];
  const [h, w] = [Math.max(A.length, B.length), Math.max(A[0]?.length ?? 1, B[0]?.length ?? 1)];
  const pick = (X, y, x) => {
    const r = X[X.length === 1 ? 0 : y];
    const v = r?.[r.length === 1 ? 0 : x];
    return v === undefined ? NA : v;
  };
  return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => f(pick(A, y, x), pick(B, y, x))));
};

// ---------- условия СУММЕСЛИ и поиска ----------
const wild = (s) => new RegExp(`^${s.replace(/~([*?~])|([.*+?^${}()|[\]\\])/g, (_, q, c) => (q ? `\\${q}` : c === "*" ? ".*" : c === "?" ? "." : `\\${c}`))}$`, "is");
const test = (crit) => {
  crit = one(crit);
  if (typeof crit !== "string") return (v) => (crit === null ? v === 0 : v !== null && rank(v) === rank(crit) && !isErr(v) && cmp(v, crit) === 0);
  const [, op, raw] = crit.match(/^(<>|<=|>=|=|<|>)?([\s\S]*)$/);
  let x = raw;
  if (raw.trim() !== "") {
    try {
      x = num(raw);
    } catch {
      if (/^(true|false)$/i.test(raw)) x = /^true$/i.test(raw);
    }
  }
  const eq = (v) => (isErr(v) ? false : x === "" ? v === null || (v === "" && op !== "=") : typeof x === "string" ? typeof v === "string" && wild(x).test(v) : v !== null && rank(v) === rank(x) && cmp(v, x) === 0);
  if (!op || op === "=") return eq;
  if (op === "<>") return (v) => !eq(v);
  return (v) => {
    if (v === null || isErr(v) || rank(v) !== rank(x)) return false;
    const c = cmp(v, x);
    return op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  };
};
const grid = (a) => (Array.isArray(a) ? a : [[a]]);
// Пары «область, условие» -> номера подходящих клеток
const where = (pairs) => {
  let ok = null;
  for (let i = 0; i < pairs.length; i += 2) {
    const t = test(pairs[i + 1]);
    const hit = grid(pairs[i]).flat().map(t);
    if (ok && ok.length !== hit.length) throw VAL;
    ok = ok ? ok.map((x, k) => x && hit[k]) : hit;
  }
  return ok;
};
const picked = (range, ok) => {
  const v = grid(range).flat();
  const out = ok.map((x, i) => (x ? v[i] ?? null : undefined)).filter((x) => x !== undefined);
  const bad = out.find(isErr);
  if (bad) throw bad;
  return out.filter((x) => typeof x === "number");
};
const lookup = (key, list, mode) => {
  key = one(key);
  if (isErr(key)) throw key;
  if (mode === 0) {
    const t = typeof key === "string" && /[*?~]/.test(key) ? (v) => typeof v === "string" && wild(key).test(v) : (v) => v !== null && !isErr(v) && rank(v) === rank(key ?? 0) && cmp(v, key) === 0;
    return list.findIndex(t);
  }
  let best = -1;
  for (const [i, v] of list.entries()) {
    if (v === null || isErr(v) || rank(v) !== rank(key ?? 0)) continue;
    const c = cmp(v, key);
    if (mode > 0 ? c <= 0 : c >= 0) best = i;
    else if (best >= 0 || mode > 0) break;
  }
  return best;
};

// ---------- даты ----------
const DAY = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
export const toDate = (n) => new Date(EPOCH + Math.floor(n + 1e-9) * DAY + Math.round(((n + 1e-9) % 1) * 86400) * 1000);
export const toSerial = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY);
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addMonths = (n, k) => {
  const d = toDate(n);
  const all = d.getUTCFullYear() * 12 + d.getUTCMonth() + k;
  const [y, m] = [Math.floor(all / 12), (all % 12) + 1];
  return [y, m, d.getUTCDate()];
};
const round = (x, n, f) => {
  const p = 10 ** Math.abs(n);
  const s = n >= 0 ? Math.abs(x) * p : Math.abs(x) / p;
  const r = f(Number(s.toPrecision(15)));
  return Math.sign(x) * (n >= 0 ? r / p : r * p) || 0;
};
const root = (f, guess) => {
  let x = guess;
  for (let i = 0; i < 100; i++) {
    const y = f(x);
    const h = Math.max(1e-7, Math.abs(x) * 1e-7);
    const d = (f(x + h) - y) / h;
    if (!Number.isFinite(y) || !d) break;
    const nx = x - y / d;
    if (Math.abs(nx - x) < 1e-12) return nx;
    x = nx <= -1 ? (x - 1) / 2 : nx;
  }
  throw NUM;
};
const pay = (r, n, pv, fv = 0, type = 0) => (r === 0 ? -(pv + fv) / n : (-r * (fv + pv * (1 + r) ** n)) / ((1 + r * type) * ((1 + r) ** n - 1)));
const future = (r, n, p, pv = 0, type = 0) => (r === 0 ? -(pv + p * n) : -(pv * (1 + r) ** n + (p * (1 + r * type) * ((1 + r) ** n - 1)) / r));
const interest = (r, k, n, pv, fv, type) => {
  const p = pay(r, n, pv, fv, type);
  const x = k === 1 ? (type ? 0 : -pv) : type ? future(r, k - 2, p, pv, 1) - p : future(r, k - 1, p, pv, 0);
  return x * r;
};
const mean = (l) => {
  if (!l.length) throw DIV;
  return l.reduce((a, b) => a + b, 0) / l.length;
};
const spreadOf = (l, all) => {
  if (l.length < (all ? 1 : 2)) throw DIV;
  const m = mean(l);
  return l.reduce((s, x) => s + (x - m) ** 2, 0) / (l.length - (all ? 0 : 1));
};
const quantile = (l, k) => {
  if (!l.length || k < 0 || k > 1) throw NUM;
  l.sort((a, b) => a - b);
  const at = (l.length - 1) * k;
  const i = Math.floor(at);
  return l[i] + (at - i) * ((l[i + 1] ?? l[i]) - l[i]);
};
const opt = (v, or) => (v === undefined || v === null ? or : num(v));
const math = (f) => (x) => {
  const r = f(num(x));
  if (!Number.isFinite(r)) throw NUM;
  return r;
};
const text = (n, f) => {
  if (typeof n !== "number") return str(n);
  const date = /[dmyhs]/i.test(f.replace(/"[^"]*"|\[[^\]]*\]/g, "")) && !/[0#]/.test(f);
  if (date) {
    const d = toDate(n);
    const two = (x) => String(x).padStart(2, "0");
    return f.replace(/yyyy|гггг|yy|гг|mm|мм|dd|дд|hh|чч|ss|сс|m|d|h/gi, (w, i, all) => {
      switch (w.toLowerCase()) {
        case "yyyy": case "гггг": return String(d.getUTCFullYear());
        case "yy": case "гг": return two(d.getUTCFullYear() % 100);
        case "mm": case "мм": return /[hч]+:$/i.test(all.slice(0, i)) ? two(d.getUTCMinutes()) : two(d.getUTCMonth() + 1);
        case "dd": case "дд": return two(d.getUTCDate());
        case "hh": case "чч": return two(d.getUTCHours());
        case "ss": case "сс": return two(d.getUTCSeconds());
        case "m": return String(d.getUTCMonth() + 1);
        case "d": return String(d.getUTCDate());
        default: return String(d.getUTCHours());
      }
    });
  }
  const m = f.split(";")[0].match(/^((?:[^0#"]|"[^"]*")*)([#0,. ]*[#0])(\.0+)?((?:[^0#"]|"[^"]*")*)$/);
  if (!m) throw new Unknown(`формат «${f}» в TEXT`);
  const mask = f.match(/[#0][#0, ]*(?:\.([#0]+))?/)[0];
  const digits = (mask.split(".")[1] ?? "").length;
  const pct = f.includes("%");
  const s = round(pct ? n * 100 : n, digits, Math.round).toFixed(digits);
  const [a, b] = s.replace("-", "").split(".");
  const grouped = /[, ]/.test(mask.split(".")[0]) ? a.replace(/\B(?=(\d{3})+$)/g, mask.includes(",") ? "," : " ") : a.padStart((mask.split(".")[0].match(/0/g) ?? []).length, "0");
  const at = f.indexOf(mask);
  const plain = (x) => x.replaceAll('"', "");
  return `${s.startsWith("-") ? "-" : ""}${plain(f.slice(0, at))}${grouped}${b ? `.${b}` : ""}${plain(f.slice(at + mask.length))}`;
};

// ---------- функции ----------
const FN = {
  SUM: (...a) => nums(a).reduce((s, x) => s + x, 0),
  PRODUCT: (...a) => (nums(a).length ? nums(a).reduce((s, x) => s * x, 1) : 0),
  SUMSQ: (...a) => nums(a).reduce((s, x) => s + x * x, 0),
  SUMPRODUCT: (...a) => {
    const g = a.map(grid);
    if (g.some((x) => x.length !== g[0].length || x[0].length !== g[0][0].length)) throw VAL;
    let s = 0;
    g[0].forEach((r, y) => r.forEach((_, x) => {
      const v = g.map((m) => m[y][x]);
      const bad = v.find(isErr);
      if (bad) throw bad;
      s += v.reduce((p, q) => p * (typeof q === "number" ? q : 0), 1);
    }));
    return s;
  },
  MIN: (...a) => (nums(a).length ? nums(a).reduce((x, y) => Math.min(x, y)) : 0),
  MAX: (...a) => (nums(a).length ? nums(a).reduce((x, y) => Math.max(x, y)) : 0),
  AVERAGE: (...a) => mean(nums(a)),
  MEDIAN: (...a) => quantile(nums(a), 0.5),
  "STDEV.S": (...a) => Math.sqrt(spreadOf(nums(a))),
  "STDEV.P": (...a) => Math.sqrt(spreadOf(nums(a), true)),
  "VAR.S": (...a) => spreadOf(nums(a)),
  "VAR.P": (...a) => spreadOf(nums(a), true),
  "PERCENTILE.INC": (a, k) => quantile(nums([a]), num(k)),
  "QUARTILE.INC": (a, k) => quantile(nums([a]), num(k) / 4),
  LARGE: (a, k) => nums([a]).sort((x, y) => y - x)[num(k) - 1] ?? NUM,
  SMALL: (a, k) => nums([a]).sort((x, y) => x - y)[num(k) - 1] ?? NUM,
  "RANK.EQ": (x, a, up) => {
    const l = nums([a]);
    if (!l.includes(num(x))) return NA;
    return 1 + l.filter((v) => (opt(up, 0) ? v < num(x) : v > num(x))).length;
  },
  COUNT: (...a) => flat(a).filter((v) => typeof v === "number").length,
  COUNTA: (...a) => flat(a).filter((v) => v !== null).length,
  COUNTBLANK: (a) => flat([a]).filter((v) => v === null || v === "").length,
  COUNTIF: (r, c) => where([r, c]).filter(Boolean).length,
  COUNTIFS: (...a) => where(a).filter(Boolean).length,
  SUMIF: (r, c, s) => picked(s ?? r, where([r, c])).reduce((x, y) => x + y, 0),
  SUMIFS: (s, ...a) => picked(s, where(a)).reduce((x, y) => x + y, 0),
  AVERAGEIF: (r, c, s) => mean(picked(s ?? r, where([r, c]))),
  AVERAGEIFS: (s, ...a) => mean(picked(s, where(a))),
  MAXIFS: (s, ...a) => Math.max(0, ...picked(s, where(a))),
  MINIFS: (s, ...a) => {
    const l = picked(s, where(a));
    return l.length ? Math.min(...l) : 0;
  },
  SUBTOTAL: (k, ...a) => {
    const f = { 1: "AVERAGE", 2: "COUNT", 3: "COUNTA", 4: "MAX", 5: "MIN", 6: "PRODUCT", 9: "SUM" }[num(k) % 100];
    if (!f) throw new Unknown("такой SUBTOTAL");
    return FN[f](...a);
  },
  INT: (x) => Math.floor(num(x)),
  TRUNC: (x, n) => round(num(x), opt(n, 0), Math.floor),
  ROUND: (x, n) => round(num(x), num(n), Math.round),
  ROUNDUP: (x, n) => round(num(x), num(n), Math.ceil),
  ROUNDDOWN: (x, n) => round(num(x), num(n), Math.floor),
  MROUND: (x, m) => (num(m) ? round(num(x) / num(m), 0, Math.round) * num(m) : 0),
  CEILING: (x, m) => (num(m) ? Math.ceil(Number((num(x) / num(m)).toPrecision(15))) * num(m) : 0),
  FLOOR: (x, m) => (num(m) ? Math.floor(Number((num(x) / num(m)).toPrecision(15))) * num(m) : DIV),
  ABS: math(Math.abs), SQRT: math(Math.sqrt), EXP: math(Math.exp), LN: math(Math.log), LOG10: math(Math.log10), SIGN: math(Math.sign),
  LOG: (x, b) => {
    const r = Math.log(num(x)) / Math.log(opt(b, 10));
    return Number.isFinite(r) ? r : NUM;
  },
  POWER: (a, b) => calc("^", one(a), one(b)),
  MOD: (a, b) => (num(b) ? num(a) - num(b) * Math.floor(num(a) / num(b)) : DIV),
  QUOTIENT: (a, b) => (num(b) ? Math.trunc(num(a) / num(b)) : DIV),
  PI: () => Math.PI,
  AND: (...a) => flat(a).filter((v) => v !== null && typeof v !== "string").every((v) => bool(v)),
  OR: (...a) => flat(a).filter((v) => v !== null && typeof v !== "string").some((v) => bool(v)),
  XOR: (...a) => flat(a).filter((v) => v !== null && typeof v !== "string").filter((v) => bool(v)).length % 2 === 1,
  NOT: (x) => !bool(x),
  TRUE: () => true, FALSE: () => false, NA: () => NA,
  ISBLANK: (x) => one(x) === null,
  ISNUMBER: (x) => typeof one(x) === "number",
  ISTEXT: (x) => typeof one(x) === "string",
  ISERROR: (x) => isErr(one(x)), ISNA: (x) => one(x)?.err === "#N/A", ISERR: (x) => isErr(one(x)) && one(x).err !== "#N/A",
  N: (x) => (typeof one(x) === "string" ? 0 : num(x)),
  VALUE: (x) => num(x),
  CONCATENATE: (...a) => a.map(str).join(""),
  CONCAT: (...a) => flat(a).map(str).join(""),
  TEXTJOIN: (d, skip, ...a) => flat(a).map(str).filter((x) => x || !bool(skip)).join(str(d)),
  TEXT: (x, f) => text(one(x), str(f)),
  LEFT: (s, n) => str(s).slice(0, opt(n, 1)),
  RIGHT: (s, n) => (opt(n, 1) ? str(s).slice(-opt(n, 1)) : ""),
  MID: (s, a, n) => str(s).substr(num(a) - 1, num(n)),
  LEN: (s) => str(s).length, TRIM: (s) => str(s).trim().replace(/ +/g, " "), UPPER: (s) => str(s).toUpperCase(), LOWER: (s) => str(s).toLowerCase(),
  SUBSTITUTE: (s, a, b) => str(s).replaceAll(str(a), str(b)),
  FIND: (a, s, n) => str(s).indexOf(str(a), opt(n, 1) - 1) + 1 || VAL,
  SEARCH: (a, s, n) => str(s).toLowerCase().indexOf(str(a).toLowerCase(), opt(n, 1) - 1) + 1 || VAL,
  EXACT: (a, b) => str(a) === str(b), REPT: (s, n) => str(s).repeat(num(n)),
  INDEX: (a, r, c) => {
    const g = grid(a);
    let [y, x] = [opt(r, 0), opt(c, 0)];
    if (c === undefined && g.length === 1) [y, x] = [1, y];
    if (y > g.length || x > g[0].length) return REF;
    if (y && x) return g[y - 1][x - 1];
    if (y) return g[0].length === 1 ? g[y - 1][0] : [g[y - 1]];
    return x ? g.map((l) => [l[x - 1]]) : g;
  },
  MATCH: (k, a, m) => {
    const i = lookup(k, grid(a).flat(), opt(m, 1));
    return i < 0 ? NA : i + 1;
  },
  VLOOKUP: (k, a, n, m) => {
    const g = grid(a);
    if (num(n) > g[0].length) return REF;
    const i = lookup(k, g.map((r) => r[0]), m === undefined || m === null || bool(m) ? 1 : 0);
    return i < 0 ? NA : g[i][num(n) - 1];
  },
  HLOOKUP: (k, a, n, m) => {
    const g = grid(a);
    if (num(n) > g.length) return REF;
    const i = lookup(k, g[0], m === undefined || m === null || bool(m) ? 1 : 0);
    return i < 0 ? NA : g[num(n) - 1][i];
  },
  LOOKUP: (k, a, b) => {
    const i = lookup(k, grid(a).flat(), 1);
    return i < 0 ? NA : grid(b ?? a).flat()[i];
  },
  XLOOKUP: (k, a, b, none, mode) => {
    if (opt(mode, 0) !== 0) throw new Unknown("XLOOKUP с приближённым поиском");
    const i = lookup(k, grid(a).flat(), 0);
    return i < 0 ? none ?? NA : grid(b).flat()[i];
  },
  ROWS: (a) => grid(a).length, COLUMNS: (a) => grid(a)[0].length,
  TRANSPOSE: (a) => grid(a)[0].map((_, x) => grid(a).map((r) => r[x])),
  DATE: (y, m, d) => toSerial(num(y), num(m), num(d)),
  YEAR: (x) => toDate(num(x)).getUTCFullYear(), MONTH: (x) => toDate(num(x)).getUTCMonth() + 1, DAY: (x) => toDate(num(x)).getUTCDate(),
  HOUR: (x) => toDate(num(x)).getUTCHours(), MINUTE: (x) => toDate(num(x)).getUTCMinutes(),
  WEEKDAY: (x, t) => {
    const d = toDate(num(x)).getUTCDay();
    const k = opt(t, 1);
    if (k > 3) throw new Unknown("такой WEEKDAY");
    return k === 1 ? d + 1 : k === 2 ? d || 7 : (d + 6) % 7;
  },
  EDATE: (x, k) => {
    const [y, m, d] = addMonths(num(x), Math.trunc(num(k)));
    return toSerial(y, m, Math.min(d, lastDay(y, m)));
  },
  EOMONTH: (x, k) => {
    const [y, m] = addMonths(num(x), Math.trunc(num(k)));
    return toSerial(y, m, lastDay(y, m));
  },
  DAYS: (a, b) => num(a) - num(b),
  DATEDIF: (a, b, u) => {
    const [x, y] = [toDate(num(a)), toDate(num(b))];
    const k = str(u).toUpperCase();
    if (x > y) return NUM;
    const m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth() - (y.getUTCDate() < x.getUTCDate() ? 1 : 0);
    if (k === "D") return Math.floor(num(b)) - Math.floor(num(a));
    if (k === "M") return m;
    if (k === "Y") return Math.floor(m / 12);
    throw new Unknown("такой DATEDIF");
  },
  PMT: (r, n, pv, fv, t) => pay(num(r), num(n), num(pv), opt(fv, 0), opt(t, 0)),
  IPMT: (r, k, n, pv, fv, t) => interest(num(r), num(k), num(n), num(pv), opt(fv, 0), opt(t, 0)),
  PPMT: (r, k, n, pv, fv, t) => pay(num(r), num(n), num(pv), opt(fv, 0), opt(t, 0)) - interest(num(r), num(k), num(n), num(pv), opt(fv, 0), opt(t, 0)),
  FV: (r, n, p, pv, t) => future(num(r), num(n), num(p), opt(pv, 0), opt(t, 0)),
  PV: (r, n, p, fv, t) => (num(r) === 0 ? -(num(p) * num(n) + opt(fv, 0)) : -(opt(fv, 0) + (num(p) * (1 + num(r) * opt(t, 0)) * ((1 + num(r)) ** num(n) - 1)) / num(r)) / (1 + num(r)) ** num(n)),
  NPER: (r, p, pv, fv, t) => {
    const [i, q] = [num(r), num(p) * (1 + num(r) * opt(t, 0))];
    return i === 0 ? -(num(pv) + opt(fv, 0)) / num(p) : Math.log((q - opt(fv, 0) * i) / (num(pv) * i + q)) / Math.log(1 + i);
  },
  RATE: (n, p, pv, fv, t, g) => root((r) => num(pv) * (1 + r) ** num(n) + (r ? (num(p) * (1 + r * opt(t, 0)) * ((1 + r) ** num(n) - 1)) / r : num(p) * num(n)) + opt(fv, 0), opt(g, 0.1)),
  NPV: (r, ...a) => nums(a).reduce((s, x, i) => s + x / (1 + num(r)) ** (i + 1), 0),
  IRR: (a, g) => {
    const l = nums([a]);
    if (!l.some((x) => x > 0) || !l.some((x) => x < 0)) return NUM;
    return root((r) => l.reduce((s, x, i) => s + x / (1 + r) ** i, 0), opt(g, 0.1));
  },
};
Object.assign(FN, { STDEV: FN["STDEV.S"], STDEVP: FN["STDEV.P"], VAR: FN["VAR.S"], VARP: FN["VAR.P"], PERCENTILE: FN["PERCENTILE.INC"], QUARTILE: FN["QUARTILE.INC"], RANK: FN["RANK.EQ"], "CEILING.MATH": (x, m) => FN.CEILING(x, m ?? 1), "FLOOR.MATH": (x, m) => FN.FLOOR(x, m ?? 1) });
// Ошибка на входе этих функций не ломает ответ, они для неё и придуманы
const TAKES_ERRORS = new Set(["ISERROR", "ISNA", "ISERR", "ISNUMBER", "ISTEXT", "ISBLANK", "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF", "COUNTIFS", "INDEX", "ROWS", "COLUMNS", "XLOOKUP", "VLOOKUP", "MATCH", "HLOOKUP", "LOOKUP", "SUMIF", "SUMIFS", "AVERAGEIF", "AVERAGEIFS", "TRANSPOSE", "MAXIFS", "MINIFS"]);
const ARRAYS = new Set(["SUMPRODUCT", "LOOKUP", "TRANSPOSE"]);
// Эти сами решают, что считать
const LAZY = {
  IF: (ev, a) => {
    const c = one(ev(a[0]));
    if (isErr(c)) return c;
    return bool(c) ? (a[1] ? ev(a[1]) ?? 0 : true) : a[2] ? ev(a[2]) ?? 0 : false;
  },
  IFS: (ev, a) => {
    for (let i = 0; i < a.length; i += 2) if (bool(ev(a[i]))) return ev(a[i + 1]);
    return NA;
  },
  IFERROR: (ev, a) => {
    const v = ev(a[0]);
    return isErr(one(v)) ? ev(a[1]) : v ?? 0;
  },
  IFNA: (ev, a) => {
    const v = ev(a[0]);
    return one(v)?.err === "#N/A" ? ev(a[1]) : v;
  },
  CHOOSE: (ev, a) => {
    const n = Math.trunc(num(ev(a[0])));
    return a[n] && n > 0 ? ev(a[n]) : VAL;
  },
  SWITCH: (ev, a) => {
    const v = one(ev(a[0]));
    for (let i = 1; i + 1 < a.length; i += 2) if (cmp(v, one(ev(a[i]))) === 0) return ev(a[i + 1]);
    return a.length % 2 === 0 ? ev(a.at(-1)) : NA;
  },
  ROW: (ev, a, me) => (a[0]?.t === "ref" ? a[0].box[0] : a.length ? VAL : me.r),
  COLUMN: (ev, a, me) => (a[0]?.t === "ref" ? a[0].box[1] : a.length ? VAL : me.c),
  TODAY: (ev, a, me) => me.today,
  NOW: (ev, a, me) => me.today,
};

// ---------- книга как граф ----------
export class Engine {
  constructor(book, { today } = {}) {
    this.book = book;
    this.today = today ?? Math.floor((Date.now() - EPOCH) / DAY);
    this.sheets = new Map(book.sheets.map((s) => [s.name.toLowerCase(), s]));
    this.names = new Map();
    this.nodes = new Map(); // ключ -> { sheet, a, r, c, cell, tree, deps, why }
    for (const s of book.sheets) for (const [a, cell] of s.cells) {
      if (cell.from) {
        cell.f = shift(cell.from.f, cell.from.dr, cell.from.dc);
        delete cell.from;
      }
      if (cell.f === undefined && !cell.odd) continue;
      const [r, c] = split(a);
      const n = { key: `${s.name}!${a}`, sheet: s, a, r, c, cell, tree: null, why: cell.odd ?? null };
      if (!n.why) try {
        n.tree = parse(cell.f);
        n.deps = this.depsOf(n.tree, s);
      } catch (e) {
        if (!(e instanceof Unknown)) throw e;
        n.why = e.message;
        n.deps = this.looseDeps(cell.f, s);
      }
      this.nodes.set(n.key, n);
    }
    this.users = new Map(); // от чего зависит -> кто зависит
    for (const n of this.nodes.values()) for (const d of n.deps ?? []) {
      if (!this.users.has(d)) this.users.set(d, []);
      this.users.get(d).push(n.key);
    }
  }
  sheetOf(name, here) {
    return name ? this.sheets.get(name.toLowerCase()) : here;
  }
  nameTree(name, here) {
    if (!this.names.has(name)) {
      const src = this.book.names.get(name);
      if (src === undefined) return null;
      this.names.set(name, null);
      this.names.set(name, parse(src));
    }
    return this.names.get(name);
  }
  size(s) {
    if (!s.size) {
      s.size = [0, 0];
      for (const a of s.cells.keys()) {
        const [r, c] = split(a);
        s.size = [Math.max(s.size[0], r), Math.max(s.size[1], c)];
      }
    }
    return s.size;
  }
  *inBox(s, [r1, c1, r2, c2]) {
    const [h, w] = this.size(s);
    for (let r = r1; r <= Math.min(r2, h); r++) for (let c = c1; c <= Math.min(c2, w); c++) if (s.cells.has(addr(r, c))) yield addr(r, c);
  }
  depsOf(tree, here, out = new Set()) {
    if (tree.t === "ref") {
      const s = this.sheetOf(tree.sheet, here);
      if (s) for (const a of this.inBox(s, tree.box)) out.add(`${s.name}!${s.cells.get(a).spill ?? a}`);
    } else if (tree.t === "name") {
      const t = this.nameTree(tree.name, here);
      if (t) this.depsOf(t, here, out);
    } else for (const x of [tree.a, tree.b, ...(tree.args ?? [])]) if (x) this.depsOf(x, here, out);
    return out;
  }
  // Формулу разобрать не вышло, но на что она ссылается, всё равно видно: её старое значение станет неверным
  looseDeps(f, here) {
    const out = new Set();
    for (const [, sheet, a, b] of f.replace(/"[^"]*"/g, "").matchAll(/(?:('(?:[^']|'')+'|[\p{L}_][\p{L}\d_.]*)!)?\$?([A-Z]{1,3}\$?\d+)(?::\$?([A-Z]{1,3}\$?\d+))?(?![\p{L}\d(])/gu)) {
      const s = this.sheetOf(sheet && unquote(`${sheet}!`), here);
      if (!s) continue;
      const [[r1, c1], [r2, c2]] = [a, b ?? a].map((x) => split(x.replaceAll("$", "")));
      for (const x of this.inBox(s, [Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)])) out.add(`${s.name}!${x}`);
    }
    return out;
  }
  // Все формулы, до которых дойдёт изменение этих ячеек
  after(keys) {
    const out = new Set();
    const todo = [...keys];
    while (todo.length) for (const u of this.users.get(todo.pop()) ?? []) if (!out.has(u)) {
      out.add(u);
      todo.push(u);
    }
    return out;
  }
  // Все ячейки, от которых зависит эта
  before(key) {
    const out = new Set();
    const todo = [key];
    while (todo.length) for (const d of this.nodes.get(todo.pop())?.deps ?? []) if (!out.has(d)) {
      out.add(d);
      todo.push(d);
    }
    return out;
  }
  saved(key) {
    const i = key.lastIndexOf("!");
    return this.sheets.get(key.slice(0, i).toLowerCase())?.cells.get(key.slice(i + 1))?.v ?? null;
  }

  // set: ключ -> новое значение; only: что нужно на выходе (по умолчанию всё, до чего дошло изменение); all: пересчитать всю книгу
  run(set = new Map(), { only, all = false } = {}) {
    const dirty = all ? new Set(this.nodes.keys()) : this.after(set.keys());
    const got = new Map(set);
    const stuck = new Map(); // что не удалось пересчитать -> почему
    const value = (key) => (got.has(key) ? got.get(key) : this.saved(key));
    const order = [];
    const seen = new Map();
    const loops = new Set();
    for (const start of only ?? dirty) {
      const stack = [[start, null]];
      while (stack.length) {
        const top = stack.at(-1);
        const [key] = top;
        if (!top[1]) {
          if (seen.has(key) || !dirty.has(key) || set.has(key)) {
            if (seen.get(key) === 1 && dirty.has(key)) loops.add(key);
            stack.pop();
            continue;
          }
          seen.set(key, 1);
          top[1] = [...(this.nodes.get(key).deps ?? [])];
        }
        const next = top[1].pop();
        if (next !== undefined) stack.push([next, null]);
        else {
          seen.set(key, 2);
          order.push(key);
          stack.pop();
        }
      }
    }
    const pass = () => {
      let move = 0;
      for (const key of order) {
        const n = this.nodes.get(key);
        const bad = n.why ?? [...(n.deps ?? [])].map((d) => stuck.get(d) && `зависит от ${d}`).find(Boolean);
        if (bad) {
          stuck.set(key, bad);
          continue;
        }
        const was = value(key);
        const v = this.eval(n, value, got);
        got.set(key, v);
        if (loops.size) move = Math.max(move, typeof v === "number" && typeof was === "number" ? Math.abs(v - was) : v === was || (isErr(v) && isErr(was)) ? 0 : Infinity);
      }
      return move;
    };
    if (!loops.size) pass();
    else if (this.book.iterate) {
      let left = Math.max(this.book.iterate.count, 1000);
      while (left-- > 0 && pass() > Math.min(this.book.iterate.delta, 1e-9)) ;
      if (left < 0) for (const k of loops) stuck.set(k, "круговая ссылка не сошлась");
    } else {
      for (const k of loops) stuck.set(k, "круговая ссылка, а повторный счёт в книге выключен");
      pass();
    }
    for (const k of stuck.keys()) got.delete(k);
    return { got, stuck, loops, value };
  }
  eval(n, value, got) {
    const read = (s, box) => {
      const [h, w] = this.size(s);
      const [r1, c1, r2, c2] = [box[0], box[1], Math.min(box[2], Math.max(h, box[0])), Math.min(box[3], Math.max(w, box[1]))];
      const out = [];
      for (let r = r1; r <= r2; r++) {
        const row = [];
        for (let c = c1; c <= c2; c++) row.push(value(`${s.name}!${addr(r, c)}`));
        out.push(row);
      }
      return out;
    };
    // Область там, где нужно одно значение: берётся клетка своей строки или столбца
    const cut = (tree) => {
      const s = this.sheetOf(tree.sheet, n.sheet);
      if (!s) return REF;
      const [r1, c1, r2, c2] = tree.box;
      const r = r1 === r2 ? r1 : n.r >= r1 && n.r <= r2 ? n.r : 0;
      const c = c1 === c2 ? c1 : n.c >= c1 && n.c <= c2 ? n.c : 0;
      return r && c ? value(`${s.name}!${addr(r, c)}`) : VAL;
    };
    const ev = (x, wide) => {
      switch (x.t) {
        case "val": return x.v;
        case "none": return null;
        case "ref": {
          const s = this.sheetOf(x.sheet, n.sheet);
          if (!s) return REF;
          return x.one || !wide ? cut(x) : read(s, x.box);
        }
        case "name": {
          const t = this.nameTree(x.name, n.sheet);
          return t ? ev(t, wide) : NAME;
        }
        case "neg": return spread((a) => calc("-", 0, a), ev(x.a, wide), null);
        case "pos": return ev(x.a, wide);
        case "pct": return spread((a) => calc("/", a, 100), ev(x.a, wide), null);
        case "op": return spread((a, b) => calc(x.op, a, b), ev(x.a, wide), ev(x.b, wide));
        case "fn": {
          const w = wide === 2 || ARRAYS.has(x.fn) ? 2 : 1;
          if (x.fn in LAZY) {
            if (wide === 2 && x.fn === "IF") {
              const c = ev(x.args[0], 2);
              const [a, b] = [x.args[1] ? ev(x.args[1], 2) : true, x.args[2] ? ev(x.args[2], 2) : false];
              const pair = spread((p, q) => ({ p, q }), a, b);
              return spread((k, v) => (isErr(k) ? k : bool(k) ? v.p : v.q), c, pair);
            }
            return LAZY[x.fn]((a) => ev(a, wide), x.args, { r: n.r, c: n.c, today: this.today });
          }
          // Внутри обычной функции область остаётся областью, а выражение над областями нет
          const args = x.args.map((a) => (a.t === "none" ? null : ev(a, w === 2 || a.t === "ref" || a.t === "name" || a.t === "fn" ? w : 0)));
          if (!TAKES_ERRORS.has(x.fn)) {
            const bad = args.find((a) => !Array.isArray(a) && isErr(a));
            if (bad) return bad;
          }
          return FN[x.fn](...args);
        }
      }
    };
    let v;
    try {
      v = ev(n.tree, n.cell.array ? 2 : 0);
    } catch (e) {
      if (!isErr(e) || e instanceof Error) throw e;
      v = e;
    }
    if (n.cell.array?.includes(":") && Array.isArray(v)) {
      const [[r1, c1], [r2, c2]] = n.cell.array.split(":").map(split);
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (addr(r, c) !== n.a) got.set(`${n.sheet.name}!${addr(r, c)}`, (v.length === 1 ? v[0] : v[r - r1])?.[v[0].length === 1 ? 0 : c - c1] ?? NA);
    }
    v = one(v);
    return v ?? 0;
  }
}
export { isErr };
