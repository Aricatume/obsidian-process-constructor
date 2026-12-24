// Глаголы для списков и таблиц: повтори, отбери, отсортируй, соедини, достань. Модель подменена.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as C from "./src/contract.mjs";
import { filterRows, joinRows, parseWhere, sortRows } from "./src/rows.mjs";
import * as T from "./src/text.mjs";

const build = (lines, loaded = []) => {
  const steps = T.parseText(T.numbered(lines));
  return { steps, ...T.link(steps, { loaded: new Set(loaded) }) };
};
const run = async (lines, text, answer = () => ({}), more = {}) => {
  const { steps, gives, issues } = build(lines, [...(more.blobs?.keys() ?? [])]);
  assert.deepEqual(issues, []);
  const asked = [];
  const call = async (q, job) => {
    asked.push(job.input);
    const a = answer(q, job);
    if (!a) return { answer: null, errors: ["не вышло"] };
    return { answer: a, errors: C.check(q.contract, a, job.input) };
  };
  const got = await T.runText({ name: "п", contract: gives, text: { steps, issues, called: new Map(), context: [], rules: "" } }, { name: "вход", text }, { call, files: new Map(), ...more });
  return { ...got, asked };
};
const why = (lines) => build(lines).issues.map((x) => x.text).join(" | ");
const TABLE = "| Номер | Дата | Сумма | Статус |\n|---|---|---|---|\n| 1 | 03.12.2026 | 12 000,00 | оплачен |\n| 2 | 01.11.2026 | 900 | новый |\n| 3 | 20.12.2026 | 10 500 | новый |\n| 4 | 21.12.2026 |  | новый |";

test("отбери: числа, даты, слова, и/или; несравнимое названо", async () => {
  const rows = [{ с: "12 000,00", д: "03.12.2026", т: "Возврат товара" }, { с: "900", д: "01.11.2026", т: "Вопрос" }, { с: "", д: "", т: "" }];
  const n = (w, o) => filterRows(rows, parseWhere(w), o).rows.map((r) => rows.indexOf(r) + 1).join();
  assert.equal(n("«с» больше 10 000"), "1");
  assert.equal(n("«с» не больше 900 и «д» раньше 02.11.2026"), "2");
  assert.equal(n("«с» меньше 1000 или «т» содержит возврат"), "1,2");
  assert.equal(n("«т» это вопрос, возврат товара"), "1,2");
  assert.equal(n("«т» не вопрос"), "1,3");
  assert.equal(n("«с» пусто"), "3");
  assert.equal(n("«д» не пусто"), "1,2");
  assert.equal(n("«д» раньше сегодня", { today: new Date(2026, 11, 1) }), "2");
  assert.equal(n("«с» больше «порог»", { given: () => "1000" }), "1");
  assert.equal(filterRows(rows, parseWhere("«с» больше 1")).odd[0].row, 3);
  assert.match(parseWhere("«а» это 1 и «б» это 2 или «в» это 3").error, /не смешать/);
  assert.match(parseWhere("подозрительные").error, /Пишите так/);
  assert.throws(() => filterRows(rows, parseWhere("«цена» больше 1")), /Нет колонки «цена»/);
});

test("отсортируй: числа не как текст, пустые в конце; соедини: без пары и дважды видно", () => {
  const rows = [{ а: "900" }, { а: "" }, { а: "12 000" }, { а: "10 500" }];
  assert.deepEqual(sortRows(rows, "а", { down: true }).rows.map((r) => r.а), ["12 000", "10 500", "900", ""]);
  assert.deepEqual(sortRows([{ д: "02.01.2027" }, { д: "31.12.2026" }], "д").rows.map((r) => r.д), ["31.12.2026", "02.01.2027"]);
  const j = joinRows([{ ИНН: "007", Имя: "а" }, { ИНН: "9", Имя: "б" }], [{ ИНН: "7", Имя: "Альфа", Город: "Тверь" }, { ИНН: "7", Имя: "Альфа 2", Город: "Омск" }], ["ИНН"], ["заказы", "клиенты"]);
  assert.deepEqual([j.rows.length, j.alone, j.twice, j.columns], [3, 1, ["007"], ["ИНН", "Имя", "Имя, клиенты", "Город"]]);
});

