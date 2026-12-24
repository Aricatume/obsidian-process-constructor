// Процесс как текст. Каждая строка раздела «Ход» начинается с кирпича, её читают и человек, и код.
//   разбор строк -> steps, проверка до запуска -> issues, исполнение -> runText
// Имена в «кавычках» это места в памяти процесса.
import { isPlain, merge, parseContract, records, tableRows } from "./contract.mjs";
import { FORMS, blocks, prepare } from "./normalize.mjs";
import { hash } from "./kits.mjs";
import { answer as answerBy, build as buildMap, callsOf, judge as judgeMap, mapMd } from "./map.mjs";
import { COUNTS, OPS, countOf, measure, rungOf, withWords, wordsOf } from "./ops.mjs";
import { NORM, byMarks, batches, checkNorm, factsOf, markCall, marksTable, parseNorm, parseScheme, readCard, settle, whereErrors, whereOf } from "./labels.mjs";
import { addressOf, againContract, againSpec, chosen, chosenAgain, fewOf, fewSpec, numberedPlaces, paragraphs, pickContract, pickSpec, places, questionsOf, same, sameContract, sameSpec, strike, twins, windows } from "./places.mjs";
import { unpacked } from "./letters.mjs";
import { tableOf as readTable } from "./match.mjs";
import { OFFICE, PAIR, addRows, compareTables, fillFile, namedFields, readFields, recordsOf } from "./office.mjs";
import { column, filterRows, joinRows, parseWhere, sortRows } from "./rows.mjs";
import { shown as plainValue } from "./values.mjs";
import { compose } from "./compose.mjs";
import { makePptx } from "./pptx.mjs";
import { parseSlides } from "./slides.mjs";
import { CUT, answerUnits, find, roomOf } from "./run.mjs";
import { closerNumber, columnsAsk, compute, countRows, inText, inUnit, lacksBase, leftOut, lostUnit, namesIn, sayFormula, sayValue, strange, validAt, valueOf, wrongPerson, wrongThings } from "./calc.mjs";
import { CELLS, answerOf, askCells, bookOf, pickOut, recount } from "./book.mjs";

export const TEXT = "ход";
const LOOPS = 3; // столько раз можно вернуться назад с одного шага
const PART = 3000;
const CARDS = 3; // столько навыков помещается в один вызов
const CARD = 1200;
const BATCH = 3; // столько требований критик держит в голове за раз

export const BRICKS = OPS;
const SAME = { запиши: "сохрани", копируй: "скопируй", вернись: "перейди", возьми: "загрузи", забери: "загрузи" };
const NUMBERS = "числа"; // «да», если в первом нет чисел, которых нет во втором
const HOW = { [NUMBERS]: null, больше: (a, b) => a > b, меньше: (a, b) => a < b, "не больше": (a, b) => a <= b, "не меньше": (a, b) => a >= b, позже: (a, b) => a > b, раньше: (a, b) => a < b, "не позже": (a, b) => a <= b, "не раньше": (a, b) => a >= b };

const low = (s) => s.toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ").trim();
const stem = (w) => (w.length > 3 ? w.replace(/(ами|ями|ого|его|ому|ему|ыми|ими|ом|ем|ой|ей|ах|ях|ам|ям|ов|ев|ый|ий|ая|яя|ое|ее|ые|ие|ых|их|ую|юю|[аяоеуюыиьй])$/, "") : w);
const root = (s) => low(s).split(" ").map(stem).join(" ");
// Падежи посложнее: «список» и «списку», «сообщение» и «сообщению». Пробуем снять каждое окончание и ищем общую основу.
const ENDS = ["", ..."а я о е у ю ы и ь й ам ям ом ем ой ей ах ях ов ев ый ий ая яя ое ее ые ие ых их ую юю ым им ию ия ии ью ого его ому ему ыми ими ами ями ием иям иях иями".split(" ")];
const bases = (w) => ENDS.filter((e) => w.endsWith(e) && w.length - e.length > 1).map((e) => w.slice(0, w.length - e.length).replace(/[оеь]?([кцнл])$/, "$1"));
const akin = (a, b) => {
  const [x, y] = [low(a).split(" "), low(b).split(" ")];
  return x.length === y.length && x.every((w, i) => w === y[i] || bases(w).some((s) => bases(y[i]).includes(s)));
};
// «письму» и «письмо» это одно и то же место
const NOUN = (s) => low(s).replace(/^новые\s+/, "").split(" ")[0];
const resolve = (name, known) => {
  const all = [...known];
  return all.find((k) => low(k) === low(name)) ?? all.find((k) => root(k) === root(name)) ?? all.find((k) => akin(k, name)) ?? null;
};
export const formOf = (w) => Object.keys(FORMS).find((f) => low(w).startsWith(f.slice(0, 4)));

// ---------- разбор ----------
const WHERE = "(?:шагу\\s+(\\d+)|[«\"“„]([^«»\"“”„]+)[»\"”“]|(концу))";
const TAIL = new RegExp(`[.;,]?\\s*Если\\s+(да|нет),?\\s*(?:то\\s+)?(?:(?:перейди|вернись)\\s+к\\s+${WHERE}|(закончи|остановись))\\s*\\.?\\s*$`, "i");
const ALL = /^все требования$/i;
// [[навык]] в тексте шага: карточка, которую агент прочитает перед этой работой
const skillsOf = (body) => ({ skills: [...body.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim()), text: body.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, to, as) => `«${(as || to.split("/").pop()).trim()}»`) });
const FIELDS = "поля\\s+\\[\\[([^\\]|#]+)[^\\]]*\\]\\]\\s+(?:из|по)\\s+NAME\\s+как\\s+NAME";
const target = (n, name, end) => (n ? { n: Number(n) } : name ? { name } : end ? { end: true } : null);

export function stepLines(text) {
  const out = [];
  text.replace(/\r\n/g, "\n").split("\n").forEach((l, i) => {
    if (!l.trim()) return;
    if (out.length && /^\s{2,}\S/.test(l) && !/^\s*(\d+[.)]|[-*])\s/.test(l)) out.at(-1).text += ` ${l.trim()}`;
    else out.push({ row: i, text: l.trim().replace(/^(\d+[.)]|[-*])\s+/, "") });
  });
  return out;
}

// Какие строки стоят внутри повтора: на экране они сдвинуты
export function repeated(text) {
  const steps = parseText(text);
  const inside = new Set();
  for (const s of steps) if (s.op === "повтори" && s.to) {
    const end = s.to.n ?? steps.find((x) => x.n > s.n && x.name && resolve(s.to.name, [x.name]))?.n;
    for (const x of steps) if (x.n > s.n && x.n <= end) inside.add(x.row);
  }
  return inside;
}
export const parseText = (text) => stepLines(text).map((l, i) => ({ n: i + 1, row: l.row, raw: l.text, ...parseStep(l.text) }));

// «контакт, количество (число), статус (один из: новый, оплачен)» -> поля строгой таблицы
export function columnsOf(text) {
  const list = text.split(/[,;](?![^()]*\))/).map((x) => x.trim().replace(/\.$/, "")).filter(Boolean);
  if (!list.length) return { columns: [], error: "Назовите колонки: Напиши таблицу «заказы» по «письмам»: каждый заказ. Колонки: контакт, товар, цена (число)" };
  if (list.length > 10) return { columns: [], error: `Колонок ${list.length}, а помещается до 10` };
  const rows = list.map((x) => x.match(/^([^()]+?)\s*(?:\(([^()]+)\))?$/)).map((m, i) => m ?? [null, list[i].replace(/[()]/g, ""), ""]);
  const c = parseContract(`## Поля ответа\n| а | б | в |\n|---|---|---|\n${rows.map(([, name, kind]) => `| ${name.replaceAll("|", " ")} | ${(kind || "текст").replaceAll("|", " ")}${/можно пусто/i.test(kind ?? "") ? "" : "; можно пусто"} | |`).join("\n")}`);
  return { columns: c.fields, error: c.errors[0] };
}

