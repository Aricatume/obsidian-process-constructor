import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import * as Cards from "./src/cards.mjs";
import * as Comp from "./src/compile.mjs";
import * as C from "./src/contract.mjs";
import * as K from "./src/core.mjs";
import * as Kits from "./src/kits.mjs";
import * as L from "./src/library.mjs";
import * as LLM from "./src/llm.mjs";
import * as T from "./src/text.mjs";
import { zip } from "./src/pack.mjs";

const SRC = `---
name: letters
description: How to write letters
---
# Letters

Intro text about letters.

## Steps
1. Read the brief.
   Keep names.
2. Write 3 paragraphs:

   short ones
- Run the script

\`\`\`bash
python x.py
\`\`\`

<!-- hidden
note -->
## Checks
Before sending:
- No typos
- Ends with a name
`;

test("нарезка: у каждого места свой номер, строки и раздел, программы сразу в сторону", () => {
  const { name, about, items } = Comp.cut(SRC);
  assert.deepEqual([name, about], ["letters", "How to write letters"]);
  const lines = SRC.split("\n");
  for (const it of items) assert.ok(it.from >= 5 && it.to <= lines.length && lines.slice(it.from - 1, it.to).join("\n").includes(it.text.split("\n").at(-1).trim()), JSON.stringify(it));
  assert.deepEqual(items.filter((x) => x.drop).map((x) => x.drop), ["код, плагин его не запускает", "служебный комментарий"]);
  assert.match(items.find((x) => x.text.includes("3 paragraphs")).text, /short ones/);
  assert.equal(items.find((x) => x.text.includes("typos")).head, "Letters › Checks");
  assert.match(items.find((x) => x.text.includes("typos")).text, /^Before sending:/);
  // ничего не потеряно: каждое слово источника лежит в каком-то месте или в заголовке
  const all = items.map((x) => `${x.head} ${x.text}`).join(" ");
  for (const w of C.body(SRC).match(/[A-Za-z]{3,}/g).filter((w) => w !== "bash")) assert.ok(all.includes(w), w);
});

// модель понарошку: отвечает по контракту, поведение задаёт функция
const fake = (answer) => async (req) => {
  const body = JSON.parse(req.body);
  const user = body.messages.filter((m) => m.role === "user")[0].content;
  const system = body.messages[0].content;
  return { status: 200, text: JSON.stringify({ message: { content: JSON.stringify(answer({ user, system, schema: body.format })) } }) };
};
const conn = () => ({ kind: "ollama", url: "x", model: "m", roles: new Map([...L.ROLES.keys()].map((n) => [n, { text: n }])) });
const idsOf = (schema) => schema.properties.записи.items.properties.номер.enum.filter((x) => x !== "-");
const smart = (more = {}) => ({ user, schema }) => {
  const p = schema.properties.записи.items.properties;
  const ids = idsOf(schema);
  if (p.судьба) return { записи: ids.filter((i) => i !== more.mute).map((i) => ({ номер: i, судьба: more.fate?.[i] ?? "шаг", суть: more.gist?.(i, user) ?? `указание номер ${"абвгдежзик"[i % 10]} из ${"клмнопрсту"[i % 10]}` })) };
  if (p.название) return { записи: ids.map((i) => ({ номер: i, название: `Дело: ${i}`, когда: "когда пишут письмо", выдаёт: `итог ${i}` })) };
  return { записи: ids.map((i) => ({ номер: i, почему: "видно", ответ: more.no?.(i, user) ? "нет" : "да" })) };
};
const check = (lines, links) => T.link(T.parseText(T.numbered(lines)), { cards: new Map(links.map((l) => [l, true])), signature: K.signature }).issues;
const opts = { title: "письма", cardsDir: "к/письма", source: "и/letters", license: "MIT", model: "m", check };

test("компилятор: каждое место источника видно в отчёте, а процесс проходит проверку", async () => {
  const fate = { 1: "правило", 7: "проверка", 8: "проверка" };
  const made = await Comp.compile(fake(smart({ fate })), conn(), SRC);
  const out = Comp.filesOf(made, opts);
  assert.deepEqual(out.issues, []);
  const rows = out.notes["покрытие.md"].split("\n").filter((l) => /^\| \d/.test(l));
  assert.equal(rows.length, Comp.cut(SRC).items.length);
  assert.equal(out.count.kept + out.count.drop, rows.length);
  assert.match(out.spec, /Проверь «.+» по «задание»/);
  for (const [n, md] of Object.entries(out.notes)) if (n !== "покрытие.md") assert.ok(Cards.parseCard(md, n).text.length <= 1200);
  assert.ok(!Object.values(out.notes).some((x) => /python x/.test(x) && /Что сказать/.test(x)));
});

