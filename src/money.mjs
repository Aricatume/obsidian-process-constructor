// Деньги в целых копейках и НДС. Дробных чисел в расчётах нет, поэтому копейки не теряются.
import { bad, good } from "./numbers.mjs";
import { moneyWords, readNumber } from "./words.mjs";

const SPACE = "[ \\u00a0\\u2009\\u202f'’]";
const NUMBER = new RegExp(`(?:(?<!\\d)\\d{1,3}(?:${SPACE}\\d{3}(?!\\d))+|\\d+)(?:[.,]\\d+)*`, "g");
const FOREIGN = /[$€£¥₸₴]|(?<!\p{L})(доллар|евро(?!\p{L})|юан|тенге|USD|EUR|CNY|KZT)/iu;
const TIMES = { тыс: 3, млн: 6, миллион: 6, млрд: 9, миллиард: 9 };
const LIMIT = 1e15; // десять триллионов рублей: дальше копейки уже не точны

export const rub = (k) => `${k < 0 ? "-" : ""}${String(Math.floor(Math.abs(k) / 100)).replace(/\B(?=(\d{3})+$)/g, " ")},${String(Math.abs(k) % 100).padStart(2, "0")} руб.`;

// «1 234,5» → [«1234», «5»]. Точку и запятую разбирает по смыслу. Не ясно: строка с причиной.
function split(s) {
  s = s.replace(new RegExp(SPACE, "g"), "");
  const marks = s.match(/[.,]/g) ?? [];
  if (!marks.length) return [s, ""];
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  const tail = s.slice(last + 1);
  const mark = s[last];
  const groups = (x, m) => new RegExp(`^\\d{1,3}(\\${m}\\d{3})+$`).test(x);
  if (new Set(marks).size === 2) {
    const other = mark === "." ? "," : ".";
    const head = s.slice(0, last);
    return groups(head, other) ? [head.replaceAll(other, ""), tail] : "Точки и запятые стоят так, что сумму не понять";
  }
  if (marks.length > 1) return groups(s, mark) ? [s.replaceAll(mark, ""), ""] : "Точки и запятые стоят так, что сумму не понять";
  return [s.slice(0, last), tail];
}

// Сумма в рублях → копейки. Понимает «1 234,56 руб.», «1234-56», «500 руб. 05 коп.», «1,5 млн», «100 000 (сто тысяч) рублей»
export function money(text) {
  if (typeof text === "number") {
    const k = Math.round(text * 100);
    if (!Number.isFinite(text) || Math.abs(k) > LIMIT) return bad("Сумма слишком большая или это не число");
    return Math.abs(text * 100 - k) > 1e-3 ? bad("В сумме есть доли копейки. Округлите её до копеек") : good(k || 0);
  }
  const raw = String(text ?? "").normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
  if (!raw) return bad("Сумма не указана");
  if (FOREIGN.test(raw)) return bad("Сумма не в рублях. Здесь проверяются только рубли");
  const words = [...raw.matchAll(/\(([^()]*[а-яё][^()]*)\)/giu)].map((m) => m[1]);
  let s = raw.replace(/\([^()]*[а-яё][^()]*\)/giu, " ");
  if (s.includes("%")) return bad("Это проценты, а не сумма");
  if (/\d[oоз]\d|\d[a-oq-zоз](?!\p{L})|(?<!\p{L})[oоз]\d/iu.test(s)) return bad("Внутри суммы есть буква. Проверьте цифры");
  // Копейки отдельно: «руб. 05 коп.» или банковское «1234-56», «1234=»
  let cents = null;
  const own = (re) => { s = s.replace(re, (_, a, b) => { cents = b; return a; }); };
  own(/((?:руб\p{L}*|р|₽)\.?,?\s*)(\d{1,2})\s*(?:коп\p{L}*|к)\.?(?!\p{L})/iu);
  if (cents === null) own(/(\d)[-=](\d{2})\s*$/u);
  s = s.replace(/(\d)=(?!\d)/, "$1");
  const found = s.match(NUMBER) ?? [];
  if (!found.length) {
    const kop = /^\D*$/.test(s) && readNumber(raw.replace(/\s*(?:руб|₽).*$/iu, ""));
    return typeof kop === "number" && !/\d/.test(raw) && !/коп/i.test(raw) ? finish(kop * 100, []) : bad("Не вижу здесь суммы цифрами");
  }
  if (found.length > 1) return bad("Здесь несколько чисел. Оставьте одну сумму");
  if (/^\D*\d[\d\s.,]*\s*коп/iu.test(s)) return /^\d+$/.test(found[0]) ? finish(Number(found[0]), []) : bad("Копейки бывают только целыми");
  const parts = split(found[0]);
  if (typeof parts === "string") return bad(parts);
  let [whole, frac] = parts;
  const times = Object.entries(TIMES).find(([w]) => new RegExp(`\\d\\s*${w}`, "iu").test(s))?.[1] ?? 0;
  if (times) {
    if (cents !== null || frac.length > times + 2) return bad("Сумму не понять. Напишите её полностью, цифрами");
    whole += frac.slice(0, times).padEnd(times, "0");
    frac = frac.slice(times);
  } else if (frac.length === 3 && !/^0/.test(whole) && whole.length <= 3) return bad(`Непонятно, что значит «${found[0]}»: тысячи или копейки. Напишите без точки и запятой или с двумя знаками копеек`);
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) return bad("В сумме есть доли копейки. Округлите её до копеек");
  if (cents !== null && frac) return bad("Копейки указаны дважды");
  const value = Number(BigInt(whole) * 100n) + Number((cents ?? frac.slice(0, 2)).padEnd(cents === null ? 2 : 0, "0") || 0);
  return finish(/(^|[\s:])-\s*\d/.test(s) ? -value : value, words, times);
}

