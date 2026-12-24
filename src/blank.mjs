// Бланк Excel: найти пустые поля, понять, как каждое называется, и заполнить. Модель для этого не нужна.
import { addr, attrs, patchBook, readBook, split, tags, unesc } from "./xlsx.mjs";
import { cellAt, gridOf, guessHead, mergeAt } from "./grid.mjs";
import { fileText } from "./insert.mjs";
import { appendRow, fit } from "./register.mjs";
import { settle } from "./settle.mjs";
import { dateOf, isBlank, isDateFormat, listed, MONTH, numberOf, plain, ruDate, stem, tidy, Trouble } from "./values.mjs";

const DATE_GAP = /[«"“]_+[»"”]\s*_+\s*(?:20_*|_{2,})\s*(?:г\.?|года)?/;
const GAP = /\{\{\s*([^{}]+?)\s*\}\}|[«"“]_+[»"”]\s*_+\s*(?:20_*|_{2,})\s*(?:г\.?|года)?|_{3,}/g;
const BY_HAND = /подпис|^\(?м\.?\s?п\.?\)?$/i;
const label = (s) => tidy(s).replace(/[:\s_]+$/, "").replace(/^\((.*)\)$/, "$1").trim();

// Оформление по номеру стиля: есть ли рамка, заливка, закрыта ли ячейка при защите листа
function looks(xml) {
  const list = (box, one) => [...(xml.match(new RegExp(`<(?:\\w+:)?${box}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${box}>`))?.[1] ?? "").matchAll(new RegExp(`<(?:\\w+:)?${one}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${one}>)`, "g"))].map((m) => ({ ...attrs(m[1]), body: m[2] ?? "" }));
  const borders = list("borders", "border").map((b) => /<(?:\w+:)?(bottom|left|right|top)\s[^>]*style="(?!none)/.test(b.body));
  const fills = list("fills", "fill").map((f) => /patternType="(?!none|gray125)/.test(f.body) && !/fgColor[^>]*rgb="(FF|00)FFFFFF"/i.test(f.body));
  return list("cellXfs", "xf").map((x) => ({ border: !!borders[x.borderId], fill: !!fills[x.fillId], open: /locked="(0|false)"/.test(x.body) }));
}
function choices(book, sheet, xml) {
  const out = [];
  for (const v of tags(xml, "dataValidation")) {
    if (v.type !== "list") continue;
    const where = v.sqref ?? tags(v.body, "sqref")[0]?.body ?? "";
    const src = tidy(unesc(tags(v.body, "formula1")[0]?.body.replace(/<[^>]+>/g, "") ?? ""));
    let options = null;
    if (/^".*"$/s.test(src)) options = src.slice(1, -1).replaceAll('""', '"').split(",").map(tidy).filter(Boolean);
    else {
      const m = (book.names.get(src.toLowerCase()) ?? src).replaceAll("$", "").match(/^(?:('(?:[^']|'')+'|[^'!]+)!)?([A-Z]+\d+):([A-Z]+\d+)$/);
      const from = m && (m[1] ? book.sheets.find((s) => s.name === m[1].replace(/^'|'$/g, "").replaceAll("''", "'")) : sheet);
      if (from) {
        const [[r1, c1], [r2, c2]] = [split(m[2]), split(m[3])];
        options = [...from.cells].filter(([a, x]) => {
          const [r, c] = split(a);
          return r >= r1 && r <= r2 && c >= c1 && c <= c2 && !isBlank(x.v);
        }).map(([, x]) => tidy(x.v));
      }
    }
    const boxes = where.split(/\s+/).filter(Boolean).map((t) => t.split(":").map(split));
    out.push({ options, has: (r, c) => boxes.some(([a, b = a]) => r >= a[0] && r <= b[0] && c >= a[1] && c <= b[1]) });
  }
  return out;
}