test("компилятор: промолчать, выдумать число или соврать нельзя незаметно", async () => {
  const quiet = Comp.filesOf(await Comp.compile(fake(smart({ mute: "2" })), conn(), SRC), opts);
  assert.equal(quiet.count.lost, 1);
  assert.match(quiet.notes["покрытие.md"], /не разобрано/);
  const number = Comp.filesOf(await Comp.compile(fake(smart({ gist: (i) => (i === "2" ? "напиши 77 писем" : `дело ${"абвгдежзик"[i]}`) })), conn(), SRC), opts);
  assert.match(number.notes["покрытие.md"], /спорно:\*\* в куске нет чисел: 77/);
  assert.ok(!Object.entries(number.notes).some(([n, x]) => n !== "покрытие.md" && x.includes("77")));
  const lie = Comp.filesOf(await Comp.compile(fake(smart({ no: (i) => i === "1" })), conn(), SRC), opts);
  assert.equal(lie.count.doubt, 1);
});

test("компилятор: длинный источник не ломает линию, прерванный разбор продолжается", async () => {
  const big = `# Б\n${Array.from({ length: 90 }, (_, i) => `## Р${i % 12}\n- Do thing ${"abcdefghij"[i % 10]}${"klmnopqrst"[Math.floor(i / 10)]} with care and attention to detail\n`).join("")}`;
  const word = (i) => `сделай ${[...i].map((d) => "абвгдежзик"[d]).join("")} ${"внимательно и по порядку ".repeat(4)}`;
  const cache = new Map();
  let n = 0;
  const send = fake((x) => (n++, smart({ gist: word, fate: Object.fromEntries(Array.from({ length: 90 }, (_, i) => [i + 1, ["шаг", "правило", "проверка"][i % 3]])) })(x)));
  await assert.rejects(Comp.compile(send, conn(), big, { cache, stopped: () => n >= 10 }), /stop/);
  const before = n;
  const out = Comp.filesOf(await Comp.compile(send, conn(), big, { cache }), opts);
  assert.equal(cache.size, Comp.batch(Comp.cut(big).items).length);
  assert.ok(n - before < cache.size * 2 + 12);
  assert.deepEqual(out.issues, []);
  assert.ok(T.parseText(C.sectionOf(out.spec, ["Ход"])).every((s) => (s.skills ?? []).length <= 3));
});

test("навыки и требования встают в строки, не ломая их", () => {
  const cards = [...L.CARDS].map(([name, md]) => ({ ...Cards.parseCard(md, name), link: name }));
  assert.ok(cards.length >= 10 && cards.every((c) => L.ROLES.has(c.agent) && c.when && c.source));
  const pick = [cards.find((c) => c.agent === "исполнитель"), cards.find((c) => c.agent === "критик")];
  for (const [name, md] of L.LORAS) {
    const lines = T.stepLines(C.sectionOf(md, ["Ход"]) ?? "").map((l) => l.text);
    if (!lines.length) continue;
    const out = Cards.guard(Cards.equip(lines, pick)).map((l) => l.replace(/\{[^}]+\}/g, "один, два"));
    const steps = T.parseText(T.numbered(out));
    assert.deepEqual(T.link(steps, { cards: new Map(pick.map((c) => [c.link, c])), demands: ["т"], signature: K.signature }).issues, [], name);
    // Таблицу проверяет код, критик ей не нужен
    const table = steps.some((s) => s.columns);
    assert.equal(steps.some((s) => s.all), !table, name);
    assert.equal(steps.flatMap((s) => s.skills ?? []).length, table ? 1 : 2, name);
    assert.equal(out.length, lines.length + (table ? 0 : 1));
    const { lines: short, moved } = Cards.fold(Cards.guard(lines));
    assert.ok(!short.some((l) => /нет такого: \{чего не допускать\}/.test(l)), name);
    assert.ok(moved.every((x) => x && !/нет такого|в нём$/.test(x)), name);
    assert.equal(T.parseText(T.numbered(short)).filter((s) => s.all).length, table ? 0 : 1, name);
  }
});

