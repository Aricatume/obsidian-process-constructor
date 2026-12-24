// Большой скилл или спека -> карточки для маленьких агентов, линия шагов и отчёт о покрытии.
//   1. cut      код режет источник на пронумерованные места, у каждого есть строки и заголовок
//   2. sift     сжиматель решает судьбу каждого места. Промолчать нельзя: код сверяет номера
//   3. audit    критик сравнивает каждую запись с оригиналом, неверные переделываются один раз
//   4. pack     код складывает записи в карточки, которые помещаются в один вызов
//   5. title    планировщик называет карточки
//   6. assemble код выстраивает линию и проверяет её тем же разбором, что и любой процесс
// Программы из источника не запускаются и в карточки не попадают.
import { body, flat } from "./contract.mjs";
import { cardMd, enlist } from "./cards.mjs";
import { hash } from "./kits.mjs";
import { tidy } from "./lora.mjs";
import { find, once } from "./run.mjs";
import { numbered } from "./text.mjs";

export const SIZE = { part: 2400, items: 7, item: 900, card: 800, rules: 8, steps: 8, extra: 2, notes: 3, checks: 6 };
const SQUEEZER = "сжиматель";
const CRITIC = "критик";
const PLANNER = "планировщик";
const WRITER = "исполнитель";
const STEP = "шаг";
const RULE = "правило";
const CHECK = "проверка";
const DROP = "отбросить";
const field = (name, kind, more) => ({ name, kind, options: [], empty: false, max: null, role: "", ...more });
const line = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// Бланк это пустые места в скобках, а не указания. Если резать его на шаги, модель примет образцы за работу.
export function isBlank(name, md) {
  if (/template|шаблон|бланк/i.test(name)) return true;
  if (/^---\n[\s\S]*?^description:/m.test(md)) return false;
  const lines = md.split("\n").filter((l) => l.trim() && !l.startsWith("#"));
  const gaps = lines.filter((l) => /\[[^\]\n]{3,}\](?![(:])/.test(l)).length;
  return gaps > 4 && gaps / lines.length > 0.22;
}

