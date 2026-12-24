// Новая строка в листе Excel так, как её вставил бы сам Excel: всё ниже съезжает, ссылки в формулах
// едут следом, а итоги, диаграммы, фильтр и условное оформление захватывают новую строку.
import { addr, attrs, CELL, esc, relsOf, resolve, split, tags, unesc } from "./xlsx.mjs";
import { shift } from "./formula.mjs";

const dec = new TextDecoder();
const enc = new TextEncoder();
const text = (files, p) => (files.has(p) ? dec.decode(files.get(p)) : "");
const put = (files, p, s) => files.set(p, enc.encode(s));

// Формула по кускам: { kind: "адрес" | "область" | "скобки" | "прочее" }. Скобки это ссылки на умные таблицы: Таблица1[Сумма]
const PIECE = /(?<str>"(?:[^"]|"")*")|(?<sheet>'(?:[^']|'')+'!|(?:\[[^\]]*\])?[\p{L}_][\p{L}\d_.]*!)|(?<ref>\$?[A-Z]{1,3}\$?\d{1,7}(?![\p{L}\d_(.[])(?::\$?[A-Z]{1,3}\$?\d{1,7}(?![\p{L}\d_(.[]))?)|(?<area>\$?\d+:\$?\d+)|(?<name>[\p{L}_\\][\p{L}\d_.]*)|(?<num>\d+(?:\.\d+)?)|(?<any>[\s\S])/uy;
function* pieces(src) {
  let at = 0;
  while (at < src.length) {
    PIECE.lastIndex = at;
    const m = PIECE.exec(src);
    let [kind, t] = Object.entries(m.groups).find(([, v]) => v !== undefined);
    at = PIECE.lastIndex;
    if ((kind === "name" && src[at] === "[") || t === "[") {
      let depth = t === "[" ? 1 : 0;
      do {
        if (src[at] === "'") at++;
        else if (src[at] === "[") depth++;
        else if (src[at] === "]") depth--;
        at++;
      } while (depth && at < src.length);
      t = src.slice(m.index, at);
      kind = "table";
    }
    yield { kind, t };
  }
}
// Протянуть формулу. Куски с умными таблицами не меняются: они и так про «эту строку»
export function drag(src, dr, dc = 0) {
  let out = "";
  let plain = "";
  const flush = () => {
    if (plain) out += shift(plain, dr, dc);
    plain = "";
  };
  for (const { kind, t } of pieces(src)) {
    if (kind === "table") {
      flush();
      out += t;
    } else plain += t;
  }
  flush();
  return out;
}

const PART = /^(\$?)([A-Z]*)(\$?)(\d+)$/;
// p: { sheet, n, push, first, last, c1, c2 }. n: место новой строки; push: всё с этой строки едет вниз; first..last: строки с данными
// how: "все" (области до последней строки данных растут), "закреплённые" (только с $ у конца) или "нет"
function moveRef(t, p, how, near) {
  const parts = t.split(":").map((x) => x.match(PART));
  let [a, b] = [Number(parts[0][4]), Number((parts[1] ?? parts[0])[4])];
  const [a0, b0] = [a, b];
  if (parts[1]) {
    const cols = !parts[0][2] || (split(`${parts[0][2]}1`)[1] <= p.c2 && split(`${parts[1][2]}1`)[1] >= p.c1);
    const empty = p.last < p.first && a === p.n && cols;
    if (p.push && a >= p.n && !empty) a++;
    if (p.push && b >= p.n) b++;
    else if (b === p.last && cols && (a0 <= p.first || near) && (a0 < b0 || p.first === p.last) && (how === "все" || (how === "закреплённые" && (parts[1][3] || !parts[1][2] && parts[1][1])))) b++;
  } else if (p.push && a >= p.n) a = b = a + 1;
  if (a === a0 && b === b0) return t;
  const line = (m, r) => `${m[1]}${m[2]}${m[3]}${r}`;
  return parts[1] ? `${line(parts[0], a)}:${line(parts[1], b)}` : line(parts[0], a);
}
const bare = (t) => (t.startsWith("'") ? t.slice(1, -2).replaceAll("''", "'") : t.slice(0, -1)).toLowerCase();
export function moveFormula(src, p, { here, how = "все", near = false }) {
  let out = "";
  let mine = here;
  for (const { kind, t } of pieces(src)) {
    if (kind === "sheet") mine = bare(t) === p.sheet.toLowerCase();
    out += (kind === "ref" || kind === "area") && mine ? moveRef(t, p, how, near) : t;
    if (kind !== "sheet") mine = here;
  }
  return out;
}
// Список областей в оформлении: «A2:F10 H2:H10»
const moveList = (s, p, grow) => s.split(/\s+/).filter(Boolean).map((t) => {
  if (!/^\$?[A-Z]+\$?\d+(:\$?[A-Z]+\$?\d+)?$/.test(t)) return t;
  if (!t.includes(":") && grow && split(t.replaceAll("$", ""))[0] === p.last && inside(t, p)) return moveRef(`${t}:${t}`, { ...p, first: p.last }, "все", true);
  return moveRef(t, p, grow ? "все" : "нет", grow);
}).join(" ");
const inside = (t, p) => {
  const c = split(t.replaceAll("$", ""))[1];
  return c >= p.c1 && c <= p.c2;
};

