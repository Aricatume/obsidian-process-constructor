// Поля ответа, записанные человеком как получится. Его слова остаются в спеке,
// а процесс работает по строгому виду, который отсюда выходит. Ошибок здесь нет: есть то, как поняли.
import { KINDS, contractMd, flat, isPlain, optionsOf, parseContract, sectionOf, tableRows } from "./contract.mjs";

const SECTION = "Поля ответа";
const low = (s) => s.toLowerCase().replaceAll("ё", "е");
const tidy = (s) => s.replace(/\s+/g, " ").replace(/^[\s,;:.()-]+|[\s,;:(-]+$/g, "").trim();
const strict = (name, kind, role) => parseContract(`## ${SECTION}\n| а | б | в |\n|---|---|---|\n| ${[name, kind, role].map((x) => x.replaceAll("|", "\\|")).join(" | ")} |`);

const MAY = /(?:можно|может)(?:\s+(?:быть|оставить|оставлять))?\s+пуст\p{L}*|пусто\s+можно|не\s*обязательн\p{L}*|если\s+(?:есть|указан\p{L}*|нет,?\s+(?:то\s+)?пусто)/iu;
const MUST = /пусто\s+нельзя|нельзя\s+(?:оставлять\s+)?пуст\p{L}*|(?:не\s+пусто|не\s+пустое|не\s+должно\s+быть\s+пуст\p{L}*)|(?<!не\s)(?<!не)обязательн\p{L}*/iu;
const MAX = /(?:до|не\s+больше|не\s+длиннее|максимум)\s+(\d+)\s*(знак\p{L}*|символ\p{L}*|букв\p{L}*|слов\p{L}*)/iu;
const SEVERAL = /^(?:несколько|все(?:\s+подходящ\p{L}+)?|любые|один\s+или\s+несколько)\s*(?:из|вариант\p{L}*)?\s*[:-]\s*(.+)$/iu;
const ONE = /^(?:(?:выбери(?:те)?|выбрать|выбор|выбираем|выбираю)\s+)?(?:(?:один|одна|одно|одну)\s+(?:из|вариант\s+из)|из|варианты?|вариант\s+из|категори[ия]|метк[аи])(?:\s+списка)?\s*:\s*(.+)$/iu;
const BY = [
  ["дословно", /^(?:дословно|слово\s+в\s+слово|цитат\p{L}*|точн\p{L}+\s+(?:цитат|копи|слов)\p{L}*|скопировать|копи\p{L}+\s+из\s+текста)/iu],
  ["число", /^(?:числ\p{L}*|цифр\p{L}*|сумм\p{L}*|количеств\p{L}*|сколько)(?![\p{L}])/iu],
  ["дата", /^дат[аыу](?![\p{L}])/iu],
];
const ASKING = /(?<![\p{L}])(?:кто|что|чем|чего|где|когда|как|какой|какая|какие|зачем|почему|сколько|о|об|про|для|если|есть|это|суть)(?![\p{L}])/iu;

// «спокойно / злится / нейтрально» и «да или нет» без слов «один из» тоже список вариантов
function bareList(s) {
  const hard = s.split(/\s*\/\s*|\s+или\s+/i);
  const all = hard.length > 1 ? hard.flatMap((x) => x.split(/\s*,\s*/)) : optionsOf(s);
  const ok = all.map(tidy).filter(Boolean);
  return ok.length >= (hard.length > 1 ? 2 : 3) && ok.every((x) => x.length <= 30 && x.split(" ").length <= 3 && !ASKING.test(x)) ? [...new Set(ok)] : null;
}

function understand(name, kind, role) {
  const exact = strict(name || "поле", kind, role);
  if (!exact.errors.length && !exact.fields[0].options.some((o) => /\sили\s/i.test(o))) return { ...exact.fields[0], must: false };
  const f = { name: name.toLowerCase(), kind: "текст", options: [], empty: false, max: null, role: "", about: "", must: false };
  let s = kind;
  const take = (re) => {
    const m = s.match(re);
    if (m) s = tidy(s.replace(m[0], " ").replace(/\s*;\s*(?=;|$)/g, ""));
    return m;
  };
  if (take(MUST)) f.must = true;
  else if (take(MAY)) f.empty = true;
  const max = take(MAX);
  if (max) f.max = Number(max[1]) * (/^слов/i.test(max[2]) ? 8 : 1);
  s = tidy(s);
  const own = tidy(role);
  if (/^(?:сверять|сверить|сверяем|проверять|проверить|сравнивать|сравнить|да|\+|✓|✔|x|х)$/iu.test(own)) f.role = "сверять";
  else if (/^(?:ключ|ключевое|главное)$/iu.test(own)) f.role = "ключ";
  const word = f.role || /^(?:не\s+(?:сверять|проверять|сравнивать)|нет|-|–|—|сам\p{L}*|глазами)?$/iu.test(own) ? "" : own;
  const plain = s.match(/^(?:текст\p{L}*|своими\s+словами|коротко|кратко)\s*[:;,]\s*(.+)$/iu);
  if (plain) s = plain[1];
  const scale = !plain && /оценк|балл|шкал|уровен|степен/iu.test(`${s} ${name}`) && s.match(/(\d+)\s*(?:до|-|–)\s*(\d+)/);
  const many = !plain && s.match(SEVERAL);
  const one = !plain && !many && s.match(ONE);
  const options = many || one ? optionsOf((many ?? one)[1].replace(/\s+или\s+/gi, ", ")).map(tidy).filter(Boolean) : plain ? null : /^да\s*[/,]\s*нет$/i.test(s) ? ["да", "нет"] : bareList(s);
  if (scale && scale[2] - scale[1] > 0 && scale[2] - scale[1] <= 10) Object.assign(f, { kind: "один из", options: Array.from({ length: scale[2] - scale[1] + 1 }, (_, i) => String(Number(scale[1]) + i)), about: s });
  else if (options && options.length > 1) Object.assign(f, { kind: many ? "несколько из" : "один из", options: [...new Set(options)], guess: !many && !one && !/[/]|\sили\s/i.test(s) && options.length > 2 });
  else {
    const hit = !plain && BY.find(([, re]) => re.test(s));
    if (hit) {
      f.kind = hit[0];
      const rest = tidy(s.replace(hit[1], ""));
      // «сумма к оплате» целиком и есть смысл, «число» само по себе нет
      f.about = rest ? (hit[0] === "дословно" ? rest : s) : "";
    } else f.about = /^(?:текст|своими\s+словами|коротко|кратко)$/iu.test(s) ? "" : s;
  }
  if (word) f.about = [f.about, word].filter(Boolean).join(", ");
  if (f.kind === "текст" && !f.max) f.max = 300;
  return f;
}

// Не таблица, а строки «- тональность: спокойно или злится». Тоже поля.
const linesOf = (text) => text.split("\n").map((l) => l.match(/^\s*(?:[-*•]|\d+[.)])?\s*\**([^:|*]{1,60}?)\**\s*(?::|\s[–—-]\s)\s*(.+)$/) ?? l.match(/^\s*(?:[-*•]|\d+[.)])\s*\**([^:|*]{1,60}?)\**\s*$/)).filter(Boolean).map((m) => [m[1].trim(), (m[2] ?? "").trim(), ""]);