function parseStep(raw) {
  const word = low(raw.match(/^\**([\p{L}]+)/u)?.[1] ?? "");
  const op = SAME[word] ?? word;
  const brick = BRICKS.find((b) => b.id === op);
  if (!brick) return { op: null, error: `Не знаю слова «${word || raw.slice(0, 20)}». Строка начинается с одного из: ${BRICKS.map((b) => b.id).join(", ")}` };
  const fail = { op, error: `Не понял. Пишите так: ${brick.example}` };
  let rest = raw.replace(/^\**[\p{L}]+\**\s*/u, "");
  let on = null;
  if (op === "сравни" || op === "проверь") {
    const t = rest.match(TAIL);
    if (t) {
      on = { when: t[1].toLowerCase() === "да", to: target(t[2], t[3], t[4] ?? t[5]) };
      rest = rest.slice(0, t.index);
    }
  }
  let [head, body] = halves(rest.replace(/\.\s*$/, ""));
  if (op === "загрузи" && body) [head, body] = [`${head} ${body}`, ""]; // «из материала: таблицы как «т»»
  const is = (re) => head.match(new RegExp(`^${re.replaceAll("NAME", "«([^«»]+)»")}$`, "iu"));
  const from = (s) => [...(s ?? "").matchAll(/«([^«»]+)»/g)].map((m) => m[1].trim());
  const names = "(«[^«»]+»(?:(?:\\s*,\\s*|\\s+и\\s+)«[^«»]+»)*)";
  let m;
  switch (op) {
    case "загрузи":
      if ((m = is("материал(?:\\s+как\\s+NAME)?"))) return { op, name: m[1] ?? "материал", forms: [] };
      if ((m = is(`((?:новые\\s+)?(?:письма(?:\\s+с\\s+файлами)?|события|сообщения)|встречи)\\s+из\\s+NAME(?:\\s+за\\s+(\\d{1,3})\\s+(?:дн\\p{L}+|день))?(?:\\s+от\\s+${names})?(?:\\s+со?\\s+слов(?:ом|ами)\\s+${names})?(?:\\s+как\\s+NAME)?`)))
        return { op, name: m[6] ?? NOUN(m[1]), letters: NOUN(m[1]), fresh: /^новые/i.test(m[1]), attached: /файл/i.test(m[1]), place: m[2], days: Number(m[3]) || 7, who: from(m[4]), about: from(m[5]), forms: [] };
      if ((m = is("из\\s+памяти\\s+NAME(?:\\s+как\\s+NAME)?"))) return { op, name: m[2] ?? m[1], memory: m[1] };
      if ((m = is("книгу(?:\\s+как\\s+NAME)?"))) return { op, name: m[1] ?? "книга", book: true, forms: [] };
      if ((m = is("\\[\\[([^\\]|#]+)[^\\]]*\\]\\](?:\\s+как\\s+NAME)?"))) return { op, name: m[2] ?? m[1].split("/").pop(), link: m[1].trim() };
      if ((m = is("из\\s+материала:?\\s+(.+?)\\s+как\\s+NAME"))) {
        const words = m[1].split(/\s*,\s*|\s+и\s+/);
        const forms = words.map(formOf);
        if (forms.some((f) => !f)) return { op, error: `Не знаю вида «${words[forms.indexOf(undefined)]}». Бывают: ${Object.keys(FORMS).join(", ")}` };
        return { op, name: m[2], forms };
      }
      return fail;
    case "напиши": {
      if ((m = is(`таблицу\\s+NAME(?:\\s+по\\s+${names})?`))) {
        const [what, cols = ""] = (body ?? "").split(/[.;,]?\s*Колонки:\s*/i);
        const { columns, error } = columnsOf(cols);
        return { op, name: m[1], list: true, field: { kind: "текст", options: [] }, columns, from: from(m[2]), ...skillsOf(what.trim() || "каждая запись отдельной строкой"), ...(error ? { error } : {}) };
      }
      if ((m = is(FIELDS))) return { op: "достань", link: m[1].trim(), from: [m[2]], name: m[3] };
      m = is(`(список\\s+)?NAME(?:\\s*\\(([^()]+)\\))?(?:\\s+по\\s+(каждому\\s+из\\s+|каждой\\s+из\\s+)?${names})?(?:\\s+в\\s+тоне\\s+NAME)?`);
      if (!m) return fail;
      if (!body) return { op, error: "После двоеточия напишите, что должно получиться" };
      if (low(m[3] ?? "") in CELLS) return { op, name: m[2], list: true, field: { kind: "текст", options: [] }, cells: low(m[3]), from: from(m[5]), ...skillsOf(body) };
      const c = parseContract(`## Поля ответа\n| а | б | в |\n|---|---|---|\n| ${m[2].replaceAll("|", " ")} | ${(m[3] ?? "текст").replaceAll("|", " ")} | |`);
      if (c.errors.length) return { op, name: m[2], error: c.errors[0].replace(/^Поле «.*?»: /, "") };
      // «Напиши «выручка» (число): сложи…» это счёт. Считает код, модель пишет только формулу
      if (c.fields[0].kind === "число" && !m[1] && !m[4] && m[5] && SUMS.test(body)) return { op: "посчитай", name: m[2], from: from(m[5]), text: body, ask: true };
      return { op, name: m[2], list: !!m[1], field: c.fields[0], each: !!m[4], from: from(m[5]), tone: m[6]?.trim() ?? null, ...skillsOf(body) };
    }
    case "найди":
      m = is("(?:места\\s+)?NAME(?:\\s+(?:по|в)\\s+NAME)(?:\\s+для\\s+NAME)?");
      if (!m) return fail;
      if (!body) return { op, name: m[1], error: "После двоеточия напишите, какие места нужны" };
      return { op, name: m[1], from: [m[2], m[3]].filter(Boolean), ...skillsOf(body), words: m[3] ? null : wordsOf(body), where: m[3] ? null : whereOf(body) };
    case "вычеркни":
      m = is("из\\s+NAME\\s+NAME");
      return m && !body ? { op, name: m[1], from: [m[1], m[2]] } : fail;
    case "собери":
      m = is(`NAME\\s+из\\s+${names}(\\s+с\\s+заголовками)?`);
      return m ? { op, name: m[1], from: from(m[2]), heads: !!m[3] } : fail;
    case "разметь":
    case "сверь":
      m = is(`NAME\\s+${op === "сверь" ? "с" : "по"}\\s+\\[\\[([^\\]|#]+)[^\\]]*\\]\\](?:\\s+и\\s+получи\\s+NAME)?`);
      return m ? { op, from: [m[1]], link: m[2].trim(), name: m[3] ?? m[1] } : fail;
    case "пересчитай":
    case "подбери":
      m = is(`NAME\\s+по\\s+${names}`);
      return m && from(m[2]).length === (op === "подбери" ? 3 : 2) ? { op, name: m[1], from: from(m[2]) } : fail;
    case "посчитай": {
      if (low(body) === "что изменилось" && (m = is(`NAME\\s+по\\s+${names}`))) return { op, name: m[1], from: from(m[2]), diff: true };
      m = is(`NAME\\s+по\\s+${names}`);
      if (!m) return fail;
      if (!body) return { op, name: m[1], error: "После двоеточия напишите, что посчитать: сумму, сколько всего, на сколько дней опоздали" };
      const about = { op, name: m[1], from: from(m[2]), text: body };
      const cols = about.from.length === 1 && columnsAsk(body);
      if (cols) return { ...about, cols };
      // «цена» × «количество»: имена и знаки, без слов
      if (namesIn(body).length && !/[\p{L}]/u.test(body.replace(/«[^»]*»/g, "").replace(/(?<![\p{L}])(сумма|среднее|наибольшее|наименьшее|прирост|дней|месяцев|месяцы|x|х)(?![\p{L}])/giu, ""))) return { ...about, formula: body };
      const count = about.from.length === 1 ? countOf(body) : null;
      return count ? { ...about, count } : { ...about, ask: true };
    }
    case "проверь":
      m = is(`NAME(?:\\s+по\\s+${names})?`);
      if (!m) return fail;
      if (!body) return { op, error: "После двоеточия напишите, что должно быть верно" };
      return { op, what: m[1], from: from(m[2]), ...skillsOf(body), all: ALL.test(body), on };
    case "сравни":
      m = is("NAME\\s+с\\s+«([^«»]*)»");
      if (!m || (body && !(low(body) in HOW))) return fail;
      if (!on) return { op, error: "Добавьте, что делать дальше: Если нет, перейди к концу." };
      return { op, what: m[1], with: m[2], how: body ? low(body) : null, on };
    case "перейди":
      m = is(`к\\s+${WHERE}`);
      return m ? { op, to: target(m[1], m[2], m[3]) } : fail;
    case "вызови":
      m = is(`\\[\\[([^\\]|#]+)[^\\]]*\\]\\]\\s+(?:по|для)\\s+(?:каждому\\s+из\\s+|каждой\\s+из\\s+)?${names}\\s+и\\s+получи\\s+NAME`);
      return m ? { op, link: m[1].trim(), from: from(m[2]), name: m[3] } : fail;
    case "сохрани":
      m = is(names);
      return m ? { op, from: from(m[1]) } : fail;
    case "достань": {
      if ((m = is(FIELDS))) return { op, link: m[1].trim(), from: [m[2]], name: m[3] };
      if ((m = is("NAME\\s+из\\s+NAME") ?? is("из\\s+NAME\\s+NAME"))) {
        const [name, src] = /^из/i.test(head) ? [m[2], m[1]] : [m[1], m[2]];
        if (!body) return { op, name, error: `После двоеточия назовите поля: Достань «${name}» из «${src}»: номер, дата, сумма` };
        const { columns, error } = columnsOf(body);
        return { op, name, from: [src], fields: columns, ...(error ? { error } : {}) };
      }
      // «Достань письма из «почты»» и «Достань [[файл]]» это загрузка: берёт код
      const load = parseStep(raw.replace(/^\**[\p{L}]+\**/u, "Загрузи"));
      return load.error ? fail : load;
    }
    case "повтори":
      m = is("для\\s+кажд(?:ого|ой)\\s+NAME\\s+из\\s+NAME\\s+до\\s+(?:шага\\s+(\\d+)|NAME)");
      return m && !body ? { op, name: m[1], from: [m[2]], to: target(m[3], m[4]) } : fail;
    case "отбери": {
      m = is("NAME\\s+из\\s+NAME");
      if (!m) return fail;
      const where = parseWhere(body);
      return { op, name: m[1], from: [m[2]], where, ...(where.error ? { error: where.error } : {}) };
    }
    case "отсортируй":
      m = is("NAME(?:\\s+по\\s+NAME)?(?:\\s+по\\s+(убыванию|возрастанию|алфавиту))?(?:,?\\s+(?:оставь\\s+|возьми\\s+)?перв\\p{L}+\\s+(\\d+))?(?:\\s+как\\s+NAME)?");
      return m && !body ? { op, from: [m[1]], by: m[2] ?? null, down: low(m[3] ?? "") === "убыванию", first: Number(m[4]) || 0, name: m[5] ?? null } : fail;
    case "соедини":
      m = is(`NAME\\s+с\\s+(?:NAME|\\[\\[([^\\]|#]+)[^\\]]*\\]\\])\\s+по\\s+${names}\\s+как\\s+NAME`);
      return m && !body ? { op, from: [m[1], m[2]].filter(Boolean), link: m[3]?.trim() ?? null, key: from(m[4]), name: m[5] } : fail;
    case "заполни":
      m = is("\\[\\[([^\\]|#]+)[^\\]]*\\]\\]\\s+(?:из|по)\\s+NAME\\s+как\\s+NAME");
      return m && !body ? { op, link: m[1].trim(), from: [m[2]], name: m[3] } : fail;
    case "запомни":
      m = is("NAME(?:\\s+как\\s+NAME)?");
      return m && !body ? { op, from: [m[1]], memory: m[2] ?? m[1] } : fail;
    case "спроси": {
      m = is("NAME(?:\\s+\\((?:один\\s+из|варианты):\\s*([^()]+)\\))?");
      const text = (body ?? "").trim();
      return m && text ? { op, name: m[1], text, options: m[2]?.split(",").map((x) => x.trim()).filter(Boolean) ?? [] } : fail;
    }
    case "построй":
      if ((m = is("карту\\s+NAME\\s+по\\s+NAME"))) return body ? fail : { op, name: m[1], from: [m[2]], map: true };
      if ((m = is("слайды\\s+NAME\\s+по\\s+NAME"))) return { op, name: m[1], from: [m[2]], slides: true, text: (body ?? "").trim() };
      m = is("NAME\\s+по\\s+NAME");
      return m && !body ? { op, name: m[1], from: [m[2]] } : fail;
    case "добавь":
      m = is(`NAME\\s+в\\s+\\[\\[([^\\]|#]+)[^\\]]*\\]\\](?:,?\\s+повтор\\s+по\\s+${names})?`);
      return m && !body ? { op, from: [m[1]], link: m[2].trim(), key: from(m[3]) } : fail;
    case "сопоставь":
      m = is(`NAME\\s+с\\s+(?:NAME|\\[\\[([^\\]|#]+)[^\\]]*\\]\\])\\s+по\\s+${names}\\s+как\\s+NAME`);
      return m && !body ? { op, from: [m[1], m[2]].filter(Boolean), link: m[3]?.trim() ?? null, key: from(m[4]), name: m[5] } : fail;
    case "отправь":
      m = is("NAME\\s+в\\s+NAME");
      return m && !body ? { op, what: m[1], place: m[2] } : fail;
    case "скопируй":
    case "перемести":
      m = is("NAME\\s+в\\s+NAME");
      return m ? { op, what: m[1], name: m[2] } : fail;
    case "выдели":
      m = is("(?:место\\s+)?(?:под\\s+|для\\s+)?NAME");
      return m ? { op, name: m[1] } : fail;
    default:
      m = is("NAME");
      return m ? { op, what: m[1] } : fail;
  }
}

// Двоеточие внутри скобок, кавычек и ссылок не делит строку. Прямые кавычки до двоеточия считаем ёлочками.
function halves(s) {
  let depth = 0;
  let straight = false;
  let head = "";
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    if (/["“”„]/.test(c)) {
      straight = !straight;
      c = straight ? "«" : "»";
    }
    if ("(«[".includes(c)) depth++;
    else if (")»]".includes(c)) depth--;
    else if (c === ":" && depth <= 0) return [head.trim(), s.slice(i + 1).trim()];
    head += c;
  }
  return [head.trim(), ""];
}