// Поля и таблицы бланка: { fields: [{ id, name, label, section, sheet, a, kind, options, hand }], tables: [{ sheet, row, columns, free }], unnamed }
export async function blanksOf(bytes, name = "бланк.xlsx") {
  return found(await readBook(bytes), name).open;
}
function found(book) {
  const fields = [];
  const tables = [];
  const unnamed = [];
  const styles = looks(fileText(book.files, book.styles));
  for (const s of book.sheets) if (s.path && !s.hidden) onSheet(book, s, styles, { fields, tables, unnamed });
  // Одинаковые подписи различает раздел: «Заказчик, ИНН» и «Поставщик, ИНН»
  const count = (f) => {
    const n = new Map();
    for (const x of fields) n.set(f(x), (n.get(f(x)) ?? 0) + 1);
    return (x) => n.get(f(x)) > 1;
  };
  const same = (x) => x.tag ?? plain(x.label);
  const twin = count(same);
  for (const x of fields) x.name = twin(x) && !x.tag && x.section ? `${x.section}, ${x.label}` : x.label;
  const still = count((x) => x.tag ?? plain(x.name));
  for (const x of fields) if (!x.tag && still(x)) x.name = `${x.name} (${x.a})`;
  const open = { fields: fields.map(({ tag, part, boxes, near, s, ...x }) => x), tables: tables.map(({ s, ...t }) => t), unnamed };
  return { fields, tables, open };
}

