// node --test test_map.mjs     Модель подменена: проверяем, что находит код и как карта живёт внутри процесса.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as M from "./src/map.mjs";
import * as T from "./src/text.mjs";
import * as Reach from "./src/reach.mjs";
import { listen } from "./src/listen.mjs";

const YARD = readFileSync(new URL("./готовые/Карта документа/документы/праздник двора.md", import.meta.url), "utf8");
const papers = async (name) => import(`./test/карты/${name}.mjs`);
// Модель, которая всё понимает: пары с этими словами об одном, остальное нет
const clever = (yes) => {
  const asked = [];
  return { asked, ask: async (c) => {
    asked.push(c.id);
    const is = yes.test(c.user);
    const all = c.schema.properties.ответ?.enum ?? [];
    if (all.includes("ни одно")) return { ответ: is ? "1" : "ни одно" };
    if (/Сообщает ли фраза/.test(c.user)) return { ответ: "нет" };
    return { ответ: is ? "да" : "нет" };
  } };
};

test("карта: счёт, даты и ссылки в больших документах находит код", async () => {
  for (const [name, floor] of [["вокзал", 11], ["заповедник", 9], ["театр", 6]]) {
    const { build, KEY } = await papers(name);
    const m = M.build(build(), name);
    const bad = m.findings.map((f) => ({ t: f.places.map((id) => m.places[id - 1].text).join(" // ") }));
    let found = 0;
    for (const s of [...KEY.счёт, ...KEY.даты, ...KEY.отсылки]) {
      const f = bad.find((x) => (s.startsWith("таблица:") ? /^\|/.test(x.t) && !x.used : x.t.includes(s) || s.includes(x.t)));
      if (f) (f.used = true), found++;
    }
    assert.ok(found >= floor, `${name}: ${found}`);
    assert.equal(bad.filter((x) => !x.used).length, 0, `${name}: ложные`);
  }
});

test("карта: что действует сейчас, считает код", async () => {
  const m = M.build(YARD, "праздник");
  await M.judge(m, clever(/Музыка|переносим|подорожал/).ask);
  const md = M.mapMd(m);
  assert.match(md, /Действует: 19\.09\.2026/);
  assert.match(md, /Действует: 4 500 руб/);
  assert.match(md, /до 20 часов.*↔.*до 22 часов/);
  assert.match(md, /сумма строк 20 000, а написано 21 000/);
});

test("карта: «ни одно» переспрашиваем по одному месту", async () => {
  const m = M.build(YARD, "праздник");
  const seen = [];
  await M.judge(m, async (c) => (seen.push(c.id), c.schema.properties.ответ.enum.includes("ни одно") ? { ответ: "ни одно" } : { ответ: /^поправка/.test(c.id) && /переносим/.test(c.user) ? "да" : "нет" }));
  assert.match(M.mapMd(m), /Действует: 19\.09\.2026/);
  assert.ok(seen.some((x) => x.startsWith("поправка")));
});

test("карта: на вопрос модель решает только пары рядом с найденным", async () => {
  const { build } = await papers("вокзал");
  const m = M.build(build(), "вокзал");
  const all = M.callsOf(m);
  const { asked, ask } = clever(/открыти\p{L}* вокзала/iu);
  const a = await M.answer(m, "Когда откроют вокзал?", async (c) => {
    if (c.id === "слова") return { фразы: ["открытие вокзала назначено", "вокзал откроют", "день открытия"], названия: ["открытие"] };
    if (c.id === "отбор") return Object.fromEntries(Object.keys(c.schema.properties).map((k) => [k, /Торжественное открытие вокзала назначено/.test(m.places[k - 1].text) ? "да" : "нет"]));
    return ask(c);
  });
  assert.equal(a.now[0].value, "13.07.2027");
  assert.ok(asked.length < all / 5, `${asked.length} из ${all}`);
});

