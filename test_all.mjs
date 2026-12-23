import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as C from "./src/contract.mjs";
import * as K from "./src/core.mjs";
import * as L from "./src/library.mjs";
import * as N from "./src/normalize.mjs";
import * as R from "./src/run.mjs";

const contract = (rows, many = true) => C.parseContract(`---\nвыход: ${many ? "много записей" : "одна запись"}\n---\n## Поля ответа\n| поле | вид | проверка |\n|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`);
const GEN = contract([["а", "текст"], ["б", "один из: х, у", "сверять"], ["в", "дословно", "ключ"]]);
const rec = (а, б, в) => ({ а, б, в });
const ok = (x) => ({ status: 200, text: JSON.stringify({ message: { content: typeof x === "string" ? x : JSON.stringify(x) }, prompt_eval_count: 900, eval_count: 100 }) });
const conn = { kind: "ollama", url: "x", model: "m" };

test("ядро не знает ни одного предметного слова", () => {
  for (const f of ["contract", "core", "run", "normalize", "text", "lora"]) {
    const src = readFileSync(`src/${f}.mjs`, "utf8");
    assert.doesNotMatch(src, /library\.mjs/, f);
    assert.doesNotMatch(src.replace(/\/\/.*$/gm, ""), /челпан|логик|карточк|определени|цитат|извлечь|атомиз/i, f);
  }
  assert.doesNotMatch(readFileSync("src/library.mjs", "utf8"), /челпан|логик|учебник|тезис/i);
});

test("контракт: таблица читается, ошибки объясняются", () => {
  assert.deepEqual(GEN.errors, []);
  assert.match(contract([["а", "картинка"]]).errors[0], /нет такого вида «картинка»/);
  assert.match(contract([["а", "один из: х"]]).errors[0], /два варианта/);
  assert.match(C.parseContract("# пусто").errors[0], /нет таблицы/);
  const again = C.parseContract(`---\nвыход: много записей\n---\n## Поля ответа\n${C.contractMd(GEN.fields)}`);
  assert.deepEqual(again, GEN);
});

test("проверки по видам полей", () => {
  const c = contract([["ч", "число"], ["д", "дата; можно пусто"], ["к", "текст; до 3"], ["м", "дословно"]], false);
  const src = "Место «в тексте» тут";
  assert.deepEqual(C.check(c, { ч: "1 200,5", д: "", к: "абв", м: 'место "в тексте"' }, src), []);
  assert.equal(C.check(c, { ч: "много", д: "31.02.2026", к: "абвг", м: "нет такого" }, src).length, 4);
  assert.match(C.check(c, { ч: "1", д: "", к: "а", м: "тут", z: "" }, src)[0], /лишнее поле/);
  assert.match(C.check(GEN, { записи: [rec("1", "х", "тут"), rec("2", "у", "тут")] }, src)[0], /повторы/);
  for (const bad of [null, [], { записи: "x" }, { записи: [null] }, "x"]) assert.ok(C.check(GEN, bad, src).length);
  assert.deepEqual(C.check(GEN, { записи: [] }, src), []);
});

test("сравнение с примером: ключ, значения, лишнее", () => {
  const src = "первое место и второе место и третье";
  const exp = [rec("А", "х", "первое место"), rec("Б", "у", "второе место")];
  const s = C.compare(GEN, { записи: [rec("иначе", "х", "первое место и"), rec("Б", "х", "второе место"), rec("В", "х", "третье")] }, exp, src);
  assert.deepEqual([s.total, s.right, s.typed, s.extra], [2, 2, 1, 1]);
  assert.equal(C.compare(contract([["т", "текст"]], false), { т: "а" }, [{ т: "б" }], ""), null);
  const one = contract([["н", "дословно", "сверять"], ["с", "дословно; можно пусто", "сверять"]], false);
  assert.equal(C.compare(one, { н: "5", с: "1 200 000 руб." }, [{ н: "5", с: "1200000 руб" }], "").right, 2);
});

test("запись в заметку и обратно", () => {
  const a = { записи: [rec("А | 1", "х", "м"), rec("Б", "у", "н")] };
  assert.deepEqual(C.parseRecords(GEN, C.answerMd(GEN, a)), a.записи);
  const one = contract([["н", "текст"], ["с", "текст"]], false);
  assert.deepEqual(C.parseRecords(one, C.answerMd(one, { н: "1", с: "2" })), [{ н: "1", с: "2" }]);
  assert.deepEqual(C.parseRecords(one, "| н | с |\n|---|---|\n| 1 | 2 |"), [{ н: "1", с: "2" }]);
  assert.deepEqual(C.parseRecords(GEN, "Записей быть не должно."), []);
});

