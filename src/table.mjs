// Таблица как справочник: у каждого числа есть подпись и адрес, а считает, подбирает и собирает обратно только код.
import { addr, makeBook, patchBook, readBook, split } from "./xlsx.mjs";
import { Engine, inWords, isErr, toDate, toSerial } from "./formula.mjs";

// ---------- вид числа ----------
const bare = (f) => f.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
const isDate = (f) => /[dy]|m{3}/i.test(bare(f)) || /h.*m|m.*s/i.test(bare(f));
const isPct = (f) => bare(f).includes("%");
const group = (s) => s.replace(/\B(?=(\d{3})+$)/g, " ");
export function show(v, fmt = "General") {
  if (v === null || v === undefined) return "";
  if (isErr(v)) return v.err;
  if (typeof v === "boolean") return v ? "да" : "нет";
  if (typeof v !== "number") return String(v).replace(/\s+/g, " ").trim();
  if (isDate(fmt)) return toDate(v).toISOString().slice(0, 10).split("-").reverse().join(".");
  const x = isPct(fmt) ? v * 100 : v;
  // Маленьким числам нужно больше знаков, большим меньше
  const n = Math.abs(x) >= 1000 ? 0 : Math.abs(x) >= 1 || x === 0 ? 2 : 4;
  const [a, b] = Math.abs(x).toFixed(Number.isInteger(x) ? 0 : n).split(".");
  const tail = (b ?? "").replace(/0+$/, "");
  const s = group(a) + (tail ? `,${tail}` : "");
  return `${x < 0 && /[1-9]/.test(s) ? "-" : ""}${s}${isPct(fmt) ? "%" : ""}`;
}

// ---------- подписи ----------
const isText = (c) => c && c.f === undefined && typeof c.v === "string" && /[\p{L}]/u.test(c.v);
const line = (s) => s.replace(/\s+/g, " ").trim();
const cut = (s, n = 90) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);

// Подпись это текст слева в той же строке, шапка над столбцом и примечание к ячейке.
function labels(sheet) {
  const { cells } = sheet;
  const at = (r, c) => cells.get(addr(r, c));
  const wide = (r, c) => sheet.merges.find(([[r1, c1], [r2, c2]]) => r >= r1 && r <= r2 && c >= c1 && c <= c2);
  const text = (r, c) => (isText(at(r, c)) ? line(at(r, c).v) : null);
  const isNum = (r, c) => at(r, c) && !isText(at(r, c));
  // Три слова подряд, а под последним числа: это строка шапки, а не подпись
  const inHead = (r, x) => text(r, x - 1) && text(r, x - 2) && [1, 2, 3].some((d) => isNum(r + d, x));
  const lead = (r, c) => {
    // Общая шапка над несколькими столбцами очерчивает блок, подпись из соседнего блока не берётся
    let edge = 1;
    for (let y = r - 1; y >= Math.max(1, r - 40); y--) {
      const m = wide(y, c);
      if (m && m[0][1] < m[1][1]) {
        edge = m[0][1];
        break;
      }
    }
    if (c - 1 < edge && text(r, c + 1) && !isNum(r, c + 2)) return { c: c + 1, t: text(r, c + 1) };
    let empty = 0;
    for (let x = c - 1; x >= edge && empty < 4; x--) {
      empty = at(r, x) ? 0 : empty + 1;
      if (!text(r, x)) continue;
      if (inHead(r, x)) return null;
      // В списке перед числом бывает несколько слов подряд: товар, город
      const all = [text(r, x)];
      for (let k = x - 1; k >= edge && text(r, k) && all.length < 3; k--) all.unshift(text(r, k));
      return { c: x, t: all.join(", ") };
    }
    return text(r, c + 1) ? { c: c + 1, t: text(r, c + 1) } : null;
  };
  // В длинном списке шапка у всех строк одна, искать её заново для каждой незачем
  const known = new Map();
  const head = (r, c, side) => {
    const way = `${c}|${side?.c ?? 0}|${side || !text(r, c + 1) ? "" : "справа"}`;
    const above = known.get(way);
    const res = above?.r === r - 1 && at(r - 1, c) && !text(r - 1, c) && !(side ? isNum(r - 1, side.c) : c > 1 && text(r - 1, c - 1)) ? above.res : seekHead(r, c, side);
    known.set(way, { r, res });
    return res;
  };
  const seekHead = (r, c, side) => {
    let gap = 0;
    for (let y = r - 1; y >= 1 && gap < 3; y--) {
      const m = wide(y, c);
      const t = text(y, c) ?? (m && text(...m[0]));
      if (t) {
        // Над шапкой бывает ещё одна, общая на несколько столбцов
        const up = y > 1 && wide(y - 1, c);
        const top = up && up[0][1] < up[1][1] ? text(...up[0]) : null;
        return { r: y, t: top && top !== t ? `${top}, ${t}` : t };
      }
      gap = at(y, c) ? 0 : gap + 1;
      if (side ? isNum(y, side.c) : c > 1 && text(y, c - 1) && at(y, c) && !text(r, c + 1)) return null; // подпись стоит в чужом столбце чисел, значит это уже другой блок
    }
    return null;
  };
  for (const [a, cell] of cells) {
    if (isText(cell)) continue;
    const [r, c] = split(a);
    const side = lead(r, c);
    const top = head(r, c, side && side.c < c ? side : null);
    const parts = [];
    if (cell.note) parts.push(line(cell.note.replace(/^[^\n:]{1,40}:\s*\n/, "")));
    if (side) parts.push(side.t);
    if (top && top.t !== side?.t) parts.push(top.t);
    if (!parts.length && text(r + 1, c)) parts.push(text(r + 1, c));
    cell.label = [...new Set(parts)].map((x) => cut(x)).join(" · ");
  }
  // Без подписи остались одни формулы: называем их тем, что они считают
  for (const cell of cells.values()) if (!isText(cell) && !cell.label && cell.f && cell.f.length < 80) {
    let known = 0;
    try {
      const w = inWords(cell.f, (s, x) => (!s && cells.get(x)?.label ? (known++, cells.get(x).label) : x));
      if (known) cell.label = cut(w.replace(/([-+*/])/g, " $1 "), 120);
    } catch {}
  }
}

