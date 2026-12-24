// Бланки, реестры и сверка внутри процесса. Модель только выписывает значения из материала, всё остальное делает код:
// какие поля есть в бланке, сходятся ли номера и суммы, куда встаёт строка, чего не хватает.
import { blanksOf, fillBlank } from "./blank.mjs";
import { CHECKS, money, moneyWords, rub, vat } from "./checks.mjs";
import { tableRows } from "./contract.mjs";
import { fillDocx, marksOf } from "./docx.mjs";
import { RATES, vatOf } from "./money.mjs";
import { match, matchRows, tableOf } from "./match.mjs";
import { appendRow } from "./register.mjs";
import { isOrdinal } from "./values.mjs";

export const OFFICE = /\.(docx|docm|dotx|xlsx|csv)$/i;
const WORD = /\.(docx|docm|dotx)$/i;
const low = (s) => String(s ?? "").toLowerCase().replaceAll("ё", "е").replace(/[_\s]+/g, " ").trim();
const cents = (v) => {
  const m = money(v);
  return m.ok ? m.value : null;
};
const plainRub = (n) => rub(n).replace(/\s*руб\.?$/, "");

// ---------- какие поля ждёт файл ----------
// Вид поля виден по имени: «ИНН заказчика» проверяется как ИНН, «сумма» как деньги.
const NAMES = [[/(^|\W)инн(\W|$)/, "инн"], [/(^|\W)кпп(\W|$)/, "кпп"], [/огрн/, "огрн"], [/снилс/, "снилс"], [/(^|\W)бик(\W|$)/, "бик"], [/(^|\s)(р с|р\/с|к с|к\/с)(\s|$)|(расчетн|корр|лицев)\S*\s*(счет|сч)/, "счёт"], [/телефон|(^|\s)тел(\s|\.|$)/, "телефон"], [/(^|\s)дата|(^|\s)срок (до|оплаты|поставки)$|^от$/, "дата"], [/ставк|процент|%/, "текст"], [/сумм|цена|стоимост|итого|всего|к оплате|(^|\s)ндс(\s|$)|аванс|предоплат/, "деньги"], [/кол-?во|количеств/, "число"]];
const kindOf = (name, given) => {
  const n = ` ${low(name).normalize("NFC")} `.replace(/[^а-яa-z0-9%/-]+/g, " ").trim();
  return given === "дата" || given === "число" ? given : NAMES.find(([re]) => re.test(n))?.[1] ?? "текст";
};
const field = (name, given, options) => ({ name, kind: options?.length > 1 ? "один из" : kindOf(name, given), options: options?.length > 1 ? options : [], empty: true, max: options?.length > 1 ? null : 300, role: "" });
const SPELLED = /прописью/;

// -> { fields: [поле контракта], lists: [{ name, fields }], spelled: [имена], hand: [имена] }
export async function fieldsOf({ name, bytes }) {
  const out = { fields: [], lists: [], spelled: [], hand: [], register: false };
  const add = (n, given, options) => (SPELLED.test(low(n)) ? out.spelled.push(n) : out.fields.push(field(n, given, options)));
  if (WORD.test(name)) {
    for (const m of await marksOf(bytes)) {
      if (!m.list) add(m.name);
      else if (m.field && !isOrdinal(m.field)) {
        let l = out.lists.find((x) => x.name === m.list);
        if (!l) out.lists.push((l = { name: m.list, fields: [] }));
        l.fields.push(field(m.field));
      }
    }
    if (!out.fields.length && !out.lists.length) throw new Error(`В «${name}» нет меток. Напишите в нужных местах {{заказчик}}, {{сумма}} и так далее`);
    return out;
  }
  const b = /\.xlsx$/i.test(name) ? await blanksOf(bytes, name) : { fields: [], tables: [] };
  if (b.fields.length) {
    for (const f of b.fields) f.hand ? out.hand.push(f.name) : add(f.name, f.kind, f.options);
    b.tables.forEach((t, i) => out.lists.push({ name: b.tables.length > 1 ? `позиции ${i + 1}` : "позиции", fields: t.columns.filter((c) => !isOrdinal(c)).map((c) => field(c)) }));
    return out;
  }
  // Полей с подписями нет, есть шапка: это реестр, одна запись это одна строка
  const head = b.tables[0]?.columns ?? (await tableOf(bytes, { name })).head;
  head.filter((h) => h && !isOrdinal(h)).forEach((h) => add(h));
  if (!out.fields.length) throw new Error(`В «${name}» не нашёл ни пустых полей, ни шапки таблицы`);
  out.register = true;
  return out;
}