const textProc = (lines, more) => {
  const steps = T.parseText(T.numbered(lines));
  const { issues, gives } = T.link(steps, { signature: K.signature, ...more });
  assert.deepEqual(issues, []);
  return { name: "п", contract: gives, needs: [], forms: [], text: { steps, issues, called: new Map(), files: new Map(), context: [], rules: "", ...more } };
};
test("карточку видит только её шаг, требования проверяются все до одного", async () => {
  const cards = new Map([["а/тон", { name: "тон", text: "- пиши тепло" }]]);
  const demands = ["раз", "два", "три", "четыре"];
  const p = textProc(["Загрузи материал как «вход».", "Напиши «ответ» по «вход»: письмо, по навыку [[а/тон|тон]].", "Проверь «ответ» по «вход»: все требования. Если нет, вернись к «ответ».", "Сохрани «ответ»."], { cards, demands });
  const seen = [];
  let round = 0;
  const call = async (q, job) => {
    seen.push(q);
    if (q.role !== "критик") return { errors: [], answer: { ответ: `письмо ${++round}` } };
    const key = q.contract.fields.find((f) => f.name === "номер");
    if (!key) return { errors: [], answer: { почему: "плохо", ответ: round > 1 ? "да" : "нет" } };
    // первый раз критик промолчал про требование 2
    const ids = key.options.filter((i) => i !== "2" || key.options.length < 3);
    return { errors: [], answer: { записи: ids.map((i) => ({ номер: i, почему: "ок", ответ: "да" })) } };
  };
  const st = K.newStates(p);
  await K.execute(p, [{ name: "д", text: "привет" }], call, st);
  const row = st[0].rows[0];
  assert.deepEqual(row.errors, []);
  assert.equal(row.answer.ответ, "письмо 2");
  assert.match(seen[0].spec, /Навык «тон»\n- пиши тепло/);
  assert.ok(seen.filter((q) => q.role === "критик").every((q) => !q.spec.includes("тепло")));
  assert.match(seen.filter((q) => q.role !== "критик")[1].spec, /четыре: плохо|два: плохо/);
  const why = (l, more) => T.link(T.parseText(T.numbered(l)), { signature: K.signature, ...more }).issues.map((i) => i.text).join();
  assert.match(why(["Загрузи материал как «а».", "Напиши «б» по «а»: в, по навыку [[нет]].", "Сохрани «б»."]), /Навык \[\[нет\]\] не найден/);
  assert.match(why(["Загрузи материал как «а».", "Проверь «а»: все требования."]), /нет раздела «Требования»/);
});

test("замок: закрывается после серии, открывается от любой перемены", () => {
  const parts = new Map([["спека", "1"], ["навык тон", "2"]]);
  const goal = Kits.goalOf("---\nдержится: 3\n---\n");
  const print = Kits.printOf(parts);
  const ok = { print, ok: true };
  const at = (runs, more) => Kits.state({ parts, runs, goal, lock: null, examples: 3, ...more });
  assert.deepEqual([at([ok, ok]).ready, at([ok, ok]).streak, at([ok, ok, ok]).ready], [false, 2, true]);
  assert.equal(at([ok, { print, ok: false }, ok, ok]).streak, 1);
  assert.equal(at([ok, { print: "x", ok: true }, ok]).streak, 1);
  const lock = Kits.parseLock(Kits.lockMd({ name: "п", parts, goal, model: "m", date: "2026-12-23" }));
  assert.equal(at([], { lock }).ready, true);
  assert.equal(at([{ print, ok: false }], { lock }).ready, false);
  const other = new Map([...parts, ["навык тон", "3"], ["агент критик", "4"]]);
  const s = Kits.state({ parts: other, runs: [ok, ok, ok], goal, lock, examples: 3 });
  assert.deepEqual([s.ready, s.changed], [false, ["навык тон", "агент критик"]]);
  const row = (rating) => ({ rating, cells: [{ errors: [], tries: 1 }] });
  assert.ok(Kits.passed([row(0), row(5), row(4)], 1, goal));
  assert.ok(!Kits.passed([row(0), row(5), row(3)], 1, goal));
  assert.ok(!Kits.passed([row(0), row(5)], 1, goal));
});

test("архив читается обычным распаковщиком", () => {
  const dir = mkdtempSync(`${tmpdir()}/pc-`);
  writeFileSync(`${dir}/a.zip`, zip([["п/спека.md", "привет"], ["b.bin", new Uint8Array([0, 255, 3]).buffer]]));
  const code = "import zipfile,sys,json\nz=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None\nprint(json.dumps({n:list(z.read(n)) for n in z.namelist()}))";
  const got = JSON.parse(execFileSync("python3", ["-I", "-c", code, `${dir}/a.zip`], { encoding: "utf8" }));
  assert.deepEqual(got["b.bin"], [0, 255, 3]);
  assert.equal(Buffer.from(got["п/спека.md"]).toString(), "привет");
});

