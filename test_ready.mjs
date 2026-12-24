// Готовые процессы, метки и нормы: без модели, она подменена
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "./src/contract.mjs";
import * as K from "./src/core.mjs";
import * as Lb from "./src/labels.mjs";
import * as P from "./src/places.mjs";
import * as R from "./src/run.mjs";
import * as T from "./src/text.mjs";
import { READY, readyFiles } from "./src/ready.mjs";

const SCHEME = "# С\n\n## тема: один из\n- деньги: цена\n- прочее: всё остальное\n\n## кто: несколько из\n- заказчик\n- исполнитель\n\n## сумма: число, рублей\n";
const build = (lines, notes = {}, called = new Map()) => {
  const steps = T.parseText(T.numbered(lines));
  return { steps, ...T.link(steps, { called, loaded: new Set(Object.keys(notes)), notes: new Map(Object.entries(notes)), signature: K.signature }) };
};
const run = (built, text, call, files = {}, unit = {}) => T.runText({ name: "п", contract: built.gives, text: { ...built, called: new Map() } }, { name: "м", text, ...unit }, { call, files: new Map(Object.entries(files)) });

test("каждый готовый процесс собирается без замечаний, ссылки ведут в свою папку", () => {
  assert.equal(READY.size, 26);
  for (const name of READY.keys()) {
    const files = readyFiles(name, `Киты/${name} 2`);
    const path = (link) => (/\.(docx|xlsx)$/.test(link) ? link : `${link}.md`).replace(`Киты/${name} 2/`, "");
    const read = (p) => {
      const md = files[p];
      if (!/^шаблон: ход$/m.test(md)) return { name: p, contract: C.parseContract(md), needs: [] };
      const steps = T.parseText(C.sectionOf(md, ["Ход"]));
      const called = new Map();
      const notes = new Map();
      for (const s of steps) if (s.link) {
        assert.ok(files[path(s.link)] !== undefined, `${name}: нет файла ${s.link}`);
        if (s.op === "вызови") called.set(s.link, read(path(s.link)));
        else notes.set(s.link, files[path(s.link)]);
      }
      const { issues, gives } = T.link(steps, { called, loaded: new Set(notes.keys()), notes, signature: K.signature });
      return { name: p, contract: gives, text: { steps, issues, called } };
    };
    assert.deepEqual(K.typecheck(read("спека.md")), [], name);
  }
});

test("разметь: метки только из схемы, числа только из места, отбор делает код", async () => {
  const lines = ["Загрузи материал как «док».", "Разметь «док» по [[с]] и получи «карта».", "Найди «оплата» по «карта»: тема это деньги, кто это заказчик, сумма есть.", "Сохрани «оплата» и «карта»."];
  const b = build(lines, { с: SCHEME });
  assert.deepEqual(b.issues, []);
  const text = "## Цена\nЗаказчик платит 500 рублей.\n\n## Срок\nРаботы идут до мая.";
  const seen = [];
  const r = await run(b, text, async (p) => {
    seen.push(p);
    return { errors: [], answer: { 1: { тема: "деньги", кто: ["заказчик", "сосед"], сумма: "500 рублей" }, 2: { тема: "космос", кто: [], сумма: "900 рублей" } } };
  }, { с: SCHEME });
  assert.deepEqual(r.errors, []);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].own.schema.properties[1].properties.сумма.enum, ["500 рублей", ""]);
  assert.equal(seen[0].own.schema.properties[2].properties.сумма, undefined);
  assert.equal(r.answer.оплата, "Заказчик платит 500 рублей. _(Цена, строка 2)_");
  assert.match(r.answer.карта, /\| Работы идут до мая\. \| не ясно \|  \|  \|/);
  assert.match(r.log[1].note, /проверьте метки/);
  // карта, сохранённая заметкой, читается обратно
  const again = build(["Загрузи [[карта]] как «карта».", "Найди «оплата» по «карта»: тема это деньги.", "Сохрани «оплата»."], { карта: r.answer.карта });
  assert.deepEqual(again.issues, []);
  assert.match((await run(again, "", null, { карта: r.answer.карта })).answer.оплата, /^Заказчик платит 500 рублей\./);
});

test("ошибки схемы, нормы и условия видны до запуска", () => {
  const one = (last, notes) => build(["Загрузи материал как «д».", ...last, "Сохрани «д»."], notes).issues[0]?.text ?? "";
  assert.match(one(["Разметь «д» по [[нет]]."], {}), /не найдена/);
  assert.match(one(["Разметь «д» по [[с]]."], { с: "## тема: цвет" }), /нет вида «цвет»/);
  assert.match(one(["Разметь «д» по [[с]].", "Найди «д» по «д»: тема это погода."], { с: SCHEME }), /нет варианта «погода»/);
  assert.match(one(["Разметь «д» по [[с]].", "Найди «д» по «д»: цвет это красный."], { с: SCHEME }), /Метки «цвет» в схеме нет/);
  assert.match(one(["Сверь «д» с [[н]]."], { н: "пусто" }), /нет таблицы/);
  assert.match(one(["Сверь «д» с [[н]]."], { н: "| п | ф | н |\n|---|---|---|\n| а | б | не больше много |" }), /не понял «не больше много»/);
});

