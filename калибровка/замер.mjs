// Замер базовых спек на живой модели. Ответы судит код, а не другая модель.
//   node калибровка/замер.mjs http://localhost:8080/v1 [dev|hold] [роли через запятую] [сколько повторов]
// Адрес это любой сервер вида OpenAI: llama-server, LM Studio. SRC=папка сравнивает другую версию ядра.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as tasks from "./задачи.mjs";
import { DOCS } from "./длинные.mjs";

const [url = "http://localhost:8080/v1", set = "dev", roles = "критик,исполнитель,планировщик,сжиматель,память", times = "2"] = process.argv.slice(2);
const src = pathToFileURL(resolve(process.env.SRC ?? new URL("../src", import.meta.url).pathname) + "/").href;
const [R, C, K, L, Lora, T, Cards] = await Promise.all(["run", "contract", "core", "library", "lora", "text", "cards"].map((m) => import(`${src}${m}.mjs`)));
const send = async (r) => {
  const x = await fetch(r.url, { method: r.method, headers: { "content-type": "application/json", ...r.headers }, body: r.body });
  return { status: x.status, text: await x.text() };
};

let shape = { calls: 0, first: 0 };
let chars = 0;
const conn = {
  kind: "llamacpp", url, model: process.env.MODEL ?? "local", name: "замер",
  roles: new Map([...L.ROLES].map(([n, md]) => [n, { text: C.sectionOf(md, ["Что ему сказать"]) }])),
  log: (x) => {
    chars = Math.max(chars, x.messages.reduce((n, m) => n + m.content.length, 0));
    if (x.messages.length > 2) return;
    shape.calls++;
    if (x.ok) shape.first++;
    else if (process.env.LOUD) console.log("    форма:", x.where, x.errors.slice(0, 2).join("; "));
  },
};
// Повтор это другое зерно: так видно, держится ответ или гуляет.
const once = (n) => (p, j) => R.once(send, conn, p, j, n);

async function text(lines, input, { files = {}, goal = "", n = 1 } = {}) {
  const steps = T.parseText(T.numbered(lines));
  const { issues, gives } = T.link(steps, { loaded: new Set(Object.keys(files)), signature: K.signature });
  if (issues.length) throw new Error(issues[0].text);
  const p = { name: "замер", contract: gives, needs: [], forms: [], text: { steps, issues, called: new Map(), files: new Map(Object.entries(files)), context: [], rules: "", cards: new Map(), demands: [], goal } };
  const st = K.newStates(p);
  await K.execute(p, [{ name: "м", text: input }], once(n), st, { room: Number(process.env.ROOM) || R.roomOf?.(8192) });
  return st[0].rows[0];
}

const protocol = Lora.parseProtocol(L.LORAS.get(L.PROTOCOL_NAME), L.PROTOCOL_NAME);
const loras = [...L.LORAS].filter(([n]) => n !== L.PROTOCOL_NAME).map(([n, md]) => Lora.parseLora(md, n));
const only = (row) => Object.values(row.answer ?? {}).join("\n");