// ---------- выписать значения ----------
export const PAIR = ["поле", "значение"].map((name) => ({ name, kind: "текст", options: [], empty: true, max: null, role: "" }));
const BROKEN = [["инн", /ИНН\D{0,12}(\d[\d ]{6,14}\d)/gi], ["огрн", /ОГРН\D{0,14}(\d[\d ]{9,18}\d)/gi], ["снилс", /СНИЛС\D{0,12}(\d[\d -]{7,14}\d)/gi]];
const FEW = 8; // столько полей маленькая модель держит за один раз
const listName = (l, i, f) => `${l} ${i}, ${f}`;
// Поля названы прямо в строке: вид, если он не сказан, виден по имени
export const namedFields = (fields) => ({ fields: fields.map((f) => (f.kind === "текст" ? field(f.name) : { ...f, empty: true })), lists: [], spelled: [], hand: [] });
export async function readFields(file, ask, { source, notes, errors, seen }) {
  const want = file.fields ? file : await fieldsOf(file);
  const rows = [];
  const got = {};
  const about = `Выпиши из материала значения${file.name ? ` для бланка «${file.name.replace(/\.\w+$/, "")}»` : ""}. Пиши так, как в материале, ничего не придумывай. Чего в материале нет, оставь пустым.`;
  const step = Math.ceil(want.fields.length / Math.ceil(want.fields.length / FEW)); // поровну, а не восемь и одно
  for (let i = 0; i < want.fields.length; i += step) {
    const fields = want.fields.slice(i, i + step);
    Object.assign(got, await ask({ fields, many: false, errors: [] }, `## Задача\n${about}`));
  }
  const lists = {};
  for (const l of want.lists) {
    const a = await ask({ fields: l.fields, many: true, most: 40, errors: [] }, `## Задача\nВыпиши из материала все «${l.name}», каждую строку отдельно. ${about.split(". ").slice(1).join(". ")}`);
    lists[l.name] = (a?.записи ?? []).filter((r) => l.fields.some((f) => r[f.name]?.trim()));
  }
  finish(want, got, lists, notes, errors, source);
  for (const [kind, re] of BROKEN) {
    const f = want.fields.find((x) => x.kind === kind && !got[x.name]?.trim());
    const bad = f && [...source.matchAll(re)].map((m) => m[1].trim()).find((n) => !CHECKS[kind].check(n).ok);
    if (bad) errors.push(`«${f.name}»: в материале написано ${bad}, номер не сходится. ${CHECKS[kind].check(bad).why}`);
  }
  for (const f of want.fields) {
    const v = got[f.name]?.trim() ?? "";
    if (v && f.kind === "текст" && !seen(v, source)) notes.push(`«${f.name}»: «${v.slice(0, 60)}» в материале сказано иначе, проверьте`);
    rows.push({ поле: f.name, значение: v });
  }
  for (const l of want.lists) lists[l.name].forEach((r, i) => l.fields.forEach((f) => rows.push({ поле: listName(l.name, i + 1, f.name), значение: r[f.name] ?? "" })));
  return rows;
}

