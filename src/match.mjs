// Сверка двух таблиц по ключу. Считает и сравнивает код: одинаковое, расхождения, чего нет с одной и с другой стороны.
import { readBook } from "./xlsx.mjs";
import { computed } from "./settle.mjs";
import { delimiterOf, parseCsv, plainDecode } from "./csv.mjs";
import { cellAt, columnsFor, dataRows, findHead, gridOf, gridOfCsv, guessHead, noHead } from "./grid.mjs";
import { cellValue, isBlank, isOrdinal, keyPart, listed, numberOf, plain, sameValue, serialOf, shown, Trouble } from "./values.mjs";

// Любая таблица -> { name, head: [названия], rows: [{ row, v: { название: значение } }] }
// source: байты .xlsx или csv, { text } уже раскодированный, вид «таблица/1» или список записей
export async function tableOf(source, { name = source?.name ?? "таблица", sheet = null, fields = [], decode = plainDecode } = {}) {
  if (Array.isArray(source)) {
    const head = [...new Set(source.flatMap((r) => Object.keys(r)))];
    return { name, head, rows: source.map((v, i) => ({ row: i + 1, v })) };
  }
  if (source?.head && source.rows) return source;
  let sheets;
  let old = false;
  let dead = 0;
  const bytes = source instanceof Uint8Array ? source : source instanceof ArrayBuffer ? new Uint8Array(source) : null;
  if (bytes && ((bytes[0] === 0x50 && bytes[1] === 0x4b) || bytes[0] === 0xd0 && bytes[1] === 0xcf)) {
    const book = await readBook(bytes);
    dead = computed(book);
    old = book.date1904;
    sheets = book.sheets.filter((s) => s.path && (sheet ? s.name === sheet : !s.hidden)).map((s) => ({ name: s.name, g: gridOf(s) }));
    if (sheet && !sheets.length) throw new Trouble("лист", `В «${name}» нет листа «${sheet}».`);
  } else if (source?.["форма"] === "таблица/1") {
    sheets = source["листы"].map((s) => ({ name: s["имя"], g: gridOf({
      cells: new Map(Object.entries(s["ячейки"]).map(([a, x]) => [a, x["вид"] === "дата" ? { v: serialOf(String(x["значение"])), fmt: "dd.mm.yyyy" } : { v: x["значение"], fmt: "General" }])),
      merges: (s["объединения"] ?? []).map((m) => m.split(":").map((a) => [Number(a.match(/\d+/)[0]), [...a.match(/[A-Z]+/)[0]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)])),
    }) }));
  } else {
    const { text, delimiter } = bytes ? decode(bytes) : typeof source === "string" ? { text: source } : source;
    const d = delimiter ?? delimiterOf(text, name);
    if (!d) throw new Trouble("не таблица", `«${name}» не похож на таблицу: не видно, чем разделены колонки.`);
    sheets = [{ name: null, g: gridOfCsv(parseCsv(text, d)) }];
  }
  let best = null;
  for (const s of sheets) {
    const head = (fields.length && findHead(s.g, fields)) || guessHead(s.g);
    if (!head) continue;
    const { rows } = dataRows(s.g, head);
    const score = (head.map?.size ?? 0) * 1e6 + rows.length;
    if (!best || score > best.score) best = { ...s, head, rows, score };
  }
  if (!best) throw new Trouble("шапка", `В «${name}» не нашлась таблица с названиями колонок.`);
  const { head, g } = best;
  // Две колонки с одним названием различает верхний этаж шапки, а если его нет, то номер
  const names = new Map();
  for (const x of head.cols) {
    const base = head.cols.filter((y) => plain(y.own) === plain(x.own)).length > 1 ? x.full : x.own;
    let nm = base;
    for (let k = 2; [...names.values()].includes(nm); k++) nm = `${base} ${k}`;
    names.set(x.c, nm);
  }
  return { name, sheet: best.name, dead, head: [...names.values()], rows: best.rows.map((r) => ({ row: r, v: Object.fromEntries([...names].map(([c, nm]) => [nm, cellValue(cellAt(g, r, c), old).v])) })) };
}

