// Почта и Телеграм внутри процесса: строки, слова мысли, письма как материал, сообщение ждёт «да».
import assert from "node:assert/strict";
import { test } from "node:test";
import { packed, unpacked } from "./src/letters.mjs";
import * as Reach from "./src/reach.mjs";
import * as T from "./src/text.mjs";

const steps = (lines) => T.parseText(T.numbered(lines));

test("строка про письма читается со всеми уточнениями", () => {
  const [a, b, c, d] = steps(["Загрузи письма из «Gmail» за 7 дней как «письма».", "Загрузи встречи из «почты» за 1 день как «встречи».", "Загрузи письма из «Яндекс» за 3 дня от «sales@a.ru» и «Анна» со словами «счёт» как «счета».", "Отправь «бриф» в «Телеграм»."]);
  assert.deepEqual([a.letters, a.place, a.days, a.name], ["письма", "Gmail", 7, "письма"]);
  assert.deepEqual([b.letters, b.days], ["встречи", 1]);
  assert.deepEqual([c.who, c.about, c.name], [["sales@a.ru", "Анна"], ["счёт"], "счета"]);
  assert.deepEqual([d.op, d.what, d.place], ["отправь", "бриф", "Телеграм"]);
  for (const s of [a, b, c, d]) assert.equal(s.error, undefined);
});

test("по словам мысли видно, нужны ли письма и отправка", () => {
  const w = Reach.wantsOf("Взять все письма от sales@sales.ru за 3 дня, собрать список встреч и скинуть бриф в телегу");
  assert.deepEqual(w, { letters: { days: 3, from: ["sales@sales.ru"] }, send: true });
  assert.deepEqual(Reach.wantsOf("Разобрать отзыв и ответить тепло"), { letters: null, send: false });
  assert.equal(Reach.wantsOf("Собрать письма за неделю").letters.days, 7);
  assert.equal(Reach.wantsOf("Проверь почту за сегодня и сделай сводку").letters.days, 1);
  // отправить письмо и прочитать переписку процесс не может, и обещать этого нельзя
  assert.deepEqual(Reach.wantsOf("Напиши ответ и отправь письмо клиенту"), { letters: null, send: false });
  assert.deepEqual(Reach.wantsOf("Возьми переписку из телеграма и сделай итоги"), { letters: null, send: false });
});

test("строки про почту и отправку добавляет код", () => {
  const plan = ["Загрузи материал как «письма».", "Напиши «бриф» по «письма»: коротко.", "Сохрани «бриф»."];
  const out = Reach.wire(plan, { letters: { days: 1, from: ["a@b.ru"] }, send: true });
  assert.equal(out[0], "Достань письма из «почты» за 1 день от «a@b.ru» как «письма».");
  assert.equal(out.at(-1), "Отправь «бриф» в «Телеграм».");
  assert.deepEqual(T.link(steps(out), {}).issues, []);
  assert.deepEqual(Reach.wire(out, { letters: { days: 1, from: [] }, send: true }), out);
  assert.deepEqual(Reach.wire(plan, { letters: null, send: false }), plan);
});

test("подключение находится по имени и по виду", () => {
  const links = [{ id: "1", kind: "telegram", name: "Телеграм" }, { id: "2", kind: "gmail", name: "Gmail" }, { id: "3", kind: "yandex", name: "Рабочая" }];
  assert.equal(Reach.linkFor("почты", links).id, "2");
  assert.equal(Reach.linkFor("рабочая", links).id, "3");
  assert.equal(Reach.linkFor("Телеграм", links).id, "1");
  assert.equal(Reach.linkFor("телегу", links).id, "1");
  assert.equal(Reach.linkFor("Outlook", links), null);
  assert.deepEqual(Reach.placesOf(steps(["Загрузи письма из «почты» за 7 дней как «а».", "Загрузи встречи из «почты» за 7 дней как «б».", "Отправь «а» в «Телеграм»."])), [{ role: "источник", place: "почты", what: "встречи" }, { role: "получатель", place: "Телеграм", what: "отправка" }]);
});

test("письма в материале лежат текстом: из запуска получается пример, а вставить можно и руками", () => {
  const one = packed([{ name: "письма", items: ["а", "б"] }]);
  assert.deepEqual(unpacked(one, "письма"), ["а", "б"]);
  const two = packed([{ name: "письма", items: ["а", "б"] }, { name: "встречи", items: [] }, { name: "ещё", items: ["в"] }]);
  assert.deepEqual([unpacked(two, "письма"), unpacked(two, "встречи"), unpacked(two, "ещё")], [["а", "б"], [], ["в"]]);
  assert.deepEqual(unpacked("просто письмо", "письма"), ["просто письмо"]);
});