// Что можно посчитать, считает код. Что не сходится, говорит человеку и сам не чинит.
const one = (fields, re, not = /^$/) => {
  const all = fields.filter((f) => f.kind === "деньги" && re.test(low(f.name)) && !not.test(low(f.name)));
  return all.length === 1 ? all[0].name : null;
};
const TOTAL = /итого|всего|к оплате|общая сумма|^сумма$|сумма (с|включая) ндс|сумма (договора|счета|заказа)/;
const NOTVAT = /без ндс|(^|\W)ндс|прописью/;
// «6 600,00 рублей, в том числе НДС 1 100»: сумма перед этими словами уже с налогом
const INSIDE = /(\d[\d\s]*(?:[.,]\d{1,2})?)\s*(?:₽|р\p{L}*\.?)?[\s,(]*(?:в\s+том\s+числе|в\s+т\.?\s*ч\.?|включая|с\s+учетом|с)\s+НДС/giu;
function finish(want, got, lists, notes, errors, source) {
  const sums = [];
  for (const l of want.lists) {
    const [n, price, sum] = [l.fields.find((f) => f.kind === "число")?.name, one(l.fields, /цена|стоимость|тариф/), one(l.fields, /сумм|итого|всего/)];
    for (const [i, r] of lists[l.name].entries()) {
      const p = price && cents(r[price]);
      const k = n && Number(String(r[n] ?? "").replace(/\s/g, "").replace(",", "."));
      if (!sum || !p || !k) continue;
      const made = Math.round(p * k);
      // Сумма, равная цене при количестве больше одного, это цена, списанная второй раз
      if (!r[sum]?.trim() || (k > 1 && cents(r[sum]) === p)) {
        r[sum] = plainRub(made);
        notes.push(`${l.name} ${i + 1}: сумму посчитал код`);
      } else if (cents(r[sum]) !== made) errors.push(`${l.name} ${i + 1}: ${r[n]} × ${r[price]} это ${plainRub(made)}, а написано ${r[sum]}`);
    }
    if (sum && lists[l.name].length) sums.push(lists[l.name].map((r) => cents(r[sum])));
  }
  const total = one(want.fields, TOTAL, NOTVAT);
  if (sums.length === 1 && total && sums[0].every((x) => x !== null)) {
    const made = sums[0].reduce((a, b) => a + b, 0);
    // Итог, равный одной из строк, модель списала с этой строки
    if (!got[total]?.trim() || (sums[0].length > 1 && cents(got[total]) !== made && sums[0].includes(cents(got[total])))) {
      got[total] = plainRub(made);
      notes.push(`«${total}» сложил код по строкам`);
    } else if (cents(got[total]) !== made) {
      const tax = one(want.fields, /(^|\W)ндс(\W|$)/, /без ндс|с ндс/);
      if (!(tax && cents(got[total]) === made + (cents(got[tax]) ?? 0))) errors.push(`«${total}»: строки в сумме дают ${plainRub(made)}, а написано ${got[total]}`);
    }
  }
  const [net, tax] = [one(want.fields, /без ндс/), one(want.fields, /(^|\W)ндс(\W|$)/, /без ндс|с ндс|ставк/)];
  // «6 600, в том числе НДС 1 100»: одно и то же число попало и в «с НДС», и в «без НДС». Какое верное, видно по ставке
  // То же, если модель записала его только в «без НДС», а налог прибавила сама
  if (net && tax && total && cents(got[tax]) > 0 && got[net]?.trim()) {
    const [n, t, all] = [cents(got[net]), cents(got[tax]), got[total]?.trim() ? cents(got[total]) : null];
    const sums = [...source.matchAll(/\d[\d\s]*(?:[.,]\d{1,2})?/g)].map((m) => cents(m[0].trim()));
    if (all === null || all === n || !sums.includes(all)) {
      const fits = (base) => RATES.some((x) => Math.abs(vatOf(base, x.rate) - t) <= 1);
      const [a, b] = [fits(n - t), fits(n)];
      const inside = a !== b ? a : [...source.replaceAll("ё", "е").matchAll(INSIDE)].some((m) => cents(m[1].trim()) === n);
      if (inside) [got[net], got[total]] = ["", plainRub(n)];
      else if (all === n && b) got[total] = "";
    }
  }
  if (tax && [net, tax, total].filter((x) => x && got[x]?.trim()).length > 1) {
    const v = vat({ net: got[net], vat: got[tax], total: got[total] });
    if (!v.ok) errors.push(`НДС: ${v.why}`);
    else {
      for (const [x, k] of [[net, "net"], [tax, "vat"], [total, "total"]]) if (x && !got[x]?.trim() && v.value[k] !== null) got[x] = plainRub(v.value[k]);
      if (v.note) notes.push(`НДС: ${v.note}`);
    }
  }
}

// ---------- заполнить ----------
const near = (names, spelled) => {
  // «сумма прописью» берётся из «сумма», иначе из итога
  const stem = low(spelled).replace(/\s*\(?прописью\)?/, "").trim();
  return names.find((n) => stem && low(n) === stem) ?? names.find((n) => TOTAL.test(low(n)) && !NOTVAT.test(low(n)));
};
export async function fillFile(file, rows) {
  const want = await fieldsOf(file);
  // Обычная строка таблицы: колонка это поле
  if (rows.length && !("поле" in rows[0])) rows = Object.entries(rows[0]).map(([поле, значение]) => ({ поле, значение }));
  const all = new Map(rows.map((r) => [low(r.поле), String(r.значение ?? "").trim()]));
  const data = {};
  for (const f of want.fields) if (all.get(low(f.name))) data[f.name] = all.get(low(f.name));
  for (const s of want.spelled) {
    const from = near(Object.keys(data), s);
    const n = from ? cents(data[from]) : null;
    if (all.get(low(s))) data[s] = all.get(low(s));
    else if (n !== null) data[s] = moneyWords(n);
  }
  const lists = {};
  for (const l of want.lists) {
    lists[l.name] = [];
    for (let i = 1; l.fields.some((f) => all.has(low(listName(l.name, i, f.name)))); i++) lists[l.name].push(Object.fromEntries(l.fields.map((f) => [f.name, all.get(low(listName(l.name, i, f.name))) ?? ""])));
  }
  const full = Object.keys(data).length;
  if (WORD.test(file.name)) {
    const r = await fillDocx(file.bytes, { ...data, ...lists });
    return { bytes: r.bytes, name: file.name.replace(/\.\w+$/, `.${r.ext}`), full, missing: r.missing, notes: r.doubts.map((d) => [d.где, d.что].filter(Boolean).join(": ")) };
  }
  if (want.register) throw new Error(`«${file.name}» это реестр, а не бланк. Чтобы дописать строку: Добавь «поля» в [[${file.name}]]`);
  const r = await fillBlank(file.bytes, data, { rows: Object.values(lists)[0] ?? [], name: file.name });
  return { bytes: r.bytes, name: file.name, full, missing: [...r.left.map((x) => x.name ?? x), ...r.missed.map((x) => `${x.field} (${x.why})`)].filter((x) => !want.hand.includes(x)), notes: r.notes };
}

// ---------- реестр ----------
// Значение «поле | значение» это одна строка реестра, обычная таблица это строка на каждую запись.
export const recordsOf = (v) => (v.columns?.length === 2 && v.columns[0].name === PAIR[0].name && v.columns[1].name === PAIR[1].name ? [Object.fromEntries(v.rows.map((r) => [r.поле, r.значение]).filter(([, x]) => x?.trim()))] : v.rows ?? []);
export async function addRows(file, records, key) {
  let { bytes } = file;
  const said = [];
  const doubts = [];
  let added = 0;
  for (const r of records) {
    // Ключ не назван: повтором считаем строку, где совпало всё
    const keys = key?.length ? key : Object.keys(r);
    const res = await appendRow(bytes, r, { key: keys, name: file.name });
    bytes = res.bytes;
    if (res.added) {
      added++;
      said.push(`добавлена строка ${res.row}`);
    } else {
      said.push(`такая строка уже есть, номер ${res.duplicate.row}`);
      if (res.duplicate.differ.length) doubts.push(`в реестре строка ${res.duplicate.row} с тем же номером, но другая: ${res.duplicate.differ.map((d) => `${d.field} было ${d.was}, стало ${d.now}`).join("; ")}`);
    }
    said.push(...res.notes);
  }
  return { bytes, added, said, doubts };
}

// ---------- сверка ----------
const mdTable = (text) => {
  const [head, ...rows] = tableRows(text, true);
  return head?.length > 1 && rows.length ? rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""]))) : null;
};
export async function compareTables(a, b, key, names) {
  const side = (x) => x.rows ?? (x.bytes ? x.bytes : mdTable(x.text) ?? { text: x.text, name: x.name });
  const m = await match(side(a), side(b), { key: key.length > 1 ? key : key[0], names });
  const [head, ...rows] = matchRows(m);
  const title = head.map((h) => h.replace(/^Ключ$/, key.join(", ")).replace(/^А$/, names[0]).replace(/^Б$/, names[1]).replace(/ А$/, `, ${names[0]}`).replace(/ Б$/, `, ${names[1]}`));
  const say = (v) => String(v).replace(/ в А$/, ` в «${names[0]}»`).replace(/ в Б$/, ` в «${names[1]}»`);
  const named = [a, b].reduce((t, x, i) => (x.name ? t.replaceAll(`«${x.name}»`, `«${names[i]}»`) : t), m.say);
  return { m, say: named, columns: title, rows: rows.map((r) => Object.fromEntries(title.map((h, i) => [h, i === 1 ? say(r[i]) : String(r[i] ?? "").replace(".", ",")]))) };
}

// Процесс перевели на другой файл. Если колонки, по которой искали повтор, там нет, берём похожую на номер.
export async function keyFor(file, key) {
  const names = (await fieldsOf(file)).fields.map((f) => f.name);
  const has = (k) => names.find((n) => low(n) === low(k));
  if (key.length && key.every(has)) return key.map(has);
  const own = names.find((n) => /номер|№|(^|\s)код(\s|$)|артикул/.test(low(n)) && !/телефон|инн/.test(low(n)));
  return own ? [own] : [];
}
