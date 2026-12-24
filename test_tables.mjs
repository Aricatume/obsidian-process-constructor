// node --test test_tables.mjs. Все данные выдуманные.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { appendRow } from "./src/register.mjs";
import { blanksOf, fillBlank } from "./src/blank.mjs";
import { match, matchRows, near, tableOf } from "./src/match.mjs";
import { delimiterOf, encode, parseCsv } from "./src/csv.mjs";
import { drag, moveFormula } from "./src/insert.mjs";
import { dateOf, keyPart, numberOf, sameValue } from "./src/values.mjs";
import { makeBook, patchBook, readBook, unzip, zip } from "./src/xlsx.mjs";

const file = (n) => new Uint8Array(readFileSync(new URL(`./test/таблицы/${n}`, import.meta.url)));
const cells = async (bytes, i = 0) => (await readBook(bytes)).sheets[i].cells;
const val = (m, a) => m.get(a)?.v ?? null;
const cp = (s, e = "windows-1251") => encode(s, e).bytes;
const un = (b, e = "windows-1251") => new TextDecoder(e).decode(b);
const fails = (p, code) => assert.rejects(p, (e) => (assert.equal(e.code, code, e.message), true));

test("числа и даты", () => {
  assert.deepEqual(["120 500,00 ₽", "1,234.56", "1.234.567", "(300)", "20%", "-5", "1 200", "1.5"].map(numberOf), [120500, 1234.56, 1234567, -300, 0.2, -5, 1200, 1.5]);
  assert.deepEqual(["", "12.01.2026", "А-12", "1 2 3", "12 34"].map(numberOf), [null, null, null, null, null]);
  assert.deepEqual(["23.12.2026", "3/1/26", "2026-12-23", "«5» мая 2026 г.", "31.02.2026", "23.12.2026 10:30"].map(dateOf), ["2026-12-23", "2026-01-03", "2026-12-23", "2026-05-05", null, "2026-12-23T10:30"]);
});
test("одно и то же: номера, даты, организации", () => {
  assert.equal(keyPart("№ 0045"), keyPart(45));
  assert.equal(keyPart("А-12"), keyPart("A-12"));
  assert.ok(sameValue("ООО «Ромашка»", "Ромашка, ООО"));
  assert.ok(sameValue("Общество с ограниченной ответственностью \"Ромашка\"", "ООО Ромашка"));
  assert.ok(!sameValue("ООО Ромашка", "ИП Ромашка"));
  assert.ok(sameValue("1 220,00", 1220) && !sameValue(1220, 1220.01));
});