function finish(value, words, times = 0) {
  if (Math.abs(value) > LIMIT) return bad("Сумма слишком большая. Проверьте, не слиплись ли два числа");
  for (const w of words) {
    const said = readNumber(w.replace(/\s*(?:российск\p{L}*\s*)?(?:руб|₽|\d).*$/iu, ""));
    if (said === null) {
      if (/тысяч|миллион|миллиард|десят|дцат|сот|ст[оа](?!\p{L})/iu.test(w) && !/ндс|\d/i.test(w)) return good(value, "Сумму прописью прочитать не удалось, сверьте её с цифрами");
      continue; // в скобках не сумма, а пояснение
    }
    const whole = Math.floor(Math.abs(value) / 100);
    if (said !== whole && said * 10 ** times !== whole) return bad(`Цифрами и прописью разные суммы: ${rub(value)} и ${rub(said * 100)}`);
  }
  return good(value || 0);
}

// Сумма прописью из любого вида, который понимает money()
export function words(text, options) {
  const m = money(text);
  if (!m.ok) return m;
  try {
    return good(moneyWords(m.value, options));
  } catch (e) {
    return bad(e.message);
  }
}

// ---------- НДС ----------
// Ставки и с какого по какое число они действуют. Новая ставка: добавить строку. Сверено 2026-12-23.
export const RATES = [
  { rate: 22, from: "2026-01-01" },
  { rate: 20, from: "2019-01-01", to: "2025-12-31" },
  { rate: 18, from: "2004-01-01", to: "2018-12-31" },
  { rate: 10 },
  { rate: 7, from: "2025-01-01" },
  { rate: 5, from: "2025-01-01" },
  { rate: 0 },
];
// Ставки, которые пишут долей от суммы с налогом
const SHARE = { "18.03": 22, "16.67": 20, "15.25": 18 };

const div = (a, b, c) => {
  const n = BigInt(a) * BigInt(b);
  const half = BigInt(c) / 2n;
  return Number((n < 0n ? n - half : n + half) / BigInt(c));
};
export const vatOf = (net, rate) => div(net, rate, 100);
export const vatInside = (total, rate) => div(total, rate, 100 + rate);

// null: не указана, «без»: без НДС, иначе число
function rateOf(text) {
  if (text === null || text === undefined || String(text).trim() === "") return null;
  const s = String(text).toLowerCase().replace(",", ".");
  if (/без|не\s+облаг|освобожд/.test(s)) return "без";
  const share = s.match(/(\d+)\s*\/\s*(\d+)/);
  if (share) return Number(share[2]) === 100 + Number(share[1]) ? Number(share[1]) : NaN;
  const n = s.match(/\d+(?:\.\d+)?/)?.[0];
  return n === undefined ? NaN : SHARE[n] ?? Number(n);
}