function onSheet(book, s, styles, out) {
  const g = gridOf(s);
  const xml = fileText(book.files, s.path);
  const lists = choices(book, s, xml);
  const cols = tags(tags(xml, "cols")[0]?.body ?? "", "col").map((c) => [Number(c.min), Number(c.max), Number(c.width)]);
  const wide = (c) => cols.find(([a, b]) => c >= a && c <= b)?.[2] ?? 9;
  const look = (r, c) => styles[(s.blanks.get(addr(r, c)) ?? cellAt(g, r, c))?.s] ?? {};
  const guarded = /<(?:\w+:)?sheetProtection\s[^>]*\bsheet="(1|true)"/.test(xml) && [...s.blanks.keys()].some((a) => look(...split(a)).open);
  const filled = (r, c) => {
    const m = mergeAt(g, r, c);
    const x = m ? cellAt(g, ...m[0]) : cellAt(g, r, c);
    return x && (x.f !== undefined || x.from || !isBlank(x.v)) ? x : null;
  };
  const words = (r, c) => {
    const x = filled(r, c);
    return x && x.f === undefined && !x.from && typeof x.v === "string" ? tidy(x.v) : "";
  };
  const has = (r, c) => filled(r, c) !== null;
  // Кандидат: пустая ячейка, которую автор бланка как-то выделил
  const spots = new Map();
  for (const a of s.blanks.keys()) {
    const [r, c] = split(a);
    const m = mergeAt(g, r, c);
    if (m && (m[0][0] !== r || m[0][1] !== c)) continue;
    const l = look(r, c);
    const list = lists.find((x) => x.has(r, c));
    if (guarded ? l.open : l.border || l.fill || l.open || list) spots.set(a, { r, c, to: m?.[1][1] ?? c, m, list });
  }
  const spot = (r, c) => spots.get(addr(r, c));
  const push = (x) => out.fields.push({ id: `${s.name}!${x.a}${x.part ? `#${x.part}` : ""}`, name: "", section: "", options: null, hand: BY_HAND.test(x.label), sheet: s.name, s, ...x });

  // ---------- таблицы для списка позиций ----------
  const used = new Set();
  const whole = guessHead(g);
  for (let r = 1; r < g.high + 1; r++) {
    const line = [...(g.rows.get(r)?.keys() ?? [])].filter((c) => words(r, c)).sort((a, b) => a - b);
    let head = [];
    for (const c of line) if (!head.length || c - head.at(-1) <= 1 || mergeAt(g, r, head.at(-1))?.[1][1] === c - 1) head.push(c);
    else if (head.length < 3) head = [c];
    if (head.length < 3) continue;
    const row = (y) => {
      const open = head.filter((c) => spot(y, c) && !used.has(addr(y, c)));
      const other = head.filter((c) => !spot(y, c) && words(y, c));
      return open.length >= Math.max(2, head.length / 2) && !other.length ? open : null;
    };
    const free = [];
    // Таблица бывает уже начата: сверху строки с данными или второй этаж шапки, ниже готовые пустые
    let y = r + 1;
    while (head.filter((c) => has(y, c)).length >= head.length / 2 && !row(y)) y++;
    const start = y;
    for (; row(y); y++) {
      free.push(y);
      for (let c = head[0]; c <= head.at(-1); c++) used.add(addr(y, c));
    }
    if (!free.length) continue;
    for (let k = r + 1; k < start; k++) for (let c = head[0]; c <= head.at(-1); c++) used.add(addr(k, c));
    const names = whole && whole.row >= r && whole.row < start ? whole.cols.map((x) => x.full) : head.map((c) => words(r, c));
    out.tables.push({ sheet: s.name, s, row: r, columns: names, free: free.length, from: free[0], to: free.at(-1) });
  }

  // ---------- прочерки и {{поля}} внутри текста ----------
  for (const [a, x] of s.cells) {
    if (x.f !== undefined || typeof x.v !== "string") continue;
    const all = [...x.v.matchAll(GAP)];
    if (!all.length) continue;
    const [r, c] = split(a);
    let from = 0;
    all.forEach((m, i) => {
      const lead = label(x.v.slice(from, m.index)).replace(/^[,;.\s]+/, "");
      from = m.index + m[0].length;
      const date = !m[1] && DATE_GAP.test(m[0]);
      const side = lead || leftOf(r, c)?.t || below(r, c);
      const say = m[1] ? tidy(m[1]) : side || (date ? "дата" : "");
      if (!say) out.unnamed.push(`${s.name}!${a}`);
      else push({ a, part: i + 1, label: say, tag: m[1] ? plain(m[1]) : undefined, kind: date || /(^| )дата( |$)/.test(plain(say)) ? "дата" : "текст" });
    });
  }

  // ---------- пустые ячейки ----------
  function leftOf(r, c) {
    let gap = 0;
    for (let x = c - 1; x >= 1 && gap < 6; x--) {
      if (words(r, x)) {
        const start = mergeAt(g, r, x)?.[0][1] ?? x;
        // «Телефон: | 123 | пусто»: слева стоит уже вписанное значение, а не подпись
        if (start > 1 && /:$/.test(words(r, start - 1))) return null;
        return { t: label(words(r, x)), c: start, sure: /:$/.test(words(r, x)) };
      }
      if (has(r, x)) return null;
      const m = mergeAt(g, r, x);
      if (spot(r, m?.[0][1] ?? x)) return { next: true };
      gap++;
    }
    return null;
  }
  function below(r, c) {
    const t = words((mergeAt(g, r, c)?.[1][0] ?? r) + 1, c);
    return /^\(.+\)$/.test(t) ? label(t) : "";
  }
  function above(r, c, side) {
    for (let y = r - 1; y >= Math.max(1, r - 40); y--) {
      const t = words(y, c);
      if (t) {
        const near = [...(g.rows.get(y)?.keys() ?? [])].filter((x) => words(y, x) && x > (side?.c ?? 0));
        return !side || near.length > 1 ? label(t) : "";
      }
      if (has(y, c)) return "";
    }
    return "";
  }
  // Раздел: ближайший текст выше в столбце подписи, справа от которого ничего не вписывают
  function sectionOf(r, c) {
    for (let y = r - 1; y >= 1; y--) {
      const t = words(y, c);
      if (!t || (mergeAt(g, y, c)?.[0][0] ?? y) !== y) continue;
      const end = (mergeAt(g, y, c)?.[1][1] ?? c) + 1;
      if (!spot(y, end) && !has(y, end) && !/:$/.test(t) && !new RegExp(GAP.source).test(t)) return label(t);
    }
    return "";
  }
  const order = [...spots.values()].sort((a, b) => a.r - b.r || a.c - b.c);
  const skip = new Set();
  for (const x of order) {
    const a = addr(x.r, x.c);
    if (used.has(a) || skip.has(a)) continue;
    // ИНН по клеткам: ряд узких пустых ячеек, по знаку в каждой
    const boxes = [a];
    if (!x.m && wide(x.c) < 5) for (let c = x.c + 1; spot(x.r, c) && !spot(x.r, c).m && wide(c) < 5; c++) boxes.push(addr(x.r, c));
    let side = leftOf(x.r, x.c);
    const next = side?.next;
    if (next) side = null;
    const under = below(x.r, x.c);
    const top = boxes.length >= 5 || under ? "" : above(x.r, x.c, side);
    // Вторая пустая ячейка подряд это поле, только если у неё есть своё название сверху или снизу
    if (next && !under && !top) continue;
    if (next && !side) for (let c = x.c - 1; c >= 1; c--) if (words(x.r, c)) {
      side = { t: label(words(x.r, c)), c };
      break;
    }
    const say = [...new Set([side?.t, top, under].filter(Boolean))].join(", ");
    if (!say) {
      out.unnamed.push(`${s.name}!${a}`);
      continue;
    }
    if (boxes.length >= 5) boxes.forEach((b) => skip.add(b));
    const fmt = s.blanks.get(a).fmt;
    const kind = x.list?.options ? "список" : isDateFormat(fmt) || /(^| )дата( |$)/.test(plain(say)) ? "дата" : /[0#]/.test(fmt) || /(^| )(сумма|цена|стоимость|количество|кол во)( |$)/.test(plain(say)) ? "число" : "текст";
    push({ a, label: say, section: sectionOf(x.r, side?.c ?? x.c), kind, options: x.list?.options ?? null, boxes: boxes.length >= 5 ? boxes : undefined });
  }
  // «Комментарий:» и справа совсем ничего: поле есть, хотя ячейка никак не оформлена
  for (const [a, x] of s.cells) {
    if (guarded || typeof x.v !== "string" || !/\S:\s*$/.test(x.v)) continue;
    const [r, c] = split(a);
    const m = mergeAt(g, r, c);
    const to = (m?.[1][1] ?? c) + 1;
    if ([0, 1, 2, 3].some((k) => has(r, to + k) || spot(r, to + k)) || spot((m?.[1][0] ?? r) + 1, c)) continue;
    // «Реквизиты:» перед строками с подписями это заголовок, а не поле
    if (/:\s*$/.test(words(r + 1, c)) === false && has(r + 1, c) && spot(r + 1, to)) continue;
    push({ a: addr(r, to), label: label(x.v), section: sectionOf(r, c), kind: /(^| )дата( |$)/.test(plain(x.v)) ? "дата" : "текст" });
  }
}

const longDate = (iso, src) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `«${d}» ${MONTH[m - 1]} ${y}${/г|года/.test(src) ? (/года/.test(src) ? " года" : " г.") : ""}`;
};

// values: { «название поля» или «Лист!B5» или B5: значение }. rows: позиции для таблицы бланка
// Возвращает { bytes, filled, left, missed, notes }. Заполненное и формулы не трогаются никогда
export async function fillBlank(bytes, values, { rows = [], sheet = null, name = "бланк.xlsx" } = {}) {
  const book = await readBook(bytes);
  const { fields, tables } = found(book);
  const missed = [];
  const notes = [];
  const plan = new Map();
  const find = (k) => {
    const flat = tidy(k).toLowerCase();
    for (const test of [(f) => f.id.toLowerCase() === flat || f.name.toLowerCase() === flat, (f) => f.a.toLowerCase() === flat, (f) => (f.tag ?? plain(f.name)) === plain(k), (f) => f.section && plain(`${f.section} ${f.label}`) === plain(k), (f) => plain(f.label) === plain(k), (f) => stem(f.label) === stem(k) && stem(k)]) {
      const hits = fields.filter(test);
      if (hits.length) return hits;
    }
    return [];
  };
  for (const [k, v] of Object.entries(values)) {
    if (isBlank(v)) continue;
    const hits = find(k);
    const miss = (why) => missed.push({ field: k, why });
    if (!hits.length) miss("в бланке нет такого пустого поля");
    else if (hits.length > 1 && !hits.every((h) => h.tag)) miss(`подходят несколько полей: ${listed(hits.map((h) => h.name))}`);
    else if (hits[0].hand) miss("это место для живой подписи или печати");
    else for (const h of hits) {
      if (plan.has(h)) miss(`поле «${h.name}» уже заполнено другим значением`);
      else plan.set(h, { v, k });
    }
  }
  const map = new Map();
  const files = new Map(book.files);
  const set = (f, a, x) => {
    if (!map.has(f.sheet)) map.set(f.sheet, new Map());
    map.get(f.sheet).set(a, x);
  };
  const filled = [];
  const inText = new Map(); // ячейка -> [поле, что вставить]
  for (const [f, { v, k }] of plan) {
    const text = v instanceof Date ? ruDate(dateOf(v)) : tidy(v);
    const iso = typeof v === "number" ? null : dateOf(v);
    if (f.kind === "список") {
      const hit = f.options.find((o) => plain(o) === plain(text) || (numberOf(o) !== null && numberOf(o) === numberOf(v)));
      if (hit === undefined) {
        missed.push({ field: k, why: `«${text}» нет в списке. Можно: ${listed(f.options)}` });
        continue;
      }
      set(f, f.a, { v: numberOf(hit) ?? hit });
    } else if (f.kind === "дата" && !iso) {
      missed.push({ field: k, why: `«${text}» не похоже на дату` });
      continue;
    } else if (f.kind === "число" && numberOf(v) === null) {
      missed.push({ field: k, why: `«${text}» не похоже на число` });
      continue;
    } else if (f.boxes) {
      const chars = [...text.replace(/\s/g, "")];
      if (chars.length > f.boxes.length) {
        missed.push({ field: k, why: `в значении знаков ${chars.length}, а клеток ${f.boxes.length}` });
        continue;
      }
      chars.forEach((ch, i) => set(f, f.boxes[i], { v: ch }));
      if (chars.length < f.boxes.length) notes.push(`«${f.name}»: заполнено клеток ${chars.length} из ${f.boxes.length}`);
    } else if (f.part) {
      const key = `${f.sheet}!${f.a}`;
      if (!inText.has(key)) inText.set(key, []);
      inText.get(key).push([f, typeof v === "number" ? String(v).replace(".", ",") : iso ? ruDate(iso) : text, iso]);
    } else {
      const cell = f.s.blanks.get(f.a);
      set(f, f.a, fit(v, { own: f.label, style: cell?.s, fmt: cell?.fmt ?? "General", book, files, notes }));
    }
    filled.push({ field: f.name, sheet: f.sheet, a: f.a, value: text });
  }
  for (const list of inText.values()) {
    const [f] = list[0];
    let i = 0;
    const was = f.s.cells.get(f.a).v;
    const v = was.replace(GAP, (all) => {
      i++;
      const hit = list.find(([x]) => x.part === i);
      return !hit ? all : hit[2] && DATE_GAP.test(all) ? longDate(hit[2], all) : hit[1];
    });
    set(f, f.a, { v });
  }
  let out = await patchBook({ ...book, files }, map);
  out = (await settle(out, new Map([...map].map(([n, m]) => [n, m.keys()])))).bytes;
  if (rows.length) {
    const t = tables.filter((x) => !sheet || x.sheet === sheet);
    if (!t.length) throw new Trouble("таблица", `В бланке «${name}» нет пустой таблицы для списка.`);
    for (const row of rows) {
      const r = await appendRow(out, row, { sheet: sheet ?? (t.length === 1 ? t[0].sheet : null), name });
      out = r.bytes;
      for (const n of r.notes) if (!notes.includes(n)) notes.push(n);
    }
  }
  const left = fields.filter((f) => !f.hand && !filled.some((x) => x.sheet === f.sheet && x.a === f.a && x.field === f.name)).map((f) => f.name);
  return { bytes: out, filled, left: [...new Set(left)], missed, notes };
}
