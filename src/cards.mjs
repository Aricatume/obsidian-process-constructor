// Навык это короткая карточка для одного агента. Большие спеки и скиллы сюда целиком не попадают,
// их сначала раскладывает compile.mjs.
//   агент  -> кому карточка адресована
//   Когда  -> по этому разделу её находят
//   Что сказать агенту -> только это видит модель
import { sectionOf } from "./contract.mjs";
import { find, once } from "./run.mjs";
import { insert, numbered, parseText, stepLines } from "./text.mjs";

const WRITER = "исполнитель";
const CRITIC = "критик";
const PLANNER = "планировщик";
const SHORT = 8; // длина короткого списка, из которого выбирает модель
const flatLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const yesNo = { name: "годится", kind: "один из", options: ["да", "нет"], empty: false, max: null, role: "" };
const keyOf = (options) => ({ name: "номер", kind: "один из", options, empty: false, max: null, role: "ключ" });
const textOf = (name, max, empty = false) => ({ name, kind: "текст", options: [], empty, max, role: "" });

export function parseCard(md, name) {
  const front = md.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const prop = (k) => front.match(new RegExp(`^${k}:[ \\t]*"?([^"\\n]*)`, "m"))?.[1].trim() ?? "";
  const agent = prop("агент").toLowerCase();
  const text = sectionOf(md, ["Что сказать агенту"]);
  if (!agent || !text) return null;
  return { name: md.match(/^# (.+)$/m)?.[1].trim() ?? name, agent, source: prop("источник"), when: flatLine(sectionOf(md, ["Когда"])), text };
}

export const cardMd = ({ name, agent, source, license, when, rules }) => `---
агент: ${agent}
источник: ${JSON.stringify(source ?? "")}
лицензия: ${JSON.stringify(license ?? "")}
---
# ${name}

## Когда
${when}

## Что сказать агенту
${rules.map((r) => `- ${r}`).join("\n")}
`;

// Код сужает реестр до короткого списка, модель отвечает про каждую карточку «да» или «нет».
export async function pick(send, conn, cards, task, max = 2) {
  const near = [WRITER, CRITIC].flatMap((agent) => {
    const mine = cards.filter((c) => c.agent === agent);
    const by = new Map(mine.map((c) => [c.link, c]));
    return find(task, mine.map((c) => ({ file: c.link, text: `${c.name}. ${c.when}` })), SHORT / 2).map((x) => by.get(x.file));
  }).filter((c, i, all) => all.indexOf(c) === i);
  if (!near.length) return [];
  const one = near.length === 1;
  const contract = { many: !one, errors: [], fields: [...(one ? [] : [keyOf(near.map((_, i) => String(i + 1)))]), yesNo] };
  const spec = `## Задача\nРеши про каждый навык, нужен ли он агенту для этой работы. «Да» только если работа прямо о том, что написано в «когда».\n\n## Навыки\n${near.map((c, i) => `${i + 1}. ${c.name}. Когда: ${c.when}`).join("\n")}`;
  const res = await once(send, conn, { name: "выбор навыков", role: PLANNER, contract, spec }, { input: task.slice(0, 3000) });
  if (res.errors.length) return [];
  const yes = near.filter((_, i) => (one ? res.answer : res.answer.записи.find((r) => r.номер === String(i + 1)))?.годится === "да");
  return [WRITER, CRITIC].flatMap((a) => yes.filter((c) => c.agent === a).slice(0, max));
}

const linkTo = (c) => (c.link === c.name ? `[[${c.name}]]` : `[[${c.link}|${c.name}]]`);
export const enlist = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} и ${a.at(-1)}` : a[0] ?? "");
const say = (cards) => enlist(cards.map(linkTo));

// Ради чего всё затевалось: сохранённое, которое уже проверяют, а если такого нет, то последнее написанное из сохранённого.
function goalOf(steps) {
  const saved = new Set(steps.filter((s) => s.op === "сохрани").flatMap((s) => s.from ?? []));
  const made = steps.filter((s) => s.op === "напиши" && saved.has(s.name));
  return made.findLast((m) => steps.some((s) => s.op === "проверь" && s.what === m.name)) ?? made.at(-1);
}

const saved = (steps) => new Set(steps.filter((s) => s.op === "сохрани").flatMap((s) => s.from ?? []));
export const several = (steps) => !steps.some((s) => s.op === "проверь") && steps.filter((s) => s.op === "напиши" && saved(steps).has(s.name)).length > 1;

// Навыки дописываются в строки, которые уже есть.
export function equip(lines, cards) {
  const steps = parseText(numbered(lines));
  const goal = goalOf(steps);
  const add = (i, list) => {
    if (!list.length) return;
    const m = lines[i].match(/^([\s\S]*?)(\.\s*Колонки:[\s\S]*)$/i) ?? lines[i].match(/^([\s\S]*?)(\.?\s*Если\s+(?:да|нет)[^«»]*(?:«[^«»]*»)?[^«»]*)$/i);
    const [head, tail] = m ? [m[1], m[2]] : [lines[i].replace(/\.\s*$/, ""), "."];
    lines[i] = `${head}, по навыку ${say(list)}${tail}`;
  };
  lines = [...lines];
  if (!goal) return lines;
  add(goal.n - 1, cards.filter((c) => c.agent === WRITER));
  const check = steps.findLast((s) => s.op === "проверь" && !s.error && !s.all && s.what === goal.name);
  if (check) add(check.n - 1, cards.filter((c) => c.agent === CRITIC));
  return lines;
}

// Перед «Сохрани» встаёт проверка по всем требованиям. Таблицу проверяет код: виды колонок и есть ли значения в тексте.
export function guard(lines) {
  const steps = parseText(numbered(lines));
  const goal = goalOf(steps);
  if (goal?.columns) return lines;
  if (!goal || steps.some((s) => s.all)) return lines;
  // Несколько самостоятельных ответов: требования ко всем сразу одному из них не выполнить, он ходил бы по кругу.
  if (several(steps)) return lines;
  const save = steps.find((s) => s.op === "сохрани" && s.from.includes(goal.name) && s.n > goal.n);
  if (!save) return lines;
  const base = goal.from?.find((n) => n !== goal.name);
  return stepLines(insert(numbered(lines), save.n - 1, `Проверь «${goal.name}»${base ? ` по «${base}»` : ""}: все требования. Если нет, вернись к «${goal.name}».`)).map((l) => l.text);
}

// Запрет человека и так первым стоит в требованиях. Отдельный шаг с ним же спрашивал бы модель о том же второй раз,
// поэтому остаётся один шаг «все требования», а остальное из убранного шага становится требованием.
export function fold(lines) {
  const steps = parseText(numbered(lines));
  const goal = goalOf(steps);
  const all = steps.find((s) => s.all && s.what === goal?.name);
  const twin = all && steps.filter((s) => s.op === "проверь" && !s.all && s.what === goal.name && (!all.from?.length || String(s.from) === String(all.from)) && /нет такого:\s*\{чего не допускать\}/i.test(s.raw));
  if (!twin?.length || twin.some((s) => steps.some((x) => (x.on?.to ?? x.to)?.n))) return { lines, moved: [] };
  const moved = twin.map((s) => s.text.replace(/[,;]?\s*(и\s+)?(в (нём|ней|них)\s+)?нет такого:.*$/i, "").trim()).filter(Boolean);
  const one = twin[0].raw.replace(/:\s*[\s\S]*?(\.\s*Если\s+нет)/i, ": все требования$1");
  return { lines: lines.flatMap((l, i) => (i + 1 === twin[0].n ? [one] : i + 1 === all.n || twin.some((s) => s.n === i + 1) ? [] : [l])), moved };
}

const BAN = /^(нет|без|не(?!\s+(больше|более|меньше|менее|длиннее|короче)))(?=\s)|(^|\s)(нет|отсутству\S*|не содерж\S*|не должно)(?=\s)/i;
export async function demands(send, conn, { task, lines, avoid, ban }) {
  // Один запрет, проверенный дважды, гоняет исполнителя по кругу
  const banned = ban || lines.some((l) => /нет такого/i.test(l));
  const contract = { many: true, errors: [], fields: [textOf("требование", 160)] };
  const spec = `## Задача\nПридумай от трёх до пяти требований к готовому результату. По ним потом проверят каждый ответ.\n\n## Правила\n- На каждое требование можно ответить «да» или «нет», глядя только на результат и исходный материал.\n- Одно требование проверяет одну вещь.\n- Требуй только того, что человек сказал или без чего результат бесполезен.\n- Не пиши «тёплый», «короткий», «понятный»: скажи, по чему это видно. Размер пиши числом: «не больше трёх предложений».
- Называй то, что должно быть в результате, а не чувство от него: «названа причина отказа», «есть срок», «назван следующий шаг».${banned ? "\n- Запреты уже проверяет отдельный шаг. Здесь только то, что в результате должно быть." : ""}\n\n## Шаги процесса\n${numbered(lines)}`;
  const res = await once(send, conn, { name: "требования", role: CRITIC, contract, spec }, { input: task.slice(0, 3000) });
  const got = res.errors.length ? [] : res.answer.записи.map((r) => flatLine(r.требование).replace(/\.$/, "")).filter((r) => !banned || !BAN.test(r)).slice(0, 5);
  return [...(avoid ? [`Нет такого: ${avoid}`] : []), ...got];
}

export const SORTS = ["обычный", "крайний", "ловушка"];
export async function samples(send, conn, { task, lines, traps }) {
  const contract = { many: true, errors: [], fields: [{ ...keyOf(SORTS), name: "случай" }, textOf("вход", 700)] };
  const spec = `## Задача\nПридумай три примера материала, на которых можно испытать процесс. Пиши сам материал, каким его принесёт человек, а не рассказ о нём и не ответ.\n- обычный: такой, какой бывает чаще всего\n- крайний: очень короткий, неполный или сбивчивый\n- ловушка: такой, на котором легко ошибиться${traps ? `, например: ${traps}` : ""}\n\nИмена и числа выдумай.\n\n## О чём процесс\n${task.slice(0, 3000)}\n\n## Шаги процесса\n${numbered(lines)}`;
  // Описание процесса это не материал: иначе маленькая модель возвращает его вместо примера.
  const res = await once(send, conn, { name: "примеры", role: PLANNER, contract, spec }, { input: `Нужны три случая: ${SORTS.join(", ")}.` });
  const own = flatLine(task).slice(0, 40);
  return res.errors.length ? [] : res.answer.записи.filter((r) => !flatLine(r.вход).includes(own)).map((r) => ({ sort: r.случай, input: r.вход }));
}