// ---------- реестр ----------
const bill = { "Номер счета": "СЧ-102", "Дата счёта": "23.12.2026", "Поставщик": "ООО Луна", "ИНН": "0707070707", "Сумма без НДС": "1 200,50 ₽", "НДС": 264.11, "Итого": 1464.61 };
const byBill = { key: ["ИНН", "Номер счета"] };
test("строка встаёт перед «Итого», формулы и ссылки едут следом", async () => {
  const src = file("реестр с итогом.xlsx");
  const copy = src.slice();
  const r = await appendRow(src, bill, byBill);
  assert.deepEqual([r.added, r.row, r.notes], [true, 7, []]);
  assert.deepEqual(src, copy);
  const m = await cells(r.bytes);
  assert.deepEqual(["A7", "B7", "C7", "E7", "F7"].map((a) => val(m, a)), [4, 46379, "СЧ-102", "0707070707", 1200.5]);
  assert.equal(m.get("H7").f, "F7+G7");
  assert.equal(m.get("I4").f, "H4/SUM($H$4:$H$7)");
  assert.equal(m.get("H8").f, "SUM(H4:H7)");
  assert.equal(m.get("B7").fmt, "dd.mm.yyyy");
  assert.equal(m.get("F7").s, m.get("F6").s);
  assert.ok(Math.abs(val(m, "H8") - 5673.11) < 1e-6);
  const s = await cells(r.bytes, 1);
  assert.deepEqual([s.get("B1").f, s.get("B2").f, s.get("B3").f], ["SUM('Реестр оплат'!H4:H7)", "'Реестр оплат'!H8", "SUM(H4:H6)"]);
  const files = await unzip(r.bytes);
  const all = [...files].map(([, b]) => un(b, "utf-8")).join("\n");
  for (const x of ["'Реестр оплат'!$H$4:$H$7</", 'sqref="F4:F7"', 'autoFilter ref="A3:I7"', 'mergeCell ref="B11:D11"', 'ref="D10"']) assert.ok(all.includes(x), x);
});
test("повтор по ключу не пишется, расхождения названы", async () => {
  const src = file("реестр с итогом.xlsx");
  const r = await appendRow(src, { ...bill, "ИНН": 501234567, "Номер счета": "№ 045", "НДС": 10 }, byBill);
  assert.deepEqual([r.added, r.duplicate.row, r.bytes === src], [false, 5, true]);
  assert.deepEqual(r.duplicate.differ.find((d) => d.field === "НДС"), { field: "НДС", was: "0", now: "10" });
  const one = await appendRow(src, bill, byBill);
  assert.equal((await appendRow(one.bytes, bill, byBill)).added, false);
});
test("десять строк подряд, итог сходится", async () => {
  let b = file("реестр с итогом.xlsx");
  for (let i = 0; i < 10; i++) b = (await appendRow(b, { ...bill, "Номер счета": `Х-${i}`, "Сумма без НДС": 100, "НДС": 20, "Итого": 120 }, byBill)).bytes;
  const m = await cells(b);
  assert.equal(m.get("H17").f, "SUM(H4:H16)");
  assert.ok(Math.abs(val(m, "H17") - (4208.5 + 1200)) < 1e-6);
  assert.equal(val(m, "A16"), 13);
});
test("сумма по формуле не сошлась с документом, лишнее поле: сказано вслух", async () => {
  const r = await appendRow(file("реестр с итогом.xlsx"), { ...bill, "Итого": 1500, "Валюта": "руб" }, byBill);
  assert.equal(r.notes.length, 2);
  assert.deepEqual(r.skipped, ["Валюта"]);
});
test("умная таблица растёт, ИНН остаётся числом как у соседей", async () => {
  const r = await appendRow(file("умная таблица.xlsx"), { "Номер": "Д-3", "Дата": "2026-03-04", "ИНН": "7700000001", "Цена": "10,5", "Количество": 4 }, { key: "Номер" });
  const m = await cells(r.bytes);
  assert.deepEqual([val(m, "D4"), m.get("G4").f, val(m, "G4")], [7700000001, "E4*F4", 42]);
  assert.match(un([...(await unzip(r.bytes))].find(([p]) => /tables\//.test(p))[1], "utf-8"), /ref="A1:G4"/);
});
test("готовая пустая строка заполняется на месте, двухэтажная шапка", async () => {
  const f = file("журнал с пустыми строками.xlsx");
  const r = await appendRow(f, { "Входящее письмо Номер": "вх-2", "Сумма": 700, "Дата": "01.01.2026" }, { key: "Входящее письмо Номер" });
  assert.equal(r.row, 4);
  assert.match(r.notes[0], /«Дата» не записано/);
  const m = await cells(r.bytes);
  assert.deepEqual([val(m, "A4"), val(m, "B4"), m.get("E13").f, val(m, "E13"), val(m, "I2")], [2, "вх-2", "SUM(E3:E12)", 1200, 90]);
});
test("в пустой реестр: дата датой, ИНН текстом, «=1+1» не формула", async () => {
  const r = await appendRow(file("только шапка.xlsx"), { "Дата": "05.12.2026", "Поставщик": "=1+1", "ИНН": "7700000001", "Сумма": "10,5" }, { key: "ИНН" });
  const m = await cells(r.bytes);
  assert.deepEqual([val(m, "A2"), val(m, "B2"), m.get("B2").fmt, val(m, "C2"), m.get("C2").f, val(m, "D2"), val(m, "E2")], [1, 46361, "dd.mm.yyyy", "=1+1", undefined, "7700000001", 10.5]);
});
test("общие формулы и умные ссылки", async () => {
  const b = await makeBook([{ name: "Л", rows: [["Код", "Сумма", "С налогом"], ["а", 1, 2], ["б", 2, 4], ["в", 3, 6], ["Итого", { v: 6, f: "SUM(B2:B4)" }, { v: 12, f: "SUM(C2:C4)" }]] }]);
  const files = await unzip(b);
  const p = "xl/worksheets/sheet1.xml";
  let x = un(files.get(p), "utf-8");
  for (const [a, f] of [["C2", '<f t="shared" ref="C2:C4" si="0">B2*2</f>'], ["C3", '<f t="shared" si="0"/>'], ["C4", '<f t="shared" si="0"/>']]) x = x.replace(new RegExp(`(<c r="${a}"[^>]*>)`), `$1${f}`);
  files.set(p, new TextEncoder().encode(x));
  const m = await cells((await appendRow(await zip(files), { "Код": "г", "Сумма": 10 }, { key: "Код" })).bytes);
  assert.deepEqual([m.get("C5").f, val(m, "C5"), m.get("C6").f, val(m, "C6"), m.get("C4").from.f], ["B5*2", 20, "SUM(C2:C5)", 32, "B2*2"]);
  assert.equal(drag('Т1[[#This Row],[A1]]*B2&"B2"', 1), 'Т1[[#This Row],[A1]]*B3&"B2"');
  const at = { sheet: "Л", n: 5, push: true, first: 2, last: 4, c1: 1, c2: 3 };
  assert.equal(moveFormula("SUM(B2:B4)+B5+$B$9+Другой!B9+SUM(B:B)+LOG10(B9)+Лист_B9", at, { here: true }), "SUM(B2:B5)+B6+$B$10+Другой!B9+SUM(B:B)+LOG10(B10)+Лист_B9");
});
test("понятные отказы", async () => {
  await fails(appendRow(file("реестр с итогом.xlsx"), { ...bill, "ИНН": "" }, byBill), "ключ пуст");
  await fails(appendRow(file("реестр с итогом.xlsx"), { "Цвет": "синий" }), "шапка");
  await fails(appendRow(file("реестр с итогом.xlsx"), { ...bill, "УИН": 1 }, { key: "УИН" }), "ключ не найден");
  await fails(appendRow(file("реестр с итогом.xlsx"), bill, { sheet: "Нет" }), "лист");
  await assert.rejects(appendRow(Uint8Array.of(0xd0, 0xcf, 1, 2), bill), /старый \.xls/);
});

// ---------- csv ----------
const CSV = 'Дата;Номер;Поставщик;Сумма\r\n01.12.26;СЧ-1;"ООО ""Ромашка""";1 000,50\r\n02.12.26;СЧ-2;ИП Котов;200,00\r\nИтого;;;1 200,50\r\n';
test("csv: кодировка и старые строки байт в байт, вид чисел и дат как у соседей", async () => {
  for (const e of ["windows-1251", "utf-8", "utf-16le", "ibm866"]) {
    const src = cp(CSV, e);
    const r = await appendRow(src, { "Номер": "СЧ-3", "Дата": "2026-12-23", "Поставщик": "АО; Вектор", "Сумма": 1234.5 }, { key: "Номер", decode: (b) => ({ text: un(b, e), encoding: e }) });
    assert.equal(un(r.bytes, e), CSV.replace("Итого", '23.12.26;СЧ-3;"АО; Вектор";1 234,50\r\nИтого'), e);
    const again = await appendRow(r.bytes, { "Номер": "сч-3" }, { key: "Номер", decode: (b) => ({ text: un(b, e), encoding: e }) });
    assert.equal(again.duplicate.row, 4);
  }
});
test("csv: BOM, нет переноса в конце, перенос строки в кавычках, формула в тексте", async () => {
  const src = Uint8Array.of(0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Код,Имя\n1,"два\nслова"'));
  const r = await appendRow(src, { "Код": 2, "Имя": "=HYPERLINK(1)" }, { key: "Код" });
  assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(r.bytes), '\ufeffКод,Имя\n1,"два\nслова"\n2,"\'=HYPERLINK(1)"');
});
test("csv: знаки, которых нет в кодировке, и файл, прочитанный с ошибками", async () => {
  const o = { key: "Номер" };
  const r = await appendRow(cp(CSV), { "Номер": "9", "Поставщик": "Łódź − 5₽" }, o);
  assert.match(un(r.bytes), /;\?\?d\? - 5руб\.;/);
  assert.match(r.notes[0], /нет знаков/);
  // Байт, который не прочитался, сдвинул бы место вставки: лучше отказ, чем испорченный файл
  const torn = Uint8Array.of(...new TextEncoder().encode("Номер;Имя\n1;a"), 0xff, ...new TextEncoder().encode("\n"));
  await fails(appendRow(torn, { "Номер": "9" }, { ...o, decode: (b) => ({ text: new TextDecoder().decode(b), encoding: "utf-8" }) }), "кодировка");
});
test("разделитель", () => {
  assert.equal(delimiterOf("а;б\n1,5;2\n2,5;3"), ";");
  assert.equal(delimiterOf("а\tб\n1\t2"), "\t");
  assert.equal(delimiterOf("a,b,c\n1,2,3\n4,5,6"), ",");
  assert.equal(delimiterOf("sep=|\nа|б"), "|");
  assert.equal(delimiterOf("Отчёт за декабрь\n\nа;б;в\n1;2;3\n4;5;6"), ";");
  assert.equal(delimiterOf("Привет, это письмо.\nЗавтра, как договорились, встреча.\nПока, до связи."), null);
  assert.equal(delimiterOf("СекцияДокумент=Платежное поручение\nНомер=1\nСумма=10.00"), null);
  assert.deepEqual(parseCsv('"а;""б""";"Ромашка" ООО;\n', ";")[0].cells, ['а;"б"', '"Ромашка" ООО', ""]);
});

// ---------- бланки ----------
test("бланк: поля найдены и названы", async () => {
  const b = await blanksOf(file("бланк заявки.xlsx"));
  const names = b.fields.map((f) => f.name);
  for (const n of ["Заказчик, ИНН", "Поставщик, ИНН", "Телефон", "Комментарий", "номер договора", "Директор, ФИО"]) assert.ok(names.includes(n), n);
  const by = (n) => b.fields.find((f) => f.name === n);
  assert.deepEqual(by("Способ доставки").options, ["Самовывоз", "Курьер"]);
  assert.equal(by("Дата поставки").kind, "дата");
  assert.ok(by("Директор, подпись").hand);
  assert.deepEqual([b.tables[0].row, b.tables[0].free, b.tables[0].columns.length], [17, 2, 5]);
});
test("бланк: заполнение, позиций больше, чем строк", async () => {
  const row = (n, k, p) => ({ "Наименование товара": n, "Кол-во": k, "Цена": p });
  const r = await fillBlank(file("бланк заявки.xlsx"), { "Заказчик ИНН": "0701234567", "ИНН": 1, "Дата поставки": "25.12.2026", "Способ доставки": "самолёт", "Комментарий": "Звонить", "Номер договора": "15", "от": "23.12.2026", "Директор, подпись": "x", "A3": "взлом" }, { rows: [row("Стол", 2, "1 500,50"), row("Стул", 4, 700), row("Лампа", 1, 300)] });
  const m = await cells(r.bytes);
  assert.deepEqual([val(m, "B5"), val(m, "B12"), val(m, "B14"), val(m, "A3")], ["0701234567", 46381, "Звонить", "Заказчик"]);
  assert.equal(val(m, "A1"), "ЗАЯВКА НА ПОСТАВКУ № ____ от «23» декабря 2026 г.");
  assert.equal(val(m, "A15"), "Договор 15 от {{дата договора}}");
  assert.deepEqual([m.get("E21").f, val(m, "E21"), m.get("E20").f], ["SUM(E18:E20)", 6101, "C20*D20"]);
  assert.deepEqual(r.missed.map((x) => x.field).sort(), ["A3", "Директор, подпись", "ИНН", "Способ доставки"].sort());
  assert.ok(r.left.includes("Поставщик, ИНН") && !r.left.includes("Директор, подпись"));
});
test("анкета под защитой: только открытые поля, ИНН по клеткам", async () => {
  const f = file("анкета под защитой.xlsx");
  assert.deepEqual((await blanksOf(f)).fields.map((x) => x.name), ["Фамилия", "ИНН"]);
  const m = await cells((await fillBlank(f, { "Фамилия": "Котов", "ИНН": "7701234567" })).bytes);
  assert.equal([..."BCDEFGHIJK"].map((c) => val(m, `${c}4`)).join(""), "7701234567");
  assert.equal((await fillBlank(f, { "ИНН": "770123456789" })).missed.length, 1);
});
test("начатый журнал и реестр с данными не принимаются за бланк с полями", async () => {
  const j = await blanksOf(file("журнал с пустыми строками.xlsx"));
  assert.deepEqual([j.fields.length, j.tables.length, j.tables[0].free], [0, 1, 9]);
  assert.equal((await blanksOf(file("реестр с итогом.xlsx"))).fields.length, 0);
});
test("patchBook пишет и в ячейку, которой в файле не было", async () => {
  const b = await readBook(file("только шапка.xlsx"));
  const m = await cells(await patchBook(b, new Map([[b.sheets[0].name, new Map([["C5", 7], ["A3", "а"], ["G1", true], ["B3", null]])]])));
  assert.deepEqual([val(m, "C5"), val(m, "A3"), val(m, "G1"), val(m, "A1")], [7, "а", true, "№"]);
});

// ---------- сверка ----------
const OUR = [{ "Номер": "1", "Сумма": 100, "Дата": "2026-12-01" }, { "Номер": "2", "Сумма": 200, "Дата": "2026-12-02" }, { "Номер": "30012", "Сумма": 300, "Дата": "2026-12-03" }, { "Номер": "4", "Сумма": 5 }, { "Номер": "4", "Сумма": 6 }, { "Номер": "", "Сумма": 9 }];
const THEIR = [{ "№ док": "0001", "Итого, руб.": "100,00", "Дата": "01.12.2026" }, { "№ док": 2, "Итого, руб.": 210.1, "Дата": "02.12.2026" }, { "№ док": "30021", "Итого, руб.": 300, "Дата": "03.12.2026" }, { "№ док": 4, "Итого, руб.": 6 }];
test("сверка: разные названия колонок, повтор ключа, похожие", async () => {
  const m = await match(OUR, THEIR, { key: { a: "Номер", b: "№ док" }, fields: { "Сумма": "Итого, руб.", "Дата": "Дата" } });
  assert.deepEqual(m.same.map((x) => x.key), ["1", "4"]);
  assert.deepEqual(m.differ.map((x) => [x.key, x.diffs[0].field, x.diffs[0].delta]), [["2", "Сумма", 10.1]]);
  assert.deepEqual([m.onlyA.map((x) => x.key), m.onlyB.map((x) => x.key)], [["30 012".replace(" ", ""), "4"], ["30021"]]);
  assert.deepEqual([m.repeats.length, m.noKey.a.length, m.maybe.length], [1, 1, 1]);
  assert.equal(matchRows(m).length, 1 + 1 + 2 + 1);
});
test("сверка: книга с итогом против csv", async () => {
  const text = "Выгрузка;;;\nНомер счёта;Поставщик;Итого;Дата счёта\nСЧ-101;Ромашка, ООО;1 220,00;01.12.2026\n№45;ИП Петров П. П.;2 500,00;03.12.2026\nИтого;;3720;\n";
  const m = await match(file("реестр с итогом.xlsx"), { text, name: "выгрузка.csv" }, { key: "Номер счёта" });
  assert.deepEqual([m.same.length, m.differ.length, m.onlyA.length, m.onlyB.length], [1, 1, 1, 0]);
  assert.equal(m.differ[0].diffs[0].delta, -0.5);
  await fails(match(OUR, OUR, { key: "Цвет" }), "шапка");
});
test("таблица/1 из процесса PDF", async () => {
  const t = await tableOf({ "форма": "таблица/1", "листы": [{ "имя": "Л", "ячейки": { A1: { "вид": "текст", "значение": "Код" }, B1: { "вид": "текст", "значение": "Дата" }, A2: { "вид": "текст", "значение": "а" }, B2: { "вид": "дата", "значение": "2026-12-01" } } }] });
  assert.deepEqual(t.rows, [{ row: 2, v: { "Код": "а", "Дата": "2026-12-01" } }]);
  assert.ok(near("7701", "7071") && near("770", "7701") && !near("7701", "7788"));
});
