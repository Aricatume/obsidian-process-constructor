// Считает только код. Модель выписывает числа из текста и формулу, здесь формула проверяется и вычисляется.
// Числа, проценты, даты, часы: «25000 * 11 + 28000», «480000 - 10%», «дней(12.03.2026; 30.06.2026)», «31.12.2026 + 10».
import { digits } from "./table.mjs";

const NUM = /^\d+(?:[ \u00a0]\d{3}(?!\d))*(?:[.,]\d+)?/;
const DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)|^(\d{4})-(\d{2})-(\d{2})(?!\d)/;
const TIME = /^(\d{1,2}):(\d{2})(?!\d)/;
const DAY = 864e5;
const plainNum = (s) => Number(s.replace(/[ \u00a0]/g, "").replace(",", "."));
const fix = (n) => Number(n.toPrecision(12));
const two = (n) => String(n).padStart(2, "0");
const dayOf = (d, m, y) => {
  const t = Date.UTC(y, m - 1, d);
  const x = new Date(t);
  if (x.getUTCDate() !== Number(d) || x.getUTCMonth() !== m - 1) throw new Error(`даты ${two(d)}.${two(m)}.${y} не бывает`);
  return { t: "дата", v: t / DAY };
};
// pct: значение в процентах; plain: процент так и написан, «10%», а не получен делением
const num = (v, pct = false, plain = false) => ({ t: "число", v: fix(v), pct, plain });
const wrong = (what) => new Error(`не понимаю формулу: ${what}`);

