// Книга Excel внутри процесса. Модель называет только номер ячейки и число из просьбы, остальное делает код.
import * as T from "./table.mjs";

export const CELLS = { правки: "правки", цель: "цель", ячейка: "ячейка", ячейки: "ячейки" };
const LIMIT = 200;

export async function bookOf(unit) {
  const all = [...(unit.books ?? [])];
  if (!all.length) throw new Error("во входе нет книги Excel. Вставьте ссылку на файл .xlsx");
  if (all.length > 1) throw new Error(`во входе несколько книг: ${all.map(([n]) => n).join(", ")}. Нужна одна`);
  const [name, bytes] = all[0];
  return value(await T.openBook(bytes, name), {});
}
// notes: что надо сказать человеку; tell: то же, но одно на все книги прогона; rows: варианты
const value = (t, more) => ({
  list: false, book: t, notes: [], tell: [], rows: null, ...more, start: more.start ?? t,
  items: [`${t.name}: формул ${t.engine.nodes.size}, вписано чисел ${t.list.filter((x) => x.kind === "вход").length}`],
  file() {
    const { rows, picks = [] } = this;
    return T.saveBook(t, rows ? [T.variantsSheet(t, rows.keys, picks, rows.list)] : []);
  },
});

// ---------- что спрашивает модель ----------
const field = (name, kind, more = {}) => ({ name, kind, options: [], empty: false, max: null, role: "", ...more });
const ASK = {
  правки: {
    kinds: ["вход"],
    rules: ["Каждое число разбери отдельно: в какую строку таблицы его поставить.", "«новое»: человек сам называет, каким стало или станет число в строке таблицы. Назови номер этой строки.", "«желаемое»: человек спрашивает «сколько нужно», «при каком», «какой должен быть», а это число называет результат, который он хочет получить. Номер оставь пустым.", "«прочее»: старое значение, срок, дата или число не о таблице. Номер оставь пустым."],
  },
  цель: { kinds: ["расчёт", "итог"], rules: ["Строка это результат, про который человек сказал, каким он должен стать.", "«число» возьми из просьбы. Если нужен просто наибольший или наименьший результат, «число» оставь пустым."] },
  ячейка: { kinds: ["вход"], rules: ["Нужна та строка, число в которой человек просит найти или подобрать, а не та, которую он уже задал сам."] },
  ячейки: { kinds: ["расчёт", "итог"], rules: ["Нужны результаты, про которые человек спрашивает: что посчитать, что показать, как изменится."] },
};
// Остались ли в просьбе числа, которых нет в правках, или слова «как можно больше». Нет, значит, и подбирать нечего.
const BEST = /максим|миним|наибольш|наименьш|как можно (больш|меньш|выш|ниж)|(сам\p{L}+|всего) (больш|выгодн|прибыльн)/iu;
function left(wish, edits) {
  const used = new Set(edits.map((e) => tail(e, T.CHANGE)[1]));
  return T.numbersOf(wish).filter((x) => !used.has(x.text)).map((x) => x.text);
}
const idOf = (s) => Number(String(s).match(/^\[(\d+)\]/)?.[1]);

