// Порядок в коде держат тесты: ядро не знает об Obsidian, круговых ссылок нет, файлы не разрастаются.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve("src");
const all = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith(".mjs")).map((f) => f.split(path.sep).join("/"));
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const links = (f) => [...read(f).matchAll(/^(?:import|export)\s.*?from "([^"]+)"/gm)].map((m) => m[1]);
const near = (f) => links(f).filter((x) => x.startsWith(".")).map((x) => path.posix.join(path.posix.dirname(f), x));
const isUi = (f) => f.startsWith("ui/");

test("ядро не знает ни об Obsidian, ни об экранах", () => {
  for (const f of all.filter((f) => !isUi(f) && f !== "main.mjs")) {
    assert.ok(!links(f).includes("obsidian"), `${f}: Obsidian можно звать только из src/ui`);
    assert.deepEqual(near(f).filter(isUi), [], `${f}: ядро не должно звать экраны`);
  }
});

test("экран не зовёт другой экран напрямую, только через окно", () => {
  for (const f of all.filter((f) => /^ui\/(screens|plugin)\//.test(f))) assert.deepEqual(near(f).filter((x) => /^ui\/(screens|plugin)\//.test(x)), [], f);
});

test("круговых ссылок нет и все файлы на месте", () => {
  const done = new Set();
  const walk = (f, trail) => {
    assert.ok(all.includes(f), `${trail.at(-1)}: нет файла ${f}`);
    assert.ok(!trail.includes(f), `круг: ${[...trail, f].join(" → ")}`);
    if (done.has(f)) return;
    near(f).forEach((x) => walk(x, [...trail, f]));
    done.add(f);
  };
  walk("main.mjs", []);
  assert.deepEqual(all.filter((f) => !done.has(f)), [], "эти файлы никто не зовёт");
});

test("экраны не разрастаются", () => {
  for (const f of all.filter(isUi)) assert.ok(read(f).split("\n").length <= 720, `${f}: больше 720 строк, пора делить`);
});
