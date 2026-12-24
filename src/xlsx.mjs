// Книга Excel без сторонних библиотек: прочитать, поменять отдельные ячейки, собрать новую.
// При записи меняются только сами ячейки. Стили, примечания, рисунки и всё незнакомое остаются как были.
const dec = new TextDecoder();
const enc = new TextEncoder();
const pipe = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
const LIMIT = 200e6; // распакованная книга больше этого не читается

// ---------- архив ----------
export async function unzip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error("Это старый .xls или книга с паролем. Сохраните её в Excel как обычный .xlsx");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Файл не открывается как книга .xlsx");
  const files = new Map();
  let at = v.getUint32(end + 16, true);
  let total = 0;
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    const [how, size, full, n, x, k, from] = [v.getUint16(at + 10, true), v.getUint32(at + 20, true), v.getUint32(at + 24, true), v.getUint16(at + 28, true), v.getUint16(at + 30, true), v.getUint16(at + 32, true), v.getUint32(at + 42, true)];
    const name = dec.decode(b.subarray(at + 46, at + 46 + n));
    const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
    if ((total += full) > LIMIT) throw new Error("Книга слишком большая");
    const raw = b.subarray(start, start + size);
    if (!name.endsWith("/")) files.set(name, how === 0 ? raw.slice() : await pipe(raw, new DecompressionStream("deflate-raw")));
    at += 46 + n + x + k;
  }
  return files;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc = (d) => {
  let c = 0xffffffff;
  for (const x of d) c = TABLE[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const bytesOf = (...fields) => {
  const out = [];
  for (const [n, x] of fields) for (let i = 0; i < n; i++) out.push(Math.floor(x / 256 ** i) & 255);
  return Uint8Array.from(out);
};
export async function zip(files) {
  const body = [];
  const list = [];
  let at = 0;
  for (const [path, content] of files) {
    const name = enc.encode(path);
    const data = typeof content === "string" ? enc.encode(content) : content;
    const small = await pipe(data, new CompressionStream("deflate-raw"));
    const same = [[2, 20], [2, 0x800], [2, 8], [2, 0], [2, 0x21], [4, crc(data)], [4, small.length], [4, data.length], [2, name.length], [2, 0]];
    body.push(bytesOf([4, 0x04034b50], ...same), name, small);
    list.push(bytesOf([4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), name);
    at += 30 + name.length + small.length;
  }
  const size = list.reduce((n, x) => n + x.length, 0);
  return new Uint8Array(await new Blob([...body, ...list, bytesOf([4, 0x06054b50], [2, 0], [2, 0], [2, files.size], [2, files.size], [4, size], [4, at], [2, 0])]).arrayBuffer());
}

// ---------- адреса ----------
export const colNo = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const colName = (n) => (n > 0 ? colName(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26)) : "");
export const split = (a) => {
  const m = a.match(/^([A-Z]+)(\d+)$/);
  return [Number(m[2]), colNo(m[1])];
};
export const addr = (r, c) => colName(c) + r;

// ---------- чтение ----------
export const unesc = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, h, d, w) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[w] ?? all));
export const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], unesc(m[2] ?? m[3])]));
export const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g"))].map((m) => ({ ...attrs(m[1] ?? ""), body: m[2] ?? "" }));
const textOf = (xml) => tags(xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t").map((t) => unesc(t.body)).join("");
export const CELL = /<((?:\w+:)?)c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/\1c>)/g;