const say = (book, text) => void (book.tell.includes(text) || book.tell.push(text));
// ask(контракт, спека, вход) -> ответ модели
export async function askCells(ask, { kind, what, wish, book, goal = [], edits = null }) {
  if (!book) throw new Error("не нашёл книгу Excel");
  // Числа словами код сразу пишет цифрами, модели так проще
  wish = T.digits(wish.replace(/\[\[[^\]]*\.xlsx[^\]]*\]\]/gi, "").trim());
  const nums = T.numbersOf(wish);
  // Что уже решено про числа просьбы: какие вписаны, какие желаемые. Если правку исправили руками, желаемое это всё, что осталось.
  const wants = edits?.wants ?? left(wish, edits?.items ?? []);
  const best = BEST.test(wish);
  const sure = nums.filter((x) => T.wished(wish, x.at));
  const open = nums.filter((x) => !sure.includes(x));
  if (kind === "правки" && !open.length) return { notes: [sure.length ? "все числа в просьбе это желаемый результат, менять нечего" : "чисел в просьбе нет, менять нечего"], items: [], wants: sure.map((x) => x.text) };
  if (kind === "цель" && !wants.length && !best) return { notes: ["желаемого результата с числом в просьбе нет"], items: [] };
  if (kind === "ячейка" && !goal.length) return { notes: ["цели нет, искать нечего"], items: [] };
  const t = book.book;
  const notes = [];
  const where = T.sheetFor(t, wish);
  notes.push(`лист «${where.name}»: ${where.why}`);
  const { kinds, rules } = ASK[kind];
  if (where.like.length) say(book, `Просьба подходит к нескольким листам, взят «${where.name}». Похожие: ${where.like.join(", ")}. Чтобы взять другой, назовите его в просьбе`);
  // Подбирать есть смысл только то, от чего цель зависит, пусть и на другом листе
  const aim = kind === "ячейка" ? t.list.find((x) => x.id === idOf(goal[0])) : null;
  const { list, of } = T.shortlist(t, { sheet: where.name, only: aim && t.engine.before(aim.key), kinds, wish });
  if (!list.length) throw new Error(aim ? `«${T.nameOf(t, aim)}» не зависит ни от одного вписанного числа` : "на этом листе нет подходящих ячеек");
  if (list.length < of) notes.push(`показано строк: ${list.length} из ${of}`);
  // Слово из подписи прозвучало в просьбе, значит, человек что-то назвал, и промолчать модель не может
  const asked = new Set(T.words(wish));
  const heard = list.some((x) => T.words(x.label).some((w) => asked.has(w)));
  const word = field("что", "текст", { max: 200 });
  const id = field("номер", "номера", { ids: list.map((x) => x.id), one: kind !== "ячейки", empty: kind === "правки" || (kind === "ячейки" && !heard), max: 200 });
  const pick = (name, options, more) => field(name, "один из", { options, ...more });
  const c = { errors: [], many: kind === "правки", fields: [word, id] };
  // Без слов «максимальный» или «как можно больше» цель это всегда число из просьбы, и другого выбора у модели нет
  if (kind === "цель") c.fields.push(pick("условие", Object.keys(T.SIGNS).filter((x) => (/^как/.test(x) ? best : wants.length))), ...(wants.length ? [pick("число", wants, { empty: best })] : []));
  const spec = (rules) => `## Задача\nПрочитай просьбу человека и назови строки таблицы по номерам: ${what}.\n\n## Правила\n- ${rules.join("\n- ")}\n- Строку выбирай по смыслу подписи целиком: и о ком она, и какой это показатель.\n- Если похожи две строки, бери ту, где меньше уточнений, которых человек не говорил.\n- В поле «что» перепиши слова человека об этом.`;
  const input = `Просьба:\n${wish}\n\nСтроки таблицы:\n${list.map((x) => T.lineOf(t, x, where.name)).join("\n")}`;
  const name = (n) => {
    const x = t.list.find((y) => y.id === Number(n));
    return `[${x.id}] ${T.nameOf(t, x)}`;
  };
  const a = kind === "правки" ? null : await ask(c, spec(rules), input);
  if (kind === "ячейки") return { notes, items: a.номер.split(",").map((n) => n.trim()).filter(Boolean).map(name) };
  if (kind === "ячейка") return { notes, items: [name(a.номер)] };
  if (kind === "цель") {
    const n = /^как/.test(a.условие) ? "" : a.число;
    const rest = wants.filter((x) => x !== n);
    if (rest.length) say(book, `Эти числа из просьбы никуда не вошли: ${rest.join(", ")}`);
    return { notes, items: [`${name(a.номер)}: ${a.условие} ${n ?? ""}`.trim()] };
  }
  // Про числа, с которыми всё ясно из слов, модель называет только строку. Про остальные ещё и роль.
  const items = [];
  const rows = [];
  const key = (list) => pick("число", list.map((x) => x.key), { role: "ключ" });
  const [clear, dim] = [open.filter((x) => T.given(wish, x)), open.filter((x) => !T.given(wish, x))];
  if (clear.length) rows.push(...(await ask({ errors: [], many: true, fields: [key(clear), word, { ...id, empty: false }] }, spec(rules.slice(0, 1)), input)).записи.map((r) => ({ ...r, роль: "новое" })));
  if (dim.length) rows.push(...(await ask({ errors: [], many: true, fields: [key(dim), word, pick("роль", ["новое", "желаемое", "прочее"]), id] }, spec(rules), input)).записи);
  const by = (role) => rows.filter((r) => r.роль === role).map((r) => ({ ...r, place: nums.find((x) => x.key === r.число) }));
  for (const r of by("новое")) {
    if (!r.номер.trim()) throw new Error(`модель не нашла в таблице строку для числа «${r.число}»`);
    const how = T.relation(wish, r.place.text, r.place.at);
    if (!how) throw new Error(`не понял, больше или меньше: «${r.число}». Напишите, до какого числа менять`);
    // Две строки начинаются с одного слова: «Заказы в день» и «Заказов в час на курьера». Модель тут путается,
    // поэтому код берёт ту, где меньше слов, которых человек не говорил, а о второй сообщает
    const near = new Set(T.words(r.что));
    let mine = list.find((x) => x.id === Number(r.номер));
    const [who] = mine.label.split(" · ");
    const about = (x) => T.words(x.label.slice(who.length));
    const extra = (x) => about(x).filter((w) => !near.has(w)).length;
    const [head] = about(mine);
    const pair = near.has(head) ? list.filter((x) => x.label.startsWith(`${who} · `) && about(x)[0] === head) : [mine];
    mine = [...pair].sort((x, y) => extra(x) - extra(y) || (y === mine) - (x === mine))[0];
    items.push(`${name(mine.id)}: ${how} ${r.place.text}`);
    const rivals = pair.filter((x) => x !== mine).slice(0, 3);
    if (rivals.length) say(book, `Число «${r.число}» поставлено в «${T.nameOf(t, mine, mine.sheet)}», но по словам похожа и ${rivals.map((x) => `«${T.nameOf(t, x, x.sheet)}»`).join(", ")}. Проверьте`);
  }
  const idle = open.map((x) => x.key).filter((k) => !rows.some((r) => r.число === k && r.роль !== "прочее"));
  if (idle.length) say(book, `Эти числа из просьбы я не использовал: ${idle.join(", ")}`);
  return { notes, items, wants: [...sure, ...by("желаемое").map((r) => r.place)].map((x) => x.text) };
}

