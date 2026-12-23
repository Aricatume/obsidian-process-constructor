import assert from "node:assert/strict";
import { test } from "node:test";
import * as A from "./src/auto.mjs";

const at = (s) => new Date(s).getTime();
const make = (x) => ({ id: "1", name: "а", when: "file", time: "09:00", days: [], take: "new", path: "вход", to: "", process: "п", on: "д", seen: [], log: [], ...x });
const due = (a, now) => A.WHEN[a.when].due(a, now);

test("расписание: вовремя, один раз, пропущенное догоняется однажды", () => {
  const a = make({ when: "time", last: at("2026-12-21T10:00") }); // понедельник
  assert.equal(due(a, at("2026-12-22T08:59")), false);
  assert.equal(due(a, at("2026-12-22T09:00")), true);
  // Obsidian был закрыт три дня: пора один раз, потом тишина до следующего утра
  assert.equal(due(a, at("2026-12-24T15:00")), true);
  a.last = at("2026-12-24T15:00");
  assert.equal(due(a, at("2026-12-24T23:00")), false);
  assert.equal(due(a, at("2026-12-25T09:01")), true);
  const w = make({ when: "time", days: [1], last: at("2026-12-21T09:30") });
  assert.equal(due(w, at("2026-12-27T12:00")), false);
  assert.equal(due(w, at("2026-12-28T09:00")), true);
  assert.equal(A.nextMoment(w, at("2026-12-22T00:00")), at("2026-12-28T09:00"));
  assert.equal(due(make({ when: "time", last: undefined }), at("2026-12-22T12:00")), false);
});

test("файл берётся один раз, когда дописан; удалённый и положенный заново снова новый", () => {
  const a = make({ seen: ["вход/старый.md"] });
  const files = [{ path: "вход/старый.md", size: 5 }, { path: "вход/н.md", size: 5 }, { path: "вход2/чужой.md", size: 5 }, { path: "вход/пусто.md", size: 0 }];
  assert.deepEqual(A.fresh(a, files, new Map()), []);
  assert.deepEqual(A.fresh(a, files, new Map([["вход/н.md", 3]])), []);
  const sizes = new Map(files.map((f) => [f.path, f.size]));
  assert.deepEqual(A.fresh(a, files, sizes), ["вход/н.md"]);
  A.settle(a, { ok: true, path: "вход/н.md", now: 1 });
  assert.deepEqual(A.fresh(a, files, sizes), []);
  A.fresh(a, files.filter((f) => f.path !== "вход/н.md"), sizes);
  assert.deepEqual(A.fresh(a, files, sizes), ["вход/н.md"]);
});

test("круги и папки самого плагина не пропускаются", () => {
  const closed = ["процесс-кит", "к/датасет"];
  const bad = (a, all = []) => A.problems(a, all, closed).join();
  assert.equal(bad(make()), "");
  assert.match(bad(make({ path: "процесс-кит/п/прогоны" })), /пишет сам плагин/);
  assert.match(bad(make({ path: "к" })), /пишет сам плагин/);
  assert.match(bad(make({ to: "процесс-кит/п" })), /занята/);
  assert.match(bad(make({ to: "вход" })), /круг/);
  const own = make({ to: "вход/готово" });
  assert.equal(bad(own), "");
  assert.deepEqual(A.fresh(own, [{ path: "вход/готово/о.md", size: 1 }], new Map([["вход/готово/о.md", 1]])), []);
  const b = make({ id: "2", path: "середина", to: "вход" });
  assert.match(bad(make({ to: "середина" }), [b]), /круг/);
  assert.equal(bad(make({ to: "середина" }), [{ ...b, on: "" }]), "");
  assert.equal(bad(make({ to: "середина" }), [{ ...b, to: "конец" }]), "");
  assert.match(bad(make({ when: "time", time: "9" })), /время/);
  assert.match(bad(make({ when: "file", take: "open" })), /не умеет/);
});

test("обрыв связи: файл не потерян, паузы растут, потом выключение", () => {
  const a = make();
  const waits = [];
  for (let i = 0; i < 4; i++) {
    A.settle(a, { ok: false, path: "вход/н.md", text: "нет связи", now: 0 });
    waits.push(a.wait / 60_000);
  }
  assert.deepEqual(waits, [5, 10, 20, 40]);
  assert.deepEqual([a.on, a.seen.length], ["", 0]);
  assert.match(a.off, /нет связи/);
  assert.ok(A.waiting(a, 1));
});

test("переписанный файл берётся снова после минуты тишины, тронутый синхронизацией нет", () => {
  const a = make();
  const file = (time) => [{ path: "вход/н.md", size: 5, time }];
  const sizes = new Map([["вход/н.md", 5]]);
  A.settle(a, { ok: true, path: "вход/н.md", now: 1, mark: { time: 1000, hash: "x" } });
  assert.deepEqual(A.fresh(a, file(1000), sizes, 9e6), []);
  assert.deepEqual(A.fresh(a, file(9e6 - 1000), sizes, 9e6), []);
  assert.deepEqual(A.fresh(a, file(2000), sizes, 9e6), ["вход/н.md"]);
  assert.equal(A.sameAsDone(a, file(2000)[0], "y"), false);
  assert.equal(A.sameAsDone(a, file(2000)[0], "x"), true);
  assert.deepEqual(A.fresh(a, file(2000), sizes, 9e6), []);
  A.settle(a, { ok: true, path: "вход/н.md", now: 2, mark: { time: 3000, hash: "y" } });
  assert.deepEqual(a.seen, ["вход/н.md"]);
  // записи прошлых версий без отпечатка остаются сделанными
  assert.deepEqual(A.fresh(make({ seen: ["вход/н.md"] }), file(5000), sizes, 9e6), []);
});

test("из «Проверить руками» другая автоматизация не берёт", () => {
  const path = `вход/${A.HANDS}/о.md`;
  assert.deepEqual(A.fresh(make(), [{ path, size: 1, time: 1 }], new Map([[path, 1]])), []);
  const a = make();
  A.settle(a, { ok: true, doubt: true, path: "вход/н.md", now: 1 });
  assert.deepEqual([a.log[0].doubt, a.seen, a.fails], [true, ["вход/н.md"], 0]);
});