function dayOf(text) {
  const s = String(text ?? "").trim();
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}
const human = (d) => d.split("-").reverse().join(".");

// vat({ net: без НДС, vat: НДС, total: итого, rate: ставка, date: дата документа, rows: сколько строк в счёте })
// Чего нет, то считает сам. value: { net, vat, total, rate }, деньги в копейках.
export function vat({ net, vat: tax, total, rate, date, rows = 1 } = {}) {
  const notes = [];
  const r = rateOf(rate);
  const known = RATES.map((x) => x.rate);
  if (r !== null && r !== "без" && !known.includes(r)) return bad(`Ставки НДС «${rate}» нет. Бывают: ${known.map((x) => `${x} %`).join(", ")}`);
  const got = {};
  for (const [id, name, v] of [["net", "без НДС", net], ["vat", "НДС", tax], ["total", "итого", total]]) {
    if (v === null || v === undefined || String(v).trim() === "") continue;
    if (id === "vat" && typeof v === "string" && /без\s+ндс|не\s+облаг/i.test(v)) { got.vat = 0; continue; }
    const m = money(v);
    if (!m.ok) return bad(`Сумма «${name}»: ${m.why[0].toLowerCase()}${m.why.slice(1)}`);
    if (m.note) notes.push(`Сумма «${name}»: ${m.note[0].toLowerCase()}${m.note.slice(1)}`);
    got[id] = m.value;
  }
  const has = (id) => id in got;
  if (!has("net") && !has("total")) return bad("Не хватает суммы: нужна сумма без НДС или итог");
  const pct = r === "без" ? 0 : r;
  if (r === "без" && got.vat) return bad(`Указано «без НДС», но налог ${rub(got.vat)}`);

  if (!has("vat")) {
    if (has("net") && has("total")) got.vat = got.total - got.net;
    else if (pct === null) return bad("Не хватает суммы НДС или ставки");
    else got.vat = has("net") ? vatOf(got.net, pct) : vatInside(got.total, pct);
    notes.push(`НДС посчитан: ${rub(got.vat)}`);
  }
  if (!has("net")) { got.net = got.total - got.vat; notes.push(`Сумма без НДС посчитана: ${rub(got.net)}`); }
  if (!has("total")) { got.total = got.net + got.vat; notes.push(`Итог посчитан: ${rub(got.total)}`); }

  const gap = got.net + got.vat - got.total;
  if (gap) return bad(`Не сходится: ${rub(got.net)} + ${rub(got.vat)} = ${rub(got.net + got.vat)}, а в итоге ${rub(got.total)} Разница ${rub(Math.abs(gap))}`);
  if (got.vat && Math.sign(got.vat) !== Math.sign(got.net)) return bad("У НДС и суммы без НДС разные знаки");

  // Налог по строкам округляют отдельно, поэтому каждая строка может дать копейку
  const near = (x) => Math.abs(vatOf(got.net, x) - got.vat);
  const room = Math.max(1, Math.floor(Number(rows)) || 1);
  let used = pct;
  if (pct !== null) {
    if (near(pct) > room) return bad(`НДС не сходится со ставкой ${pct} %: должно быть ${rub(vatOf(got.net, pct))}, а указано ${rub(got.vat)}`);
  } else {
    const fit = known.filter((x) => near(x) <= room);
    used = fit.length === 1 ? fit[0] : null;
    if (used === null) notes.push(fit.length ? "Сумма слишком мала, ставку по ней не определить" : "Ни одна ставка НДС не подходит. Так бывает, если в счёте товары с разными ставками. Проверьте");
  }
  const day = dayOf(date);
  const row = r !== "без" && used !== null && day && RATES.find((x) => x.rate === used);
  if (row && row.from > day) notes.push(`Ставка ${used} % действует с ${human(row.from)}, а документ от ${human(day)}. Проверьте`);
  if (row && row.to < day) notes.push(`Ставка ${used} % действовала до ${human(row.to)}, а документ от ${human(day)}. Важна дата отгрузки. Проверьте`);
  return { ok: true, value: { net: got.net, vat: got.vat, total: got.total, rate: r === "без" ? "без НДС" : used }, why: "", note: notes.map((n) => n.replace(/\.$/, "")).join(". ") };
}
