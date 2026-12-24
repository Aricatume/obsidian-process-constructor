// Строки таблицы: отобрать, отсортировать, соединить. Всё делает код, модель тут не участвует.
import { dateOf, keyPart, listed, numberOf, plain, stem, tidy } from "./values.mjs";

// «сумма» больше 10 000 и «статус» это новый, оплачен
const WAYS = [
  [/^не\s+больше\s+/i, "le"], [/^не\s+меньше\s+/i, "ge"], [/^больше\s+/i, "gt"], [/^меньше\s+/i, "lt"],
  [/^не\s+(?:позже|позднее)\s+/i, "le"], [/^не\s+раньше\s+/i, "ge"], [/^(?:позже|после)\s+/i, "gt"], [/^(?:раньше|до)\s+/i, "lt"],
  [/^не\s+содержит\s+/i, "nohas"], [/^содержит\s+/i, "has"],
  [/^(?:не\s+пусто|есть|заполнен\p{L}*)$/iu, "full"], [/^(?:пусто|нет|не\s+заполнен\p{L}*)$/iu, "empty"],
  [/^(?:не\s+равн\p{L}*|не)\s+/iu, "isnt"], [/^(?:это|равн\p{L}*|=)\s*/iu, "is"],
];
const SIZE = { gt: (a, b) => a > b, lt: (a, b) => a < b, ge: (a, b) => a >= b, le: (a, b) => a <= b };
const HELP = "Пишите так: «сумма» больше 10 000. Или: «статус» это новый. Или: «тема» содержит возврат";