export function readFields(md) {
  const text = sectionOf(md, [SECTION]) ?? "";
  const table = tableRows(text);
  const rows = table.length ? table : linesOf(text);
  const fields = [];
  const notes = [];
  for (const [name, kind = "", role = ""] of rows) {
    const f = understand(name, kind, role);
    if (fields.some((x) => x.name === f.name)) {
      notes.push(`Поле «${f.name}» записано дважды, беру первую строку.`);
      continue;
    }
    if (f.role === "ключ" && fields.some((x) => x.role === "ключ")) f.role = "сверять";
    fields.push(f);
  }
  if (!fields.length) {
    fields.push({ name: "ответ", kind: "текст", options: [], empty: false, max: null, role: "", about: "", must: false });
    notes.push("Полей в инструкции нет, поэтому ответ придёт обычным текстом. Добавьте поле, и он разложится по полям.");
  }
  const { many } = parseContract(md);
  return { fields, many, errors: [], notes, table: table.length > 0 };
}

// Как понято поле, одной строкой для человека
export function saidOf(f) {
  const list = f.options.join(", ");
  const base = {
    "один из": `выбираю одно: ${list}`,
    "несколько из": `отмечаю всё, что подходит: ${list}`,
    дословно: "беру из текста слово в слово",
    число: "нахожу число",
    дата: "нахожу дату",
    текст: "пишу коротко своими словами",
  }[f.kind];
  return [`${base}${f.about ? `: ${f.about}` : ""}`, f.empty && "если нет, оставляю пустым", f.must && "пустым не оставляю", f.role && "сверяю с примерами"].filter(Boolean).join(" · ");
}

