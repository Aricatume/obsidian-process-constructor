// Ядро. Процесс это функция: что нужно на входе, что на выходе. Цепочка процессов это тоже процесс.
//   загрузи  -> units, то, что пришло на вход
//   вызови   -> call(процесс, работа) или весь процесс целиком из строки текста (text.mjs)
//   сравни   -> проверка по контракту внутри call: непрошедший ответ дальше не идёт
//   перейди  -> следующий кусок, следующий шаг, остановка
//   сохрани  -> saved(шаг)
//   удали    -> каждый вызов начинается с чистого контекста
// Ядро не знает, о чём процессы: только имена полей и стыки между ними.
import { merge, sectionOf } from "./contract.mjs";
import { prepare } from "./normalize.mjs";
import { LIMITS, answerUnits } from "./run.mjs";
import { runText } from "./text.mjs";

export const CHAIN = "цепочка";

// takes: какие поля нужны на входе (пусто = подойдёт любой текст); gives: контракт на выходе
export function signature(p) {
  if (!p.steps) return { takes: p.needs ?? [], gives: p.contract };
  return { takes: p.steps.length ? signature(p.steps[0]).takes : [], gives: p.steps.length ? signature(p.steps.at(-1)).gives : null };
}

export function fits(prev, next) {
  const has = signature(prev).gives?.fields.map((f) => f.name) ?? [];
  const lack = signature(next).takes.filter((n) => !has.includes(n));
  return lack.length ? `«${next.name}» ждёт на входе: ${lack.join(", ")}. «${prev.name}» этого не отдаёт, у него: ${has.join(", ") || "ничего"}` : null;
}

// Все нестыковки сразу, до первого вызова модели.
export function typecheck(p) {
  if (p.broken?.length) return p.broken.map((b) => `«${p.name}»: ${b}`);
  if (p.text) {
    const own = p.text.issues.map((x) => (x.n ? `Шаг ${x.n}. ${x.text}` : x.text));
    return [...own, ...[...p.text.called.values()].filter((q) => q && q !== "loop").flatMap(typecheck)];
  }
  if (!p.steps) return p.contract.errors.map((e) => `«${p.name}»: ${e}`);
  if (!p.steps.length) return ["В цепочке пока нет шагов"];
  return p.steps.flatMap((s, i) => [...typecheck(s), ...(i ? [fits(p.steps[i - 1], s)].filter(Boolean) : [])]);
}

export function leaves(p, path = []) {
  return p.steps ? p.steps.flatMap((s) => leaves(s, s.steps ? [...path, s.name] : path)) : [{ proc: p, title: [...path, p.name].join(" › ") }];
}

// Все процессы, которые могут понадобиться: шаги цепочки и вызванные из текста.
export const everyone = (p) => [p, ...(p.steps ?? []).flatMap(everyone), ...[...(p.text?.called.values() ?? [])].filter((q) => q && q !== "loop").flatMap(everyone)];

