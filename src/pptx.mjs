// Собирает .pptx из разобранных слайдов. Только код: размеры, перенос строк, графики и таблицы. Байты на выходе.
// Заголовки лежат в местах макета, цвета взяты из темы, поэтому в PowerPoint всё меняется обычным способом.
import { esc, makeBook, zip } from "./xlsx.mjs";
import { dataOf, numOf, say } from "./slides.mjs";

// dk это тёмный фон и текст, soft подложка карточек, a1 главный цвет, a2 второй
export const THEMES = {
  море: { dk: "12343B", soft: "E6F1F2", a1: "0B7285", a2: "E8743B", light: "9ED8DB", muted: "4F6B71" },
  лес: { dk: "1F3A2B", soft: "E9F2EA", a1: "2F7D4F", a2: "D9822B", light: "A9D8B8", muted: "52685A" },
  ягода: { dk: "3D1431", soft: "F6EAF1", a1: "9C2A6B", a2: "E0902F", light: "EDB5D3", muted: "70566A" },
  графит: { dk: "23272E", soft: "EEF0F3", a1: "3B5BDB", a2: "E8590C", light: "B4C3FA", muted: "586070" },
};
const FONT = "Arial";
const [W, H] = [13.333, 7.5];
const L = 0.7; // поля слева и справа
const FULL = W - 2 * L;
const TOP = 1.95; // отсюда начинается содержимое
const LOW = 6.75;
const emu = (x) => Math.round(x * 914400);

// ---------- ширина текста ----------
// Ширины букв Arial, чтобы заранее знать, где строка перенесётся и влезет ли текст.
const SET = `${Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("")}«»—–„“…·°±×−№€₽•${Array.from({ length: 64 }, (_, i) => String.fromCharCode(0x410 + i)).join("")}Ёё`;
const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
const table = (s) => new Map([...SET].map((c, i) => [c, (DIGITS.indexOf(s[i]) * 16) / 1000]));
const NORMAL = table("hhmzzUGclloAhlhhzzzzzzzzzzhhAAAz_GGJJGCNJhvGzQJNGNJGCJGXGGChhhtzlzzvzzhzzeeveQzzzzlvhzvJvvvlglAzz-zll-lpyAA_zEmGFGyGGWCJJAFQJNJGJCEMGKGVXNTFJ_JzAxnAzGtzzrAHzzyzvtvPvAxOPDJxwLyGz");
const BOLD = table("hluzzUJflloAhlhhzzzzzzzzzzllAAACZJJJJGCNJhzJCQJNGNJGCJGXGGClhlAzlzCzCzlCChhzhUCCCCozlCzNzzvohoAzz-zvv-lpyAA_zEmJJJzJGUDJJCIQJNJGJCDRGKI__SZJI_JzDCqEzIvCCvEKCCCCzvzTzCAQRKRCzRAGz");
export const widthOf = (s, size, bold = false) => ([...s].reduce((n, c) => n + ((bold ? BOLD : NORMAL).get(c === "\u00a0" ? " " : c) ?? 0.75), 0) * size) / 72;
export function linesOf(text, size, w, bold = false) {
  let lines = 1;
  let x = 0;
  const space = widthOf(" ", size, bold);
  for (const word of text.split(/ +/)) {
    const n = widthOf(word, size, bold);
    if (x && x + space + n > w) lines++, (x = 0);
    if (n > w) {
      lines += Math.ceil(n / w) - 1;
      x = n % w;
    } else x += (x ? space : 0) + n;
  }
  return lines;
}
const LEAD = 1.2;
const tall = (list, size, w, { bold = false, gap = 0.5 } = {}) => list.reduce((n, t) => n + (linesOf(t, size, w * 0.97, bold) * size * LEAD) / 72, 0) + ((list.length - 1) * gap * size) / 72;
// Самый крупный размер, при котором всё помещается. null, если не помещается и самый мелкий.
export function fit(list, w, h, from, to, o) {
  for (let s = from; s >= to; s -= s > 28 ? 2 : 1) {
    const longest = Math.max(...list.flatMap((t) => t.split(/[ -]+/).map((x) => widthOf(x, s, o?.bold))));
    if (tall(list, s, w, o) <= h && longest <= w * 0.97) return s;
  }
  return null;
}