// ---------- 1. нарезка ----------
const PROSE = ["", "md", "markdown", "text", "txt"];
export function cut(source) {
  const md = source.replace(/\r\n/g, "\n");
  const shift = md.split("\n").length - body(md).split("\n").length;
  const front = md.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
  const prop = (k) => front.match(new RegExp(`^${k}:[ \\t]*(.*)$`, "m"))?.[1].trim().replace(/^["']|["']$/g, "") ?? "";
  const items = [];
  const heads = [];
  let cur = null;
  const flush = () => {
    if (cur && line(cur.text)) {
      const { text, ...x } = cur;
      const pieces = !x.drop && text.length > SIZE.item ? slice(text, SIZE.item) : [text];
      for (const p of pieces) items.push({ ...x, text: p.trim() });
    }
    cur = null;
  };
  const start = (n, text, more) => {
    flush();
    cur = { from: n, to: n, head: heads.filter(Boolean).join(" › "), text, ...more };
  };
  const lines = body(md).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const n = i + 1 + shift;
    const fence = l.match(/^\s*(`{3,}|~{3,})\s*([\w+-]*)/);
    if (fence) {
      let to = i + 1;
      while (to < lines.length && !lines[to].trim().startsWith(fence[1])) to++;
      const text = lines.slice(i + 1, to).join("\n");
      const prose = PROSE.includes(fence[2].toLowerCase());
      start(n, text, { to: Math.min(to, lines.length - 1) + 1 + shift, sample: prose, drop: prose ? undefined : "код, плагин его не запускает" });
      flush();
      i = to;
    } else if (/^\s*<!--/.test(l)) {
      let to = i;
      while (to < lines.length - 1 && !lines[to].includes("-->")) to++;
      start(n, lines.slice(i, to + 1).join("\n"), { to: to + 1 + shift, drop: "служебный комментарий" });
      flush();
      i = to;
    } else if (/^#{1,6}\s/.test(l)) {
      flush();
      const level = l.match(/^#+/)[0].length;
      heads.length = level;
      heads[level - 1] = line(l.slice(level));
      for (let k = 0; k < level; k++) heads[k] ??= "";
    } else if (!l.trim() || /^\s*([-*_])\1{2,}\s*$/.test(l)) {
      // пустая строка внутри пункта списка его не заканчивает
      if (!cur?.bullet || !/^\s{2,}\S/.test(lines[i + 1] ?? "")) flush();
    } else if (/^\s{0,3}([-*+]|\d+[.)])\s/.test(l) && !(cur?.bullet && /^\s{2,}/.test(l))) start(n, l.trim(), { bullet: true });
    else if (cur) {
      cur.text += `\n${l.trimEnd()}`;
      cur.to = n;
    } else start(n, l.trim());
  }
  flush();
  // Строка с двоеточием сама по себе ничего не значит, она поясняет следующий пункт.
  const out = [];
  let lead = null;
  for (const it of items) {
    if (!it.bullet && !it.drop && /:\**$/.test(it.text) && it.text.length < 200) {
      if (lead) out.push(lead);
      lead = it;
      continue;
    }
    if (lead && !it.drop && it.head === lead.head) out.push({ ...it, from: lead.from, text: `${lead.text}\n${it.text}` });
    else {
      if (lead) out.push(lead);
      out.push(it);
    }
    lead = null;
  }
  if (lead) out.push(lead);
  return { name: prop("name"), about: prop("description"), items: out.map((it, i) => ({ id: String(i + 1), ...it })) };
}

function slice(text, limit) {
  const out = [""];
  for (const l of text.split(/\n/).flatMap((l) => (l.length > limit ? l.match(new RegExp(`[\\s\\S]{1,${limit - 20}}(?:\\s|$)|[\\s\\S]{1,${limit}}`, "g")) : [l]))) {
    if (out.at(-1) && out.at(-1).length + l.length + 1 > limit) out.push("");
    out[out.length - 1] += `${out.at(-1) ? "\n" : ""}${l}`;
  }
  return out;
}

export function batch(items) {
  const out = [];
  let size = 0;
  for (const it of items) {
    if (!out.length || out.at(-1).length >= SIZE.items || size + it.text.length > SIZE.part) {
      out.push([]);
      size = 0;
    }
    out.at(-1).push(it);
    size += it.text.length + it.head.length;
  }
  return out;
}

// ---------- 2 и 3. судьба каждого места ----------
const show = (items) => {
  let head = null;
  return items.map((it) => {
    const h = it.head !== head && it.head ? `Раздел: ${it.head}\n` : "";
    head = it.head;
    return `${h}[${it.id}]${it.sample ? " (образец)" : ""} ${it.text}`;
  }).join("\n\n");
};
const digits = (s) => new Set(line(s).match(/\d+(?:[.,]\d+)?/g) ?? []);

const SIFT = `## Задача
Перед тобой куски большой инструкции. Реши судьбу каждого куска и перескажи его для маленькой модели.

## Судьба
- ${STEP}: действие, которое нужно выполнить в свою очередь
- ${RULE}: как это делать, чего нельзя, что делать в особом случае
- ${CHECK}: по чему видно, что готовый результат верен
- ${DROP}: команды терминала, запуск программ, работа с файлами и ветками, ссылки, реклама, повторы

## Правила
- «суть»: одно законченное указание по-русски, понятное без остальных кусков. До 220 знаков.
- Условие не теряй: «Если …, то …».
- Числа, имена и точные слова переноси как есть.
- От образца оставь то, из каких частей состоит результат.
- Для судьбы «${DROP}» в «суть» напиши причину.`;

const fates = (ids) => ({ many: true, errors: [], fields: [field("номер", "один из", { options: ids, role: "ключ" }), field("судьба", "один из", { options: [STEP, RULE, CHECK, DROP] }), field("суть", "текст", { max: 260 })] });
const marks = (ids) => ({ many: true, errors: [], fields: [field("номер", "один из", { options: ids, role: "ключ" }), field("почему", "текст", { max: 200 }), field("ответ", "один из", { options: ["да", "нет"] })] });

// Ответ по номерам. Негодные записи выбрасываются по одной, про пропущенные номера код спрашивает ещё раз.
async function keyed(ask, items, contractOf, spec, role, input) {
  const got = new Map();
  for (let round = 0; round < 2; round++) {
    const left = items.filter((x) => !got.has(x.id));
    if (!left.length) break;
    const one = left.length === 1;
    const c = contractOf(one ? [left[0].id, "-"] : left.map((x) => x.id));
    const res = await ask({ name: "разбор навыка", role, contract: c, spec: spec(left) }, { input: input(left) });
    for (const r of res.answer?.записи ?? []) if (left.some((x) => x.id === r?.номер) && !got.has(r.номер) && fine(c, r)) got.set(r.номер, r);
  }
  return got;
}
const fine = (c, r) => c.fields.every((f) => typeof r[f.name] === "string" && r[f.name].trim() && (!f.max || r[f.name].length <= f.max * 1.3) && (f.kind !== "один из" || f.options.includes(r[f.name])));

const wrongDigits = (it, gist) => {
  const has = digits(`${it.text} ${it.head}`);
  return [...digits(gist)].filter((d) => !has.has(d));
};

export async function sift(ask, items, remarks = new Map()) {
  const spec = (left) => {
    const bad = left.filter((x) => remarks.has(x.id));
    return SIFT + (bad.length ? `\n\n## Что было не так в прошлый раз\n${bad.map((x) => `- [${x.id}] ${remarks.get(x.id)}`).join("\n")}` : "");
  };
  const got = await keyed(ask, items, fates, spec, SQUEEZER, show);
  return items.map((it) => {
    const r = got.get(it.id);
    return r ? { ...it, fate: r.судьба, gist: line(r.суть) } : { ...it, fate: null, gist: "" };
  });
}

export async function audit(ask, items) {
  const spec = () => `## Задача
Сравни каждый кусок с его пересказом. Ответь «да», если пересказ верен, и «нет», если он искажает смысл, теряет условие или запрет, добавляет своё или важный кусок отброшен.
Куски про команды терминала, программы, файлы и ветки отбрасывать можно.
Сначала в поле «почему» коротко объясни, потом ответь.`;
  const input = (left) => left.map((it) => `[${it.id}] Кусок:\n${it.text}\nПересказ (${it.fate}): ${it.gist}`).join("\n\n");
  const got = await keyed(ask, items, marks, spec, CRITIC, input);
  const bad = new Map();
  for (const it of items) {
    const odd = it.fate === DROP ? [] : wrongDigits(it, it.gist);
    const r = got.get(it.id);
    if (odd.length) bad.set(it.id, `в куске нет чисел: ${odd.join(", ")}`);
    else if (!r) bad.set(it.id, "критик не ответил");
    else if (r.ответ === "нет") bad.set(it.id, r.почему);
  }
  return bad;
}

// ---------- 4. карточки ----------
const topOf = (head) => head.split(" › ").slice(0, 2).join(" › ");
export function pack(items) {
  const cards = [];
  for (const fate of [STEP, RULE, CHECK]) {
    const seen = new Set();
    let cur = null;
    for (const it of items.filter((x) => x.fate === fate)) {
      if (seen.has(flat(it.gist))) {
        it.same = true;
        continue;
      }
      seen.add(flat(it.gist));
      const size = cur ? cur.items.reduce((n, x) => n + x.gist.length + 3, 0) : 0;
      // новая карточка, когда прежняя полна или начался другой раздел, а в прежней уже есть что нести
      if (!cur || size + it.gist.length > SIZE.card || cur.items.length >= SIZE.rules || (topOf(cur.items.at(-1).head) !== topOf(it.head) && size > SIZE.card / 2)) cards.push((cur = { fate, agent: fate === CHECK ? CRITIC : WRITER, items: [] }));
      cur.items.push(it);
    }
  }
  return cards.map((c, i) => ({ id: String(i + 1), ...c }));
}

// ---------- 5. имена ----------
const NAMES = (ids) => ({ many: true, errors: [], fields: [field("номер", "один из", { options: ids, role: "ключ" }), field("название", "текст", { max: 50 }), field("когда", "текст", { max: 160 }), field("выдаёт", "текст", { max: 60 })] });
export async function title(ask, cards, about) {
  const spec = () => `## Задача
Назови карточки с указаниями для агентов.
- «название»: два-четыре слова, что агент делает
- «когда»: одно предложение, при какой работе карточка нужна
- «выдаёт»: одно-три слова, что получится, например «черновик» или «список вопросов»
${about ? `\nВсе карточки взяты из одной инструкции: ${about.slice(0, 400)}` : ""}`;
  const names = new Map();
  for (let i = 0; i < cards.length; i += 3) {
    const part = cards.slice(i, i + 3);
    for (const [k, v] of await keyed(ask, part, NAMES, spec, PLANNER, (left) => left.map((c) => `[${c.id}] Агент: ${c.agent}\n${c.items.map((x) => `- ${x.gist}`).join("\n")}`).join("\n\n"))) names.set(k, v);
  }
  const taken = new Set(["покрытие"]);
  return cards.map((c) => {
    const r = names.get(c.id);
    const clean = (s) => tidy(s).replace(/[\\/:*?<>#^]/g, " ").replace(/\s+/g, " ").trim();
    const base = clean(r?.название) || clean(c.items[0].head.split(" › ").at(-1)).slice(0, 50) || `Карточка ${c.id}`;
    let name = base;
    for (let n = 2; taken.has(flat(name)); n++) name = `${base} ${n}`;
    taken.add(flat(name));
    return { ...c, name, when: line(r?.когда) || line(about).slice(0, 160) || name, gives: clean(r?.выдаёт) };
  });
}

// ---------- 6. линия ----------
// linkOf(карточка) это ссылка на заметку. check(строки) возвращает замечания разбора.
export function assemble(cards, linkOf, check) {
  const steps = cards.filter((c) => c.fate === STEP);
  const rules = cards.filter((c) => c.fate === RULE);
  const checks = cards.filter((c) => c.fate === CHECK);
  const line = steps.slice(0, SIZE.steps).map((c) => ({ own: [c], gives: c.gives }));
  if (!line.length) line.push({ own: [], gives: "результат" });
  // Правило идёт к шагу, с которым у него больше общих слов, а если таких нет, то к последнему.
  const text = (c) => `${c.name} ${c.when} ${c.items.map((x) => x.gist).join(" ")}`;
  const spare = steps.slice(SIZE.steps);
  for (const r of rules) {
    const near = find(text(r), line.flatMap((s, i) => s.own.map((c) => ({ file: String(i), text: text(c) }))), 20).map((x) => Number(x.file));
    const to = [...near, ...line.map((_, i) => line.length - 1 - i)].find((i) => line[i].own.length < 1 + SIZE.extra);
    if (to === undefined) spare.push(r);
    else line[to].own.push(r);
  }
  // Правила, которым не хватило места, проходят через короткую выписку: что из них важно именно для этого задания.
  const rest = spare.filter((c) => c.fate === RULE);
  const notes = Array.from({ length: Math.min(SIZE.notes, Math.ceil(rest.length / (1 + SIZE.extra))) }, () => rest.splice(0, 1 + SIZE.extra));
  const left = [...spare.filter((c) => c.fate === STEP), ...rest, ...checks.slice(SIZE.checks)];
  const noted = notes.map((_, i) => `учесть${notes.length > 1 ? ` ${i + 1}` : ""}`);
  const build = (names) => {
    const last = names.at(-1);
    return [
      "Достань материал как «задание».",
      ...notes.map((own, i) => `Напиши список «${noted[i]}» по «задание»: до семи коротких пунктов, что из навыков касается именно этого задания, по навыку ${enlist(own.map(linkOf))}.`),
      ...line.map((s, i) => {
        const from = ["задание", ...(i === line.length - 1 ? [...names.slice(0, -1).slice(-3), ...noted] : i ? [names[i - 1]] : [])];
        const by = enlist(s.own.map(linkOf));
        return `Напиши «${names[i]}» по ${from.map((n) => `«${n}»`).join(" и ")}: ${i === line.length - 1 ? "готовый результат, который просят в задании" : "только эту часть работы"}${by ? `, по навыку ${by}` : ""}.`;
      }),
      ...checks.slice(0, SIZE.checks).map((c) => `Проверь «${last}» по «задание»: всё сделано по навыку ${linkOf(c)}. Если нет, вернись к «${last}».`),
      `Сохрани «${last}».`,
    ];
  };
  const own = line.map((s, i) => s.gives || `часть ${i + 1}`);
  const roots = own.map((n) => flat(n).split(" ").map((w) => w.slice(0, 5)).join(" "));
  const good = new Set([...roots, "задан", "учест"]).size === roots.length + 2;
  let lines = build(good ? own : own.map((_, i) => `часть ${i + 1}`));
  if (good && check(lines).length) lines = build(own.map((_, i) => `часть ${i + 1}`));
  return { lines, spare: left, issues: check(lines) };
}

// ---------- всё вместе ----------
export const estimate = (items) => {
  const parts = batch(items.filter((x) => !x.drop)).length;
  return parts * 2 + Math.ceil(parts / 2);
};

export async function compile(send, conn, source, { tell = () => {}, stopped = () => false, cache = new Map() } = {}) {
  const src = cut(source);
  const kept = src.items.filter((x) => !x.drop);
  if (!kept.length) throw new Error("В этой заметке нет текста, который можно разобрать");
  const halt = () => {
    if (stopped()) throw new Error("stop");
  };
  const ask = (p, job) => {
    halt();
    return once(send, conn, { needs: [], forms: [], ...p }, job);
  };
  const done = new Map(src.items.filter((x) => x.drop).map((x) => [x.id, { ...x, fate: DROP, gist: x.drop }]));
  const parts = batch(kept);
  for (const [i, part] of parts.entries()) {
    const where = parts.length > 1 ? `, часть ${i + 1} из ${parts.length}` : "";
    tell(`Выписываю указания${where}`, SQUEEZER);
    const memo = hash(`${conn.kind} ${conn.url} ${conn.model}\n${show(part)}`);
    if (cache.has(memo)) {
      cache.get(memo).forEach((x, k) => done.set(part[k].id, { ...part[k], ...x }));
      continue;
    }
    let out = await sift(ask, part);
    const judged = out.filter((x) => x.fate);
    tell(`Сверяю с оригиналом${where}`, CRITIC);
    const bad = judged.length ? await audit(ask, judged) : new Map();
    if (bad.size) {
      tell(`Переделываю неточное${where}`, SQUEEZER);
      const again = await sift(ask, judged.filter((x) => bad.has(x.id)), bad);
      const by = new Map(again.filter((x) => x.fate).map((x) => [x.id, x]));
      tell(`Сверяю ещё раз${where}`, CRITIC);
      const still = by.size ? await audit(ask, [...by.values()]) : new Map();
      out = out.map((x) => (bad.has(x.id) ? { ...(by.get(x.id) ?? x), doubt: by.has(x.id) ? still.get(x.id) : bad.get(x.id) } : x));
    }
    // Спорное не выбрасываем молча и в карточки не кладём: его решает человек.
    out.forEach((x) => done.set(x.id, x));
    if (out.every((x) => x.fate)) cache.set(memo, out.map(({ fate, gist, doubt }) => ({ fate, gist, doubt })));
  }
  const items = src.items.map((x) => done.get(x.id));
  const cards = pack(items.filter((x) => !x.doubt));
  if (!cards.length) throw new Error("Не нашлось ни одного указания. Возможно, это не инструкция, или модель не справилась");
  tell("Называю карточки", PLANNER);
  return { name: src.name, about: src.about, items, cards: await title(ask, cards, src.about) };
}

export function filesOf({ items, cards, about }, { title: name, cardsDir, source, license, model, check }) {
  const linkOf = (c) => `[[${cardsDir}/${c.name}|${c.name}]]`;
  const { lines, spare, issues } = assemble(cards, linkOf, (l) => check(l, cards.map((c) => `${cardsDir}/${c.name}`)));
  const home = new Map(cards.flatMap((c) => c.items.map((x) => [x.id, c])));
  const notes = Object.fromEntries(cards.map((c) => [`${c.name}.md`, cardMd({ name: c.name, agent: c.agent, source, license, when: c.when, rules: c.items.map((x) => x.gist) })]));
  const esc = (s) => line(s).replaceAll("|", "\\|");
  const cell = (c) => `[[${cardsDir}/${c.name}\\|${c.name}]]`;
  const count = { kept: 0, drop: 0, doubt: 0, lost: 0 };
  const rows = items.map((x) => {
    let where;
    if (!x.fate) (where = "**не разобрано**"), count.lost++;
    else if (x.doubt) (where = `**спорно:** ${esc(x.doubt)}`), count.doubt++;
    else if (x.fate === DROP) (where = `отброшено: ${esc(x.gist)}`), count.drop++;
    else (where = x.same ? "повтор" : cell(home.get(x.id))), count.kept++;
    return `| ${x.from}–${x.to} | ${esc(x.text).slice(0, 110)} | ${x.fate === DROP || !x.fate ? "" : esc(x.gist)} | ${where} |`;
  });
  const spec = `---
шаблон: ход
источник: ${JSON.stringify(source)}
модель: ${JSON.stringify(model || "")}
повторов: 3
---
# ${name}

${line(about).slice(0, 300) || "Собрано из большой инструкции."} Откуда что взялось: [[${cardsDir}/покрытие|покрытие]].

## Ход
${numbered(lines)}
${spare.length ? `\n## Навыки, которые не вошли в ход\n${spare.map((c) => `- ${linkOf(c)}`).join("\n")}\n` : ""}`;
  notes["покрытие.md"] = `# Покрытие: ${name}

Источник: ${source}${license ? `. Лицензия: ${license}` : ""}

Всего мест: ${items.length}. В карточках: ${count.kept}. Отброшено с причиной: ${count.drop}. Спорных: ${count.doubt}. Не разобрано: ${count.lost}.
${count.doubt + count.lost ? "\nСпорные и неразобранные места в карточки не попали. Посмотрите их сами и допишите нужное.\n" : ""}
| строки | в оригинале | как понято | куда попало |
|---|---|---|---|
${rows.join("\n")}
`;
  return { spec, notes, count, spare, issues };
}
