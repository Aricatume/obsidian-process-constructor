// Слайды как текст. Обычная заметка Markdown: слайды разделены чертой ---, вид слайда виден по его устройству.
// Модели здесь нет. Одну и ту же заметку читает человек, показ в Obsidian и сборщик .pptx.
//   # Название            титул, на другом слайде это раздел
//   ## Заголовок          обычный слайд
//   - пункт               мысли; 1. пункт это шаги по порядку
//   **72 %** подпись      главная цифра, рядом с графиком тоже
//   ### Было / ### Стало  две или три колонки
//   | таблица |           таблица; с пометкой %%график%% это график
//   > цитата, ![[фото.png]]
//   %%заметки: ...%%      что сказать вслух, на слайде не видно
export const CHARTS = ["график", "столбцы", "полосы", "линия"];
const plain = (s) => s
  .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, "")
  .replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)\s]*\)/g, "$1")
  .replace(/(\*\*|__|~~|==)(?=\S)(.*?\S)\1/g, "$2").replace(/(?<![\p{L}\d*])[*_](?=\S)([^*_]*\S)[*_](?![\p{L}\d*])/gu, "$1").replace(/`([^`]*)`/g, "$1")
  .replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();
export { plain };

const cellsOf = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((x) => plain(x.replaceAll("\\|", "|")));
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
export const isTableAt = (lines, i) => lines[i]?.includes("|") && RULE.test(lines[i + 1] ?? "") && lines[i + 1].includes("-");
export function tableAt(lines, i) {
  const head = cellsOf(lines[i]);
  let j = i + 2;
  const rows = [];
  while (j < lines.length && lines[j].includes("|") && lines[j].trim()) rows.push(head.map((_, c) => cellsOf(lines[j])[c] ?? "")), j++;
  return { head, rows, to: j };
}

// ---------- числа в клетках ----------
export function numOf(x) {
  const s = String(x ?? "").replace(/[\u00a0\u202f]/g, " ").trim();
  const m = s.match(/^([-−–+]?)\s*(?:[₽$€]\s*)?(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d+))?\s*(%|[₽$€]|[\p{L}.]{1,12}(?:\s?[\p{L}₽.]{1,8})?)?$/u);
  if (!m) return null;
  const n = Number(`${m[2].replaceAll(" ", "")}.${m[3] ?? 0}`);
  return { n: /[-−–]/.test(m[1]) ? -n : n, unit: (m[4] ?? s.match(/[₽$€]/)?.[0] ?? "").trim(), digits: m[3]?.length ?? 0 };
}
export const say = (n, digits = 2) => {
  const [a, b] = Math.abs(n).toFixed(digits).split(".");
  const tail = b?.replace(/0+$/, "");
  return `${n < 0 ? "−" : ""}${a.length > 3 ? a.replace(/\B(?=(\d{3})+$)/g, "\u00a0") : a}${tail ? `,${tail}` : ""}`;
};
const TOTAL = /^(итого|всего|сумма|total)(?![\p{L}])/iu;
const MONTH = /^(янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)[\p{L}.]*(\s+\d{2,4})?( г\.?)?$/iu;
const TIME = [MONTH, /^(19|20)\d\d( г(од|\.)?)?$/i, /^\d{1,2}\.\d{1,2}(\.\d{2,4})?$/, /^\d{4}-\d\d(-\d\d)?$/, /^([1-4IV]+)[- ]?(й |ый )?(кв|квартал)/i, /^(q[1-4]|нед|день|неделя|год|этап)/i, /^(пн|вт|ср|чт|пт|сб|вс|понед|втор|сред|четв|пятн|субб|воскр)/i];
const isTime = (labels) => TIME.some((re) => labels.every((l) => re.test(l.trim())));

// Что в таблице можно нарисовать: первая колонка это подписи, остальные числа одной меры.
export function dataOf({ head, rows }) {
  const list = rows.filter((r) => r[0] && !TOTAL.test(r[0]));
  const cols = head.map((name, c) => {
    if (!c) return null;
    const vals = list.map((r) => numOf(r[c]));
    if (!vals.length || vals.some((v) => !v)) return null;
    const units = new Set(vals.map((v) => v.unit).filter(Boolean));
    if (units.size > 1) return null;
    const own = name.match(/(?:,\s*|\()([^(),]{1,14})\)?$/)?.[1]?.trim();
    return { c, name: own ? name.slice(0, name.lastIndexOf(own)).replace(/[\s,(]+$/, "") : name, unit: own ?? [...units][0] ?? "", vals: vals.map((v) => v.n), digits: Math.min(2, Math.max(...vals.map((v) => v.digits))) };
  }).filter(Boolean);
  return { labels: list.map((r) => r[0]), cols, time: isTime(list.map((r) => r[0])), dropped: rows.length - list.length };
}

// ---------- разбор ----------
export function parseSlides(md) {
  let text = md.replace(/\r\n/g, "\n");
  const front = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  const isFront = front && /^[\p{L}\w-]+\s*:/mu.test(front[1]) && !/^#/m.test(front[1]);
  const theme = isFront ? front[1].match(/^тема:\s*"?([^"\n]+)/m)?.[1].trim() : undefined;
  if (isFront) text = text.slice(front[0].length);
  const slides = [];
  let cur = null;
  const fresh = () => ({ title: "", level: 0, items: [], ordered: false, parts: [], text: [], quote: [], images: [], table: null, chart: null, big: null, notes: "", final: false });
  const full = (s) => s && (s.title || s.items.length || s.parts.length || s.text.length || s.quote.length || s.images.length || s.table || s.big);
  const next = () => {
    if (full(cur)) slides.push(cur);
    cur = fresh();
  };
  next();
  text = text.replace(/%%\s*([\s\S]*?)\s*%%/g, (_, x) => `\n%%${x.replace(/\n/g, "\u0001")}%%\n`);
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) next();
    else if ((m = l.match(/^%%([\s\S]*)%%$/))) {
      const x = m[1].replaceAll("\u0001", "\n").trim();
      const [, note] = x.match(/^заметки:\s*([\s\S]*)$/i) ?? [];
      if (note !== undefined) cur.notes = [cur.notes, note.trim()].filter(Boolean).join("\n\n");
      else if (CHARTS.includes(x.toLowerCase())) cur.chart = x.toLowerCase();
      else if (/^итог$/i.test(x)) cur.final = true;
    } else if ((m = l.match(/^(#{1,2})\s+(.+?)\s*#*$/))) {
      if (full(cur)) next();
      cur.title = plain(m[2]);
      cur.level = m[1].length;
    } else if ((m = l.match(/^#{3,6}\s+(.+?)\s*#*$/))) cur.parts.push({ title: plain(m[1]), items: [] });
    else if (isTableAt(lines, i)) {
      const t = tableAt(lines, i);
      cur.table ??= { head: t.head, rows: t.rows };
      i = t.to - 1;
    } else if ((m = l.match(/^\s*(?:[-*+]|(\d+)[.)])\s+(?:\[[ xх]\]\s+)?(.+)$/i))) {
      if (!plain(m[2])) continue;
      (cur.parts.at(-1)?.items ?? cur.items).push(plain(m[2]));
      if (m[1] && !cur.parts.length) cur.ordered = true;
    } else if ((m = l.match(/^>\s?(?:\[![^\]]*\]\s*)?(.*)$/))) m[1].trim() && cur.quote.push(plain(m[1]));
    else if (l.trim()) {
      const pics = [...l.matchAll(/!\[\[([^\]|#]+)[^\]]*\]\]|!\[[^\]]*\]\(([^)\s]+)\)/g)].map((x) => (x[1] ?? decodeURI(x[2])).trim());
      cur.images.push(...pics);
      const big = !cur.big && !cur.text.length && !cur.parts.length && l.match(/^\s*\*\*([^*]{1,16})\*\*[\s:,–—-]*(.*)$/);
      if (big && /\d/.test(big[1])) cur.big = { value: big[1].trim(), text: plain(big[2]) };
      else if (plain(l)) (cur.parts.at(-1)?.items ?? cur.text).push(plain(l));
    }
  }
  next();
  slides.forEach((s, i) => (s.kind = kindOf(s, i)));
  return { theme, slides };
}

function kindOf(s, i) {
  const body = s.items.length || s.text.length || s.quote.length || s.big || s.table || s.images.length || s.parts.length;
  if (s.level === 1 && i === 0) return "титул";
  if (s.final) return "итог";
  if (!body || (s.level === 1 && !s.items.length && !s.table && !s.images.length && !s.parts.length && !s.big)) return "раздел";
  if (s.table && s.chart && dataOf(s.table).cols.length) return "график";
  if (s.big) return "цифра";
  if (s.parts.length > 1) return "колонки";
  if (s.table) return "таблица";
  if (s.images.length) return "картинка";
  if (s.quote.length && !s.items.length) return "цитата";
  return s.ordered && s.items.length > 1 ? "шаги" : "пункты";
}

// ---------- запись ----------
const row = (r) => `| ${r.map((x) => String(x).replaceAll("|", "\\|")).join(" | ")} |`;
export function slidesMd({ theme, slides }) {
  const one = (s) => {
    const out = [`${s.level === 1 ? "#" : "##"} ${s.title}`];
    const add = (x) => x && out.push("", x);
    if (s.final) add("%%итог%%");
    if (s.big) add(`**${s.big.value}** ${s.big.text ?? ""}`.trim());
    for (const t of s.text ?? []) add(t);
    if (s.items?.length) add(s.items.map((x, i) => `${s.ordered ? `${i + 1}.` : "-"} ${x}`).join("\n"));
    for (const p of s.parts ?? []) add(`### ${p.title}\n${p.items.map((x) => `- ${x}`).join("\n")}`);
    if (s.quote?.length) add(s.quote.map((x) => `> ${x}`).join("\n"));
    if (s.chart) add(`%%${s.chart}%%`);
    if (s.table) add([row(s.table.head), `|${"---|".repeat(s.table.head.length)}`, ...s.table.rows.map(row)].join("\n"));
    for (const p of s.images ?? []) add(/^https?:/.test(p) ? `![](${p})` : `![[${p}]]`);
    if (s.notes) add(`%%заметки: ${s.notes.replaceAll("%%", "% %")}%%`);
    return out.join("\n");
  };
  return `${theme ? `---\nтема: ${theme}\n---\n` : ""}${slides.map(one).join("\n\n---\n\n")}\n`;
}
