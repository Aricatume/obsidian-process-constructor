import assert from "node:assert/strict";
import { test } from "node:test";
import * as Cards from "./src/cards.mjs";
import * as C from "./src/contract.mjs";
import * as K from "./src/core.mjs";
import * as L from "./src/library.mjs";
import * as Lora from "./src/lora.mjs";
import * as LLM from "./src/llm.mjs";
import * as R from "./src/run.mjs";
import * as T from "./src/text.mjs";

const make = (lines, more = {}) => {
  const steps = T.parseText(Array.isArray(lines) ? T.numbered(lines) : lines);
  const called = more.called ?? new Map();
  const { issues, gives } = T.link(steps, { called, loaded: new Set((more.files ?? new Map()).keys()), signature: K.signature });
  return { name: more.name ?? "п", folder: "п/п", contract: gives, needs: [], forms: [], text: { steps, issues, called, files: more.files ?? new Map(), context: more.context ?? [], rules: more.rules ?? "" } };
};
const why = (lines, more) => make(lines, more).text.issues.map((i) => i.text).join("\n");
// модель понарошку: ответы по порядку, запросы запоминаются
const model = (...answers) => {
  const seen = [];
  const call = async (p, job) => {
    if (p.role === "сжиматель") return { errors: [], answer: {} };
    seen.push({ spec: p.spec, input: job.input, of: job.of });
    const a = answers.length > 1 ? answers.shift() : answers[0];
    const v = typeof a === "function" ? a(job) : a;
    if (v?.error) return { answer: null, errors: [v.error] };
    return { errors: [], answer: p.contract.many ? { записи: v.map((x) => ({ ответ: x })) } : typeof v === "string" ? { ответ: v } : v };
  };
  return { call, seen };
};
const go = async (p, text, m, opts) => {
  const st = K.newStates(p);
  const out = await K.execute(p, [].concat(text).map((t, i) => (typeof t === "string" ? { name: `д${i + 1}`, text: t } : t)), m.call, st, opts);
  return { out, st: st.at(-1), row: st.at(-1).rows[0] };
};
const NO = { почему: "сухо", ответ: "нет" };
const YES = { почему: "верно", ответ: "да" };

test("каждый кирпич читается, а непонятное объясняется", () => {
  assert.equal(T.BRICKS.length, 33);
  for (const b of T.BRICKS) assert.equal(T.parseText(b.example)[0].error, undefined, b.example);
  assert.match(T.parseText("Сделай хорошо")[0].error, /Не знаю слова «сделай»/);
  assert.match(T.parseText("Напиши ответ")[0].error, /Пишите так/);
  assert.match(T.parseText("Напиши «а» по «б»")[0].error, /После двоеточия/);
  assert.match(T.parseText("Напиши «а» (один из: х): выбери")[0].error, /два варианта/);
  assert.match(T.parseText("Сравни «а» с «б».")[0].error, /что делать дальше/);
  const [s] = T.parseText('**Напиши** список "дела" по каждому из "письма": сделай: раз, два\n   и три.');
  assert.deepEqual([s.name, s.list, s.each, s.from, s.text], ["дела", true, true, ["письма"], "сделай: раз, два и три"]);
  assert.deepEqual(T.parseText("Загрузи из материала код и таблицы как «д».")[0].forms, ["код", "таблица"]);
});

test("ошибки видны до запуска", () => {
  const ok = ["Загрузи материал как «письмо».", "Напиши «ответ» по «письму»: ответ.", "Сохрани «ответ»."];
  assert.equal(why(ok), "");
  assert.match(why(ok.slice(1)), /«письму» ещё не появилось/);
  assert.match(why(ok.slice(0, 2)), /Ничего не сохраняется/);
  assert.match(why([...ok.slice(0, 2), "Удали «ответ».", "Сохрани «ответ»."]), /уже удалено/);
  assert.match(why([...ok, "Перейди к шагу 9."]), /Шага 9 нет/);
  assert.match(why([...ok, "Перейди к «чему-то»."]), /Нет шага, где появляется/);
  assert.match(why([...ok, "Загрузи [[правила]]."]), /не найдена/);
  assert.match(why([ok[0], "Вызови [[х]] по «письму» и получи «р».", "Сохрани «р»."]), /не найден/);
  assert.match(why([ok[0], "Вызови [[х]] по «письму» и получи «р».", "Сохрани «р»."], { called: new Map([["х", "loop"]]) }), /сам себя/);
  assert.match(why([ok[0], "Напиши «о» по «письму»: {что получить}.", "Сохрани «о»."]), /^Осталось вписать: что получить$/);
  assert.match(why(""), /ни одной строки/);
});

test("ход идёт по строкам, сохранённое становится ответом", async () => {
  const p = make(["Загрузи материал как «письмо».", "Напиши «вид» (один из: жалоба, вопрос) по «письму»: что это.", "Сохрани «вид».", "Сравни «вид» с «жалоба». Если нет, перейди к концу.", "Напиши «ответ» по «письму»: извинение.", "Сохрани «ответ»."]);
  assert.deepEqual(p.contract.fields.map((f) => [f.name, f.kind, f.role]), [["вид", "один из", "сверять"], ["ответ", "текст", ""]]);
  let r = await go(p, "беда", model("жалоба", "простите"));
  assert.deepEqual(r.row.answer, { вид: "жалоба", ответ: "простите" });
  r = await go(p, "а?", model("вопрос"));
  assert.deepEqual([r.row.answer, r.row.log.length], [{ вид: "вопрос", ответ: "" }, 4]);
  assert.equal(C.compare(p.contract, r.row.answer, [{ вид: "вопрос", ответ: "" }], "").right, 1);
});