test("таблица из материала: отобрать, упорядочить, сохранить без модели", async () => {
  const got = await run(["Загрузи материал как «счета».", "Отбери «новые» из «счета»: «Статус» это новый и «Сумма» не пусто.", "Отсортируй «новые» по «Сумма» по убыванию.", "Сохрани «новые»."], TABLE);
  assert.deepEqual(got.errors, []);
  assert.equal(got.asked.length, 0);
  assert.deepEqual(got.answer.новые.match(/^\| \d/gm), ["| 3", "| 2"]);
  assert.match(got.log[1].note, /подошло: 2 из 4/);
});

test("повтори: каждая запись отдельно, результат собирается в таблицу, ошибка в одной не мешает другим", async () => {
  const lines = ["Загрузи материал как «почта».", "Напиши список «письма» по «почта»: каждое письмо.", "Повтори для каждого «письмо» из «письма» до шага 5.", "Достань «поля» из «письмо»: номер, сумма.", "Напиши «суть» по «письмо»: одной фразой.", "Отбери «крупные» из «поля»: «сумма» больше 1000.", "Сохрани «крупные» и «суть»."];
  const got = await run(lines, "А 5 за 2 000,00 руб\nБ 6 за 300,00 руб\nВ сломано", (q, job) => {
    if (q.contract.many) return { записи: job.input.split("\n").map((x) => ({ [q.contract.fields[0].name]: x })) };
    if (q.contract.fields.length === 2) return { номер: job.input.match(/\d/)?.[0] ?? "", сумма: job.input.match(/[\d ]+,00/)?.[0].trim() ?? "" };
    if (/сломано/.test(job.input)) return null;
    return { [q.contract.fields[0].name]: `про ${job.input[0]}` };
  }).catch((e) => e);
  assert.ok(!(got instanceof Error), got.stack);
  assert.match(got.answer.крупные, /\| 5 \| 2 000,00 \|/);
  assert.doesNotMatch(got.answer.крупные, /300/);
  assert.match(got.answer.суть, /про А[\s\S]*про Б/);
  assert.equal(got.log.filter((x) => x.round === "письмо 2 из 3").length, 2);
});

test("повтори: выход из середины это следующая запись, пустой список шаги пропускает", async () => {
  const lines = ["Загрузи материал как «почта».", "Отбери «письма» из «почта»: «т» не пусто.", "Повтори для каждого «письмо» из «письма» до шага 6.", "Напиши «вид» (один из: спам, дело) по «письмо»: что это.", "Сравни «вид» с «спам». Если да, перейди к концу.", "Напиши «ответ» по «письмо»: ответ.", "Сохрани «ответ»."];
  const answer = (q, job) => ({ [q.contract.fields[0].name]: q.contract.fields[0].kind === "один из" ? (/купи/.test(job.input) ? "спам" : "дело") : `ответ на ${job.input.match(/\w+(?= \|$)/)?.[0] ?? "x"}` });
  const got = await run(lines, "| т |\n|---|\n| купи |\n| aaa |\n| bbb |", answer);
  assert.deepEqual(got.errors, []);
  assert.equal(got.answer.ответ.match(/ответ на/g).length, 2);
  const none = await run(lines, "| т |\n|---|\n|  |\n| |", answer).catch((e) => e);
  assert.ok(none instanceof Error || none.asked.length === 0);
});

test("повтори: ошибки в строках видны до запуска, номера сдвигаются вместе со вставкой", () => {
  const L = (a) => ["Загрузи материал как «почта».", "Напиши список «письма» по «почта»: письма.", a, "Напиши «суть» по «письмо»: суть.", "Сохрани «суть»."];
  assert.equal(why(L("Повтори для каждого «письмо» из «письма» до шага 4.")), "");
  assert.equal(why(L("Повтори для каждого «письмо» из «письма» до «суть».")), "");
  assert.match(why(L("Повтори для каждого «письмо» из «письма» до шага 2.")), /ниже этого/);
  assert.match(why(L("Повтори для каждого «письмо» из «почта» до шага 4.")), /одно значение/);
  assert.match(why([...L("Повтори для каждого «письмо» из «письма» до шага 4.").slice(0, 4), "Проверь «суть»: коротко. Если нет, вернись к шагу 4.", "Сохрани «суть»."]), /внутрь повтора/);
  assert.match(T.insert(T.numbered(L("Повтори для каждого «письмо» из «письма» до шага 4.")), 3, "Напиши «тон» по «письмо»: тон."), /до шага 5/);
});