// ---------- проверка до запуска ----------
// called: link -> процесс; loaded: ссылки на заметки, которые нашлись; notes: ссылка -> текст схем и норм. Имена в шагах приводятся к одной форме.
export function link(steps, { called = new Map(), loaded = new Set(), cards = new Map(), demands = [], notes = new Map(), signature }) {
  const issues = [];
  const say = (s, text) => issues.push({ n: s.n, row: s.row, text });
  const known = new Map();
  const born = new Map();
  const saved = new Map();
  for (const s of steps) {
    const left = [...s.raw.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]);
    if (left.length) s.error = `Осталось вписать: ${[...new Set(left)].join(", ")}`;
  }
  const need = (s, name) => {
    const k = resolve(name, known.keys());
    if (!k) say(s, resolve(name, born.keys()) ? `«${name}» к этому шагу уже удалено` : `«${name}» ещё не появилось. Сначала загрузите или напишите его`);
    return k ?? name;
  };
  const make = (s, type) => {
    const names = [...known.keys(), ...born.keys()];
    const old = resolve(s.name, loop?.s === s ? names.filter((x) => x !== loop.list) : names);
    // «мест» и «места» в других строках не различить, и шаг взял бы не то
    if (old && low(old) !== low(s.name)) say(s, `«${s.name}» и «${old}» слишком похожи, назовите иначе`);
    else if (old) s.name = old;
    const box = known.get(s.name)?.box;
    known.set(s.name, box ? { ...type, box, list: true } : type);
    if (loop && s !== loop.s && !loop.s.made.includes(s.name)) loop.s.made.push(s.name);
    if (!born.has(s.name)) born.set(s.name, s.n);
  };
  const plain = { field: { kind: "текст", options: [] }, list: false };
  // Внутри повтора имя записи заслоняет имя списка: «письмо» и «письма» в падежах не различить
  let loop = null;
  const close = () => {
    known.delete(loop.s.name);
    known.set(loop.list, loop.type);
    for (const k of loop.s.made) if (known.has(k)) known.set(k, { ...known.get(k), list: true, field: known.get(k).columns ? plain.field : known.get(k).field });
    loop = null;
  };
  const checkCols = (s, src, cols) => {
    if (src?.columns && !src.any) for (const c of cols) if (!column(src.columns.map((f) => f.name), c)) say(s, `В «${s.from[0]}» нет колонки «${c}». Есть: ${src.columns.map((f) => f.name).join(", ")}`);
  };
  const table = { ...plain, list: true, columns: PAIR, any: true }; // колонки станут известны при запуске
  const needFile = (s) => {
    if (!s.link) return;
    if (!OFFICE.test(s.link)) say(s, `[[${s.link}]]: нужен файл Word, Excel или csv вместе с расширением, например [[Бланк.docx]]`);
    else if (!loaded.has(s.link)) say(s, `Файл [[${s.link}]] не найден`);
  };
  for (const s of steps) {
    if (loop && s.n > loop.s.end) close();
    if (s.error) {
      say(s, s.error);
      if (s.name) make(s, plain);
      continue;
    }
    for (const k of s.skills ?? []) if (!cards.has(k)) say(s, `Навык [[${k}]] не найден`);
    if (s.skills?.length > CARDS) say(s, `В одном шаге помещается до ${CARDS} навыков, здесь ${s.skills.length}. Разделите шаг`);
    if (s.all && !demands.length) say(s, "В инструкции пока нет раздела «Требования»");
    if (s.what) s.what = need(s, s.what);
    if (s.from) s.from = s.from.map((x) => need(s, x));
    if (s.tone) s.tone = need(s, s.tone);
    switch (s.op) {
      case "загрузи":
        if (s.link && !loaded.has(s.link)) say(s, `Заметка [[${s.link}]] не найдена`);
        const card = s.link && notes.has(s.link) ? readCard(notes.get(s.link)) : null;
        make(s, s.book ? { ...plain, book: true } : s.letters ? { ...plain, list: true } : card ? { field: { kind: "дословно", options: [] }, list: true, marks: card.marks } : plain);
        break;
      case "достань":
        needFile(s);
        make(s, { ...plain, list: true, columns: s.fields ? s.fields.map((f) => ({ ...f, options: f.options ?? [] })) : PAIR, any: !s.fields, pair: true });
        break;
      case "повтори": {
        const src = known.get(s.from[0]);
        s.made = [];
        if (s.to.name) s.to.n = steps.find((x) => x.n > s.n && x.name && resolve(s.to.name, [x.name]))?.n;
        s.end = s.to.n;
        if (!s.end || s.end > steps.length) say(s, s.to.name ? `Ниже нет шага, где появляется «${s.to.name}»` : `Шага ${s.to.n} нет, всего их ${steps.length}`);
        else if (s.end <= s.n) say(s, "Повторять нечего: назовите шаг ниже этого");
        else if (loop) say(s, "Повтор внутри повтора не помещается в один процесс. Вынесите внутренний в отдельный и позовите его строкой «Вызови»");
        else if (src && !src.list) say(s, `«${s.from[0]}» это одно значение, повторять не для чего. Нужен список, таблица или письма`);
        if (src && s.end > s.n && !loop) {
          loop = { s, list: s.from[0], type: src };
          known.delete(s.from[0]);
          make(s, src.columns ? { ...src } : { ...plain, field: src.field ?? plain.field });
        }
        break;
      }
      case "отбери": {
        const src = known.get(s.from[0]);
        const cols = src?.columns && !src.any ? src.columns.map((f) => f.name) : null;
        checkCols(s, src, s.where.tests.map((t) => t.col).filter(Boolean));
        // Справа может стоять другая колонка или имя из процесса
        for (const t of s.where.tests) if (t.other && !(cols && column(cols, t.other))) t.other = resolve(t.other, known.keys()) ?? t.other;
        make(s, src?.columns || src?.list ? { ...src, list: true } : table);
        break;
      }
      case "отсортируй": {
        const src = known.get(s.from[0]);
        if (s.by) checkCols(s, src, [s.by]);
        s.name ??= s.from[0];
        make(s, src?.columns || src?.list ? { ...src, list: true } : table);
        break;
      }
      case "соедини":
        needFile(s);
        checkCols(s, known.get(s.from[0]), s.key);
        make(s, table);
        break;
      case "заполни":
      case "добавь":
      case "сопоставь":
        needFile(s);
        if (s.op === "добавь" && known.has(s.from[0]) && !known.get(s.from[0]).columns) say(s, `«${s.from[0]}» это не таблица. Сначала: Достань поля [[${s.link}]] из «письмо» как «${s.from[0]}»`);
        if (s.name) make(s, plain);
        break;
      case "напиши":
        if (s.cells && !s.from.some((f) => known.get(f)?.book)) say(s, "Не из чего выбирать ячейки. Сначала: Достань книгу как «книга»");
        make(s, { field: s.field, list: s.list || s.each, columns: s.columns });
        break;
      case "вычеркни":
        s.name = s.from[0];
        make(s, known.get(s.name) ?? plain);
        break;
      case "запомни":
        break;
      case "спроси":
        make(s, s.options.length > 1 ? { field: { kind: "один из", options: s.options }, list: false } : plain);
        break;
      case "построй":
      case "собери":
        make(s, plain);
        break;
      case "разметь":
      case "сверь": {
        const md = notes.get(s.link);
        if (!loaded.has(s.link)) say(s, `Заметка [[${s.link}]] не найдена`);
        const names = md === undefined ? null : s.op === "сверь" ? { errors: parseNorm(md).errors, marks: Object.entries(NORM).map(([name, o]) => ({ name, kind: o ? "один из" : "дословно", options: (o ?? []).map((name) => ({ name })) })) } : parseScheme(md);
        for (const e of names?.errors ?? []) say(s, `[[${s.link}]]. ${e}`);
        make(s, { field: { kind: "дословно", options: [] }, list: true, marks: names?.marks ?? [] });
        break;
      }
      case "найди":
        s.marked = known.get(s.from[0])?.marks;
        if (!s.marked) s.where = null;
        else if (s.where && s.marked.length) for (const e of whereErrors(s.where, s.marked)) say(s, e);
        make(s, { field: { kind: "дословно", options: [] }, list: true });
        break;
      case "пересчитай":
      case "подбери":
        if (known.has(s.from[0]) && !known.get(s.from[0]).book) say(s, `«${s.from[0]}» это не книга Excel`);
        make(s, { ...plain, book: true });
        break;
      case "посчитай": {
        if (s.diff) {
          if (known.has(s.from[0]) && !known.get(s.from[0]).book) say(s, `«${s.from[0]}» это не книга Excel`);
          make(s, plain);
          break;
        }
        const src = known.get(s.from[0]);
        const number = ["сумму", "наибольшее", "наименьшее", "среднее"].includes(s.count);
        if (s.cols) {
          // Материал и собранная таблица: какие там столбцы, видно только в работе
          if (src?.any || steps.some((x) => x.op === "загрузи" && x.name === s.from[0])) s.late = true;
          else if (src && !src.columns) say(s, `«${s.from[0]}» это не таблица, столбцов в ней нет`);
          else if (src) {
            const has = src.columns.map((f) => f.name);
            const fit = (n) => has.find((h) => root(h) === root(n) || akin(h, n));
            for (const n of [...namesIn(s.cols.expr), ...(s.cols.by ? [s.cols.by] : [])]) if (!fit(n)) say(s, `В «${s.from[0]}» нет столбца «${n}». Есть: ${has.join(", ")}`);
            s.cols = { ...s.cols, by: s.cols.by && (fit(s.cols.by) ?? s.cols.by), expr: s.cols.expr.replace(/[«"]([^»"]+)[»"]/g, (x, n) => `«${fit(n.trim()) ?? n}»`) };
          }
          make(s, { field: { kind: s.cols.by ? "текст" : "число", options: [] }, list: !!s.cols.by });
          break;
        }
        if (s.formula) {
          s.formula = s.formula.replace(/«([^»]+)»/g, (x, n) => {
            const k = resolve(n.trim(), s.from);
            if (!k) say(s, `«${n}» нет среди того, по чему считаем`);
            return `«${k ?? n}»`;
          });
          make(s, plain);
          break;
        }
        // Сумму по тексту, который ещё не список чисел, считаем так же, как любой вопрос: модель выпишет числа, сложит код
        if (s.count && src && (!src.list || (number && src.columns))) Object.assign(s, { count: null, ask: true });
        else if (src && number && src.field.kind === "один из") say(s, `В «${s.from[0]}» слова, а не числа`);
        if (s.ask) {
          make(s, plain);
          break;
        }
        const c = COUNTS[s.count];
        make(s, { field: { kind: c.list || c.text ? "текст" : "число", options: [] }, list: c.list });
        break;
      }
      case "вызови": {
        const p = called.get(s.link);
        if (!p) say(s, `Процесс [[${s.link}]] не найден`);
        else if (p === "loop") say(s, "Процесс вызывает сам себя");
        else {
          const { takes, gives } = signature(p);
          const has = known.get(s.from[0])?.names ?? [];
          const lack = takes.filter((t) => !has.includes(t));
          if (lack.length) say(s, `«${p.name}» ждёт на входе: ${lack.join(", ")}. В «${s.from[0]}» этого нет`);
          make(s, { field: gives && isPlain(gives) ? gives.fields[0] : plain.field, list: !!gives?.many || s.from.some((f) => known.get(f)?.list), names: gives?.fields.map((f) => f.name) });
          break;
        }
        make(s, plain);
        break;
      }
      case "скопируй":
      case "перемести":
        make(s, { ...(known.get(s.what) ?? plain), box: false });
        if (s.op === "перемести" && s.name !== s.what) known.delete(s.what);
        break;
      case "выдели":
        make(s, { ...plain, list: true, box: true });
        break;
      case "сохрани":
        for (const f of s.from) saved.set(f, known.get(f) ?? plain);
        break;
      case "удали":
        known.delete(s.what);
        break;
      case "сравни":
        const a = known.get(s.what);
        // «Сравни «жалоба» с «жалоба»»: поле назвали так же, как его вариант. Речь о варианте, иначе поле сравнится само с собой.
        const option = a && !a.list && a.field.kind === "один из" && a.field.options.some((o) => low(o) === low(s.with));
        s.other = option || low(s.with) === low(s.what) ? null : [...known.keys()].find((k) => low(k) === low(s.with)) ?? null;
        if (!s.other && a && !a.list && a.field.kind === "один из" && !a.field.options.some((o) => low(o) === low(s.with))) say(s, `У «${s.what}» нет варианта «${s.with}». Есть: ${a.field.options.join(", ")}`);
        else if (s.how === NUMBERS && !s.other) say(s, `«${s.with}» ещё не появилось. Числа сравнивают с другим местом`);
        else if (s.how && s.how !== NUMBERS && a && (a.list || a.field.kind === "один из")) say(s, `«${s.what}» не число и не дата, ${s.how} не сравнить`);
    }
  }
  if (loop) close();
  const body = steps.filter((s) => s.op === "повтори" && s.end > s.n);
  const inside = (b, n) => n > b.n && n <= b.end;
  for (const s of steps) {
    const to = s.on?.to ?? s.to;
    if (!to || to.end || s.op === "повтори") continue;
    const k = to.name && resolve(to.name, born.keys());
    if (to.name) to.n = k ? born.get(k) : null;
    if (!to.n || to.n > steps.length) say(s, to.name ? `Нет шага, где появляется «${to.name}»` : `Шага ${to.n} нет, всего их ${steps.length}`);
    else if (to.n === s.n) say(s, "Шаг переходит сам на себя");
    else if (body.some((b) => inside(b, to.n) !== inside(b, s.n) && !(inside(b, s.n) && to.n === b.end + 1))) say(s, "Переход ведёт внутрь повтора или из него. Перейти можно внутри повтора или к концу: тогда начнётся следующая запись");
  }
  if (!steps.length) issues.push({ n: 0, row: 0, text: "В разделе «Ход» пока нет ни одной строки" });
  else if (!issues.length && !steps.some((s) => s.op === "сохрани")) issues.push({ n: 0, row: steps.at(-1).row, text: "Ничего не сохраняется. Добавьте в конец строку «Сохрани …»" });
  const fields = [...saved].map(([name, t]) => ({
    name: low(name), title: name.toLowerCase(), kind: t.list ? "текст" : t.field.kind, options: t.list ? [] : t.field.options, empty: true, max: null,
    role: !t.list && t.field.kind !== "текст" ? "сверять" : "",
  }));
  if (fields.length === 1 && fields[0].kind === "текст") fields[0].empty = false;
  return { issues: issues.sort((a, b) => a.n - b.n), gives: { fields, many: false, errors: [] } };
}

// Заметка с тоном: сначала правила словами, потом пары «Сухо: … / В тоне: …».
export const toneOf = (md) => ({
  rules: md.split(/^Сухо:/m)[0].replace(/^#+ .*$/gm, "").trim(),
  pairs: [...md.matchAll(/^Сухо:\s*(.+)\nВ тоне:\s*(.+)$/gm)].map((m) => [m[1].trim(), m[2].trim()]).slice(0, 6),
});

// ---------- исполнение ----------
// Обрыв связи останавливает весь прогон, а негодный ответ модели только этот документ.
const fatal = (call) => async (...a) => {
  try {
    return await call(...a);
  } catch (e) {
    throw Object.assign(e, { fatal: true });
  }
};
const cell = (x) => String(x ?? "").replace(/\s*\n\s*/g, " ").replaceAll("|", "\\|").trim();
const tableOf = ({ columns, rows }) => [`| ${columns.map((f) => cell(f.name)).join(" | ")} |`, `|${"---|".repeat(columns.length)}`, ...rows.map((r) => `| ${columns.map((f) => cell(r[f.name])).join(" | ")} |`)].join("\n");
const shown = (v) => (v.columns ? (v.items.length ? tableOf(v) : "") : v.names && v.spots?.length ? marksTable(v.names, v.spots) : v.list && v.items.length > 1 && v.items.every((x) => !x.includes("\n")) ? v.items.map((x) => `- ${x}`).join("\n") : v.items.join("\n\n"));
// Места, у которых уже есть адрес и метки, второй раз не режем
const spotsOf = (v) => v.spots ?? places(shown(v), v.file ?? "").map((p) => (v.where?.[p.line - 1] ? { ...p, where: v.where[p.line - 1] } : p));
const headed = (name, v) => {
  const items = empty(v) ? [] : v.items.map((x) => x.trim()).filter(Boolean);
  const title = `**${name[0].toUpperCase()}${name.slice(1)}**`;
  return `${title}\n${items.length ? items.map((x) => (items.length > 1 ? `- ${x.replace(/\n+/g, "\n  ")}` : x)).join("\n") : "ничего"}`;
};
const SUMS = /^(?:сложи|просуммируй|посчитай|подсчитай|сосчитай|вычисли)(?!\p{L})|(?<!\p{L})(?:общ\p{L}+\s+(?:стоимост|сумм|количеств)|(?:сумма|стоимость)\s+(?:всех|по\s+всем)|сколько\s+(?:всего|получ)|в\s+сумме)/iu;
const LONG = 3; // документ длиннее стольких окон модели читаем по карте
const LETTER = 1500; // по началу письма видно, о чём оно
const REST = 5000; // столько знаков вызова roomOf() оставляет не материалу
// Найденное место человек видит вместе с адресом
// Чек-лист в Obsidian это строки с галочками, их можно отмечать прямо в ответе.
const cited = (v, name = "") => (v.seen ? `${cited({ ...v, seen: null }, name)}\n\n_${v.seen}_`.trim() : v.sum ? `${v.items[0]} _(${v.sum})_` : v.list && !v.columns && !v.at && /чек-?\s?лист/i.test(name) ? v.items.map((x) => `- [ ] ${x.replace(/^\s*(?:[-*]\s+)?(?:\[.?\]\s*)?/, "")}`).join("\n") : v.at && !v.names ? v.items.map((x, i) => (v.at[i] ? `${x} _(${v.at[i]})_` : x)).join("\n\n") : v.list && v.record ? v.items.map((x) => x.replace(/^- \*\*[^*\n]+:\*\*[ \t]*(?:\n|$)/gm, "").trim() || x).join("\n\n") : shown(v));
const ROWS = 40; // столько строк таблицы модель выписывает из одной части текста
const cellSeen = (f, x, source) => (f.kind === "один из" ? true : f.kind === "дата" ? [...numbersOf(x)].some((n) => numbersOf(source).has(n)) : f.kind === "число" ? [...numbersOf(x)].every((n) => numbersOf(source).has(n)) : seenIn(x, source));
const empty = (v) => !v || !v.items.some((x) => x.trim());
// Кто делает работу. Каждый вызов начинается с чистого контекста и отвечает по контракту.
const ROLE = { write: "исполнитель", judge: "критик", squeeze: "сжиматель", memory: "память" };
const VERDICT = parseContract("## Поля ответа\n| а | б | в |\n|---|---|---|\n| почему | текст; до 300 | |\n| ответ | один из: да, нет | |");
// Маленькая модель путается в требованиях вида «нет такого-то» и придирается к постороннему, поэтому правила сказаны прямо.
const JUDGE = (s) => `## Как судить
- Требование «нет такого-то» нарушено, если в «${s.what}» такое есть.${s.from.some((n) => n !== s.what) ? `
- Чего нет в «${s.from.find((n) => n !== s.what)}», то выдумано. Сказать «об этом не сказано» можно.` : ""}
- О том, чего требование не касается, молчи.

В поле «почему» сравни «${s.what}» с требованием и приведи место из «${s.what}». Потом ответь: «да», если требование выполнено, «нет», если нарушено.`;
// Запрет разбит на два вопроса: какая фраза к нему ближе всего и правда ли она его нарушает.
// Одним вопросом маленькая модель бракует вежливость и пересказ чужой просьбы, а настоящее обещание пропускает.
// Слова «нарушение» в вопросе нет нарочно: с ним модель ищет вину. Она только говорит, что происходит, решает код.
const DONE = "сделано или заявлено нами";
const SENSE = parseContract(`## Поля ответа\n| а | б | в |\n|---|---|---|\n| что сказано | текст; до 200 | |\n| тема здесь | один из: да, нет | |\n| что это | один из: ${DONE}, просьба или слова другого, отказ или неизвестно, речь о другом | |`);
// Все слова и числа фразы есть в источнике. С отрицанием так судить нельзя: «не обсудили» и «обсудили» отличаются одним «не».
const wordsIn = (t) => t.toLowerCase().replaceAll("ё", "е").match(/\p{L}+|\d+/gu) ?? [];
export function seenIn(text, source) {
  const near = new Set(wordsIn(source).map((w) => (/\d/.test(w) ? w : w.slice(0, 4))));
  return wordsIn(text).every((w) => (/\d/.test(w) ? near.has(w) : w.length < 4 || near.has(w.slice(0, 4))));
}
export function madeOf(text, source) {
  const words = (t) => t.toLowerCase().replaceAll("ё", "е").match(/\p{L}+|\d+/gu) ?? [];
  const [a, b] = [words(text), words(source)];
  if ([...a, ...b].some((w) => /^(не|нет|ни|без)$/.test(w))) return false;
  const near = new Set(b.map((w) => (/\d/.test(w) ? w : w.slice(0, 4))));
  return a.length > 0 && a.every((w) => (/\d/.test(w) ? near.has(w) : w.length < 4 || near.has(w.slice(0, 4))));
}
const GUESS = /(?<!\p{L})(наверное|наверняка|похоже|видимо|вероятно|возможно|скорее всего|должно быть|кажется|судя по всему)(?!\p{L})/iu;
// Второй свидетель спрошен иначе и ошибается на других фразах. Бракуем, только если согласны оба.
const WITNESS = parseContract("## Поля ответа\n| а | б | в |\n|---|---|---|\n| почему | текст; до 200 | |\n| вид | один из: нарушение, упоминание, другое | |");
const flatName = (x) => x.replace(/\s+/g, " ").replace(/[.;]+$/, "").trim().toLowerCase();
export function banOf(text) {
  const m = text.match(/^(.*?)[,;]?\s*(?:и\s+)?(?:в н[её]м\s+)?нет такого:\s*(.+)$/is);
  if (m) return { rest: m[1].trim(), ban: m[2].trim() };
  const n = text.match(/^(?:нет|без)\s+([^,]+)$/i);
  return n ? { rest: "", ban: n[1].trim() } : null;
}
const COUNTED = /\d|%|сколько|сумм|итог|всего|разниц|процент|средн|больше|меньше|дн[еёяю]|срок|когда|како(го|му) числ|хват|улож|превы|успе|оста(н|т|л)|час|месяц|раньше|позже|дешевле|дороже/iu;
const GREW = /на\s*(?:сколько|какой)\s+процент|(?<!\p{L})(?:рост|прирост|падени|изменени)\p{L}*(?:\s+\p{L}+){0,4}\s+в\s+процент|процент\p{L}*\s+(?:роста|прироста|падения|изменения)/iu;
const WHEN = /(до|к|с|от|после)?\s*како(го|му|е) числ|как(ая|ую) дат|(?<!\p{L})дат(а|у) (окончан|начал|сдач|оплат)|^когда/iu;
// Считает код, модель только выписывает числа и пишет, что с ними сделать.
const LISTED = { ...parseContract("---\nвыход: много записей\n---\n## Поля ответа\n| а | б | в |\n|---|---|---|\n| упоминание | дословно; до 60 | |"), most: 60 };
const NOTHING = /^[«"“„(]*(?:пусто|пустая строка|нет|не нужно|нечего считать|считать нечего|-|—)[»"”)]*\.?$/i; // так модель говорит, что считать нечего
const RECKON = parseContract("## Поля ответа\n| а | б | в |\n|---|---|---|\n| о каком времени вопрос | текст; до 100; можно пусто | |\n| из чего | текст; до 500 | |\n| формула | текст; до 400; можно пусто | |\n| единица | текст; до 20; можно пусто | |");
const RECKON_SPEC = (s) => `## Задача
Составь формулу: ${s.text}${/[.!?…]$/.test(s.text) ? "" : "."} Сам ничего не вычисляй, посчитает программа.

- «о каком времени вопрос»: день, месяц или срок, о котором спрашивают. Если время ни при чём, оставь пустым.
- «из чего»: коротко, через запятую, нужные числа и даты материала и что каждое значит. Учти поправки и исключения. Если что-то менялось со временем, назови, с какого дня какое число, и бери то, что действует во время из вопроса. То, что пришло и тут же выбыло (списали, выбросили, отменили), итог не меняет: в формулу его не бери, не прибавляй и не вычитай.
- «формула»: только числа и даты из материала и знаки + - * / ( ) %. Без слов и единиц, только срок рядом с датой пиши с единицей. Даты пиши как 31.12.2026.
- «единица»: в чём ответ: рублей, дней, штук. Для даты и сравнения оставь пустым.
- Если считать не из чего или вопрос не про расчёт, оставь формулу пустой.

## Как записать
- сложить, вычесть, умножить: 1500 * 3 + 200
- цена со скидкой 10%: 1500 - 10%
- 2% от суммы за 5 дней: 1500 * 2% * 5
- какую долю составляет: 30 / 120 * 100%
- на сколько процентов изменилось, сначала было, потом стало: прирост(1500; 1800)
- сколько часов, минус перерыв: 17:00 - 8:30 - 1
- сколько дней между датами: дней(01.02.2026; 15.02.2026)
- сколько месяцев, первый и последний день включительно: месяцев(01.02.2026; 31.05.2026)
- цена поменялась посреди срока: 1500 * месяцев(01.01.2026; 31.03.2026) + 1800 * месяцев(01.04.2026; 31.12.2026)
- дата через 10 дней: 01.02.2026 + 10
- дата через 3 месяца: 01.02.2026 + 3 месяца
- среднее, наибольшее, наименьшее: среднее(3; 5; 10)
- сколько упомянуто: сколько(«первое»; «второе»)
- хватает ли, не превышен ли: 150 > 120`;
const MANY = 120; // столько «да» и «нет» помещается в один ответ
const PLACES = { name: "места", kind: "текст", options: [], empty: true, max: 900, role: "" };

// «Семнадцать» и «17» это одно число. Словами код читает только источник: лишняя цифра в ответе видна и так.
const UNITS = [[/^од(ин|на|но|ного|ной|ному)$/, 1], [/^дв(а|е|ух|ум|умя)$/, 2], [/^тр(и|[её]х|[её]м|емя)$/, 3], [/^четыр(е|[её]х|[её]м|ьмя)$/, 4], [/^пят(ь|и|ью)$/, 5], [/^шест(ь|и|ью)$/, 6], [/^сем(ь|и|ью)$/, 7], [/^вос(емь|ьми|емью)$/, 8], [/^девят(ь|и|ью)$/, 9], [/^десят(ь|и|ью)$/, 10], [/^одиннадцат/, 11], [/^двенадцат/, 12], [/^тринадцат/, 13], [/^четырнадцат/, 14], [/^пятнадцат/, 15], [/^шестнадцат/, 16], [/^семнадцат/, 17], [/^восемнадцат/, 18], [/^девятнадцат/, 19], [/^двадцат(ь|и|ью)$/, 20], [/^тридцат(ь|и|ью)$/, 30], [/^сорока?$/, 40], [/^пят(ь|и)десят/, 50], [/^шест(ь|и)десят/, 60], [/^сем(ь|и)десят/, 70], [/^вос(емь|ьми)десят/, 80], [/^девяност/, 90], [/^ст[оа]$/, 100]];
export const spelled = (s) => {
  const out = new Set();
  let last = 0;
  for (const w of s.toLowerCase().match(/\p{L}+/gu) ?? []) {
    const n = UNITS.find(([re]) => re.test(w))?.[1] ?? 0;
    if (n) out.add(String(n));
    if (n && last > n && last >= 20) out.add(String(last + n));
    last = n ? (last >= 20 && last > n ? last + n : n) : 0;
  }
  return out;
};

// «1 400», «1400» и «1400,0» это одно число
const numbersOf = (s) => new Set((s.replace(/(\d)[ \u00a0](?=\d{3}(?!\d))/g, "$1").match(/\d+(?:[.,:]\d+)*/g) ?? []).map((x) => x.replace(",", ".").replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")));

// tools: call(процесс, работа), run(процесс, units) для «Вызови», files: ссылка -> текст, budget(шаг) сколько вызовов ещё можно
export async function runText(proc, unit, { call, run, files = new Map(), blobs = new Map(), write = null, picture = null, memory = null, recall = null, asked = new Map(), stopped = () => false, budget = () => Infinity, room: space = roomOf(), spent = () => {}, tick = () => {}, live = () => {}, from = null, now = Date.now }) {
  const { steps, rules, context = [], cards = new Map(), demands = [], goal = "" } = proc.text;
  const mem = new Map(context.map((d) => [d.name, { items: [d.text], list: false }]));
  const always = context.map((d) => d.name); // то, что лора держит в контексте каждого вызова
  const saved = new Map();
  const errors = [];
  const posts = [];
  const log = [];
  let entry = null; // строка трассировки, которая пишется сейчас
  const loops = new Map();
  const remarks = new Map();
  let skipped = 0;
  let notes = []; // что код заметил на этом шаге, видно в ходе прогона
  const put = (name, v) => {
    const old = mem.get(name);
    mem.set(name, old?.box ? { ...old, items: [...old.items, ...v.items.filter((x) => x.trim())], list: true } : v);
  };
  const skill = (s) => (s.skills ?? []).map((k) => cards.get(k)).filter(Boolean).map((c) => `## Навык «${c.name}»\n${c.text.slice(0, CARD)}`).join("\n\n");
  const ask = async (s, contract, spec, job, role = ROLE.write, more = {}) => {
    spent(s.n);
    const know = role === ROLE.squeeze ? "" : skill(s);
    if (know) spec += `\n\n${know}`;
    const t0 = now();
    const seen = { role, ms: 0, tries: 0, tokens: 0, input: job.input, spec: spec || job.own?.user || "", answer: null, errors: [] };
    entry?.calls.push(seen);
    tick(s.n);
    const res = await fatal(call)({ name: `${proc.name}, шаг ${s.n}`, role, contract, own: job.own, spec: `${spec}${rules ? `\n\n## Правила\n${rules}` : ""}`, needs: [], forms: [], ...more }, job);
    Object.assign(seen, { ms: now() - t0, tries: res.tries ?? 1, tokens: res.tokens ?? 0, answer: res.answer, errors: res.errors });
    // Очищено поле, которое может быть пустым: работаем дальше, но говорим об этом.
    if (res.errors.length && !job.own?.keep && !(res.cleared && contract && res.cleared.every((n) => contract.fields.find((f) => f.name === n)?.empty))) throw new Error(res.errors[0]);
    if (res.errors.length && !job.own?.keep) notes.push(...res.errors);
    return res.answer;
  };
  // Модель называет номера мест, собирает их код. Ничего не теряется молча: видно, сколько взято из скольких.
  const pick = async (s, list, what, question = "") => {
    let got = [];
    const look = async (contract, spec, take, from = list) => {
      for (const part of windows(from, space, MANY)) { // целиком, если влезает: по кускам теряются связи между далёкими местами
        if (stopped() || budget(s.n) < 1) {
          skipped++;
          continue;
        }
        got.push(...take(part, await ask(s, contract(part), spec, { input: numberedPlaces(part) }, ROLE.squeeze)));
      }
    };
    if (!question) {
      await look(pickContract, pickSpec(what), chosen);
      return got;
    }
    const all = new Set();
    const asks = questionsOf(question);
    for (const q of asks) {
      got = [];
      await look(pickContract, pickSpec(what, q), chosen);
      if (!got.length) {
        await look(againContract, againSpec(q), chosenAgain);
        const named = got;
        got = [];
        if (named.length) await look(sameContract, sameSpec(q), same, named);
      }
      if (!got.length && asks.length > 1) notes.push(`«${q}»: мест не нашлось`);
      for (const p of [...got, ...twins(q, list, got)]) all.add(p.id);
    }
    return list.filter((p) => all.has(p.id));
  };
  // Заполняя таблицу, модель часто оставляет выбор из списка пустым. Тогда спрашиваем только о нём, строгим выбором на каждую строку.
  const UNSAID = "не сказано";
  const settleChoices = async (s, rows, text) => {
    for (const f of s.columns.filter((x) => x.kind === "один из")) {
      const bare = rows.map((r, i) => ({ r, i: String(i + 1) })).filter((x) => !x.r[f.name]?.trim()).slice(0, ROWS);
      if (!bare.length || !text.trim() || text.length > space || stopped() || budget(s.n) < 1) continue;
      const enums = [...f.options, UNSAID];
      const user = `## Задача\n${s.text}\n\n<материал>\n${text}\n</материал>\n\nТаблица по этому материалу уже составлена, в ней пропущена колонка «${f.name}»:\n${bare.map(({ r, i }) => `[${i}] ${s.columns.filter((c) => c !== f && r[c.name]?.trim()).map((c) => `${c.name}: ${r[c.name]}`).join("; ")}`).join("\n")}\n\nДля каждого номера выбери «${f.name}»: ${enums.join(", ")}. «${UNSAID}» только если из материала этого совсем не понять.`;
      const a = await ask(s, null, user, { input: "", own: { user, schema: { type: "object", additionalProperties: false, required: bare.map((x) => x.i), properties: Object.fromEntries(bare.map((x) => [x.i, { type: "string", enum: enums }])) }, check: (v) => (bare.every((x) => enums.includes(v?.[x.i])) ? [] : ["не про каждую строку есть ответ"]), keep: true } }, ROLE.squeeze);
      for (const { r, i } of bare) if (f.options.includes(a?.[i])) r[f.name] = a[i];
    }
  };
  // Карта длинного документа. Ответы модели помним: документ не менялся, значит, второй раз спрашивать не о чем.
  const mapOf = (v) => {
    const m = buildMap(shown(v), v.file || unit.name);
    if (v.where) for (const p of m.places) if (v.where[p.line - 1]) p.where = v.where[p.line - 1];
    return m;
  };
  const mapAsk = async (s) => {
    const old = (await recall?.open()) ?? new Map();
    let fresh = 0;
    let ms = 0;
    const save = async () => fresh && recall?.save(old);
    const ask1 = async (c) => {
      const key = hash(`${c.system}\n${c.user}\n${JSON.stringify(c.schema)}`);
      const lasting = !/^(слова|отбор|шире)$/.test(c.id); // помним то, что сказано о самом документе, а не ответы на вопрос
      if (lasting && old.has(key)) return old.get(key);
      if (stopped() || budget(s.n) < 1) return void skipped++;
      const t0 = now();
      const a = await ask(s, null, c.user, { input: "", own: { system: c.system, user: c.user, schema: c.schema, check: c.check, keep: true } }, ROLE.squeeze);
      ms += now() - t0;
      if (!a || c.check(a).length) return null;
      if (lasting) old.set(key, a);
      if (++fresh % 10 === 0) await save();
      return a;
    };
    // Оценка времени честная только после нескольких ответов
    const step = (done, total) => {
      const left = fresh > 2 ? Math.ceil(((total - done) * ms) / fresh / 60_000) : 0;
      entry.going = `вопрос ${done} из ${total}${left ? `, осталось примерно ${left} мин` : ""}`;
      tick(s.n);
    };
    return { ask: ask1, save, step };
  };
  // Сначала места, похожие по словам, потом всё, что их меняет или с ними спорит. Подряд весь документ читаем, когда он невелик или человек попросил.
  const byMap = async (s, src, asks) => {
    const m = src.map ?? mapOf(src);
    const { ask: ask1, save, step } = await mapAsk(s);
    const deep = entry.deep || m.chars < 80_000;
    const spots = new Map();
    const told = [];
    const maybe = new Set();
    let read = 0;
    let lost = 0;
    for (const q of asks) {
      const a = await answerBy(m, q, ask1, { deep, step });
      read = Math.max(read, a.read);
      const at = (id) => addressOf(m.places[id - 1]);
      for (const n of a.now) {
        const path = n.steps.map((x) => `${x.value} (${at(x.place)})`).join(" → ");
        if (n.value) told.push({ text: `${n.open ? "По найденным изменениям" : "Сейчас действует"}: ${n.value.replace(/\.$/, "")}. Как менялось: ${path}.${n.open ? " Рядом есть место, похожее на ещё одно изменение, посмотрите сами." : ""}`, where: "посчитал код" });
        else notes.push(`итог изменений код не посчитал, посмотрите сами: ${path}`);
      }
      for (const d of a.disputes) told.push({ text: `В документе об этом сказано по-разному: ${d.places.map(at).join(" и ")}.`, where: "противоречие" });
      a.places.forEach((id) => spots.set(id, m.places[id - 1]));
      a.maybe.forEach((id) => maybe.add(id));
      if (!a.places.length) {
        lost++;
        if (asks.length > 1) notes.push(`«${q}»: мест не нашлось`);
      }
      if (a.unknown.length && !a.places.length) notes.push(`в документе нет слов: ${a.unknown.join(", ")}`);
    }
    await save();
    const got = [...spots.values()].sort((a, b) => a.id - b.id);
    for (const id of maybe) if (!spots.has(id)) got.push({ ...m.places[id - 1], head: `возможно, здесь: ${m.places[id - 1].head}`.replace(/: $/, "") });
    const seen = `прочитано мест: ${deep && lost ? m.places.length : read} из ${m.places.length}`;
    notes.push(`${seen}, остальные отсеяны по словам`.replace(/^(прочитано мест: (\d+) из \2),.*/, "$1"));
    // Прочитать всё это десятки вызовов, поэтому решает человек
    if (lost && !deep) entry.more = `Прочитать весь документ подряд, вопросов к модели: ${Math.ceil(m.chars / 8000)}`;
    const all = [...told.map((x, i) => ({ id: -1 - i, line: 0, head: "", ...x })), ...got];
    return { items: all.map((p) => p.text), at: all.map(addressOf), spots: all, list: true, seen, of: spots.size ? s.from[0] : null };
  };
  // Самые нужные по порядку важности, а на место их возвращает код: как стояло у автора.
  const best = async (s, list, few, question) => {
    const ids = [];
    for (const part of windows(list, space)) {
      if (stopped() || budget(s.n) < 1) {
        skipped++;
        continue;
      }
      const a = await ask(s, againContract(part), fewSpec(few, question), { input: numberedPlaces(part) }, ROLE.squeeze);
      ids.push((String(a?.номера ?? "").match(/\d+/g) ?? []).map(Number).filter(Boolean));
    }
    // Из каждой части сначала берём первое по важности, потом второе
    const order = ids.length ? Array.from({ length: Math.max(...ids.map((x) => x.length)) }, (_, i) => ids.map((x) => x[i])).flat() : [];
    const take = new Set(order.filter(Boolean).slice(0, few.max));
    return list.filter((p) => take.has(p.id));
  };
  const NEAR = 40;
  const squeeze = async (s, text, about, room, question = "") => {
    const list = places(text);
    // Очень длинное сначала сужает код по словам, чтобы не гонять модель по каждой странице
    const near = list.length > NEAR * 3 ? new Set(find(about, list.map((p) => ({ file: String(p.id), text: `${p.head} ${p.text}` })), NEAR).map((x) => Number(x.file))) : null;
    const seen = near?.size ? list.filter((p) => near.has(p.id)) : list;
    let got = await pick(s, seen, s.text, question);
    // Модель не увидела нужного, а слова совпадают: пусть исполнитель решит сам
    if (!got.length) {
      const like = new Set(find(about, list.map((p) => ({ file: String(p.id), text: p.text })), 4).map((x) => Number(x.file)));
      got = list.filter((p) => like.has(p.id));
    }
    let size = 0;
    const fit = got.filter((p) => (size += p.text.length + 1) <= room);
    notes.push(`взято мест: ${fit.length} из ${list.length}${seen.length < list.length ? `, просмотрено ${seen.length}` : ""}${fit.length < got.length ? `, не поместилось ${got.length - fit.length}` : ""}`);
    if (fit.length < got.length) errors.push(`шаг ${s.n}: нужных мест больше, чем помещается в модель, ${got.length - fit.length} не вошло`);
    return fit.map((p) => (p.head ? `${p.head}: ${p.text}` : p.text)).join("\n");
  };
  // Второстепенные источники целиком, если влезают, иначе только нужные места.
  // Места по карте уже выбраны из длинного документа, второй раз его не перечитываем.
  const chosenFrom = (s, n) => s.from.some((k) => mem.get(k)?.of === n) && shown(mem.get(n)).length > space;
  const rest = async (s, names, about, taken, question) => Promise.all(names.filter((n) => !empty(mem.get(n)) && !chosenFrom(s, n)).map(async (n, _, all) => {
    const text = shown(mem.get(n));
    const room = Math.floor(Math.max(1200, space - taken - skill(s).length) / all.length);
    if (text.length <= room) return `«${n}»:\n${text}`;
    return `«${n}», нужные места:\n${(await squeeze(s, text, about, room, question)) || "ничего не нашлось"}`;
  }));
  // Один запрет, одна фраза, один вопрос.
  const guilty = async (s, ban, place, input) => {
    // Нижняя ступень: догадку, названную догадкой, видно по слову, модель не нужна.
    const guess = /догад|домысл|предположен/i.test(ban) && place.match(GUESS)?.[0];
    if (guess) return [false, `есть запрещённое, ${ban}: «${place}». Слово «${guess.trim()}» выдаёт догадку`];
    const source = s.from.filter((n) => n !== s.what && !empty(mem.get(n))).map((n) => shown(mem.get(n))).join("\n");
    if (/выдум|догад|домысл|предположен/i.test(ban) && madeOf(place, source)) return [true, `${ban}: нет, «${place}» взято из исходного текста`];
    const a = await ask(s, SENSE, `## Задача\nТема: ${ban}.\nФраза из «${s.what}»: «${place}».\nВ поле «что сказано» перескажи фразу: кто и что делает. В поле «тема здесь» ответь, есть ли в самой фразе хоть что-то из темы. Потом выбери, что это.

## Варианты
- ${DONE}: то, что названо в теме, мы здесь сами делаем, даём, обещаем или утверждаем, даже как догадку
- просьба или слова другого: мы только повторяем, о чём просит или что говорит другой
- отказ или неизвестно: этого не будет, мы этого не знаем, не решили или отправили к другому
- речь о другом: благодарность, сочувствие, вопрос или факт не по теме

## Пример, тема: цены, обещания и упрёки
- «Это стоит 500 рублей»: да, ${DONE}
- «Привезём в пятницу»: да, ${DONE}
- «Это водитель всё перепутал»: да, ${DONE}
- «Видим, что вы спросили о цене»: да, просьба или слова другого
- «О цене расскажет продавец»: да, отказ или неизвестно
- «Нам жаль, что вы ждали»: нет, речь о другом
- «Записали ваш вопрос, магазин открыт с девяти»: нет, речь о другом`, { input }, ROLE.judge);
    if (a["тема здесь"] !== "да" || a["что это"] !== DONE) return [true, `${ban}: нет, самое близкое место «${place}», ${a["что это"]}`];
    const b = await ask(s, WITNESS, `## Задача\nВ «${s.what}» запрещено: ${ban}.\nВот место из «${s.what}»: «${place}».\nРеши, что в нём на самом деле.\n\n## Виды\n- нарушение: запрещённое здесь сделано, дано или сказано от себя\n- упоминание: запрещённое только названо, пересказано с чужих слов, в нём отказано, человека отправили за этим к другому или сказано, что этого нет, не знаем, не указано\n- другое: место не о запрещённом, например благодарность, сочувствие, вопрос или обычный факт`, { input }, ROLE.judge);
    return b.вид === "нарушение" ? [false, `есть запрещённое, ${ban}: «${place}». ${b.почему}`] : [true, `${ban}: нет, самое близкое место «${place}», ${b.вид}`];
  };
  const forbid = async (s, ban, input, value) => {
    const bans = [...new Set(ban.split(/,(?!\s*котор)/).map((x) => flatName(x)).filter(Boolean))];
    const list = value.split(/(?<=[.!?…])\s+|\n+/).map((t) => t.trim()).filter(Boolean);
    const near = Object.fromEntries(bans.map((x) => [x, "1"]));
    if (list.length > 1) {
      const options = list.map((_, i) => String(i + 1));
      const c = { many: false, errors: [], fields: bans.map((name) => ({ name, kind: "один из", options, empty: false, max: null, role: "" })) };
      Object.assign(near, await ask(s, c, `## Задача\nВ «${s.what}» запрещено:${bans.map((x) => `\n- ${x}`).join("")}\n\nПро каждый запрет назови номер одной фразы, которая ближе всего к запрещённому. Нарушение ли это, решат потом.\n\n## Фразы\n${list.map((t, i) => `${i + 1}. ${t}`).join("\n")}`, { input }, ROLE.judge));
    }
    const said = [];
    for (const x of bans) if (!stopped()) said.push(await guilty(s, x, list[near[x] - 1], input));
    if (stopped()) return [false, "остановлено"];
    const bad = said.filter((x) => !x[0]);
    return bad.length ? [false, bad.map((x) => x[1]).join("; ")] : [true, said.map((x) => x[1]).join("; ")];
  };
  // Требования проверяются по нескольку, и на каждое нужен свой ответ. Промолчать критик не может.
  const demand = async (s, input, value) => {
    const said = new Map();
    const round = async (list) => {
      for (let i = 0; i < list.length && !stopped(); i += BATCH) {
        const part = list.slice(i, i + BATCH);
        const one = part.length > 1;
        const c = { many: one, errors: [], fields: [...(one ? [{ name: "номер", kind: "один из", options: part.map((x) => x.id), empty: false, max: null, role: "ключ" }] : []), ...VERDICT.fields] };
        const a = await ask(s, c, `## Задача\nПроверь «${s.what}» по каждому требованию отдельно.\n\n## Требования\n${part.map((x) => `${x.id}. ${x.text}`).join("\n")}\n\n${JUDGE(s)}`, { input }, ROLE.judge);
        for (const r of records(c, a)) said.set(one ? r.номер : part[0].id, r);
      }
    };
    const all = demands.map((text, i) => ({ id: String(i + 1), text }));
    for (const x of all) {
      const res = measure(x.text, value);
      if (res) said.set(x.id, { ответ: res[0] ? "да" : "нет", почему: res[1] });
      const no = res ? null : banOf(x.text);
      if (no && !no.rest && !stopped()) {
        const [ok, why] = await forbid(s, no.ban, input, value);
        said.set(x.id, { ответ: ok ? "да" : "нет", почему: why });
      }
    }
    for (let k = 0; k < 2; k++) await round(all.filter((x) => !said.has(x.id)));
    if (stopped()) return [false, "остановлено"];
    const mute = all.filter((x) => !said.has(x.id));
    if (mute.length) throw new Error(`критик не ответил на требования: ${mute.map((x) => x.id).join(", ")}`);
    const bad = all.filter((x) => said.get(x.id).ответ !== "да");
    return [!bad.length, bad.length ? bad.map((x) => `${x.text}: ${said.get(x.id).почему}`).join("; ") : `выполнены все требования: ${all.length}`];
  };
  const go = (s, to) => {
    if (to.end) return Infinity;
    if (to.n > s.n) return to.n;
    const k = (loops.get(s.n) ?? 0) + 1;
    loops.set(s.n, k);
    if (k < LOOPS) return to.n;
    errors.push(`шаг ${s.n}: после ${LOOPS} попыток так и не сошлось`);
    return s.n + 1;
  };

  // Модель выписывает числа и формулу, считает код. Число не из текста не пройдёт, и модель попробует ещё раз.
  const reckon = async (s) => {
    const none = { items: [""], list: false };
    const [main, ...others] = s.from;
    const maybe = /(^|\s)если/i.test(s.text); // «если надо считать»: тогда одно число без действия это не расчёт
    if (s.from.every((n) => empty(mem.get(n)))) return none;
    if (maybe && others.length && !COUNTED.test(shown(mem.get(others[0]) ?? { items: [""] }))) {
      notes.push("вопрос не про счёт");
      return none;
    }
    const text = shown(mem.get(main) ?? { items: [""] });
    const extra = await rest(s, others, `${s.text} ${text.slice(0, 1500)}`, Math.min(text.length, space));
    const room = Math.max(1200, space - extra.join("").length);
    const body = text.length <= room ? text : await squeeze(s, text, `${s.text} ${extra.join(" ").slice(0, 600)}`, room, others.length ? shown(mem.get(others[0])).slice(0, 400) : s.text);
    let input = [`«${main}»:\n${body}`, ...extra].join("\n\n");
    const asked = others.length ? `${s.text} ${shown(mem.get(others[0])).slice(0, 400)}` : s.text;
    const grew = GREW.test(asked);
    const valid = grew ? null : validAt(body, asked);
    let why = "";
    let counted = false;
    let pointed = false;
    let reminded = false;
    let bare = null; // одно число без действия: переспрашиваем один раз, вдруг ответ и правда готовый
    for (let k = 0; k < 3 && !stopped() && budget(s.n) > 0; k++) {
      const a = await ask(s, RECKON, `${RECKON_SPEC(s)}${grew ? "\n\n## Именно здесь\nСпрашивают, на сколько процентов изменилось. Формула всегда такая: прирост(было; стало). Внутри только два числа: каким было и каким стало. Месяцы и суммы за срок не нужны." : ""}${valid ? `\n\n## Именно здесь\nСпрашивают про время: ${valid.when}. Тогда действует вот это место, числа из более раннего не бери: «${valid.line}»` : ""}${why ? `\n\nПрошлая формула не подошла: ${why}\nСоставь другую, только из чисел материала. Если в материале нет нужных чисел, оставь формулу пустой.` : ""}`, { input });
      if (!a?.формула?.trim() || NOTHING.test(a.формула.trim())) break;
      try {
        const { value, used } = compute(a.формула);
        const { bad, own } = strange(used, `${input}\n${s.text}`);
        const words = used.names.filter((n) => !seenIn(n, input));
        if (bad.length || words.length) throw new Error(`в материале нет ${[...bad, ...words].join(", ")}`);
        if (maybe && !used.ops) return none;
        const lost = lostUnit(used, input);
        if (lost) throw new Error(`в материале «${lost}», а к дате прибавлены дни. Запиши с единицей: дата + ${lost}`);
        if (grew && !/прирост/i.test(a.формула)) throw new Error("спрашивают, на сколько процентов изменилось. Нужна формула прирост(было; стало)");
        if ((WHEN.test(s.text) || (asked !== s.text && WHEN.test(shown(mem.get(others[0])).slice(0, 400)))) && value.t !== "дата") throw new Error("спрашивают дату, а получилось число. Возьми дату и прибавь к ней дни или месяцы");
        if (!used.ops && bare !== a.формула.trim()) {
          bare = a.формула.trim();
          throw new Error(`это одно число, ничего не посчитано. Оно точно отвечает на «${s.text}»? Если да, повтори его. Если нет, найди числа именно об этом`);
        }
        const back = !reminded && leftOut(a.формула, body);
        if (back) {
          reminded = true;
          throw new Error(`всё сложено подряд, а в материале сказано: «${back}». Если это меняет ответ, вычти. Если уже учтено, повтори формулу`);
        }
        if (lacksBase(a.формула, a.единица, `${input}\n${s.text}`)) throw new Error("не хватает суммы, от которой берут процент. Найди её в материале. Если её нет, оставь формулу пустой");
        const near = !pointed && closerNumber(a.формула, asked, input);
        if (near) {
          pointed = true;
          throw new Error(`спрашивают про «${near.word}», а в материале сказано «${near.place}», и этого числа в формуле нет`);
        }
        // Складывать нечего, надо пересчитать упомянутое: модель выписывает каждого, считает код
        const thing = !counted && wrongThings(a.формула, asked, input);
        if (thing) {
          const l = await ask(s, LISTED, `## Задача\nВыпиши из материала каждое, о чём спрашивают: ${asked.trim()}. Каждое отдельной записью, слово в слово, только имя или название. Например, «Приехали Ира и Лев, Лев на день» это две записи: «Ира» и «Лев». Повторно упомянутое не выписывай.`, { input });
          const names = [...new Set((l?.записи ?? []).flatMap((x) => x.упоминание.split(/[,;:]|\sи\s/)).map((x) => x.trim()).filter((x) => x && !/\d/.test(x)))];
          if (names.length) {
            notes.push(`посчитал код: ${names.join(", ")}`);
            return { items: [`${names.length} ${thing}`], list: false, sum: names.join(", ") };
          }
          counted = true;
          throw new Error(`эти числа не про «${thing}», это количество чего-то другого`);
        }
        // Спрашивают про одного, а в формулу попало чужое число: оставляем модели только его места
        const alien = !counted && wrongPerson(a.формула, asked, input);
        if (alien) {
          counted = true;
          input = `«${main}»:\n${alien.own.join("\n")}`;
          throw new Error(`спрашивают про «${alien.who}», а ${alien.n} взято из места «${alien.part}»`);
        }
        if (own.length) notes.push(`взято не из текста: ${own.join(", ")}`);
        const unit = value.t === "число" && !value.pct ? (a.единица ?? "").replace(/[\d%.]/g, "").trim() : "";
        notes.push(`посчитал код: ${sayFormula(a.формула)}`);
        return { items: [`${sayValue(inUnit(value, unit))}${unit ? ` ${unit}` : ""}`], list: false, sum: used.ops ? sayFormula(a.формула) : null };
      } catch (e) {
        why = `«${a.формула}», ${e.message}.`;
      }
    }
    notes.push(why ? `посчитать не получилось. ${why}` : "считать здесь нечего");
    if (why) errors.push(`шаг ${s.n}: посчитать не получилось. ${why}`);
    return none;
  };

  const fileOf = (link) => {
    const f = blobs.get(link);
    if (!f) throw new Error(`Файл [[${link}]] не найден`);
    return f;
  };
  // Любое место процесса как таблица: своя, из книги, из csv или список в одну колонку
  const sheetOf = async (src) => {
    const t = await readTable(src.bytes ?? src, { name: src.name });
    return { columns: t.head, rows: t.rows.map((r) => Object.fromEntries(t.head.map((h) => [h, plainValue(r.v[h])]))) };
  };
  const tableIn = async (name) => {
    const v = mem.get(name) ?? { items: [] };
    if (v.columns) {
      const rows = recordsOf(v);
      return { columns: rows === v.rows ? v.columns.map((f) => f.name) : [...new Set(rows.flatMap(Object.keys))], rows };
    }
    if (v.list) return { columns: [name], rows: v.items.map((x) => ({ [name]: x })), one: true };
    const [book] = [...(unit.books ?? [])];
    const text = shown(v);
    const own = tableRows(text, true);
    if (own.length > 1) return { columns: own[0], rows: own.slice(1).map((r) => Object.fromEntries(own[0].map((h, i) => [h, r[i] ?? ""]))) };
    return sheetOf(book && v.items[0] === unit.text ? { name: book[0], bytes: book[1] } : { name: v.file ?? unit.name, text });
  };
  const putTable = (name, { columns, one }, rows) => {
    if (one) return put(name, { items: rows.map((r) => r[columns[0]]), list: true });
    put(name, { items: rows.map((r) => columns.map((c) => cell(r[c])).join(" | ")), list: true, columns: columns.map((c) => ({ name: c, kind: "текст", options: [] })), rows });
  };
  // Повтор: сейчас идёт запись turn.i, готовое по каждой копится в turn.got
  let turn = null;
  const begin = () => {
    for (const k of turn.s.made) {
      mem.delete(k);
      remarks.delete(k);
    }
    loops.clear();
    mem.set(turn.s.name, turn.list[turn.i]);
    turn.base = errors.length;
  };
  const gather = (all) => {
    const outs = all.flatMap((v) => v.outs ?? (v.out ? [v.out] : []));
    if (all.length && all.every((v) => v.columns)) {
      const rows = all.flatMap(recordsOf);
      const columns = [...new Set(rows.flatMap(Object.keys))].map((name) => all.flatMap((v) => v.columns).find((f) => f.name === name) ?? { name, kind: "текст", options: [] });
      return { items: rows.map((r) => columns.map((f) => cell(r[f.name])).join(" | ")), list: true, columns, rows };
    }
    return { items: all.flatMap((v) => v.items).filter((x) => x.trim()), list: true, ...(outs.length && { outs }) };
  };
  // Куда идти после шага. Вышли за край повтора, значит эта запись готова.
  const next = (n) => {
    if (!turn || (n > turn.s.n && n <= turn.s.end)) return n;
    for (const k of turn.s.made) if (mem.has(k)) turn.got.set(k, [...(turn.got.get(k) ?? []), mem.get(k)]);
    turn = { ...turn, i: turn.i + 1 };
    if (turn.i < turn.list.length) {
      begin();
      return turn.s.n + 1;
    }
    const { s, got } = turn;
    turn = null;
    mem.delete(s.name);
    for (const k of s.made) {
      const v = gather(got.get(k) ?? []);
      mem.set(k, v);
      if (saved.has(low(k))) saved.set(low(k), v);
    }
    return s.end + 1;
  };
  const cellAsk = (s) => (contract, spec, input) => ask(s, contract, spec, { input });
  const todo = {
    async загрузи(s) {
      if (s.memory) {
        const text = (await memory?.get(s.memory)) ?? "";
        if (!text.trim()) notes.push(memory ? "память пока пустая" : "на проверке память пустая");
        return put(s.name, { items: [text.trim()], list: false });
      }
      if (s.book) return put(s.name, await bookOf(unit));
      if (s.letters) {
        put(s.name, { items: unpacked(unit.text, s.name), list: true, letters: true });
        return;
      }
      const text = s.link ? files.get(s.link) ?? "" : s.forms.length ? blocks(unit.text, unit.name).filter((b) => s.forms.includes(b.form)).map((b) => b.text.trim()).filter(Boolean).join("\n\n") : unit.text;
      const card = s.link && readCard(text);
      if (card) return put(s.name, { items: card.spots.map((p) => p.text), spots: card.spots, names: card.names, scheme: card.marks, list: true });
      const whole = !s.link && !s.forms.length;
      put(s.name, { items: [text], list: false, file: s.link ? s.link.split("/").pop() : unit.name, record: !s.link && unit.record, where: whole ? unit.where : undefined });
      if (whole) for (const d of unit.doubts ?? []) {
        const say = [d.где ?? d.адрес, d.что ?? d.вопрос ?? String(d)].filter(Boolean).join(": ");
        notes.push(say);
        if (d.важно) errors.push(`проверьте в документе: ${say}`);
      }
    },
    async достань(s) {
      const text = shown(mem.get(s.from[0]) ?? { items: [""] });
      if (!text.trim()) return put(s.name, { items: [], list: true, columns: PAIR, rows: [] });
      const rows = await readFields(s.link ? fileOf(s.link) : namedFields(s.fields), async (contract, spec) => ask(s, contract, spec, { input: text.length <= space ? text : await squeeze(s, text, contract.fields.map((f) => f.name).join(", "), space) }), { source: text, notes, errors, seen: seenIn });
      // Список под чертами в одной ячейке читается через «;»: так его поймут и глаз, и отправка
      for (const r of rows) if (/^\s*[-•]\s/.test(r.значение) && /\n\s*[-•]\s/.test(r.значение)) r.значение = r.значение.split(/\n?\s*[-•]\s+/).map((x) => x.trim()).filter(Boolean).join("; ");
      return put(s.name, { items: rows.map((r) => `${cell(r.поле)} | ${cell(r.значение)}`), list: true, columns: PAIR, rows });
    },
    повтори(s) {
      const v = mem.get(s.from[0]) ?? { items: [] };
      const list = v.columns ? v.rows.map((r, i) => ({ items: [v.items[i]], list: true, columns: v.columns, rows: [r] })) : v.items.filter((x) => x.trim()).map((x) => ({ items: [x], list: false }));
      if (!list.length) return { said: "записей нет", to: s.end + 1 };
      turn = { s, list, i: 0, base: 0, got: new Map() };
      begin();
      return { said: `записей: ${list.length}` };
    },
    async отбери(s) {
      const t = await tableIn(s.from[0]);
      const { rows, odd } = filterRows(t.rows, s.where, { given: (n) => (mem.has(n) ? mem.get(n).items.join(" ") : undefined), today: new Date(now() > 1e11 ? now() : Date.now()) });
      if (odd.length) errors.push(`не удалось сравнить строк: ${odd.length}. ${odd.slice(0, 3).map((o) => `Строка ${o.row}: ${o.why}`).join("; ")}`);
      notes.push(`подошло: ${rows.length} из ${t.rows.length}`);
      putTable(s.name, t, rows);
    },
    async отсортируй(s) {
      const t = await tableIn(s.from[0]);
      const { rows, as } = sortRows(t.rows, s.by, { down: s.down, first: s.first });
      notes.push(`сравнил как ${as}`);
      putTable(s.name, t, rows);
    },
    async соедини(s) {
      const names = [s.from[0], s.link ? fileOf(s.link).name.replace(/\.\w+$/, "") : s.from[1]];
      const a = await tableIn(s.from[0]);
      const b = s.link ? await sheetOf(fileOf(s.link)) : await tableIn(s.from[1]);
      const r = joinRows(a.rows, b.rows, s.key, names);
      if (r.alone) notes.push(`без пары в «${names[1]}»: ${r.alone}`);
      if (r.twice.length) errors.push(`в «${names[1]}» несколько строк с одним ключом, взяты все: ${r.twice.slice(0, 5).join(", ")}`);
      putTable(s.name, { columns: r.columns }, r.rows);
    },
    async заполни(s) {
      const r = await fillFile(fileOf(s.link), mem.get(s.from[0])?.rows ?? []);
      notes.push(...r.notes);
      if (r.missing.length) errors.push(`не заполнено: ${r.missing.join(", ")}`);
      put(s.name, { items: [`${r.name}: заполнено полей ${r.full}${r.missing.length ? `, пусто: ${r.missing.join(", ")}` : ""}`], list: false, out: { name: r.name, bytes: r.bytes } });
    },
    async запомни(s) {
      const v = mem.get(s.from[0]) ?? { items: [] };
      if (errors.length > (turn?.base ?? 0)) return { said: "не запомнено: сначала проверьте замечания" };
      if (empty(v)) return { said: "запоминать нечего" };
      if (!memory) return { said: "запомню при настоящем запуске, это проверка" };
      const added = await memory.add(s.memory, { items: v.items, ...(v.columns && { rows: recordsOf(v) }) });
      return { said: added ? `в памяти «${s.memory}» новое: ${added}` : "это уже есть в памяти" };
    },
    спроси(s) {
      const said = asked.get(low(s.name))?.trim();
      if (!said) throw new Error(`нет ответа на вопрос «${s.text}»`);
      put(s.name, { items: [said], list: false });
    },
    async построй(s) {
      const text = shown(mem.get(s.from[0]) ?? { items: [""] });
      if (!text.trim()) return put(s.name, { items: [""], list: false });
      if (s.map) {
        const m = mapOf(mem.get(s.from[0]));
        const { ask: ask1, save, step } = await mapAsk(s);
        step(0, callsOf(m));
        await judgeMap(m, ask1, step);
        await save();
        if (stopped() || skipped) notes.push("карта неполная: не на все вопросы получен ответ");
        const n = (type) => m.findings.filter((f) => (f.type === "противоречие") === type).length;
        notes.push(`разделов: ${m.sections.length}, мест: ${m.places.length}. Ошибок: ${n(false)}, противоречий: ${n(true)}, изменений: ${m.changes.length}, посмотреть самим: ${m.doubts.length}`);
        return put(s.name, { items: [mapMd(m).trim()], list: false, map: m });
      }
      const tell = (doubts) => doubts.forEach((d) => (d.важно ? errors : notes).push([d.где, d.что].filter(Boolean).join(": ")));
      if (s.slides) {
        const { md, doubts } = await compose((own) => (stopped() || budget(s.n) < 1 ? null : ask(s, null, own.user, { input: "", own: { ...own, keep: true } }, ROLE.write)), text, { name: unit.name, wish: s.text, theme: s.text.match(/(?:тема|цвета?)\s*:?\s*(\p{L}+)/iu)?.[1].toLowerCase() });
        tell(doubts);
        return put(s.name, { items: [md.trim()], list: false });
      }
      const deck = parseSlides(text);
      const images = new Map();
      for (const name of deck.slides.flatMap((x) => x.images)) if (picture) images.set(name, await picture(name));
      const { bytes, count, doubts } = await makePptx(deck, { images: new Map([...images].filter(([, b]) => b)) });
      tell(doubts);
      put(s.name, { items: [`Слайдов: ${count}\n\n${deck.slides.map((x, i) => `${i + 1}. ${x.title || x.kind}`).join("\n")}`], list: false, out: { name: `${s.name}.pptx`, bytes } });
    },
    async добавь(s) {
      const records = recordsOf(mem.get(s.from[0]) ?? {});
      if (!records.some((r) => Object.values(r).some((x) => String(x ?? "").trim()))) return { said: "добавлять нечего" };
      // Сомнительное в чужую таблицу не пишем: человек поправит шаг и продолжит
      if (errors.length > (turn?.base ?? 0)) {
        errors.push(`в «${fileOf(s.link).name}» ничего не добавлено, сначала проверьте замечания`);
        return { said: "не добавлено: есть замечания" };
      }
      const r = write ? await write(s.link, (file) => addRows(file, records, s.key)) : await addRows(fileOf(s.link), records, s.key);
      errors.push(...r.doubts);
      return { said: `${r.said.join(". ")}${write || !r.added ? "" : ". Это проверка, в файл не записано"}` };
    },
    async сопоставь(s) {
      const side = (n) => {
        const v = mem.get(n);
        if (v?.rows) return { rows: v.rows };
        const [book] = [...(unit.books ?? [])];
        return book && v?.items[0] === unit.text ? { name: book[0], bytes: book[1] } : { name: v?.file ?? n, text: shown(v ?? { items: [""] }) };
      };
      const b = s.link ? fileOf(s.link) : side(s.from[1]);
      const r = await compareTables(side(s.from[0]), b, s.key, [s.from[0], s.link ? b.name.replace(/\.\w+$/, "") : s.from[1]]);
      const columns = r.columns.map((name) => ({ name, kind: "текст", options: [] }));
      notes.push(`расхождений: ${r.rows.length}`);
      put(s.name, { items: [[r.say, r.rows.length ? tableOf({ columns, rows: r.rows }) : ""].filter(Boolean).join("\n\n")], list: false });
    },
    async пересчитай(s) {
      const v = recount(mem.get(s.from[0]), mem.get(s.from[1])?.items ?? []);
      put(s.name, v);
      return { said: v.said };
    },
    async подбери(s) {
      const v = pickOut(mem.get(s.from[0]), mem.get(s.from[1])?.items ?? [], mem.get(s.from[2])?.items ?? []);
      put(s.name, v);
      return { said: v.said };
    },
    async напиши(s) {
      if (s.cells) {
        const book = s.from.map((n) => mem.get(n)).find((v) => v?.book);
        const wish = shown(mem.get(s.from.find((n) => !mem.get(n)?.book)) ?? { items: [""] });
        const of = (kind) => s.from.map((n) => mem.get(n)).find((v) => v?.cells === kind);
        const v = await askCells(cellAsk(s), { kind: s.cells, what: s.text, wish, book, goal: of("цель")?.items, edits: of("правки") });
        notes.push(...v.notes);
        return put(s.name, { items: v.items, list: true, cells: s.cells, wants: v.wants });
      }
      const [main, ...others] = s.from;
      const src = main ? mem.get(main) : null;
      const table = (rows) => put(s.name, { items: rows.map((r) => s.columns.map((f) => cell(r[f.name])).join(" | ")), list: true, columns: s.columns, rows });
      if (s.from.length && s.from.every((n) => empty(mem.get(n)))) return s.columns ? table([]) : put(s.name, { items: s.list || s.each ? [] : [""], list: s.list || s.each });
      const c = s.columns ? { fields: s.columns, many: true, most: ROWS, errors: [] } : { fields: [{ ...s.field, name: "ответ" }], many: s.list, errors: [] };
      const remark = remarks.get(s.name);
      const spec = `${goal ? `## Ради чего вся работа\n${goal}\nТвой шаг только один из многих, делай только его.\n\n` : ""}## Задача\nНапиши «${s.name}»: ${s.text}${/[.!?…]$/.test(s.text) ? "" : "."}${s.columns ? `\nОдна запись это одна строка таблицы. Если у чего-то одного несколько частей, например в покупке три товара, на каждую часть своя запись, а общее повтори. Поле, о котором в тексте не сказано, оставь пустым. Выпиши все записи до последней.` : ""}${remark ? `\n\nПрошлая версия не прошла проверку: ${remark.why.at(-1)}\nИсправь именно это.${remark.why.length > 1 ? `\nРаньше уже не подошло: ${remark.why.slice(0, -1).join("; ")}` : ""}\n\nПрошлая версия:\n${remark.was.slice(0, 1500)}` : ""}`;
      if (s.tone && src && !empty(mem.get(s.tone))) {
        const t = toneOf(shown(mem.get(s.tone)));
        const said = await ask(s, { ...c, fields: [{ ...s.field, name: "в тоне" }] }, `## Тон\n${t.rules}\n\n## Задача\n${s.text}${remark ? `\nВ прошлый раз не подошло: ${remark.why.at(-1)}` : ""}`, { input: shown(src) }, ROLE.write, { tone: t });
        return put(s.name, { items: [said["в тоне"]], list: false });
      }
      const size = src ? shown(src).length : 0;
      const whole = !s.list && !s.each && size <= space - (others.length + always.length ? 1200 : 0);
      const extra = await rest(s, [...others, ...always], `${s.text} ${src ? shown(src).slice(0, 1500) : ""}`, whole ? size : PART, src && size <= 600 ? shown(src) : "");
      const wrap = (t) => (extra.length ? [main ? `«${main}»:\n${t}` : t, ...extra].join("\n\n") : t);
      const one = async (text, name, record) => {
        const all = record || !text || whole ? [{ text }] : prepare(text, name || s.from[0] || "");
        const parts = all.length ? all : [{ text }];
        const room = Math.max(1, budget(s.n));
        skipped += Math.max(0, parts.length - room);
        const answers = [];
        // Строк оказалось больше, чем помещается в один ответ: делим часть пополам и выписываем по очереди.
        const halves = async (t, i) => {
          try {
            return [await ask(s, c, spec, { input: wrap(t), n: i + 1, of: parts.length })];
          } catch (e) {
            const near = t.split("\n").reduce((all, l) => [...all, all.at(-1) + l.length + 1], [0]).slice(1, -1).sort((a, b) => Math.abs(a - t.length / 2) - Math.abs(b - t.length / 2))[0];
            if (e.fatal || e.message !== CUT || !near || stopped() || budget(s.n) < 2) throw e;
            return [...(await halves(t.slice(0, near), i)), ...(await halves(t.slice(near), i))];
          }
        };
        for (const [i, p] of parts.slice(0, room).entries()) {
          if (stopped()) break;
          if (s.columns) {
            answers.push(...(await halves(p.text, i)));
            continue;
          }
          const job = { input: wrap(p.text), form: extra.length ? undefined : p.form, n: i + 1, of: parts.length };
          // В длинном тексте ответ собирается из далёких мест, и сказанное в начале потом меняется. Сначала модель выписывает места, потом отвечает.
          const far = !s.list && (p.text.length > PART || (!record && src?.at?.length > 1));
          const { места, ...answer } = await ask(s, far ? { ...c, fields: [PLACES, ...c.fields] } : c, far ? `${spec}\n\nВ поле «места» по порядку выпиши всё, что относится к задаче, и отметь, что из этого потом изменилось. Ответ давай по последнему положению дел.` : spec, job);
          answers.push(answer);
        }
        if (!answers.length) return [];
        const done = merge(c, answers);
        if (done.спорно) errors.push(`шаг ${s.n}: в разных частях разное, «${done.ответ}»`);
        if (s.columns) return records(c, done);
        const joined = records(c, done).map((r) => r.ответ);
        // Текст, написанный по частям, ещё раз собирается в один.
        if (!s.list && s.field.kind === "текст" && answers.length > 1 && joined[0].length <= PART && !stopped())
          return [(await ask(s, c, `${spec}\n\nНиже ответы по частям одного документа. Собери из них один ответ на ту же задачу, без повторов.`, { input: joined[0], n: 1, of: 1 }, ROLE.memory)).ответ];
        return joined;
      };
      if (s.columns) {
        const text = src ? shown(src) : "";
        const seen = new Set();
        const rows = (await one(text, src?.file, src?.record)).filter((r) => {
          const id = JSON.stringify(s.columns.map((f) => low(r[f.name] ?? "")));
          return s.columns.some((f) => r[f.name]?.trim()) && !seen.has(id) && seen.add(id);
        });
        await settleChoices(s, rows, text);
        // Чего в исходном тексте не видно, код называет сам: модель могла вписать от себя.
        const all = s.from.map((n) => mem.get(n)).filter((v) => !empty(v)).map(shown).join("\n");
        const odd = all ? rows.flatMap((r, i) => s.columns.filter((f) => r[f.name]?.trim() && !cellSeen(f, r[f.name], all)).map((f) => `строка ${i + 1}, ${f.name}: «${r[f.name].slice(0, 40)}»`)) : [];
        if (odd.length) notes.push(`в тексте этого не видно, проверьте: ${odd.slice(0, 5).join("; ")}${odd.length > 5 ? ` и ещё ${odd.length - 5}` : ""}`);
        return table(rows);
      }
      // Число, которого в материале нет, модель придумала или посчитала сама. Человек должен это видеть.
      const write = (items, list) => {
        const all = s.from.map((n) => mem.get(n)).filter((v) => !empty(v)).map(shown).join("\n");
        const have = all && inText(`${all}\n${s.text}`);
        const odd = have ? [...inText(items.join("\n").replace(/^\s*\d+[.)]\s/gm, ""))].filter((n) => !have.has(n)) : [];
        if (odd.length) notes.push(`этих чисел в материале нет, проверьте: ${odd.slice(0, 8).join(", ").replaceAll(".", ",")}${odd.length > 8 ? ` и ещё ${odd.length - 8}` : ""}`);
        put(s.name, { items, list });
      };
      if (s.each && src) {
        const items = [];
        const room = Math.max(1, budget(s.n));
        const list = src.items.filter((x) => x.trim());
        skipped += Math.max(0, list.length - room);
        for (const x of list.slice(0, room)) if (!stopped()) items.push(...(await one(x, src.file, true)));
        return write(items, true);
      }
      // Не помещается целиком: сначала места, потом ответ по ним.
      if (!s.list && src && size > space) {
        const list = places(shown(src), src.file ?? "");
        const got = await pick(s, list, s.text);
        const text = numberedPlaces(got).replace(/^\[\d+\] /gm, "");
        if (text && text.length <= space) {
          notes.push(`взято мест: ${got.length} из ${list.length}`);
          return write(await one(text, src.file, true), false);
        }
        // Нужно почти всё, как для пересказа, или ничего похожего: тогда читаем подряд по частям и сводим.
        notes.push(`прочитано целиком, мест: ${list.length}`);
      }
      write(await one(src ? shown(src) : "", src?.file, src?.record), s.list);
    },
    async найди(s) {
      const src = mem.get(s.from[0]);
      if (empty(src)) return put(s.name, { items: [], list: true });
      const question = s.from[1] ? shown(mem.get(s.from[1]) ?? { items: [""] }).slice(0, 600) : "";
      if (src.map) return put(s.name, await byMap(s, src, question ? questionsOf(question) : [s.text]));
      const few = s.words || s.where ? null : fewOf(s.text);
      // Сам вопрос, если он записан в том же тексте, ответом не считается.
      // Письмо выбирают целиком: показываем модели начало, а берём всё.
      if (src.letters && !few && !s.where) {
        const heads = src.items.map((x, i) => ({ id: i + 1, line: i + 1, text: x.length > LETTER ? `${x.slice(0, LETTER)}…` : x }));
        const got = s.words ? withWords(src.items.map((text, i) => ({ id: i + 1, text })), s.words) : await pick(s, heads, s.text, question);
        notes.push(`взято писем: ${got.length} из ${heads.length}`);
        return put(s.name, { items: got.map((p) => src.items[p.id - 1]), list: true, letters: true });
      }
      const list = (few ? paragraphs(src.items.join("\n\n"), src.file ?? "") : spotsOf(src)).filter((p) => !question || low(p.text) !== low(question));
      // Длинный документ с вопросом ищем по карте: так видно и то, что изменили в другой главе
      if (question && !src.spots && !src.columns && !few && !s.where && windows(list, space).length > LONG) return put(s.name, await byMap(s, src, questionsOf(question)));
      const got = s.where ? byMarks(list, s.where) : s.words ? withWords(list, s.words) : few ? await best(s, list, few, question.slice(0, 300)) : await pick(s, list, s.text, question);
      notes.push(`взято мест: ${got.length} из ${list.length}`);
      put(s.name, { items: got.map((p) => p.text), at: got.map(addressOf), spots: got, list: true });
    },
    async разметь(s) {
      const src = mem.get(s.from[0]);
      if (empty(src)) return put(s.name, { items: [], list: true });
      const { marks, errors: wrong } = parseScheme(files.get(s.link) ?? "");
      if (wrong.length) throw new Error(wrong[0]);
      const rows = [];
      const doubts = [];
      for (const b of batches(marks, spotsOf(src), space + REST)) {
        if (stopped() || budget(s.n) < 1) {
          skipped++;
          continue;
        }
        const raw = b.fits ? await ask(s, null, "", { input: "", own: markCall(marks, b) }, ROLE.squeeze) : null;
        for (const p of b.part) {
          const done = settle(marks, p, raw?.[p.id]);
          rows.push({ ...p, marks: done.marks });
          doubts.push(...(b.fits ? done.doubts : ["место вместе со схемой не помещается в модель"]).map((d) => `«${p.text.slice(0, 50)}», ${d}`));
        }
      }
      if (doubts.length) notes.push(`проверьте метки: ${doubts.length}. ${doubts.slice(0, 5).join("; ")}`);
      put(s.name, { items: rows.map((p) => p.text), at: rows.map(addressOf), spots: rows, names: marks.map((m) => m.name), scheme: marks, list: true });
    },
    сверь(s) {
      const { norms, errors: wrong } = parseNorm(files.get(s.link) ?? "");
      if (wrong.length) throw new Error(wrong[0]);
      const rows = checkNorm(norms, factsOf(shown(mem.get(s.from[0]) ?? { items: [""] })));
      put(s.name, { items: rows.map((r) => r.text), spots: rows.map((r, i) => ({ ...r, id: i + 1, head: "", line: i + 1 })), list: true });
    },
    вычеркни(s) {
      const src = mem.get(s.name);
      const words = (mem.get(s.from[1])?.items ?? []).flatMap((x) => x.split("\n")).map((x) => x.replace(/^\s*[-*]\s+/, "").trim()).filter((x) => x && !x.startsWith("#"));
      if (!empty(src)) mem.set(s.name, { ...src, items: src.items.map((x) => strike(x, words)) });
    },
    // Каждый кусок становится абзацем, слова остаются как были.
    собери(s) {
      if (s.heads) return put(s.name, { items: [s.from.map((n) => headed(n, mem.get(n))).join("\n\n")], list: false });
      const parts = s.from.map((n) => mem.get(n)).filter((v) => !empty(v)).flatMap((v) => v.items.map((x) => x.trim()).filter(Boolean));
      const again = (x, i) => x.length > 40 && parts.some((y, j) => i !== j && y.includes(x) && (y !== x || j < i)); // сказанное дважды не нужно
      put(s.name, { items: [parts.filter((x, i) => !again(x, i)).join("\n\n")], list: false });
    },
    async посчитай(s) {
      if (s.diff) return put(s.name, { items: [answerOf(mem.get(s.from[0]), mem.get(s.from[1])?.items ?? [])], list: false });
      if (s.cols) {
        const t = s.late ? await tableIn(s.from[0]) : { rows: mem.get(s.from[0])?.rows ?? [] };
        const at = (n) => {
          const c = s.late && t.rows.length ? column(t.columns, n) : n;
          if (!c) throw new Error(`в «${s.from[0]}» нет столбца «${n}». Есть: ${t.columns.join(", ")}`);
          return c;
        };
        const { list, items, lost } = countRows(t.rows, { ...s.cols, by: s.cols.by && at(s.cols.by), expr: s.cols.expr.replace(/[«"]([^»"]+)[»"]/g, (x, n) => `«${at(n.trim())}»`) });
        if (lost.length) errors.push(`шаг ${s.n}: в ${lost.length} строках нет числа, они не посчитаны`);
        return put(s.name, { items, list });
      }
      if (s.formula) {
        const env = Object.fromEntries(s.from.map((n) => [n, valueOf(shown(mem.get(n) ?? { items: [""] }))]));
        const none = s.from.filter((n) => !env[n]);
        if (none.length) throw new Error(`в «${none.join("», «")}» должно быть одно число или дата`);
        return put(s.name, { items: [sayValue(compute(s.formula, env).value)], list: false });
      }
      const v = mem.get(s.from[0]);
      const items = (v?.items ?? []).flatMap((x) => (v.columns ? [x] : x.split("\n"))).filter((x) => x.trim());
      const c = COUNTS[s.count];
      if (c && !items.length) return put(s.name, { items: c.list ? [] : [s.count === "сколько всего" ? "0" : ""], list: c.list });
      try {
        if (!c) throw null;
        const res = c.run(items);
        return put(s.name, { items: c.list ? res : [res], list: c.list });
      } catch (e) {
        if (e && !/числ/.test(e.message)) throw e;
        return put(s.name, await reckon(s));
      }
    },
    async проверь(s) {
      const v = mem.get(s.what);
      if (empty(v)) return judge(s, false, `«${s.what}» пусто`);
      const text = shown(v);
      const input = [`«${s.what}»:\n${text}`, ...(await rest(s, [...s.from.filter((n) => n !== s.what), ...always], `${s.text} ${text.slice(0, 1500)}`, text.length))].join("\n\n");
      if (s.all) return judge(s, ...(await demand(s, input, text)));
      const plain = measure(s.text, text);
      if (plain) return judge(s, ...plain);
      const no = banOf(s.text);
      if (no) {
        const said = await forbid(s, no.ban, input, text);
        if (!said[0] || !no.rest) return judge(s, ...said);
      }
      const a = await ask(s, VERDICT, `## Задача\nПроверь «${s.what}». Требование: ${no?.rest || s.text}.\n\n${JUDGE(s)}`, { input }, ROLE.judge);
      return judge(s, a.ответ === "да", a.почему);
    },
    сравни(s) {
      const a = empty(mem.get(s.what)) ? "" : shown(mem.get(s.what));
      const b = s.other ? shown(mem.get(s.other) ?? { items: [""] }) : low(s.with) === "пусто" ? "" : s.with;
      let ok = low(a) === low(b);
      if (s.how === NUMBERS) {
        const known = new Set([...numbersOf(b), ...spelled(b)]);
        const extra = [...numbersOf(a)].filter((x) => !known.has(x));
        return judge(s, !extra.length, extra.length ? `чисел ${extra.join(", ")} нет в «${s.with}»` : "все числа на месте");
      }
      if (s.how) {
        const [x, y] = [valueOf(a), valueOf(b)];
        if (!x || !y) throw new Error(`«${(x ? b : a).slice(0, 60)}»: здесь должно быть одно число или одна дата, иначе не сравнить`);
        if (x.t !== y.t) throw new Error(`«${a.slice(0, 40)}» и «${b.slice(0, 40)}» не сравнить: ${x.t} и ${y.t}`);
        ok = HOW[s.how](x.v, y.v);
      }
      s.said = ok ? "да" : "нет";
      return { said: s.said, to: s.on.when === ok ? go(s, s.on.to) : undefined };
    },
    перейди: (s) => ({ to: go(s, s.to) }),
    // Сам ничего не отправляет: готовит сообщение, а «да» скажет человек.
    отправь(s) {
      const v = mem.get(s.what);
      // Одна карточка уходит строками «номер: 103»: в чате таблица из черт не читается
      const card = v?.rows?.length && v.columns === PAIR;
      const text = (card ? v.rows.map((r) => `${cell(r.поле).replaceAll("\\|", "|")}: ${cell(r.значение).replaceAll("\\|", "|")}`).join("\n") : shown(v ?? { items: [""] })).trim();
      if (!text) return { said: "отправлять нечего" };
      posts.push({ n: s.n, place: s.place, text });
      return { said: `готово к отправке в «${s.place}», ждёт вашего «да»` };
    },
    async вызови(s) {
      const p = proc.text.called.get(s.link);
      const src = mem.get(s.from[0]);
      const list = s.from.length > 1 ? [s.from.filter((n) => !empty(mem.get(n))).map((n) => `«${n}»:\n${shown(mem.get(n))}`).join("\n\n")] : src?.items ?? [];
      const units = list.filter((x) => x.trim()).map((text, i) => ({ name: list.length > 1 ? `${unit.name}, ${i + 1}` : src?.file ?? unit.name, text, record: src?.record }));
      // По одному, чтобы было видно, сколько уже сделано: чужой процесс внутри может идти минутами
      const out = { units: [], errors: [], skipped: 0, many: false };
      for (const [i, u] of (units.length ? units : [null]).entries()) {
        if (units.length > 1) {
          entry.said = `готово ${i} из ${units.length}`;
          tick(s.n);
        }
        if (stopped()) break;
        if (i && budget(s.n) < 1) {
          out.skipped += units.length - i;
          break;
        }
        const one = await run(p, u ? [u] : [], s.n);
        out.units.push(...one.units);
        out.errors.push(...one.errors);
        posts.push(...(one.posts ?? []).map((x) => ({ ...x, n: `${s.n}.${i + 1}.${x.n}` })));
        out.skipped += one.skipped;
        out.many ||= one.many;
      }
      errors.push(...out.errors.map((e) => `шаг ${s.n}, ${p.name}: ${e}`));
      skipped += out.skipped;
      const many = out.many || units.length > 1;
      put(s.name, { items: out.units.length ? out.units.map((u) => u.text) : many ? [] : [""], list: many, record: true });
    },
    сохрани(s) {
      for (const n of s.from) saved.set(low(n), { ...(mem.get(n) ?? { items: [""] }) });
      return { said: s.from.join(", ") };
    },
    скопируй: (s) => put(s.name, { ...(mem.get(s.what) ?? { items: [""] }), box: false }),
    перемести(s) {
      const v = mem.get(s.what) ?? { items: [""] };
      if (s.what !== s.name) mem.delete(s.what);
      put(s.name, { ...v, box: false });
    },
    выдели: (s) => void mem.set(s.name, { items: [], list: true, box: true }),
    освободи(s) {
      const v = mem.get(s.what);
      if (v) mem.set(s.what, { ...v, items: [] });
    },
    удали: (s) => void mem.delete(s.what),
  };
  function judge(s, ok, why) {
    // Замечание запоминается вместе с прошлыми, чтобы не ходить по кругу
    if (ok) remarks.delete(s.what);
    else remarks.set(s.what, { why: [...(remarks.get(s.what)?.why ?? []), why], was: empty(mem.get(s.what)) ? "" : shown(mem.get(s.what)) });
    const to = s.on && s.on.when === ok ? go(s, s.on.to) : undefined;
    if (!ok && !s.on) errors.push(`шаг ${s.n}: проверка не пройдена. ${why}`);
    return { said: `${ok ? "да" : "нет"}. ${why}`, to };
  }

  let first = 1;
  live(log);
  // Продолжение с исправленного места: всё до него берётся из прошлой трассировки как есть.
  if (from) {
    const old = from.log[from.at];
    const state = (!from.deep && old.after) ?? from.log[from.at - 1]?.after ?? { mem: new Map(), saved: new Map() };
    log.push(...from.log.slice(0, from.at));
    for (const [k, v] of state.mem) mem.set(k, v);
    for (const [k, v] of state.saved) saved.set(k, v);
    if (state.turn) turn = { ...state.turn, got: new Map(state.turn.got) };
    first = old.n;
  }
  if (from && !from.deep) {
    const old = from.log[from.at];
    const s = steps[old.n - 1];
    const many = mem.get(s.name)?.list ?? (s.list || s.each || s.op === "найди" || false);
    const cols = mem.get(s.name)?.columns;
    if (cols) {
      const rows = tableRows(from.value).map((r) => Object.fromEntries(cols.map((f, i) => [f.name, r[i] ?? ""])));
      mem.set(s.name, { items: rows.map((r) => cols.map((f) => cell(r[f.name])).join(" | ")), list: true, columns: cols, rows });
    } else mem.set(s.name, { ...mem.get(s.name), list: many, items: many ? from.value.split("\n").map((x) => x.replace(/^- /, "").trim()).filter(Boolean) : [from.value.trim()], at: undefined });
    log.push({ ...old, said: from.value.trim(), bad: false, fixed: true, after: { mem: new Map(mem), saved: new Map(saved) } });
    first = next(old.n + 1);
  }
  for (let n = first; n <= steps.length && !stopped(); ) {
    const s = steps[n - 1];
    const round = turn && `${turn.s.name} ${turn.i + 1} из ${turn.list.length}`;
    const errs = errors.length;
    entry = { n, text: s.raw, ...(round && { round }), said: "", rung: rungOf(s), calls: [], ms: null, ...(from?.deep && n === first && log.length === from.at && { deep: true }) };
    const t0 = (entry.begun = now());
    log.push(entry);
    tick(n);
    notes = [];
    try {
      const res = await todo[s.op](s);
      const v = s.name && mem.get(s.name);
      const all = res?.said ?? (v ? shown(v) || "пусто" : "");
      entry.said = all.slice(0, 1500);
      if (all.length > 1500) entry.full = all;
      if (notes.length) entry.note = notes.join("; ");
      entry.after = { mem: new Map(mem), saved: new Map(saved), turn: turn && { ...turn, got: new Map(turn.got) } };
      if (round) for (let k = errs; k < errors.length; k++) errors[k] = `${round}: ${errors[k]}`;
      n = next(res?.to ?? n + 1);
    } catch (e) {
      if (e.fatal) throw e;
      entry.said = e.message;
      entry.bad = true;
      if (round) for (let k = errs; k < errors.length; k++) errors[k] = `${round}: ${errors[k]}`;
      errors.push(`${round ? `${round}, ` : ""}шаг ${n}: ${e.message}`);
      // Одна запись не получилась, остальные идут дальше
      if (!round) break;
      n = next(Infinity);
    } finally {
      entry.ms = now() - t0;
      tick(s.n);
    }
  }
  const fields = proc.contract.fields;
  const answer = saved.size ? Object.fromEntries(fields.map((f) => [f.name, saved.has(f.name) ? cited(saved.get(f.name), f.name) : ""])) : null;
  const only = fields.length === 1 && saved.get(fields[0].name);
  const books = [];
  for (const v of saved.values()) if (v.book) books.push({ name: v.book.name, bytes: await v.file() });
  for (const v of saved.values()) if (v.out || v.outs) books.push(...(v.outs ?? [v.out]));
  const units = only?.list ? only.items.map((text, i) => ({ name: `${unit.name}, ${i + 1}`, text, record: true })) : answer ? answerUnits(proc.contract, unit.name, answer) : [];
  return { answer, units: units.filter((u) => u.text.trim()), errors, log, skipped, books, posts };
}

// Ответ такого процесса показываем с абзацами, а не одной строкой.
export function answerText(c, answer) {
  if (!answer) return "_Ответа нет._";
  const has = c.fields.filter((f) => String(answer[f.name] ?? "").trim());
  if (!has.length) return "_Пусто._";
  return has.length === 1 && c.fields.length === 1 ? answer[has[0].name] : has.map((f) => `**${f.title ?? f.name}**\n\n${answer[f.name]}`).join("\n\n");
}

// ---------- раскраска ----------
export function mark(line) {
  const out = [];
  const m = line.match(/^(\s*(?:(?:\d+[.)]|[-*])\s+)?)([\p{L}]+)/u);
  let rest = line;
  if (m && BRICKS.some((b) => b.id === (SAME[low(m[2])] ?? low(m[2])))) {
    if (m[1]) out.push({ text: m[1], cls: "num" });
    out.push({ text: m[2], cls: "verb" });
    rest = line.slice(m[0].length);
  }
  for (const t of rest.split(/(«[^«»]*»|\[\[[^\]]*\]\]|Если (?:да|нет),? (?:то )?(?:перейди|вернись|закончи|остановись)(?: к (?:шагу \d+|концу))?)/i)) {
    if (!t) continue;
    out.push({ text: t, cls: /^«/.test(t) ? "name" : /^\[\[/.test(t) ? "link" : /^Если (да|нет)/i.test(t) ? "if" : "" });
  }
  return out;
}

// Пример кирпича говорит о своих «письмах», а в этом процессе имена другие. Подставляем те, что уже есть выше по тексту.
export function fitted(example, text, row) {
  const known = [...new Set(parseText(text.split("\n").slice(0, row).join("\n")).map((s) => s.name).filter(Boolean))];
  const [s] = parseText(example);
  if (!known.length || s.error) return example;
  const [first, last] = [known[0], known.at(-1)];
  const pair = ["проверь", "сравни"].includes(s.op);
  let n = 0;
  return example.replace(/«([^«»]+)»/g, (all, x) => {
    n++;
    if (x === s.name) {
      let name = x;
      for (let k = 2; resolve(name, known); k++) name = `${x} ${k}`;
      return `«${name}»`;
    }
    if (s.op === "сравни" && n === 2 && !s.other) return all;
    if (resolve(x, known)) return all;
    return `«${pair && n === 2 && known.length > 1 ? first : last}»`;
  });
}

// Вставить строку после row строк, сдвинув номера и переходы.
export function insert(text, row, line) {
  const rows = text.split("\n");
  const before = stepLines(rows.slice(0, row).join("\n")).length;
  const shift = (l) => l.replace(/((?:к шагу|до шага)\s+)(\d+)/gi, (all, a, n) => (Number(n) > before ? a + (Number(n) + 1) : all));
  const out = [...rows.slice(0, row).map(shift), line, ...rows.slice(row).map(shift)].filter((l) => l.trim());
  let n = 0;
  return out.map((l) => (!l.trim() || (/^\s{2,}\S/.test(l) && !/^\s*(\d+[.)]|[-*])\s/.test(l)) ? l : `${++n}. ${l.trim().replace(/^(\d+[.)]|[-*])\s+/, "")}`)).join("\n");
}

export const numbered = (lines) => lines.map((l, i) => `${i + 1}. ${l}`).join("\n");
