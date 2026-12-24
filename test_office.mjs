import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import * as C from "./src/contract.mjs";
import { readDocx } from "./src/docx.mjs";
import * as O from "./src/office.mjs";
import * as T from "./src/text.mjs";

const file = (p) => ({ name: p.split("/").pop(), bytes: new Uint8Array(fs.readFileSync(`./test/${p}`)) });
const INVOICE = file("документы/бланк счёта.docx");
const REG = file("таблицы/реестр с итогом.xlsx");
const LETTER = "Счёт № 45 от 14.09.2026. Заказчик ООО «Ромашка», адрес: Тверь, Лесная 5. Насос 2 шт по 1 500,00. Кабель 10 шт по 40,00. Итого 3 400,00. Подписант Иванов И. И.";

const run = async (lines, blobs, answers, { write, unit = { name: "письмо", text: LETTER } } = {}) => {
  const steps = T.parseText(lines.map((l, i) => `${i + 1}. ${l}`).join("\n"));
  const { gives, issues } = T.link(steps, { loaded: new Set(blobs.keys()) });
  if (issues.length) return { issues, errors: issues.map((x) => x.text) };
  const asked = [];
  const call = async (q, job) => {
    asked.push(q.contract.fields.map((f) => f.name));
    const all = answers;
    const answer = q.contract.many ? { записи: all.записи } : Object.fromEntries(q.contract.fields.map((f) => [f.name, all[f.name] ?? ""]));
    return { answer, errors: C.check(q.contract, answer, job.input) };
  };
  const got = await T.runText({ name: "п", contract: gives, needs: [], forms: [], text: { steps, issues, called: new Map(), context: [], rules: "" } }, unit, { files: new Map(), blobs, call, write });
  return { ...got, issues, asked, notes: got.log.flatMap((x) => x.notes ?? []) };
};

test("поля бланка и реестра читаются из самого файла", async () => {
  const w = await O.fieldsOf(INVOICE);
  assert.deepEqual(w.lists[0].fields.map((f) => f.kind), ["текст", "число", "деньги", "деньги"]);
  assert.deepEqual(w.spelled, ["сумма прописью"]);
  const r = await O.fieldsOf(REG);
  assert.equal(r.register, true);
  assert.ok(!r.fields.some((f) => /№/.test(f.name)));
});

test("номер, которого нет в материале, не проходит, даже если он верный", () => {
  const c = { many: false, errors: [], fields: [{ name: "ИНН", kind: "инн", options: [], empty: true, max: null, role: "" }] };
  assert.deepEqual(C.check(c, { ИНН: "7707083893" }, "ИНН 7707 083 893"), []);
  assert.match(C.check(c, { ИНН: "7707083893" }, "ИНН 7707083892")[0], /в материале нет/);
  assert.match(C.check(c, { ИНН: "7707083892" }, "ИНН 7707083892")[0], /ИНН/);
});

test("бланк Word: модель выписала поля, сумму прописью и нумерацию написал код", async () => {
  const blobs = new Map([["Бланк.docx", INVOICE]]);
  const got = await run(["Загрузи материал как «письмо».", "Напиши поля [[Бланк.docx]] по «письмо» как «поля».", "Заполни [[Бланк.docx]] из «поля» как «счёт».", "Сохрани «счёт»."], blobs, {
    номер: "45", Дата_счёта: "14.09.2026", заказчик: "ООО «Ромашка»", адрес: "Тверь, Лесная 5", итого: "3 400,00", подписант: "Иванов И. И.",
    записи: [{ название: "Насос", "кол-во": "2", цена: "1 500,00", сумма: "" }, { название: "Кабель", "кол-во": "10", цена: "40,00", сумма: "" }],
  });
  assert.deepEqual(got.issues, []);
  assert.ok(got.asked.every((x) => x.length <= 8 && !x.some((n) => /прописью/.test(n))));
  assert.equal(got.books.length, 1);
  const { text } = await readDocx(got.books[0].bytes);
  assert.match(text, /Ромашка/);
  assert.match(text, /три тысячи четыреста/i);
  assert.match(text, /3 000,00/);
  assert.ok(got.errors.some((e) => /не заполнено/.test(e)), got.errors.join("|"));
});

test("итог не сошёлся со строками: код говорит, а не чинит", async () => {
  const got = await run(["Загрузи материал как «письмо».", "Напиши поля [[Бланк.docx]] по «письмо» как «поля».", "Сохрани «поля»."], new Map([["Бланк.docx", INVOICE]]), { итого: "3 400,00", записи: [{ название: "Насос", "кол-во": "2", цена: "1 500,00", сумма: "" }] });
  assert.ok(got.errors.some((e) => /«итого».*3 000,00/.test(e.replace(/\u00a0/g, " "))), got.errors.join("|"));
});

