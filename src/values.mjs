// Значения и названия: что считать числом, датой, одним и тем же номером и одной и той же колонкой.
import { toDate, toSerial } from "./formula.mjs";

// Ошибка с готовым текстом для человека; code говорит программе, какая именно
export class Trouble extends Error {
  constructor(code, message, more = {}) {
    super(message);
    this.code = code;
    Object.assign(this, more);
  }
}

export const tidy = (s) => String(s ?? "").replace(/[\s\u00a0\u202f]+/g, " ").trim();
export const isBlank = (v) => v === null || v === undefined || (typeof v === "string" && tidy(v) === "");

// ---------- числа ----------
const NUM = /^\d{1,3}(?:([ '.,])\d{3})(?:\1\d{3})*(?:[.,]\d+)?$|^\d+(?:[.,]\d+)?$/;
// «120 500,00 руб.», «1,234.56», «(300)». Не число, значит null: гадать нельзя
export function numberOf(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = tidy(v).replace(/\s*(₽|руб(лей|ля|ль)?\.?|р\.|rub|[€$])$/i, "").replace(/^[€$₽]\s*/, "").replace(/[−–]/g, "-");
  const pct = /%$/.test(s);
  s = s.replace(/\s*%$/, "");
  const minus = /^-\s*/.test(s) || /^\(.*\)$/.test(s);
  s = s.replace(/^[-+]\s*/, "").replace(/^\((.*)\)$/, "$1");
  if (!NUM.test(s)) return null;
  const marks = s.replace(/[\d ']/g, "");
  let dot = marks.at(-1) ?? "";
  // «1.234.567» это разряды, «1,234.56» разряды и копейки, а одинокое «1,234» по-русски дробь
  if (marks.length > 1 && new Set(marks).size === 1) dot = "";
  const n = Number(s.replace(/[ '.,]/g, (x, i) => (x === dot && i === s.lastIndexOf(dot) ? "." : "")));
  return Number.isFinite(n) ? Number(((minus ? -n : n) / (pct ? 100 : 1)).toPrecision(15)) : null;
}

// ---------- даты ----------
const MONTHS = ["январ", "феврал", "март", "апрел", "ма[йя]", "июн", "июл", "август", "сентябр", "октябр", "ноябр", "декабр"];
export const MONTH = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const two = (n) => String(n).padStart(2, "0");
// Любая дата превращается в «2026-12-23», со временем в «2026-12-23T10:30»
export function dateOf(v) {
  if (v instanceof Date) return Number.isNaN(+v) ? null : `${v.getFullYear()}-${two(v.getMonth() + 1)}-${two(v.getDate())}`;
  const s = tidy(v).replace(/\s*(г\.?|года?)$/i, "");
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?Z?)?$/);
  if (!m) {
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:,? (\d{1,2}):(\d{2})(?::\d{2})?)?$/);
    if (m) m = [m[0], m[3].length === 2 ? `20${m[3]}` : m[3], m[2], m[1], m[4], m[5]];
  }
  if (!m) {
    const w = s.toLowerCase().match(/^[«"]?(\d{1,2})[»"]? ([а-я]+) (\d{4})$/);
    const k = w ? MONTHS.findIndex((x) => new RegExp(`^${x}`).test(w[2])) : -1;
    if (k >= 0) m = [s, w[3], k + 1, w[1]];
  }
  if (!m) return null;
  const [y, mo, d] = [m[1], m[2], m[3]].map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${two(mo)}-${two(d)}${m[4] !== undefined && !(m[4] === "00" && m[5] === "00") ? `T${two(m[4])}:${m[5]}` : ""}`;
}
const SHIFT1904 = 1462;
export function serialOf(iso, date1904 = false) {
  const [y, m, d, h = 0, n = 0] = iso.match(/\d+/g).map(Number);
  return toSerial(y, m, d) + (h * 60 + n) / 1440 - (date1904 ? SHIFT1904 : 0);
}
export function isoOf(serial, date1904 = false) {
  const s = toDate(serial + (date1904 ? SHIFT1904 : 0)).toISOString();
  return s.slice(11, 16) === "00:00" ? s.slice(0, 10) : s.slice(0, 16);
}
export const ruDate = (iso) => `${iso.slice(0, 10).split("-").reverse().join(".")}${iso.length > 10 ? ` ${iso.slice(11)}` : ""}`;

const bareFormat = (f) => String(f).replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
export const isDateFormat = (f) => /[dy]|m{3}/i.test(bareFormat(f));
export const isPctFormat = (f) => bareFormat(f).includes("%");
// Ячейка -> { kind: "число" | "дата" | "текст" | "пусто", v }
export function cellValue(cell, date1904 = false) {
  const v = cell?.v;
  if (isBlank(v)) return { kind: "пусто", v: null };
  if (typeof v === "number") return isDateFormat(cell.fmt) ? { kind: "дата", v: isoOf(v, date1904) } : { kind: "число", v };
  if (typeof v === "boolean") return { kind: "текст", v: v ? "да" : "нет" };
  if (v.err) return { kind: "текст", v: v.err };
  return { kind: "текст", v: String(v) };
}
export function shown(v) {
  if (isBlank(v)) return "";
  if (typeof v === "number") {
    const [a, b] = String(Number(Math.abs(v).toFixed(6))).split(".");
    return `${v < 0 ? "-" : ""}${a.replace(/\B(?=(\d{3})+$)/g, " ")}${b ? `,${b.length === 1 ? `${b}0` : b}` : ""}`;
  }
  const d = /^\d{4}-\d\d-\d\d/.test(v) && dateOf(v);
  return d ? ruDate(d) : tidy(v);
}

// ---------- названия колонок ----------
export const plain = (s) => tidy(s).toLowerCase().replaceAll("ё", "е").replace(/№/g, " номер ").replace(/[^\p{L}\d%]+/gu, " ").trim();
// «Сумма, руб.» и «Сумма (с НДС)»: уточнение после запятой или в скобках
export const stem = (s) => plain(String(s ?? "").replace(/\(.*?\)|,.*$|:\s*$/gs, " "));
export const isOrdinal = (s) => /^(номер|номер п п|п п|н п п|n|n п п)$/.test(plain(s)) && !/^номер$/i.test(tidy(s));
// Номера, которые похожи на числа, но числами не являются: у ИНН нельзя терять ноль впереди
export const isCode = (s) => /(^| )(инн|кпп|бик|огрн|огрнип|снилс|окпо|окато|октмо|кбк|уин|тел|телефон|счет|р с|к с|артикул|код|номер|договор|паспорт|индекс|штрихкод|vin)( |$)/.test(plain(s)) && !/(^| )(сумма|цена|стоимость|количество|кол во|итого|дата)( |$)/.test(plain(s));

// ---------- одно и то же ли это ----------
const LOOK = { а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x" };
const FORMS = [
  [/общество с ограниченной ответственностью/g, "ооо"], [/публичное акционерное общество/g, "пао"], [/закрытое акционерное общество/g, "зао"],
  [/открытое акционерное общество/g, "оао"], [/акционерное общество/g, "ао"], [/индивидуальный предприниматель/g, "ип"],
];
const FORM = /(?<![\p{L}\d])(ооо|пао|зао|оао|ао|ип)(?![\p{L}\d])/u;
// Вид, в котором сравниваются тексты: кавычки, регистр, пробелы и место «ООО» значения не имеют
export function textKey(v) {
  let s = tidy(v).toLowerCase().replaceAll("ё", "е").replace(/[«»"„“”'`]/g, " ");
  for (const [re, to] of FORMS) s = s.replace(re, to);
  if (FORM.test(s)) {
    const form = s.match(FORM)[1];
    return `${form} ${s.replace(FORM, " ").replace(/[\s,]+/g, " ").trim()}`;
  }
  s = tidy(s.replace(/^(№|n(?=[\s\d])|no\.?(?=[\s\d]))\s*/, "")).replace(/\s*([-–—/\\])\s*/g, (_, x) => (/[–—]/.test(x) ? "-" : x));
  // «А-12» русской и латинской буквой выглядит одинаково
  return s.replace(/\S*\d\S*/g, (w) => w.replace(/[а-я]/g, (c) => LOOK[c] ?? c));
}
// Ключ строки: 0045, «45» и 45 одно и то же, 12.01.2026 и 2026-01-12 тоже
export function keyPart(v) {
  if (isBlank(v)) return "";
  if (typeof v === "number") return String(v);
  const d = dateOf(v);
  if (d) return d.slice(0, 10);
  const t = textKey(v);
  if (/^\d+$/.test(t)) return t.replace(/^0+(?=\d)/, "");
  const n = numberOf(v);
  return n !== null ? String(n) : t;
}
export function sameValue(a, b, within = 0.005) {
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  const [x, y] = [numberOf(a), numberOf(b)];
  if (x !== null && y !== null) return Math.abs(x - y) <= within + 1e-9;
  return keyPart(a) === keyPart(b);
}
export const listed = (names) => names.map((n) => `«${n}»`).join(", ");
