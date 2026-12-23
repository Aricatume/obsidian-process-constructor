// Четыре кита хранилища и замок процесса.
// Процесс под замком, если он прошёл все примеры несколько прогонов подряд и с тех пор ничего не изменилось:
// ни спека, ни навыки, ни агенты, ни модель, ни сами примеры.
import { body } from "./contract.mjs";
import { summary } from "./run.mjs";

export const KIT = { spec: "спек-кит", skill: "скиллс-кит", agent: "агент-кит", process: "процесс-кит" };
// Штатное лежит в «базе», его обновляет только плагин. Человек работает со своими копиями в процесс-ките.
export const MINE = "моё";
export const BASE = "база";
export const LOCK = "замок.md";
const NEED = { runs: 3, share: 100, examples: 3, rating: 4 };

export function hash(text) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const ch of text.normalize("NFC")) {
    const c = ch.codePointAt(0);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const front = (md) => md.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
export const propOf = (md, k) => front(md).match(new RegExp(`^${k}:[ \\t]*"?([^"\\n]*)`, "m"))?.[1].trim() ?? "";

// Порог записан в свойствах спеки, его можно менять для каждого процесса.
export function goalOf(md) {
  const num = (k, or, max) => Math.min(max, Math.max(1, Number(propOf(md, k)) || or));
  return { runs: num("держится", NEED.runs, 20), share: num("точность", NEED.share, 100), examples: NEED.examples };
}

// parts: что входит в процесс -> отпечаток
export const printOf = (parts) => hash([...parts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n"));

export function passed(rows, repeats, goal) {
  const s = summary(rows, repeats);
  if (!s.finished || !s.clean || rows.length < goal.examples) return false;
  if (rows.some((r) => r.rating && r.rating < NEED.rating)) return false;
  return (!s.auto || s.good) && (100 * s.stable) / rows.length >= goal.share;
}

// runs: прогоны на примерах от новых к старым, { print, ok }
export function state({ parts, runs, goal, lock, examples }) {
  const print = printOf(parts);
  let streak = 0;
  while (runs[streak]?.print === print && runs[streak].ok) streak++;
  const same = lock?.print === print;
  const failed = runs[0]?.print === print && !runs[0].ok;
  const ready = !failed && (streak >= goal.runs || same);
  const was = lock?.parts ?? new Map();
  const changed = lock && !same ? [...new Set([...was.keys(), ...parts.keys()])].filter((k) => was.get(k) !== parts.get(k)) : [];
  const lack = examples < goal.examples ? `Для замка нужно хотя бы ${goal.examples} примера, сейчас ${examples}.` : "";
  return { print, streak: Math.min(streak, goal.runs), need: goal.runs, ready, changed, lack };
}

export const lockMd = ({ name, parts, goal, model, date }) => `---
отпечаток: ${printOf(parts)}
дата: ${date}
---
# Замок: ${name}

Процесс прошёл все примеры ${goal.runs} раз подряд. Модель: ${model}.
Если изменить что-нибудь из списка, процесс снова станет черновиком до новых прогонов.

| что | отпечаток |
|---|---|
${[...parts].map(([k, v]) => `| ${k.replaceAll("|", " ")} | ${v} |`).join("\n")}
`;

export function parseLock(md) {
  const rows = [...body(md).matchAll(/^\| (.+?) \| ([a-z0-9]+) \|$/gm)].map((m) => [m[1], m[2]]);
  return { print: propOf(md, "отпечаток"), parts: new Map(rows) };
}