// ---------- открыть ----------
export async function openBook(bytes, name = "книга.xlsx") {
  const book = await readBook(bytes);
  return prepare(book, name);
}
function prepare(book, name) {
  book.sheets.filter((s) => s.path !== null).forEach(labels);
  const engine = new Engine(book);
  // Сверка: пересчитываем всё без изменений и смотрим, сошлось ли с тем, что записал Excel
  const { got, stuck } = engine.run(new Map(), { all: true });
  const off = [];
  for (const [key, n] of engine.nodes) if (got.has(key) && n.cell.v !== null && !same(n.cell.v, got.get(key))) off.push({ key, was: n.cell.v, now: got.get(key) });
  // Одинаковые подписи различает только адрес
  const t = { name, book, engine, set: new Map(), stuck, off };
  t.list = catalog(t);
  return t;
}
export const same = (a, b) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-7 * Math.max(1e-3, Math.abs(a), Math.abs(b)) : isErr(a) || isErr(b) ? a?.err === b?.err : (a ?? "") === (b ?? ""));

// Все числа книги под номерами. вход: число вписано руками; расчёт: формула; итог: формула, от которой больше никто не зависит
function catalog({ book, engine }) {
  const out = [];
  for (const s of book.sheets) {
    if (s.path === null) continue;
    const list = [...s.cells].sort(([a], [b]) => split(a)[0] - split(b)[0] || split(a)[1] - split(b)[1]);
    for (const [a, c] of list) {
      if (isText(c) || c.spill || (c.f === undefined && !c.odd && typeof c.v === "string")) continue;
      const key = `${s.name}!${a}`;
      const used = engine.users.has(key);
      const kind = c.f === undefined && !c.odd ? "вход" : used ? "расчёт" : "итог";
      out.push({ id: out.length + 1, key, sheet: s.name, a, kind, used, label: c.label ?? "", fmt: c.fmt, cell: c });
    }
  }
  const times = new Map();
  for (const x of out) times.set(x.sheet + x.label, (times.get(x.sheet + x.label) ?? 0) + 1);
  for (const x of out) x.twin = !!x.label && times.get(x.sheet + x.label) > 1;
  return out;
}
export const byKey = (t, key) => (t.keys ??= new Map(t.list.map((x) => [x.key, x]))).get(key);
const values = (t) => t.now ?? new Map();
export const valueOf = (t, key) => (values(t).has(key) ? values(t).get(key) : t.engine.saved(key));
export const nameOf = (t, x, here) => `${x.label || "без подписи"} (${x.sheet !== here && t.book.sheets.filter((s) => s.path && s.cells.size).length > 1 ? `${x.sheet}, ` : ""}${x.a})`;
// Нынешнее значение модели не показываем: увидев в просьбе 250 тысяч, она выбирала строку, где уже стоит 250 000
export const lineOf = (t, x, here = x.sheet) => `[${x.id}] ${x.sheet === here ? "" : `${x.sheet}, `}${x.label ? `${x.label}${x.twin ? ` (${x.a})` : ""}` : `без подписи, ${x.a}`}${isPct(x.fmt) && !/%|дол[яи]/i.test(x.label) ? ", %" : ""}`;