// Каждый замер отдаёт [верно ли, что получилось]
const probes = {
  критик: (t, n) => text(["Загрузи материал как «вход».", "Загрузи [[ответ]] как «ответ».", `Проверь «ответ» по «вход»: ${t.требование}.`, "Сохрани «ответ»."], t.вход, { files: { ответ: t.ответ }, n }).then((row) => {
    const said = row.log.find((l) => l.n === 3)?.said ?? "";
    return [/^да/.test(said) === t.верно, said];
  }),
  исполнитель: ([goal, line, input, ok], n) => text(["Загрузи материал как «вход».", `${line}.`, `Сохрани ${line.match(/«[^»]+»/)[0]}.`], input, { goal, n }).then((row) => [!row.errors.length && ok(only(row)), only(row) || row.errors.join("; ")]),
  async планировщик([thought, good, ok], n) {
    const st = K.newStates(protocol);
    await K.execute(protocol, [{ name: "мысль", text: thought }], once(n), st);
    const notes = st[0].rows.flatMap((r) => r.answer?.записи ?? []);
    const lora = await Lora.choose(send, conn, protocol, loras, notes);
    const values = await Lora.fill(send, conn, protocol, lora, { notes, thought });
    const phrase = Lora.fillIn(lora.phrase, values);
    const all = `${Object.values(values).join(" ")} ${notes.map((x) => x[protocol.gist]).join(" ")}`;
    const empty = lora.blanks.filter((b) => !values[b]);
    return [good.includes(lora.name) && ok(all) && !empty.length, `${lora.name}. ${phrase}${empty.length ? ` ПУСТО: ${empty}` : ""}`];
  },
  // Длинный второй источник: код находит места, сжиматель выписывает нужное.
  async сжиматель([what, input, ok], n) {
    const contract = C.parseContract("---\nвыход: много записей\n---\n## Поля ответа\n| а | б | в |\n|---|---|---|\n| место | дословно | |");
    const res = await R.once(send, conn, { name: "сжать", role: "сжиматель", contract, spec: T.SQUEEZE?.(what) ?? `## Задача\nВыпиши дословно места, которые нужны для такой работы: ${what}.\nНичего не пересказывай. Если нужного нет, верни пустой список.` }, { input }, n);
    const got = (res.answer?.записи ?? []).map((x) => x.место).join("\n");
    return [!res.errors.length && ok(got), got || res.errors.join("; ")];
  },
  // Длинный документ, ответ собран из далёких мест: сначала номера мест, потом короткий ответ по ним.
  длинное: ([doc, q, ok], n) => text(["Загрузи материал как «вход».", `Найди «места» по «вход»: ${q}.`, `Напиши «ответ» по «места»: ${q}, одно предложение.`, "Сохрани «ответ»."], doc, { n }).then((row) => [ok(only(row)), `${only(row)} (${row.log[1]?.note}) ${process.env.SHOW ? row.log[1]?.said : ""}`]),
  целиком: ([doc, q, ok], n) => text(["Загрузи материал как «вход».", `Напиши «ответ» по «вход»: ${q}, одно предложение.`, "Сохрани «ответ»."], doc, { n }).then((row) => [ok(only(row)), only(row) || row.errors.join("; ")]),
  async память([what, input, ok], n) {
    const contract = C.parseContract("## Поля ответа\n| а | б | в |\n|---|---|---|\n| ответ | текст | |");
    const res = await R.once(send, conn, { name: "свести", role: "память", contract, spec: `## Задача\nНапиши «ответ»: ${what}.\n\nНиже ответы по частям одного документа. Собери из них один ответ на ту же задачу, без повторов.` }, { input }, n);
    return [!res.errors.length && ok(res.answer?.ответ ?? ""), res.answer?.ответ ?? res.errors.join("; ")];
  },
};
probes.запреты = probes.критик;
const sets = { критик: tasks.critic, запреты: tasks.bans, исполнитель: tasks.worker, планировщик: tasks.planner, сжиматель: tasks.squeezer, память: tasks.memory };
const far = DOCS.flatMap((d) => d.qs.map(([q, ok]) => [d.text, q, ok]));
sets.длинное = sets.целиком = { dev: far };

console.log(`набор ${set}, повторов ${times}`);
for (const role of roles.split(",")) {
  shape = { calls: 0, first: 0 };
  chars = 0;
  const t0 = Date.now();
  let right = 0;
  let steady = 0;
  const list = sets[role][set];
  const kinds = { придирки: 0, пропуски: 0 };
  for (const t of list ?? []) {
    const got = [];
    for (let n = 1; n <= Number(times); n++) got.push(await probes[role](t, n).catch((e) => [false, `сбой: ${e.message}`]));
    right += got.filter((g) => g[0]).length;
    if (got.every((g) => g[0])) steady++;
    if (t.требование) kinds[t.верно ? "придирки" : "пропуски"] += got.filter((g) => !g[0]).length;
    if (process.env.SHOW) console.log(`  ${got[0][0] ? "✓" : "×"} ${String(got[0][1]).replace(/\s+/g, " ").slice(0, 700)}`);
    const miss = got.find((g) => !g[0]);
    if (miss) console.log(`  × ${role}: ${JSON.stringify(t.требование ?? t[1] ?? t[0]).slice(0, 90)} -> ${String(miss[1]).replace(/\s+/g, " ").slice(0, 260)}`);
  }
  if (!list) continue;
  const all = list.length * Number(times);
  console.log(`${role}: верно ${right} из ${all}, держится ${steady} из ${list.length}, форма с первого раза ${shape.first} из ${shape.calls}${role === "критик" || role === "запреты" ? `, придирок ${kinds.придирки}, пропусков ${kinds.пропуски}` : ""}, самый длинный вызов ${chars} знаков, ${Math.round((Date.now() - t0) / 1000)} с`);
}
