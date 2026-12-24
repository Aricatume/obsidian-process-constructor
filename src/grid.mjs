// Где в листе таблица: шапка, последняя строка с данными, строка «Итого».
// Одинаково для Excel и csv. grid: { rows: Map(строка -> Map(столбец -> ячейка)), merges, high }
import { split } from "./xlsx.mjs";
import { isBlank, isOrdinal, listed, numberOf, plain, stem, tidy, Trouble } from "./values.mjs";

export function gridOf(sheet) {
  const rows = new Map();
  let high = 0;
  for (const [a, cell] of sheet.cells) {
    const [r, c] = split(a);
    if (!rows.has(r)) rows.set(r, new Map());
    rows.get(r).set(c, cell);
    high = Math.max(high, r);
  }
  return { rows, merges: sheet.merges, high };
}
export const gridOfCsv = (list) => ({
  rows: new Map(list.map((r, i) => [i + 1, new Map(r.cells.map((v, c) => [c + 1, { v: v === "" ? null : v, fmt: "General" }]))])),
  merges: [], high: list.length,
});
export const cellAt = (g, r, c) => g.rows.get(r)?.get(c);
export const mergeAt = (g, r, c) => g.merges.find(([[r1, c1], [r2, c2]]) => r >= r1 && r <= r2 && c >= c1 && c <= c2);
const textAt = (g, r, c) => {
  const v = cellAt(g, r, c)?.v;
  return typeof v === "string" && tidy(v) ? tidy(v) : "";
};

// Названия колонок в строке r. Шапка в два этажа даёт «НДС» и полное «Сумма НДС»
function namesAt(g, r) {
  const wide = g.merges.filter(([[r1], [r2]]) => r1 <= r && r2 >= r - 1);
  const over = (y, c) => wide.find(([[r1, c1], [r2, c2]]) => y >= r1 && y <= r2 && c >= c1 && c <= c2);
  const cols = new Set([...(g.rows.get(r)?.keys() ?? []), ...wide.filter(([[r1], [r2]]) => r1 <= r && r2 >= r).map(([[, c1]]) => c1)]);
  const out = [];
  for (const c of [...cols].sort((a, b) => a - b)) {
    const m = over(r, c);
    if (m && m[0][1] !== c) continue;
    const own = m ? textAt(g, ...m[0]) : textAt(g, r, c) || (typeof cellAt(g, r, c)?.v === "number" ? String(cellAt(g, r, c).v) : "");
    if (!own) continue;
    const top = !m || m[0][0] === r ? over(r - 1, c) : null;
    const up = top && top[0][1] < top[1][1] ? textAt(g, ...top[0]) : "";
    out.push({ c, own, full: up && up !== own ? `${up} ${own}` : own, ordinal: isOrdinal(own) });
  }
  return out;
}
// Колонки, которые стоят рядом: таблица сбоку в шапку не попадает
function together(cols, near) {
  const parts = [];
  for (const x of cols) parts.length && x.c - parts.at(-1).at(-1).c <= 2 ? parts.at(-1).push(x) : parts.push([x]);
  return parts.sort((a, b) => near(b) - near(a))[0] ?? [];
}

// Поле записи -> колонка. Сначала точное имя, потом без уточнения «, руб.». Два подходящих столбца это вопрос, а не выбор наугад
export function columnsFor(cols, fields) {
  const map = new Map();
  const unsure = [];
  const taken = new Set();
  const take = (f, hits) => {
    if (hits.length === 1 && !taken.has(hits[0].c)) {
      map.set(f, hits[0]);
      taken.add(hits[0].c);
      return true;
    }
    return hits.length > 1;
  };
  const rules = [
    (f) => (x) => tidy(x.full).toLowerCase() === tidy(f).toLowerCase() || tidy(x.own).toLowerCase() === tidy(f).toLowerCase(),
    (f) => (x) => (!x.ordinal || isOrdinal(f)) && plain(x.full) === plain(f),
    (f) => (x) => !x.ordinal && plain(x.own) === plain(f),
    (f) => (x) => !x.ordinal && stem(f) !== "" && (stem(x.own) === stem(f) || stem(x.full) === stem(f)),
  ];
  const open = new Set(fields);
  for (const rule of rules) for (const f of [...open]) {
    const hits = cols.filter((x) => rule(f)(x));
    if (!take(f, hits)) continue;
    open.delete(f);
    if (hits.length > 1) unsure.push({ field: f, columns: hits.map((x) => x.full) });
  }
  return { map, unsure, missing: [...open] };
}

