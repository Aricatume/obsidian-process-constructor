// Клетки -> таблица/1. Общий вид с процессом «Таблица Excel»: оттуда таблица собирается в xlsx без переделки.
// Вид значения решает вся колонка, а не одна клетка. Что из ряда выбивается, попадает в «сомнения».
import * as Q from "./questions.mjs";
export const letter = (c) => (c > 26 ? letter(Math.floor((c - 1) / 26)) : "") + String.fromCharCode(65 + ((c - 1) % 26));
export const a1 = (r, c) => `${letter(c)}${r}`;

// ---------- одно значение ----------
const MONTHS = ["янв", "фев", "мар", "апр", "ма", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const UNIT = /₽|руб(?:\.|лей|ля|ль)?|\$|€|£|USD|EUR|RUB|RUR|тыс\.?|млн\.?|шт\.?|кг|мл|г\.?|л\.?|м²|м³|м\.?|%/i;
const unitOf = (s) => {
  const u = s.match(new RegExp(`^(?:${UNIT.source})$`, "i"))?.[0];
  return u ? (/^(руб|₽|rub|rur)/i.test(u) ? "₽" : u.replace(/\.$/, "")) : null;
};
const DASH = /^(?:[-–—−]+|н\/д|n\/a|нет данных|х|x)$/i;

export function number(text) {
  let s = text.replace(/[\u00a0\u2009\u202f]/g, " ").trim();
  let unit = null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) [sign, s] = [-1, s.slice(1, -1).trim()];
  const tail = s.match(/^(.*?[\d)])\s*([^\d\s()][^\d]*)$/);
  if (tail) {
    if (!(unit = unitOf(tail[2].trim()))) return null;
    s = tail[1];
  }
  const lead = s.match(/^([$€£₽])\s*(.+)$/);
  if (lead) [unit, s] = [lead[1], lead[2]];
  if (/^[-−–]\s?\d/.test(s)) [sign, s] = [-sign, s.replace(/^[-−–]\s?/, "")];
  s = s.replace(/^\+/, "");
  if (!/^\d[\d ,.'’]*$/.test(s) || /[,.]$/.test(s)) return null;
  if (/^0\d/.test(s) || /^\d{10,}$/.test(s)) return null; // коды, ИНН и счета это не числа
  let unsure = false;
  if (/[ '’]/.test(s)) {
    if (!/^\d{1,3}(?:[ '’]\d{3})+(?:[.,]\d+)?$/.test(s)) return null;
    s = s.replace(/[ '’]/g, "");
  }
  const marks = [...s.matchAll(/[.,]/g)].map((m) => m[0]);
  if (marks.length > 1) {
    const last = marks.at(-1);
    if (marks.every((m) => m === last)) {
      if (!/^\d{1,3}(?:[.,]\d{3})+$/.test(s)) return null;
      s = s.replace(/[.,]/g, "");
    } else {
      if (marks.filter((m) => m === last).length > 1) return null;
      s = s.replace(last === "," ? /\./g : /,/g, "").replace(",", ".");
    }
  } else if (marks.length) {
    unsure = /^[1-9]\d{0,2}[.,]\d{3}$/.test(s) ? marks[0] : false; // 1,234 это тысяча или один с дробью?
    s = s.replace(",", ".");
  }
  const v = sign * Number(s);
  return Number.isFinite(v) ? { v, unit, unsure, dec: s.split(".")[1]?.length ?? 0, mark: marks.at(-1) ?? null } : null;
}

export function date(text) {
  const s = text.trim().replace(/\s*(г\.?|года)$/i, "");
  let m;
  const make = (y, mo, d, unsure = false) => {
    const t = new Date(Date.UTC(y, mo - 1, d));
    return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { v: t.toISOString().slice(0, 10), unsure } : null;
  };
  const year = (y) => (y.length === 2 ? 2000 + Number(y) : Number(y));
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) return make(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/))) return make(year(m[3]), +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/))) return +m[2] > 12 ? make(year(m[3]), +m[1], +m[2]) : make(year(m[3]), +m[2], +m[1], +m[1] <= 12 && m[1] !== m[2]);
  if ((m = s.match(/^(\d{1,2})\s+([а-я]{3,})\.?\s+(\d{4})$/i))) {
    const k = MONTHS.findIndex((x) => m[2].toLowerCase().startsWith(x));
    return k >= 0 ? make(+m[3], k + 1, +m[1]) : null;
  }
  return null;
}

// ---------- клетки одной таблицы на одной странице ----------
export function sheet(raw, { n, line }) {
  // пустые ряды и колонки по краям это поля плашки
  const rs = raw.cells.filter((c) => c.text);
  const g = { ...raw };
  if (rs.length) {
    const [r0, r1] = [Math.min(...rs.map((c) => c.r)), Math.max(...rs.map((c) => c.r + c.rs))];
    g.cells = raw.cells.filter((c) => c.r >= r0 && c.r < r1).map((c) => ({ ...c, r: c.r - r0, rs: Math.min(c.rs, r1 - c.r) }));
    g.nr = r1 - r0;
    if (raw.head) g.head = Math.max(0, raw.head - r0);
  }
  const tall = Array.from({ length: g.nr }, (_, r) => Math.max(1, ...g.cells.filter((c) => c.r === r && c.rs === 1).map((c) => c.lines.length)));
  const first = [];
  tall.reduce((sum, t, r) => ((first[r] = sum + 1), sum + t), line);
  const cells = g.cells.map((c) => ({ ...c, page: n, line: first[c.r], lines: undefined }));
  return {
    ...g, cells, page: n, first: line + 1, lines: tall.reduce((a, b) => a + b, 0),
    fix(f) { for (const c of cells) c.text = f(c.text); },
  };
}

const row = (g, r) => g.cells.filter((c) => c.r === r && c.text).sort((a, b) => a.c - b.c);
const valued = (t) => !!(number(t) || date(t)) || /^\d{1,2}:\d{2}(:\d{2})?$|^\d{5,}$/.test(t.trim()); // время и длинный код тоже данные, а не название

function headOf(g) {
  if (g.nr < 2) return 0;
  let n = g.head ?? 0;
  if (!n) {
    const top = row(g, 0);
    if (!top.length) return 0;
    const rest = Array.from({ length: g.nr - 1 }, (_, r) => row(g, r + 1)).filter((r) => r.length);
    const bold = top.every((c) => c.bold) && !top.some((c) => valued(c.text)) && rest.some((r) => !r.every((c) => c.bold));
    const words = top.length >= Math.min(2, g.nc) && !top.some((c) => valued(c.text));
    const below = top.some((c) => rest.filter((r) => r.some((x) => x.c === c.c && valued(x.text))).length > rest.length * 0.5);
    if (bold || (words && (below || top.length === g.nc || (top.length === g.nc - 1 && top[0].c === 1)))) n = 1;
  }
  if (!n) return 0;
  // шапка в несколько рядов: общая клетка сверху, уточнения под ней
  const top = g.cells.filter((c) => c.r === 0);
  n = Math.max(n, ...top.map((c) => (c.rs < g.nr ? c.rs : 1)));
  if (n === 1 && g.nr > 2 && top.some((c) => c.cs > 1 && c.cs < g.nc) && !row(g, 1).some((c) => valued(c.text))) n = 2;
  return Math.min(n, g.nr - 1);
}

const names = (g, head) => Array.from({ length: g.nc }, (_, c) => {
  const own = g.cells.filter((x) => x.r < head && x.c <= c && x.c + x.cs > c && x.text).sort((a, b) => a.r - b.r).map((x) => x.text);
  return [...new Set(own)].join(" ");
});

const near = (a, b) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < (i === 0 || i === a.length - 1 ? 12 : 9));

const sheetBefore = (blocks, b) => blocks[blocks.indexOf(b) - 1]?.sheet?.nc === b.sheet.nc;

// ---------- таблица через несколько страниц ----------
export async function joinSheets(blocks, { ask, doubts, reread }) {
  // шапка, которую уже видели в этом документе, узнаётся и там, где признаков шапки нет
  const line = (g) => row(g, 0).map((c) => c.text).join("|");
  const seen = new Set(blocks.filter((b) => b.sheet && headOf(b.sheet) === 1 && row(b.sheet, 0).length > 1).map((b) => line(b.sheet)));
  for (const { sheet: g } of blocks) if (g && g.nr > 1 && !headOf(g) && seen.has(line(g))) g.head = 1;
  for (const b of blocks) {
    const g = b.sheet;
    if (!g || headOf(g) || g.nr < 2) continue;
    // таблица сверху страницы может оказаться продолжением, о ней спросят ниже
    if (g.first === 1 && g.page > 1 && sheetBefore(blocks, b)) continue;
    // числа в первой строке не бывают названиями, об остальном код только догадывается
    const top = row(g, 0);
    if (!ask || !top.length || top.some((c) => valued(c.text))) continue;
    if ((await ask(Q.head(top.map((c) => c.text).join(" | ")))) === 0) {
      g.head = 1;
      doubts.push({ где: `стр. ${g.page}, строка ${g.first}`, что: `первую строку таблицы модель сочла шапкой: «${top.map((c) => c.text).join(" | ").slice(0, 80)}»`, мелочь: true });
    }
  }
  const out = [];
  const sheets = [];
  for (const b of blocks) {
    if (b.вид !== "таблица") { out.push(b); continue; }
    const g = b.sheet;
    const prev = out.findLast((x) => x.вид !== "картинка");
    const p = prev?.вид === "таблица" && prev.tail.page !== g.page && g.page - prev.tail.page === 1 && prev.sheet.nc === g.nc ? prev : null;
    if (p) {
      const [a, h] = [p.sheet, headOf(g)];
      const aHead = a.headRows ?? headOf(a);
      const same = h > 0 && names(g, h).join("|") === names(a, aHead).join("|");
      const kin = near(p.tail.xs, g.xs) || !g.ruled;
      let join = same;
      let drop = same ? h : 0;
      if (!same && kin) {
        // шапки нет или она другая: сравниваем, похожи ли клетки на те, что были
        const like = row(g, 0).filter((c) => a.cells.some((x) => x.r === a.nr - 1 && x.c === c.c && valued(x.text) === valued(c.text))).length;
        const sure = near(p.tail.xs, g.xs) && row(g, 0).some((c) => valued(c.text)) && like >= row(g, 0).length * 0.6;
        // тот же вопрос, что и про шапку: строка с названиями открывает новую таблицу, строка с данными продолжает прошлую
        const say = sure ? 1 : ask ? await ask(Q.head(row(g, 0).map((c) => c.text).join(" | "))) : null;
        join = say === 1;
        if (!sure) doubts.push({ где: `стр. ${g.page}, строка ${g.first}`, что: join ? "таблица приклеена к таблице с прошлой страницы" : "таблица похожа на продолжение таблицы с прошлой страницы, оставлена отдельно" });
      }
      if (join) {
        a.headRows = aHead;
        a.cells.push(...g.cells.filter((c) => c.r >= drop).map((c) => ({ ...c, r: c.r - drop + a.nr })));
        (a.снято ??= []).push(...g.cells.filter((c) => c.r < drop).map((c) => c.text));
        a.nr += g.nr - drop;
        a.fix = (f) => { for (const c of a.cells) c.text = f(c.text); };
        p.tail = g;
        (p.ещё ??= []).push(b.где);
        continue;
      }
    }
    out.push({ ...b, tail: g });
  }
  const count = new Map();
  let above = null;
  for (const b of out) {
    if (b.вид === "таблица") {
      const page = b.где.страница;
      count.set(page, (count.get(page) ?? 0) + 1);
      const s = await finish(b.sheet, `Стр ${page}, таблица ${count.get(page)}`, [b.где, ...(b.ещё ?? [])], doubts, reread);
      if (/^(таблица|table)\s*\d/i.test(above?.текст ?? "")) s.подпись = above.текст;
      sheets.push(s);
      b.лист = s.имя;
      b.текст = undefined;
      delete b.tail;
    }
    above = b;
  }
  return { sheets, blocks: out };
}

// ---------- виды, единицы, проверка сумм ----------
async function finish(g, name, places, doubts, reread) {
  const head = g.headRows ?? headOf(g);
  // на скане в колонке чисел попалось не число: читаем эту клетку ещё раз, разрешив только цифры
  for (let c = 0; c < g.nc; c++) {
    const own = g.cells.filter((x) => x.c === c && x.r >= head && x.text && x.box);
    if (own.length < 3 || own.filter((x) => number(x.text)).length < own.length * 0.6) continue;
    for (const x of own) if (!DASH.test(x.text) && (!number(x.text) || x.sure < 60)) {
      const got = await reread(x.page, x.box);
      if (got && number(got.text) && got.text !== x.text) [x.was, x.text, x.sure] = [x.text, got.text, Math.max(61, got.sure)];
    }
  }
  const own = [];
  const unsure = (cell, what) => own.push({ ячейка: cell, что: what });
  const alike = g.cells.filter((x) => x.r >= head && x.text).map((x) => number(x.text)).filter((x) => x && !x.unsure && x.dec > 0).map((x) => x.mark);
  const cols = names(g, head).map((n, c) => {
    const raw = g.cells.filter((x) => x.c === c && x.r >= head && x.text && !DASH.test(x.text));
    const nums = raw.map((x) => number(x.text));
    const dates = raw.map((x) => date(x.text));
    const share = (l) => l.filter(Boolean).length / (raw.length || 1);
    const kind = raw.length && share(nums) >= 0.6 ? "число" : raw.length && share(dates) >= 0.6 ? "дата" : "текст";
    const inHead = n.match(/[,(]\s*([^,()]+?)\)?\s*$/)?.[1];
    const unit = kind === "число" ? nums.find((x) => x?.unit)?.unit ?? (inHead ? unitOf(inHead.trim()) : null) : null;
    // что в этой колонке отделяет дробь: смотрим на клетки, где это видно однозначно
    const clear = nums.filter((x) => x && !x.unsure && x.dec > 0).map((x) => x.mark);
    const flip = raw.some((x) => { const m = x.text.match(/^(\d{1,2})\/(\d{1,2})\//); return m && +m[2] > 12; }); // месяц/день/год
    const sure = flip || raw.some((x) => +(x.text.match(/^(\d{1,2})\//)?.[1] ?? 0) > 12);
    return { name: n || `Колонка ${c + 1}`, kind, unit, mark: clear[0] ?? alike[0] ?? null, flip, sure };
  });
  const cells = {};
  const val = [];
  for (const x of [...g.cells].sort((a, b) => a.r - b.r || a.c - b.c)) {
    if (!x.text) continue;
    const col = cols[x.c];
    const key = a1(x.r + 1, x.c + 1);
    const cell = { вид: "текст", значение: x.text, текст: x.text, формула: null, формат: null, где: `стр. ${x.page}, строка ${x.line}` };
    if (x.r >= head && x.cs === 1) {
      const n = number(x.text);
      const d = date(x.text);
      if (d && col.kind !== "число") {
        [cell.вид, cell.значение] = ["дата", d.v];
        if (d.unsure && col.flip) cell.значение = d.v.replace(/-(\d\d)-(\d\d)$/, "-$2-$1");
        else if (d.unsure && !col.sure) unsure(key, `«${x.text}»: день и месяц можно прочитать наоборот`);
      } else if (n && (col.kind === "число" || (n.unit && col.kind === "текст"))) {
        let v = n.v;
        if (n.unsure) {
          // если рядом дробь отделяют другим знаком, то этот отделяет тысячи
          if (col.mark && col.mark !== n.unsure) v = Math.round(v * 1000);
          else if (!col.mark) unsure(key, `«${x.text}» прочитано как ${v}, но это может быть и ${Math.round(v * 1000)}`);
        }
        if ((n.unit ?? col.unit) === "%") {
          v = Number((v / 100).toPrecision(15));
          cell.единица = "%";
        }
        [cell.вид, cell.значение] = ["число", v];
        (val[x.r] ??= [])[x.c] = { v, dec: n.dec + ((n.unit ?? col.unit) === "%" ? 2 : 0), key };
      } else if (col.kind === "число" && !DASH.test(x.text) && !/^(итого|всего|total)/i.test(x.text)) unsure(key, `в колонке чисел стоит «${x.text.slice(0, 40)}»`);
      else if (col.kind === "дата" && !DASH.test(x.text)) unsure(key, `в колонке дат стоит «${x.text.slice(0, 40)}»`);
    }
    if (x.was !== undefined) {
      cell.было = x.was;
      unsure(key, `сначала прочитано «${x.was}», вторым чтением «${x.text}»`);
    }
    if (x.sure < 60) unsure(key, `прочитано с картинки неуверенно: «${x.text.slice(0, 40)}»`);
    // два куска в одной клетке: оба остаются
    if (cells[key]) cells[key] = { ...cells[key], вид: "текст", текст: `${cells[key].текст} ${x.text}`, значение: `${cells[key].текст} ${x.text}` };
    else cells[key] = cell;
  }
  arithmetic(g, cols, head, val, cells, unsure);
  if (!head) unsure("A1", "шапку таблицы найти не удалось, колонки названы по номерам");
  const merged = g.cells.filter((c) => c.rs > 1 || c.cs > 1).map((c) => `${a1(c.r + 1, c.c + 1)}:${a1(c.r + c.rs, c.c + c.cs)}`);
  const from = places.map((w) => `стр. ${w.страница}, строки ${w.строки.join("–")}`).join("; ");
  // одно и то же сомнение по всей колонке это один вопрос человеку, а не тридцать
  const groups = new Map();
  for (const d of own) {
    const k = `${d.ячейка.replace(/\d+/, "")}|${d.что.replace(/«[^»]*»|[\d\s.,−-]+/g, "")}`;
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  for (const l of groups.values()) doubts.push({ где: `${name}, ${l[0].ячейка}`, что: l[0].что + (l.length > 1 ? ` (и ещё ${l.length - 1} в этой колонке)` : "") });
  return { имя: name, откуда: from, шапка: head, колонки: cols.map((c) => ({ имя: c.name, вид: c.kind, единица: c.unit })), ячейки: cells, объединения: merged, сомнения: own, ...(g.снято ? { снято: g.снято } : {}) };
}

// Таблица часто проверяет сама себя: кол-во × цена = сумма, итог = сумма строк.
// Формул в PDF нет, поэтому это только подсказка. Зато одна несошедшаяся строка почти всегда ошибка чтения.
// Если строка сходится от правки одной клетки на одну-две цифры, подсказываем какой. Сами не правим.
function hintFix({ a, b, op, f }, v, c, cells) {
  if (op !== "*") return "";
  const digits = (x) => String(x).replace(/\D/g, "");
  const like = (x, y) => digits(x).length === digits(y).length && [...digits(x)].filter((d, i) => d !== digits(y)[i]).length <= 2;
  for (const [k, other] of [[a, b], [b, a]]) {
    const want = Number((v[c].v / v[other].v).toFixed(v[k].dec));
    const row = { ...v[k], v: want };
    if (want !== v[k].v && like(want.toFixed(v[k].dec), v[k].v.toFixed(v[k].dec)) && Math.abs(f(row, v[other]) - v[c].v) <= 0.51 * 10 ** -v[c].dec) return `. Сойдётся, если в ${v[k].key} не ${cells[v[k].key].текст}, а ${want}`;
  }
  return "";
}

function arithmetic(g, cols, head, val, cells, unsure) {
  const nums = cols.map((c, i) => (c.kind === "число" ? i : -1)).filter((i) => i >= 0);
  const label = (r) => g.cells.some((c) => c.r === r && /^(?:итого|всего|total|сумма)/i.test(c.text ?? ""));
  const rows = [];
  for (let r = head; r < g.nr; r++) if (val[r] && !label(r)) rows.push(r);
  const hint = (cell, f) => (cells[cell.key].похоже_на_формулу ??= f);
  const eps = (x) => 0.5 * 10 ** -x.dec;
  if (nums.length >= 3 && nums.length <= 14)
    for (const c of [...nums].reverse()) {
      let best = null;
      for (const a of nums) for (const b of nums) {
        if (a === b || a === c || b === c) continue;
        for (const [op, f] of [["*", (x, y) => x.v * y.v], ["-", (x, y) => x.v - y.v], ["+", (x, y) => x.v + y.v]]) {
          if (op !== "-" && a > b) continue;
          if (op !== "*" && c < Math.max(a, b)) continue;
          const all = rows.filter((r) => val[r][a] && val[r][b] && val[r][c]);
          const ok = all.filter((r) => Math.abs(f(val[r][a], val[r][b]) - val[r][c].v) <= eps(val[r][c]) * 1.02 + 1e-9);
          const real = ok.filter((r) => Math.abs(val[r][c].v) > 1 && Math.abs(val[r][a].v) !== 1 && Math.abs(val[r][b].v) !== 1 && val[r][a].v && val[r][b].v);
          if (ok.length >= Math.max(3, all.length * 0.8) && real.length >= 3 && (!best || ok.length > best.ok.length)) best = { a, b, op, f, ok, all };
        }
      }
      if (!best) continue;
      for (const r of best.all) {
        const z = val[r][c];
        if (best.ok.includes(r)) hint(z, `=${a1(r + 1, best.a + 1)}${best.op}${a1(r + 1, best.b + 1)}`);
        else unsure(z.key, `не сходится: ${cells[val[r][best.a].key].текст} ${best.op === "*" ? "×" : best.op} ${cells[val[r][best.b].key].текст} это ${Number(best.f(val[r][best.a], val[r][best.b]).toFixed(z.dec))}, а стоит ${cells[z.key].текст}${hintFix(best, val[r], c, cells)}`);
      }
    }
  // итоги
  let from = head;
  for (let r = head; r < g.nr; r++) {
    if (!val[r] || !label(r)) continue;
    const got = [];
    for (const c of nums) {
      const z = val[r][c];
      const part = rows.filter((q) => q >= from && q < r && val[q][c]);
      if (!z || part.length < 2) continue;
      const sum = part.reduce((s, q) => s + val[q][c].v, 0);
      // в колонке приход и расход вместе, а итог бывает только по одному из них
      const near = (v) => Math.abs(v - z.v) <= eps(z) + 1e-6 * part.length;
      const [plus, minus] = [1, -1].map((s) => part.reduce((n, q) => n + Math.max(0, val[q][c].v * s), 0));
      got.push({ c, z, sum, ok: near(sum), side: minus > 0 && (near(plus) || near(minus) || near(-minus)), part });
    }
    for (const x of got) {
      if (x.ok) hint(x.z, `=SUM(${a1(x.part[0] + 1, x.c + 1)}:${a1(x.part.at(-1) + 1, x.c + 1)})`);
      else if (!x.side) unsure(x.z.key, `итог не сходится: по строкам выходит ${Number(x.sum.toFixed(x.z.dec))}, а стоит ${cells[x.z.key].текст}`);
    }
    if (got.some((x) => x.ok)) from = r + 1;
  }
}
