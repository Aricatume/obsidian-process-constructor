// Документ Word без сторонних библиотек: прочитать в Markdown и заполнить бланк с метками {{поле}}.
// Модели здесь нет. При заполнении меняется только текст меток, всё остальное возвращается знак в знак.
import { unzip, zip, esc } from "./xlsx.mjs";

const dec = new TextDecoder();
const enc = new TextEncoder();
const MAIN = /^http:\/\/(schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main|purl\.oclc\.org\/ooxml\/wordprocessingml\/main)$/;

// ---------- XML ----------
// Дерево без потерь: у каждого узла лежит исходная запись, поэтому нетронутое собирается обратно точно таким же.
// Имена из главного пространства Word пишутся без приставки (p, r, t), остальные с ней (mc:Choice, m:t).
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!(?:"[^"]*"|[^">])*>|<\/?[^\s>/]+(?:"[^"]*"|'[^']*'|[^"'>])*>|[^<]+/g;
const NAMES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unesc = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, h, d, w) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : NAMES[w] ?? all));

function parse(xml) {
  const root = { name: "", open: "", kids: [], close: "" };
  const stack = [root];
  let main = null;
  for (const [raw] of xml.matchAll(TOKEN)) {
    const top = stack.at(-1);
    if (raw[0] !== "<" || raw[1] === "!" || raw[1] === "?") {
      top.kids.push({ raw });
      continue;
    }
    if (raw[1] === "/") {
      if (stack.length === 1) throw new Error("Файл повреждён: Word его тоже не откроет");
      top.close = raw;
      stack.pop();
      continue;
    }
    if (main === null) {
      const m = [...raw.matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*["']([^"']+)["']/g)].find((x) => MAIN.test(x[2]));
      main = m ? (m[1] ? `${m[1]}:` : "") : "w:";
    }
    const full = raw.match(/^<([^\s>/]+)/)[1];
    const node = { name: main ? (full.startsWith(main) ? full.slice(main.length) : full) : full, tag: full, open: raw, kids: [], close: "" };
    top.kids.push(node);
    if (!raw.endsWith("/>") && stack.push(node) > 1000) throw new Error("Документ устроен слишком сложно: таблицы вложены друг в друга сотни раз");
  }
  if (stack.length > 1) throw new Error("Файл повреждён: Word его тоже не откроет");
  return root;
}
const build = (n) => {
  const out = [];
  const go = (x) => {
    if (x.raw !== undefined) return void out.push(x.raw);
    out.push(x.open);
    x.kids.forEach(go);
    out.push(x.close);
  };
  go(n);
  return out.join("");
};
const clone = (n) => (n.raw !== undefined ? { raw: n.raw } : { ...n, kids: n.kids.map(clone) });
const attr = (n, name) => {
  const m = n?.open.match(new RegExp(`\\s(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return m ? unesc(m[1] ?? m[2]) : null;
};
const kid = (n, ...path) => path.reduce((x, name) => x?.kids?.find((k) => k.name === name), n);
const kidsOf = (n, name) => n?.kids?.filter((k) => k.name === name) ?? [];
const all = (n, name, out = []) => {
  for (const k of n?.kids ?? []) {
    if (k.name === name) out.push(k);
    all(k, name, out);
  }
  return out;
};
const inner = (n) => n.kids.map((k) => (k.raw === undefined ? "" : k.raw.startsWith("<![CDATA[") ? k.raw.slice(9, -3) : k.raw.startsWith("<") ? "" : unesc(k.raw))).join("");
const on = (n) => !!n && !/^(0|false|off|none)$/.test(attr(n, "val") ?? "1");

// ---------- файл ----------
async function openPack(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const head = String.fromCharCode(...b.subarray(0, 5));
  if (b[0] === 0xd0 && b[1] === 0xcf) {
    const locked = dec.decode(b.filter((x) => x)).includes("EncryptedPackage");
    throw new Error(locked ? "Документ закрыт паролем. Снимите пароль в Word и сохраните заново" : "Это старый .doc. Откройте его в Word и сохраните как .docx");
  }
  if (head === "{\\rtf") throw new Error("Это файл .rtf. Откройте его в Word и сохраните как .docx");
  let files;
  try {
    files = await unzip(b);
  } catch (e) {
    throw new Error(/слишком больш/.test(e.message) ? "Документ слишком большой" : "Файл не открывается как документ Word", { cause: e });
  }
  const get = (p) => (files.has(p) ? parse(dec.decode(files.get(p))) : null);
  const rels = (p) => all(get(p.replace(/([^/]*)$/, "_rels/$1.rels")), "Relationship").map((r) => ({
    id: attr(r, "Id"), kind: (attr(r, "Type") ?? "").split("/").at(-1),
    to: attr(r, "TargetMode") === "External" ? null : (attr(r, "Target") ?? "").startsWith("/") ? attr(r, "Target").slice(1) : new URL(attr(r, "Target") ?? "", `http://x/${p}`).pathname.slice(1).replace(/%[0-9a-f]{2}/gi, (x) => decodeURIComponent(x)),
  }));
  const main = rels("").find((r) => r.kind === "officeDocument")?.to;
  if (!main || !files.has(main) || !kid(get(main), "document")) throw new Error(files.has("mimetype") ? "Это документ OpenOffice. Сохраните его как .docx" : "В файле нет документа Word");
  return { files, get, main, rels: rels(main) };
}