export const parseSteps = (md) => [...(sectionOf(md, ["Шаги"]) ?? "").matchAll(/^\s*(?:\d+[.)]|[-*])\s.*?\[\[([^\]|#]+)/gm)].map((m) => m[1].trim());

const stepsMd = (steps) => steps.map((s, i) => `${i + 1}. [[${s.folder}/спека|${s.name.replace(/[[\]|]/g, " ").trim()}]]`).join("\n");

export function chainSpec(name, steps) {
  return `---
шаблон: ${CHAIN}
повторов: 3
---
# ${name}

Результат каждого шага становится входом следующего. Шаги можно менять прямо здесь: это обычный список ссылок.

## Шаги
${stepsMd(steps)}
`;
}

export const replaceSteps = (md, steps) => replaceSection(md, "Шаги", stepsMd(steps));

export function replaceSection(md, title, text) {
  const lines = md.trimEnd().split("\n");
  const from = lines.findIndex((l) => l.trimEnd() === `## ${title}`);
  if (from < 0) return `${md.trimEnd()}\n\n## ${title}\n${text}\n`;
  const next = lines.findIndex((l, i) => i > from && /^## /.test(l));
  const tail = next < 0 ? [] : ["", ...lines.slice(next)];
  return [...lines.slice(0, from + 1), text, ...tail].join("\n") + "\n";
}

// Та же цепочка строками, как в Python.
export function asCode(steps) {
  const id = (s) => s.toLowerCase().match(/[\p{L}\d]+/gu)?.join("_") ?? "процесс";
  let arg = "документ";
  return steps.map((s, i) => {
    const out = i === steps.length - 1 ? "результат" : `шаг_${i + 1}`;
    const text = signature(s).gives?.many && i < steps.length - 1 ? `${out} = ${id(s.name)}(${arg})   # список` : `${out} = ${id(s.name)}(${arg})`;
    arg = out;
    return text;
  }).join("\n");
}

export const newStates = (p, tick = () => {}) =>
  leaves(p).map(({ proc, title }) => ({ proc, title, state: "wait", done: 0, total: 0, skipped: 0, made: 0, rows: [], tick }));

// Процесс-текст проходит каждый документ отдельно, от первой строки до конца.
async function runTextLeaf(units, call, state, { limit = Infinity, stopped, room, from }) {
  const { proc } = state;
  state.total = units.length;
  state.state = "run";
  const used = new Map();
  const out = [];
  for (const unit of units) {
    if (stopped() || [...used.values()].some((n) => n >= limit)) break;
    const res = await runText(proc, unit, {
      from, live: (log) => (state.live = { name: unit.name, log }),
      call, stopped, room, files: proc.text.files, blobs: proc.text.blobs, write: proc.text.write, picture: proc.text.picture, memory: proc.text.memory, recall: proc.text.recall, asked: proc.text.asked,
      budget: (n) => limit - (used.get(n) ?? 0),
      spent: (n) => used.set(n, (used.get(n) ?? 0) + 1),
      tick: (n) => {
        state.at = n;
        state.tick();
      },
      run: async (p, list, n) => {
        const states = newStates(p, state.tick);
        const left = Math.max(1, limit - (used.get(n) ?? 0));
        const units = await execute(p, list, call, states, { limit: left, stopped, room });
        used.set(n, (used.get(n) ?? 0) + list.length);
        return { units, many: !!signature(p).gives?.many, skipped: states.reduce((k, s) => k + s.skipped, 0), errors: states.flatMap((s) => s.rows.flatMap((r) => r.errors)), posts: states.flatMap((s) => s.rows.flatMap((r) => r.posts ?? [])) };
      },
    });
    if (stopped()) {
      state.rows.push({ name: unit.name, answer: null, errors: ["остановлено на середине"], log: res.log });
      break;
    }
    state.rows.push({ name: unit.name, answer: res.answer, errors: res.errors, log: res.log, unit, books: res.books, posts: res.posts });
    state.live = null;
    out.push(...res.units);
    state.done++;
    state.made = out.length;
    state.skipped += res.skipped;
    state.tick();
  }
  if (!stopped()) state.skipped += state.total - state.done;
  state.at = null;
  state.state = stopped() ? "stop" : "done";
  return out;
}

// Работа одного шага. state виден снаружи, по нему рисуется ход прогона.
async function runLeaf(units, call, state, { limit = Infinity, stopped, room = LIMITS.part, from }) {
  const { proc } = state;
  if (proc.text) return runTextLeaf(units, call, state, { limit, stopped, room, from });
  const c = proc.contract;
  // Записи по готовому списку это одна запись на вариант: по кускам они спорили бы друг с другом.
  const whole = !c.many || c.fields.some((f) => f.role === "ключ" && f.kind === "один из");
  const jobs = units.map((u) => ({ unit: u, parts: u.record || proc.search || (whole && !proc.forms?.length && u.text.length <= room) ? [{ text: u.text }] : prepare(u.text, u.name, proc.forms) }));
  const all = jobs.reduce((n, j) => n + j.parts.length, 0);
  state.total = Math.min(all, limit);
  state.skipped = all - state.total;
  state.state = "run";
  const out = [];
  for (const { unit, parts } of jobs) {
    const row = { name: unit.name, answer: null, errors: [], unit };
    const answers = [];
    for (const [i, part] of parts.entries()) {
      if (stopped() || state.done >= state.total) break;
      const res = await call(proc, { input: part.text, form: part.form, n: i + 1, of: parts.length });
      const where = part.where ? `${part.where}: ` : "";
      // Негодные поля очищены, остальные остаются. Человек видит, что проверить глазами.
      if (res.errors.length) row.errors.push(...(res.cleared ? res.errors.map((e) => `${where}${e}. Поле оставлено пустым`) : [`${where}${res.errors[0]}`]));
      if (!res.errors.length || res.cleared) answers.push(res.answer);
      state.done++;
      state.made = out.length + answers.reduce((n, a) => n + answerUnits(c, "", a).length, 0);
      state.tick();
    }
    if (answers.length) {
      row.answer = merge(c, answers);
      out.push(...answerUnits(c, unit.name, row.answer));
      state.made = out.length;
    }
    if (answers.length || row.errors.length) state.rows.push(row);
    if (stopped() || state.done >= state.total) break;
  }
  state.state = state.done < state.total ? "stop" : "done";
  return out;
}

export async function execute(p, units, call, states, { limit, room, from, stopped = () => false, saved = async () => {} } = {}) {
  const problems = typecheck(p);
  if (problems.length) throw new Error(problems[0]);
  for (const state of states) {
    if (stopped()) break;
    units = await runLeaf(units, call, state, { limit, stopped, room, from });
    state.tick();
    await saved(state);
    if (!units.length) break; // передавать нечего
  }
  return units;
}