// key: колонка, список колонок или { a, b }, если они называются по-разному. fields: пары для сравнения { "Сумма": "Итого" } или список
// within: на сколько могут расходиться числа (по умолчанию меньше копейки)
export async function match(a, b, { key, fields = null, within = 0.005, names = ["А", "Б"], decode, sheets = [] } = {}) {
  if (!key || (Array.isArray(key) && !key.length)) throw new Trouble("ключ", "Назовите колонку, по которой сверять: например, номер счёта.");
  const pair = !Array.isArray(key) && typeof key === "object" ? [[key.a].flat(), [key.b].flat()] : [[key].flat(), [key].flat()];
  if (pair[0].length !== pair[1].length) throw new Trouble("ключ", "Для сверки нужно одинаковое число колонок с обеих сторон.");
  const [A, B] = await Promise.all([a, b].map((s, i) => tableOf(s, { name: s?.name ?? names[i], fields: pair[i], decode, sheet: sheets[i] ?? null })));
  const cols = (t) => t.head.map((h, c) => ({ c, own: h, full: h, ordinal: isOrdinal(h) }));
  const keys = [A, B].map((t, i) => {
    const { map, unsure } = columnsFor(cols(t), pair[i]);
    const lost = pair[i].filter((k) => !map.has(k));
    const two = unsure.find((u) => lost.includes(u.field));
    if (two) throw new Trouble("ключ", `В «${t.name}» колонке «${two.field}» подходят сразу несколько: ${listed(two.columns)}.`);
    if (lost.length) throw noHead(t.name, lost, cols(t));
    return pair[i].map((k) => map.get(k).own);
  });
  // Что сравнивать: общие колонки, кроме ключа и номера по порядку
  const pairs = [];
  const unused = { a: [], b: [] };
  const restA = cols(A).filter((x) => !x.ordinal && !keys[0].includes(x.own));
  const restB = cols(B).filter((x) => !x.ordinal && !keys[1].includes(x.own));
  if (fields) {
    const want = Array.isArray(fields) ? fields.map((f) => [f, f]) : Object.entries(fields);
    for (const [x, y] of want) {
      const [p, q] = [columnsFor(restA, [x]).map.get(x), columnsFor(restB, [y]).map.get(y)];
      if (!p || !q) throw new Trouble("колонка", `В «${(p ? B : A).name}» нет колонки «${p ? y : x}».`);
      pairs.push([p.own, q.own]);
    }
  } else {
    const { map } = columnsFor(restB, restA.map((x) => x.own));
    for (const x of restA) map.has(x.own) ? pairs.push([x.own, map.get(x.own).own]) : unused.a.push(x.own);
    unused.b = restB.filter((x) => !pairs.some(([, q]) => q === x.own)).map((x) => x.own);
  }

  const groups = [A, B].map((t, i) => {
    const m = new Map();
    const none = [];
    for (const r of t.rows) {
      const parts = keys[i].map((k) => keyPart(r.v[k]));
      if (parts.some((p) => p === "")) none.push(r);
      else m.set(parts.join("\n"), [...(m.get(parts.join("\n")) ?? []), r]);
    }
    return { m, none };
  });
  const said = (r, i) => keys[i].map((k) => shown(r.v[k])).join(", ");
  const compare = (x, y) => pairs.flatMap(([p, q]) => {
    const [u, w] = [x.v[p], y.v[q]];
    if (sameValue(u, w, within)) return [];
    const [n, k] = [numberOf(u), numberOf(w)];
    return [{ field: p, a: u ?? null, b: w ?? null, delta: n !== null && k !== null ? Number((k - n).toFixed(6)) : null }];
  });
  const out = { same: [], differ: [], onlyA: [], onlyB: [], noKey: { a: groups[0].none, b: groups[1].none }, repeats: [], maybe: [], compared: pairs, unused };
  for (const [k, list] of groups[0].m) {
    const other = [...(groups[1].m.get(k) ?? [])];
    if (list.length > 1 || other.length > 1) out.repeats.push({ key: said(list[0], 0), a: list.map((r) => r.row), b: other.map((r) => r.row) });
    // Один ключ на нескольких строках: сначала пары, где всё сошлось, потом самые похожие
    const left = [...list];
    const all = left.flatMap((x) => other.map((y) => ({ x, y, d: compare(x, y) }))).sort((p, q) => p.d.length - q.d.length);
    const done = new Set();
    for (const { x, y, d } of all) {
      if (done.has(x) || done.has(y)) continue;
      done.add(x).add(y);
      const one = { key: said(x, 0), a: x, b: y };
      d.length ? out.differ.push({ ...one, diffs: d }) : out.same.push(one);
    }
    for (const x of left) if (!done.has(x)) out.onlyA.push({ key: said(x, 0), a: x });
    for (const y of other) if (!done.has(y)) out.onlyB.push({ key: said(y, 1), b: y });
  }
  for (const [k, list] of groups[1].m) if (!groups[0].m.has(k)) {
    if (list.length > 1) out.repeats.push({ key: said(list[0], 1), a: [], b: list.map((r) => r.row) });
    for (const y of list) out.onlyB.push({ key: said(y, 1), b: y });
  }
  const byRow = (side) => (p, q) => p[side].row - q[side].row;
  for (const k of ["same", "differ", "onlyA"]) out[k].sort(byRow("a"));
  out.onlyB.sort(byRow("b"));
  out.maybe = guesses(out, keys, compare, pairs);
  out.say = summary(out, A, B);
  return out;
}