// ---------- нумерация ----------
const ROMAN = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
const roman = (n) => ROMAN.reduce((s, [v, r]) => { while (n >= v) (s += r), (n -= v); return s; }, "");
const letters = (abc) => (n) => abc[(n - 1) % abc.length].repeat(Math.floor((n - 1) / abc.length) + 1);
const FORMAT = {
  decimalZero: (n) => String(n).padStart(2, "0"),
  lowerRoman: roman, upperRoman: (n) => roman(n).toUpperCase(),
  lowerLetter: letters("abcdefghijklmnopqrstuvwxyz"), upperLetter: letters("ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
  russianLower: letters("абвгдежзиклмнопрстуфхцчшщэюя"), russianUpper: letters("АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ"),
  none: () => "",
};
// Номера пунктов в договоре чаще всего ставит сам Word, в тексте их нет. Здесь они считаются так же, как на экране.
function numbering(root) {
  const abstract = new Map(all(root, "abstractNum").map((a) => [attr(a, "abstractNumId"), a]));
  const nums = new Map(kidsOf(kid(root, "numbering"), "num").map((n) => [attr(n, "numId"), n]));
  const counts = new Map(); // список -> счётчики уровней
  const seen = new Set();
  const listOf = (id) => {
    const num = nums.get(id);
    let a = abstract.get(attr(kid(num, "abstractNumId"), "val"));
    const link = attr(kid(a, "numStyleLink"), "val");
    if (link) a = [...abstract.values()].find((x) => attr(kid(x, "styleLink"), "val") === link) ?? a;
    return { num, a };
  };
  const level = ({ num, a }, i) => {
    const over = kidsOf(num, "lvlOverride").find((o) => attr(o, "ilvl") === String(i));
    const l = kid(over, "lvl") ?? kidsOf(a, "lvl").find((x) => attr(x, "ilvl") === String(i));
    const from = attr(kid(over, "startOverride"), "val");
    const v = (name) => attr(kid(l, name), "val");
    return l && { fmt: v("numFmt") ?? "decimal", text: v("lvlText") ?? "", start: Number(from ?? v("start") ?? 0), restart: from !== null, back: v("lvlRestart"), legal: on(kid(l, "isLgl")) };
  };
  return {
    levelFor: (id, style) => attr(kidsOf(listOf(id).a, "lvl").find((l) => attr(kid(l, "pStyle"), "val") === style), "ilvl"),
    next(id, i) {
      const list = listOf(id);
      const own = list.a && level(list, i);
      if (!own) return null;
      if (!counts.has(list.a)) counts.set(list.a, []);
      const n = counts.get(list.a);
      if (own.restart && !seen.has(`${id}/${i}`)) n[i] = undefined;
      seen.add(`${id}/${i}`);
      for (let k = 0; k < i; k++) n[k] ??= level(list, k)?.start ?? 1;
      n[i] = n[i] === undefined ? own.start : n[i] + 1;
      for (let k = i + 1; k < 9; k++) {
        const back = level(list, k)?.back;
        if (back === null || back === undefined || (back !== "0" && i < Number(back))) n[k] = undefined;
      }
      if (own.fmt === "bullet") return { bullet: true };
      return { label: own.text.replace(/%(\d)/g, (_, d) => {
        const fmt = own.legal ? "decimal" : level(list, d - 1)?.fmt;
        return (FORMAT[fmt] ?? String)(n[d - 1] ?? 1);
      }).trim() };
    },
  };
}

function styleBook(root) {
  const byId = new Map(all(root, "style").map((s) => [attr(s, "styleId"), s]));
  const base = [...byId.values()].find((s) => attr(s, "type") === "paragraph" && attr(s, "default") === "1");
  const chain = (id) => {
    const out = [];
    for (let s = byId.get(id); s && !out.includes(s); s = byId.get(attr(kid(s, "basedOn"), "val"))) out.push(s);
    return out;
  };
  return {
    base: attr(base, "styleId"),
    chain,
    find: (id, ...path) => chain(id).map((s) => kid(s, ...path)).find(Boolean),
    names: (id) => chain(id).map((s) => (attr(kid(s, "name"), "val") ?? "").toLowerCase()),
  };
}

// ---------- чтение ----------
const SKIP = new Set(["del", "moveFrom", "instrText", "delText", "rPr", "pPr", "sdtPr", "tblPr", "trPr", "tcPr", "mc:Fallback", "sectPr", "fldData"]);
const BOX = { 0xfe: "☒", 0xfd: "☒", 0x78: "☒", 0xfc: "✓", 0x52: "☑", 0x53: "☒", 0xa8: "☐", 0x6f: "☐", 0x71: "☐", 0x72: "☐", 0xa3: "☐", 0x2a: "☐", 0xb7: "•", 0xa7: "•", 0xe0: "→" };
const PAGE = /^(?:(?:стр(?:аница|\.)?|page|лист)\s*)?[-–—\s]*\d*[-–—\s]*(?:(?:из|of|\/)\s*\d+)?$/i;
const letterBag = (s) => s.replace(/\s/g, "").length;

export async function readDocx(bytes) {
  const pack = await openPack(bytes);
  const part = (kind) => pack.rels.find((r) => r.kind === kind && r.to);
  const styles = styleBook(part("styles") && pack.get(part("styles").to));
  const nums = numbering(part("numbering") && pack.get(part("numbering").to));
  const root = pack.get(pack.main);
  const body = kid(root, "document", "body");
  const doubts = [];
  const found = { edits: false, hidden: 0, toc: 0, pics: 0, odd: new Set(), math: false, inserted: false, struck: 0, comments: false };
  let taken = 0; // сколько знаков взято из источника
  const made = []; // абзацы, которые обязаны дойти до ответа
  const notes = [];

  const prop = (p, r, name) => {
    const own = kid(r, "rPr", name);
    if (own) return on(own);
    const rs = attr(kid(r, "rPr", "rStyle"), "val");
    return on((rs && styles.find(rs, "rPr", name)) ?? styles.find(p.style, "rPr", name));
  };

  // Формула в одну строку: дроби, степени и корни понятны и так, остальное лучше сверить глазами
  const math = (n) => {
    const part = (x, name) => (kid(x, `m:${name}`)?.kids ?? []).map(math).join("");
    if (n.name === "m:t") {
      const s = inner(n);
      taken += letterBag(s);
      return s;
    }
    if (n.name === "m:f") return `(${part(n, "num")})/(${part(n, "den")})`;
    if (n.name === "m:sSup") return `${part(n, "e")}^(${part(n, "sup")})`;
    if (n.name === "m:sSub") return `${part(n, "e")}_(${part(n, "sub")})`;
    if (n.name === "m:rad") return `√${part(n, "deg") ? `[${part(n, "deg")}]` : ""}(${part(n, "e")})`;
    if (n.name === "m:d") return `(${kidsOf(n, "m:e").map((e) => e.kids.map(math).join("")).join("; ")})`;
    if (/^m:(nary|m|eqArr|groupChr|limLow|limUpp|sPre|sSubSup|func|bar|acc)$/.test(n.name)) found.math = true;
    return (n.kids ?? []).filter((k) => !/Pr$/.test(k.name ?? "Pr")).map(math).join("");
  };

  // Текст абзаца. Надписи внутри него откладываются в boxes, это отдельные блоки.
  const paragraph = (p) => {
    const style = attr(kid(p, "pPr", "pStyle"), "val") ?? styles.base;
    const q = { style, text: "", boxes: [], pics: 0, bold: true, any: false };
    const add = (s) => (q.text += s);
    const go = (n, run) => {
      if (n.raw !== undefined) return;
      if (n.name === "del" || n.name === "moveFrom") found.edits = true;
      if (n.name === "ins" || n.name === "moveTo") found.edits = true;
      if (n.name === "mc:AlternateContent") {
        const pick = kid(n, "mc:Choice") ?? kid(n, "mc:Fallback");
        return pick?.kids.forEach((k) => go(k, run));
      }
      if (SKIP.has(n.name)) return;
      if (n.name === "txbxContent") return void q.boxes.push(n);
      if (n.name === "m:oMath") return void (add(math(n)), (q.any = true));
      if (n.name === "r") {
        const hidden = prop(q, n, "vanish");
        const text = all(n, "t").map(inner).join("");
        if (hidden) return void (found.hidden += letterBag(text));
        if (text.trim() && !prop(q, n, "b")) q.bold = false;
        if (text.trim() && (prop(q, n, "strike") || prop(q, n, "dstrike"))) found.struck++;
        return n.kids.forEach((k) => go(k, n));
      }
      if (n.name === "t") {
        const s = inner(n);
        taken += letterBag(s.replaceAll("\u00ad", ""));
        if (s.trim()) q.any = true;
        return void add(s.replaceAll("\u00ad", "").replace(/[\s\u00a0\u202f]/g, " "));
      }
      if (n.name === "tab" || n.name === "ptab") return void add(" ");
      if (n.name === "cr" || (n.name === "br" && !/page|column/.test(attr(n, "type") ?? ""))) return void add("\n");
      if (n.name === "noBreakHyphen") return void add("-");
      if (n.name === "sym") {
        const code = parseInt(attr(n, "char") ?? "0", 16);
        const font = attr(n, "font") ?? "";
        const s = /wingdings|symbol/i.test(font) ? BOX[code & 0xff] : code < 0xe000 || code > 0xf8ff ? String.fromCodePoint(code) : null;
        if (!s) found.odd.add(font);
        return void add(s ?? "□");
      }
      if (n.name === "checkBox") return void add(on(kid(n, "checked") ?? kid(n, "default") ?? { open: '<x val="0">' }) ? "☒" : "☐");
      if (n.name === "footnoteReference" || n.name === "endnoteReference") {
        if (attr(n, "customMarkFollows") === "1") return;
        notes.push({ kind: n.name.replace("Reference", ""), id: attr(n, "id") });
        return void add(`[^${notes.length}]`);
      }
      if (n.name === "commentReference") found.comments = true;
      if (n.name === "v:textpath" && attr(n, "string")) q.boxes.push({ name: "txbxContent", kids: [{ name: "p", open: "<p>", kids: [{ name: "r", open: "<r>", kids: [{ name: "t", open: "<t>", kids: [{ raw: esc(attr(n, "string")) }] }] }] }] }); // надпись WordArt
      if (n.name === "a:blip" || n.name === "v:imagedata") {
        q.pics++;
        found.pics++;
      }
      n.kids.forEach((k) => go(k, run));
    };
    p.kids.forEach((k) => go(k, null));
    q.text = q.text.split("\n").map((l) => l.replace(/ {2,}/g, " ").trim()).join("\n").replace(/^\n+|\n+$/g, "");
    const names = styles.names(style);
    const lvl = attr(kid(p, "pPr", "outlineLvl"), "val") ?? attr(styles.find(style, "pPr", "outlineLvl"), "val");
    const byName = names.map((n) => n.match(/^(?:heading|заголовок) (\d)/)?.[1]).find(Boolean);
    q.level = byName ? Number(byName) : lvl !== null && Number(lvl) < 9 ? Number(lvl) + 1 : names.some((n) => n === "title" || n === "название") ? 1 : 0;
    q.toc = names.some((n) => /^(toc|оглавление) \d/.test(n));
    const jc = attr(kid(p, "pPr", "jc") ?? styles.find(style, "pPr", "jc"), "val");
    q.center = jc === "center";
    // Полностью вычеркнутый правкой абзац не занимает номера
    if (!q.any && on(kid(p, "pPr", "rPr", "del"))) return q;
    const np = kid(p, "pPr", "numPr") ?? styles.find(style, "pPr", "numPr");
    const id = attr(kid(np, "numId"), "val") ?? attr(kid(styles.find(style, "pPr", "numPr"), "numId"), "val");
    if (id && id !== "0") {
      const i = attr(kid(np, "ilvl"), "val") ?? styles.chain(style).map((s) => nums.levelFor(id, attr(s, "styleId"))).find((x) => x !== null && x !== undefined) ?? "0";
      q.num = nums.next(id, Number(i));
      q.depth = Number(i);
    }
    return q;
  };

  // Дерево документа -> простые блоки: абзацы и таблицы
  let paras = 0;
  let tables = 0;
  const flow = (kids, place, out = []) => {
    for (const n of kids) {
      if (n.name === "p") {
        const q = paragraph(n);
        if (place === null) paras++;
        q.where = place ?? `абзац ${paras}`;
        if (q.toc) {
          found.toc++;
          continue;
        }
        out.push({ p: q });
        made.push(q.text);
        for (const b of q.boxes) flow(b.kids, place ?? `надпись у абзаца ${paras}`, out);
      } else if (n.name === "tbl") table(n, out);
      else if (n.name === "altChunk") doubts.push({ где: "весь документ", что: "часть документа вложена отдельным файлом и не прочитана", важно: true });
      else if (n.kids?.length && !SKIP.has(n.name)) {
        if (n.name === "ins" || n.name === "moveTo") found.edits = true;
        if (n.name === "mc:AlternateContent") flow((kid(n, "mc:Choice") ?? kid(n, "mc:Fallback"))?.kids ?? [], place, out);
        else flow(n.kids, place, out);
      } else if (n.name === "del" || n.name === "moveFrom") found.edits = true;
    }
    return out;
  };
  const inside = (n, name) => n.kids.flatMap((k) => (k.name === name ? [k] : /^(sdt|sdtContent|customXml|ins|moveTo|smartTag)$/.test(k.name) ? inside(k, name) : []));

  function table(t, out) {
    const no = ++tables;
    const rows = [];
    inside(t, "tr").forEach((tr, r) => {
      if (kid(tr, "trPr", "del")) return void (found.edits = true);
      if (kid(tr, "trPr", "ins")) found.edits = true;
      let c = Number(attr(kid(tr, "trPr", "gridBefore"), "val") ?? 0);
      const row = { r: r + 1, cells: [], top: on(kid(tr, "trPr", "tblHeader")) };
      for (const tc of inside(tr, "tc")) {
        const span = Number(attr(kid(tc, "tcPr", "gridSpan"), "val") ?? 1);
        const m = kid(tc, "tcPr", "vMerge");
        const own = flow(tc.kids, `таблица ${no}, строка ${r + 1}, столбец ${row.cells.length + 1}`);
        row.cells.push({ c, span, down: !!m && attr(m, "val") !== "restart", start: !!m && attr(m, "val") === "restart", own, n: own.filter((b) => b.t || b.p.text).length });
        c += span;
      }
      if (row.cells.length) rows.push(row);
    });
    if (!rows.length) return;
    const cells = rows.flatMap((r) => r.cells);
    const nest = cells.some((c) => c.own.some((b) => b.t));
    const big = rows.length <= 3 && cells.some((c) => c.n >= 4);
    // Таблица ради расположения: реквизиты сторон рядом, шапка бланка. Читается по столбцам, чтобы сторона не рвалась.
    if (nest || big || rows.length === 1) {
      const order = nest ? cells : cells.map((c, i) => [c, i]).sort((a, b) => a[0].c - b[0].c || a[1] - b[1]).map((x) => x[0]);
      for (const c of order) out.push(...c.own);
      return;
    }
    const wide = Math.max(...cells.map((c) => c.c + c.span));
    // В клетке строка одна. Номер пункта, поставленный Word, остаётся при тексте.
    const say = (c) => c.own.map((b) => [b.p.num?.label, b.p.text.replaceAll("\n", " ")].filter(Boolean).join(" ")).filter(Boolean).join(" ");
    // Первая строка на всю ширину это название таблицы
    while (rows.length > 1 && rows[0].cells.length === 1 && rows[0].cells[0].span === wide && wide > 1) out.push(...rows.shift().cells[0].own);
    const above = []; // что стоит в столбце выше, для клеток, объединённых вниз
    const grid = rows.map((row) => {
      const line = Array(wide).fill("");
      for (const c of row.cells) {
        const s = c.down ? above[c.c]?.s ?? "" : say(c);
        if (!c.down) above[c.c] = { s };
        // Слова повторяются, чтобы строка была понятна сама по себе. Числа нет, иначе сумма по столбцу удвоится.
        line[c.c] = c.down && /^[\d\s.,%₽$€-]*$/.test(s) ? "" : s;
      }
      return line;
    });
    let head = 1;
    const split = rows[0].cells.some((c) => c.start) && rows[0].cells.some((c) => c.span > 1);
    if (split) while (head < rows.length - 1 && rows[head].cells.some((c) => c.down && c.c === rows[0].cells.find((x) => x.start).c)) head++;
    const title = grid[0].map((_, c) => {
      const parts = rows.slice(0, head).map((row, r) => {
        const own = row.cells.find((x) => x.c <= c && c < x.c + x.span);
        return head > 1 && own ? grid[r][own.c] : grid[r][c];
      });
      return [...new Set(parts.filter(Boolean))].join(" / ");
    });
    out.push({ t: { no, title, first: rows[0].r, rows: grid.slice(head).map((line, i) => ({ line, r: rows[head + i].r })) } });
  }

  // Колонтитулы: шапка бланка с реквизитами нужна, номер страницы нет
  const edge = (tag) => {
    const seen = new Set();
    const out = [];
    for (const s of all(body, "sectPr")) for (const ref of kidsOf(s, tag)) {
      const to = pack.rels.find((r) => r.id === attr(ref, "id"))?.to;
      if (!to || seen.has(to) || (attr(ref, "type") === "first" && !on(kid(s, "titlePg")))) continue;
      seen.add(to);
      const side = tag === "headerReference" ? "верхний колонтитул" : "нижний колонтитул";
      const own = flow(pack.get(to)?.kids.find((k) => k.name === "hdr" || k.name === "ftr")?.kids ?? [], side).filter((b) => b.t || (b.p.text && !PAGE.test(b.p.text)));
      const key = JSON.stringify(own.map((b) => b.p?.text ?? b.t.rows));
      if (own.length && !seen.has(key)) out.push(...own);
      seen.add(key);
    }
    return out;
  };

  const main = flow(body.kids, null);
  const due = [...made];
  const source = (n) => (n.name === "t" || n.name === "m:t" ? letterBag(inner(n).replaceAll("\u00ad", "")) : SKIP.has(n.name) && !(n.name === "mc:Fallback" && n.only) ? 0 : (n.kids ?? []).reduce((s, k) => s + source(k), 0));
  for (const a of all(body, "mc:AlternateContent")) if (!kid(a, "mc:Choice")) for (const f of kidsOf(a, "mc:Fallback")) f.only = true;
  const lost = source(body) - taken - found.hidden;
  const blocks = [...edge("headerReference"), ...main, ...edge("footerReference")];
  const real = blocks.some((b) => b.p?.level > 0);

  const lines = [];
  const where = [];
  const put = (s, w) => {
    for (const l of s.split("\n")) {
      lines.push(l);
      where.push(w);
    }
  };
  const cell = (s) => s.replaceAll("|", "\\|");
  let clause = "";
  let tight = false;
  for (const { p, t } of blocks) {
    if (t) {
      if (tight) put("", where.at(-1));
      tight = false;
      const at = (r) => `таблица ${t.no}, строка ${r}`;
      put(`| ${t.title.map(cell).join(" | ")} |\n|${"---|".repeat(t.title.length)}`, at(t.first));
      for (const r of t.rows) put(`| ${r.line.map(cell).join(" | ")} |`, at(r.r));
      put("", at(t.first));
      continue;
    }
    if (p.text) {
      const label = p.num?.label ?? "";
      const typed = label ? null : p.text.match(/^(\d{1,3}(?:\.\d{1,3})*)[.)]\s/)?.[1];
      const point = (label || typed || "").replace(/[.)\s]+$/, "");
      if (/^\d/.test(point)) clause = point;
      const w = [/^\d/.test(point) ? `п. ${point}` : label && clause && label.length < 5 ? `п. ${clause}, ${label}` : label, p.where].filter(Boolean).join(", ");
      // Во многих договорах заголовки набраны просто жирным по центру, без стиля
      const looks = !real && p.bold && (p.center || label || typed) && p.text.length <= 100 && !/[;:,\n]/.test(p.text.slice(-1)) && !p.text.includes("\n") && !p.where.startsWith("таблица");
      const level = p.level || (looks ? 2 : 0);
      const text = [label, p.text].filter(Boolean).join(" ");
      if (tight && !p.num?.bullet) put("", where.at(-1));
      tight = !!p.num?.bullet && !level;
      if (level) put(`${"#".repeat(Math.min(6, level))} ${text.replaceAll("\n", " ")}\n`, w);
      else if (tight) put(`${"  ".repeat(p.depth)}- ${text.replaceAll("\n", " ")}`, w);
      else put(`${text}\n`, w);
    }
    if (p.pics) {
      if (tight) put("", where.at(-1));
      tight = false;
      put(`%% ${p.pics > 1 ? `картинок: ${p.pics}` : "картинка"} %%\n`, p.where);
    }
  }
  // Сноски: в тексте стоит номер, сам текст внизу
  const shelf = Object.fromEntries(["footnote", "endnote"].map((k) => [k, part(`${k}s`) ? all(pack.get(part(`${k}s`).to), k) : []]));
  if (notes.length && tight) put("", where.at(-1));
  for (let i = 0; i < notes.length; i++) {
    const n = shelf[notes[i].kind].find((x) => attr(x, "id") === notes[i].id);
    const text = n ? flow(n.kids, `сноска ${i + 1}`).map((b) => b.p?.text ?? b.t.rows.map((r) => r.line.join(" ")).join(" ")).join(" ").trim() : "";
    put(`[^${i + 1}]: ${text}\n`, `сноска ${i + 1}`);
  }

  while (lines.length && !lines.at(-1)) {
    lines.pop();
    where.pop();
  }
  const text = `${lines.join("\n")}\n`;
  if (!text.replace(/%%.*?%%/g, "").trim()) throw new Error(found.pics ? "в этом документе нет текста, только картинки" : "документ пустой");

  const whole = "весь документ";
  if (found.edits) doubts.push({ где: whole, что: "в документе есть непринятые правки. Прочитан вариант, где все они приняты", важно: true });
  if (found.hidden) doubts.push({ где: whole, что: `в документе есть скрытый текст (${found.hidden} знаков), в Word его не видно. Он пропущен`, важно: true });
  if (found.struck) doubts.push({ где: whole, что: "в документе есть зачёркнутые слова. Они прочитаны как обычные", важно: true });
  if (found.pics) doubts.push({ где: whole, что: `картинок: ${found.pics}. Текст на них не прочитан`, мелочь: found.pics < 3 && text.length > 1000 });
  if (found.math) doubts.push({ где: whole, что: "есть сложная формула: знаки на месте, порядок сверьте с документом" });
  if (found.odd.size) doubts.push({ где: whole, что: `непонятный значок из шрифта ${[...found.odd].join(", ")} заменён на □` });
  if (found.comments) doubts.push({ где: whole, что: "примечания на полях в текст не вошли", мелочь: true });
  if (found.toc) doubts.push({ где: whole, что: "оглавление пропущено, оно повторяет заголовки", мелочь: true });
  // Проверка себя: всё, что взято из файла, должно дойти до текста
  const flat = (x) => x.replace(/\s/g, "");
  const done = flat(text.replaceAll("\\|", "|"));
  const gone = lost + due.map(flat).filter((x) => !done.includes(x)).reduce((n, x) => n + x.length, 0);
  if (gone > 0) doubts.push({ где: whole, что: `не дошло знаков: ${gone}. Сверьте с документом`, важно: true });
  return { text, where, doubts };
}

