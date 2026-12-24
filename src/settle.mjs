// После записи пересчитать формулы и положить в файл готовые числа: просмотрщики на телефоне и в Finder сами не считают.
// Excel при открытии всё равно посчитает заново.
import { Engine } from "./formula.mjs";
import { patchBook, readBook } from "./xlsx.mjs";

// Книгу могла собрать программа, которая сами числа формул не записала. Тогда их считаем мы. Возвращает, сколько не вышло
export function computed(book) {
  const bare = book.sheets.flatMap((s) => [...s.cells].filter(([, c]) => c.v === null && (c.f !== undefined || c.from)).map(([a, c]) => [`${s.name}!${a}`, c]));
  if (!bare.length) return 0;
  const { got } = new Engine(book).run(new Map(), { all: true });
  for (const [key, c] of bare) c.v = got.get(key) ?? null;
  return bare.filter(([, c]) => c.v === null).length;
}

// touched: лист -> адреса, которые записаны. Возвращает { bytes, value(лист, адрес), stuck }
export async function settle(bytes, touched) {
  const book = await readBook(bytes);
  const set = new Map();
  const formulas = [];
  for (const [name, list] of touched) {
    const s = book.sheets.find((x) => x.name === name);
    for (const a of list) {
      const cell = s.cells.get(a);
      if (cell?.f !== undefined || cell?.from) formulas.push(`${name}!${a}`);
      else set.set(`${name}!${a}`, cell?.v ?? null);
    }
  }
  const engine = new Engine(book);
  // Книгу собрала программа, которая формулы не считает: тогда считаем всё
  const raw = [...engine.nodes.values()].some((n) => n.cell.v === null && !formulas.includes(n.key));
  let res = engine.run(set, { all: raw });
  if (formulas.some((k) => !res.got.has(k) && !res.stuck.has(k))) res = engine.run(new Map(), { all: true });
  const map = new Map();
  for (const [key, v] of res.got) {
    if (!engine.nodes.has(key)) continue;
    const i = key.lastIndexOf("!");
    const was = engine.nodes.get(key).cell.v;
    if (was === v || (v?.err && was?.err === v.err)) continue;
    const name = key.slice(0, i);
    if (!map.has(name)) map.set(name, new Map());
    map.get(name).set(key.slice(i + 1), v);
  }
  return { bytes: await patchBook(book, map), value: (name, a) => res.value(`${name}!${a}`), stuck: res.stuck, book, engine };
}
