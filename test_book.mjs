// Книга Excel внутри процесса: модель подменена, остальное настоящее
import test from "node:test";
import assert from "node:assert/strict";
import * as K from "./src/core.mjs";
import * as T from "./src/text.mjs";
import { makeBook, readBook } from "./src/xlsx.mjs";
const LINES = ["Загрузи материал как «просьба».", "Загрузи книгу как «книга».", "Напиши «правки» (правки) по «просьбе» и «книге»: что поменять.", "Пересчитай «расчёт» по «книге» и «правкам».", "Напиши «цель» (цель) по «просьбе», «книге» и «правкам»: чего добиться.", "Напиши «ищем» (ячейка) по «просьбе», «книге» и «цели»: что найти.", "Подбери «расчёт» по «расчёту», «цели» и «ищем».", "Напиши «показать» (ячейки) по «просьбе» и «книге»: что показать.", "Посчитай «ответ» по «расчёту» и «показать»: что изменилось.", "Сохрани «ответ» и «расчёт»."];
const book = () => makeBook([{ name: "Л", rows: [["Цена", 100], ["Штук", 20], ["Выручка", { f: "B1*B2", v: 2000 }]] }]);
const build = (lines) => {
  const steps = T.parseText(T.numbered(lines));
  return { steps, ...T.link(steps, { signature: K.signature }) };
};
const go = async (wish, answers) => {
  const { steps, issues, gives } = build(LINES);
  assert.deepEqual(issues, []);
  const asked = [];
  const proc = { name: "п", contract: gives, text: { steps, issues, called: new Map() } };
  const res = await T.runText(proc, { name: "м", text: wish, books: new Map([["к.xlsx", await book()]]) }, { call: async (p, j) => (asked.push(p.name), { answer: answers.shift(), errors: [] }) });
  return { ...res, asked, out: res.books?.length ? (await readBook(res.books[0].bytes)).sheets : null };
};
test("правка: два вызова модели, книга пересчитана", async () => {
  const r = await go("Что с выручкой, если цену поднять на 10%?", [{ записи: [{ число: "10%", что: "цена", роль: "новое", номер: "1" }] }, { что: "выручка", номер: "3" }]);
  assert.deepEqual(r.errors, []);
  assert.equal(r.asked.length, 2);
  assert.equal(r.out[0].cells.get("B1").v, 110);
  assert.equal(r.out[0].cells.get("B3").v, 2200);
  assert.match(r.answer.ответ, /Выручка \(B3\) \| 2 000 \| 2 200/);
});
test("подбор и варианты", async () => {
  const r = await go("Сколько штук надо, чтобы выручка была не меньше 5 тысяч?", [{ что: "", номер: "3", условие: "не меньше", число: "5 тысяч" }, { что: "", номер: "2" }, { что: "", номер: "3" }]);
  assert.equal(r.out[0].cells.get("B2").v, 50);
  const v = await go("Выручка при цене 90 и 120", [{ записи: [{ число: "90 и 120", что: "", роль: "новое", номер: "1" }] }, { что: "", номер: "3" }]);
  assert.equal(v.out[1].name, "Варианты");
  assert.deepEqual([v.out[1].cells.get("B2").v, v.out[1].cells.get("B3").v], [1800, 2400]);
  assert.equal(v.out[0].cells.get("B1").v, 100);
});
test("нестыковки видны до запуска", () => {
  assert.match(build(LINES.filter((_, i) => i !== 1)).issues[0].text, /Не из чего выбирать|ещё не появилось/);
  assert.match(build([LINES[0], "Пересчитай «р» по «просьбе» и «просьбе».", "Сохрани «р»."]).issues[0].text, /не книга Excel/);
});
test("две похожие строки: о второй сказано человеку", async () => {
  const steps = LINES;
  const bytes = await makeBook([{ name: "Л", rows: [["Район", "Заказы в день", "Заказов в час на курьера", "Цена", "Итог"], ["Юг", 300, 10, 5, { f: "B2*C2*D2", v: 15000 }]] }]);
  const { issues, gives, steps: s } = build(steps);
  const res = await T.runText({ name: "п", contract: gives, text: { steps: s, issues, called: new Map() } }, { name: "м", text: "На юге заказов стало 400, какой итог?", books: new Map([["к.xlsx", bytes]]) }, { call: async (p) => ({ errors: [], answer: /шаг 3/.test(p.name) ? { записи: [{ число: "400", что: "заказов стало 400", роль: "новое", номер: "2" }] } : { что: "", номер: "4" } }) });
  assert.match(res.answer.ответ, /Заказы в день \(B2\) \| 300 \| 400[^]*похожа и «Юг · Заказов в час на курьера \(C2\)»/);
});