// ---------- бланк ----------
const MARK = /\{\{([^{}\u0001]{1,120})\}\}/g;
const norm = (s) => s.replace(/[\s\u00a0_]+/g, " ").trim().toLowerCase().replaceAll("ё", "е");
const clean = (s) => s.replace(/[\s\u00a0]+/g, " ").trim();
// «товары.цена» это столбец «цена» списка «товары». После точки в «г. Москва» стоит пробел, это обычное имя.
const inList = (name) => {
  const m = clean(name).match(/^([^.]+)\.(\S.*)$/);
  return m ? { list: m[1].trim(), field: m[2].trim() } : null;
};
const TEXTS = new Set(["header", "footer", "footnotes", "endnotes"]);
const partsOf = (pack) => [pack.main, ...new Set(pack.rels.filter((r) => TEXTS.has(r.kind) && pack.files.has(r.to)).map((r) => r.to))];

// Куски текста одного абзаца. Word рвёт метку на части где угодно, поэтому она ищется в склеенной строке.
function leaves(p) {
  const out = [];
  const go = (n) => {
    for (const k of n.kids ?? []) {
      if (k.name === "t") out.push({ node: k, run: n, text: inner(k) });
      else if (/^(tab|br|cr)$/.test(k.name)) out.push({ text: "\u0001" });
      else if (!SKIP.has(k.name) && !/^(p|tbl|txbxContent|mc:AlternateContent)$/.test(k.name)) go(k);
    }
  };
  go(p);
  return out;
}
const textIn = (p) => leaves(p).map((l) => l.text).join("");
const namesIn = (p) => [...textIn(p).matchAll(MARK)].map((m) => clean(m[1]));
// Абзацы строки таблицы без вложенных таблиц: у тех строки свои
const ownParas = (n) => (n.name === "p" ? [n] : (n.kids ?? []).filter((k) => k.name !== "tbl").flatMap(ownParas));
const everyPara = (n) => all(n, "p");

