// Дозапись строки в общий реестр: Excel или csv. Решает только код.
import { addr, putCells, readBook, tags, zip, recalcOnOpen } from "./xlsx.mjs";
import { csvCell, delimiterOf, encode, parseCsv, plainDecode } from "./csv.mjs";
import { cellAt, dataRows, findHead, gridOf, gridOfCsv, noHead, rowFacts } from "./grid.mjs";
import { drag, fileText, makeRoom, putFile, styleWith, tableOver } from "./insert.mjs";
import { computed, settle } from "./settle.mjs";
import { cellValue, dateOf, isBlank, isCode, isDateFormat, isPctFormat, keyPart, listed, MONTH, numberOf, ruDate, sameValue, serialOf, shown, tidy, Trouble } from "./values.mjs";

const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b;
const isOld = (b) => b[0] === 0xd0 && b[1] === 0xcf;

// запись: { «колонка»: значение }. key: колонка или список колонок, по которым узнаётся повтор
// Возвращает { bytes, added, duplicate, sheet, row, notes, skipped }
export async function appendRow(bytes, record, { key = null, sheet = null, name = "реестр", decode = plainDecode } = {}) {
  bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  record = Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined));
  const keys = key === null ? [] : [key].flat();
  const fields = Object.keys(record);
  if (!fields.some((f) => !isBlank(record[f]))) throw new Trouble("пусто", "Записывать нечего: в записи нет ни одного значения.");
  const known = new Map(fields.map((f) => [tidy(f).toLowerCase(), f]));
  const mine = keys.map((k) => known.get(tidy(k).toLowerCase()) ?? k);
  const empty = mine.filter((k) => isBlank(record[k]));
  // Без ключа повтор не узнать, а молча дописать дважды хуже, чем остановиться
  if (empty.length) throw new Trouble("ключ пуст", `Не записал в «${name}»: не заполнено ${listed(empty)}, а по этому узнаются повторы.`, { fields: empty });
  const job = { bytes, record, fields, keys: mine, sheet, name, decode };
  return isZip(bytes) || isOld(bytes) ? inBook(job) : inText(job);
}

// Общее для Excel и csv: где шапка, что куда писать, нет ли уже такой строки
function place(g, { fields, keys, name, record }, read) {
  const head = findHead(g, fields);
  if (!head) return null;
  const lost = keys.filter((k) => !head.map.has(k));
  if (lost.length) {
    const two = head.unsure.find((u) => lost.includes(u.field));
    throw new Trouble("ключ не найден", two ? `В «${name}» колонке «${two.field}» подходят сразу несколько: ${listed(two.columns)}. Назовите её полностью.` : `В «${name}» нет колонки ${listed(lost)}, а по ней узнаются повторы.`, { fields: lost });
  }
  const area = dataRows(g, head);
  const skipped = fields.filter((f) => !head.map.has(f) && !isBlank(record[f]));
  const notes = [];
  for (const u of head.unsure.filter((x) => !isBlank(record[x.field]))) notes.push(`«${u.field}» не записано: подходят несколько колонок (${listed(u.columns)})`);
  const none = skipped.filter((f) => !head.unsure.some((u) => u.field === f));
  if (none.length) notes.push(`В реестре нет колонок для ${listed(none)}, эти значения не записаны`);
  let duplicate = null;
  if (keys.length) {
    const want = keys.map((k) => keyPart(record[k])).join("\n");
    const row = area.rows.find((r) => keys.map((k) => keyPart(read(r, head.map.get(k).c))).join("\n") === want);
    if (row) {
      const differ = [];
      for (const [f, x] of head.map) {
        const was = read(row, x.c);
        if (!isBlank(record[f]) && !sameValue(was, record[f])) differ.push({ field: f, was: shown(was), now: shown(record[f]) });
      }
      duplicate = { row, key: Object.fromEntries(keys.map((k) => [k, record[k]])), differ };
      notes.push(`Такая строка уже есть (строка ${row}), второй раз не записал${differ.length ? `. Но отличается: ${differ.map((d) => `${d.field}: в реестре «${d.was}», сейчас «${d.now}»`).join("; ")}` : ""}`);
    }
  }
  return { head, area, skipped, notes, duplicate };
}

