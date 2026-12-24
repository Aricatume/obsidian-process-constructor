# Собирает выдуманные документы для проверок: python3 -I test/make.py папка
# Нужны python-docx и Pillow. Готовые файлы лежат рядом, пересобирать их не обязательно.
import copy, io, sys
from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH as AL
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn
from PIL import Image, ImageDraw

out = sys.argv[1]
W = nsdecls("w")

def logo():
    im = Image.new("RGB", (240, 80), "#1f6f54")
    d = ImageDraw.Draw(im)
    d.ellipse((14, 14, 66, 66), fill="#f2c14e")
    d.rectangle((84, 34, 220, 46), fill="white")
    b = io.BytesIO(); im.save(b, "PNG"); b.seek(0)
    return b

def base():
    d = Document()
    d.styles["Normal"].font.name = "Liberation Serif"
    d.styles["Normal"].font.size = Pt(11)
    return d

def runs(p, *parts):
    """Каждый кусок отдельным w:r: так Word рвёт метки сам."""
    for x in parts:
        text, bold = (x, False) if isinstance(x, str) else x
        p.add_run(text).bold = bold
    return p

def letterhead(d, text):
    h = d.sections[0].header
    p = h.paragraphs[0]
    p.add_run().add_picture(logo(), width=Cm(3))
    p.add_run("  " + text)

def numbering(d):
    root = d.part.numbering_part.element
    a = parse_xml(f'''<w:abstractNum {W} w:abstractNumId="77"><w:multiLevelType w:val="multilevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2."/></w:lvl>
<w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="russianLower"/><w:lvlText w:val="%3)"/></w:lvl></w:abstractNum>''')
    b = parse_xml(f'''<w:abstractNum {W} w:abstractNumId="78"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>''')
    first = root.find(qn("w:num"))
    for x in (a, b):
        first.addprevious(x)
    for i, n in ((77, 77), (78, 78)):
        root.append(parse_xml(f'<w:num {W} w:numId="{i}"><w:abstractNumId w:val="{n}"/></w:num>'))

def item(d, text, lvl=0, num=77, bold=False, center=False):
    p = d.add_paragraph()
    p.add_run(text).bold = bold
    if center: p.alignment = AL.CENTER
    pr = p._p.get_or_add_pPr()
    pr.append(parse_xml(f'<w:numPr {W}><w:ilvl w:val="{lvl}"/><w:numId w:val="{num}"/></w:numPr>'))
    return p

def raw(p, xml):
    p._p.append(parse_xml(xml))