// ---------- кусочки разметки ----------
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const color = (c) => `<a:solidFill><a:schemeClr val="${c}"/></a:solidFill>`;
const xfrm = ([x, y, w, h], tag = "a") => `<${tag}:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></${tag}:xfrm>`;
const run = (t, { size, bold, ink } = {}) => `<a:r><a:rPr lang="ru-RU"${size ? ` sz="${Math.round(size * 100)}"` : ""}${bold !== undefined ? ` b="${bold ? 1 : 0}"` : ""} dirty="0">${ink ? color(ink) : ""}</a:rPr><a:t>${esc(t)}</a:t></a:r>`;
// Число не отрывается от своей единицы и предлог от слова
const glue = (t) => t.replace(/(\d) (?=\d{3}(?!\d))/g, "$1\u00a0").replace(/(\d) (?=[%₽$€№]|тыс|млн|млрд|руб|кг|км|шт|мин|час|раз|чел|г\.)/g, "$1\u00a0").replace(/(?<=(?:^|[\s(«])(?:[а-яё]|на|не|ни|по|из|за|до|от|об|со|ко|во|№)) (?=\S)/giu, "\u00a0");
const para = (t, o = {}) => `<a:p><a:pPr algn="${o.align ?? "l"}"${o.bullet ? ` marL="${emu(0.35)}" indent="${-emu(0.35)}"` : ' marL="0" indent="0"'}><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="${Math.round((o.after ?? 0) * 100)}"/></a:spcAft>${o.bullet ? `<a:buClr><a:schemeClr val="accent1"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>` : "<a:buNone/>"}</a:pPr>${run(t, o)}</a:p>`;
const body = (anchor = "t", inset = 0) => `<a:bodyPr wrap="square" lIns="${emu(inset)}" tIns="${emu(inset / 2)}" rIns="${emu(inset)}" bIns="${emu(inset / 2)}" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>`;

class Page {
  constructor(deck, layout) {
    Object.assign(this, { deck, layout, xml: [], rels: [], id: 1, boxes: [] });
  }
  rel(type, target) {
    this.rels.push([type, target]);
    return `rId${this.rels.length + 1}`; // rId1 это макет
  }
  place(type, idx, texts, name) {
    this.xml.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${type ? ` type="${type}"` : ""}${idx ? ` idx="${idx}"` : ""}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${texts.map(([t, size, after]) => `<a:p>${after ? `<a:pPr><a:spcAft><a:spcPts val="${Math.round(after * 100)}"/></a:spcAft></a:pPr>` : ""}${run(glue(t), { size })}</a:p>`).join("")}</p:txBody></p:sp>`);
  }
  // Номер слайда ставит сам PowerPoint
  number() {
    this.xml.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.id}" name="Номер слайда"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="12"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="ru-RU"/><a:t>‹№›</a:t></a:fld></a:p></p:txBody></p:sp>`);
  }
  shape(box, fill, geom = "roundRect", round = 0.12) {
    const adj = geom === "roundRect" ? `<a:gd name="adj" fmla="val ${Math.round((Math.min(round / Math.min(box[2], box[3]), 0.5)) * 100000)}"/>` : "";
    this.xml.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.id}" name="Подложка ${this.id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="${geom}"><a:avLst>${adj}</a:avLst></a:prstGeom>${color(fill)}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ru-RU"/></a:p></p:txBody></p:sp>`);
  }
  // list: [текст, что в нём особенного]
  text(box, list, { anchor = "t", ...o } = {}) {
    this.boxes.push({ box, list: list.map((x) => ({ t: x[0], ...o, ...x[1] })) });
    this.xml.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.id}" name="Текст ${this.id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody>${body(anchor)}${list.map(([t, own]) => para(glue(t), { ...o, ...own })).join("")}</p:txBody></p:sp>`);
  }
  circle(x, y, d, t, size) {
    this.xml.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++this.id}" name="Номер ${esc(t)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm([x, y, d, d])}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>${color("accent1")}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/>${para(t, { size, bold: true, ink: "bg1", align: "ctr" })}</p:txBody></p:sp>`);
  }
}

// ---------- виды слайдов ----------
const head = (p, title) => {
  p.place("title", 0, [[title, fit([glue(title)], FULL, 1.1, 32, 20, { bold: true }) ?? 20]], "Заголовок");
  p.number();
};
const row = (n, gap, i, size = FULL, from = L) => [from + (i * (size + gap)) / n, (size - gap * (n - 1)) / n];
// Одинаковый размер шрифта во всех карточках: берётся тот, что подходит самой длинной.
const common = (list, w, h, from, to) => Math.min(...list.map((t) => fit([glue(t)], w, h, from, to) ?? 0));

function cards(p, list, { top = TOP, low = LOW, left = L, wide = FULL, numbers = false } = {}) {
  const n = list.length;
  const high = low - top;
  const gap = 0.3;
  if (n === 1) {
    const size = fit([glue(list[0])], wide - 1.2, high - 1, 36, 18);
    if (!size) return false;
    const h = Math.min(high, tall([glue(list[0])], size, wide - 1.2) + 1.4);
    p.shape([left, top, wide, h], "bg2");
    p.text([left + 0.6, top, wide - 1.2, h], [[list[0]]], { size, ink: "tx1", anchor: "ctr" });
    return true;
  }
  // Широко и коротко: колонки в ряд. Иначе строки одна под другой: так читать проще всего.
  const across = wide > 9 && (n === 2 || n === 4 || (numbers && n === 3));
  const cols = across ? (n === 4 ? 2 : n) : 1;
  const rows = Math.ceil(n / cols);
  const [, w] = row(cols, gap, 0, wide, left);
  const mark = numbers ? 0.85 : 0;
  const side = numbers && !(cols > 1 && rows === 1);
  const inner = w - 0.8 - (side ? mark : 0);
  const most = (high - gap * (rows - 1)) / rows;
  const size = common(list, inner, most - 0.4 - (numbers && !side ? mark + 0.2 : 0), rows === 1 ? 32 : 28, 16);
  if (!size) return false;
  const need = Math.max(...list.map((t) => tall([glue(t)], size, inner))) + 0.7 + (numbers && !side ? mark + 0.2 : 0);
  const h = Math.min(most, Math.max(need, rows === 1 ? 3.4 : rows === 2 ? 1.9 : 1.2));
  list.forEach((t, i) => {
    const [x] = row(cols, gap, i % cols, wide, left);
    const y = top + Math.floor(i / cols) * (h + gap);
    p.shape([x, y, w, h], "bg2");
    if (numbers) p.circle(x + 0.35, side ? y + h / 2 - 0.3 : y + 0.35, 0.6, String(i + 1), 20);
    p.text(side || !numbers ? [x + 0.4 + (side ? mark : 0), y, inner, h] : [x + 0.4, y + 0.35 + mark, inner, h - 0.5 - mark], [[t]], { size, ink: "tx1", anchor: side || !numbers ? "ctr" : "t" });
  });
  return true;
}