const run = async (lines, text, call, more = {}) => {
  const steps = T.parseText(T.numbered(lines));
  const { gives, issues } = T.link(steps, { loaded: new Set(["д"]) });
  assert.deepEqual(issues, []);
  return T.runText({ name: "п", contract: gives, text: { steps, issues, called: new Map(), context: [], rules: "" } }, { name: "вход", text }, { call, files: new Map(), ...more });
};
const model = (yes) => {
  const { ask, asked } = clever(yes);
  return { asked, call: async (p) => ({ answer: await ask({ id: "", ...p.own }), errors: [], tries: 1, tokens: 1 }) };
};
const MAP = ["Достань материал как «документ».", "Построй карту «карта» по «документ».", "Сохрани «карта»."];

test("построй карту: второй раз о том же документе модель не спрашивают", async () => {
  let kept = [];
  const recall = { open: async () => new Map(kept), save: async (all) => void (kept = [...all]) };
  const one = model(/Музыка|переносим|подорожал/);
  const got = await run(MAP, YARD, one.call, { recall });
  assert.match(got.answer.карта, /Действует: 19\.09\.2026/);
  assert.ok(one.asked.length > 0);
  assert.match(got.log[1].note, /противоречий: 1, изменений: 2/);
  const two = model(/никогда/);
  const again = await run(MAP, YARD, two.call, { recall });
  assert.equal(two.asked.length, 0);
  assert.equal(again.answer.карта, got.answer.карта);
});

test("найди по карте: место, поправка из другой главы и сколько прочитано", async () => {
  const m = model(/переносим/);
  const call = async (p) => {
    const keys = Object.keys(p.own.schema.properties);
    if (keys.includes("фразы")) return { answer: { фразы: ["праздник проведём", "праздник назначен", "день праздника"], названия: ["праздник"] }, errors: [] };
    if (/^\d+$/.test(keys[0])) return { answer: Object.fromEntries(keys.map((k) => [k, p.own.user.includes(`[${k}] (1. Когда и где) Праздник двора проведём`) ? "да" : "нет"])), errors: [] };
    return m.call(p);
  };
  const got = await run(["Достань материал как «вопрос».", "Достань [[д]] как «документ».", "Построй карту «карта» по «документ».", "Найди «места» по «карта» для «вопрос»: ответ на вопрос.", "Сохрани «места»."], "Когда праздник двора?", call, { files: new Map([["д", YARD]]) });
  assert.match(got.answer.места, /Сейчас действует: 19\.09\.2026.*посчитал код/);
  assert.match(got.answer.места, /Праздник двора переносим на неделю позже/);
  assert.match(got.answer.места, /прочитано мест: \d+ из 22/);
});

test("карта: слова в мысли человека", () => {
  for (const t of ["Найди противоречия в договоре", "Где протоколы спорят сами с собой", "Хочу понять, что сейчас действует после всех правок", "Построй карту документа"]) assert.equal(Reach.wantsOf(t).map, true, t);
  for (const t of ["Напиши письмо о договоре", "Проверь договор по правилам", "Сделай карту проезда", "Выпиши сроки из протокола"]) assert.equal(Reach.wantsOf(t).map, undefined, t);
  const heard = listen("Хочу найти в протоколах противоречия").parts.map((p) => JSON.stringify(p)).join();
  assert.match(heard, /карта документа/);
  assert.doesNotMatch(heard, /место в документе/);
});

test("таблица: пустой выбор из списка модель дозаполняет отдельно, а чего нет, остаётся пустым", async () => {
  const rows = [{ "о чём": "вывеска", "чем кончилось": "" }, { "о чём": "музыка", "чем кончилось": "отказались" }, { "о чём": "погода", "чем кончилось": "" }];
  const call = async (p) => (p.own ? { answer: { 1: "решили", 3: "не сказано" }, errors: [] } : { answer: { записи: rows.map((r) => ({ ...r })) }, errors: [] });
  const got = await run(["Достань материал как «созвон».", "Напиши таблицу «темы» по «созвон»: каждый вопрос. Колонки: о чём, чем кончилось (один из: решили, отказались, не решили)", "Сохрани «темы»."], "Про вывеску: заказываем. Музыку не зовём. Погода хорошая.", call);
  assert.match(got.answer.темы, /\| вывеска \| решили \|/);
  assert.match(got.answer.темы, /\| музыка \| отказались \|/);
  assert.match(got.answer.темы, /\| погода \|\s+\|/);
});