test("реестр: строка дописана один раз, на проверке файл не трогаем, с замечаниями не пишем", async () => {
  const lines = ["Загрузи материал как «письмо».", "Напиши поля [[Реестр.xlsx]] по «письмо» как «поля».", "Добавь «поля» в [[Реестр.xlsx]], повтор по «Номер счёта».", "Сохрани «поля»."];
  const answers = { "Дата счёта": "14.09.2026", "Номер счёта": "145", Поставщик: "ООО «Ромашка»", Итого: "3 400,00" };
  const unit = { name: "письмо", text: LETTER.replace("№ 45", "№ 145") };
  const blobs = new Map([["Реестр.xlsx", REG]]);
  let { bytes } = REG;
  let writes = 0;
  const write = async (link, make) => {
    const r = await make({ name: REG.name, bytes });
    if (r.added) writes++;
    ({ bytes } = r);
    return r;
  };
  const dry = await run(lines, blobs, answers, { unit });
  assert.deepEqual(dry.errors, []);
  assert.match(JSON.stringify(dry.log), /в файл не записано/);
  await run(lines, blobs, answers, { write, unit });
  const again = await run(lines, blobs, answers, { write, unit });
  assert.equal(writes, 1);
  assert.match(JSON.stringify(again.log), /уже есть/);
  const bad = await run(lines, blobs, { ...answers, НДС: "500,00", "Сумма без НДС, руб.": "3 000,00" }, { write, unit: { ...unit, text: `${unit.text} Без НДС 3 000,00, НДС 500,00` } });
  assert.equal(writes, 1);
  assert.ok(bad.errors.some((e) => /ничего не добавлено/.test(e)), bad.errors.join("|"));
});

test("сверка: таблица из материала с файлом", async () => {
  const unit = { name: "выписка", text: "| Номер | Сумма |\n|---|---|\n| 1 | 100,00 |\n| 2 | 250,00 |" };
  const csv = { name: "учёт.csv", bytes: new TextEncoder().encode("Номер;Сумма\n1;100,00\n2;205,00\n3;70,00\n") };
  const got = await run(["Загрузи материал как «выписка».", "Сопоставь «выписка» с [[учёт.csv]] по «Номер» как «расхождения».", "Сохрани «расхождения»."], new Map([["учёт.csv", csv]]), {}, { unit });
  assert.deepEqual([got.issues, got.errors], [[], []]);
  const said = Object.values(got.answer).join("\n");
  assert.match(said, /выписка/);
  assert.match(said, /205/);
  assert.match(said, /учёт/);
});

test("списанное дважды число код узнаёт и считает сам, сломанный ИНН называет", async () => {
  const ask = (first, list) => async (c) => (c.many ? { записи: list } : Object.fromEntries(c.fields.map((f) => [f.name, first[f.name] ?? ""])));
  const read = async (f, first, list, source) => {
    const [notes, errors] = [[], []];
    const rows = await O.readFields(f, ask(first, list), { source, notes, errors, seen: () => true });
    return { v: Object.fromEntries(rows.map((r) => [r.поле, r.значение.replace(/\s/g, " ")])), notes, errors };
  };
  const a = await read(INVOICE, { итого: "48 000,00" }, [{ название: "зал", "кол-во": "1", цена: "48 000,00", сумма: "48 000,00" }, { название: "звук", "кол-во": "3", цена: "5 500,00", сумма: "5 500,00" }], "");
  assert.deepEqual([a.v["товары 2, сумма"], a.v.итого, a.errors], ["16 500,00", "64 500,00", []]);
  const b = await read(REG, { "Сумма без НДС, руб.": "6 600,00", НДС: "1 100,00", Итого: "6 600,00" }, [], "ИНН 7707083892. Сумма 6 600,00, в том числе НДС 1 100,00");
  assert.equal(b.v["Сумма без НДС, руб."], "5 500,00");
  assert.equal(b.errors.length, 1);
  assert.match(b.errors[0], /7707083892/);
  // то же число попало только в «без НДС», а итог модель оставила пустым или прибавила налог сама
  for (const Итого of ["", "7 700,00"]) {
    const c = await read(REG, { "Сумма без НДС, руб.": "6 600,00", НДС: "1 100,00", Итого }, [], "Сумма 6 600,00 рублей, в том числе НДС 1 100,00");
    assert.deepEqual([c.v["Сумма без НДС, руб."], c.v.Итого, c.errors], ["5 500,00", "6 600,00", []]);
  }
  const d = await read(REG, { "Сумма без НДС, руб.": "5 500,00", НДС: "1 100,00", Итого: "" }, [], "Без НДС 5 500,00, НДС 1 100,00");
  assert.deepEqual([d.v["Сумма без НДС, руб."], d.v.Итого, d.errors], ["5 500,00", "6 600,00", []]);
});

test("другой реестр: колонка для повтора находится сама", async () => {
  assert.deepEqual(await O.keyFor(REG, ["номер счёта"]), ["Номер счёта"]);
  assert.deepEqual(await O.keyFor(REG, ["Заявка"]), ["Номер счёта"]);
  assert.deepEqual(await O.keyFor(file("таблицы/только шапка.xlsx"), ["Номер счёта"]), []);
});

test("нет файла или не тот файл: понятно до запуска", async () => {
  const got = await run(["Загрузи материал как «письмо».", "Заполни [[Бланк.docx]] из «письмо» как «счёт»."], new Map(), {});
  assert.match(got.issues[0].text, /не найден/);
});
