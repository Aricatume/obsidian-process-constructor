import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "./src/contract.mjs";
import * as F from "./src/fields.mjs";
import * as R from "./src/run.mjs";
import { outside } from "./src/outside.mjs";
import { closerNumber, compute, inUnit, lacksBase, leftOut, lostUnit, sayValue, validAt, wrongPerson, wrongThings } from "./src/calc.mjs";
import { READY } from "./src/ready.mjs";
import * as T from "./src/text.mjs";

const spec = (rows, task = "") => `---\nвыход: одна запись\n---\n# П\n\n## Задача\n${task || "Разбери."}\n\n## Поля ответа\n| поле | вид | проверка |\n|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n\n## Правила\n- х\n`;
const one = (kind, role = "", name = "поле") => F.readFields(spec([[name, kind, role]])).fields[0];

test("обычные слова в таблице превращаются в строгий вид", () => {
  const look = (k, r, n) => { const f = one(k, r, n); return [f.kind, f.options.join("/"), f.empty, f.role]; };
  assert.deepEqual(look("спокойно / злится или нейтрально"), ["один из", "спокойно/злится/нейтрально", false, ""]);
  assert.deepEqual(look("да или нет"), ["один из", "да/нет", false, ""]);
  assert.deepEqual(look("оценка от 1 до 3, где 3 горит", "сверить"), ["один из", "1/2/3", false, "сверять"]);
  assert.deepEqual(look("все подходящие: цена, брак"), ["несколько из", "цена/брак", false, ""]);
  assert.deepEqual(look("дата платежа, если есть"), ["дата", "", true, ""]);
  assert.deepEqual(look("слово в слово; пусто нельзя", "сверять"), ["дословно", "", false, "сверять"]);
  assert.deepEqual(look("как есть и как извлекается", "оценить"), ["текст", "", false, ""]);
  assert.match(one("как есть и как извлекается", "оценить").about, /как извлекается, оценить/);
  assert.equal(one("имя, фамилия, телефон").guess, true);
  assert.equal(one("текст: имя, фамилия, телефон").kind, "текст");
});
test("прежние строгие спеки понимаются точно так же", () => {
  for (const [name, files] of READY) for (const [path, md] of Object.entries(files)) {
    if (typeof md !== "string" || !md.includes("## Поля ответа")) continue;
    const [a, b] = [C.parseContract(md), F.readFields(md)];
    if (a.errors.length) continue;
    assert.deepEqual(b.fields.map(C.kindText), a.fields.map(C.kindText), `${name}/${path}`);
    assert.equal(b.many, a.many);
  }
});
test("поля можно записать и строками, а без полей процесс всё равно идёт", () => {
  const c = F.readFields("## Поля ответа\n- вид: жалоба / просьба\n- суть\n");
  assert.deepEqual(c.fields.map((f) => [f.name, f.kind]), [["вид", "один из"], ["суть", "текст"]]);
  const none = F.readFields("# П\n## Задача\nх\n");
  assert.equal(none.fields.length, 1);
  assert.equal(none.errors.length, 0);
});
test("противоречие про пустое находится и решается в обе стороны", () => {
  const md = spec([["срок", "дословно; пусто нельзя", "сверять"], ["вид", "а / б", ""]], "Срок это слова о времени. Если срока нет, оставь пустым.");
  assert.deepEqual(F.clash(md, F.readFields(md).fields), ["срок"]);
  const must = F.settle(md, "срок");
  assert.deepEqual(F.clash(must, F.readFields(must).fields), []);
  assert.match(must, /Срок это слова о времени\./);
  const may = F.setField(md, "срок", { name: "срок", kind: "дословно; можно пусто", role: "сверять" });
  assert.deepEqual(F.clash(may, F.readFields(may).fields), []);
  assert.match(may, /\| вид \| а \/ б \|  \|/);
});
test("поле добавляется, меняется и убирается, чужие строки целы", () => {
  const md = spec([["вид", "а / б", ""]]);
  const more = F.setField(md, null, { name: "город", kind: "город", role: "" });
  assert.deepEqual(F.readFields(more).fields.map((f) => f.name), ["вид", "город"]);
  assert.deepEqual(F.readFields(F.setField(more, "вид", null)).fields.map((f) => f.name), ["город"]);
  assert.match(more, /## Правила\n- х/);
});
test("несколько из: порядок как в списке, чужое не проходит, сравнение по составу", () => {
  const c = F.readFields(spec([["вид", "несколько из: вопрос, жалоба, просьба", "сверять"]]));
  const a = C.tidyAnswer(c, { вид: ["просьба", "вопрос", "угроза"] }, "");
  assert.equal(a.вид, "вопрос, просьба");
  assert.deepEqual(C.check(c, a, ""), []);
  assert.equal(C.compare(c, a, [{ вид: "просьба, вопрос" }], "").right, 1);
  assert.equal(C.merge(c, [{ вид: "просьба" }, { вид: "вопрос" }]).вид, "вопрос, просьба");
  assert.equal(C.toSchema(c).properties.вид.type, "array");
});
test("старый пример без нового поля не считается ошибкой", () => {
  const c = F.readFields(spec([["вид", "а / б", "сверять"], ["тон", "зло / мирно", "сверять"]]));
  const e = R.parseExample("## Вход\nтекст\n\n## Правильный ответ\n- **вид:** а\n", c);
  const s = C.compare(c, { вид: "а", тон: "зло" }, e.expected, "текст");
  assert.deepEqual([s.total, s.right], [1, 1]);
});
test("подсказки про почту молчат, когда идти в неё не надо", () => {
  const ids = (t) => outside(t).map((o) => o.id);
  assert.deepEqual(ids("подключиться к почте\nсобрать список встреч\nотправить в телегу бриф"), ["почта", "телеграм"]);
  for (const t of ["Письмо уже вставлено, ответь на него", "Из анкеты достать имя, телефон и почту", "Переписка из телеграма ниже, сделай выводы", "Разобрать «пришлите на почту счёт»"]) assert.deepEqual(ids(t), [], t);
});
test("что действует в названном месяце, решает код", () => {
  const t = "Плата с 1 января 2026 года 42 000 рублей. С 1 августа 2026 года 47 000 рублей.";
  assert.match(validAt(t, "пеня за сентябрь").line, /47 000/);
  assert.match(validAt(t, "плата в марте").line, /42 000/);
  assert.equal(validAt(t, "с марта по май"), null);
  assert.equal(wrongThings("2 + 1", "сколько человек", "Иванов, 2 чайника"), "человек");
  assert.equal(wrongThings("2 + 1", "сколько чайников", "Иванов, 2 чайника"), null);
});
test("чужие числа в вопросе про одного человека видны коду", () => {
  const t = "Пришли Анна, Олег и Марат. Анна берёт 3 задачи, Олег 5, Марат 2. Одну задачу Олег потом отдал Анне.";
  assert.equal(wrongPerson("3 + 5 + 2 - 1", "сколько задач у Анны в итоге", t).n, "5");
  assert.equal(wrongPerson("3 + 1", "сколько задач у Анны в итоге", t), null);
  assert.equal(wrongPerson("3 + 5", "сколько всего задач", t), null);
});
test("процент без суммы это не деньги", () => {
  const t = "Пени 0,1 % за каждый день. Аванс 120 000 рублей. Задержка на 20 дней.";
  assert.equal(lacksBase("0,1% * 20", "рублей", t), true);
  assert.equal(lacksBase("120 000 * 0,1% * 20", "рублей", t), false);
  assert.equal(lacksBase("120000 * 0,1% * 20", "рублей", t), false);
  assert.equal(lacksBase("30 / 120 * 100%", "", t), false);
});
test("число рядом со словом из вопроса важнее другого", () => {
  const t = "Всего к оплате 480 000 рублей. Заказчик перечисляет аванс 120 000 рублей. Пени 0,1 % за день.";
  assert.equal(closerNumber("480 000 * 0,1% * 20", "сколько пени, если задержать аванс на 20 дней", t).n, "120000");
  assert.equal(closerNumber("120 000 * 0,1% * 20", "сколько пени, если задержать аванс на 20 дней", t), null);
  assert.equal(closerNumber("120000 * 0,1% * 20", "сколько пени, если задержать аванс на 20 дней", t), null);
});
test("«Заказчик» с большой буквы не человек из списка", () => {
  const t = "НДС 20 % составляет 80 000 рублей. Заказчик перечисляет аванс 120 000 рублей. Исполнитель платит 0,5 % в день. За просрочку Заказчик уплачивает 0,1 %.";
  assert.equal(wrongPerson("120 000 * 0,1% * 20", "сколько пени начислят Заказчику за 20 дней", t), null);
});

test("«сколько потратили» это сумма, а не предмет, который надо считать", () => {
  for (const q of ["сколько всего потратили", "сколько всего заплатим за год", "сколько он заплатит", "сколько ушло на еду", "сколько всего куплено", "сколько придётся отдать", "сколько потеряем"]) assert.equal(wrongThings("60 + 95 + 340", q, "Хлеб 60, молоко 95, сыр 340"), null, q);
  assert.equal(wrongThings("2 + 1", "сколько конфет", "Иванов, 2 чайника"), "конфет");
  assert.equal(wrongThings("2 + 1", "сколько всего заказов", "Иванов, 2 чайника"), "заказов");
});

test("возврат посреди списка не теряется", () => {
  const t = "Хлеб 60, молоко 95, сыр 340, курица 410, сыр вернули.";
  assert.equal(leftOut("60 + 95 + 340 + 410", t), "сыр вернули");
  assert.equal(leftOut("60 + 95 + 340 + 410 - 340", t), null);
  assert.equal(leftOut("60 + 95", "Хлеб 60, молоко 95"), null);
  assert.equal(leftOut("60 + 95", "Хлеб 60, молоко 95, ничего не вернули"), null);
});

test("единица у числа считается, а не выбрасывается", () => {
  const go = (f) => {
    const { value } = compute(f);
    return `${sayValue(value)}${value.u ? ` ${value.u.name}` : ""}`;
  };
  for (const [f, want] of [
    ["14.03.2025 + 18 месяцев", "14.09.2026"], ["14.03.2025 + 2 года", "14.03.2027"], ["14.03.2025 + 2 недели", "28.03.2025"], ["31.01.2026 + 1 месяц", "28.02.2026"], ["14.03.2025 - 1 месяц", "14.02.2025"],
    ["14.03.2025 + 14 дней", "28.03.2025"], ["14.03.2025 + 14", "28.03.2025"], ["14.03.2025 + 1 год + 10 дней", "24.03.2026"], ["14.03.2025 + 2 * 3 месяца", "14.09.2025"], ["14.03.2025 + 48 часов", "16.03.2025"], ["14.03.2025 + 1,5 года", "14.09.2026"], ["месяцы(14.03.2025; 2 года)", "14.03.2027"],
    ["10 часов + 30 минут", "10,5 часы"], ["30 минут + 1 час", "90 минуты"], ["2 кг + 300 г", "2,3 килограммы"], ["2 часа * 60 + 30 минут", "150 минуты"], ["5 рублей * 100 + 3 рубля", "503 рубли"], ["сумма(1 час; 15 мин; 15 мин)", "1,5 часы"],
    ["5 тысяч + 200", "5200"], ["2 млн * 3", "6 000 000"], ["5 тыс. рублей + 200 руб.", "5200 рубли"], ["45 000 рублей * 12 месяцев", "540 000 рубли"], ["8 часов * 500 + 300 рублей", "4300 рубли"], ["дней(01.03.2026; 11.03.2026) * 500 + 1000 рублей", "6000 рубли"],
    ["10 часов / 30 минут", "20"], ["18:00 - 9:00 - 60 минут", "8 часы"], ["45 м² * 900 рублей", "40 500 рубли"], ["1000 рублей - 10%", "900 рубли"],
  ]) assert.equal(go(f), want, f);
  for (const f of ["2 кг + 3 часа", "14.03.2025 + 5 рублей", "14.03.2025 + 0,5 месяца", "2 месяца + 10 дней", "3 часа * 2 + 2 * 30 минут", "5 попугаев + 3", "5 частей + 3", "45 000 рублей в месяц", "14.03.2025 + 30 минут"]) assert.throws(() => compute(f), undefined, f);
  assert.equal(sayValue(inUnit(compute("10 часов + 30 минут").value, "минут")), "630");
  assert.equal(compute("90 минут > 1 час").value.v, true);
  assert.equal(lostUnit(compute("14.03.2025 + 18").used, "Гарантия 18 месяцев с 14.03.2025"), "18 месяцев");
  assert.equal(lostUnit(compute("14.03.2025 + 18").used, "Срок 18 дней"), null);
});

test("в подсказке таблицы число без кавычек, null это пусто", () => {
  const { columns } = T.columnsOf("товар, цена (число)");
  const c = { fields: columns, many: true, most: 40, errors: [] };
  assert.deepEqual(C.toSchema(c).properties.записи.items.properties.цена, { anyOf: [{ type: "number" }, { type: "null" }] });
  assert.match(C.shape(c), /"цена":число или null/);
  assert.equal(C.tidyValue(columns[1], null, ""), "");
  assert.equal(C.tidyValue(columns[1], 320.5, ""), "320,5");
});