test("части документа собираются, споры видны", () => {
  const one = contract([["н", "число; можно пусто", "сверять"]], false);
  assert.deepEqual(C.merge(one, [{ н: "" }, { н: "1" }, { н: "1" }]), { н: "1" });
  assert.deepEqual(C.merge(one, [{ н: "1" }, { н: "2" }]), { н: "1 / 2", спорно: ["н"] });
  const rules = contract([["п", "один из: а, б", "ключ"], ["о", "один из: да, нет; можно пусто", "сверять"]]);
  assert.deepEqual(C.merge(rules, [{ записи: [{ п: "а", о: "" }] }, { записи: [{ п: "а", о: "да" }, { п: "б", о: "нет" }] }]).записи, [{ п: "а", о: "да" }, { п: "б", о: "нет" }]);
});

// ---------- обработчик ----------
const MESS = `Привет, вот тут всё накидал, надо чтобы отчёт сам собирался по пятницам

import pandas as pd

def load(path):
    df = pd.read_csv(path)

    return df.dropna()

дата;сумма;кто
01.12;500;Аня
02.12;700;Олег

Аня: а кому его отправлять?
Олег: пока непонятно
Аня: ладно, спрошу

{
  "to": ["a"],

  "day": 5
}

2026-12-01 10:00:01 INFO start
2026-12-01 10:00:02 ERROR no file

## Ещё
- и чтобы не дольше минуты
- сумма: без копеек

\`\`\`sql
SELECT 1
\`\`\`
`;

test("куча раскладывается по видам и ничего не теряет", () => {
  const b = N.blocks(MESS, "куча.md");
  assert.deepEqual(b.map((x) => x.form), ["текст", "код", "таблица", "переписка", "данные", "журнал", "текст", "код"]);
  assert.equal(b.map((x) => x.text).join("\n"), MESS);
  b.forEach((x, i) => assert.equal(x.from, i ? b[i - 1].to + 1 : 1));
  for (const t of ["", "\n\n", "одна строка", "```\nне закрыт", "---\nа: 1\n---\nтекст", "а\r\nб"]) assert.equal(N.blocks(t).map((x) => x.text).join("\n"), t.replace(/\r\n/g, "\n"));
});

test("обычный текст не принимается за код, таблицу или переписку", () => {
  for (const t of [
    "Сумма: 500\nСрок: пятница\nАдрес: Москва",
    "Мы пришли, увидели, победили.\nПотом ушли, вернулись, поели.",
    "Нужно проверить, что if и for понятны новичку; остальное потом.",
    "1. Первое\n2. Второе\n3. Третье",
    "Он сказал: приду.\nОна сказала: хорошо.",
    "# Заголовок\nПросто текст (с пояснением).",
  ]) assert.deepEqual(N.blocks(t).map((x) => x.form), ["текст"], t);
});

test("вид файла по расширению, фильтр видов, адрес куска", () => {
  assert.equal(N.blocks("a,b\n1,2", "x.csv")[0].form, "таблица");
  assert.equal(N.blocks("просто слова", "x.py")[0].form, "код");
  const p = N.prepare(MESS, "куча.md", ["код"]);
  assert.equal(p.length, 2);
  assert.match(p[0].where, /куча\.md, строки 3–/);
  assert.ok(!N.prepare("---\nа: 1\n---\nтекст", "x.md").some((x) => x.form === "данные"));
});

test("длинное режется по своим границам", () => {
  const table = `имя;цена\n${Array.from({ length: 500 }, (_, i) => `товар ${i};${i}`).join("\n")}`;
  const t = N.cut({ form: "таблица", text: table });
  assert.ok(t.length > 1 && t.every((x) => x.startsWith("имя;цена\n") && x.length <= 3000));
  assert.equal(t.flatMap((x) => x.split("\n").slice(1)).length, 500);
  const code = Array.from({ length: 160 }, (_, i) => `def f${i}(x):\n    y = x + ${i}\n    return y * ${i}\n`).join("\n");
  const c = N.cut({ form: "код", text: code });
  assert.ok(c.length > 1 && c.every((x) => x.startsWith("def ") && x.length <= 3000));
  assert.equal(c.join("\n").match(/def f/g).length, 160);
  const prose = `# Глава\n\n${"Слово за словом. ".repeat(500)}`;
  const s = N.cut({ form: "текст", text: prose });
  assert.ok(s.every((x) => x.length <= 3000 && x.startsWith("# Глава")));
  assert.equal(s.join(" ").match(/Слово/g).length, 500);
  assert.ok(N.cut({ form: "данные", text: "x".repeat(9000) }).every((x) => x.length <= 3000));
});