// ---------- облака ----------
const SCHEMA = { type: "object", properties: { a: { type: "string", maxLength: 5 } }, required: ["a"], additionalProperties: false };
const MSG = [{ role: "system", content: "s" }, { role: "user", content: "u" }];
const LIM = { ctx: 6144, out: 1800 };
test("Claude: свой адрес, заголовки и форма, лишних настроек нет", async () => {
  const seen = [];
  const send = async (r) => {
    seen.push({ ...r, body: r.body && JSON.parse(r.body) });
    return { status: 200, text: JSON.stringify({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 2 }, content: [{ type: "thinking", thinking: "" }, { type: "text", text: '{"a":"б"}' }] }) };
  };
  const res = await LLM.chat(send, { kind: "claude", url: "https://api.anthropic.com", model: "claude-opus-5-6", key: "k" }, MSG, SCHEMA, LIM);
  assert.deepEqual([res.text, res.tokens, res.cut], ['{"a":"б"}', 3, false]);
  const [r] = seen;
  assert.equal(r.url, "https://api.anthropic.com/v1/messages");
  assert.deepEqual([r.headers["x-api-key"], r.headers["anthropic-version"], r.headers.Authorization], ["k", "2026-10-21", undefined]);
  assert.deepEqual([r.body.system, r.body.messages.length, r.body.temperature], ["s", 1, undefined]);
  assert.equal(r.body.output_config.format.schema.properties.a.maxLength, undefined);
  await assert.rejects(LLM.chat(async () => ({ status: 200, text: '{"stop_reason":"refusal","content":[]}' }), { kind: "claude", url: "z", model: "m" }, MSG, SCHEMA, LIM), /отказался/);
});

test("облако: непонятную настройку убираем и запоминаем, перегрузку пережидаем, ключ в ошибку не попадает", async () => {
  const seen = [];
  const send = async (r) => {
    const b = JSON.parse(r.body);
    seen.push(b);
    if (b.response_format?.type === "json_schema") return { status: 400, text: '{"error":{"message":"response_format"}}' };
    return { status: 200, text: '{"choices":[{"message":{"content":"{}"},"finish_reason":"stop"}]}' };
  };
  const c = { kind: "gpt", url: "https://one", model: "m", key: "secret" };
  await LLM.chat(send, c, MSG, SCHEMA, LIM);
  await LLM.chat(send, c, MSG, SCHEMA, LIM);
  assert.deepEqual(seen.map((b) => b.response_format?.type), ["json_schema", "json_object", "json_object"]);
  assert.ok(seen.every((b) => b.temperature === undefined && b.max_completion_tokens));
  let n = 0;
  const busy = async (r) => (n++ < 2 ? { status: 429, headers: { "Retry-After": "1" }, text: "{}" } : send(r));
  await LLM.chat(busy, { ...c, url: "https://two", tick: 1 }, MSG, SCHEMA, LIM);
  assert.equal(n > 2, true);
  await assert.rejects(LLM.chat(async () => ({ status: 401, text: "{}" }), c, MSG, SCHEMA, LIM), (e) => /ключ/.test(e.message) && !e.message.includes("secret"));
});

test("у каждого агента может быть своё подключение", () => {
  const cloud = { id: "2", kind: "claude", name: "Claude", url: "u", model: "big", key: "k" };
  const base = { id: "1", kind: "ollama", name: "O", url: "l", model: "small", roles: new Map([["критик", { text: "ищи", conn: cloud }], ["исполнитель", { text: "делай", model: "свой" }]]) };
  assert.deepEqual([LLM.as(base, "критик").kind, LLM.as(base, "критик").model, LLM.as(base, "критик").say], ["claude", "big", "ищи"]);
  assert.deepEqual([LLM.as(base, "исполнитель").kind, LLM.as(base, "исполнитель").model], ["ollama", "свой"]);
});

test("ядро ничего не знает о предметах и не тянет библиотеку", () => {
  for (const f of ["cards", "compile", "kits", "pack"]) {
    const s = readFileSync(new URL(`./src/${f}.mjs`, import.meta.url), "utf8");
    assert.ok(!/library|sources\.mjs|письм|отзыв|spec-kit/i.test(s), f);
  }
});