// Чем обычно заполнен столбец: последние строки важнее старых
function habit(values) {
  const n = { число: 0, дата: 0, текст: 0 };
  const some = values.filter((v) => v.kind !== "пусто").slice(-15);
  for (const v of some) n[v.kind]++;
  return some.length ? Object.entries(n).sort((a, b) => b[1] - a[1])[0][0] : null;
}
// Дата текстом пишется так же, как в соседних строках
function dateLike(iso, sample) {
  const s = tidy(sample);
  if (/^\d{4}-/.test(s)) return iso.slice(0, 10);
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (/[а-я]{3}/i.test(s)) return `${Number(d)} ${MONTH[m - 1]} ${y}${/г\.?$/.test(s) ? " г." : ""}`;
  const mark = s.match(/^\d+([./-])/)?.[1] ?? ".";
  return [d, m, /[./-]\d{2}$/.test(s) ? y.slice(2) : y].join(mark);
}

// ---------- Excel ----------
async function inBook(job) {
  const { bytes, record, name } = job;
  const book = await readBook(bytes);
  computed(book);
  const open = book.sheets.filter((s) => s.path && (job.sheet ? tidy(s.name).toLowerCase() === tidy(job.sheet).toLowerCase() : !s.hidden));
  if (!open.length) throw new Trouble("лист", `В «${name}» нет листа «${job.sheet}». Есть: ${listed(book.sheets.filter((s) => s.path).map((s) => s.name))}.`);
  // Лист, где подошло больше всего колонок
  const best = open.map((s) => {
    const g = gridOf(s);
    return { s, g, n: findHead(g, job.fields)?.map.size ?? 0 };
  }).sort((a, b) => b.n - a.n || (b.s === book.sheets[book.active]) - (a.s === book.sheets[book.active]))[0];
  if (!best.n) throw noHead(name, job.fields);
  const { s, g } = best;
  const at = (r, c) => cellAt(g, r, c);
  const p = place(g, job, (r, c) => cellValue(at(r, c), book.date1904).v);
  const { head, area, notes, skipped, duplicate } = p;
  const same = { bytes, added: false, duplicate, sheet: s.name, row: duplicate?.row ?? null, notes, skipped };
  if (duplicate) return same;

  const c1 = head.cols[0].c;
  const c2 = head.cols.at(-1).c;
  const { last } = area;
  const n = last + 1;
  const src = (cell) => (cell?.f ? cell.f : cell?.from ? drag(cell.from.f, cell.from.dr, cell.from.dc) : null);
  const formula = (r, c) => {
    const f = src(at(r, c));
    return f === null || at(r, c).array ? null : f;
  };
  const styleAt = (r, c) => (at(r, c) ?? s.blanks.get(addr(r, c)))?.s;
  const has = last > head.row;
  // Строка-заготовка: оформление, номер по порядку и протянутые формулы есть, а данных нет
  const stub = (r) => {
    const f = rowFacts(g, head.cols, r);
    if (f.filled || f.total) return false;
    return head.cols.every(({ c }) => {
      const x = src(at(r, c));
      if (x === null) return true;
      const up = has ? formula(last, c) : null;
      return up !== null ? x === drag(up, r - last) : !has && new RegExp(`(?<![A-Z\\d])\\$?[A-Z]{1,3}${r}(?!\\d)`).test(x);
    });
  };
  const free = stub(n);
  let below = false;
  for (let r = n; r <= g.high && !below; r++) if ([...(g.rows.get(r)?.keys() ?? [])].some((c) => c >= c1 && c <= c2) && !stub(r)) below = true;
  const table = tableOver(book.files, s, head.row, c1, c2);
  const ready = head.cols.filter(({ c }) => at(n, c) || (styleAt(n, c) && (!has || styleAt(n, c) === styleAt(last, c)))).length > head.cols.length / 2;
  const inside = table && n <= table.to;
  const push = !(free && (inside || ready || !below));

  // Соседние строки могут быть раскрашены через одну
  const look = (r) => head.cols.map(({ c }) => styleAt(r, c) ?? 0).join();
  const zebra = last - 3 > head.row && look(last) !== look(last - 1) && look(last) === look(last - 2) && look(last - 1) === look(last - 3);
  const like = zebra ? last - 1 : last;
  const files = new Map(book.files);
  const xml = fileText(files, s.path);
  if (/<(?:\w+:)?f\b[^>]*t="dataTable"/.test(xml) && push) throw new Trouble("не умею", `На листе «${s.name}» под реестром есть таблица «что если», вставить строку выше неё не могу.`);

  const values = new Map();
  const back = new Map([...head.map].map(([f, x]) => [x.c, f]));
  const checks = [];
  for (const { c, own, ordinal } of head.cols) {
    const a = addr(n, c);
    const field = back.get(c);
    const given = field === undefined ? null : record[field];
    const old = push ? null : at(n, c);
    let style = push || styleAt(n, c) === undefined ? (has ? styleAt(like, c) : undefined) : styleAt(n, c);
    const up = has ? formula(last, c) ?? ([1, 2, 3].filter((k) => last - k > head.row && formula(last - k, c) !== null).length >= 2 ? drag(formula(last - 1, c) ?? formula(last - 2, c), formula(last - 1, c) !== null ? 1 : 2) : null) : null;
    if (old && src(old) !== null) {
      if (!isBlank(given)) checks.push([a, field, given]);
      continue;
    }
    if (up !== null) {
      // Итог в строке считает формула реестра; то, что пришло в записи, служит проверкой
      values.set(a, { f: null, c, up, s: style });
      if (!isBlank(given)) checks.push([a, field, given]);
      continue;
    }
    if (isBlank(given)) {
      const prev = ordinal && has ? numberOf(at(last, c)?.v) : null;
      if (ordinal && isBlank(old?.v)) {
        if (prev !== null) values.set(a, { v: typeof at(last, c).v === "string" ? at(last, c).v.replace(/\d+/, String(prev + 1)) : prev + 1, s: style });
        else if (!has) values.set(a, { v: 1, s: style });
      } else if (!old && style !== undefined && styleAt(n, c) !== style || (push && style !== undefined)) values.set(a, { v: null, s: style });
      continue;
    }
    const seen = area.rows.map((r) => at(r, c));
    const { v, s: st } = fit(given, { own, seen, style, book, files, notes, fmt: formatOf(book, style, at(like, c)) });
    values.set(a, { v, s: st });
  }

  const room = { n, push, first: head.row + 1, last, c1, c2 };
  makeRoom(files, book, s, room);
  // Формулы тянутся из строки, где ссылки уже поправлены: «доля от всей суммы» должна захватить и новую строку
  if ([...values.values()].some((x) => x.up)) {
    const moved = await readBook(await zip(files));
    const now = moved.sheets.find((x) => x.name === s.name).cells;
    for (const [a, x] of values) if (x.up) {
      const from = [1, 2, 3].map((k) => [k, now.get(addr(n - k, x.c))]).find(([, y]) => y && (y.f || y.from));
      values.set(a, { f: drag(src(from[1]), from[0]), s: x.s });
    }
  }
  let next = putCells(fileText(files, s.path), values, new Map([[n, has ? rowLook(xml, like) : ""]]));
  if (push && has) next = mergesLike(next, s.merges, last, n, c1, c2);
  putFile(files, s.path, next);
  putFile(files, book.main, recalcOnOpen(fileText(files, book.main)));
  const done = await settle(await zip(files), new Map([[s.name, values.keys()]]));
  for (const [a, field, given] of checks) {
    const got = done.stuck.has(`${s.name}!${a}`) ? null : done.value(s.name, a);
    if (got === null || typeof got !== "number" || sameValue(cellValue({ v: got, fmt: done.book.sheets.find((x) => x.name === s.name).cells.get(a)?.fmt ?? "" }, book.date1904).v, given)) continue;
    notes.push(`«${field}» в реестре считает формула, и она дала ${shown(got)}, а в документе ${shown(given)}. Проверьте`);
  }
  return { bytes: done.bytes, added: true, duplicate: null, sheet: s.name, row: n, notes, skipped };
}
const formatOf = (book, style, cell) => {
  for (const s of book.sheets) for (const m of [s.cells, s.blanks]) for (const x of m.values()) if (x.s === style) return x.fmt;
  return cell?.fmt ?? "General";
};
const rowLook = (xml, r) => {
  const m = xml.match(new RegExp(`<(?:\\w+:)?row(\\s[^>]*?\\br="${r}"[^>]*?)/?>`));
  return m ? [...m[1].matchAll(/\s(ht|customHeight|s|customFormat)="[^"]*"/g)].map((x) => x[0]).join("") : "";
};
function mergesLike(xml, merges, last, n, c1, c2) {
  const add = merges.filter(([[r1, a], [r2, b]]) => r1 === last && r2 === last && a >= c1 && b <= c2).map(([[, a], [, b]]) => `${addr(n, a)}:${addr(n, b)}`);
  if (!add.length) return xml;
  return xml.replace(/<((?:\w+:)?)mergeCells\b[^>]*>([\s\S]*?)<\/\1mergeCells>/, (_, p, body) => `<${p}mergeCells count="${tags(body, "mergeCell").length + add.length}">${body}${add.map((x) => `<${p}mergeCell ref="${x}"/>`).join("")}</${p}mergeCells>`);
}
// Значение -> то, что ляжет в ячейку: того же вида, что и соседи по столбцу
export function fit(given, { own, seen = [], style, book, files, notes, fmt = "General" }) {
  const kinds = seen.map((x) => cellValue(x, book.date1904));
  const kind = habit(kinds);
  const text = typeof given === "string" ? given.trim() : given instanceof Date ? ruDate(dateOf(given)) : typeof given === "boolean" ? (given ? "да" : "нет") : String(given);
  const iso = typeof given === "number" ? null : dateOf(given);
  if (iso && kind !== "число") {
    if (kind === "текст" || fmt === "@") return { v: kind ? dateLike(iso, kinds.findLast((k) => k.kind === "текст" && dateOf(k.v))?.v ?? "") : text, s: style };
    return { v: serialOf(iso, book.date1904), s: isDateFormat(fmt) ? style : styleWith(files, book, style ?? 0, iso.length > 10 ? 22 : 14) };
  }
  const n = numberOf(given);
  const zero = typeof given === "string" && (/^0\d/.test(tidy(given)) || /^\d{16,}$/.test(tidy(given)));
  if (n !== null && !zero && fmt !== "@" && (kind === "число" || (kind === null && (typeof given === "number" || !isCode(own)) && !isDateFormat(fmt)))) {
    const pct = typeof given === "string" && /%\s*$/.test(given);
    return { v: pct && !isPctFormat(fmt) ? Number((n * 100).toPrecision(15)) : n, s: style };
  }
  if (kind === "число" && !zero) notes.push(`В столбце «${own}» обычно число, а пришло «${tidy(text)}». Записал как есть`);
  if (kind === "дата") notes.push(`В столбце «${own}» обычно дата, а пришло «${tidy(text)}». Записал как есть`);
  return { v: text, s: style };
}

// ---------- csv и txt ----------
function inText({ bytes, ...job }) {
  const { text, encoding, delimiter = delimiterOf(text, job.name) } = job.decode(bytes);
  if (!text.trim()) throw new Trouble("шапка", `Файл «${job.name}» пустой. В первой строке нужны названия колонок.`);
  if (!delimiter) throw new Trouble("шапка", `«${job.name}» не похож на таблицу: не видно, чем разделены колонки.`);
  const lines = parseCsv(text, delimiter);
  const g = gridOfCsv(lines);
  const read = (r, c) => lines[r - 1].cells[c - 1] ?? "";
  const p = place(g, job, read);
  if (!p) throw noHead(job.name, job.fields);
  const { head, area, notes, skipped, duplicate } = p;
  if (duplicate) return { bytes, added: false, duplicate, sheet: null, row: duplicate.row, notes, skipped };
  const { last } = area;
  const back = new Map([...head.map].map(([f, x]) => [x.c, f]));
  const width = Math.max(lines[head.row - 1].cells.length, last > head.row ? lines[last - 1].cells.length : 0);
  const model = lines[last - 1];
  const cells = Array.from({ length: width }, (_, i) => {
    const col = head.cols.find((x) => x.c === i + 1);
    const given = back.has(i + 1) ? job.record[back.get(i + 1)] : null;
    const seen = area.rows.map((r) => read(r, i + 1)).filter((v) => !isBlank(v)).slice(-15);
    if (isBlank(given)) {
      const prev = col?.ordinal && last > head.row ? read(last, i + 1) : "";
      return col?.ordinal ? (/\d/.test(prev) ? prev.replace(/\d+/, (x) => String(Number(x) + 1)) : last === head.row ? "1" : "") : "";
    }
    return csvText(given, seen, col?.own ?? "", delimiter, notes);
  });
  const all = model.quoted.length > 1 && model.quoted.every(Boolean);
  // Кавычки по столбцам: где у соседей стоят, там ставим и мы
  const line = cells.map((v, i) => csvCell(v, delimiter, all || (last > head.row && !!model.quoted[i] && v !== ""))).join(delimiter);
  const eol = text.includes("\r\n") ? "\r\n" : text.includes("\n") ? "\n" : text.includes("\r") ? "\r" : "\r\n";
  const cut = model.to;
  const ended = /[\r\n]$/.test(text.slice(0, cut));
  const { bytes: mid, lost } = encode(`${ended ? "" : eol}${line}${ended ? eol : ""}`, encoding);
  if (lost.length) notes.push(`В кодировке файла нет знаков ${lost.join(" ")}, вместо них стоит «?»`);
  // Старые строки остаются байт в байт: новая вставляется между ними
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb ? 3 : /^utf-16/.test(new TextDecoder(encoding).encoding) && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) ? 2 : 0;
  const start = text.startsWith("\ufeff") ? 1 : 0;
  if (bom + encode(text.slice(start), encoding).bytes.length !== bytes.length) throw new Trouble("кодировка", `«${job.name}» прочитан с ошибками, дописывать в него опасно: старые строки могут испортиться. Пересохраните файл и повторите.`);
  const pos = bom + encode(text.slice(start, cut), encoding).bytes.length;
  const out = new Uint8Array(bytes.length + mid.length);
  out.set(bytes.subarray(0, pos));
  out.set(mid, pos);
  out.set(bytes.subarray(pos), pos + mid.length);
  return { bytes: out, added: true, duplicate: null, sheet: null, row: last + 1, notes, skipped };
}
function csvText(given, seen, own, delimiter, notes) {
  const text = typeof given === "string" ? tidy(given.replace(/\r?\n/g, " ")) : given instanceof Date ? ruDate(dateOf(given)) : String(given);
  const kinds = seen.map((v) => ({ kind: dateOf(v) ? "дата" : numberOf(v) !== null && !/^0\d/.test(tidy(v)) ? "число" : "текст", v }));
  const kind = habit(kinds);
  const iso = typeof given === "number" ? null : dateOf(given);
  if (iso) return kind === null || kind === "дата" ? dateLike(iso, kinds.findLast((k) => k.kind === "дата")?.v ?? "") : text;
  const n = numberOf(given);
  if (n === null || /^0\d|%$/.test(text) || (typeof given === "string" && isCode(own)) || kind === "текст" || kind === "дата") {
    if (n === null && kind === "число" && !isCode(own)) notes.push(`В столбце «${own}» обычно число, а пришло «${text}». Записал как есть`);
    return text;
  }
  // Запятая или точка и число знаков после неё, как у соседей
  const nums = kinds.filter((k) => k.kind === "число").map((k) => tidy(k.v));
  const parted = nums.findLast((v) => /[.,]\d{1,4}$/.test(v));
  const point = parted?.match(/[.,](?=\d+$)/)[0] ?? (delimiter === "," ? "." : ",");
  const tail = parted ? Math.max(...nums.map((v) => v.match(/[.,](\d{1,4})$/)?.[1].length ?? 0)) : 0;
  let [a, b = ""] = String(Math.abs(n)).split(".");
  if (nums.length && nums.every((v) => /[.,]\d+$/.test(v))) b = b.padEnd(tail, "0");
  if (nums.some((v) => /\d \d{3}/.test(v))) a = a.replace(/\B(?=(\d{3})+$)/g, " ");
  return `${n < 0 ? "-" : ""}${a}${b ? point + b : ""}`;
}