// Похожие строки без пары: одна опечатка в ключе или совпало всё остальное. Сами не сводятся, решает человек
function guesses({ onlyA, onlyB }, keys, compare, pairs) {
  if (onlyA.length * onlyB.length > 250000) return [];
  const id = (r, i) => keys[i].map((k) => keyPart(r.v[k])).join("\n");
  const out = [];
  for (const x of onlyA) for (const y of onlyB) {
    const [p, q] = [id(x.a, 0), id(y.b, 1)];
    const full = pairs.filter(([u, w]) => !isBlank(x.a.v[u]) && !isBlank(y.b.v[w]));
    const equal = full.filter(([u, w]) => sameValue(x.a.v[u], y.b.v[w])).length;
    const typo = Math.min(p.length, q.length) >= 4 && near(p, q);
    const rest = full.length >= 2 && equal === full.length;
    // Соседние номера 101 и 102 тоже отличаются одним знаком, поэтому опечатка считается, только если сошлось и ещё что-то
    if (rest || (typo && equal > 0 && equal >= full.length / 2)) out.push({ a: x.a, b: y.b, keyA: x.key, keyB: y.key, why: typo ? "в ключе отличается один знак" : "ключ другой, остальное совпало", diffs: compare(x.a, y.b) });
  }
  return out;
}
// Замена, вставка, пропуск или перестановка одного знака
export function near(p, q) {
  if (p === q || Math.abs(p.length - q.length) > 1) return p === q;
  let i = 0;
  while (p[i] === q[i] && i < p.length) i++;
  const tail = (x, n) => x.slice(i + n);
  return tail(p, 1) === tail(q, 1) || tail(p, 1) === tail(q, 0) || tail(p, 0) === tail(q, 1) || (p[i] === q[i + 1] && p[i + 1] === q[i] && tail(p, 2) === tail(q, 2));
}

function summary(m, A, B) {
  const out = [`Сошлось: ${m.same.length}. Расходится: ${m.differ.length}. Только в «${A.name}»: ${m.onlyA.length}. Только в «${B.name}»: ${m.onlyB.length}.`];
  if (!m.compared.length) out.push("Общих колонок кроме ключа нет, сверено только наличие строк.");
  if (m.repeats.length) out.push(`Один ключ на нескольких строках: ${listed(m.repeats.slice(0, 5).map((r) => r.key))}${m.repeats.length > 5 ? " и другие" : ""}.`);
  for (const [t, list] of [[A, m.noKey.a], [B, m.noKey.b]]) if (list.length) out.push(`В «${t.name}» без ключа строк: ${list.length} (${list.slice(0, 5).map((r) => r.row).join(", ")}${list.length > 5 ? "…" : ""}), они не сверены.`);
  for (const t of [A, B]) if (t.dead) out.push(`В «${t.name}» не посчитаны формулы: ${t.dead}. Откройте файл в Excel, сохраните и сверьте ещё раз.`);
  if (m.maybe.length) out.push(`Похоже на одно и то же, но ключ разный: ${m.maybe.slice(0, 5).map((x) => `«${x.keyA}» и «${x.keyB}»`).join(", ")}${m.maybe.length > 5 ? " и другие" : ""}. Посмотрите сами.`);
  return out.join("\n");
}

// Итог сверки строками: годится и для заметки, и для листа Excel (makeBook)
export function matchRows(m) {
  const cell = (v) => (typeof v === "number" ? v : shown(v));
  const rows = [["Ключ", "Что", "Колонка", "А", "Б", "Разница", "Строка А", "Строка Б"]];
  for (const x of m.differ) for (const d of x.diffs) rows.push([x.key, "расходится", d.field, ...[d.a, d.b].map((v) => (d.delta === null ? cell(v) : numberOf(v))), d.delta ?? "", x.a.row, x.b.row]);
  for (const x of m.onlyA) rows.push([x.key, "нет в Б", "", "", "", "", x.a.row, ""]);
  for (const x of m.onlyB) rows.push([x.key, "нет в А", "", "", "", "", "", x.b.row]);
  return rows;
}