test("достань: одно слово для загрузки и для полей", () => {
  const one = (l) => T.parseText(l)[0];
  assert.deepEqual([one("Достань письма из «почты» за 3 дня.").op, one("Достань письма из «почты» за 3 дня.").days], ["загрузи", 3]);
  assert.equal(one("Возьми материал как «договор».").name, "договор");
  assert.equal(one("Достань [[Клиенты]] как «клиенты».").link, "Клиенты");
  const s = one("Достань «поля» из «договор»: номер, дата (дата), сумма.");
  assert.deepEqual([s.op, s.from, s.fields.map((f) => f.name)], ["достань", ["договор"], ["номер", "дата", "сумма"]]);
  assert.equal(one("Напиши поля [[Б.docx]] по «письмо» как «поля».").op, "достань");
  assert.match(one("Достань «поля» из «договор».").error, /назовите поля/);
});

test("экран фраз: каждая быстрая фраза с каждым примером даёт рабочие строки, ни одна фраза не потерялась", async () => {
  const { PHRASES } = await import("./src/library.mjs");
  const { QUICK, TABS, phrasesOf } = await import("./src/quick.mjs");
  const { READY } = await import("./src/ready.mjs");
  for (const f of QUICK) {
    if (f.ready) {
      assert.ok(READY.has(f.ready), f.ready);
      continue;
    }
    for (let i = 0; i < 3; i++) {
      const v = Object.fromEntries(f.slots.map((s) => [s.key, s.examples[i % s.examples.length]]));
      assert.equal(why(f.lines(v)), "", `${f.id}: ${f.lines(v).join(" ")}`);
    }
  }
  assert.deepEqual(TABS.flatMap((t) => t.from).sort(), PHRASES.map((f) => f.id).sort());
  assert.match(QUICK.find((f) => f.id === "встречи").lines({ срок: "неделю" })[0], /за 7 дней/);
  assert.match(QUICK.find((f) => f.id === "встречи").lines({ срок: "сегодня" })[0], /за 1 день/);
  assert.ok(phrasesOf(TABS[0], "письма").length >= 2);
});

test("письма с файлами: строка читается, черта внутри файла не режет письмо", async () => {
  const L = await import("./src/letters.mjs");
  const s = T.parseText("Достань письма с файлами из «почты» за 3 дня как «счета».")[0];
  assert.deepEqual([s.op, s.letters, s.attached, s.name, s.days], ["загрузи", "письма", true, "счета", 3]);
  const text = L.packed([{ name: "письма", items: [L.withFiles("# Счёт\nпривет", [{ name: "а.docx", text: "до\n---\nпосле\n=== х ===" }]), "# Второе"] }]);
  assert.equal(L.unpacked(text, "письма").length, 2);
  assert.match(L.unpacked(text, "письма")[0], /после/);
  const { lettersLine, wantsOf } = await import("./src/reach.mjs");
  assert.match(lettersLine(wantsOf("возьми из почты счета с вложениями за 3 дня").letters), /письма с файлами из «почты» за 3 дня/);
});

test("построй: слайды сначала текстом, файл строит код, осечка модели не роняет шаг", async () => {
  const got = await run(["Достань материал как «текст».", "Построй слайды «слайды» по «текст»: соседям, до 5 слайдов.", "Построй «показ» по «слайды».", "Сохрани «показ»."], "# Сад\n\n## Дела\n- Полить грядки\n- Купить лейку\n\n## Весна\nВесной посадили 40 саженцев. Зиму пережили 31. Летом не сажаем.", () => null);
  assert.deepEqual(got.errors, []);
  assert.equal(got.books[0].name, "показ.pptx");
  assert.match(got.answer.показ, /^Слайдов: \d\n\n1\. Сад/);
});