// ---------- какой лист и какие строки показать модели ----------
export const words = (s) => (s.toLowerCase().replaceAll("ё", "е").match(/[\p{L}\d]{3,}/gu) ?? []).map((w) => (w.length > 5 ? w.slice(0, 5) : w));
export function sheetFor(t, wish) {
  const list = t.book.sheets.filter((s) => s.path && t.list.some((x) => x.sheet === s.name));
  const flat = ` ${line(wish.toLowerCase())} `;
  const said = list.filter((s) => flat.includes(s.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
  if (said) return { name: said.name, why: "назван в просьбе", like: [] };
  const ask = new Set(words(wish));
  const score = list.map((s) => {
    const has = new Set(t.list.filter((x) => x.sheet === s.name).flatMap((x) => words(x.label)));
    return [...ask].filter((w) => has.has(w)).length;
  });
  const best = Math.max(...score);
  const top = list.filter((_, i) => score[i] === best);
  const open = t.book.sheets[t.book.active];
  const pick = top.includes(open) ? open : top.find((s) => !s.hidden) ?? top[0];
  return { name: pick?.name, why: top.length > 1 ? "подходят несколько листов, взят открытый" : "ближе всего к просьбе", like: top.filter((s) => s !== pick).map((s) => s.name) };
}
// Не помещается всё: остаются строки, чьи слова ближе к просьбе. Редкое слово весит больше.
export function shortlist(t, { sheet, only, kinds, wish, room = 7000 }) {
  const all = t.list.filter((x) => (only ? only.has(x.key) : x.sheet === sheet) && kinds.includes(x.kind) && !(x.kind === "вход" && typeof valueOf(t, x.key) === "boolean"));
  const lines = all.map((x) => lineOf(t, x, sheet));
  if (lines.join("\n").length <= room) return { list: all, of: all.length };
  const bags = all.map((x) => new Set([...words(x.label), x.a.toLowerCase()]));
  const ask = [...new Set([...words(wish), ...(wish.toLowerCase().match(/\b[a-z]{1,3}\d+\b/g) ?? [])])];
  const rare = new Map(ask.map((w) => [w, Math.log(1 + all.length / (1 + bags.filter((b) => b.has(w)).length))]));
  const order = all.map((x, i) => ({ x, i, n: ask.reduce((s, w) => s + (bags[i].has(w) ? rare.get(w) : 0), 0) + (x.label ? 0.01 : 0) })).sort((a, b) => b.n - a.n || a.i - b.i);
  let size = 0;
  const keep = order.filter(({ i }) => (size += lines[i].length + 1) <= room);
  return { list: keep.sort((a, b) => a.i - b.i).map(({ x }) => x), of: all.length };
}

// ---------- число из слов ----------
const MANY = [[/^(тыс|т\.?\s?р|k\b|к\b)/i, 1e3], [/^(млн|миллион|м\b|m\b|лям)/i, 1e6], [/^(млрд|миллиард)/i, 1e9]];
// Числа словами: «трое», «пятого», «полтора миллиона», «вдвое»
const SAID = [[/^(ноль|нол[яюь]|нулю|нуля)$/, 0], [/^(два|две|двое|двух|двоих|втор(ой|ого|ую|ая))$/, 2], [/^(три|трое|трёх|трех|троих|трет(ий|ьего|ью|ья))$/, 3], [/^(четыре|четверо|четырёх|четырех|четверых|четв[её]рт(ый|ого|ую|ая))$/, 4], [/^(пять|пятеро|пяти|пятерых|пят(ый|ого|ую|ая))$/, 5], [/^(шесть|шестеро|шести|шестерых|шест(ой|ого|ую|ая))$/, 6], [/^(семь|семеро|семи|седьм(ой|ого|ую|ая))$/, 7], [/^(восемь|восьмеро|восьми|восьм(ой|ого|ую|ая))$/, 8], [/^(девять|девяти|девят(ый|ого|ую|ая))$/, 9], [/^(десять|десяти|десят(ый|ого|ую|ая))$/, 10], [/^(двадцать|двадцати)$/, 20], [/^(тридцать|тридцати)$/, 30], [/^(сорок|сорока)$/, 40], [/^(пятьдесят|пятидесяти)$/, 50], [/^(сто|ста)$/, 100], [/^(полтор[аы]|полутора)$/, 1.5], [/^вдвое$/, 2], [/^втрое$/, 3]];
export const digits = (s) => String(s).replace(/[\p{L}]+/gu, (w) => {
  const hit = SAID.find(([re]) => re.test(w.toLowerCase()));
  return hit ? String(hit[1]).replace(".", ",") : w;
});
// Все числа просьбы с их единицами: «210 тысяч», «10%». Перечисление «100, 130 и 160» и «от 10% до 20% с шагом 2%» это одно место.
const NUM = String.raw`[-−+]?\d+(?:[ \u00a0]\d{3}(?!\d))*(?:[.,]\d+)?(?:\s*(?:%|процент\p{L}*|тыс\p{L}*|млн|миллион\p{L}*|млрд|миллиард\p{L}*))?`;
const PLACE = new RegExp(String.raw`(?<![\p{L}\d.,])(?:от\s+${NUM}\s+до\s+${NUM}\s+(?:с\s+)?шаг(?:ом)?\s+(?:в\s+)?${NUM}|${NUM}(?:(?:\s*,\s*|\s+(?:и|или)\s+)${NUM}(?![\p{L}\d]))*)`, "giu");
export function numbersOf(wish) {
  const out = [];
  for (const m of wish.matchAll(PLACE)) {
    const text = m[0].trim();
    const times = out.filter((x) => x.text === text).length;
    out.push({ text, at: m.index, key: times ? `${text} (${times + 1}-й раз)` : text });
  }
  return out;
}
export function numberIn(s) {
  s = digits(s);
  const all = [...String(s).matchAll(/[-−+]?\d+(?:[ \u00a0]\d{3}(?!\d))*(?:[.,]\d+)?/g)];
  if (all.length !== 1) return null;
  const [m] = all;
  const n = Number(m[0].replace("−", "-").replace(/[ \u00a0]/g, "").replace(",", "."));
  const tail = s.slice(m.index + m[0].length).trim();
  const k = MANY.find(([re]) => re.test(tail))?.[1] ?? 1;
  const pct = /^(%|процент|п\.?\s?п)/i.test(tail);
  return Number.isFinite(n) ? { n: Number((n * k).toPrecision(15)), pct } : null;
}
// «280, 300 и 320» и «от 10% до 20% с шагом 2%» это сразу несколько значений
export function numbersIn(s) {
  const one = numberIn(s);
  if (one) return [one];
  s = digits(s);
  const step = s.match(/от\s+(.+?)\s+до\s+(.+?)\s+(?:с\s+)?шаг(?:ом)?\s+(?:в\s+)?(.+)$/i);
  if (step) {
    let [a, b, d] = step.slice(1).map(numberIn);
    if (!a || !b || !d?.n) return null;
    if (b.pct && !a.pct) a = { ...a, pct: true };
    const k = Math.floor((b.n - a.n) / Math.abs(d.n) + 1e-9);
    return k < 0 || k > 200 ? null : Array.from({ length: k + 1 }, (_, i) => ({ n: Number((a.n + i * Math.abs(d.n)).toPrecision(12)), pct: a.pct }));
  }
  const list = s.split(/\s*[;,]\s+|\s+(?:и|или)\s+/).map(numberIn);
  if (list.length < 2 || list.some((x) => !x)) return null;
  // «10, 12 и 15%»: единица сказана один раз, в конце
  const end = list.at(-1);
  const raw = Number(s.match(/(\d[\d \u00a0]*(?:[.,]\d+)?)[^\d]*$/)[1].replace(/[ \u00a0]/g, "").replace(",", "."));
  const many = raw ? Math.abs(end.n) / raw : 1;
  return list.map((x) => ({ n: x !== end && x.n < 1000 ? x.n * many : x.n, pct: x.pct || end.pct }));
}
// Процент в процентной ячейке хранится долей
export const forCell = ({ n, pct }, x) => (pct || (isPct(x.fmt) && Math.abs(n) >= 1) ? Number((n / 100).toPrecision(15)) : n);
// Чего именно хочет человек, видно по словам вокруг числа: «до 380», «на 10% больше», «в два раза», «ещё двоих»
const UP = /(вырос|вырас|раст[уёе]|подн[яи]|увелич|больш|повы[сш]|добав|прибав|подорож|дороже|выше|плюс|ещ[её]|приш(ло|ли))/gi;
const DOWN = /(сниз|сниж|уменьш|меньш|упа[дл]|сократ|сокращ|дешев|убав|ниже|минус|урез|уш(ло|ли))/gi;
export function relation(wish, part, at) {
  const w = wish.toLowerCase();
  const p = part.toLowerCase().trim();
  const i = at ?? Math.max(0, w.indexOf(p));
  // Слова ищутся в той же части предложения
  const from = Math.max(...[". ", "! ", "? ", ", ", "; ", " и ", " а "].map((x) => w.lastIndexOf(x, i) + 1));
  const ends = [". ", "! ", "? ", ", ", "; ", " и ", " а "].map((x) => w.indexOf(x, i + p.length)).filter((x) => x >= 0);
  const near = w.slice(from, Math.min(w.length, ...ends));
  const first = p.search(/[\d]/) >= 0 ? p.slice(0, p.search(/[\d]/)) : "";
  const before = (w.slice(0, i) + first).trimEnd();
  const tail = digits(near.slice(Math.max(0, i - from)));
  if (/\d\s*раза?(?![\p{L}])/u.test(tail) || /^(вдвое|втрое)/.test(p)) return DOWN.test(near) ? "разделить на" : "умножить на";
  if (/(^|\s)(до|за|по|в|от)$/.test(before)) return "стало";
  const last = (re) => [...near.matchAll(re)].length;
  const [up, down] = [last(UP), last(DOWN)];
  if (/(^|\s)(на|ещ[её]|плюс|минус)$/.test(before)) return down && !up ? "меньше на" : up && !down ? "больше на" : null;
  return "стало";
}
// «не меньше 500» и «чтобы вышло 500» это всегда желаемый результат, спрашивать об этом модель незачем
export function wished(wish, at) {
  const before = wish.slice(0, at).toLowerCase();
  return /(не\s+(меньше|менее|больше|более|ниже|выше|дороже|дешевле)|хотя бы|как минимум|минимум|максимум)(\s+(чем|в|на|до))?\s*$/.test(before) || /(^|[^\p{L}])чтобы?(?![\p{L}])[^.,;!?]*$/u.test(before);
}
// «если 380», «при 100, 130 и 160», «поднять до 380» это всегда новое значение
export function given(wish, { text, at }) {
  if (wished(wish, at)) return false;
  const before = wish.slice(0, at).toLowerCase();
  return (numbersIn(text)?.length ?? 0) > 1 || /(^|[^\p{L}])(если|пусть)(?![\p{L}])[^.;!?]*$/u.test(before) || /(^|[^\p{L}])(при|до)\s*$/u.test(before);
}
export const CHANGE = ["стало", "больше на", "меньше на", "умножить на", "разделить на"];
export function changed(was, how, value, x) {
  if (how === "стало") return forCell(value, x);
  const base = Number(was);
  if (how === "умножить на") return Number((base * (value.pct ? value.n / 100 : value.n)).toPrecision(15));
  if (how === "разделить на") return Number((base / value.n).toPrecision(15));
  const sign = how === "больше на" ? 1 : -1;
  // «на 10%» от обычного числа это доля, а у ставки в процентах это процентные пункты
  const by = value.pct && !isPct(x.fmt) ? (Math.abs(base) * value.n) / 100 : forCell(value, x);
  return Number((base + sign * by).toPrecision(15));
}

// ---------- пересчёт ----------
// set: Map(ключ -> число). Возвращает новую таблицу, старая остаётся как была.
export function recalc(t, set) {
  const all = new Map([...t.set, ...set]);
  for (const k of all.keys()) if (t.engine.nodes.has(k)) throw new Error(`${k} это формула, руками её не меняют`);
  const { got, stuck } = t.engine.run(all);
  return { ...t, set: all, now: got, fresh: stuck };
}
const cheap = (t, target, extra) => {
  const { got, stuck, value } = t.engine.run(new Map([...t.set, ...extra]), { only: [target] });
  if (stuck.has(target)) throw new Error(`${target} не пересчитать: ${stuck.get(target)}`);
  return got.has(target) ? got.get(target) : value(target);
};

export const SIGNS = { "не меньше": (d) => d >= 0, "не больше": (d) => d <= 0, "равно": null, "как можно больше": null, "как можно меньше": null };

// Подбор одного входа. Перебор широкой сеткой находит, где условие меняется, деление пополам уточняет.
export function seek(t, { input, target, sign, value = null, other = null, from, to }) {
  const x = byKey(t, input);
  const y = byKey(t, target);
  if (!t.engine.before(target).has(input)) return { ok: false, why: `«${nameOf(t, y)}» не зависит от «${nameOf(t, x)}»: сколько его ни меняй, результат тот же` };
  const now = Number(valueOf(t, input));
  const whole = Number.isInteger(now) && !isPct(x.fmt);
  const lo = from ?? (isPct(x.fmt) ? 0 : Math.min(0, now * 10));
  const hi = to ?? (isPct(x.fmt) ? Math.max(1, now * 3) : Math.max(1, Math.abs(now) * 10));
  let tries = 0;
  const fit = (n) => (whole ? Math.round(n) : n);
  const read = (n) => {
    tries++;
    const v = cheap(t, target, new Map([[input, n]]));
    return typeof v === "number" ? v : NaN;
  };
  const gap = (n) => {
    const v = read(n);
    const goal = other ? cheap(t, other, new Map([[input, n]])) : value;
    return v - goal;
  };
  const span = `от ${show(lo, x.fmt)} до ${show(hi, x.fmt)}`;
  const points = [...new Set([...Array.from({ length: 401 }, (_, i) => fit(lo + ((hi - lo) * i) / 400)), fit(now), ...Array.from({ length: 60 }, (_, i) => fit(now * 10 ** ((i - 30) / 15)))])].filter((n) => n >= lo && n <= hi).sort((a, b) => a - b);
  if (/^как можно/.test(sign)) {
    const k = sign === "как можно больше" ? 1 : -1;
    const f = (n) => {
      const v = read(n);
      return Number.isNaN(v) ? -Infinity : k * v;
    };
    let [best, top] = [now, f(now)];
    for (const n of points) if (f(n) > top + 1e-9 * Math.abs(top)) [best, top] = [n, f(n)];
    if (top === -Infinity) return { ok: false, why: "результат ни разу не получился числом" };
    const i = points.indexOf(best);
    let [a, b] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
    for (let j = 0; j < 80 && b - a > (whole ? 2 : 1e-9 * Math.max(1, Math.abs(b))); j++) {
      const [p, q] = [fit(a + (b - a) / 3), fit(b - (b - a) / 3)];
      if (f(p) >= f(q)) b = q;
      else a = p;
    }
    for (const n of [a, fit((a + b) / 2), b]) if (f(n) > top) [best, top] = [n, f(n)];
    const edge = best === points[0] || best === points.at(-1);
    return { ok: true, at: best, value: read(best), tries, note: edge ? `лучшее значение на самом краю поиска (${span}), дальше может быть ещё лучше` : `искал ${span}` };
  }
  const test = SIGNS[sign] ?? ((d) => Math.abs(d) <= 1e-9 * Math.max(1, Math.abs(value ?? 1)));
  const d = points.map((n) => ({ n, d: gap(n) })).filter((p) => !Number.isNaN(p.d));
  if (!d.length) return { ok: false, why: "результат ни разу не получился числом" };
  // Из всех переходов берётся ближайший к нынешнему значению
  const hits = [];
  for (let i = 0; i < d.length; i++) {
    if (d[i].d === 0) hits.push(d[i].n);
    if (!i || !(d[i - 1].d < 0 !== d[i].d < 0) || d[i].d === 0 || d[i - 1].d === 0) continue;
    let [a, b] = [d[i - 1], d[i]];
    for (let j = 0; j < 200 && b.n - a.n > (whole ? 1 : 1e-13 * Math.max(1e-6, Math.abs(b.n))); j++) {
      const n = fit((a.n + b.n) / 2);
      if (n === a.n || n === b.n) break;
      const m = { n, d: gap(n) };
      if (Number.isNaN(m.d)) break;
      if (m.d < 0 === a.d < 0) a = m;
      else b = m;
    }
    if (SIGNS[sign]) hits.push(test(a.d) ? a.n : b.n);
    else hits.push(Math.abs(a.d) <= Math.abs(b.d) ? a.n : b.n);
  }
  const good = hits.filter((n) => (SIGNS[sign] ? test(gap(n)) : true)).sort((p, q) => Math.abs(p - now) - Math.abs(q - now));
  if (SIGNS[sign] && test(gap(now))) {
    const stop = good.find((n) => n !== now);
    return { ok: true, at: now, value: read(now), tries, already: true, note: `условие уже выполнено, книга не изменена${stop === undefined ? `, и держится во всех пределах ${span}` : `. Крайнее значение, при котором оно ещё выполняется: ${show(stop, x.fmt)}, тогда результат ${show(read(stop), y.fmt)}`}` };
  }
  const close = [...d].sort((p, q) => Math.abs(p.d) - Math.abs(q.d))[0];
  if (!good.length) return { ok: false, why: `в пределах ${span} условие не выполняется. Ближе всего при ${show(close.n, x.fmt)}: получается ${show(read(close.n), y.fmt)}` };
  const at = good[0];
  const v = read(at);
  const left = gap(at);
  const exact = Math.abs(left) <= 1e-6 * Math.max(1e-6, Math.abs(v));
  // Скачок формулы может проскочить мимо нужного числа, об этом надо сказать
  const jump = !SIGNS[sign] && !exact ? `точного равенства нет, ближайшее ${show(v, y.fmt)}` : "";
  return { ok: true, at, value: v, tries, note: [jump, `искал ${span}`, good.length > 1 ? `подходят ещё ${good.length - 1}, взято ближайшее к нынешнему` : ""].filter(Boolean).join("; ") };
}

// Все сочетания значений: [{ key, values }] -> строки
export function variants(t, list, max = 200) {
  const count = list.reduce((n, x) => n * x.values.length, 1);
  if (count > max) throw new Error(`Вариантов получается ${count}, это больше ${max}. Оставьте меньше значений`);
  let rows = [new Map()];
  for (const { key, values: vs } of list) rows = rows.flatMap((r) => vs.map((v) => new Map([...r, [key, v]])));
  return rows.map((set) => recalc(t, set));
}

// От чего результат зависит сильнее: каждый вход по очереди больше на долю by
export function pulls(t, target, by = 0.1) {
  const base = valueOf(t, target);
  if (typeof base !== "number") return [];
  return [...t.engine.before(target)].map((k) => byKey(t, k)).filter((x) => x?.kind === "вход" && typeof valueOf(t, x.key) === "number" && valueOf(t, x.key) !== 0)
    .map((x) => ({ x, move: Number(cheap(t, target, new Map([[x.key, valueOf(t, x.key) * (1 + by)]]))) - base }))
    .filter((r) => Number.isFinite(r.move) && Math.abs(r.move) > 1e-12 * Math.abs(base))
    .sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
}

// ---------- отчёт ----------
const cellMd = (s) => String(s).replaceAll("|", "\\|").replace(/\s+/g, " ");
const tableMd = (head, rows) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cellMd).join(" | ")} |`).join("\n");
export function report(t0, t1, { show: want = [], sheet, notes = [], rows = null } = {}) {
  const out = [];
  const ins = [...t1.set].filter(([k, v]) => !same(v, valueOf(t0, k)));
  const picks = want.length ? want.map((k) => byKey(t0, k)) : t0.list.filter((x) => x.kind === "итог" && x.sheet === sheet && x.label);
  const main = picks[0]?.sheet ?? sheet;
  if (main && t0.book.sheets.filter((s) => s.path && s.cells.size).length > 1) out.push(`Лист «${main}»`);
  if (rows) {
    const keys = rows.keys.map((k) => byKey(t0, k));
    out.push("## Варианты", tableMd([...keys, ...picks].map((x) => nameOf(t0, x, main)), rows.list.map((r) => [...keys, ...picks].map((x) => show(valueOf(r, x.key), x.fmt)))));
  } else {
    if (ins.length) out.push("## Что поменяли", tableMd(["что", "было", "стало"], ins.map(([k, v]) => [nameOf(t0, byKey(t0, k), main), show(valueOf(t0, k), byKey(t0, k).fmt), show(v, byKey(t0, k).fmt)])));
    if (ins.length) {
      const moved = picks.filter((x) => want.length || !same(valueOf(t0, x.key), valueOf(t1, x.key)));
      out.push("## Что получилось", moved.length ? tableMd(["что", "было", "стало"], moved.slice(0, 40).map((x) => [nameOf(t0, x, main), show(valueOf(t0, x.key), x.fmt), show(valueOf(t1, x.key), x.fmt)])) : "Ни один итог не изменился.");
      // «Зарабатываем» это доход или прибыль? Рядом с названным видно и то, что прямо из него считается
      const next = [...new Set(want.flatMap((k) => t0.engine.users.get(k) ?? []))].filter((k) => !want.includes(k)).map((k) => byKey(t0, k)).filter((x) => x?.label && !same(valueOf(t0, x.key), valueOf(t1, x.key))).slice(0, 5);
      if (next.length) out.push("## Заодно изменилось", tableMd(["что", "было", "стало"], next.map((x) => [nameOf(t0, x, main), show(valueOf(t0, x.key), x.fmt), show(valueOf(t1, x.key), x.fmt)])));
    } else out.push("## Сейчас в таблице", tableMd(["что", "значение"], picks.slice(0, 40).map((x) => [nameOf(t0, x, main), show(valueOf(t0, x.key), x.fmt)])));
  }
  const all = [...notes, ...troubles(t1)];
  if (all.length) out.push("## На что посмотреть", all.map((n) => `- ${n}`).join("\n"));
  return out.join("\n\n");
}
export function troubles(t) {
  const out = [];
  const few = (l) => l.slice(0, 5).join(", ") + (l.length > 5 ? ` и ещё ${l.length - 5}` : "");
  if (t.fresh?.size) out.push(`Не пересчиталось и осталось старым: ${few([...t.fresh.keys()])}. Причина: ${[...new Set(t.fresh.values())].slice(0, 2).join("; ")}`);
  const broken = [...(t.now ?? [])].filter(([k, v]) => isErr(v) && !isErr(t.engine.saved(k)));
  if (broken.length) out.push(`Появились ошибки: ${few(broken.map(([k, v]) => `${k} ${v.err}`))}`);
  if (t.off.length) out.push(`Ещё до изменений книга записана непересчитанной, мой счёт отличается: ${few(t.off.map((x) => x.key))}`);
  return out;
}

// ---------- обратно в Excel ----------
export async function saveBook(t, extra = []) {
  const map = new Map();
  for (const [k, v] of [...(t.now ?? []), ...t.set]) {
    const i = k.lastIndexOf("!");
    const s = k.slice(0, i);
    if (t.book.sheets.find((x) => x.name === s)?.cells.has(k.slice(i + 1)) && !(v === t.engine.saved(k))) map.set(s, (map.get(s) ?? new Map()).set(k.slice(i + 1), v));
  }
  return patchBook(t.book, map, extra);
}
export function variantsSheet(t, keys, picks, list) {
  const cols = [...keys, ...picks].map((k) => byKey(t, k));
  return { name: "Варианты", rows: [cols.map((x) => ({ v: nameOf(t, x), bold: true })), ...list.map((r) => cols.map((x) => ({ v: valueOf(r, x.key), fmt: x.fmt })))] };
}

// ---------- общий вид «таблица/1» ----------
const KIND = (v, fmt) => (v === null ? null : isErr(v) ? "ошибка" : typeof v === "boolean" ? "да/нет" : typeof v === "string" ? "текст" : isDate(fmt) ? "дата" : "число");
export function toTable(t) {
  const plain = (v, k) => (k === "ошибка" ? v.err : k === "дата" ? toDate(v).toISOString().slice(0, v % 1 ? 19 : 10) : v);
  return {
    "форма": "таблица/1", "файл": t.name, ...(t.book.names.size ? { "имена": Object.fromEntries(t.book.names) } : {}),
    "листы": t.book.sheets.filter((s) => s.path).map((s) => ({
      "имя": s.name,
      "ячейки": Object.fromEntries([...s.cells].map(([a, c]) => {
        const v = valueOf(t, `${s.name}!${a}`);
        const k = KIND(v, c.fmt) ?? "число";
        return [a, { "вид": k, "значение": plain(v, k), "формула": c.f === undefined ? null : `=${c.f}`, "формат": c.fmt, ...(c.label ? { "подпись": c.label } : {}), ...(c.array ? { "массив": c.array } : {}), ...(c.spill ? { "часть": c.spill } : {}) }];
      })),
      "объединения": s.merges.map((m) => m.map(([r, c]) => addr(r, c)).join(":")),
    })),
  };
}
const FORMAT = (x) => x["формат"] ?? (x["единица"] === "%" ? "0.00%" : x["вид"] === "дата" ? "dd.mm.yyyy" : x["вид"] === "число" && !Number.isInteger(x["значение"]) ? "#,##0.00" : "General");
export async function fromTable(json) {
  if (json["форма"] !== "таблица/1") throw new Error("Жду вид «таблица/1»");
  const taken = new Set();
  const doubts = [];
  const sheets = json["листы"].map((s, i) => {
    const base = String(s["имя"] || `Лист ${i + 1}`).replace(/[[\]*?:/\\]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || `Лист ${i + 1}`;
    let name = base;
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${base.slice(0, 28)} ${k}`;
    taken.add(name.toLowerCase());
    const rows = [];
    for (const [a, x] of Object.entries(s["ячейки"])) {
      const [r, c] = split(a);
      let v = x["значение"];
      if (x["вид"] === "дата" && typeof v === "string") {
        const [y, m, d, h = 0, n = 0, z = 0] = v.match(/\d+/g).map(Number);
        v = toSerial(y, m, d) + (h * 3600 + n * 60 + z) / 86400;
      }
      if (x["вид"] === "ошибка") v = { err: v };
      while (rows.length < r) rows.push([]);
      const row = rows[r - 1];
      while (row.length < c) row.push(null);
      row[c - 1] = { v, f: x["формула"]?.replace(/^=/, "") || undefined, fmt: FORMAT(x), array: x["массив"], bold: r <= (s["шапка"] ?? 0) };
      if (x["похоже_на_формулу"]) doubts.push([name, a, `похоже на формулу: ${typeof x["похоже_на_формулу"] === "string" ? x["похоже_на_формулу"] : JSON.stringify(x["похоже_на_формулу"])}`]);
    }
    for (const d of s["сомнения"] ?? []) doubts.push([name, d["ячейка"] ?? "", d["что"] ?? ""]);
    return { name, rows, merges: s["объединения"] ?? [] };
  });
  if (doubts.length) sheets.push({ name: "Проверить", rows: [["лист", "ячейка", "что проверить"].map((v) => ({ v, bold: true })), ...doubts] });
  return makeBook(sheets, new Map(Object.entries(json["имена"] ?? {})));
}