export function parseWhere(text) {
  const parts = text.replace(/\.\s*$/, "").split(/\s+(и|или)\s+(?=[«"])/i);
  const words = [...new Set(parts.filter((_, i) => i % 2).map((w) => w.toLowerCase()))];
  if (words.length > 1) return { error: "«И» и «или» в одном условии не смешать. Отберите в два шага" };
  const tests = [];
  for (const p of parts.filter((_, i) => i % 2 === 0)) {
    const m = p.trim().match(/^(?:[«"]([^»"]+)[»"]\s*)?(.+)$/s);
    const way = m && WAYS.find(([re]) => re.test(m[2]));
    if (!way) return { error: `Не понял условие «${p.trim().slice(0, 60)}». ${HELP}` };
    const [re, how] = way;
    const right = m[2].replace(re, "").trim();
    const other = right.match(/^[«"]([^»"]+)[»"]$/)?.[1].trim() ?? null;
    const list = other ? [] : right.split(/[,;]\s+|\s+или\s+/i).map((x) => x.replace(/^[«"]|[»"]$/g, "").trim()).filter(Boolean);
    if (!["full", "empty"].includes(how) && !other && !list.length) return { error: `С чем сравнить в «${p.trim()}»? ${HELP}` };
    if (how in SIZE && !other && list.length !== 1) return { error: `В «${p.trim()}» нужно одно число или одна дата` };
    tests.push({ col: m[1]?.trim() ?? null, how, list, other });
  }
  return { any: words[0] === "или", tests };
}

export const column = (head, name) => head.find((h) => plain(h) === plain(name)) ?? head.find((h) => stem(h) === stem(name)) ?? null;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayOf = (v, today) => (/^сегодня$/i.test(tidy(v)) ? iso(today) : /^вчера$/i.test(tidy(v)) ? iso(new Date(today.getTime() - 86_400_000)) : /^завтра$/i.test(tidy(v)) ? iso(new Date(today.getTime() + 86_400_000)) : dateOf(v)?.slice(0, 10) ?? null);
const wordsIn = (a, b) => ` ${plain(a)} `.includes(` ${plain(b)} `) || plain(a).split(" ").some((w) => w.length > 3 && plain(b).length > 3 && w.startsWith(plain(b)));

// given: значения других имён процесса. -> { rows, odd: [{ row, why }] }: строки, про которые код не решился сказать «да» или «нет»
export function filterRows(rows, { any, tests }, { given = () => undefined, today = new Date() } = {}) {
  const head = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const odd = [];
  const kept = rows.filter((r, i) => {
    const one = (t) => {
      const col = t.col === null ? (head.length === 1 ? head[0] : null) : column(head, t.col);
      if (!col) throw new Error(t.col === null ? `Назовите колонку. Есть: ${listed(head)}` : `Нет колонки «${t.col}». Есть: ${listed(head)}`);
      const v = tidy(r[col]);
      if (t.how === "full") return !!v;
      if (t.how === "empty") return !v;
      const oc = t.other && column(head, t.other);
      const right = t.other ? [tidy(oc ? r[oc] : given(t.other) ?? "")] : t.list;
      if (t.how in SIZE) {
        const [da, db] = [dayOf(v, today), dayOf(right[0], today)];
        const [a, b] = da && db ? [da, db] : [numberOf(v), numberOf(right[0])];
        if (a === null || b === null) {
          odd.push({ row: i + 1, why: v ? `«${col}»: «${v.slice(0, 40)}» не сравнить с «${right[0]}»` : `«${col}» пусто` });
          return false;
        }
        return SIZE[t.how](a, b);
      }
      const hit = right.some((x) => (["has", "nohas"].includes(t.how) ? wordsIn(v, x) : keyPart(v) === keyPart(x) || plain(v) === plain(x)));
      return ["isnt", "nohas"].includes(t.how) ? !hit : hit;
    };
    const all = tests.map(one);
    return any ? all.some(Boolean) : all.every(Boolean);
  });
  return { rows: kept, odd };
}

export function sortRows(rows, by, { down = false, first = 0 } = {}) {
  const head = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const col = by === null ? head[0] : column(head, by);
  if (!col) throw new Error(`Нет колонки «${by}». Есть: ${listed(head)}`);
  const full = rows.filter((r) => tidy(r[col]));
  const dates = full.every((r) => dateOf(r[col]));
  const numbers = !dates && full.every((r) => numberOf(r[col]) !== null);
  const val = (r) => (dates ? dateOf(r[col]) : numbers ? numberOf(r[col]) : tidy(r[col]));
  const sign = down ? -1 : 1;
  // Пустые всегда в конце, равные остаются в прежнем порядке
  const sorted = [...full].sort((a, b) => sign * (dates || numbers ? (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) : val(a).localeCompare(val(b), "ru", { numeric: true })));
  const all = [...sorted, ...rows.filter((r) => !tidy(r[col]))];
  return { rows: first ? all.slice(0, first) : all, as: dates ? "даты" : numbers ? "числа" : "текст" };
}

// К каждой строке первой таблицы колонки второй. Строки без пары остаются, их видно.
export function joinRows(a, b, key, names) {
  const heads = [a, b].map((x) => [...new Set(x.flatMap((r) => Object.keys(r)))]);
  const keys = heads.map((h, i) => key.map((k) => column(h, k) ?? (() => {
    throw new Error(`В «${names[i]}» нет колонки «${k}». Есть: ${listed(h)}`);
  })()));
  const id = (r, cols) => (cols.some((c) => !tidy(r[c])) ? null : cols.map((c) => keyPart(r[c])).join("\u0000"));
  const more = heads[1].filter((h) => !keys[1].includes(h));
  const as = new Map(more.map((h) => [h, column(heads[0], h) ? `${h}, ${names[1]}` : h]));
  const index = new Map();
  for (const r of b) {
    const k = id(r, keys[1]);
    if (k !== null) index.set(k, [...(index.get(k) ?? []), r]);
  }
  let alone = 0;
  const twice = new Set();
  const rows = a.flatMap((r) => {
    const k = id(r, keys[0]);
    const pairs = (k !== null && index.get(k)) || null;
    if (!pairs) alone++;
    else if (pairs.length > 1) twice.add(tidy(r[keys[0][0]]));
    return (pairs ?? [{}]).map((p) => ({ ...r, ...Object.fromEntries(more.map((h) => [as.get(h), p[h] ?? ""])) }));
  });
  return { rows, columns: [...heads[0], ...as.values()], alone, twice: [...twice] };
}