const BUILTIN = { 0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 14: "dd.mm.yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "dd.mm.yyyy h:mm", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 49: "@" };
export const resolve = (base, to) => {
  if (to.startsWith("/")) return to.slice(1);
  const out = base.split("/").slice(0, -1);
  for (const p of to.split("/")) p === ".." ? out.pop() : p !== "." && out.push(p);
  return out.join("/");
};
export const relsOf = (path) => path.replace(/([^/]+)$/, "_rels/$1.rels");

export async function readBook(bytes) {
  const files = await unzip(bytes);
  const get = (p) => (files.has(p) ? dec.decode(files.get(p)) : "");
  const rels = (p) => tags(get(relsOf(p)), "Relationship").map((r) => ({ id: r.Id, type: r.Type ?? "", to: r.TargetMode === "External" ? null : resolve(p, r.Target) }));
  const main = tags(get("_rels/.rels"), "Relationship").find((r) => /officeDocument$/.test(r.Type))?.Target.replace(/^\//, "") ?? "xl/workbook.xml";
  const wb = get(main);
  if (!wb) throw new Error("В файле нет книги Excel");
  const links = rels(main);
  const at = (kind) => links.find((r) => r.type.endsWith(`/${kind}`))?.to;
  const strings = tags(get(at("sharedStrings") ?? ""), "si").map((s) => textOf(s.body));
  const styles = get(at("styles") ?? "");
  const custom = Object.fromEntries(tags(styles, "numFmt").map((f) => [f.numFmtId, f.formatCode]));
  const formats = tags(tags(styles, "cellXfs")[0]?.body ?? "", "xf").map((x) => custom[x.numFmtId] ?? BUILTIN[x.numFmtId] ?? "General");
  const calc = tags(wb, "calcPr")[0] ?? {};
  const book = {
    files, main, styles: at("styles"),
    date1904: /date1904="(1|true)"/.test(wb),
    iterate: /^(1|true)$/.test(calc.iterate ?? "") ? { count: Number(calc.iterateCount ?? 100), delta: Number(calc.iterateDelta ?? 0.001) } : null,
    active: Number(tags(wb, "workbookView")[0]?.activeTab ?? 0),
    names: new Map(), sheets: [],
  };
  for (const s of tags(wb, "sheet")) {
    const id = Object.entries(s).find(([k]) => /(^|:)id$/.test(k) && k !== "id")?.[1];
    const path = links.find((r) => r.id === id)?.to;
    if (!path || !/worksheets\//.test(path)) {
      book.sheets.push({ name: s.name, path: null, cells: new Map(), blanks: new Map(), merges: [], hidden: true });
      continue;
    }
    const xml = get(path);
    const cells = new Map();
    const blanks = new Map(); // пустые, но оформленные ячейки: в бланках это поля для ввода
    const shared = new Map();
    let row = 0;
    let col = 0;
    for (const r of xml.matchAll(/<(?:\w+:)?row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      const own = attrs(r[1] ?? "").r;
      row = own ? Number(own) : row + 1;
      col = 0;
      for (const m of (r[2] ?? "").matchAll(CELL)) {
        const a = attrs(m[2] ?? "");
        col = a.r ? split(a.r)[1] : col + 1;
        const f = m[3] && tags(m[3], "f")[0];
        const raw = m[3] ? tags(m[3], "v")[0]?.body : undefined;
        let v = null;
        if (a.t === "inlineStr") v = textOf(m[3] ?? "");
        else if (raw !== undefined && !(raw === "" && a.t !== "str")) v = a.t === "s" ? strings[Number(raw)] ?? "" : a.t === "str" ? unesc(raw) : a.t === "b" ? raw === "1" : a.t === "e" ? { err: unesc(raw) } : a.t === "d" ? raw : Number(raw);
        const cell = { v, fmt: formats[Number(a.s ?? 0)] ?? "General", s: Number(a.s ?? 0) };
        if (f) {
          cell.f = unesc(f.body);
          if (f.t === "shared") {
            if (cell.f) shared.set(f.si, { f: cell.f, r: row, c: col });
            else {
              const s0 = shared.get(f.si);
              cell.from = s0 && { f: s0.f, dr: row - s0.r, dc: col - s0.c };
            }
          }
          if (f.t === "array") cell.array = f.ref;
          if (f.t === "dataTable") cell.odd = "таблица данных «что если»";
        }
        if (cell.v !== null || f) cells.set(addr(row, col), cell);
        else blanks.set(addr(row, col), cell);
      }
    }
    // Ячейки, которые занимает формула массива: их значение задаёт первая из них
    for (const [a, c] of cells) if (c.array?.includes(":")) {
      const [[r1, c1], [r2, c2]] = c.array.split(":").map(split);
      for (let y = r1; y <= r2; y++) for (let x = c1; x <= c2; x++) if (addr(y, x) !== a && cells.has(addr(y, x))) cells.get(addr(y, x)).spill = a;
    }
    const note = rels(path).find((r) => /\/comments$/.test(r.type))?.to;
    for (const c of tags(note ? get(note) : "", "comment")) {
      const cell = cells.get(c.ref);
      if (cell) cell.note = textOf(c.body).trim();
    }
    book.sheets.push({ name: s.name, path, cells, blanks, hidden: !!s.state && s.state !== "visible", merges: tags(xml, "mergeCell").map((m) => m.ref.split(":").map(split)).filter((m) => m.length === 2) });
  }
  for (const n of tags(wb, "definedName")) if (!n.name.startsWith("_xlnm.")) book.names.set(n.name.toLowerCase(), unesc(n.body));
  return book;
}

// ---------- запись в ту же книгу ----------
const numText = (n) => String(Object.is(n, -0) ? 0 : n);
const typed = (v) => (v === null ? [null, ""] : typeof v === "number" ? [null, numText(v)] : typeof v === "boolean" ? ["b", v ? "1" : "0"] : v.err ? ["e", esc(v.err)] : ["str", esc(v)]);

// Значение для записи: просто значение или { v, f, s }, где f формула, s номер стиля
const whole = (x) => (x !== null && typeof x === "object" && !x.err ? x : { v: x });
function cellXml(p, a, ca, kids, x) {
  const { v = null, f: text, s } = whole(x);
  const [t, body] = typed(v);
  const f = text !== undefined ? `<${p}f>${esc(text)}</${p}f>` : kids.match(/<(?:\w+:)?f\b(?:[^>]*?\/>|[\s\S]*?<\/(?:\w+:)?f>)/)?.[0] ?? "";
  let rest = ca.replace(/\s+t\s*=\s*("[^"]*"|'[^']*')/, "");
  if (s !== undefined) rest = `${rest.replace(/\s+s\s*=\s*("[^"]*"|'[^']*')/, "")}${s ? ` s="${s}"` : ""}`;
  if (!/\sr\s*=/.test(rest)) rest = ` r="${a}"${rest}`;
  const inline = t === "str" && !f;
  return `<${p}c${rest}${t && !inline ? ` t="${t}"` : ""}${inline ? ' t="inlineStr"' : ""}>${f}${inline ? `<${p}is><${p}t xml:space="preserve">${body}</${p}t></${p}is>` : body === "" && t === null ? "" : `<${p}v>${body}</${p}v>`}</${p}c>`;
}

// Ставит значения в лист. Ячейки или строки, которой в файле ещё нет, создаёт на своём месте, со стилем строки или столбца.
// rows: номер строки -> атрибуты для новых строк
export function putCells(xml, map, rows = new Map()) {
  const todo = new Map(); // строка -> Map(столбец -> [адрес, значение])
  for (const [a, x] of map) {
    const [r, c] = split(a);
    if (!todo.has(r)) todo.set(r, new Map());
    todo.get(r).set(c, [a, x]);
  }
  const cols = tags(tags(xml, "cols")[0]?.body ?? "", "col").map((c) => [Number(c.min), Number(c.max), Number(c.style ?? 0)]);
  const make = (p, c, [a, x], own) => {
    const s = own ?? cols.find(([from, to]) => c >= from && c <= to)?.[2];
    const { v = null, f, s: mine } = whole(x);
    return v === null && f === undefined && mine === undefined ? "" : cellXml(p, a, s ? ` s="${s}"` : "", "", x);
  };
  const fresh = (p, r) => {
    const own = rows.get(r) ?? "";
    const line = [...todo.get(r)].sort(([a], [b]) => a - b).map(([c, x]) => make(p, c, x, attrs(own).s)).join("");
    todo.delete(r);
    return line || own ? `<${p}row r="${r}"${own}>${line}</${p}row>` : "";
  };
  const before = (p, r) => [...todo.keys()].filter((x) => x < r).sort((a, b) => a - b).map((x) => fresh(p, x)).join("");
  let row = 0;
  let last = "";
  const data = (sheet) => sheet.replace(/<((?:\w+:)?)row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g, (all, p, a = "", inner = "") => {
    last = p;
    const own = attrs(a);
    row = own.r ? Number(own.r) : row + 1;
    const lead = before(p, row);
    const mine = todo.get(row);
    if (!mine) return lead + all;
    let col = 0;
    let body = inner.replace(CELL, (cell, q, ca = "", kids = "") => {
      const at = attrs(ca).r;
      col = at ? split(at)[1] : col + 1;
      const early = [...mine].filter(([c]) => c < col).sort(([x], [y]) => x - y).map(([c, x]) => (mine.delete(c), make(q, c, x, own.s))).join("");
      if (!mine.has(col)) return early + cell;
      const [adr, x] = mine.get(col);
      mine.delete(col);
      return early + cellXml(q, adr, ca, kids, x);
    });
    body += [...mine].sort(([x], [y]) => x - y).map(([c, x]) => make(p, c, x, own.s)).join("");
    todo.delete(row);
    return `${lead}<${p}row${a.replace(/\s+spans\s*=\s*"[^"]*"/, "")}>${body}</${p}row>`;
  });
  return xml.replace(/<((?:\w+:)?)sheetData(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?sheetData>)/, (_, p, a = "", inner = "") => {
    const body = data(inner);
    return `<${p}sheetData${a}>${body}${before(last || p, Infinity)}</${p}sheetData>`;
  });
}

// Excel пересчитает книгу при открытии. Если строки про расчёт в файле нет, она ставится на положенное место.
export function recalcOnOpen(wb) {
  if (/<(?:\w+:)?calcPr\b/.test(wb)) return wb.replace(/<((?:\w+:)?)calcPr\b([^>]*?)(\/?)>/, (_, p, a, end) => `<${p}calcPr${a.replace(/\s+fullCalcOnLoad\s*=\s*"[^"]*"/, "")} fullCalcOnLoad="1"${end}>`);
  for (const t of ["definedNames", "externalReferences", "functionGroups", "sheets"]) {
    const m = wb.match(new RegExp(`</((?:\\w+:)?)${t}>`));
    if (m) return wb.replace(m[0], `${m[0]}<${m[1]}calcPr calcId="0" fullCalcOnLoad="1"/>`);
  }
  return wb;
}

// changed: имя листа -> Map(адрес -> новое значение). Формулы не трогаются, меняется их последний результат.
export async function patchBook(book, changed, extra = []) {
  const files = new Map(book.files);
  for (const [name, map] of changed) {
    const { path } = book.sheets.find((s) => s.name === name);
    files.set(path, enc.encode(putCells(dec.decode(files.get(path)), map)));
  }
  files.set(book.main, enc.encode(recalcOnOpen(dec.decode(files.get(book.main)))));
  for (const s of extra) addSheet(files, book, s);
  return zip(files);
}

// rows: [[ячейка, …], …], ячейка это { v, f, fmt, bold } или просто значение
function sheetXml(rows, style, cols, merges = []) {
  const cell = (x, r, c) => {
    const o = x !== null && typeof x === "object" && !x.err ? x : { v: x };
    if (o.v == null && !o.f) return "";
    const [t, v] = typed(o.v ?? null);
    const s = style(o.fmt ?? "General", !!o.bold);
    const at = `<c r="${addr(r, c)}"${s ? ` s="${s}"` : ""}`;
    if (o.f) return `${at}${t ? ` t="${t}"` : ""}><f${o.array ? ` t="array" ref="${o.array}"` : ""}>${esc(o.f)}</f>${v === "" ? "" : `<v>${v}</v>`}</c>`;
    return t === "str" ? `${at} t="inlineStr"><is><t xml:space="preserve">${v}</t></is></c>` : `${at}${t ? ` t="${t}"` : ""}><v>${v}</v></c>`;
  };
  const wide = cols.length ? `<cols>${cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${wide}<sheetData>${rows.map((r, i) => {
    const body = (r ?? []).map((x, c) => cell(x ?? null, i + 1, c + 1)).join("");
    return body ? `<row r="${i + 1}">${body}</row>` : "";
  }).join("")}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${esc(m)}"/>`).join("")}</mergeCells>` : ""}</worksheet>`;
}
const widths = (rows) => {
  const out = [];
  for (const r of rows) (r ?? []).forEach((x, c) => {
    const o = x !== null && typeof x === "object" && !x.err ? x : { v: x };
    out[c] = Math.min(44, Math.max(out[c] ?? 10, typeof o.v === "string" ? o.v.length + 2 : 12));
  });
  return Array.from(out, (w) => w ?? 10);
};
const SHEET = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
const SHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";

function addSheet(files, book, { name, rows, merges }) {
  const get = (p) => dec.decode(files.get(p));
  const put = (p, s) => files.set(p, enc.encode(s));
  let n = 1;
  while (files.has(`xl/worksheets/sheet${n}.xml`)) n++;
  const path = `xl/worksheets/sheet${n}.xml`;
  // Свои форматы дописываются в конец списка стилей, старые номера не сдвигаются
  let styles = book.styles ? get(book.styles) : "";
  const made = new Map();
  const style = (fmt, bold) => {
    const xfs = styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
    if (!xfs || (fmt === "General" && !bold)) return 0;
    const key = `${fmt}|${bold}`;
    if (!made.has(key)) {
      const count = tags(xfs[1], "xf").length;
      let id = Object.entries(BUILTIN).find(([k, f]) => f === fmt && Number(k) !== 14 && Number(k) !== 22)?.[0];
      if (id === undefined) {
        id = Math.max(163, ...tags(styles, "numFmt").map((f) => Number(f.numFmtId))) + 1;
        const one = `<numFmt numFmtId="${id}" formatCode="${esc(fmt)}"/>`;
        styles = /<numFmts\b/.test(styles) ? styles.replace(/<numFmts\b[^>]*>/, (m) => m + one) : styles.replace(/(<styleSheet\b[^>]*>)/, `$1<numFmts count="1">${one}</numFmts>`);
      }
      styles = styles.replace(/<numFmts\b[^>]*>(?=([\s\S]*?)<\/numFmts>)/, (_, b) => `<numFmts count="${tags(b, "numFmt").length}">`);
      let font = 0;
      if (bold) {
        font = tags(styles.match(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/)?.[1] ?? "", "font").length;
        styles = styles.replace(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/, (_, b) => `<fonts count="${font + 1}">${b}<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>`);
      }
      styles = styles.replace(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/, (_, b) => `<cellXfs count="${count + 1}">${b}<xf numFmtId="${id}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"${bold ? ' applyFont="1"' : ""}/></cellXfs>`);
      made.set(key, count);
    }
    return made.get(key);
  };
  put(path, sheetXml(rows, style, widths(rows), merges));
  if (book.styles) put(book.styles, styles);
  put("[Content_Types].xml", get("[Content_Types].xml").replace("</Types>", `<Override PartName="/${path}" ContentType="${SHEET_TYPE}"/></Types>`));
  const rel = relsOf(book.main);
  put(rel, get(rel).replace("</Relationships>", `<Relationship Id="rIdNew${n}" Type="${SHEET}" Target="/${path}"/></Relationships>`));
  const wb = get(book.main);
  const taken = new Set(tags(wb, "sheet").map((s) => s.name.toLowerCase()));
  let title = name;
  for (let i = 2; taken.has(title.toLowerCase()); i++) title = `${name} ${i}`;
  const id = Math.max(0, ...tags(wb, "sheet").map((s) => Number(s.sheetId))) + 1;
  put(book.main, wb.replace(/<\/((?:\w+:)?)sheets>/, (_, p) => `<${p}sheet name="${esc(title)}" sheetId="${id}" xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships" rel:id="rIdNew${n}"/></${p}sheets>`));
}

// ---------- новая книга ----------
export async function makeBook(sheets, names = new Map()) {
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const files = new Map();
  files.set("[Content_Types].xml", enc.encode(`${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`));
  files.set("_rels/.rels", enc.encode(`${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`));
  files.set("xl/workbook.xml", enc.encode(`${X}<workbook xmlns="${S}" xmlns:r="${R}"><sheets></sheets>${names.size ? `<definedNames>${[...names].map(([k, v]) => `<definedName name="${esc(k)}">${esc(v)}</definedName>`).join("")}</definedNames>` : ""}<calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`));
  files.set("xl/_rels/workbook.xml.rels", enc.encode(`${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="${R}/styles" Target="styles.xml"/></Relationships>`));
  files.set("xl/styles.xml", enc.encode(`${X}<styleSheet xmlns="${S}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`));
  for (const s of sheets) addSheet(files, { main: "xl/workbook.xml", styles: "xl/styles.xml" }, s);
  return zip(files);
}