// Что бланк спрашивает: из этого собираются вопросы человеку и поля спеки.
export async function marksOf(bytes) {
  const pack = await openPack(bytes);
  const out = new Map();
  for (const path of partsOf(pack)) for (const p of everyPara(pack.get(path))) for (const name of namesIn(p)) {
    const l = inList(name);
    if (!out.has(norm(name))) out.set(norm(name), { name, list: l?.list ?? null, field: l?.field ?? name });
  }
  return [...out.values()];
}

const flatOf = (v) => (v instanceof Date ? v.toLocaleDateString("ru-RU") : typeof v === "boolean" ? (v ? "☒" : "☐") : typeof v === "number" ? (Number.isFinite(v) ? String(v).replace(".", ",") : "") : typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : null);
const isRow = (x) => x !== null && typeof x === "object" && !(x instanceof Date);

/**
 * data: { поле: значение, список: [{ столбец: значение }, …] }
 * blank: чем заменить метку без значения. Если не задано, метка остаётся в документе на виду.
 */
export async function fillDocx(bytes, data, { blank = null } = {}) {
  const pack = await openPack(bytes);
  const files = new Map(pack.files);
  const given = new Map(Object.entries(data).map(([k, v]) => [norm(k), { key: k, v }]));
  const used = new Set();
  const missing = new Map();
  const doubts = [];
  let nextId = 900000;

  const lose = (name, row) => {
    const full = row ? `${name} (строка ${row})` : name;
    missing.set(norm(full), full);
    return blank;
  };
  // Готовый текст для метки или null, если её надо оставить как есть
  const valueOf = (name, ctx) => {
    const hit = given.get(norm(name));
    if (hit && !Array.isArray(hit.v)) {
      used.add(norm(name));
      return flatOf(hit.v) || lose(name);
    }
    if (hit) {
      used.add(norm(name));
      if (hit.v.some(isRow)) {
        const cols = [...new Set(hit.v.filter(isRow).flatMap(Object.keys))];
        doubts.push({ где: `{{${name}}}`, что: `это список из нескольких столбцов. Напишите в строке таблицы, что куда: ${cols.map((c) => `{{${hit.key}.${c}}}`).join(", ")}`, важно: true });
        return lose(name);
      }
      return hit.v.map(flatOf).filter(Boolean).join(", ") || lose(name);
    }
    const l = inList(name);
    if (l && given.has(norm(l.list))) used.add(norm(l.list));
    if (l && ctx && ctx.list === norm(l.list)) {
      const own = Object.entries(ctx.item).find(([k]) => norm(k) === norm(l.field));
      if (own) return flatOf(own[1]) || lose(name, ctx.no);
      return l.field === "№" ? String(ctx.no) : lose(name, ctx.no);
    }
    return lose(name);
  };

  function fillPara(p, ctx, sdts) {
    const parts = leaves(p);
    const text = parts.map((l) => l.text).join("");
    const found = [...text.matchAll(MARK)];
    if (/\{\{|\}\}/.test(text.replace(MARK, ""))) doubts.push({ где: `«${clean(text.replaceAll("\u0001", " ")).slice(0, 80)}»`, что: "похоже на метку, но скобки не сходятся. Метка пишется так: {{поле}}", важно: true });
    if (!found.length) return;
    let at = 0;
    for (const l of parts) {
      l.from = at;
      at += l.text.length;
    }
    let touched = false;
    for (const m of found.reverse()) {
      const value = valueOf(clean(m[1]), ctx);
      if (value === null) continue;
      touched = true;
      const [from, to] = [m.index, m.index + m[0].length];
      const first = from + 2 + m[1].search(/\S/); // оформление берётся у имени поля, а не у скобок
      for (const l of parts) {
        const end = l.from + l.text.length;
        if (end <= from || l.from >= to || !l.node) continue;
        const [a, b] = [Math.max(from, l.from) - l.from, Math.min(to, end) - l.from];
        l.cuts = [...(l.cuts ?? []), { a, b, put: first >= l.from && first < end ? value : "" }];
      }
    }
    if (!touched) return;
    for (const l of parts) if (l.cuts) {
      let s = l.text;
      for (const { a, b, put } of l.cuts) s = s.slice(0, a) + put.replaceAll("\n", "\u0002").replaceAll("\t", "\u0003") + s.slice(b);
      const w = l.node.tag.slice(0, -1); // приставка имени вместе с двоеточием
      const kids = s.split(/([\u0002\u0003])/).filter((x) => x).map((x) => (x === "\u0002" ? leaf(`${w}br`, "br") : x === "\u0003" ? leaf(`${w}tab`, "tab") : { name: "t", tag: `${w}t`, open: `<${w}t xml:space="preserve">`, kids: [{ raw: esc(x).replaceAll("&quot;", '"') }], close: `</${w}t>` }));
      l.run.kids.splice(l.run.kids.indexOf(l.node), 1, ...kids);
    }
    // Поле формы Word: снять «это подсказка» и связь с хранилищем, иначе Word вернёт старый текст
    for (const s of sdts) {
      const pr = kid(s, "sdtPr");
      if (!pr) continue;
      const hint = kid(pr, "showingPlcHdr");
      pr.kids = pr.kids.filter((k) => !/(^|:)(showingPlcHdr|dataBinding)$/.test(k.name ?? ""));
      if (hint) for (const l of parts) if (l.cuts) {
        const rp = kid(l.run, "rPr");
        if (rp) rp.kids = rp.kids.filter((k) => k.name !== "rStyle");
      }
    }
  }
  const leaf = (tag, name) => ({ name, tag, open: `<${tag}/>`, kids: [], close: "" });

  // Какой список повторяет этот абзац или строку таблицы
  const listFor = (n, ctx) => {
    if (n.name !== "tr" && n.name !== "p") return null;
    for (const p of ownParas(n)) for (const name of namesIn(p)) {
      const l = inList(name);
      const hit = l && !given.has(norm(name)) && given.get(norm(l.list));
      if (hit && Array.isArray(hit.v) && hit.v.some(isRow) && ctx?.list !== norm(l.list)) return norm(l.list);
    }
    // Простой список: метка стоит одна в абзаце, абзац повторяется
    const only = n.name === "p" && textIn(n).trim().match(/^\{\{([^{}\u0001]+)\}\}$/);
    const hit = only && given.get(norm(only[1]));
    return hit && Array.isArray(hit.v) && !hit.v.some(isRow) && hit.v.map(flatOf).filter(Boolean).length > 1 ? norm(only[1]) : null;
  };
  // У копии не должно быть чужих закладок, примечаний и номеров: Word ругается на повторы
  const copy = (n) => {
    const c = clone(n);
    const go = (x) => {
      if (x.raw !== undefined) return;
      x.kids = x.kids.filter((k) => !/^(bookmarkStart|bookmarkEnd|commentRangeStart|commentRangeEnd|commentReference)$/.test(k.name ?? ""));
      if (x.name === "sdtPr") x.kids = x.kids.filter((k) => k.name !== "id");
      x.open = x.open.replace(/\s[\w.-]+:(paraId|textId)="[^"]*"/g, "");
      if (x.name === "wp:docPr") x.open = x.open.replace(/\sid="\d+"/, ` id="${nextId++}"`);
      x.kids.forEach(go);
    };
    go(c);
    return c;
  };

  function walk(n, ctx, sdts) {
    if (!n.kids?.length || n.name === "del" || n.name === "moveFrom") return;
    const own = n.name === "sdt" ? [...sdts, n] : sdts;
    const next = [];
    for (let i = 0; i < n.kids.length; i++) {
      const k = n.kids[i];
      const list = listFor(k, ctx);
      if (!list) {
        if (k.name === "p") fillPara(k, ctx, own);
        walk(k, ctx, own);
        next.push(k);
        continue;
      }
      // Соседние строки с тем же списком повторяются вместе: на одну позицию может уйти две строки
      const group = [k];
      while (group[0].name === n.kids[i + 1]?.name && listFor(n.kids[i + 1], ctx) === list) group.push(n.kids[++i]);
      used.add(list);
      const items = given.get(list).v;
      const rows = items.some(isRow) ? items.filter(isRow) : items.map(flatOf).filter(Boolean);
      rows.forEach((item, r) => group.forEach((g) => {
        const c = r ? copy(g) : clone(g);
        if (isRow(item)) {
          const inner = { list, item, no: r + 1 };
          if (c.name === "p") fillPara(c, inner, own);
          walk(c, inner, own);
        } else {
          const all = given.get(list);
          given.set(list, { ...all, v: item });
          fillPara(c, ctx, own);
          given.set(list, all);
        }
        next.push(c);
      }));
    }
    n.kids = next;
  }

  for (const path of partsOf(pack)) {
    const root = pack.get(path);
    const was = build(root);
    walk(root, null, []);
    const now = build(root);
    if (now !== was) files.set(path, enc.encode(now));
  }
  // Шаблон .dotx после заполнения это обычный документ
  const types = dec.decode(files.get("[Content_Types].xml"));
  const macro = /ms-word\.(document|template)\.macroEnabled/.test(types);
  const plain = types.replace("wordprocessingml.template.main+xml", "wordprocessingml.document.main+xml").replace("ms-word.template.macroEnabledTemplate.main+xml", "ms-word.document.macroEnabled.main+xml");
  if (plain !== types) files.set("[Content_Types].xml", enc.encode(plain));
  return {
    bytes: await zip(files),
    ext: macro ? "docm" : "docx",
    missing: [...missing.values()],
    unused: [...given].filter(([k]) => !used.has(k)).map(([, x]) => x.key),
    doubts: [...new Map(doubts.map((d) => [d.где + d.что, d])).values()],
  };
}