export const FUNCS = {
  сумма: (l) => num(l.reduce((n, x) => n + x.v, 0)),
  среднее: (l) => num(l.reduce((n, x) => n + x.v, 0) / l.length),
  наибольшее: (l) => l.reduce((a, b) => (b.v > a.v ? b : a)),
  наименьшее: (l) => l.reduce((a, b) => (b.v < a.v ? b : a)),
  сколько: (l) => num(l.length),
  дней: (l) => {
    if (l.length !== 2 || l.some((x) => x.t !== "дата")) throw wrong("«дней» берёт две даты");
    return as(num(Math.abs(l[1].v - l[0].v)), byName("дни"));
  },
  прирост: (l) => {
    if (l.length !== 2 || l.some((x) => x.t !== "число")) throw wrong("«прирост» берёт два числа: было и стало");
    if (!l[0].v) throw new Error("деление на ноль");
    return num((l[1].v - l[0].v) / l[0].v, true);
  },
  // С 1 января по 30 сентября это девять месяцев: последний день тоже считаем
  месяцев: (l) => {
    if (l.length !== 2 || l.some((x) => x.t !== "дата")) throw wrong("«месяцев» берёт две даты");
    const [a, b] = l.map((x) => x.v).sort((x, y) => x - y);
    const [p, q] = [new Date(a * DAY), new Date((b + 1) * DAY)];
    const n = (q.getUTCFullYear() - p.getUTCFullYear()) * 12 + q.getUTCMonth() - p.getUTCMonth();
    return as(num(Math.max(0, q.getUTCDate() >= p.getUTCDate() ? n : n - 1)), byName("месяцы"));
  },
  месяцы: (l) => {
    if (l.length !== 2 || l[0].t !== "дата" || l[1].t !== "число") throw wrong("«месяцы» берёт дату и число месяцев");
    if (l[1].u && l[1].u.kind !== "месяцы") throw wrong("«месяцы» берёт дату и число месяцев");
    const more = into(l[1], byName("месяцы"));
    const x = new Date(l[0].v * DAY);
    const [y, m, d] = [x.getUTCFullYear(), x.getUTCMonth() + more, x.getUTCDate()];
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // 31 января и месяц это 28 февраля
    return { t: "дата", v: Date.UTC(y, m, Math.min(d, last)) / DAY };
  },
};
// ---------- единицы ----------
// Единица у числа не украшение: «+ 18 месяцев» это не 18 дней, а «10 часов + 30 минут» не 40.
// Одинаковое приводим к первой единице, разное не складываем, незнакомое слово рядом с числом это ошибка.
const unit = (re, kind, size, name) => ({ re: new RegExp(`^(?:${re})$`, "iu"), kind, size, name });
const UNITS = [
  unit("сек|секунд[аыу]?", "время", 1 / 60, "секунды"), unit("мин|минут[аыу]?", "время", 1, "минуты"), unit("ч|час(?:а|ов|ы|у)?", "время", 60, "часы"),
  unit("дн|дня|дней|день|дни|сут|сутки|суток", "время", 1440, "дни"), unit("нед|недел(?:я|и|ю|ь|ям)", "время", 10080, "недели"),
  unit("мес|месяц(?:а|ев|ы|у)?", "месяцы", 1, "месяцы"), unit("год(?:а|ы|у|ов)?|лет", "месяцы", 12, "годы"),
  unit("коп|копе(?:ек|йка|йки|йку)", "рубли", 0.01, "копейки"), unit("₽|р|руб|рубл(?:ь|я|ей|и|ю)", "рубли", 1, "рубли"),
  unit("\\$|доллар(?:а|ов|ы)?", "доллары", 1, "доллары"), unit("€|евро", "евро", 1, "евро"),
  unit("г|гр|грамм(?:а|ов|ы)?", "вес", 1, "граммы"), unit("кг|килограмм(?:а|ов|ы)?", "вес", 1000, "килограммы"), unit("т|тонн[аыу]?", "вес", 1e6, "тонны"),
  unit("мм|миллиметр(?:а|ов|ы)?", "длина", 0.001, "миллиметры"), unit("см|сантиметр(?:а|ов|ы)?", "длина", 0.01, "сантиметры"), unit("м|метр(?:а|ов|ы)?", "длина", 1, "метры"), unit("км|километр(?:а|ов|ы)?", "длина", 1000, "километры"),
  unit("м[²2]|кв\\.?\\s*м", "площадь", 1, "квадратные метры"), unit("мл", "объём", 0.001, "миллилитры"), unit("л|литр(?:а|ов|ы)?", "объём", 1, "литры"),
  unit("шт|штук[аиу]?", "штуки", 1, "штуки"), unit("чел|человека?", "люди", 1, "люди"), unit("раза?", "разы", 1, "разы"),
];
export const unitOf = (word) => UNITS.find((u) => u.re.test(String(word ?? "").trim().replace(/\.$/, "")));
const byName = (name) => UNITS.find((u) => u.name === name);
const WORD = /^(?:[₽$€]|м[²2](?!\d)|кв\.?\s*м(?!\p{L})|\p{L}+)\.?/iu;
const BIG = [[/^тыс(?:\.|яч[аиу]?)?$/i, 1e3], [/^(?:млн|миллион(?:а|ов)?)\.?$/i, 1e6], [/^(?:млрд|миллиард(?:а|ов)?)\.?$/i, 1e9]];
const as = (x, u) => (u ? { ...x, u } : x);
// Сколько это в другой единице того же рода
const into = (x, u) => (!x.u || !u || x.u === u ? x.v : fix((x.v * x.u.size) / u.size));
const may = (x) => (x.u ? [x.u] : x.or ?? []);
const together = (a, b) => {
  if (a.u && b.u) {
    if (a.u.kind === b.u.kind) return;
    throw new Error([a, b].every((x) => ["время", "месяцы"].includes(x.u.kind)) ? "в месяцах разное число дней. Прибавляй к дате по очереди: сначала месяцы, потом дни" : `это разное: ${a.u.name} и ${b.u.name}`);
  }
  // «2 часа * 60» это уже минуты, а «5 рублей * 100» всё ещё рубли. Что из двух, видно только по соседу.
  const [p, q] = [may(a), may(b)];
  if (!p.some((u) => q.includes(u)) && p.some((u) => q.some((v) => v.kind === u.kind))) throw new Error(`запиши всё в одних единицах, сейчас это ${p[0].name} и ${q[0].name}`);
};
const shift = (day, y, k) => {
  if (y.or?.length > 1) throw new Error(`непонятно, что прибавить к дате: ${y.or.map((u) => u.name).join(" или ")}`);
  const x = as(y, may(y)[0]);
  if (x.u?.kind === "месяцы") {
    const n = x.v * x.u.size * k;
    if (!Number.isInteger(fix(n))) throw new Error("к дате прибавляют целое число месяцев");
    return FUNCS.месяцы([day, num(fix(n))]);
  }
  if (x.u && x.u.kind !== "время") throw new Error(`к дате нельзя прибавить ${x.u.name}`);
  const n = into(x, byName("дни"));
  if (!Number.isInteger(n)) throw new Error("к дате прибавляют целое число дней");
  return { t: "дата", v: day.v + k * n };
};
const COMPARE = { ">": (a, b) => a > b, "<": (a, b) => a < b, ">=": (a, b) => a >= b, "<=": (a, b) => a <= b, "=": (a, b) => a === b };