// ---------- ячейки листа ----------
function moveSheet(xml, p, here) {
  // Сначала все формулы листа: у «общих» формул свой текст есть только у первой ячейки
  const list = [];
  let row = 0;
  let col = 0;
  const walk = (src, onRow, onCell) => src.replace(/<((?:\w+:)?)row(\s[^>]*?)?(\/>|>([\s\S]*?)<\/\1row>)/g, (all, q, a = "", tail, inner) => {
    const own = attrs(a).r;
    row = own ? Number(own) : row + 1;
    col = 0;
    const r = row;
    const body = inner === undefined ? undefined : inner.replace(CELL, (cell, w, ca = "", kids) => {
      const at = attrs(ca).r;
      col = at ? split(at)[1] : col + 1;
      return onCell(cell, { w, ca, kids, r, c: col });
    });
    return onRow(all, { q, a, body, r, same: body === inner });
  });
  const F = /<((?:\w+:)?)f(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/\1f>)/;
  const groups = new Map();
  walk(xml, (all) => all, (cell, { kids, r, c }) => {
    const m = kids?.match(F);
    if (!m) return cell;
    const a = attrs(m[2] ?? "");
    const x = { r, c, si: a.t === "shared" ? a.si : undefined, src: unesc(m[3] ?? "") };
    if (x.si !== undefined && x.src && !groups.has(x.si)) groups.set(x.si, x);
    list.push(x);
    return cell;
  });
  const down = (r) => (here && p.push && r >= p.n ? r + 1 : r);
  const fresh = new Map(); // «строка,столбец» -> { f, alone }
  const broken = new Set();
  for (const x of list) {
    const head = x.si !== undefined ? groups.get(x.si) : null;
    const src = x.src || (head ? drag(head.src, x.r - head.r, x.c - head.c) : "");
    const inData = here && x.r >= p.first && x.r <= p.last && x.c >= p.c1 && x.c <= p.c2;
    x.f = src && moveFormula(src, p, { here, how: inData ? "закреплённые" : "все", near: here && x.r === p.n });
    x.same = x.f === src;
    if (head && head !== x && x.f !== drag(head.f, down(x.r) - down(head.r), x.c - head.c)) broken.add(x.si);
    fresh.set(`${x.r},${x.c}`, x);
  }
  row = 0;
  let any = false;
  const out = walk(xml, (all, { q, a, body, r, same }) => {
    const to = down(r);
    if (to === r && same) return all;
    any = true;
    const rest = /\sr\s*=/.test(a) ? a.replace(/(\sr\s*=\s*["'])\d+/, `$1${to}`) : ` r="${to}"${a}`;
    return body === undefined ? `<${q}row${rest}/>` : `<${q}row${rest}>${body}</${q}row>`;
  }, (cell, { w, ca, kids, r, c }) => {
    const to = down(r);
    const x = fresh.get(`${r},${c}`);
    const alone = x && x.si !== undefined && broken.has(x.si);
    if (to === r && (!x || (x.same && !alone))) return cell;
    const at = addr(to, c);
    const rest = /\sr\s*=/.test(ca) ? ca.replace(/(\sr\s*=\s*["'])[A-Z]+\d+/, `$1${at}`) : ` r="${at}"${ca}`;
    if (kids === undefined) return `<${w}c${rest}/>`;
    const inner = !x ? kids : kids.replace(F, (all, q, fa = "") => {
      if (alone) return `<${q}f>${esc(x.f)}</${q}f>`;
      const own = fa.replace(/(\sref\s*=\s*")([^"]*)/, (_, k, v) => k + moveList(v, p, false));
      return x.src ? `<${q}f${own}>${esc(x.f)}</${q}f>` : `<${q}f${own}/>`;
    });
    return `<${w}c${rest}>${inner}</${w}c>`;
  });
  return any ? out : xml;
}

// Всё, что в листе кроме ячеек: объединения, оформление, списки, фильтр, ссылки, разрывы страниц
function moveRest(xml, p, here) {
  const at = xml.search(/<(?:\w+:)?sheetData[\s>/]/);
  const end = xml.match(/<\/(?:\w+:)?sheetData>/);
  const stop = end ? end.index + end[0].length : at;
  const f = (src) => esc(moveFormula(unesc(src), p, { here, how: "все", near: false }));
  const fix = (part) => {
    let s = part.replace(/(<((?:\w+:)?(?:formula|formula1|formula2|f))(?:\s[^>]*)?>)([^<]*)(<\/\2>)/g, (_, a, __, v, z) => a + f(v) + z);
    if (!here) return s;
    s = s.replace(/(<(?:\w+:)?(?:conditionalFormatting|dataValidation|ignoredError|protectedRange)\s[^>]*?\bsqref=")([^"]*)/g, (_, a, v) => a + moveList(v, p, true));
    s = s.replace(/(<(?:\w+:)?(?:autoFilter|sortState|sortCondition)\s[^>]*?\bref=")([^"]*)/g, (_, a, v) => a + moveList(v, p, true));
    s = s.replace(/(<(?:\w+:)?(?:mergeCell|hyperlink)\s[^>]*?\bref=")([^"]*)/g, (_, a, v) => a + moveList(v, p, false));
    s = s.replace(/(<((?:\w+:)?sqref)>)([^<]*)(<\/\2>)/g, (_, a, __, v, z) => a + moveList(v, p, true) + z);
    if (p.push) s = s.replace(/<(?:\w+:)?rowBreaks[\s\S]*?<\/(?:\w+:)?rowBreaks>/g, (b) => b.replace(/(\sid=")(\d+)/g, (_, k, v) => k + (Number(v) >= p.n ? Number(v) + 1 : v)));
    return s;
  };
  return fix(xml.slice(0, at)).replace(/(<(?:\w+:)?dimension\s[^>]*?ref=")([A-Z]+\d+)(?::([A-Z]+)(\d+))?/, (_, a, from, c, r) => (here && c ? `${a}${from}:${c}${Math.max(Number(r) + (p.push ? 1 : 0), p.n)}` : _)) + xml.slice(at, stop) + fix(xml.slice(stop));
}

// files меняется на месте. sheet: лист книги из readBook
export function makeRoom(files, book, sheet, p) {
  p = { ...p, sheet: sheet.name };
  const word = sheet.name.replaceAll("'", "''").toLowerCase();
  for (const s of book.sheets) {
    if (!s.path) continue;
    const xml = text(files, s.path);
    const here = s === sheet;
    if (!here && !unesc(xml).toLowerCase().includes(word)) continue;
    const next = moveRest(moveSheet(xml, p, here), p, here);
    if (next !== xml) put(files, s.path, next);
  }
  const other = (src) => moveFormula(src, p, { here: false });
  put(files, book.main, text(files, book.main).replace(/(<((?:\w+:)?definedName)\s[^>]*>)([^<]*)(<\/\2>)/g, (_, a, __, v, z) => a + esc(other(unesc(v))) + z));
  for (const path of files.keys()) {
    if (/^xl\/charts\/[^/]+\.xml$/.test(path)) {
      const xml = text(files, path);
      const next = xml.replace(/(<((?:\w+:)?f)(?:\s[^>]*)?>)([^<]*)(<\/\2>)/g, (_, a, __, v, z) => a + esc(other(unesc(v))) + z);
      if (next !== xml) put(files, path, next);
    }
    if (/pivotCacheDefinition\d*\.xml$/.test(path)) {
      const xml = text(files, path);
      put(files, path, xml.replace(/<(?:\w+:)?worksheetSource\s[^>]*>/, (t) => (attrs(t).sheet === sheet.name ? t.replace(/(\sref=")([^"]*)/, (_, a, v) => a + moveList(v, p, true)) : t)));
    }
  }
  const rels = tags(text(files, relsOf(sheet.path)), "Relationship").filter((r) => r.TargetMode !== "External").map((r) => resolve(sheet.path, r.Target));
  for (const path of rels) {
    if (!files.has(path)) continue;
    const xml = text(files, path);
    let next = xml;
    if (/\/tables\//.test(path)) next = moveTable(xml, p);
    else if (p.push && /omments/.test(path) && /\.xml$/.test(path)) next = xml.replace(/(<(?:\w+:)?(?:comment|threadedComment)\s[^>]*?\bref=")([A-Z]+\d+)/g, (_, a, v) => a + moveList(v, p, false));
    else if (p.push && /\.vml$/.test(path)) {
      next = xml.replace(/(<x:Row>\s*)(\d+)/g, (_, a, v) => a + (Number(v) + 1 >= p.n ? Number(v) + 1 : v))
        .replace(/(<x:Anchor>)([^<]*)/g, (_, a, v) => {
          const n = v.split(",").map((x) => Number(x));
          if (n[2] + 2 >= p.n && n.length === 8) [n[2], n[6]] = [n[2] + 1, n[6] + 1];
          return a + n.join(", ");
        });
    } else if (p.push && /\/drawings\/[^/]+\.xml$/.test(path)) {
      next = xml.replace(/(<((?:\w+:)?(?:from|to))>[\s\S]*?<((?:\w+:)?row)>)(\d+)/g, (_, a, __, ___, v) => a + (Number(v) + 1 >= p.n ? Number(v) + 1 : v));
    }
    if (next !== xml) put(files, path, next);
  }
}
function moveTable(xml, p) {
  const t = tags(xml, "table")[0];
  if (!t?.ref) return xml;
  const [[r1, c1], [r2, c2]] = t.ref.split(":").map(split);
  const mine = p.c1 <= c2 && p.c2 >= c1 && r1 < p.n;
  const end = r2 - Number(t.totalsRowCount ?? 0);
  // Пустая строка внутри умной таблицы уже её часть, расти нечему
  const grow = mine && end === p.n - 1 ? 1 : 0;
  const down = p.push && r1 >= p.n ? 1 : 0;
  const longer = p.push && !down && r2 >= p.n ? 1 : grow;
  const to = (ref, tail) => {
    const [[a, b], [c, d]] = ref.split(":").map(split);
    return `${addr(a + down, b)}:${addr(c + down + tail, d)}`;
  };
  return xml.replace(/(<(?:\w+:)?table\s[^>]*?\sref=")([^"]*)/, (_, a, v) => a + to(v, down ? 0 : longer))
    .replace(/(<(?:\w+:)?autoFilter\s[^>]*?ref=")([^"]*)/, (_, a, v) => a + to(v, down ? 0 : mine && (grow || (p.push && end >= p.n)) ? 1 : 0));
}
export const tableOver = (files, sheet, row, c1, c2) => {
  for (const r of tags(text(files, relsOf(sheet.path)), "Relationship")) {
    const path = r.TargetMode === "External" ? "" : resolve(sheet.path, r.Target);
    if (!/\/tables\//.test(path) || !files.has(path)) continue;
    const t = tags(text(files, path), "table")[0];
    const [[r1, x1], [r2, x2]] = t.ref.split(":").map(split);
    if (r1 === row && x1 <= c2 && x2 >= c1) return { from: r1, to: r2 - Number(t.totalsRowCount ?? 0), path };
  }
  return null;
};

// Копия стиля с другим форматом числа. Возвращает номер стиля
export function styleWith(files, book, base, numFmtId) {
  const xml = text(files, book.styles);
  const m = xml.match(/<((?:\w+:)?)cellXfs\b[^>]*>([\s\S]*?)<\/\1cellXfs>/);
  if (!m) return base;
  const all = [...m[2].matchAll(/<(?:\w+:)?xf\b(?:[^>]*?\/>|[\s\S]*?<\/(?:\w+:)?xf>)/g)].map((x) => x[0]);
  const from = all[base] ?? all[0];
  const made = from.replace(/\snumFmtId="[^"]*"|\sapplyNumberFormat="[^"]*"/g, "").replace(/^<((?:\w+:)?)xf/, `<$1xf numFmtId="${numFmtId}" applyNumberFormat="1"`);
  const old = all.indexOf(made);
  if (old >= 0) return old;
  put(files, book.styles, xml.replace(m[0], () => `<${m[1]}cellXfs count="${all.length + 1}">${m[2]}${made}</${m[1]}cellXfs>`));
  return all.length;
}
export { text as fileText, put as putFile };