// Тот же справочник заметкой: что вписано руками, что считается и как
export function noteOf(t) {
  const out = [`# ${t.name}`, `Формул: ${t.engine.nodes.size}. Без изменений сошлись с Excel: ${t.engine.nodes.size - t.off.length - t.stuck.size}.${t.stuck.size ? ` Не умею считать: ${t.stuck.size} (${[...new Set(t.stuck.values())].slice(0, 3).join("; ")}).` : ""}`];
  for (const s of t.book.sheets) {
    const mine = t.list.filter((x) => x.sheet === s.name);
    if (!mine.length) continue;
    out.push(`## ${s.name}`);
    const inputs = mine.filter((x) => x.kind === "вход");
    if (inputs.length) out.push("### Вписано руками", tableMd(["ячейка", "что это", "значение", "влияет на расчёт"], inputs.map((x) => [x.a, x.label || "без подписи", show(valueOf(t, x.key), x.fmt), x.used ? "да" : "нет"])));
    const sums = mine.filter((x) => x.kind !== "вход");
    const word = (sheet, a) => {
      const x = byKey(t, `${sheet ?? s.name}!${a}`);
      return x?.label ? `[${x.label}]` : a;
    };
    if (sums.length) out.push("### Считается", tableMd(["ячейка", "что это", "значение", "формула", "словами"], sums.map((x) => {
      const f = x.cell.f;
      let w = "";
      try {
        w = f === undefined ? "" : inWords(f, word);
      } catch {}
      return [x.a, `${x.label || "без подписи"}${x.kind === "итог" ? " (итог)" : ""}`, show(valueOf(t, x.key), x.fmt), f === undefined ? x.cell.odd : `=${f}`, w];
    })));
  }
  return `${out.join("\n\n")}\n`;
}