test("процесс ничего не отправляет сам: сообщение ложится в очередь на «да»", async () => {
  const list = steps(["Загрузи письма из «почты» за 7 дней как «письма».", "Напиши «бриф» по «письма»: коротко.", "Сохрани «бриф».", "Отправь «бриф» в «Телеграм»."]);
  const { gives, issues } = T.link(list, {});
  assert.deepEqual(issues, []);
  const seen = [];
  const go = (text) => T.runText({ name: "п", contract: gives, needs: [], forms: [], text: { steps: list, issues: [], called: new Map(), context: [], rules: "" } }, { name: "Gmail", text }, { files: new Map(), call: async (p, j) => (seen.push(j.input), { errors: [], answer: Object.fromEntries(p.contract.fields.map((f) => [f.name, "Встреча в 10."])) }) });
  const got = await go("письмо раз\n\n---\n\nписьмо два");
  assert.deepEqual(got.posts, [{ n: 4, place: "Телеграм", text: "Встреча в 10." }]);
  assert.match(seen[0], /письмо раз[\s\S]*письмо два/);
  assert.deepEqual((await go("")).posts, []);
});

test("письмо выбирается целиком, а сводка собирается под заголовками", async () => {
  const list = steps(["Загрузи встречи из «почты» за 30 дней как «встречи».", "Загрузи письма из «почты» за 1 день как «письма».", "Найди «важные» по «письма»: где меня о чём-то просят.", "Собери «сводка» из «встречи» и «важные» с заголовками.", "Сохрани «сводка»."]);
  const { gives, issues } = T.link(list, {});
  assert.deepEqual(issues, []);
  const long = `Оплатите счёт.\n\n${"Подробности. ".repeat(200)}`;
  const text = packed([{ name: "встречи", items: [] }, { name: "письма", items: ["Реклама.\n\nСкидки.", long] }]);
  const seen = [];
  const got = await T.runText({ name: "п", contract: gives, needs: [], forms: [], text: { steps: list, issues: [], called: new Map(), context: [], rules: "" } }, { name: "Gmail", text }, { files: new Map(), call: async (p, j) => (seen.push(j.input), { errors: [], answer: Object.fromEntries(p.contract.fields.map((f) => [f.name, f.name === "2" || f.name.endsWith("2") ? "да" : "нет"])) }) });
  assert.equal(seen.length, 1);
  assert.ok(seen[0].length < long.length);
  assert.match(got.answer["сводка"], /^\*\*Встречи\*\*\nничего\n\n\*\*Важные\*\*\nОплатите счёт/);
  assert.ok(got.answer["сводка"].includes("Подробности. Подробности."));
  assert.ok(!got.answer["сводка"].includes("Скидки"));
});

test("презентация это цель, а не источник; кому и сколько берём из слов", () => {
  assert.equal(Reach.wantsOf("Сделай из отчёта презентацию для начальника, до 5 слайдов").deck, "для начальника, до 5 слайдов");
  assert.match(Reach.wantsOf("Хочу слайды из этой заметки").deck, /до 10 слайдов/);
  assert.equal(Reach.wantsOf("Выпиши задачи из презентации").deck, undefined);
  assert.equal(Reach.wantsOf("Напиши письмо о новой презентации").deck, undefined);
});

test("события, сообщения боту и только новое: строка читается, слова мысли узнаются", () => {
  const [a, b, c] = T.parseText("1. Достань события из «Заказы» как «новые».\n2. Достань новые сообщения из «Телеграма» за 2 дня.\n3. Достань новые письма с файлами из «почты» за 1 день как «п».");
  assert.deepEqual([a.letters, a.place, a.name, a.fresh], ["события", "Заказы", "новые", false]);
  assert.deepEqual([b.letters, b.name, b.fresh, b.days], ["сообщения", "сообщения", true, 2]);
  assert.deepEqual([c.letters, c.fresh, c.attached, c.name], ["письма", true, true, "п"]);
  const links = [{ kind: "kafka-in", name: "Заказы" }, { kind: "api-out", name: "Склад" }, { kind: "gmail", name: "Gmail" }, { kind: "telegram", name: "Телеграм" }];
  assert.deepEqual(["заказы", "Склад", "почты", "Телеграма"].map((x) => Reach.linkFor(x, links).kind), ["kafka-in", "api-out", "gmail", "telegram"]);
  const line = (t) => Reach.lettersLine(Reach.wantsOf(t).letters);
  assert.equal(line("Каждое утро читай почту за день и делай сводку"), "Достань новые письма из «почты» за 1 день как «письма».");
  assert.equal(line("Собери заявки, которые написали боту за 2 дня"), "Достань сообщения из «Телеграма» за 2 дня как «письма».");
  assert.equal(Reach.wantsOf("Напиши боту про заказ").letters, null);
});
