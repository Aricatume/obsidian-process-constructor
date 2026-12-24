// Память процесса: что «Запомни» кладёт в заметку и что из неё достаёт следующий запуск. Обычный Markdown, человек правит его руками.
import { tableRows } from "./contract.mjs";

const cell = (x) => String(x ?? "").replace(/\s*\n\s*/g, " ").replaceAll("|", "/").trim();
const same = (x) => String(x).toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ").trim();
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${"---|".repeat(head.length)}`, ...rows.map((r) => `| ${head.map((h) => cell(r[h])).join(" | ")} |`)].join("\n");

// old: текст заметки, value: { items, rows? }. Сказанное второй раз не пишем. -> { text, added }
export function remember(old, value, { day }) {
  const was = old.trim();
  if (value.rows) {
    const [head = [], ...body] = tableRows(was, true);
    if (was && !head.length) throw new Error("в памяти лежит текст, а запомнить надо таблицу. Назовите память иначе");
    const rows = body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
    const cols = [...new Set([...head, ...value.rows.flatMap(Object.keys)])];
    const key = (r) => same(cols.map((c) => cell(r[c])).join("|"));
    const seen = new Set(rows.map(key));
    const fresh = value.rows.filter((r) => Object.values(r).some((x) => cell(x)) && !seen.has(key(r)) && seen.add(key(r)));
    return { text: cols.length ? `${table(cols, [...rows, ...fresh])}\n` : old, added: fresh.length };
  }
  if (/^\|.*\|\s*$/m.test(was) && tableRows(was, true).length > 1) throw new Error("в памяти лежит таблица, а запомнить надо текст. Назовите память иначе");
  const said = same(was);
  const fresh = [...new Set(value.items.map((x) => x.trim()).filter(Boolean))].filter((x) => !said.includes(same(x)));
  const lines = fresh.map((x) => (x.includes("\n") ? `### ${day}\n\n${x}\n` : `- ${day}: ${x.replace(/^[-*]\s+/, "")}`));
  return { text: [was, ...lines].filter(Boolean).join("\n") + (was || lines.length ? "\n" : ""), added: fresh.length };
}
