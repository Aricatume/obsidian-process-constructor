// Таблица текстом: csv и txt из старых программ. Работает с уже раскодированным текстом.
import { tidy } from "./values.mjs";

// Разбор с кавычками: внутри них разделитель и перенос строки это просто знаки.
// Возвращает строки: { cells, quoted, from, to } где from и to места в тексте, вместе с переносом
export function parseCsv(text, delimiter) {
  const out = [];
  let at = text.startsWith("\ufeff") ? 1 : 0;
  const sep = text.slice(at).match(/^"?sep=(.)"?\r?\n/i);
  if (sep) at += sep[0].length;
  while (at < text.length) {
    const row = { cells: [], quoted: [], from: at, to: at };
    for (;;) {
      let end;
      if (text[at] === '"') {
        let i = at + 1;
        while (i < text.length && !(text[i] === '"' && text[i + 1] !== '"')) i += text[i] === '"' ? 2 : 1;
        // Закрывающая кавычка бывает только перед разделителем или концом строки. Иначе это кавычка внутри текста: "Ромашка" ООО
        if (i < text.length && (i + 1 >= text.length || text[i + 1] === delimiter || /[\r\n]/.test(text[i + 1]))) {
          row.cells.push(text.slice(at + 1, i).replaceAll('""', '"'));
          row.quoted.push(true);
          end = i + 1;
        }
      }
      if (end === undefined) {
        end = at;
        while (end < text.length && text[end] !== delimiter && text[end] !== "\n" && text[end] !== "\r") end++;
        row.cells.push(text.slice(at, end));
        row.quoted.push(false);
      }
      at = end;
      if (delimiter && text[at] === delimiter) at++;
      else break;
    }
    if (text[at] === "\r") at++;
    if (text[at] === "\n") at++;
    row.to = at;
    out.push(row);
  }
  return out;
}

// Чем разделены колонки. null значит, что это не таблица, а просто текст
export function delimiterOf(text, name = "") {
  const said = text.replace(/^\ufeff/, "").match(/^"?sep=(.)"?\r?\n/i)?.[1];
  if (said) return said;
  const loose = /\.(csv|tsv)$/i.test(name);
  let some = text.slice(0, 60000);
  if (some.length < text.length) some = some.slice(0, some.lastIndexOf("\n") + 1);
  let best = null;
  for (const d of [";", "\t", "|", ","]) {
    const rows = parseCsv(some, d).filter((r) => r.cells.some((c) => tidy(c)));
    const times = new Map();
    for (const r of rows) if (r.cells.length > 1) times.set(r.cells.length, (times.get(r.cells.length) ?? 0) + 1);
    if (!times.size) continue;
    const [width, n] = [...times].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const share = n / rows.length;
    const cells = rows.flatMap((r) => r.cells);
    const long = cells.reduce((s, c) => s + c.length, 0) / cells.length > 40;
    // В обычном тексте запятые тоже стоят в каждой строке, но после них пробел
    const prose = d === "," && rows.filter((r) => r.cells.slice(1).every((c) => /^\s/.test(c))).length > rows.length / 2;
    if (!loose && (rows.length < 2 || share < 0.6 || long || prose)) continue;
    // Запятая бывает и внутри чисел, поэтому при равенстве побеждает разделитель, который раньше в списке
    const score = share + Math.min(width, 20) / 100;
    if (!best || score > best.score + (d === "," ? 0.15 : 1e-9)) best = { d, score };
  }
  return best?.d ?? null;
}

export function csvCell(v, delimiter, force = false) {
  // Текст, который начинается с «=» или «@», Excel при открытии csv выполнит как формулу. Апостроф это выключает
  const s = /^\s*[=@]|^\s*[-+](?=.*[A-Za-zА-Яа-я]).*[(!|]/.test(v) ? `'${v}` : v;
  return force || s.includes(delimiter) || /["\r\n]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

// ---------- обратно в байты, в той же кодировке ----------
const LIKE = { "₽": "руб.", "−": "-", "–": "-", "—": "-", "‑": "-", "\u202f": " ", "\u2009": " ", "\u00a0": " ", "«": '"', "»": '"', "“": '"', "”": '"', "„": '"', "’": "'", "‘": "'", "…": "...", "№": "N", "ё": "е", "Ё": "Е" };
const tables = new Map();
function tableOf(label) {
  if (!tables.has(label)) {
    const dec = new TextDecoder(label);
    const map = new Map();
    for (let i = 255; i >= 0; i--) map.set(dec.decode(Uint8Array.of(i)), i);
    tables.set(label, map);
  }
  return tables.get(label);
}
// encoding: любое имя, которое понимает TextDecoder. lost: знаки, которых в этой кодировке нет
export function encode(text, encoding = "utf-8") {
  const label = new TextDecoder(encoding).encoding;
  if (label === "utf-8") return { bytes: new TextEncoder().encode(text), lost: [] };
  if (/^utf-16/.test(label)) {
    const out = new Uint8Array(text.length * 2);
    const v = new DataView(out.buffer);
    for (let i = 0; i < text.length; i++) v.setUint16(i * 2, text.charCodeAt(i), label === "utf-16le");
    return { bytes: out, lost: [] };
  }
  const map = tableOf(label);
  const lost = new Set();
  const out = [];
  for (const ch of text) {
    const like = map.has(ch) ? ch : LIKE[ch];
    if (like === undefined) lost.add(ch);
    for (const c of like ?? "?") out.push(map.get(c) ?? 63);
  }
  return { bytes: Uint8Array.from(out), lost: [...lost] };
}
// Запасной способ для проверок и для случая, когда плагин не дал свой decode
export function plainDecode(bytes) {
  const [a, b, c] = bytes;
  if (a === 0xff && b === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
  if (a === 0xfe && b === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1251").decode(bytes), encoding: "windows-1251" };
  }
}