// ---------- что делает код ----------
const find = (t, item) => {
  const x = t.list.find((y) => y.id === idOf(item));
  if (!x) throw new Error(`не понял, о какой ячейке речь: «${item.slice(0, 80)}»`);
  return x;
};
const tail = (item, words) => {
  const at = Math.max(...words.map((w) => item.lastIndexOf(`: ${w}`)));
  const w = at < 0 ? null : words.filter((x) => item.startsWith(`: ${x}`, at)).sort((a, b) => b.length - a.length)[0];
  if (!w) throw new Error(`не понял правку «${item.slice(0, 80)}»`);
  return [w, item.slice(at + 2 + w.length).trim()];
};

export function recount(v, items) {
  const t = v.book;
  const by = new Map();
  for (const item of items.filter((x) => x.trim())) {
    const x = find(t, item);
    const [how, text] = tail(item, T.CHANGE);
    const nums = T.numbersIn(text);
    if (!nums) throw new Error(`не понял число «${text}»`);
    by.set(x.key, [...(by.get(x.key) ?? []), ...nums.map((n) => T.changed(T.valueOf(t, x.key), how, n, x))]);
  }
  const notes = [...v.notes];
  for (const k of by.keys()) if (!t.engine.users.has(k)) notes.push(`«${T.nameOf(t, T.byKey(t, k))}» ни на что не влияет: от этой ячейки не зависит ни одна формула`);
  const one = new Map([...by].filter(([, n]) => n.length === 1).map(([k, [n]]) => [k, n]));
  const many = [...by].filter(([, n]) => n.length > 1).map(([key, n]) => ({ key, values: [...new Set(n)] }));
  const next = one.size ? T.recalc(t, one) : t;
  const rows = many.length ? { keys: many.map((x) => x.key), list: T.variants(next, many, LIMIT) } : null;
  const said = [...by].map(([k, n]) => `${T.nameOf(t, T.byKey(t, k))}: ${n.map((x) => T.show(x, T.byKey(t, k).fmt)).join("; ")}`);
  return { ...value(next, { start: v.start, tell: v.tell, notes, rows }), said: said.join("\n") || "менять нечего, книга та же" };
}

export function pickOut(v, goal, cell) {
  if (!goal.length || !cell.length) return { ...v, said: "подбирать нечего" };
  if (v.rows) throw new Error("подбор вместе с несколькими вариантами пока не умею, оставьте что-то одно");
  const t = v.book;
  const y = find(t, goal[0]);
  const x = find(t, cell[0]);
  const [sign, text] = tail(goal[0], Object.keys(T.SIGNS));
  const free = /^как можно/.test(sign);
  const n = free ? null : T.numberIn(text);
  if (!free && !n) throw new Error(`в цели нет числа: «${goal[0]}»`);
  const res = T.seek(t, { input: x.key, target: y.key, sign, value: free ? null : T.forCell(n, y) });
  if (!res.ok) return { ...v, notes: [...v.notes, res.why], said: res.why };
  const line = `${T.nameOf(t, x, y.sheet)} = ${T.show(res.at, x.fmt)}, тогда ${T.nameOf(t, y, y.sheet)} = ${T.show(res.value, y.fmt)}`;
  const notes = [...v.notes, `${res.already ? "Сейчас" : "Подобрано"}: ${line}. ${res.note[0].toUpperCase()}${res.note.slice(1)}`];
  return { ...value(res.already ? t : T.recalc(t, new Map([[x.key, res.at]])), { start: v.start, tell: v.tell, notes, focus: [y.key] }), said: `${line}. ${res.note}` };
}

export function answerOf(v, items) {
  const t = v.start;
  const want = [...new Set([...(v.focus ?? []), ...items.filter((x) => x.trim()).map((i) => find(t, i).key)])];
  const sheet = want.length ? null : [...(v.book.set.keys()), ...(v.rows?.keys ?? [])].map((k) => k.slice(0, k.lastIndexOf("!")))[0] ?? T.sheetFor(t, "").name;
  const show = want.length ? want : v.rows ? t.list.filter((x) => x.kind === "итог" && x.sheet === sheet && x.label && v.rows.keys.some((k) => t.engine.before(x.key).has(k))).slice(0, 6).map((x) => x.key) : [];
  v.picks = show;
  return T.report(t, v.book, { show, sheet, notes: [...v.notes, ...v.tell], rows: v.rows });
}
