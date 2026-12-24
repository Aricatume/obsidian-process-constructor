// node --test test_docx.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readDocx, fillDocx, marksOf } from "./src/docx.mjs";
import { unzip, zip } from "./src/xlsx.mjs";

const file = (n) => new Uint8Array(readFileSync(new URL(`./test/документы/${n}`, import.meta.url)));
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const T = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
// Самый маленький документ с заданным телом
const mini = (body, { type = T, parts = {}, rels = "" } = {}) => zip(new Map(Object.entries({
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${type}"/></Types>`,
  "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/document.xml": `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:mc="mc" xmlns:v="v" xmlns:w14="w14"><w:body>${body}</w:body></w:document>`,
  "word/_rels/document.xml.rels": `<Relationships>${rels}</Relationships>`, ...parts,
})));
const p = (...runs) => `<w:p>${runs.map((t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`).join("")}</w:p>`;
const row = (...cells) => `<w:tr>${cells.map((c) => `<w:tc>${c.startsWith("<") ? c : p(c)}</w:tc>`).join("")}</w:tr>`;
const fill = async (body, data, opts) => {
  const out = await fillDocx(await mini(body), data, opts);
  return { ...out, xml: new TextDecoder().decode((await unzip(out.bytes)).get("word/document.xml")), text: await readDocx(out.bytes).then((r) => r.text.trim(), () => "") };
};
const at = (r, s) => r.where[r.text.split("\n").findIndex((l) => l.includes(s))];

test("договор: номера пунктов Word, адреса, таблица, реквизиты по сторонам", async () => {
  const r = await readDocx(file("договор.docx"));
  assert.equal(r.where.length, r.text.split("\n").length - 1);
  assert.match(r.text, /^## 2\. Цена и порядок оплаты$/m);
  assert.match(r.text, /^2\.1\. Цена услуг 120 000 рублей за месяц\.$/m);
  assert.equal(at(r, "2.1. Цена"), "п. 2.1, абзац 8");
  assert.equal(at(r, "б) мытьё рам"), "п. 1.2, б), абзац 6");
  assert.match(r.text, /\| Работа \| Цена, руб\. \/ без НДС \| Цена, руб\. \/ с НДС \| Этаж \|\n\|---\|---\|---\|---\|\n\| Окна \\\| фасад \| 100 \| 120 \| 1 \|\n\| Окна \\\| фасад \| 200/);
  assert.equal(at(r, "| Двери"), "таблица 2, строка 5");
  assert.match(r.text, /☒ да ☐ нет/);
  const [a, b, c, d] = ["Заказчик\n", "ООО «Рыжий Лис»", "Исполнитель\n", "ООО «Синий Кит»\n"].map((s) => r.text.lastIndexOf(s));
  assert.ok(a < b && b < c && c < d);
  assert.doesNotMatch(r.text, /Страница 1|Секретная|за год/);
  assert.deepEqual(r.doubts.filter((x) => x.важно).map((x) => x.что.split(" ").slice(0, 6).join(" ")), ["в документе есть непринятые правки. Прочитан", "в документе есть скрытый текст (18"]);
});

test("бланк: разорванные метки, строки таблицы, список, колонтитул, пропуски", async () => {
  const src = file("бланк счёта.docx");
  const keep = src.slice();
  assert.deepEqual((await marksOf(src)).filter((m) => m.list).map((m) => `${m.list}/${m.field}`), ["товары/№", "товары/название", "товары/кол-во", "товары/цена", "товары/сумма"]);
  const r = await fillDocx(src, {
    номер: "42", "дата счета": "3 марта 2027 г.", ЗАКАЗЧИК: "ООО «Лис & Ко» <север>", адрес: "г. Приозёрск,\nул. Лесная, 1",
    товары: [{ название: "Окна", "кол-во": 2, цена: "10,00", сумма: "20,00" }, { название: "Двери", "кол-во": 1.5, цена: "10,00", сумма: "15,00" }],
    итого: "35,00", сумма_прописью: "Тридцать пять рублей 00 копеек", условия: ["первое", "второе"], доставка: true, скидка: "", подписант: "Лисова", ИНН: "1",
  });
  assert.deepEqual(src, keep);
  assert.deepEqual([r.missing, r.unused, r.doubts, r.ext], [["скидка", "менеджер"], ["ИНН"], [], "docx"]);
  const { text } = await readDocx(r.bytes);
  for (const s of ["СЧЁТ № 42 от 3 марта 2027 г.", "ООО «Лис & Ко» <север>", "г. Приозёрск,\nул. Лесная, 1", "| 1 | Окна | 2 | 10,00 | 20,00 |\n| 2 | Двери | 1,5 |", "| Итого |  |  |  | 35,00 |", "- первое\n- второе", "нужна: ☒. Скидка: {{скидка}}", "Счёт № 42, менеджер {{менеджер}}"]) assert.ok(text.includes(s), s);
  // всё, кроме частей с метками, прежнее до байта
  const [was, now] = [await unzip(src), await unzip(r.bytes)];
  assert.deepEqual([...now.keys()], [...was.keys()]);
  assert.deepEqual([...was].filter(([k, v]) => Buffer.compare(v, now.get(k))).map(([k]) => k).sort(), ["word/document.xml", "word/footer1.xml"]);
  // цвет и жирность имени поля достались значению
  const xml = new TextDecoder().decode(now.get("word/document.xml"));
  assert.match(xml, /B02020"\/><\/w:rPr><w:t[^>]*>ООО «Лис &amp; Ко» &lt;север&gt;/);
  assert.doesNotMatch(xml, /showingPlcHdr|dataBinding/);
});

test("без меток документ возвращается прежним", async () => {
  const src = file("договор.docx");
  const r = await fillDocx(src, {});
  const now = await unzip(r.bytes);
  for (const [k, v] of await unzip(src)) assert.equal(Buffer.compare(v, now.get(k)), 0, k);
});

test("на одну позицию уходит две строки, пустой список и дыра в строке видны", async () => {
  const table = `<w:tbl>${row("Имя", "Х")}${row("{{л.имя}}", "а")}${row("{{л.цвет}}", "б")}${row("Конец", "в")}</w:tbl>`;
  const r = await fill(table, { л: [{ имя: "И1", цвет: "Ц1" }, { имя: "И2" }] });
  assert.match(r.text, /И1 \| а \|\n\| Ц1 \| б \|\n\| И2 \| а \|\n\| \{\{л\.цвет\}\} \| б \|\n\| Конец/);
  assert.deepEqual(r.missing, ["л.цвет (строка 2)"]);
  const e = await fill(table, { л: [] });
  assert.deepEqual([e.missing, e.unused], [["л.имя", "л.цвет"], []]);
});

test("абзацы повторяются вне таблицы, у копий нет чужих закладок и номеров", async () => {
  const r = await fill(`<w:p w14:paraId="1A"><w:bookmarkStart w:id="1" w:name="б"/><w:r><w:t>{{этапы.что}}: {{этапы.срок}}</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>`, { этапы: [{ что: "а", срок: 1 }, { что: "б", срок: 2 }] });
  assert.equal(r.text, "а: 1\n\nб: 2");
  assert.equal(r.xml.match(/bookmarkStart/g).length, 1);
  assert.equal(r.xml.match(/paraId/g).length, 1);
});

test("значение не читается как метка, пустое можно заменить чертой", async () => {
  const r = await fill(p("{{а}} {{б}} {{в}}"), { а: "{{б}}", б: "$& $1" }, { blank: "____" });
  assert.equal(r.text, "{{б}} $& $1 ____");
  assert.deepEqual(r.missing, ["в"]);
});

test("ошибки в бланке названы словами", async () => {
  const a = await fill(p("Цена {{цена} руб"), { цена: 1 });
  assert.match(a.doubts[0].что, /скобки не сходятся/);
  assert.deepEqual(a.unused, ["цена"]);
  const b = await fill(p("{{товары}}"), { товары: [{ имя: "x", цена: 1 }] });
  assert.match(b.doubts[0].что, /\{\{товары\.имя\}\}, \{\{товары\.цена\}\}/);
  assert.deepEqual(b.missing, ["товары"]);
});

test("точка в обычном имени и простой список посреди фразы", async () => {
  const r = await fill(p("{{г. Москва}}; {{ул.дом}}; виды: {{виды}}"), { "г. Москва": "да", "ул.дом": 5, виды: ["а", "б"] });
  assert.equal(r.text, "да; 5; виды: а, б");
});

test("надпись заполняется в обоих вариантах, читается один раз", async () => {
  const box = (t) => `<w:pict><v:textbox><w:txbxContent>${p("{{", t, "}}")}</w:txbxContent></v:textbox></w:pict>`;
  const r = await fill(`<w:p><w:r><mc:AlternateContent><mc:Choice>${box("имя")}</mc:Choice><mc:Fallback>${box("имя")}</mc:Fallback></mc:AlternateContent></w:r><w:r><w:t>Текст</w:t></w:r></w:p>`, { имя: "Лис" });
  assert.equal(r.xml.match(/Лис/g).length, 2);
  assert.equal(r.text, "Текст\n\nЛис");
});

test("удалённая правкой метка не заполняется", async () => {
  const r = await fill(`<w:p><w:moveFrom><w:r><w:t>{{а}}</w:t></w:r></w:moveFrom><w:r><w:t>{{б}}</w:t></w:r></w:p>`, { а: "1", б: "2" });
  assert.deepEqual([r.text, r.unused], ["2", ["а"]]);
});

test("сноски читаются и заполняются", async () => {
  const b = await mini(`<w:p><w:r><w:t>Текст</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>`, { rels: `<Relationship Id="f" Type="${R}/footnotes" Target="footnotes.xml"/>`, parts: { "word/footnotes.xml": `<w:footnotes xmlns:w="${W}"><w:footnote w:id="2">${p("см. {{", "закон}}")}</w:footnote></w:footnotes>` } });
  const r = await readDocx((await fillDocx(b, { закон: "устав" })).bytes);
  assert.equal(r.text, "Текст[^1]\n\n[^1]: см. устав\n");
  assert.equal(at(r, "см. устав"), "сноска 1");
});

test("шаблон .dotx становится обычным документом", async () => {
  const r = await fillDocx(await mini(p("{{а}}"), { type: T.replace("document.main", "template.main") }), { а: "1" });
  assert.match(new TextDecoder().decode((await unzip(r.bytes)).get("[Content_Types].xml")), /wordprocessingml\.document\.main/);
});

test("приставка пространства имён может быть любой", async () => {
  const src = await unzip(await mini(p("{{", "а}}")));
  const doc = new TextDecoder().decode(src.get("word/document.xml")).replace(/<(\/?)w:/g, "<$1ns0:").replace("xmlns:w=", "xmlns:ns0=");
  const r = await fillDocx(await zip(new Map([...src, ["word/document.xml", doc]])), { а: "1\n2" });
  assert.equal((await readDocx(r.bytes)).text, "1\n2\n");
});

test("чужие форматы: понятная причина", async () => {
  await assert.rejects(readDocx(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, ...Array(600).fill(0)])), /старый \.doc/);
  await assert.rejects(readDocx(new TextEncoder().encode("{\\rtf1 привет}")), /\.rtf/);
  await assert.rejects(readDocx(new TextEncoder().encode("просто текст, который назвали docx")), /не открывается/);
  await assert.rejects(readDocx(await mini("<w:p/>")), /пустой/);
  await assert.rejects(readDocx(await mini("<w:p>")), /повреждён/);
});