test("посчитай: столбец собранной таблицы и таблицы из материала складывает код", async () => {
  const lines = ["Достань материал как «счета».", "Отбери «крупные» из «счета»: «сумма» больше 1 000.", "Посчитай «всего» по «крупные»: сумма по «сумма».", "Посчитай «полная» по «счета»: сложи «Сумма».", "Сохрани «всего» и «полная»."];
  const got = await run(lines, "| № | Сумма |\n|---|---|\n| 1 | 9 600,00 |\n| 2 | 1 200,50 |\n| 3 | 900 |");
  assert.deepEqual([got.answer.всего, got.answer.полная, got.asked.length, got.errors], ["10 800,50", "11 700,50", 0, []]);
  const no = await run([...lines.slice(0, 2), "Посчитай «всего» по «крупные»: сложи «цена».", "Сохрани «всего»."], "| № | Сумма |\n|---|---|\n| 1 | 9 600 |");
  assert.match(no.errors[0], /нет столбца «цена». Есть: №, Сумма/);
});

test("память: строки и мысли не повторяются, таблица остаётся таблицей", async () => {
  const { remember } = await import("./src/memory.mjs");
  const a = remember("", { items: ["Позвонить Ире"] }, { day: "24.12.2026" });
  assert.deepEqual(a, { text: "- 24.12.2026: Позвонить Ире\n", added: 1 });
  assert.equal(remember(a.text, { items: ["позвонить ире", "Купить чай"] }, { day: "25.12.2026" }).text, "- 24.12.2026: Позвонить Ире\n- 25.12.2026: Купить чай\n");
  const t = remember("", { items: [], rows: [{ "№": "1", сумма: "10" }] }, { day: "" });
  const u = remember(t.text, { items: [], rows: [{ "№": "1", сумма: "10" }, { "№": "2", сумма: "20", город: "Тула" }] }, { day: "" });
  assert.deepEqual([u.added, u.text], [1, "| № | сумма | город |\n|---|---|---|\n| 1 | 10 |  |\n| 2 | 20 | Тула |\n"]);
  assert.throws(() => remember(a.text, { items: [], rows: [{ а: "1" }] }, { day: "" }), /назовите память иначе/i);
});

test("запомни и спроси: между запусками помнит, на проверке не пишет, без ответа не работает", async () => {
  const lines = ["Достань материал как «письмо».", "Спроси «кому» (один из: коллеге, клиенту): кому отвечаем?", "Достань из памяти «дела» как «прошлое».", "Собери «ответ» из «кому», «прошлое» и «письмо».", "Запомни «письмо» как «дела».", "Сохрани «ответ»."];
  const box = new Map([["дела", "- 23.12.2026: старое"]]);
  const memory = { get: async (n) => box.get(n) ?? "", add: async (n, v) => (box.set(n, `${box.get(n)}\n${v.items}`), 1) };
  const got = await run(lines, "новое", undefined, { memory, asked: new Map([["кому", "клиенту"]]) });
  assert.deepEqual([got.errors, got.answer.ответ, box.get("дела")], [[], "клиенту\n\n- 23.12.2026: старое\n\nновое", "- 23.12.2026: старое\nновое"]);
  const dry = await run(lines, "новое", undefined, { asked: new Map([["кому", "клиенту"]]) });
  assert.match(JSON.stringify(dry.log), /это проверка/);
  assert.match((await run(lines, "новое")).errors[0], /нет ответа на вопрос «кому отвечаем\?»/);
});

test("отправь: карточка полей уходит строками, список под чертами читается через точку с запятой", async () => {
  const lines = ["Достань материал как «заказ».", "Достань «событие» из «заказ»: номер, товары.", "Сохрани «событие».", "Отправь «событие» в «Склад»."];
  const got = await run(lines, "номер: 103\nтовары:\n  - Лампа\n  - Плед", () => ({ номер: "103", товары: "- Лампа\n  - Плед" }));
  assert.deepEqual(got.posts?.map((p) => [p.place, p.text]), [["Склад", "номер: 103\nтовары: Лампа; Плед"]]);
});