// ---------- библиотека ----------
test("из каждой фразы получается рабочая спека", () => {
  for (const f of [...L.PHRASES, L.FREE])
    for (const group of f.group ? [f.group] : L.GROUPS.map((g) => g.id)) {
      const values = Object.fromEntries([...f.slots, ...L.COMMON].map((s) => [s.key, s.examples[0] ?? L.presetOf(group).success[0]]));
      const input = { phrase: f, group, values, name: f.title, model: "m", fields: L.fieldsFor(f, group, values), many: L.manyFor(f, group), forms: L.formsFor(f, group) };
      assert.ok(input.forms.every((x) => x in N.FORMS));
      const files = L.buildFiles(input);
      const c = C.parseContract(files["спека.md"]);
      assert.deepEqual(c.errors, [], f.id);
      assert.deepEqual(c.fields, input.fields, f.id);
      assert.equal(c.many, input.many);
      assert.doesNotMatch(files["спека.md"], /undefined|\{|…/, f.id);
      assert.equal(R.parseExample(files["примеры/01 образец.md"], c), null);
      assert.equal(L.safeName(f.title), f.title);
      assert.ok(R.specPrompt(files["спека.md"]).length < 2500);
    }
});

test("поиск и подбор фразы к хотелке", () => {
  for (const q of ["договор", "звонок", "пост", "ТЗ", "спека", "договоры", "код"]) assert.ok(L.search(q).length, q);
  assert.ok(L.search("пост").every((f) => f.id !== "поля"));
  assert.equal(L.search("").length, L.PHRASES.length);
  assert.equal(L.search("абракадабра").length, 0);
  assert.ok(L.suggest("проверить договор по нашим правилам").some((f) => f.id === "по-списку"));
  assert.ok(L.suggest("сделать из заметок пост для подписчиков").some((f) => f.id === "превратить"));
  assert.deepEqual(L.suggest("ъъъ"), []);
});

test("нейтральный пример проходит собственные проверки", () => {
  const files = L.demoFiles("m");
  const c = C.parseContract(files["спека.md"]);
  const ex = Object.entries(files).filter(([k]) => k.startsWith("примеры/")).map(([, md]) => R.parseExample(md, c));
  assert.equal(ex.length, 10);
  for (const e of ex) {
    assert.deepEqual(C.check(c, e.expected[0], e.input), []);
    assert.equal(C.compare(c, e.expected[0], e.expected, e.input).right, 2);
  }
});

// ---------- вызов и цепочки ----------
const proc = (name, c, more = {}) => ({ name, folder: `п/${name}`, contract: c, needs: [], forms: [], spec: "с", ...more });
const TEXT = contract([["т", "текст"]], false);

test("вызов: выдумка ловится, одна попытка исправить, длинное не отправляется", async () => {
  const p = proc("п", GEN);
  const good = { записи: [rec("а", "х", "тут есть")] };
  const lie = { записи: [rec("а", "х", "этого нет")] };
  let n = 0;
  let r = await R.once(async () => ok(n++ ? good : lie), conn, p, { input: "вот тут есть" });
  assert.deepEqual([r.errors.length, r.tries, r.tokens], [0, 2, 1000]);
  r = await R.once(async () => ok(lie), conn, p, { input: "вот тут есть" });
  assert.match(r.errors[0], /нет в документе/);
  assert.equal((await R.once(async () => ok("упс"), conn, p, { input: "а" })).answer, null);
  assert.match((await R.once(null, conn, p, { input: "я".repeat(20000) })).errors[0], /не помещается/);
});

test("поиск по документам: источник ставит код", async () => {
  const c = contract([["ответ", "текст"], ["источник", "дословно"]]);
  const p = proc("п", c, { search: true, base: [{ file: "а.md", text: "Доставка занимает три дня." }, { file: "б.md", text: "Возврат за неделю." }] });
  const r = await R.once(async () => ok({ записи: [{ ответ: "Три дня", источник: "занимает три дня" }] }), conn, p, { input: "Сколько идёт доставка?" });
  assert.equal(r.answer.записи[0].файл, "а.md");
  assert.match((await R.once(null, conn, p, { input: "жираф" })).errors[0], /ничего не нашлось/);
});

const fake = async (p, job) => ({ errors: [], answer: p.contract === TEXT ? { т: `пост: ${job.input.split("\n")[0]}` } : { записи: [rec(`${job.input}1`, "х", "м"), rec(`${job.input}2`, "у", "н")] } });
const chain = (...steps) => ({ name: "ц", folder: "п/ц", steps });
const doc = [{ name: "д", text: "раз" }];

test("цепочка: стыки проверяются по именам полей до первого вызова", async () => {
  const good = chain(proc("разбор", GEN), proc("посты", TEXT, { needs: ["а", "в"] }));
  assert.deepEqual(K.typecheck(good), []);
  const bad = chain(proc("посты", TEXT), proc("дальше", GEN, { needs: ["суть"] }));
  assert.match(K.typecheck(bad)[0], /«дальше» ждёт на входе: суть.*у него: т/);
  await assert.rejects(K.execute(bad, doc, () => assert.fail("вызов"), K.newStates(bad)), /ждёт на входе/);
  assert.match(K.typecheck(chain())[0], /нет шагов/);
});

test("записи идут дальше по одной, цепочка сама становится шагом", async () => {
  const inner = chain(proc("разбор", GEN), proc("посты", TEXT));
  let out = await K.execute(inner, doc, fake, K.newStates(inner));
  assert.deepEqual(out.map((u) => u.text), ["пост: ### раз1", "пост: ### раз2"]);
  const outer = chain(inner, proc("ещё", TEXT));
  const st = K.newStates(outer);
  assert.deepEqual(st.map((s) => s.title), ["ц › разбор", "ц › посты", "ещё"]);
  out = await K.execute(outer, doc, fake, st);
  assert.equal(out.length, 2);
  assert.deepEqual(st.map((s) => [s.done, s.made, s.state]), [[1, 2, "done"], [2, 2, "done"], [2, 2, "done"]]);
});

test("проба, остановка, ошибки и пустой шаг не теряют сделанное", async () => {
  const p = chain(proc("разбор", GEN), proc("посты", TEXT));
  let st = K.newStates(p);
  await K.execute(p, doc, fake, st, { limit: 1 });
  assert.deepEqual(st.map((s) => [s.done, s.skipped]), [[1, 0], [1, 1]]);
  st = K.newStates(p);
  let calls = 0;
  await K.execute(p, doc, (...a) => (calls++, fake(...a)), st, { stopped: () => calls >= 2 });
  assert.deepEqual([st[1].state, st[1].rows.length], ["stop", 1]);
  st = K.newStates(p);
  const out = await K.execute(p, doc, async (q, j) => (j.input.includes("раз1") ? { answer: null, errors: ["плохо"] } : fake(q, j)), st);
  assert.equal(out.length, 1);
  assert.deepEqual(st[1].rows[0].errors, ["плохо"]);
  st = K.newStates(p);
  await K.execute(p, doc, async () => ({ errors: [], answer: { записи: [] } }), st);
  assert.equal(st[1].state, "wait");
});

test("результат одного процесса это вход другого", () => {
  const note = R.resultNote({ name: "р", contract: GEN, model: "m", started: "2026-12-23", rows: [{ name: "д", answer: { записи: [rec("А", "х", "м"), rec("Б", "у", "н")] }, errors: ["x"] }] });
  assert.deepEqual(R.toUnits("р.md", note).map((u) => [u.name, u.record]), [["А", true], ["Б", true]]);
  assert.equal(R.toUnits("р.md", "### не записи\n- **а:** б").length, 1);
  assert.ok(!R.toUnits("р.md", "### не записи\n- **а:** б")[0].record);
});

test("шаги хранятся ссылками, правка не трогает остальное", () => {
  const s = [proc("Раз → два", GEN), proc("Три", TEXT)];
  const md = K.chainSpec("Ц", s);
  assert.deepEqual(K.parseSteps(md), ["п/Раз → два/спека", "п/Три/спека"]);
  const own = `${md}\n## Заметки\nмоё $& [[чужая ссылка]]\n`;
  const next = K.replaceSteps(own, [s[1]]);
  assert.deepEqual(K.parseSteps(next), ["п/Три/спека"]);
  assert.match(next, /## Заметки\nмоё \$& \[\[чужая ссылка\]\]/);
  assert.equal(K.replaceSteps(next, [s[1]]), next);
  assert.equal(K.asCode(s), "шаг_1 = раз_два(документ)   # список\nрезультат = три(шаг_1)");
});

test("итог судит по худшему повтору", () => {
  const c = (right, errors = []) => ({ errors, score: { total: 2, right, typed: right, extra: 0, given: 2, notes: [] }, tokens: 1, tries: 1, answer: null });
  const rows = (n, ...cells) => Array.from({ length: n }, (_, i) => ({ name: `${i}`, cells }));
  assert.match(R.summary(rows(10, c(2), c(2), c(2)), 3).verdict, /держится/);
  assert.match(R.summary(rows(10, c(2), c(2), c(1)), 3).verdict, /точности/);
  assert.match(R.summary(rows(3, c(2), c(2), c(2)), 3).verdict, /мало/);
  assert.match(R.summary(rows(10, c(2), c(2), c(2, ["x"])), 3).verdict, /не прошли/);
  assert.match(R.report({ name: "а", contract: GEN, model: "m", rows: rows(1, c(2)), repeats: 1, started: "", seconds: 1 }), /Значения верны/);
});