test("сверь: вердикт считает код, плохие правила отбираются кодом", async () => {
  const norm = "| правило | поле | норма |\n|---|---|---|\n| оплата | срок оплаты | не больше 10 |\n| аванс | аванс | не больше 30 % от «цена» |\n| суд | суд | у заказчика |\n| тайна | тайна | хранить |";
  const b = build(["Загрузи материал как «факты».", "Сверь «факты» с [[норма]] и получи «проверка».", "Найди «проблемы» по «проверка»: итог это нет или не сказано.", "Сохрани «проверка» и «проблемы»."], { норма: norm });
  assert.deepEqual(b.issues, []);
  const r = await run(b, "- **цена:** 480 000\n- **аванс:** 120 000 рублей\n- **срок оплаты:** 15\n- **суд:** у заказчика\n- **тайна:** ", null, { норма: norm });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.answer.проверка.split("\n").map((l) => l.replace(/^- /, "").split(/[:.] ?/).slice(0, 2).join(" ")), ["оплата нет", "аванс да", "суд да", "тайна не сказано"]);
  assert.match(r.answer.проблемы, /оплата: нет\. В документе: 15\. Норма: не больше 10/);
});

test("одно негодное поле очищается и называется, остальные остаются", async () => {
  const contract = C.parseContract("## Поля ответа\n| а | б | в |\n|---|---|---|\n| город | дословно; можно пусто | сверять |\n| срок | число | сверять |");
  const send = async () => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content: '{"город":"Уфа","срок":"5"}' }, finish_reason: "stop" }] }) });
  const conn = { kind: "llamacpp", url: "http://x/v1", model: "m", roles: new Map() };
  const p = { name: "п", contract, spec: "", needs: [], forms: [] };
  const [st] = K.newStates(p);
  await K.execute(p, [{ name: "м", text: "Едем в Уфу на 5 дней" }], (q, j) => R.once(send, conn, q, j), [st]);
  assert.deepEqual(st.rows[0].answer, { город: "", срок: "5" });
  assert.match(st.rows[0].errors[0], /«город».*Поле оставлено пустым/);
});

test("даты и числа: промежуток не превращается в чужую дату, запятая в числе не делит вариант", () => {
  const d = (x) => C.tidyValue({ kind: "дата" }, x);
  assert.deepEqual(["«01» сентября 2026 г.", "5 февраля 2027", "01.02.2026 (1 февраля 2026)"].map(d), ["01.09.2026", "05.02.2027", "01.02.2026"]);
  for (const x of ["с 7 по 11 сентября 2026 года", "с 1 мая 2026 по 3 июня 2026"]) assert.equal(d(x), x);
  const opts = (k) => C.parseContract(`## Поля ответа\n| а | б | в |\n|---|---|---|\n| к | один из: ${k} | |`).fields[0].options;
  assert.deepEqual(opts("не больше 0,1 %, больше"), ["не больше 0,1 %", "больше"]);
  assert.deepEqual(opts("1,2,3"), ["1", "2", "3"]);
});

test("адрес из PDF доходит до ответа, пометки страниц местами не становятся", async () => {
  assert.deepEqual(P.places("%% стр. 1 %%\n\nТекст.").map((p) => p.text), ["Текст."]);
  const b = build(["Загрузи материал как «д».", "Найди «м» по «д»: строки со словом залог.", "Сохрани «м»."]);
  const r = await run(b, "Введение.\n\nЗалог 50.", null, {}, { where: ["стр. 1, строка 1", "", "стр. 2, строка 7"], doubts: [{ где: "стр. 3", что: "только картинка", важно: true }, { где: "Лист 1", что: "мелочь" }] });
  assert.equal(r.answer.м, "Залог 50. _(стр. 2, строка 7)_");
  assert.equal(r.errors.length, 1);
  assert.match(r.log[0].note, /мелочь/);
});

test("спросить документ: ответа нет, сомнительные места остаются видны с пометкой", async () => {
  const files = readyFiles("Спросить документ", "П");
  const steps = C.sectionOf(files["спека.md"], ["Ход"]);
  const notes = Object.fromEntries(Object.entries(files).filter(([k]) => /^(документ|нет ответа)\.md$/.test(k)).map(([k, v]) => [`П/${k.slice(0, -3)}`, v]));
  const b = build(T.parseText(steps).map((s) => s.raw), notes);
  assert.deepEqual(b.issues, []);
  const go = (yes) => run(b, "Есть ли гарантия?", async (p) => {
    const f = p.contract.fields;
    if (f[0].kind === "номера") return { errors: [], answer: { номера: "" } };
    if (f[0].name === "толк" || f[0].options?.includes("о другом")) return { errors: [], answer: { [f[0].name]: "о другом" } };
    return { errors: [], answer: Object.fromEntries(f.map((x) => [x.name, x.name === yes ? "да" : "нет"])) };
  }, notes);
  const none = await go("");
  assert.match(none.answer.пометка, /Прямого ответа/);
  assert.equal(none.answer.места, "");
  assert.deepEqual(none.errors, []);
  const some = await go("1");
  assert.match(some.answer.пометка, /Прямого ответа/);
  assert.match(some.answer.места, /Исполнитель ежемесячно/);
});