function listed(p, list, box, from = 28) {
  const [, , w, h] = box;
  const size = fit(list.map(glue), w - 0.35, h, from, 14, { gap: 0.8 });
  if (!size) return false;
  p.text(box, list.map((t) => [t]), { size, ink: "tx1", bullet: true, after: size * 0.8 });
  return true;
}

function numberCard(p, big, [x, top, w, h]) {
  const v = big.value.replace(/ /g, "\u00a0");
  const pad = w > 4 ? 0.4 : 0.3;
  const inner = w - 2 * pad;
  const size = fit([v], inner, 1.9, 96, 24, { bold: true });
  const small = big.text ? fit([glue(big.text)], inner, h - (size * LEAD) / 72 - 0.6, 26, 14) : 20;
  if (!size || !small) return false;
  p.shape([x, top, w, h], "bg2");
  const th = big.text ? tall([glue(big.text)], small, inner) : 0;
  const nh = (size * LEAD) / 72;
  const y = top + (h - nh - th - 0.15) / 2;
  p.text([x + pad, y, inner, nh], [[v]], { size, bold: true, ink: "accent1", anchor: "ctr" });
  if (th) p.text([x + pad, y + nh + 0.15, inner, th + 0.1], [[big.text]], { size: small, ink: "tx1" });
  return true;
}