// Задача говорит одно, таблица другое. Спрашиваем человека, а процесс тем временем работает.
export function clash(md, fields) {
  const rest = md.replace(/^---[\s\S]*?\n---\n/, "").split(/^(?=## )/m).filter((s) => !flat(s).startsWith(flat(`## ${SECTION}`))).join("");
  const lines = rest.split(/\n|(?<=[.!?])\s+/);
  return fields.filter((f) => f.must && lines.some((l) => /остав\p{L}*\s+(?:его\s+|ее\s+|её\s+)?пуст/iu.test(l) && low(l).includes(low(f.name).slice(0, Math.max(3, f.name.length - 1))))).map((f) => f.name);
}

// Человек выбрал «считать ошибкой»: убираем из текста только ту фразу, что велела оставлять пустым.
export function settle(md, name) {
  const stem = low(name).slice(0, Math.max(3, name.length - 1));
  return md.split("\n").map((l) => {
    if (/^\s*\|/.test(l) || !/остав\p{L}*\s+(?:его\s+|ее\s+|её\s+)?пуст/iu.test(l) || !low(l).includes(stem)) return l;
    return l.split(/(?<=[.!?])\s+/).filter((x) => !(/остав\p{L}*\s+(?:его\s+|ее\s+|её\s+)?пуст/iu.test(x) && low(x).includes(stem))).join(" ");
  }).filter((l, i, all) => l.trim() !== "" || all[i] === l).join("\n");
}

// Суть и пересказ каждый раз свои, списком их не сделать: тут и спрашивать нечего
export const canList = (f) => f.kind === "текст" && !!f.about && !/суть|смысл|кратк|коротк|пересказ|о\s+ч[её]м|объясн|почему|зачем|кто(?!\p{L})|имя|назван|адрес/iu.test(`${f.name} ${f.about}`);
const OFFER = { "один вариант": "один из", "несколько вариантов": "несколько из", "свободный текст": "текст" };
export function offerCall(p, f, sample) {
  const others = p.contract.fields.filter((x) => x !== f).map((x) => `${x.name}: ${saidOf(x)}`).join("\n");
  return {
    system: "Ты помогаешь настроить разбор текстов. Отвечай только в заданном виде, по-русски.",
    user: `Процесс: ${p.name}\n${others ? `\nДругие поля:\n${others}\n` : ""}\nНовое поле: ${f.name}\nЧто о нём написал человек: ${f.about}\n${sample ? `\n<примеры текстов>\n${sample}\n</примеры текстов>\n` : ""}
Реши, как лучше заполнять поле «${f.name}».
«один вариант»: значение всегда из короткого набора слов, и подходит одно. Например, настроение, срочность, категория.
«несколько вариантов»: набор короткий, но подойти может сразу несколько. Например, темы письма.
«свободный текст»: каждый раз своё. Например, суть, краткий пересказ, имя, причина.
Для списка назови от 3 до 6 вариантов: одно-два слова каждый, не пересекаются, покрывают обычные случаи. Для свободного текста список пустой.
Вид ответа: {"вид":"один вариант | несколько вариантов | свободный текст","варианты":["..."]}`,
    schema: { type: "object", additionalProperties: false, required: ["вид", "варианты"], properties: { вид: { type: "string", enum: Object.keys(OFFER) }, варианты: { type: "array", maxItems: 6, items: { type: "string", maxLength: 30 } } } },
    check: (a) => (a && OFFER[a.вид] && Array.isArray(a.варианты) ? [] : ["ответ не той формы"]),
  };
}
export function offerOf(a) {
  const options = [...new Set((a?.варианты ?? []).map((x) => tidy(String(x).replace(/[|;,]/g, " ")).toLowerCase()).filter(Boolean))];
  return OFFER[a?.вид] && OFFER[a.вид] !== "текст" && options.length > 1 ? { kind: OFFER[a.вид], options } : null;
}

// Правка одной строки. Остальные строки человека не трогаем.
export function setField(md, name, next) {
  const { fields, table } = readFields(md);
  const cell = (s) => String(s ?? "").replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
  const row = next && `| ${[next.name, next.kind, next.role ?? ""].map(cell).join(" | ")} |`;
  const all = md.replace(/\r\n/g, "\n").split("\n");
  const from = all.findIndex((l) => flat(l) === flat(`## ${SECTION}`));
  if (from < 0) return `${md.trimEnd()}\n\n## ${SECTION}\n| поле | что писать | проверка |\n|---|---|---|\n${row ?? ""}\n`;
  let to = all.findIndex((l, i) => i > from && /^## /.test(l));
  if (to < 0) to = all.length;
  if (!table) {
    const kept = tableRows(all.slice(from + 1, to).join("\n")).length || linesOf(all.slice(from + 1, to).join("\n")).length ? fields : [];
    const old = kept.filter((f) => f.name !== name).map((f) => ({ ...f, kind: f.kind }));
    const body = `${contractMd(old)}${row ? `\n${row}` : ""}`.replace("| вид |", "| что писать |");
    return [...all.slice(0, from + 1), body, "", ...all.slice(to)].join("\n");
  }
  const at = all.flatMap((l, i) => (i > from && i < to && /^\s*\|/.test(l) ? [i] : []));
  const same = at.slice(2).find((i) => flat(tableRows(["|а|", "|-|", all[i]].join("\n"))[0]?.[0] ?? "") === flat(name));
  if (name && same !== undefined) all.splice(same, 1, ...(row ? [row] : []));
  else if (row) all.splice(at.at(-1) + 1, 0, row);
  return all.join("\n");
}

export { KINDS, isPlain };