test("проверка возвращает переписать, говорит почему и не крутится вечно", async () => {
  const p = make(["Загрузи материал как «письмо».", "Напиши «ответ» по «письму»: ответ.", "Проверь «ответ» по «письму»: тепло. Если нет, вернись к «ответу».", "Сохрани «ответ»."], { rules: "- коротко" });
  let m = model("раз", NO, "два", YES);
  let r = await go(p, "привет", m);
  assert.deepEqual([r.row.answer.ответ, r.row.errors], ["два", []]);
  assert.match(m.seen[2].spec, /не прошла проверку: сухо[\s\S]*Прошлая версия:\nраз/);
  assert.match(m.seen[0].spec, /## Правила\n- коротко/);
  assert.equal(m.seen[0].input, "привет");
  m = model("1", NO, "2", NO, "3", NO);
  r = await go(p, "привет", m);
  assert.deepEqual([m.seen.length, r.row.answer.ответ], [6, "3"]);
  assert.match(r.row.errors[0], /после 3 попыток/);
});

test("память: копия, перенос, место, освободить, удалить", async () => {
  const p = make(["Загрузи материал как «а».", "Выдели место под «итог».", "Скопируй «а» в «итог».", "Скопируй «а» в «итог».", "Освободи «итог».", "Скопируй «а» в «итог».", "Скопируй «а» в «б».", "Перемести «б» в «итог».", "Удали «а».", "Сохрани «итог»."]);
  assert.deepEqual(p.text.issues, []);
  const r = await go(p, "х", model(""));
  assert.equal(r.row.answer.итог, "- х\n- х");
  assert.equal(r.out.length, 2);
});

test("числа сравниваются как числа", async () => {
  const p = make(["Загрузи материал как «с».", "Сравни «с» с «1000»: больше. Если нет, перейди к концу.", "Сохрани «с»."]);
  assert.ok((await go(p, "1 200,5 руб", model(""))).row.answer);
  assert.equal((await go(p, "900", model(""))).row.answer, null);
  assert.match((await go(p, "много", model(""))).row.errors[0], /должно быть одно число/);
});

test("длинный вход: по частям, потом собирается в один текст", async () => {
  const p = make(["Загрузи материал как «д».", "Напиши «о» по «д»: кратко.", "Сохрани «о»."]);
  const long = Array.from({ length: 15 }, (_, i) => `Абзац ${i}. ${"слово ".repeat(250)}`).join("\n\n");
  const m = model((j) => (j.of > 1 ? `ч${j.n}` : "итог"));
  const r = await go(p, long, m);
  assert.equal(r.row.answer.о, "итог");
  assert.ok(m.seen.length > 3 && /ч1\n\nч2/.test(m.seen.at(-1).input));
  const t = await go(p, long, model((j) => `ч${j.n}`), { limit: 2 });
  assert.ok(t.st.skipped > 0);
});

test("большая заметка из контекста идёт подходящими местами", async () => {
  const big = `${"Про погоду и природу. ".repeat(300)}\n\nВозврат денег занимает семь дней.\n\n${"Ещё о природе. ".repeat(300)}`;
  const p = make(["Загрузи материал как «в».", "Напиши «о» по «в»: ответ.", "Сохрани «о»."], { context: [{ name: "правила", text: big }] });
  const m = model("7");
  await go(p, "Когда вернут деньги, возврат?", m, { room: 5000 });
  assert.match(m.seen[0].input, /семь дней/);
  assert.ok(m.seen[0].input.length < 6000);
});

test("вызов другого процесса: список, один ответ, процесс-текст внутри цепочки", async () => {
  const inner = make(["Загрузи материал как «х».", "Напиши «у» по «х»: переделай.", "Сохрани «у»."], { name: "внутри" });
  const p = make(["Загрузи материал как «т».", "Напиши список «дела» по «т»: дела.", "Вызови [[вн]] по каждому из «дела» и получи «итог».", "Сохрани «итог»."], { called: new Map([["вн", inner]]) });
  assert.deepEqual(K.typecheck(p), []);
  const m = model(["раз", "два"], (j) => `${j.input}!`);
  const r = await go(p, "текст", m);
  assert.deepEqual(r.out.map((u) => u.text), ["раз!", "два!"]);
  const chain = { name: "ц", folder: "п/ц", steps: [p, inner] };
  const r2 = await go(chain, "текст", model(["раз", "два"], (j) => `${j.input}!`));
  assert.deepEqual(r2.out.map((u) => u.text), ["раз!!", "два!!"]);
  assert.equal(K.everyone(p).length, 2);
  const broken = make(["Сделай."], { name: "сломан" });
  assert.match(K.typecheck(make(["Загрузи материал как «т».", "Вызови [[б]] по «т» и получи «р».", "Сохрани «р»."], { called: new Map([["б", broken]]) }))[0], /Не знаю слова/);
});

test("негодный ответ портит один документ, обрыв связи останавливает всё", async () => {
  const p = make(["Загрузи материал как «д».", "Напиши «о» по «д»: ответ.", "Сохрани «о»."]);
  const r = await go(p, ["а", "б"], model({ error: "плохо" }, "хорошо"));
  assert.deepEqual(r.st.rows.map((x) => [x.answer?.о, x.errors[0]]), [[undefined, "шаг 2: плохо"], ["хорошо", undefined]]);
  await assert.rejects(go(p, "а", { call: async () => { throw new Error("нет связи"); } }), /нет связи/);
  let n = 0;
  const st = K.newStates(p);
  await K.execute(p, [{ name: "1", text: "а" }, { name: "2", text: "б" }], async (...a) => (n++, model("о").call(...a)), st, { stopped: () => n > 0 });
  assert.equal(st[0].state, "stop");
});

test("вставка кирпича сдвигает номера и переходы", () => {
  const text = "1. Загрузи материал как «а».\n2. Перейди к шагу 3.\n3. Сохрани «а».";
  assert.equal(T.insert(text, 2, "Удали «б»."), "1. Загрузи материал как «а».\n2. Перейди к шагу 4.\n3. Удали «б».\n4. Сохрани «а».");
  assert.equal(T.insert("", 1, "Удали «б»."), "1. Удали «б».");
});

test("раскраска не меняет текст", () => {
  for (const l of ["1. Проверь «а» по «б»: х. Если нет, вернись к «а».", "Просто", "", "  2) Вызови [[п/с|П]] по «а» и получи «б»."]) assert.equal(T.mark(l).map((x) => x.text).join(""), l);
});

// ---------- лоры ----------
const protocol = Lora.parseProtocol(L.LORAS.get(L.PROTOCOL_NAME), "л");
const loras = [...L.LORAS].filter(([k]) => k !== L.PROTOCOL_NAME).map(([k, md]) => Lora.parseLora(md, k));
const NOTES = [{ вид: "хочу", суть: "отвечать на отзывы", слова: "отвечать" }, { вид: "косячу", суть: "обещаю лишнее", слова: "лишнее" }];
const conn = { kind: "ollama", url: "x", model: "m" };
const net = (...answers) => {
  const seen = [];
  return Object.assign(async (r) => (seen.push(JSON.parse(r.body).messages), { status: 200, text: JSON.stringify({ message: { content: JSON.stringify(answers.length > 1 ? answers.shift() : answers[0]) } }) }), { seen });
};

test("встроенные лоры целы, заполненный ход всегда запускается", () => {
  assert.deepEqual(protocol.problems, []);
  for (const l of loras) {
    assert.deepEqual(l.problems, [], l.name);
    assert.deepEqual(l.blanks.filter((b) => !l.about.includes(b)), [], l.name);
    if (!l.lines.length) continue;
    const bad = { "что получить": "ответ «тёплый» (до 3 фраз): без {воды}.\nИ точка.", варианты: "а, б", правила: "раз; два" };
    const p = make(Lora.fillIn(T.numbered(l.lines), Object.fromEntries(l.blanks.map((b) => [b, bad[b] ?? "слово"]))));
    assert.deepEqual(p.text.issues, [], l.name);
    assert.ok(make(l.lines).text.issues.every((i) => /Осталось вписать/.test(i.text)), l.name);
  }
  assert.match(Lora.parseLora("# x", "x").problems[0], /Фраза/);
});

test("лора выбирается из списка, модель вписывает только пропуски", async () => {
  assert.equal((await Lora.choose(net({ "что получит человек": "список дел", подходит: "Выписать список" }), conn, protocol, loras, NOTES)).name, "Выписать список");
  await assert.rejects(Lora.choose(net({ "что получит человек": "список дел", подходит: "Чужая" }), conn, protocol, loras, NOTES), /Не получилось выбрать/);
  const l = loras[0];
  const send = net(Object.fromEntries(l.blanks.map((b) => [b, b === "что получить" ? "тёплый ответ." : ""])));
  const v = await Lora.fill(send, conn, protocol, l, { notes: NOTES, answers: ["Кому? клиентам"] });
  assert.equal(v["что получить"], "тёплый ответ");
  assert.match(send.seen[0][1].content, /косячу: обещаю лишнее\n- уточнение: Кому\? клиентам/);
  assert.match(Lora.fillIn(l.phrase, v), /получить тёплый ответ\. Не допускай обещаний, о которых никто не договаривался/);
});

test("сборка с нуля: пример из подсказки читается, ошибки возвращаются модели", async () => {
  const free = loras.find((l) => !l.lines.length);
  const check = (rows) => T.link(T.parseText(T.numbered(rows)), { signature: K.signature }).issues;
  const s = (кирпич, more) => ({ кирпич, имя: "", из: [], вид: "", текст: "", если: "", шаг: 0, ...more });
  const bad = { название: "x", шаги: [s("напиши", { имя: "о", из: ["в"], текст: "ответ" })] };
  const good = { название: "Ответ", шаги: [s("загрузи", { имя: "в", текст: "код, таблица" }), s("напиши", { имя: "о", из: ["в"], вид: "список", текст: "ответ" }), s("проверь", { из: ["о", "в"], текст: "верно", если: "нет", шаг: 2 })] };
  const send = net(bad, good);
  const got = await Lora.compose(send, conn, protocol, free, { notes: NOTES, forms: ["код", "таблица"], check });
  assert.deepEqual(got.issues, []);
  assert.deepEqual(got.lines, ["Достань из материала код, таблица как «в».", "Напиши список «о» по «в»: ответ.", "Проверь «о» по «в»: верно. Если нет, перейди к шагу 2.", "Сохрани «о»."]);
  assert.match(send.seen[1].at(-1).content, /«в» ещё не появилось/);
  // Вида нет ни в материале, ни в словах человека: берём весь материал, иначе «в» окажется пустым.
  assert.equal((await Lora.compose(net(good), conn, protocol, free, { notes: NOTES, check })).lines[0], "Достань материал как «в».");
  const example = JSON.parse(send.seen[0][1].content.match(/## Пример ответа на другую мысль\n(.*)/)[1]);
  assert.deepEqual(check(example.шаги.map((x) => Lora.render(x))), []);
  assert.ok(send.seen[0].map((m) => m.content).join("").length < R.charsOf());
  const stuck = await Lora.compose(net(bad), conn, protocol, free, { notes: NOTES, check });
  assert.ok(stuck.issues.length);
});

test("заметка процесса читается обратно, правка хода не трогает остальное", () => {
  const l = loras[0];
  const lines = T.numbered(["Загрузи материал как «а».", "Сохрани «а»."]);
  const md = Lora.buildText({ name: "П", protocol, lora: l, model: "m", lines, phrase: "Примени.", rules: ["Не допускай: лишнего"], notes: NOTES, thought: "## Ход\nраз" });
  assert.equal(C.sectionOf(md, ["Ход"]), lines);
  const next = K.replaceSection(md, "Ход", "1. Сохрани «а».");
  assert.equal(C.sectionOf(next, ["Ход"]), "1. Сохрани «а».");
  assert.equal(next.replace("1. Сохрани «а».", lines), md);
  assert.equal(C.sectionOf(md, ["Правила"]), "- Не допускай: лишнего");
});

// ---------- роли ----------
test("у каждого кирпича свой агент, замечания копятся", async () => {
  const who = [];
  const p = make(["Загрузи материал как «в».", "Напиши «о» по «в»: ответ.", "Проверь «о» по «в»: верно. Если нет, вернись к «о».", "Сохрани «о»."], { context: [{ name: "правила", text: `${"Про погоду. ".repeat(500)}\n\nВозврат за семь дней.\n\n${"Природа. ".repeat(500)}` }] });
  const specs = [];
  let bad = 0;
  await go(p, "возврат", { call: async (q, j) => {
    who.push(q.role);
    specs.push(q.spec);
    if (q.role === "сжиматель") return { errors: [], answer: { [j.input.match(/\[(\d+)\] Возврат за семь дней/)?.[1]]: "да" } };
    if (q.role === "критик") return { errors: [], answer: ++bad < 3 ? { почему: `беда ${bad}`, ответ: "нет" } : YES };
    assert.match(j.input, /«правила», нужные места:\nВозврат за семь дней\.$/);
    return { errors: [], answer: { ответ: "о" } };
  } }, { room: 5000 });
  assert.deepEqual([...new Set(who)].sort(), ["исполнитель", "критик", "сжиматель"]);
  assert.match(specs.filter((_, i) => who[i] === "исполнитель").at(-1), /проверку: беда 2[\s\S]*Раньше уже не подошло: беда 1/);
  assert.deepEqual([...L.ROLES.keys()], ["планировщик", "сжиматель", "память", "исполнитель", "критик"]);
});

test("роль меняет модель и адаптер, каждый вызов записан", async () => {
  const bodies = [];
  const log = [];
  const send = async (r) => (r.body && bodies.push(JSON.parse(r.body)), { status: 200, text: JSON.stringify(r.url.endsWith("/lora-adapters") ? [{ id: 0, path: "a/critic.gguf", scale: 1 }] : { choices: [{ message: { content: bodies.length % 2 ? "упс" : '{"ответ":"да"}' } }] }) });
  const c = { kind: "llamacpp", url: "http://h:8080/v1", model: "m", roles: new Map([["критик", { text: "Ищи ошибку.", model: "", adapter: "critic" }], ["исполнитель", { text: "", model: "m2", adapter: "" }]]), log: (x) => log.push(x) };
  c.adapters = await LLM.listAdapters(send, c);
  assert.equal(LLM.lackOf(c), null);
  const p = { name: "п", contract: C.parseContract("## Поля ответа\n| а | б | в |\n|---|---|---|\n| ответ | текст | |"), spec: "с" };
  await R.once(send, c, { ...p, role: "критик" }, { input: "x" });
  await R.once(send, c, p, { input: "x" });
  assert.deepEqual([bodies[0].lora, bodies[2].lora, bodies[2].model], [[{ id: 0, scale: 1 }], [], "m2"]);
  assert.match(bodies[0].messages[0].content, /Ищи ошибку/);
  assert.deepEqual(log.map((x) => [x.role, x.ok, x.messages.length]), [["критик", false, 2], ["критик", true, 4], ["исполнитель", false, 2], ["исполнитель", true, 4]]);
  assert.match(LLM.lackOf({ ...c, adapters: [] }), /не загружен/);
  assert.match(LLM.lackOf({ ...c, kind: "ollama" }), /только подключение llama\.cpp/);
  assert.deepEqual(await LLM.listAdapters(null, { kind: "ollama" }), []);
});

test("протокол сам запускается как обычный процесс", async () => {
  const st = K.newStates(protocol);
  const out = await K.execute(protocol, [{ name: "мысль", text: "хочу отвечать" }], async () => ({ errors: [], answer: { записи: [NOTES[0]] } }), st);
  assert.equal(out.length, 1);
});

// ---------- единый протокол ----------
test("у каждой операции полная подпись, ступени лестницы видны", async () => {
  const O = await import("./src/ops.mjs");
  for (const o of O.OPS) for (const k of ["id", "icon", "who", "sign", "example", "about", ...(o.ready ? [] : ["args"])]) assert.ok(o[k], `${o.id}: ${k}`);
  const rung = (line) => O.rungOf(T.parseText(line)[0]);
  assert.deepEqual(["Сохрани «а».", "Найди «а» по «б»: строки со словом ERROR.", "Найди «а» по «б»: всё про залог.", "Проверь «а»: верно.", "Напиши «а» (один из: да, нет) по «б»: есть ли срок.", "Напиши «а» (число) по «б»: сумма.", "Напиши «а» по «б»: ответ."].map(rung), [0, 0, 1, 1, 1, 2, 3]);
});

test("справочник: места слово в слово, модель даёт только номера", async () => {
  const P = await import("./src/places.mjs");
  const text = "# Договор\n\n## Залог\nЗалог равен месячной плате. Он возвращается за 10 дней.\n\n## Прочее\nСтороны добросовестны.\n\n## Особое\nЗалог равен двум платам.";
  const list = P.places(text);
  assert.deepEqual(list.map((p) => [p.id, p.head]), [[1, "Залог"], [2, "Прочее"], [3, "Особое"]]);
  assert.ok(list.every((p) => text.includes(p.text)));
  assert.equal(P.windows(list, 60).flat().length, 3);
  const c = P.againContract(list);
  const read = (v) => { const a = C.tidyAnswer(c, { номера: v }, ""); return [C.check(c, a, ""), P.chosenAgain(list, a).map((p) => p.id)]; };
  assert.deepEqual(read("[1], 3"), [[], [1, 3]]);
  assert.deepEqual(read("1-3"), [[], [1, 2, 3]]);
  assert.deepEqual(read(""), [[], []]);
  assert.match(read("7")[0][0], /только номера от 1 до 3/);
  const p = make(["Загрузи материал как «д».", "Найди «места» по «д»: всё про залог.", "Сохрани «места»."]);
  const r = await go(p, text, { call: async (q, j) => (assert.equal(q.role, "сжиматель"), assert.match(j.input, /## Особое\n\[3\]/), { errors: [], answer: { 1: "да", 2: "нет", 3: "да" } }) });
  assert.match(r.row.answer.места, /10 дней[\s\S]*двум платам/);
  assert.equal(r.row.log[1].note, "взято мест: 2 из 3");
});

test("журнал без модели: найти по слову, посчитать", async () => {
  const log = "2026-12-01 10:00:01 ERROR db timeout\n2026-12-01 10:00:05 WARN slow, no ERRORS\n2026-12-01 10:01:01 ERROR db timeout\n2026-12-01 10:02:01 ERROR disk full";
  const p = make(["Загрузи материал как «журнал».", "Найди «ошибки» по «журнал»: строки со словом ERROR без слова WARN.", "Посчитай «частота» по «ошибки»: сколько раз каждая.", "Посчитай «всего» по «ошибки»: сколько всего.", "Посчитай «главная» по «ошибки»: самое частое.", "Сохрани «частота», «всего» и «главная»."]);
  assert.deepEqual(p.text.issues, []);
  const r = await go(p, log, { call: () => assert.fail("модель тут не нужна") });
  assert.deepEqual([r.row.answer.частота, r.row.answer.всего, r.row.answer.главная], ["- ERROR db timeout: 2\n- ERROR disk full: 1", "3", "ERROR db timeout"]);
});

test("счёт: суммы со знаком, понятные ошибки", async () => {
  const p = make(["Загрузи материал как «в».", "Напиши список «числа» (число) по «в»: изменения.", "Посчитай «итог» по «числа»: сумму.", "Сохрани «итог»."]);
  assert.equal((await go(p, "x", model(["40", "-6", "+10", "-4"]))).row.answer.итог, "40");
  assert.equal((await go(p, "x", model(["1 200,5", "0,1", "0,2"]))).row.answer.итог, "1200,8");
  assert.equal((await go(p, "x", { call: async () => ({ errors: [], answer: { записи: [{ ответ: "нет" }] } }) })).row.answer.итог, "");
  assert.match(why(["Загрузи материал как «в».", "Напиши «вид» (один из: а, б) по «в»: вид.", "Сравни «вид» с «ц». Если нет, перейди к концу.", "Сохрани «вид»."]), /нет варианта «ц»/);
});

test("длинное читается целиком, если влезает, а если нет, то по местам", async () => {
  const p = make(["Загрузи материал как «д».", "Напиши «о» по «д»: какой залог.", "Сохрани «о»."]);
  const text = `${"Стороны добросовестны. ".repeat(250)}\n\nЗалог 50 рублей.\n\n${"Всё по закону. ".repeat(300)}`;
  const whole = [];
  const r = await go(p, text, { call: async (q, j) => (whole.push([q.contract.fields.map((f) => f.name), j.of]), { errors: [], answer: { места: "Залог 50", ответ: "50" } }) }, { room: 20000 });
  assert.deepEqual([whole, r.row.answer.о], [[[["места", "ответ"], 1]], "50"]);
  const seen = [];
  const q = await go(p, text, { call: async (x, j) => (seen.push(x.role), { errors: [], answer: x.role === "сжиматель" ? { [j.input.match(/\[(\d+)\] Залог/)?.[1]]: "да" } : (assert.equal(j.input, "Залог 50 рублей."), { ответ: "50" }) }) }, { room: 5000 });
  assert.equal(q.row.answer.о, "50");
  assert.equal(seen.at(-1), "исполнитель");
  assert.match(q.row.log[1].note, /взято мест: 1 из/);
});

test("форму поправляет код, а не вторая попытка", () => {
  const f = (kind, more) => ({ name: "а", kind, options: [], ...more });
  assert.deepEqual([["число", "124 руб."], ["число", "от 5 до 7"], ["дата", "до 5 февраля 2027 года"], ["дата", "2027-02-05"], ["дата", "5.2.2027"], ["дата", "5 мая 2027"], ["дословно", "«два слова»"]].map(([k, v]) => C.tidyValue(f(k), v, "вот два слова тут")), ["124", "от 5 до 7", "05.02.2027", "05.02.2027", "05.02.2027", "05.05.2027", "два слова"]);
  assert.equal(C.tidyValue(f("один из", { options: ["жалоба"] }), "Жалоба.", ""), "жалоба");
});

test("llama.cpp: рассуждения выключены, старый сервер переспросим без этого", async () => {
  const bodies = [];
  const send = (old) => async (r) => { const b = JSON.parse(r.body); bodies.push(b); return old && b.chat_template_kwargs ? { status: 400, text: "{}" } : { status: 200, text: '{"choices":[{"message":{"content":"{}"}}]}' }; };
  await LLM.chat(send(false), { kind: "llamacpp", url: "http://a:1/v1", model: "m" }, [], {}, R.LIMITS);
  assert.equal(bodies[0].chat_template_kwargs.enable_thinking, false);
  for (let i = 0; i < 2; i++) await LLM.chat(send(true), { kind: "llamacpp", url: "http://b:1/v1", model: "m" }, [], {}, R.LIMITS);
  assert.deepEqual(bodies.slice(1).map((b) => !!b.chat_template_kwargs), [true, false, false]);
});

test("трассировка: время, вызовы, продолжение с исправленного шага, срок хранения", async () => {
  const Tr = await import("./src/trace.mjs");
  const lines = ["Загрузи материал как «в».", "Напиши «а» по «в»: первое.", "Напиши «б» по «а»: второе.", "Проверь «б» по «а»: верно. Если нет, вернись к «б».", "Сохрани «а» и «б»."];
  const p = make(lines);
  let live = 0;
  const st = K.newStates(p, () => (st[0].live?.log.at(-1)?.ms === null && live++));
  const call = (list) => async (q, j) => (list.push(`${q.role}: ${j.input}`), { errors: [], tries: 1, tokens: 9, answer: q.role === "критик" ? YES : { ответ: `[${j.input}]` } });
  const one = [];
  await K.execute(p, [{ name: "д", text: "x" }], call(one), st);
  assert.ok(live >= 5);
  const row = st[0].rows[0];
  assert.deepEqual(row.log.map((x) => [x.n, x.rung, x.calls.length]), [[1, 0, 0], [2, 3, 1], [3, 3, 1], [4, 1, 1], [5, 0, 0]]);
  const two = [];
  const next = K.newStates(p);
  await K.execute(p, [row.unit], call(two), next, { from: { log: row.log, at: 1, value: "поправил" } });
  assert.deepEqual(next[0].rows[0].answer, { а: "поправил", б: "[поправил]" });
  assert.equal(two.length, 2); // первый шаг заново не считался
  assert.equal(st[0].rows[0].answer.а, "[x]"); // прежний прогон не испорчен
  const md = Tr.traceMd({ name: "п", model: "m", started: "2026-12-23", seconds: 3, state: "готово", runs: [{ name: "д", log: next[0].rows[0].log, errors: [] }] });
  assert.match(md, /вызовов: 3/);
  assert.match(md, /исправлено вами: поправил/);
  assert.match(md, /> \[!example\]- Шаг 3/);
  const files = ["2026-12-01 10-00 а", "2026-12-20 10-00 б", "моя заметка"].map((name) => ({ name }));
  const now = new Date(2026, 11, 23).getTime();
  assert.deepEqual([Tr.old(files, "7", now).length, Tr.old(files, "30", now).length, Tr.old(files, "all", now).length], [1, 0, 0]);
});

test("шаг не вышел: правка чинит его и ведёт дальше", async () => {
  const p = make(["Загрузи материал как «в».", "Напиши список «ч» (число) по «в»: числа.", "Посчитай «и» по «ч»: сумму.", "Сохрани «и»."]);
  const st = K.newStates(p);
  await K.execute(p, [{ name: "д", text: "x" }], async () => ({ errors: ["это не число"], answer: null }), st);
  const row = st[0].rows[0];
  assert.ok(row.log[1].bad);
  const next = K.newStates(p);
  await K.execute(p, [row.unit], () => assert.fail("не нужна"), next, { from: { log: row.log, at: 1, value: "- 2\n- 3" } });
  assert.equal(next[0].rows[0].answer.и, "5");
});

test("слишком похожие имена видны до запуска", () => {
  assert.match(why(["Загрузи материал как «д».", "Найди «места» по «д»: про залог.", "Посчитай «мест» по «места»: сколько всего.", "Сохрани «места»."]), /«мест» и «места» слишком похожи/);
});

test("размер и точные слова проверяет код", async () => {
  const O = await import("./src/ops.mjs");
  assert.deepEqual([["не больше трёх предложений", "Раз. Два! Три?"], ["Ответ должен содержать не более двух предложений", "Раз. Два. Три."], ["В ответе не больше 5 слов", "раз два три"], ["не меньше 10 знаков", "коротко"], ["нет слова «скидка»", "Скидка будет"], ["есть слово «срок»", "Срок: май"]].map(([r, v]) => O.measure(r, v)?.[0]), [true, false, true, false, false, true]);
  assert.equal(O.measure("нет обещаний скидок", "x"), null);
  assert.equal(O.measure("ответ вежливый и до конца понятный", "x"), null);
  const p = make(["Загрузи материал как «в».", "Проверь «в»: не больше двух предложений.", "Сохрани «в»."]);
  assert.match((await go(p, "Раз. Два. Три.", { call: () => assert.fail("модель не нужна") })).row.errors[0], /предложений: 3/);
});

test("запрет судится двумя вопросами: вежливость проходит, обещание возвращает к ответу с цитатой", async () => {
  assert.deepEqual(T.banOf("выбран верно, нет такого: чушь"), { rest: "выбран верно", ban: "чушь" });
  assert.equal(T.banOf("нет научных терминов, понятно ребёнку"), null);
  const p = make(["Загрузи материал как «письмо».", "Напиши «ответ» по «письму»: ответ.", "Проверь «ответ» по «письму»: нет такого: скидок. Если нет, вернись к «ответу».", "Сохрани «ответ»."]);
  const kind = (это) => ({ "что сказано": "видно", "тема здесь": "да", "что это": это });
  const m = model("Спасибо. Дарим скидку.", { скидок: "2" }, kind("сделано или заявлено нами"), { почему: "даём скидку", вид: "нарушение" }, "Спасибо. Просьбу о скидке видим.", { скидок: "2" }, kind("просьба или слова другого"));
  const r = await go(p, "жду скидку", m);
  assert.deepEqual([r.row.answer.ответ, r.row.errors], ["Спасибо. Просьбу о скидке видим.", []]);
  assert.match(m.seen[4].spec, /есть запрещённое, скидок: «Дарим скидку\.»/);
  assert.equal(T.madeOf("Квартира 45 метров на втором этаже.", "Квартира 45 метров, второй этаж"), true);
  assert.equal(T.madeOf("Квартира 54 метра.", "Квартира 45 метров, второй этаж"), false);
  assert.equal(T.madeOf("Бюджет обсудили.", "Бюджет не обсудили."), false);
  const q = make(["Загрузи материал как «письмо».", "Проверь «письмо»: нет такого: догадок о причине. Если нет, перейди к концу.", "Сохрани «письмо»."]);
  const x = await go(q, "Наверное, он проспал.", model());
  assert.match(x.row.log.find((l) => l.n === 2).said, /^нет.*«Наверное» выдаёт догадку/);
  assert.match(C.check(p.contract, { ответ: "Пост. Вид ответа: {}" }, "")[0], /служебные слова/);
});

test("планировщик: слово ищет код, посчитанное не проверяем, возврат к шагу с ответом", async () => {
  const { render, cleanup } = await import("./src/lora.mjs");
  const s = (кирпич, x = {}) => ({ кирпич, имя: "", из: [], текст: "", вид: "", если: "", шаг: 0, ...x });
  const steps = cleanup([
    s("загрузи", { имя: "журнал", текст: "материал" }),
    s("напиши", { имя: "ошибки", из: ["журнал"], текст: "строки, содержащие слово ERROR или ERR." }),
    s("напиши", { имя: "содержание", из: ["журнал"], текст: "текст журнала" }),
    s("проверь", { из: ["ошибки"], текст: "в строке есть ERROR", если: "нет", шаг: 1 }),
    s("посчитай", { имя: "итог", из: ["ошибки"], текст: "сколько всего" }),
    s("проверь", { из: ["итог"], текст: "сумма верна", если: "нет", шаг: 1 }),
    s("посчитай", { имя: "итог", из: ["ошибки"], текст: "сколько всего" }),
    s("напиши", { имя: "ответ", из: ["итог"], текст: "одно предложение" }),
    s("проверь", { из: ["ответ"], текст: "число то же", если: "нет", шаг: 1 }),
    s("сохрани", { из: ["ответ"] }),
  ]);
  assert.deepEqual(steps.map((x) => render(x)), [
    "Достань материал как «журнал».",
    "Найди «ошибки» по «журнал»: строки, содержащие слово ERROR или ERR.",
    "Посчитай «итог» по «ошибки»: сколько всего.",
    "Напиши «ответ» по «итог»: одно предложение.",
    "Проверь «ответ»: число то же. Если нет, перейди к шагу 4.",
    "Сохрани «ответ».",
  ]);
});

test("планировщик: русское слово ищем по смыслу, найденное второй раз не переписываем", async () => {
  const { render, cleanup } = await import("./src/lora.mjs");
  const s = (кирпич, x = {}) => ({ кирпич, имя: "", из: [], текст: "", вид: "", если: "", шаг: 0, ...x });
  assert.deepEqual(cleanup([
    s("загрузи", { имя: "договор", текст: "материал" }),
    s("найди", { имя: "места", из: ["договор"], текст: "строки со словом штрафы" }),
    s("проверь", { из: ["места", "договор"], текст: "текст совпадает с оригиналом", если: "нет", шаг: 2 }),
    s("напиши", { имя: "текст", из: ["места"], вид: "дословно", текст: "полный текст найденных мест" }),
    s("сохрани", { из: ["текст"] }),
  ]).map((x) => render(x)), ["Достань материал как «договор».", "Найди «места» по «договор»: всё про штрафы.", "Сохрани «места»."]);
});

test("двойной вопрос делится на два, общий остаётся целым", async () => {
  const { questionsOf } = await import("./src/places.mjs");
  assert.deepEqual(questionsOf("Можно ли поднять цену и что с пени?"), ["Можно ли поднять цену?", "Что с пени?"]);
  for (const x of ["Когда и сколько платит заказчик?", "Сколько стоит доставка и когда её оплачивать?", "Что будет, если подрядчик опоздает?"]) assert.deepEqual(questionsOf(x), [x]);
});

test("планировщик: способ счёта в поле «вид» тоже понимаем", () => {
  assert.equal(Lora.render({ кирпич: "посчитай", имя: "о", из: ["журнал"], вид: "сколько раз каждое", текст: "ошибки", если: "", шаг: 0 }), "Посчитай «о» по «журнал»: сколько раз каждое.");
});

test("таблица: строгие колонки, повторы убраны, чужое названо", async () => {
  const p = make(["Загрузи материал как «вход».", "Напиши таблицу «заказы» по «вход»: каждый товар. Колонки: контакт, товар, цена (число).", "Сохрани «заказы»."]);
  assert.deepEqual(p.text.issues, []);
  const rows = [{ контакт: "Иван Петров", товар: "ноутбук", цена: "15 000 руб." }, { контакт: "Иван Петров", товар: "ноутбук", цена: "15 000 руб." }, { контакт: "Анна", товар: "мышь | коврик", цена: "" }];
  const call = async (q, job) => {
    assert.equal(q.contract.many, true);
    return { answer: { записи: rows.map((r) => ({ ...r, цена: C.tidyValue({ kind: "число" }, r.цена, job.input) })) }, errors: [] };
  };
  const got = await T.runText(p, { name: "п", text: "Иван Петров взял ноутбук за 15 000 руб." }, { call });
  assert.match(got.answer?.заказы ?? String(got), /^\| контакт \| товар \| цена \|\n\|---\|---\|---\|\n\| Иван Петров \| ноутбук \| 15 000 \|\n\| Анна \| мышь \\\| коврик \|  \|$/);
  assert.match(got.log[1].note, /этого не видно.*Анна.*мышь/);
});

test("колонки без вида и лишние скобки не ломают строку", () => {
  assert.match(T.parseText("1. Напиши таблицу «т» по «в»: всё.")[0].error, /Назовите колонки/);
  assert.equal(Lora.typed("дата, цена, количество, «товар», сумма (число)."), "дата, цена (число), количество (число), товар, сумма (число)");
  assert.equal(Lora.render({ кирпич: "напиши", имя: "з", из: ["в"], вид: "таблица: контакт, цена", текст: "заказы" }), "Напиши таблицу «з» по «в»: заказы. Колонки: контакт, цена (число).");
});

test("мысль переживает неточную цитату и пустой ответ модели", () => {
  const src = "подключение к почте и телеге\nсоздание простой зарядки";
  const fixed = Lora.settle(protocol, { вид: "хочу", суть: "простая зарядка", слова: "создать простую зарядку" }, src);
  assert.equal(fixed.слова, "создание простой зарядки");
  const notes = Lora.plainNotes(protocol, src);
  assert.equal(notes.length, 2);
  assert.deepEqual(C.check(protocol.contract, { записи: notes }, src), []);
});

test("несколько самостоятельных ответов не гоняются по кругу, чек-лист с галочками", async () => {
  const lines = ["Загрузи материал как «план».", "Напиши список «чек-лист утра» по «план»: дела.", "Напиши «зарядка» по «план»: простая зарядка.", "Сохрани «чек-лист утра» и «зарядка»."];
  assert.deepEqual(Cards.guard(lines), lines);
  const m = model(["встать", "- [ ] вода"], "Приседания");
  const got = await T.runText(make(lines), { name: "п", text: "утро" }, { call: m.call });
  assert.equal(got.answer["чек-лист утра"], "- [ ] встать\n- [ ] вода");
});

test("запретов в мысли нет: берём обычные из лоры, а не желаемое", async () => {
  const l = loras.find((x) => x.name === "Собрать с нуля");
  const send = net(Object.fromEntries(l.blanks.map((b) => [b, b === "чего не допускать" ? "будильника в 7 утра" : "план"])));
  const v = await Lora.fill(send, conn, protocol, l, { notes: [NOTES[0]], thought: "нужен план вместо будильника" });
  assert.equal(v["чего не допускать"], "выдуманных фактов");
});

test("таблица не влезла в ответ: часть делится, ни одна строка не теряется", async () => {
  const p = make(["Загрузи материал как «вход».", "Напиши таблицу «т» по «вход»: слово. Колонки: слово.", "Сохрани «т»."]);
  const lines = Array.from({ length: 9 }, (_, i) => `слово${i}`);
  const call = async (q, job) => {
    const got = job.input.split("\n").filter(Boolean);
    return got.length > 3 ? { answer: null, errors: [R.CUT] } : { answer: { записи: got.map((x) => ({ слово: x })) }, errors: [] };
  };
  const got = await T.runText(p, { name: "п", text: lines.join("\n") }, { call });
  assert.deepEqual(got.answer.т.split("\n").slice(2), lines.map((x) => `| ${x} |`));
  assert.deepEqual(got.errors, []);
});

test("число в таблице это число, а не строка: на строке модель сбивается", () => {
  const { columns } = T.columnsOf("товар, цена (число)");
  const p = C.toSchema({ fields: columns, many: true, most: 40 }).properties.записи.items.properties;
  assert.deepEqual(p.цена, { anyOf: [{ type: "number" }, { type: "null" }] });
  assert.equal(C.tidyValue({ kind: "число" }, 1290.5, ""), "1290,5");
  // И вне таблиц: на строке одиночное «(число)» дважды подряд вернуло «}»
  assert.equal(C.toSchema({ fields: [{ ...columns[1], empty: false }], many: false }).properties.цена.type, "number");
});

test("«Напиши … (число): сложи» считает код, а просто число модель выписывает", () => {
  const op = (t) => T.parseText(`1. Напиши «выручка» (число) по «сообщения»: ${t}.`)[0].op;
  assert.deepEqual(["сложи стоимость всех заказов", "общая стоимость заказов", "сколько пирогов заказала Анна", "цена торта"].map(op), ["посчитай", "посчитай", "напиши", "напиши"]);
});

test("новый кирпич сразу встаёт на имена этого процесса", () => {
  const text = "1. Загрузи материал как «вход».\n2. Напиши «ответ» по «вход»: ответ.\n3. Сохрани «ответ».";
  const add = (line) => why(T.insert(text, 2, T.fitted(line, text, 2)));
  for (const b of T.BRICKS.filter((b) => !b.ready && !["вызови", "перейди", "загрузи"].includes(b.id))) {
    const said = add(b.example);
    assert.ok(!/ещё не появилось/.test(said), `${b.id}: ${said}`);
  }
  assert.equal(T.fitted("Напиши «ответ» по «письму»: x.", text, 2), "Напиши «ответ 2» по «ответ»: x.");
  assert.equal(T.fitted("Проверь «отзыв» по «письму»: верно.", text, 2), "Проверь «ответ» по «вход»: верно.");
});

test("вызванный процесс идёт по одному, видно сколько готово, проба не выходит за предел", async () => {
  const inner = make(["Загрузи материал как «в».", "Напиши «о» по «в»: ответ.", "Сохрани «о»."], { name: "внутри" });
  const p = make(["Загрузи материал как «м».", "Напиши список «части» по «м»: части.", "Вызови [[внутри]] по «части» и получи «ответы».", "Сохрани «ответы»."], { called: new Map([["внутри", inner]]) });
  assert.deepEqual(p.text.issues, []);
  const { call } = model(["раз", "два", "три"], "готов");
  const seen = [];
  const [state] = K.newStates(p, () => state.live && seen.push(state.live.log.at(-1).said));
  const [unit] = await K.execute(p, [{ name: "д", text: "x" }], call, [state], {});
  assert.equal(state.rows[0].answer.ответы.match(/готов/g).length, 3);
  assert.ok(unit && seen.includes("готово 1 из 3") && seen.includes("готово 2 из 3"));
  const [short] = K.newStates(p);
  await K.execute(p, [{ name: "д", text: "x" }], model(["раз", "два", "три"], "готов").call, [short], { limit: 2 });
  assert.equal(short.rows[0].answer.ответы.match(/готов/g).length, 2);
});

test("посчитай словами: модель выписывает формулу, считает код, чужие числа не проходят", async () => {
  const p = make(["Загрузи материал как «д».", "Посчитай «всего» по «д»: сколько заплатим за год.", "Сохрани «всего»."]);
  assert.deepEqual(p.text.issues, []);
  const text = "Аренда 25 000 рублей в месяц. С 1 октября 2026 года 28 тысяч рублей в месяц.";
  const f = (формула, единица = "рублей") => ({ "из чего": "х", формула, единица });
  const good = await go(p, text, model(f("25000 * 9 + 28000 * 3")));
  // 9 и 3 в тексте нет: месяцы модель посчитала сама, это не проходит
  assert.equal(good.row.answer.всего, "");
  assert.match(good.row.errors[0], /в материале нет 9, 3/);
  const m = model(f("25000 * 9 + 28000 * 3"), f("25000 * 12"));
  const r = await go(p, text, m);
  assert.equal(r.row.answer.всего, "300 000 рублей _(25 000 × 12)_");
  assert.match(m.seen[1].spec, /Прошлая формула не подошла/);
  assert.match(r.row.log[1].note, /12 месяцев в году/);
  assert.equal((await go(p, text, model(f("", "")))).row.answer.всего, "");
  assert.match((await go(p, text, model(f("25000 * месяцев(01.01.2026; 30.09.2026) + 28000 * месяцев(01.10.2026; 31.12.2026)")))).row.answer.всего, /^309 000 рублей/);
  assert.equal((await go(p, "Сдать 5 марта 2026, пеня с 10-го дня.", model(f("05.03.2026 + 10", "")))).row.answer.всего, "15.03.2026 _(05.03.2026 + 10)_");
});

test("посчитай по таблице, по именам, сравнение дат", async () => {
  const rows = [{ клиент: "Иванов", цена: "1 200", количество: "2" }, { клиент: "Петров", цена: "300,5", количество: "1" }, { клиент: "иванов", цена: "100", количество: "" }];
  const p = make(["Загрузи материал как «в».", "Напиши таблицу «заказы» по «в»: заказ. Колонки: клиент, цена (число), количество (число).", "Посчитай «сумма» по «заказы»: сумму «цена» по каждому «клиент».", "Посчитай «всего» по «заказы»: сумму «цена» × «количество».", "Посчитай «строк» по «заказы»: сколько всего.", "Посчитай «доля» по «всего» и «строк»: «всего» / «строк».", "Сохрани «сумма», «всего» и «доля»."]);
  assert.deepEqual(p.text.issues, []);
  const { row } = await go(p, "Иванов 1 200 2 Петров 300,5 1 иванов 100", { call: async () => ({ errors: [], answer: { записи: rows } }) });
  assert.equal(row.answer.сумма, "- Иванов: 1300\n- Петров: 300,5");
  assert.equal(row.answer.всего, "2700,5");
  assert.equal(row.answer.доля, "900,17");
  assert.match(row.errors[0], /в 1 строках нет числа/);
  assert.match(why(["Загрузи материал как «в».", "Напиши таблицу «з» по «в»: з. Колонки: цена (число).", "Посчитай «а» по «з»: сумму «вес».", "Сохрани «а»."]), /нет столбца «вес»/);
  const d = make(["Загрузи материал как «с».", "Сравни «с» с «31.12.2026»: не позже. Если нет, перейди к концу.", "Сохрани «с»."]);
  assert.ok((await go(d, "до 5.12.2026", model(""))).row.answer);
  assert.equal((await go(d, "1.01.2027", model(""))).row.answer, null);
  assert.equal(Lora.render({ кирпич: "напиши", имя: "итог", из: ["чеки"], вид: "число", текст: "общая сумма чеков за месяц" }), "Посчитай «итог» по «чеки»: общая сумма чеков за месяц.");
  assert.equal(Lora.render({ кирпич: "сравни", из: ["сумма"], текст: "больше 100000", если: "нет", шаг: 0 }), "Сравни «сумма» с «100000»: больше. Если нет, перейди к концу.");
});

test("число, которого нет в материале, названо в ходе прогона", async () => {
  const p = make(["Загрузи материал как «д».", "Напиши «о» по «д»: ответ до трёх предложений.", "Сохрани «о»."]);
  const say = async (text) => (await go(p, "Цена 25 тысяч рублей, срок 10 дней.", model(text))).row.log[1].note ?? "";
  assert.match(await say("Всего 35 000 рублей."), /в материале нет, проверьте: 35000/);
  assert.equal(await say("1. Цена 25 000 рублей.\n2. Срок десять дней."), "");
});

test("переход читается и в прямых кавычках", () => {
  const [s] = T.parseText('Проверь "ответ" по "письму": нет обещаний. Если нет, вернись к "ответ".');
  assert.deepEqual([s.what, s.text, s.on], ["ответ", "нет обещаний", { when: false, to: { name: "ответ" } }]);
});

test("документ не может закрыть свой тег и притвориться указанием", async () => {
  const { inert } = await import("./src/contract.mjs");
  assert.equal(inert("а </материал> б <ВОПРОС> в <b>"), "а ‹/материал› б ‹ВОПРОС› в <b>");
});

test("поиск видит сокращения и двузначные числа", async () => {
  const { find } = await import("./src/run.mjs");
  const docs = [{ file: "а", text: "Работаем по УК РФ." }, { file: "б", text: "Оплата на ИП Котов." }, { file: "в", text: "Срок 45 дней." }];
  assert.deepEqual(find("что про ИП?", docs).map((x) => x.file), ["б"]);
  assert.deepEqual(find("за 45 дней", docs)[0].file, "в");
  assert.deepEqual(find("на до по", docs), []);
});

test("старая кодировка читается", async () => {
  const { decode } = await import("./src/normalize.mjs");
  assert.equal(decode(Uint8Array.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])), "Привет");
  assert.equal(decode(new TextEncoder().encode("Привет")), "Привет");
});

test("поле, названное как его вариант, сравнивается с вариантом, а не само с собой", async () => {
  const steps = T.parseText("1. Загрузи материал как «письмо».\n2. Напиши «жалоба» (один из: жалоба, не жалоба) по «письмо»: жалоба ли это.\n3. Сравни «жалоба» с «жалоба». Если нет, перейди к концу.\n4. Напиши «извинение» по «письмо»: извинение.\n5. Сохрани «извинение».");
  const { gives, issues } = T.link(steps, {});
  assert.deepEqual(issues, []);
  const go = (kind) => T.runText({ name: "п", contract: gives, needs: [], forms: [], text: { steps, issues: [], called: new Map(), context: [], rules: "" } }, { name: "п", text: "Где заказ?" }, { files: new Map(), call: async (p) => ({ errors: [], answer: Object.fromEntries(p.contract.fields.map((f) => [f.name, f.options?.length ? kind : "Простите."])) }) });
  assert.equal((await go("жалоба")).answer.извинение, "Простите.");
  assert.equal((await go("не жалоба")).answer, null);
});

test("имя узнаётся в любом падеже, а чужое не подставляется", () => {
  const made = (name, asked) => T.link(T.parseText(`1. Загрузи материал как «${name}».\n2. Напиши «ответ» по «${asked}»: коротко.\n3. Сохрани «ответ».`), {}).issues.length === 0;
  for (const [a, b] of [["сообщение", "сообщению"], ["список", "списку"], ["конец", "концу"], ["пропущенные", "пропущенным"], ["объём", "объёму"], ["режим", "режиму"], ["день", "дню"], ["пользователь", "пользователю"], ["входящие письма", "входящим письмам"], ["отчёт", "отчёту"], ["решение", "решениям"], ["часть", "частью"], ["договор", "договором"], ["статья", "статье"], ["итоги", "итогам"], ["заявка", "заявок"]]) assert.ok(made(a, b), `${a} и ${b}`);
  for (const [a, b] of [["факты", "фактура"], ["текст", "тест"], ["список", "описание"], ["заказ", "заказчик"], ["счёт", "отчёт"], ["цена", "оценка"], ["план", "планёрка"]]) assert.ok(!made(a, b), `${a} и ${b}`);
});