test("места со второго взгляда берём, только если модель их подтвердила", async () => {
  const b = build(["Загрузи материал как «в».", "Загрузи [[д]] как «д».", "Найди «м» по «д» для «в»: ответ на вопрос.", "Сохрани «м»."], { д: "Лимит 120.\n\nАрхив 5 лет.\n\nСклад в Туле." });
  const go = (sure) => run(b, "Кто отвечает за договор?", async (p) => {
    const f = p.contract.fields;
    if (f[0].kind === "номера") return { errors: [], answer: { номера: "1, 2" } };
    if (f[0].options.includes("да")) return { errors: [], answer: Object.fromEntries(f.map((x) => [x.name, "нет"])) };
    assert.deepEqual(f.map((x) => x.name), ["1", "2"]);
    return { errors: [], answer: { 1: "о другом", 2: sure } };
  }, { д: "Лимит 120.\n\nАрхив 5 лет.\n\nСклад в Туле." });
  assert.equal((await go("о другом")).answer.м, "");
  assert.match((await go("об этом")).answer.м, /^Архив 5 лет\./);
});

test("бланк отличаем от инструкции", async () => {
  const { isBlank } = await import("./src/compile.mjs");
  assert.ok(isBlank("spec-template", "что угодно"));
  assert.ok(isBlank("счёт", Array(6).fill("Клиент: [Название компании]").join("\n")));
  assert.ok(!isBlank("checklist", `---\ndescription: проверка\n---\n${Array(9).fill("Проверь [это место]").join("\n")}`));
  assert.ok(!isBlank("отчёт", "Пиши коротко.\nУкажи [дата].\nНе хвались.\nНазови цифры.\nСсылки давай в конце.\nБез воды."));
});

test("каталог: только со свободной лицензией, имена не повторяются, без сети остаётся знакомое", async () => {
  const S = await import("./src/sources.mjs");
  const tree = ["skills/a/SKILL.md", "skills/a/LICENSE.txt", "skills/a/references/x.md", "skills/b/SKILL.md", "README.md", "skills/a/README.md", "skills/a/run.py"];
  assert.deepEqual(S.listOf("skill", tree, "1").map((x) => [x.name, x.group]), [["a", "Скиллы"], ["a x", "Внутри a"]]);
  const get = async (url) => (url.includes("commits") ? [{ sha: "f00" }] : { tree: [...tree, "LICENSE"].map((path) => ({ path, type: "blob" })) });
  const live = await S.catalog("skill", get);
  assert.ok(live.live && live.items.every((x) => x.url.includes("/f00/")));
  const off = await S.catalog("spec", async () => { throw new Error("сети нет"); });
  assert.ok(!off.live && off.items.length > 10);
  assert.equal(S.lawName("Apache License\nVersion 2.0"), "Apache 2.0");
  assert.equal(S.lawName("All rights reserved"), null);
});

test("пост из текста: абзацы автора целиком, предел держит код, лишние слова вычёркнуты", async () => {
  const files = { слова: "кстати\nкак известно\nстоит отметить, что" };
  const built = build(["Загрузи материал как «текст».", "Загрузи [[слова]] как «лишние».", "Найди «о чём» по «текст»: строки со словом О чём пост.", "Найди «суть» по «текст» для «о чём»: не больше двух абзацев. Что отвечает?", "Найди «случай» по «текст» для «о чём»: не больше одного абзаца. Какой случай?", "Собери «пост» из «случай» и «суть».", "Вычеркни из «пост» «лишние».", "Сохрани «пост»."], files);
  assert.deepEqual(built.issues, []);
  const text = "О чём пост: как выбрать часы\n\nКстати, первым делом послушайте ход. Он должен быть ровный.\n\nПогода сегодня хорошая, и настроение у нас тоже.\n\nКак-то принесли мне часы с вокзала. Внутри, как известно, стояла батарейка.\n\nСтоит отметить, что ржавчина опаснее царапин на стекле.";
  const seen = [];
  const r = await run(built, text, async (p, j) => (seen.push(j.input), { errors: [], answer: { номера: seen.length === 1 ? "4, 1, 2" : "3" } }), files);
  assert.ok(!seen[0].includes("О чём пост"));
  assert.equal(r.answer.пост, "Как-то принесли мне часы с вокзала. Внутри стояла батарейка.\n\nПервым делом послушайте ход. Он должен быть ровный.\n\nРжавчина опаснее царапин на стекле.");
});
