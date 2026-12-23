// Трассировка: что делал каждый шаг, сколько это заняло и что видела модель. Обычная заметка, её можно читать без плагина.
import { RUNGS } from "./ops.mjs";

export const KEEP = { "7": "7 дней", "30": "30 дней", all: "всегда", "0": "не вести" };
export const DIR = "трассировка";

export const time = (ms) => (ms < 950 ? "меньше секунды" : ms < 90_000 ? `${Math.round(ms / 1000)} с` : `${Math.round(ms / 60_000)} мин`);
const cell = (s) => String(s ?? "").replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
const short = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const quote = (s) => String(s ?? "").split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");
const who = (x) => (x.calls.length ? [...new Set(x.calls.map((c) => c.role))].join(", ") : "код");

// runs: [{ name, log, errors }]
export function traceMd({ name, model, started, seconds, state, runs }) {
  const calls = runs.flatMap((r) => r.log.flatMap((x) => x.calls));
  return `---
вид: трассировка
процесс: ${JSON.stringify(name)}
модель: ${JSON.stringify(model ?? "")}
дата: ${started}
итог: ${state}
секунд: ${Math.round(seconds)}
вызовов: ${calls.length}
---
# ${name}

${runs.map((r) => {
    const all = r.log.reduce((n, x) => n + (x.ms ?? 0), 0) || 1;
    return `## ${r.name}
${r.errors.length ? `\n> [!warning] ${r.errors.map(cell).join("; ")}\n` : ""}
| шаг | кто | ступень | время | что вышло |
|---|---|---|---|---|
${r.log.map((x) => `| ${x.n}. ${cell(short(x.text, 90))} | ${who(x)} | ${x.rung === null ? "процесс" : RUNGS[x.rung ?? 0].name} | ${bar((x.ms ?? 0) / all)} ${time(x.ms ?? 0)} | ${x.fixed ? "исправлено вами: " : ""}${x.bad ? "не вышло: " : ""}${cell(short(x.said || "—", 160))} |`).join("\n")}

${r.log.filter((x) => x.calls.length).map((x) => `> [!example]- Шаг ${x.n}: что видела модель
${x.calls.map((c) => `${quote(`**${c.role}**, ${time(c.ms)}${c.tries > 1 ? `, попыток: ${c.tries}` : ""}${c.tokens ? `, токенов: ${c.tokens}` : ""}`)}
>
${quote(short(c.spec, 1500))}
>
> Материал:
${quote(short(c.input, 1500))}
>
> Ответ: ${cell(c.answer ? JSON.stringify(c.answer) : c.errors.join("; "))}`).join("\n>\n> ---\n")}`).join("\n\n")}`;
  }).join("\n\n")}
`;
}
const bar = (share) => "▰".repeat(Math.max(0, Math.round(share * 8))) + "▱".repeat(8 - Math.max(0, Math.round(share * 8)));

// Какие заметки пора убрать. Время берётся из имени файла: «2026-12-23 09-15 …».
export function old(files, keep, now) {
  if (keep === "all") return [];
  return files.filter((f) => {
    const m = f.name.match(/^(\d{4})-(\d{2})-(\d{2}) /);
    return m && now - new Date(+m[1], +m[2] - 1, +m[3]).getTime() > (Number(keep) + 1) * 86_400_000;
  });
}