const DRAW = {
  титул(p, s) {
    const sub = [...s.text, ...s.items, ...s.quote];
    p.place("ctrTitle", 0, [[s.title, fit([glue(s.title)], 10.6, 2.6, 48, 24, { bold: true }) ?? 24]], "Название");
    if (sub.length) p.place("subTitle", 1, sub.map((t) => [t, fit(sub.map(glue), 10.6, 1.5, 22, 14) ?? 14, 6]), "Подзаголовок");
    return true;
  },
  раздел(p, s) {
    p.place("title", 0, [[s.title, fit([glue(s.title)], 10.6, 2.4, 44, 24, { bold: true }) ?? 24]], "Раздел");
    const t = s.text;
    if (t.length) p.text([L, 4.6, 10.6, 1.8], t.map((x) => [x]), { size: fit(t.map(glue), 10.6, 1.8, 22, 14) ?? 14, ink: "bg1", after: 6 });
    p.number();
    return true;
  },
  итог(p, s) {
    const list = [...s.text, ...s.items, ...s.quote];
    p.place("title", 0, [[s.title, fit([glue(s.title)], FULL, 1.1, 36, 22, { bold: true }) ?? 22]], "Заголовок");
    p.number();
    if (!list.length) return true;
    const w = FULL - 1;
    const size = fit(list.map(glue), w, LOW - TOP - 0.3 * list.length, 32, 16, { gap: 1 });
    if (!size) return false;
    let y = TOP;
    for (const [i, t] of list.entries()) {
      const h = Math.max(0.65, tall([glue(t)], size, w) + 0.1);
      p.circle(L, y + Math.min(h / 2, (size * LEAD) / 72 / 2 + 0.05) - 0.3, 0.6, String(i + 1), 20);
      p.text([L + 1, y, w, h], [[t]], { size, ink: "bg1", anchor: linesOf(glue(t), size, w * 0.97) > 1 ? "t" : "ctr" });
      y += h + Math.min(0.55, (LOW - TOP - y + TOP - h) / list.length + 0.1, (size * 1.4) / 72);
    }
    return true;
  },
  пункты(p, s) {
    head(p, s.title);
    const list = [...s.text, ...s.items, ...s.quote, ...s.parts.flatMap((x) => [x.title, ...x.items])];
    return (list.length <= 4 && cards(p, list)) || (list.length > 1 && list.length <= 8 && listed(p, list, [L, TOP, FULL, LOW - TOP]));
  },
  шаги(p, s) {
    head(p, s.title);
    const intro = s.text.join(" ");
    const size = intro ? fit([glue(intro)], FULL, 0.9, 20, 14) : 0;
    if (size === null) return false;
    if (intro) p.text([L, TOP - 0.1, FULL, 0.9], [[intro]], { size, ink: "tx2" });
    return s.items.length <= 6 && cards(p, s.items, { numbers: true, top: intro ? TOP + 0.95 : TOP });
  },
  цифра(p, s) {
    head(p, s.title);
    const more = [...s.text, ...s.items];
    const w = more.length ? 5.4 : FULL;
    if (!numberCard(p, s.big, [L, TOP, w, more.length ? LOW - TOP : 4.2])) return false;
    return !more.length || (more.length <= 3 && cards(p, more, { left: L + w + 0.3, wide: FULL - w - 0.3 })) || listed(p, more, [L + w + 0.5, TOP, FULL - w - 0.5, LOW - TOP], 22);
  },
  колонки(p, s) {
    head(p, s.title);
    const n = s.parts.length;
    if (n > 3) return false;
    const [, w] = row(n, 0.3, 0);
    const intro = s.text.join(" ");
    const top = intro ? TOP + 0.8 : TOP;
    if (intro) p.text([L, TOP - 0.1, FULL, 0.8], [[intro]], { size: fit([glue(intro)], FULL, 0.8, 18, 12) ?? 12, ink: "tx2" });
    const hs = Math.min(...s.parts.map((x) => fit([glue(x.title)], w - 0.8, 0.9, 26, 16, { bold: true }) ?? 16));
    const high = LOW - top;
    const size = Math.min(...s.parts.map((x) => (x.items.length ? fit(x.items.map(glue), w - 1.15, high - 1.6, 26, 14, { gap: 0.6 }) ?? 0 : 26)));
    if (!size) return false;
    const h = Math.min(high, Math.max(3.4, 1.8 + Math.max(...s.parts.map((x) => (x.items.length ? tall(x.items.map(glue), size, w - 1.15, { gap: 0.6 }) : 0)))));
    s.parts.forEach((x, i) => {
      const [at] = row(n, 0.3, i);
      p.shape([at, top, w, h], "bg2");
      p.text([at + 0.4, top + 0.25, w - 0.8, 0.9], [[x.title]], { size: hs, bold: true, ink: "accent1", anchor: "ctr" });
      if (x.items.length) p.text([at + 0.4, top + 1.3, w - 0.8, h - 1.5], x.items.map((t) => [t]), { size, ink: "tx1", bullet: x.items.length > 1, after: size * 0.6 });
    });
    return true;
  },
  цитата(p, s) {
    head(p, s.title);
    const size = fit(s.quote.map(glue), FULL - 2.4, 3.6, 40, 18);
    if (!size) return false;
    const h = tall(s.quote.map(glue), size, FULL - 2.4) + 1.6;
    p.shape([L, TOP, FULL, h], "bg2");
    p.text([L + 0.5, TOP + 0.45, 1, 1.4], [["«"]], { size: 72, bold: true, ink: "accent2" });
    p.text([L + 1.5, TOP, FULL - 2.4, h], s.quote.map((t) => [t]), { size, ink: "tx1", anchor: "ctr" });
    if (s.text.length) p.text([L + 1.5, TOP + h + 0.2, FULL - 2.4, 0.6], [[s.text.join(" ")]], { size: 16, ink: "tx2" });
    return true;
  },
  таблица(p, s) {
    head(p, s.title);
    const { head: names, rows } = s.table;
    const lead = [...s.text, ...s.items].join(" ");
    const top = lead ? TOP + 0.75 : TOP;
    if (lead) p.text([L, TOP - 0.1, FULL, 0.75], [[lead]], { size: fit([glue(lead)], FULL, 0.75, 20, 12) ?? 12, ink: "tx2" });
    const n = names.length;
    if (n > 8) return false;
    const all = [names, ...rows];
    const right = names.map((_, c) => rows.length && rows.every((r) => !r[c] || /^[—–-]$/.test(r[c]) || numOf(r[c])));
    for (let size = 20; size >= 12; size--) {
      const wish = names.map((_, c) => Math.min(5, Math.max(...all.map((r, i) => widthOf(r[c] ?? "", size, !i))) + 0.4));
      const least = names.map((_, c) => Math.max(...all.flatMap((r, i) => String(r[c] ?? "").split(" ").map((x) => widthOf(x, size, !i)))) + 0.4);
      const sum = wish.reduce((a, b) => a + b, 0);
      const w = wish.map((x) => (x * FULL) / sum);
      if (w.some((x, c) => x < least[c])) continue;
      const hs = all.map((r, i) => (Math.max(...r.map((x, c) => linesOf(String(x), size, w[c] - 0.36, !i))) * size * LEAD) / 72 + 0.22);
      const need = hs.reduce((a, b) => a + b, 0);
      if (need > LOW - top) continue;
      const k = Math.min(1.35, (LOW - top) / need);
      const line = (fill) => `<a:lnB w="9525">${color(fill)}</a:lnB>`;
      const none = ["lnL", "lnR", "lnT"].map((t) => `<a:${t} w="0"><a:noFill/></a:${t}>`).join("");
      const total = (r) => /^(итого|всего)/i.test(r[0] ?? "");
      const cell = (t, c, i, r) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(t, { size, bold: !i || total(r), ink: i ? "tx1" : "bg1", align: right[c] ? "r" : "l" })}</a:txBody><a:tcPr marL="${emu(0.18)}" marR="${emu(0.18)}" marT="${emu(0.06)}" marB="${emu(0.06)}" anchor="ctr">${none}${line(i ? "bg2" : "accent1")}${i ? (total(r) ? color("bg2") : "<a:noFill/>") : color("accent1")}</a:tcPr></a:tc>`;
      p.xml.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++p.id}" name="Таблица" descr="${esc(`Таблица: ${names.join(", ")}`)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm([L, top, FULL, need * k], "p")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${w.map((x) => `<a:gridCol w="${emu(x)}"/>`).join("")}</a:tblGrid>${all.map((r, i) => `<a:tr h="${emu(hs[i] * k)}">${names.map((_, c) => cell(String(r[c] ?? ""), c, i, r)).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
      return true;
    }
    return false;
  },
  график(p, s) {
    head(p, s.title);
    const data = dataOf(s.table);
    const unit = data.cols[0].unit;
    const cols = data.cols.filter((c) => c.unit === unit).slice(0, 3);
    const kind = s.chart !== "график" ? s.chart : data.time ? (data.labels.length > 8 ? "линия" : "столбцы") : "полосы";
    const side = [...s.text, ...s.items];
    const w = side.length || s.big ? 8.3 : FULL;
    const name = `${cols.map((c) => c.name).join(", ")}${unit ? `, ${unit}` : ""}`;
    p.text([L, TOP - 0.15, w, 0.4], [[name]], { size: 16, ink: "tx2" });
    const n = p.deck.chart(chartXml(kind, data.labels, cols), [[s.table.head[0], ...cols.map((c) => c.name)], ...data.labels.map((l, i) => [l, ...cols.map((c) => c.vals[i])])]);
    const id = p.rel(`${REL}/chart`, `../charts/chart${n}.xml`);
    const about = `График «${name}»: ${data.labels.slice(0, 12).map((l, i) => `${l} ${cols.map((c) => say(c.vals[i])).join(" и ")}`).join("; ")}`;
    p.xml.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++p.id}" name="График" descr="${esc(about)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm([L - 0.1, TOP + 0.3, w, LOW - TOP - 0.3], "p")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${id}"/></a:graphicData></a:graphic></p:graphicFrame>`);
    if (s.big) {
      const [x, wide] = [L + w + 0.3, FULL - w - 0.3];
      const h = numberCard(p, s.big, [x, TOP, wide, side.length ? 2.6 : 3.4]);
      return h && (!side.length || cards(p, side, { left: x, wide, top: TOP + 2.9 }));
    }
    return !side.length || (side.length <= 3 && cards(p, side, { left: L + w + 0.3, wide: FULL - w - 0.3 })) || listed(p, side, [L + w + 0.3, TOP, FULL - w - 0.3, LOW - TOP], 20);
  },
  картинка(p, s) {
    head(p, s.title);
    const pic = s.images.map((x) => p.deck.image(x)).find(Boolean);
    const list = [...s.text, ...s.items];
    if (!pic) return DRAW.пункты(Object.assign(p, { xml: [], id: 1 }), { ...s, text: list.length ? s.text : [`Здесь должна быть картинка ${s.images[0]}`] });
    const [bw, bh] = [list.length ? 6.2 : FULL, LOW - TOP];
    const k = Math.min(bw / pic.w, bh / pic.h);
    const [w, h] = [pic.w * k, pic.h * k];
    const x = list.length ? L + FULL - w : L + (FULL - w) / 2;
    p.xml.push(`<p:pic><p:nvPicPr><p:cNvPr id="${++p.id}" name="Картинка" descr="${esc(s.title)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${p.rel(`${REL}/image`, `../media/${pic.file}`)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm([x, TOP + (list.length ? 0 : (bh - h) / 2), w, h])}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
    return !list.length || (list.length <= 3 && cards(p, list, { wide: FULL - w - 0.4 })) || listed(p, list, [L, TOP, FULL - w - 0.4, bh], 22);
  },
};

// ---------- график ----------
function chartXml(kind, labels, cols) {
  const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
  const n = labels.length;
  const flat = kind === "линия";
  const horizontal = kind === "полосы";
  const digits = Math.max(...cols.map((c) => c.digits));
  const cents = digits ? `.${"0".repeat(digits)}` : "";
  // Пробел между тысячами виден на любом компьютере, а «#,##0» на английском показал бы запятую
  const fmt = `[&gt;=1000000]#\\ ###\\ ##0${cents};[&gt;=1000]#\\ ##0${cents};0${cents}`;
  const font = (size, ink) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size * 100}" b="0">${color(ink)}<a:latin typeface="+mn-lt"/></a:defRPr></a:pPr><a:endParaRPr lang="ru-RU"/></a:p></c:txPr>`;
  const ink = ["accent1", "accent2", "accent3"];
  const showLabels = cols.length * n <= (flat ? 14 : 24);
  // Самый большой столбец выделен вторым цветом: взгляд сразу падает на него
  const peak = cols.length === 1 && !flat && n > 2 ? cols[0].vals.indexOf(Math.max(...cols[0].vals)) : -1;
  const L2 = ["A", "B", "C", "D"];
  const ser = cols.map((c, i) => {
    const col = L2[i + 1];
    const look = flat ? `<c:spPr><a:ln w="38100" cap="rnd">${color(ink[i])}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="8"/><c:spPr>${color(ink[i])}<a:ln><a:noFill/></a:ln></c:spPr></c:marker>` : `<c:spPr>${color(ink[i])}</c:spPr><c:invertIfNegative val="0"/>${peak >= 0 ? `<c:dPt><c:idx val="${peak}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr>${color("accent2")}</c:spPr></c:dPt>` : ""}`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Данные!$${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(c.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>${look}<c:dLbls><c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${font(14, "tx1")}<c:dLblPos val="${flat ? (i % 2 ? "b" : "t") : "outEnd"}"/><c:showLegendKey val="0"/><c:showVal val="${showLabels ? 1 : 0}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls><c:cat><c:strRef><c:f>Данные!$A$2:$A$${n + 1}</c:f><c:strCache><c:ptCount val="${n}"/>${labels.map((l, k) => `<c:pt idx="${k}"><c:v>${esc(l)}</c:v></c:pt>`).join("")}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Данные!$${col}$2:$${col}$${n + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${n}"/>${c.vals.map((v, k) => `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`).join("")}</c:numCache></c:numRef></c:val>${flat ? '<c:smooth val="0"/>' : ""}</c:ser>`;
  }).join("");
  const plot = flat ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart>` : `<c:barChart><c:barDir val="${horizontal ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="${cols.length > 1 ? 60 : 45}"/><c:axId val="111"/><c:axId val="222"/></c:barChart>`;
  const low = Math.min(...cols.flatMap((c) => c.vals));
  const cat = `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${horizontal ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="9525">${color("accent4")}</a:ln></c:spPr>${font(14, "tx1")}<c:crossAx val="222"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx>`;
  const val = `<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/>${low >= 0 && !flat ? '<c:min val="0"/>' : ""}</c:scaling><c:delete val="${showLabels ? 1 : 0}"/><c:axPos val="${horizontal ? "b" : "l"}"/>${showLabels ? "" : `<c:majorGridlines><c:spPr><a:ln w="6350">${color("bg2")}</a:ln></c:spPr></c:majorGridlines>`}<c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${font(14, "tx2")}<c:crossAx val="111"/><c:crosses val="${horizontal && !showLabels ? "max" : "autoZero"}"/><c:crossBetween val="between"/></c:valAx>`;
  return `${X}<c:chartSpace xmlns:c="${C}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plot}${cat}${val}<c:spPr><a:noFill/></c:spPr></c:plotArea>${cols.length > 1 ? `<c:legend><c:legendPos val="t"/><c:overlay val="0"/>${font(14, "tx1")}</c:legend>` : ""}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
}

// ---------- картинки ----------
export function sizeOf(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return { ext: "png", w: v.getUint32(16), h: v.getUint32(20) };
  if (b[0] === 0xff && b[1] === 0xd8)
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { ext: "jpeg", w: v.getUint16(i + 7), h: v.getUint16(i + 5) };
      i += m === 0xff ? 1 : 2 + v.getUint16(i + 2);
    }
  return null;
}

// ---------- тема, образец, макеты ----------
const themeXml = (t, name) => {
  const c = (tag, v) => `<a:${tag}><a:srgbClr val="${v}"/></a:${tag}>`;
  const f = (tag) => `<a:${tag}><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:${tag}>`;
  const ln = [6350, 12700, 19050].map((w) => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`).join("");
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3);
  return `${X}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${esc(name)}"><a:themeElements><a:clrScheme name="${esc(name)}">${c("dk1", t.dk)}${c("lt1", "FFFFFF")}${c("dk2", t.muted)}${c("lt2", t.soft)}${c("accent1", t.a1)}${c("accent2", t.a2)}${c("accent3", t.light)}${c("accent4", "C3CCD1")}${c("accent5", t.muted)}${c("accent6", t.dk)}${c("hlink", t.a1)}${c("folHlink", t.muted)}</a:clrScheme><a:fontScheme name="${FONT}">${f("majorFont")}${f("minorFont")}</a:fontScheme><a:fmtScheme name="Простой"><a:fillStyleLst>${fill}</a:fillStyleLst><a:lnStyleLst>${ln}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
};
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const ph = (id, name, type, idx, box, prompt, { size, bold = false, ink, anchor = "t", align = "l" }) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${idx ? ` idx="${idx}"` : ""}/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="${align}"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/><a:defRPr sz="${size * 100}" b="${bold ? 1 : 0}">${color(ink)}<a:latin typeface="${type.toLowerCase().endsWith("title") ? "+mj-lt" : "+mn-lt"}"/></a:defRPr></a:lvl1pPr></a:lstStyle>${type === "sldNum" ? '<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="ru-RU"/><a:t>‹№›</a:t></a:fld></a:p>' : `<a:p><a:r><a:rPr lang="ru-RU"/><a:t>${prompt}</a:t></a:r></a:p>`}</p:txBody></p:sp>`;
const num = (id, ink) => ph(id, "Номер слайда", "sldNum", 12, [W - L - 1, 6.95, 1, 0.3], "", { size: 12, ink, align: "r", anchor: "ctr" });
const bg = (c) => `<p:bg><p:bgPr>${color(c)}<a:effectLst/></p:bgPr></p:bg>`;
const TITLE = [L, 0.55, FULL, 1.1];
const LAYOUTS = [
  ["Титул", "title", "tx1", ph(2, "Название", "ctrTitle", 0, [L, 1.7, 10.6, 2.6], "Название", { size: 48, bold: true, ink: "bg1", anchor: "b" }) + ph(3, "Подзаголовок", "subTitle", 1, [L, 4.6, 10.6, 1.5], "Подзаголовок", { size: 22, ink: "accent3" })],
  ["Заголовок и место", "titleOnly", null, ph(2, "Заголовок", "title", 0, TITLE, "Заголовок", { size: 32, bold: true, ink: "tx1", anchor: "ctr" }) + num(3, "tx2")],
  ["Раздел", "secHead", "accent1", ph(2, "Раздел", "title", 0, [L, 1.9, 10.6, 2.4], "Раздел", { size: 44, bold: true, ink: "bg1", anchor: "b" }) + num(3, "bg1")],
  ["Итог", "titleOnly", "tx1", ph(2, "Заголовок", "title", 0, TITLE, "Заголовок", { size: 36, bold: true, ink: "accent3", anchor: "ctr" }) + num(3, "accent3")],
];
const LAYOUT = { титул: 1, раздел: 3, итог: 4 };
const MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const levels = (tag, size) => `<p:${tag}><a:lvl1pPr marL="0" indent="0" algn="l"><a:buNone/><a:defRPr sz="${size * 100}">${color("tx1")}<a:latin typeface="+m${tag === "titleStyle" ? "j" : "n"}-lt"/></a:defRPr></a:lvl1pPr></p:${tag}>`;

// ---------- длинное делится ----------
// Не влезло на один слайд, значит, это два слайда. Мельче 14 текст не становится и ничего не теряется.
function halves(s) {
  if (s.table && s.table.rows.length > 1) {
    const k = Math.ceil(s.table.rows.length / 2);
    return [{ ...s, table: { ...s.table, rows: s.table.rows.slice(0, k) } }, { ...s, text: [], items: [], table: { ...s.table, rows: s.table.rows.slice(k) } }];
  }
  if (s.parts.length > 1) {
    const k = Math.ceil(s.parts.length / 2);
    const some = (parts, more) => ({ ...s, ...more, parts, ...(parts.length === 1 ? { kind: "пункты" } : {}) });
    return [some(s.parts.slice(0, k)), some(s.parts.slice(k), { text: [], items: [] })];
  }
  const all = [...s.text, ...s.items, ...s.quote, ...s.parts.flatMap((x) => [x.title, ...x.items])];
  if (all.length < 2) {
    const [t] = all;
    const ends = [...(t ?? "").matchAll(/[.!?…;]\s+/g)].map((m) => m.index + m[0].length);
    const at = ends.sort((a, b) => Math.abs(a - t.length / 2) - Math.abs(b - t.length / 2))[0];
    if (!at) return null;
    all.splice(0, 1, t.slice(0, at).trim(), t.slice(at).trim());
  }
  const keep = { ...s, text: [], quote: [], parts: [], items: all, kind: ["итог", "шаги"].includes(s.kind) ? s.kind : "пункты", big: null, images: [], table: null };
  if (s.big || s.images.length) return [{ ...s, text: [], items: [], quote: [], parts: [] }, keep];
  const k = Math.ceil(all.length / 2);
  return [{ ...keep, items: all.slice(0, k) }, { ...keep, items: all.slice(k) }];
}

// images: Map имя -> байты PNG или JPEG. Вернёт байты, сколько вышло слайдов и что вызвало сомнение.
export async function makePptx({ slides, theme }, { images = new Map(), title = "", date = new Date() } = {}) {
  if (!slides.length) throw new Error("В заметке нет ни одного слайда. Слайд начинается со строки «## Заголовок»");
  const doubts = [];
  const known = Object.keys(THEMES).find((x) => x === (theme ?? "").toLowerCase());
  if (theme && !known) doubts.push({ где: "тема", что: `нет темы «${theme}», взята «море». Есть: ${Object.keys(THEMES).join(", ")}` });
  const look = known ?? "море";
  const files = new Map([["[Content_Types].xml", ""]]);
  const types = [];
  const put = (path, xml, type) => {
    files.set(path, xml);
    if (type) types.push(`<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`);
  };
  const rels = (path, list) => files.set(path.replace(/([^/]+)$/, "_rels/$1.rels"), `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type}" Target="${esc(target)}"/>`).join("")}</Relationships>`);
  const charts = [];
  const pics = new Map();
  const deck = {
    chart: (xml, rows) => charts.push({ xml, rows }),
    image(name) {
      if (pics.has(name)) return pics.get(name);
      const bytes = images.get(name);
      const s = bytes && sizeOf(bytes);
      const pic = s ? { ...s, file: `image${pics.size + 1}.${s.ext}`, bytes } : null;
      if (!pic) doubts.push({ где: "картинка", что: bytes ? `${name}: подходят только PNG и JPEG` : `${name}: файл не найден`, важно: true });
      pics.set(name, pic);
      return pic;
    },
  };
  const pages = [];
  const draw = (s, deep = 0) => {
    const was = charts.length;
    const p = new Page(deck, LAYOUT[s.kind] ?? 2);
    if (DRAW[s.kind](p, s)) return void pages.push({ p, s });
    charts.length = was;
    const two = deep < 5 && halves(s);
    if (!two) throw new Error(`Слайд «${s.title}» не помещается: сократите текст`);
    doubts.push({ где: s.title, что: "не поместилось на один слайд и поделено", мелочь: true });
    two.forEach((x, i) => draw(i ? { ...x, notes: "" } : x, deep + 1));
  };
  slides.forEach((s) => draw({ ...s, title: s.title || (s.kind === "титул" ? title || "Без названия" : "") }));
  const same = new Map();
  for (const { s } of pages) if (!["титул", "раздел"].includes(s.kind) && s.title) same.set(s.title, (same.get(s.title) ?? 0) + 1);

  put("ppt/theme/theme1.xml", themeXml(THEMES[look], look), "theme");
  put("ppt/theme/theme2.xml", themeXml(THEMES[look], look), "theme");
  put("ppt/slideMasters/slideMaster1.xml", `${X}<p:sldMaster ${NS}><p:cSld>${bg("bg1")}<p:spTree>${TREE}${ph(2, "Заголовок", "title", 0, TITLE, "Заголовок", { size: 32, bold: true, ink: "tx1", anchor: "ctr" })}${ph(3, "Текст", "body", 1, [L, TOP, FULL, LOW - TOP], "Текст", { size: 24, ink: "tx1" })}${ph(4, "Номер слайда", "sldNum", 4, [W - L - 1, 6.95, 1, 0.3], "", { size: 12, ink: "tx2", align: "r", anchor: "ctr" })}</p:spTree></p:cSld>${MAP}<p:sldLayoutIdLst>${LAYOUTS.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldLayoutIdLst><p:txStyles>${levels("titleStyle", 32)}${levels("bodyStyle", 24)}${levels("otherStyle", 18)}</p:txStyles></p:sldMaster>`, "presentationml.slideMaster");
  rels("ppt/slideMasters/slideMaster1.xml", [...LAYOUTS.map((_, i) => [`${REL}/slideLayout`, `../slideLayouts/slideLayout${i + 1}.xml`]), [`${REL}/theme`, "../theme/theme1.xml"]]);
  LAYOUTS.forEach(([name, type, back, xml], i) => {
    put(`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${X}<p:sldLayout ${NS} type="${type}" preserve="1"><p:cSld name="${name}">${back ? bg(back) : ""}<p:spTree>${TREE}${xml}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`, "presentationml.slideLayout");
    rels(`ppt/slideLayouts/slideLayout${i + 1}.xml`, [[`${REL}/slideMaster`, "../slideMasters/slideMaster1.xml"]]);
  });
  put("ppt/notesMasters/notesMaster1.xml", `${X}<p:notesMaster ${NS}><p:cSld>${bg("bg1")}<p:spTree>${TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Слайд"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm([0.75, 1.25, 6, 3.375])}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700">${color("tx1")}</a:ln></p:spPr></p:sp>${ph(3, "Заметки", "body", 1, [0.75, 4.8, 6, 4.2], "Заметки", { size: 12, ink: "tx1" })}</p:spTree></p:cSld>${MAP}</p:notesMaster>`, "presentationml.notesMaster");
  rels("ppt/notesMasters/notesMaster1.xml", [[`${REL}/theme`, "../theme/theme2.xml"]]);

  const seen = new Map();
  pages.forEach(({ p, s }, i) => {
    const path = `ppt/slides/slide${i + 1}.xml`;
    const list = [[`${REL}/slideLayout`, `../slideLayouts/slideLayout${p.layout}.xml`], ...p.rels];
    // У поделённых слайдов в заголовке видно, какая это часть
    let xml = p.xml.join("");
    const of = same.get(s.title);
    if (of > 1) {
      const k = (seen.get(s.title) ?? 0) + 1;
      seen.set(s.title, k);
      const mark = `<a:t>${esc(glue(s.title))}</a:t>`;
      xml = xml.replace(mark, () => mark.replace("</a:t>", `\u00a0(${k}\u00a0из\u00a0${of})</a:t>`));
    }
    if (s.notes) {
      const n = `ppt/notesSlides/notesSlide${i + 1}.xml`;
      list.push([`${REL}/notesSlide`, `../notesSlides/notesSlide${i + 1}.xml`]);
      put(n, `${X}<p:notes ${NS}><p:cSld><p:spTree>${TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Слайд"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Заметки"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${s.notes.split("\n").map((t) => `<a:p>${t.trim() ? run(t.trim()) : '<a:endParaRPr lang="ru-RU"/>'}</a:p>`).join("")}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`, "presentationml.notesSlide");
      rels(n, [[`${REL}/notesMaster`, "../notesMasters/notesMaster1.xml"], [`${REL}/slide`, `../slides/slide${i + 1}.xml`]]);
    }
    put(path, `${X}<p:sld ${NS}><p:cSld><p:spTree>${TREE}${xml}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`, "presentationml.slide");
    rels(path, list);
  });
  for (const [i, c] of charts.entries()) {
    put(`ppt/charts/chart${i + 1}.xml`, c.xml, "drawingml.chart");
    rels(`ppt/charts/chart${i + 1}.xml`, [[`${REL}/package`, `../embeddings/data${i + 1}.xlsx`]]);
    files.set(`ppt/embeddings/data${i + 1}.xlsx`, await makeBook([{ name: "Данные", rows: c.rows, merges: [] }]));
  }
  for (const x of pics.values()) if (x) files.set(`ppt/media/${x.file}`, x.bytes);

  const n = LAYOUTS.length;
  put("ppt/presentation.xml", `${X}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 4}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`, "presentationml.presentation.main");
  rels("ppt/presentation.xml", [[`${REL}/slideMaster`, "slideMasters/slideMaster1.xml"], [`${REL}/notesMaster`, "notesMasters/notesMaster1.xml"], [`${REL}/theme`, "theme/theme1.xml"], ...pages.map((_, i) => [`${REL}/slide`, `slides/slide${i + 1}.xml`])]);
  const name = title || pages[0].s.title || "Презентация";
  const when = `${date.toISOString().slice(0, 19)}Z`;
  files.set("docProps/core.xml", `${X}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(name)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${when}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${when}</dcterms:modified></cp:coreProperties>`);
  types.push('<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>');
  files.set("_rels/.rels", `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  files.set("[Content_Types].xml", `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${types.join("")}</Types>`);
  return { bytes: await zip(files), count: pages.length, doubts, pages: pages.map(({ p, s }) => ({ kind: s.kind, title: s.title, boxes: p.boxes })) };
}