function tokens(text) {
  const out = [];
  let s = text.trim().replace(/^=+\s*/, "");
  while ((s = s.replace(/^\s+/, ""))) {
    let m;
    const last = out.at(-1);
    if (last?.k === "число" && !last.v.u && (m = s.match(WORD)) && !/^\s*\(/.test(s.slice(m[0].length)) && !/^[xх]$/i.test(m[0])) {
      const big = BIG.find(([re]) => re.test(m[0]))?.[1];
      const u = unitOf(m[0]);
      if (!big && !u) throw wrong(`лишнее «${m[0]}»`);
      last.v = big ? num(last.v.v * big) : as(last.v, u);
      if (big) last.raw = String(last.v.v).replace(".", ",");
    } else if ((m = s.match(DATE))) out.push({ k: "дата", raw: m[0], v: m[1] ? dayOf(+m[1], +m[2], +m[3]) : dayOf(+m[6], +m[5], +m[4]) });
    else if ((m = s.match(TIME))) out.push({ k: "время", raw: m[0], v: { t: "время", v: +m[1] * 60 + +m[2] } });
    else if ((m = s.match(NUM))) out.push({ k: "число", raw: m[0], v: num(plainNum(m[0])) });
    else if ((m = s.match(/^(>=|<=|≥|≤|[-−–+*×·xх/÷:%();,<>=])/i))) out.push({ k: { "−": "-", "–": "-", "×": "*", "·": "*", x: "*", "х": "*", "÷": "/", ":": "/", "≥": ">=", "≤": "<=", ",": ";" }[m[0].toLowerCase()] ?? m[0], raw: m[0] });
    else if ((m = s.match(/^[«"“„]([^»"”“]*)[»"”“]/))) out.push({ k: "имя", raw: m[1].trim() });
    else if ((m = s.match(/^[\p{L}_]+/u))) out.push({ k: m[0].toLowerCase() in FUNCS ? "функция" : "слово", raw: m[0].toLowerCase() });
    else throw wrong(`лишнее «${s.slice(0, 15)}»`);
    s = s.slice(m[0].length);
  }
  return out;
}

// env: имя -> { t, v }. Имя, которого в env нет, годится только внутри «сколько».
export function compute(text, env = {}) {
  const all = tokens(text);
  const used = { nums: [], dates: [], times: [], names: [], bare: [], ops: 0 };
  let i = 0;
  const at = (k) => all[i]?.k === k;
  const take = (k) => (at(k) ? all[i++] : null);
  const math = (op, a, b) => {
    used.ops++;
    if (a.t === "слово" || b.t === "слово") throw wrong(`«${(a.t === "слово" ? a : b).v}» не число`);
    if (op === "+" || op === "-") {
      const k = op === "+" ? 1 : -1;
      if (b.pct && !a.pct && a.t === "число") {
        // «480000 - 10%» как на калькуляторе. А «стало - было / было * 100%» это забытые скобки, ответ был бы бессмыслицей
        if (!b.plain) throw wrong("не хватает скобок. На сколько процентов выросло: прирост(было; стало)");
        return as(num(a.v * (1 + k * b.v)), a.u);
      }
      if (a.t === "число" && b.t === "число") {
        together(a, b);
        const res = as(num(a.v + k * into(b, a.u), a.pct && b.pct), a.u ?? b.u);
        return res.u || !(a.or ?? b.or) ? res : { ...res, or: a.or ?? b.or };
      }
      if (a.t === "дата" && b.t === "дата" && k < 0) return as(num(a.v - b.v), byName("дни"));
      if ((a.t === "дата" && b.t === "число") || (a.t === "число" && b.t === "дата" && k > 0)) {
        const [day, more] = a.t === "дата" ? [a, b] : [b, a];
        if (!more.u) used.bare.push(more.v);
        return shift(day, more, k);
      }
      if (a.t === "время" && b.t === "время" && k < 0) return as(num((a.v - b.v + (a.v < b.v ? 1440 : 0)) / 60), byName("часы"));
      throw wrong(`${a.t} ${op} ${b.t}`);
    }
    if (a.t !== "число" || b.t !== "число") throw wrong(`${a.t} ${op} ${b.t}`);
    if (op === "/" && b.v === 0) throw new Error("деление на ноль");
    const res = num(op === "*" ? a.v * b.v : a.v / into(b, a.u?.kind === b.u?.kind ? a.u : null), op === "*" && [a, b].some((x) => x.pct && x.v === 1)); // «20 / 80 * 100%» это 25%
    if (a.u && b.u) return as(res, [a.u, ...(op === "*" ? [b.u] : [])].find((u) => u.kind === "рубли" && a.u.kind !== b.u.kind)); // «45 000 рублей * 12 месяцев» это рубли
    if (op === "/" && b.u) return res;
    const [x, k] = may(a).length ? [a, b.v] : [b, a.v];
    const next = may(x).flatMap((v) => UNITS.filter((u) => u.kind === v.kind && u !== v && Math.abs(u.size / v.size / (op === "*" ? 1 / k : k) - 1) < 1e-6));
    return may(x).length ? { ...res, or: [...new Set([...may(x), ...next])] } : res;
  };
  const one = () => {
    if (take("-")) {
      const x = one();
      if (x.t !== "число") throw wrong("минус перед датой");
      return as(num(-x.v, x.pct), x.u);
    }
    if (take("+")) return one();
    let x;
    if (take("(")) {
      x = sum();
      if (!take(")")) throw wrong("не закрыта скобка");
    } else if (at("функция")) {
      const f = all[i++].raw;
      if (!take("(")) throw wrong(`после «${f}» нужна скобка`);
      const list = [];
      while (!at(")") && i < all.length) {
        list.push(sum());
        if (!take(";") && !at(")")) throw wrong(`в «${f}» числа делит точка с запятой`);
      }
      if (!take(")")) throw wrong("не закрыта скобка");
      if (!list.length) throw wrong(`в «${f}» пусто`);
      if (f !== "сколько" && list.some((y) => y.t === "слово")) throw wrong(`«${list.find((y) => y.t === "слово").v}» не число`);
      if (f !== "дней" && f !== "месяцев" && f !== "месяцы" && f !== "сколько" && new Set(list.map((y) => y.t)).size > 1) throw wrong(`в «${f}» разное`);
      used.ops++;
      if (["сумма", "среднее", "наибольшее", "наименьшее", "прирост"].includes(f) && list[0].t === "число") {
        const { u } = list.find((y) => y.u) ?? {};
        for (const y of list) together({ t: "число", u }, y);
        list.forEach((y, n) => (list[n] = as(num(into(y, u), y.pct, y.plain), u)));
      }
      // «месяцы» и «месяцев» легко спутать, а по тому, что в скобках, видно, о чём речь
      const same = { месяцы: "месяцев", месяцев: "месяцы" }[f];
      const dates = list.filter((y) => y.t === "дата").length;
      x = FUNCS[same && list.length === 2 && dates === (f === "месяцы" ? 2 : 1) ? same : f](list);
      if (["сумма", "среднее"].includes(f)) x = as(x, list[0].u);
    } else if (at("имя")) {
      const { raw } = all[i++];
      if (raw in env) x = env[raw];
      else {
        used.names.push(raw);
        x = { t: "слово", v: raw };
      }
    } else if (at("число") || at("дата") || at("время")) {
      const y = all[i++];
      used[{ число: "nums", дата: "dates", время: "times" }[y.k]].push(y.raw);
      x = y.v;
    } else throw wrong(all[i] ? `лишнее «${all[i].raw}»` : "оборвана");
    if (take("%")) {
      if (x.t !== "число") throw wrong("процент не от числа");
      x = num(x.v / 100, true, true);
    }
    return x;
  };
  const term = () => {
    let x = one();
    while (at("*") || at("/")) x = math(all[i++].k, x, one());
    return x;
  };
  const sum = () => {
    let x = term();
    while (at("+") || at("-")) x = math(all[i++].k, x, term());
    return x;
  };
  const left = sum();
  let value = left;
  if (all[i] && all[i].k in COMPARE) {
    const { k } = all[i++];
    const right = sum();
    if (left.t !== right.t || left.t === "слово") throw wrong(`${left.t} ${k} ${right.t}`);
    used.ops++;
    if (left.t === "число") {
      together(left, right);
      right.v = into(right, left.u);
      if (left.u) right.u = left.u;
    }
    value = { t: "сравнение", v: COMPARE[k](left.v, right.v), left, right };
  }
  if (i < all.length) throw wrong(`лишнее «${all[i].raw}»`);
  if (value.t === "слово") throw wrong(`«${value.v}» не число`);
  if (value.t === "число" && !Number.isFinite(value.v)) throw wrong("получилось не число");
  return { value, used };
}

// ---------- как показать ----------
export function sayNum(n) {
  const r = Math.abs(n) >= 1 ? Math.round(n * 100) / 100 : Number(n.toPrecision(3));
  const [a, b] = String(Math.abs(r)).split(".");
  return `${r < 0 ? "-" : ""}${a.length > 4 ? a.replace(/\B(?=(\d{3})+$)/g, " ") : a}${b ? `,${b}` : ""}`;
}
export function sayValue(x) {
  if (x.t === "дата") {
    const d = new Date(x.v * DAY);
    return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
  }
  if (x.t === "время") return `${two(Math.floor(x.v / 60))}:${two(x.v % 60)}`;
  if (x.t !== "сравнение") return x.pct ? `${sayNum(x.v * 100)}%` : sayNum(x.v);
  const { left: a, right: b } = x;
  const [p, q] = [sayValue(a), sayValue(b)];
  if (a.v === b.v) return `${p} и ${q} одинаковы`;
  const more = a.v > b.v;
  if (a.t === "дата") return `${p} ${more ? "позже" : "раньше"} ${q} на ${Math.abs(a.v - b.v)} дн.`;
  if (a.t === "время") return `${p} ${more ? "позже" : "раньше"} ${q}`;
  return `${p} ${more ? "больше" : "меньше"}, чем ${q}, на ${sayValue({ ...a, v: fix(Math.abs(a.v - b.v)) })}`;
}
// Формула человеку: 25000 * 11 -> 25 000 × 11
// Сколько дней и месяцев код уже нашёл, поэтому вместо «месяцев(01.01.2026; 31.07.2026)» человек видит 7
export const sayFormula = (s) => s.replace(/(?:дней|месяцев|месяцы)\([^()]*\)/giu, (x) => {
  try {
    return sayValue(compute(x).value);
  } catch {
    return x;
  }
}).trim().replace(/^=+\s*/, "").replace(/\s*[*·]\s*/g, " × ").replace(/\s*[/÷]\s*/g, " : ").replace(/\s*([+<>])\s*/g, " $1 ").replace(/(?<![\d.,])\d{5,}(?![\d.])/g, (x) => sayNum(Number(x))).replace(/\s+/g, " ").trim();

// ---------- откуда взялись числа ----------
const norm = (s) => String(plainNum(s));
const MANY = [[/^\s*тыс/i, 1e3], [/^\s*(млн|миллион)/i, 1e6], [/^\s*(млрд|миллиард)/i, 1e9]];
export function inText(source) {
  const s = digits(source);
  const nums = new Set(/(?<!\p{L})(один|одн[аоу]|одного|одной|перв\p{L}+)(?!\p{L})/iu.test(source) ? ["1"] : []);
  for (const m of s.matchAll(/\d+(?:[ \u00a0]\d{3}(?!\d))*(?:[.,]\d+)?/g)) {
    nums.add(norm(m[0]));
    const k = MANY.find(([re]) => re.test(s.slice(m.index + m[0].length)))?.[1];
    if (k) nums.add(String(fix(plainNum(m[0]) * k)));
    // «12.03» и «2.3.1» это ещё и отдельные числа
    if (/[.,]/.test(m[0])) for (const x of m[0].split(/[.,]/)) nums.add(norm(x));
  }
  return nums;
}
// Сколько чего в чём знают все, в тексте этого не пишут
const KNOWN = { 12: "месяцев в году", 7: "дней в неделе", 24: "часа в сутках", 60: "минут в часе", 365: "дней в году", 100: "", 1000: "" };
const MONTHS = ["янв", "фев", "мар", "апр", "ма", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
export function strange(used, source) {
  const have = inText(source);
  const low = source.toLowerCase();
  const nums = used.nums.filter((x) => !have.has(norm(x)));
  const bad = nums.filter((x) => !(norm(x) in KNOWN));
  for (const raw of used.dates) {
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const [d, m, y] = iso ? [iso[3], iso[2], iso[1]] : raw.split(".");
    // «с октября» это с первого числа, «за 2026 год» это с 1 января по 31 декабря
    const last = new Date(Date.UTC(+y, +m, 0)).getUTCDate();
    const edge = +d === 1 || +d === last;
    // «с 1 октября цена другая»: по старой платят до 30 сентября, хотя сентябрь не назван
    const named = [+m, ...(+d === last && +m < 12 ? [+m + 1] : [])].some((k) => new RegExp(`(?<!\\p{L})${MONTHS[k - 1]}|(?<!\\d)${two(k)}\\.${y}`, "u").test(low));
    if (edge && low.includes(y) && (named || (+d === 1 && +m === 1) || (+d === 31 && +m === 12))) continue;
    const month = [new RegExp(`(?<!\\d)0?${+d}[./]0?${+m}(?!\\d)`), new RegExp(`(?<!\\d)0?${+d}[»"”]?\\s+${MONTHS[m - 1]}`), new RegExp(`(?<!\\d)${y}-${two(+m)}-${two(+d)}(?!\\d)`)].some((re) => re.test(low));
    if (!month) bad.push(raw);
  }
  for (const raw of used.times) if (!new RegExp(`(?<!\\d)0?${raw.replace(/^0/, "").replace(":", "[:.]")}(?!\\d)`).test(low)) bad.push(raw);
  return { bad: [...new Set(bad)], own: [...new Set(nums.filter((x) => KNOWN[norm(x)]).map((x) => `${x} ${KNOWN[norm(x)]}`))] };
}

// «14.03.2025 + 18», а в материале «18 месяцев»: единицу потеряли, получились бы дни
export function lostUnit(used, source) {
  for (const n of used.bare ?? []) {
    const near = [...digits(source).matchAll(new RegExp(`(?<![\\d.,])${n}\\s+(\\p{L}+)`, "gu"))].filter((m) => ["время", "месяцы"].includes(unitOf(m[1])?.kind));
    if (near.length && !near.some((m) => unitOf(m[1]).name === "дни")) return near[0][0];
  }
  return null;
}
// Ответ в той единице, которую назвали: 10,5 часа это 630 минут
export function inUnit(x, word) {
  const u = unitOf(word);
  return x.t === "число" && !x.pct && x.u && u && u !== x.u && u.kind === x.u.kind ? { ...x, v: into(x, u), u } : x;
}

// Значение из готового текста: «480 000 рублей», «12.03.2026», «до 31.12.2026». Если чисел несколько, решать не берёмся.
export function valueOf(text) {
  const s = digits(String(text)).trim();
  const dates = [...s.matchAll(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)|(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)];
  if (dates.length === 1 && !/\d/.test(s.replace(dates[0][0], ""))) return compute(dates[0][0]).value;
  const times = [...s.matchAll(/(?<![\d:])\d{1,2}:\d{2}(?![\d:])/g)];
  if (times.length === 1 && !/\d/.test(s.replace(times[0][0], ""))) return compute(times[0][0]).value;
  const all = [...s.matchAll(/(?<![\p{L}\d])[-−]?\d+(?:[ \u00a0]\d{3}(?!\d))*(?:[.,]\d+)?/gu)];
  if (all.length !== 1) return null;
  const tail = s.slice(all[0].index + all[0][0].length);
  const k = MANY.find(([re]) => re.test(tail))?.[1] ?? 1;
  const n = plainNum(all[0][0].replace("−", "-")) * k;
  return /^\s*(%|процент)/i.test(tail) ? num(n / 100, true) : num(n);
}

// ---------- столбцы таблицы ----------
// «сумму «цена» × «количество» по каждому «клиент»», «среднее «цена»», «сколько всего по каждому «товар»»
const ACTS = [["сумму", /^(сумм|итог|сложи)/i], ["среднее", /^средн/i], ["наибольшее", /^(наибольш|максим)/i], ["наименьшее", /^(наименьш|миним)/i], ["сколько всего", /^сколько/i]];
export function columnsAsk(text) {
  // «Сумма по «цена»» и «сумма колонки «цена»» это то же, что «сумма «цена»»
  const m = String(text ?? "").trim().replace(/^([\p{L}]+(?:\s+всего)?)\s+(?:(?:по|в)\s+)?(?:(?:колонк|столбц)\p{L}*\s+)?(?=[«"])/iu, "$1 ").match(/^([\p{L}]+(?:\s+всего)?)\s*(.*?)(?:\s*по\s+кажд(?:ому|ой|ым)\s+[«"]([^»"]+)[»"])?$/iu);
  const act = m && ACTS.find(([, re]) => re.test(m[1]))?.[0];
  if (!act || (m[2] && !/^[«"(]/.test(m[2])) || (!m[2] && !m[3]) || (act === "сколько всего" ? m[2] : !m[2])) return null;
  return { act, expr: m[2], by: m[3]?.trim() ?? null };
}
export const namesIn = (expr) => [...expr.matchAll(/[«"]([^»"]+)[»"]/g)].map((m) => m[1].trim());
const RUN = { "сумму": FUNCS.сумма, среднее: FUNCS.среднее, наибольшее: FUNCS.наибольшее, наименьшее: FUNCS.наименьшее };
export function countRows(rows, { act, expr, by }) {
  const lost = [];
  const one = (list) => {
    if (act === "сколько всего") return sayNum(list.length);
    const got = [];
    for (const r of list) {
      const names = namesIn(expr);
      const env = Object.fromEntries(names.map((n) => [n, valueOf(r[n] ?? "")]));
      if (names.some((n) => !env[n])) lost.push(r);
      else got.push(compute(expr, env).value);
    }
    // Копейки пишем как в столбце: 1 200,50, а не 1 200,5
    const cents = list.some((r) => namesIn(expr).some((n) => /[.,]\d\d(?!\d)/.test(r[n] ?? "")));
    return got.length ? sayValue(RUN[act](got)).replace(/,(\d)(?!\d)/, cents ? ",$10" : ",$1") : "";
  };
  if (!by) return { list: false, items: [one(rows)], lost };
  const groups = new Map();
  for (const r of rows) {
    const key = String(r[by] ?? "").trim() || "не указано";
    const same = [...groups.keys()].find((k) => k.toLowerCase() === key.toLowerCase()) ?? key;
    groups.set(same, [...(groups.get(same) ?? []), r]);
  }
  return { list: true, items: [...groups].map(([k, l]) => `${k}: ${one(l)}`), lost };
}

// ---------- что действует во время, о котором спросили ----------
// «С 1 января 42 000, с 1 августа 47 000», а вопрос про сентябрь: нужную строку находит код, а не модель.
const NAMES = ["январ", "феврал", "март", "апрел", "ма[йяе]", "июн", "июл", "август", "сентябр", "октябр", "ноябр", "декабр"];
const SINCE = new RegExp(`(?<!\\p{L})(?:с|со|начиная с|от)\\s+(?:(\\d{1,2})\\s+(${NAMES.join("|")})\\p{L}*(?:\\s+(\\d{4}))?|(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}))`, "iu");
export function validAt(text, asked) {
  const m = asked.match(new RegExp(`(?<!\\p{L})(${NAMES.join("|")})\\p{L}{0,3}(?!\\p{L})(?:\\s+(\\d{4}))?`, "iu"));
  if (!m || (asked.match(new RegExp(`(?<!\\p{L})(${NAMES.join("|")})\\p{L}{0,3}(?!\\p{L})`, "giu")) ?? []).length > 1) return null;
  const monthOf = (w) => NAMES.findIndex((n) => new RegExp(`^${n}`, "iu").test(w));
  const rows = text.split(/(?<=[.;!?])\s+|\n/).flatMap((line) => {
    const d = line.match(SINCE);
    if (!d || !/\d/.test(line.replace(d[0], "").replace(/\d{4}\s*(?:год|г\.)/g, ""))) return [];
    const [month, year] = d[2] ? [monthOf(d[2]), Number(d[3] ?? 0)] : [Number(d[5]) - 1, Number(d[6])];
    return [{ line: line.trim(), month, year }];
  });
  const years = rows.map((x) => x.year).filter(Boolean);
  if (rows.length < 2) return null;
  const last = Math.max(0, ...years);
  const at = Number(m[2] ?? last) * 12 + monthOf(m[1]);
  const fit = rows.filter((x) => (x.year || last) * 12 + x.month <= at).sort((a, b) => (b.year || last) * 12 + b.month - (a.year || last) * 12 - a.month);
  return fit.length && rows.length > 1 ? { when: m[0].trim(), line: fit[0].line } : null;
}

// «Сколько потратили», «сколько заплатит», «сколько куплено»: спрашивают про сумму, предмета в вопросе нет.
const VERB = /(?:л|ла|ло|ли|ть|ти|чь|ет|ёт|ит|ут|ют|ат|ят|ем|ём|им|ешь|ёшь|ишь|ете|ите|но|на|ны|ся|сь|ую|аю|яю)$/;
const LIKE_VERB = /^(?:монет|ракет|конфет|котлет|газет|анкет|смет|кассет|таблет|цитат|палат|плит|орбит|минут|писем|схем|проблем|систем|школ|кресел|стрел|сёл|чисел)$/;
// «Сколько человек» и формула «2 + 1 + 3» из чайников: складывали не то. Слово из вопроса должно стоять хотя бы у одного числа.
export function wrongThings(formula, asked, source) {
  if (!/^\s*\d+(?:\s*[+-]\s*\d+)+\s*$/.test(formula)) return null;
  const noun = asked.match(/сколько\s+(?:всего\s+|же\s+|разных\s+)?(\p{L}{4,})/iu)?.[1].toLowerCase();
  if (!noun || (VERB.test(noun) && !LIKE_VERB.test(noun)) || /^(?:всего|денег|стоит|стоил|времен|останет|остал|получ|потрач|часов|минут|дней|месяц|нужно|надо|будет)/.test(noun)) return null;
  return new RegExp(`\\d\\s+(?:\\p{L}+\\s+)?${noun.slice(0, 4)}`, "iu").test(source) ? null : noun;
}

// Всё сложили подряд, а часть вернули или отменили. Показываем модели это самое место.
export function leftOut(formula, source) {
  if ((formula.match(/\+/g) ?? []).length < 1 || /[-−]/.test(formula)) return null;
  return source.split(/[,;.!?\n]+/).map((x) => x.trim()).find((x) => /(?<!\p{L})(?:верну(?:л|в)|возвра[тщ]|отмен(?:ил|ен|ён)|отказал)/iu.test(x) && !/(?<!\p{L})не\s/iu.test(x)) ?? null;
}

// Спросили про Анну, а в формулу попало число Олега. Имена это слова с большой буквы внутри предложения.
export function wrongPerson(formula, asked, source) {
  const inside = (t) => [...t.matchAll(/(?<=[\p{L}\d,»)]\s)[А-ЯЁ][а-яё]{2,}/gu)].map((m) => m[0]);
  const stem = (w) => w.slice(0, Math.max(3, w.length - 1));
  const who = inside(` ${asked}`.replace(/^ /, "а ")).find((w) => new RegExp(`(?<!\\p{L})${stem(w)}`, "u").test(source));
  if (!who) return null;
  const mine = new RegExp(`(?<!\\p{L})${stem(who)}`, "u");
  const names = [...new Set(inside(source))].filter((w) => !mine.test(w));
  const parts = source.split(/[,;.!?\n]+/).map((x) => x.trim()).filter(Boolean);
  for (const n of formula.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    const at = parts.filter((x) => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(x));
    // Чужим число считаем, только когда люди перечислены рядом: «Анна берёт 3 задачи, Олег 5»
    const near = source.split(/(?<=[.!?])\s+|\n/).some((x) => mine.test(x) && at.some((y) => x.includes(y)));
    const other = near && at.every((x) => !mine.test(x) && names.some((w) => x.includes(w)));
    if (other) {
      // Перечисление делим по запятым, но только там, где у каждого своё число
      const own = source.split(/(?<=[.!?])\s+|\n/).flatMap((x) => (mine.test(x) ? (names.some((w) => new RegExp(`${w}[^,;]*\\d`).test(x)) ? x.split(/\s*[,;]\s*/).filter((y) => mine.test(y)) : [x]) : []));
      return { who, n, part: at[0], own };
    }
  }
  return null;
}

// «0,1% × 20 дней» это ещё не деньги: не хватает суммы, от которой берут процент.
export function lacksBase(formula, unit, source) {
  if (!/%/.test(formula) || !/руб|₽|р\.|долл|\$|евро|€|тенге|донг/i.test(unit ?? "")) return false;
  const rest = formula.replace(/\d+(?:[.,]\d+)?\s*%/g, " ").match(/\d[\d ]*(?:[.,]\d+)*/g) ?? [];
  return rest.every((n) => new RegExp(`(?<!\\d)${n.trim().replace(/\s+/g, "\\s?")}(?:-?\\p{L}{0,3})?\\s+(?:\\p{L}+\\s+)?(?:д[не]|сут|недел|месяц|час|раз)`, "iu").test(source));
}

// Спросили про аванс, рядом с ним в тексте своё число, а в формуле стоит другое. Код показывает на это место.
export function closerNumber(formula, asked, source) {
  const clean = (x) => x.replace(/[\s\u00a0]/g, "").replace(/[.,]$/, "");
  const used = new Set((formula.replace(/(\d)[ \u00a0](?=\d{3})/g, "$1").match(/\d+(?:[.,]\d+)*/g) ?? []).map(clean));
  const hits = [];
  for (const [w] of asked.matchAll(/\p{L}{5,}/gu)) {
    if (/^(?:сколько|скольк|будет|нужно|всего|после|перед|между|рубл|начисл|заплат|получ|стоит|останет)/iu.test(w)) continue;
    const re = new RegExp(`(?<!\\p{L})${w.slice(0, Math.max(4, w.length - 2))}\\p{L}{0,3}\\s+(?:\\p{L}+\\s+){0,1}(\\d{1,3}(?:[ \\u00a0]\\d{3})+|\\d{3,}(?:[.,]\\d+)?)`, "giu");
    for (const m of source.matchAll(re)) hits.push({ word: w, n: clean(m[1]), place: m[0] });
  }
  return hits.length && !hits.some((h) => used.has(h.n)) && [...used].some((n) => /^\d{3,}/.test(n)) ? hits[0] : null;
}