export function findHead(g, fields) {
  let best = null;
  for (let r = 1; r <= Math.min(g.high, 60); r++) {
    const all = namesAt(g, r);
    if (!all.length) continue;
    const hit = (part) => columnsFor(part, fields).map.size;
    const cols = together(all, hit);
    const n = hit(cols);
    // Нижний этаж шапки точнее верхнего
    if (n && (!best || n > best.n || (n === best.n && r === best.row + 1))) best = { row: r, cols, n };
  }
  return best && { row: best.row, cols: best.cols, ...columnsFor(best.cols, fields) };
}
// Шапка, когда названий колонок никто не сказал: первая строка из слов, под которой лежат данные
export function guessHead(g) {
  const lines = [];
  for (let r = 1; r <= Math.min(g.high, 60); r++) {
    const cols = together(namesAt(g, r), (p) => p.length);
    if (cols.length) lines.push({ row: r, cols, words: cols.filter((x) => numberOf(x.own) === null).length });
  }
  const top = Math.max(0, ...lines.map((l) => l.words));
  for (const l of lines) {
    if (l.words < 2 || l.words < top * 0.6 || l.words < l.cols.length) continue;
    const under = lines.find((x) => x.row === l.row + 1);
    // Второй этаж шапки: своих слов меньше, а с верхним этажом названий больше
    if (under && under.words === under.cols.length && under.cols.some((x) => x.full !== x.own)) return { row: under.row, cols: under.cols };
    return { row: l.row, cols: l.cols };
  }
  return null;
}

const TOTAL = /^(итого|итог|всего|total|grand total)(?!\p{L})/iu;
const SIGN = /^(составил|проверил|утвер|согласован|подпис|главный бухгалтер|гл\.|директор|генеральный|руководител|примечани|м\.\s?п|\*)/i;
export function rowFacts(g, cols, r) {
  let [filled, words, formulas, first] = [0, 0, 0, ""];
  for (const { c, ordinal } of cols) {
    const x = cellAt(g, r, c);
    if (!x) continue;
    if (typeof x.v === "string" && !first) first = tidy(x.v);
    if (x.f !== undefined || x.from) formulas++;
    else if (!isBlank(x.v) && !(ordinal && numberOf(x.v) !== null)) {
      filled++;
      if (typeof x.v === "string" && numberOf(x.v) === null) words++;
    }
  }
  return { filled, words, formulas, first, total: TOTAL.test(first) && words <= 1, sign: SIGN.test(first) };
}

// Строки с данными под шапкой. Ниже могут быть «Итого», подписи и другая таблица, они данными не считаются
export function dataRows(g, head) {
  const facts = [];
  for (let r = head.row + 1; r <= g.high; r++) {
    const f = rowFacts(g, head.cols, r);
    if (f.filled || f.total) facts.push({ r, ...f });
  }
  const sizes = facts.filter((f) => !f.total).map((f) => f.filled).sort((a, b) => a - b);
  const usual = sizes[sizes.length >> 1] ?? 0;
  const numeric = facts.some((f) => !f.total && f.words < f.filled);
  const out = [];
  let prev = head.row;
  let after = false;
  const totals = [];
  for (const f of facts) {
    if (f.total) {
      totals.push(f.r);
      after = true;
      continue;
    }
    // После пропуска или итога строка должна быть похожа на остальные, иначе это уже подпись или другая таблица
    const gap = f.r > prev + 1 || after;
    if (gap && (f.sign || f.filled < Math.max(1, usual * 0.75) || (numeric && f.words === f.filled))) break;
    if (f.sign && f.filled < usual) break;
    const repeat = head.cols.every((x) => plain(cellAt(g, f.r, x.c)?.v ?? "") === plain(x.own));
    prev = f.r;
    after = false;
    if (!repeat) out.push(f.r);
  }
  return { rows: out, last: out.at(-1) ?? head.row, first: head.row + 1, totals };
}

export function noHead(name, fields, seen) {
  return new Trouble("шапка", `В файле «${name}» нет таблицы с такими колонками: ${listed(fields)}.${seen?.length ? ` Нашлись колонки: ${listed(seen.map((x) => x.full))}.` : ""}`);
}
