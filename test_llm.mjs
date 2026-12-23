import assert from "node:assert/strict";
import { test } from "node:test";
import { draft, isLocal, listModels, normalizeUrl, parseDraft } from "./src/llm.mjs";

const EMPTY = { details: [], rules: [], checks: [], questions: [] };

test("адреса", () => {
  assert.equal(normalizeUrl("localhost:11434/api/", "ollama"), "http://localhost:11434");
  assert.equal(normalizeUrl("https://h/v1/", "openai"), "https://h/v1");
  assert.ok(isLocal("http://127.0.0.1:1"));
  assert.ok(!isLocal("http://localhost.evil.com"));
});

const reply = (status, body) => async () => ({ status, text: typeof body === "string" ? body : JSON.stringify(body) });

test("понятные ошибки связи", async () => {
  const c = { kind: "ollama", url: "localhost:1" };
  await assert.rejects(listModels(async () => { throw new Error("ECONNREFUSED"); }, c), /никто не отвечает/);
  await assert.rejects(listModels(reply(401, {}), c), /ключ/);
  await assert.rejects(listModels(reply(200, "<html>"), c), /непонятно/);
  await assert.rejects(listModels(reply(200, {}), c), /списка моделей нет/);
  await assert.rejects(listModels(reply(500, { error: "нет памяти" }), c), /нет памяти/);
  assert.deepEqual(await listModels(reply(200, { data: [{ id: "a" }] }), { kind: "openai", url: "x" }), ["a"]);
});

test("ответ модели: рассуждения и обёртка отбрасываются, мусор не проходит", () => {
  const ok = { ...EMPTY, rules: ["а", "а", " ", 5] };
  assert.deepEqual(parseDraft("<think>{}</think>```json\n" + JSON.stringify(ok) + "\n```").rules, ["а"]);
  assert.throws(() => parseDraft("Конечно! Вот ответ."));
  assert.throws(() => parseDraft('{"rules":[]}'));
});

test("одна повторная попытка, потом честная ошибка", async () => {
  const c = { kind: "ollama", url: "x", model: "m" };
  let n = 0;
  const flaky = async () => ({ status: 200, text: JSON.stringify({ message: { content: n++ ? JSON.stringify(EMPTY) : "упс" } }) });
  assert.deepEqual(await draft(flaky, c, "т"), EMPTY);
  assert.equal(n, 2);
  await assert.rejects(draft(reply(200, { message: { content: "упс" } }), c, "т"), /не по форме/);
});
