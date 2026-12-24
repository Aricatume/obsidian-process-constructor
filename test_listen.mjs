// Что код слышит в мысли, пока человек её пишет.
import assert from "node:assert/strict";
import { test } from "node:test";
import { append, columnsOf, listen, titleOf, whenOf } from "./src/listen.mjs";

const show = (t, o) => listen(t, o).parts.map((p) => p.text).join(" | ");
const LINKS = [{ kind: "gmail", name: "Gmail" }, { kind: "telegram", name: "Телеграм" }];

test("понятая мысль: откуда, что, куда, когда, и ни одного вопроса", () => {
  const t = "Каждое утро в 7 читай мою почту и присылай в телегу короткую сводку, кто чего от меня ждёт";
  assert.equal(show(t), "письма, только новые | короткая сводка | в Телеграм, после вашего «да» | каждый день в 07:00");
  assert.equal(listen(t, { links: LINKS }).ask, null);
  assert.equal(listen(t).ask.id, "почта");
});

test("вопрос один, самый важный, и ответ снимает его навсегда", () => {
  let t = "У меня куча бумаг и я устал";
  const asked = [];
  for (let i = 0; i < 8; i++) {
    const { ask } = listen(t, { links: LINKS });
    if (!ask) break;
    asked.push(ask.id);
    const o = ask.id === "что" ? ask.options[1] : ask.id === "откуда" ? ask.options[2] : ask.options[0];
    t = append(t, o.add) + (o.act === "писать" ? "номер, дата, сумма" : "");
  }
  assert.deepEqual(asked, ["что", "откуда", "срок", "колонки"]);
  assert.equal(t, "У меня куча бумаг и я устал. Нужна таблица. Материал в моей почте. Брать за день. Колонки: номер, дата, сумма");
});

test("каждый вариант ответа действительно отвечает на свой вопрос", () => {
  for (const [t, id] of [["у меня куча бумаг и я устал", "что"], ["нужна короткая сводка по делам", "откуда"], ["сделай сводку писем, материал в моей почте", "срок"], ["сделай презентацию из файл ниже", "кому"]]) {
    const { ask } = listen(t, { links: LINKS });
    assert.equal(ask.id, id, t);
    for (const o of ask.options.filter((x) => x.add && x.act !== "писать")) assert.notEqual(listen(append(t, o.add), { links: LINKS }).ask?.id, id, `${id}: ${o.add}`);
  }
});

test("расписание словами", () => {
  const w = (t) => whenOf(t)?.say;
  assert.equal(w("по пятницам в 17:30 собирай отчёт"), "пт в 17:30");
  assert.equal(w("каждый вечер присылай"), "каждый день в 18:00");
  assert.equal(w("каждый вечер в 8"), "каждый день в 20:00");
  assert.equal(w("по будням в 9 утра"), "по будням в 09:00");
  assert.equal(w("раз в час проверяй почту"), "каждый час");
  assert.equal(w("раз в неделю"), "пн в 09:00");
  assert.equal(w("сделай каждому клиенту письмо в 2 абзаца"), undefined);
});

test("мало слов, чужой текст и отказ отвечать не мешают", () => {
  assert.deepEqual(listen("привет"), { parts: [], ask: null });
  assert.equal(listen("разбери это по-человечески пожалуйста", { skip: new Set(["что", "откуда"]) }).ask, null);
  assert.match(show("нужна таблица из этого", { files: ["папка/Счёт.pdf"] }), /^Счёт\.pdf/);
});

test("колонки человека идут в таблицу дословно", () => {
  assert.equal(columnsOf("Нужна таблица. Колонки: кто, что просит, срок"), "кто, что просит, срок");
  assert.equal(columnsOf("собери таблицу с колонками номер, дата и сумма. Потом отправь"), "номер, дата, сумма");
  assert.equal(columnsOf("в поле ромашки, клевер и васильки"), "");
  assert.equal(columnsOf("нужна таблица"), "");
});

test("имя процесса по словам мысли", () => {
  assert.equal(titleOf("Каждое утро смотри мои письма от клиентов в почте. Нужна таблица"), "Таблица из писем");
  assert.equal(titleOf("Письма от клиентов в почте, надо отвечать"), "Ответы на письма");
  assert.equal(titleOf("собери заявки, которые написали боту, короткой сводкой"), "Сводка из сообщений боту");
  assert.equal(titleOf("Нужна таблица из договора"), "");
});