# ---------- договор: чтение ----------
d = base(); numbering(d)
letterhead(d, "ООО «Синий Кит», ИНН 0000000000")
f = d.sections[0].footer.paragraphs[0]
f.add_run("Страница 1 из 3")
p = d.add_paragraph(); p.alignment = AL.CENTER; p.add_run("ДОГОВОР ОКАЗАНИЯ УСЛУГ № 17").bold = True
t = d.add_table(1, 2); t.cell(0, 0).text = "г. Приозёрск"; t.cell(0, 1).text = "3 марта 2027 г."
item(d, "Предмет договора", bold=True, center=True)
item(d, "Исполнитель моет окна, а Заказчик платит.", 1)
item(d, "В услуги входит:", 1)
item(d, "мытьё стёкол;", 2)
item(d, "мытьё рам.", 2)
item(d, "Цена и порядок оплаты", bold=True, center=True)
p = item(d, "Цена услуг 120\u00a0000 рублей", 1)
raw(p, f'<w:ins {W} w:id="1" w:author="А" w:date="2027-03-01T00:00:00Z"><w:r><w:t xml:space="preserve"> за месяц</w:t></w:r></w:ins>')
raw(p, f'<w:del {W} w:id="2" w:author="А" w:date="2027-03-01T00:00:00Z"><w:r><w:delText xml:space="preserve"> за год</w:delText></w:r></w:del>')
p.add_run(".")
p = item(d, "Оплата в течение 5 дней.", 1)
r = p.add_run(" Секретная приписка."); r.font.hidden = True
d.add_paragraph("Для работы нужны:")
item(d, "вода", 0, 78); item(d, "лестница", 0, 78)
t = d.add_table(5, 4); t.style = "Table Grid"
t.cell(0, 0).merge(t.cell(1, 0)).text = "Работа"
t.cell(0, 1).merge(t.cell(0, 2)).text = "Цена, руб."
t.cell(1, 1).text = "без НДС"; t.cell(1, 2).text = "с НДС"
t.cell(0, 3).merge(t.cell(1, 3)).text = "Этаж"
t.cell(2, 0).merge(t.cell(3, 0)).text = "Окна | фасад"
for i, v in enumerate(["100", "120", "1"]): t.cell(2, i + 1).text = v
for i, v in enumerate(["200", "240", "2"]): t.cell(3, i + 1).text = v
for i, v in enumerate(["Двери", "50", "60", "1"]): t.cell(4, i).text = v
d.add_paragraph()
p = d.add_paragraph("Согласие получено ")
raw(p, f'<w:r {W}><w:sym w:font="Wingdings" w:char="F0FE"/></w:r>')
raw(p, f'<w:r {W}><w:t xml:space="preserve"> да </w:t></w:r>')
raw(p, f'<w:r {W}><w:sym w:font="Wingdings" w:char="F0A8"/></w:r>')
raw(p, f'<w:r {W}><w:t xml:space="preserve"> нет</w:t></w:r>')
item(d, "Реквизиты сторон", bold=True, center=True)
t = d.add_table(2, 2); t.cell(0, 0).text = "Заказчик"; t.cell(0, 1).text = "Исполнитель"
for c, who in ((0, "Рыжий Лис"), (1, "Синий Кит")):
    cell = t.cell(1, c); cell.text = f"ООО «{who}»"
    for s in ("ИНН 0000000000", "Счёт 1111", "Директор ________"): cell.add_paragraph(s)
d.save(f"{out}/договор.docx")

# ---------- бланк счёта: заполнение ----------
d = base(); letterhead(d, "ООО «Синий Кит»")
runs(d.sections[0].footer.paragraphs[0], "Счёт № {{но", "мер}}, менеджер {{менеджер}}")
p = d.add_paragraph(); p.alignment = AL.CENTER
runs(p, ("СЧЁТ № {", True), ("{", True), ("номер", True), ("}}", True), " от ", "{{ Дата", "_счёта }}")
p = d.add_paragraph("Заказчик: "); runs(p, "{{", ("заказчик", True), "}}")
p.runs[2].font.color.rgb = RGBColor(0xB0, 0x20, 0x20)
d.add_paragraph("Адрес: {{адрес}}")
t = d.add_table(3, 5); t.style = "Table Grid"
for i, v in enumerate(["№", "Наименование", "Кол-во", "Цена", "Сумма"]):
    t.cell(0, i).text = ""; t.cell(0, i).paragraphs[0].add_run(v).bold = True
for i, v in enumerate(["№", "название", "кол-во", "цена", "сумма"]):
    c = t.cell(1, i).paragraphs[0]; runs(c, "{{товары.", v, "}}")
    if i > 1: c.alignment = AL.RIGHT
t.cell(2, 0).merge(t.cell(2, 3)).text = "Итого"; t.cell(2, 4).text = "{{итого}}"
d.add_paragraph()
d.add_paragraph("Всего к оплате: {{итого}} ({{сумма прописью}}).")
d.add_paragraph("Условия:")
d.add_paragraph("{{условия}}", style="List Bullet")
d.add_paragraph("Доставка нужна: {{доставка}}. Скидка: {{скидка}}.")
body = d.element.body
body.insert(len(body) - 1, parse_xml(f'''<w:sdt {W}><w:sdtPr><w:id w:val="5"/><w:showingPlcHdr/><w:dataBinding w:xpath="/a" w:storeItemID="{{00000000-0000-0000-0000-000000000000}}"/><w:text/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>Подпись: {{{{подписант}}}}</w:t></w:r></w:p></w:sdtContent></w:sdt>'''))
d.save(f"{out}/бланк счёта.docx")
