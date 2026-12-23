// Раскладка мысли на кирпичи: что планировщик складывает с нуля. Судит код: строки читаются и нужные кирпичи на месте.
//   node калибровка/кирпичи.mjs http://localhost:8080/v1 [номер мысли]
import * as C from "../src/contract.mjs";
import * as K from "../src/core.mjs";
import * as L from "../src/library.mjs";
import * as Lora from "../src/lora.mjs";
import * as T from "../src/text.mjs";

const [url = "http://localhost:8080/v1", ...only] = process.argv.slice(2);
const send = async (r) => {
  const x = await fetch(r.url, { method: r.method, headers: { "content-type": "application/json", ...r.headers }, body: r.body });
  return { status: x.status, text: await x.text() };
};
const conn = { log: (x) => x.errors?.length && console.log("  попытка:", x.errors.join("; "), "\n  ", x.answer.replace(/\s+/g, " ").slice(0, 1500)), kind: "llamacpp", url, model: "local", name: "замер", roles: new Map([...L.ROLES].map(([n, md]) => [n, { text: C.sectionOf(md, ["Что ему сказать"]) }])) };
const protocol = Lora.parseProtocol(L.LORAS.get(L.PROTOCOL_NAME), L.PROTOCOL_NAME);
const lora = Lora.parseLora(L.LORAS.get("Собрать с нуля"), "Собрать с нуля");
const n = (вид, суть) => ({ вид, суть });
const TASKS = [
  [[n("есть", "журнал сервера"), n("хочу", "список ошибок и сколько раз каждая встретилась"), n("косячу", "путаю предупреждения с ошибками")], (o) => o.includes("найди") && o.includes("посчитай")],
  [[n("есть", "чеки за месяц"), n("хочу", "сколько всего потрачено"), n("косячу", "ошибаюсь в сложении")], (o) => o.includes("посчитай")],
  [[n("есть", "письма клиентов"), n("хочу", "если это жалоба, написать извинение, остальные письма не трогать"), n("косячу", "обещаю лишнее")], (o, s) => o.includes("сравни") && o.includes("напиши") && s.some((x) => x.field?.kind === "один из")],
  [[n("есть", "описание товара"), n("хочу", "заголовок, три преимущества и призыв отдельно, а потом всё одним текстом"), n("косячу", "мешаю всё в кучу")], (o) => o.includes("собери") || o.filter((x) => x === "напиши").length >= 3],
  [[n("есть", "договор на тридцать страниц"), n("хочу", "все места про штрафы слово в слово"), n("косячу", "пересказываю своими словами")], (o, s) => o.includes("найди") && !o.includes("напиши") && s.some((x) => x.op === "найди" && !x.words && /:.*(штраф|неустой|пен)/i.test(x.raw))],
];
let right = 0;
const list = only.length ? only.map((n) => TASKS[Number(n) - 1]) : TASKS;
for (const [notes, ok] of list) {
  const t0 = Date.now();
  const got = await Lora.compose(send, conn, protocol, lora, { notes: notes.map((x) => ({ [protocol.kind]: x.вид, [protocol.gist]: x.суть })), check: (rows) => T.link(T.parseText(T.numbered(rows)), { signature: K.signature }).issues });
  const steps = T.parseText(T.numbered(got.lines));
  const good = !got.issues.length && ok(steps.map((s) => s.op), steps);
  right += good;
  console.log(`${good ? "✓" : "×"} ${notes[1].суть} (${Math.round((Date.now() - t0) / 1000)} с)\n${T.numbered(got.lines)}${got.issues.length ? `\n  замечания: ${got.issues.map((i) => i.text).join("; ")}` : ""}`);
}
console.log(`кирпичи: верно ${right} из ${list.length}`);
