# Собирает образцы бланка и реестров для папки «готовые»: python3 -I test/make_ready.py . Все имена и номера выдуманы.
import sys
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH as AL
from docx.shared import Cm, Pt
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

root = sys.argv[1] + "/готовые"
THIN = Side(style="thin", color="C8C8C8")

def sheet(path, title, head, rows, widths, money):
    wb = Workbook(); ws = wb.active; ws.title = title
    ws.append(head)
    for r in rows: ws.append(r)
    for row in ws.iter_rows():
        for c in row:
            c.border = Border(THIN, THIN, THIN, THIN)
            if c.row == 1:
                c.font = Font(bold=True); c.fill = PatternFill("solid", fgColor="EFEAF7"); c.alignment = Alignment(wrap_text=True, vertical="center")
            elif head[c.column - 1] in money: c.number_format = "#,##0.00"
            elif head[c.column - 1].startswith("Дата"): c.number_format = "dd.mm.yyyy"
    for i, w in enumerate(widths): ws.column_dimensions["ABCDEFGHIJ"[i]].width = w
    ws.freeze_panes = "A2"
    wb.save(path)

from datetime import datetime as D
sheet(f"{root}/Счёт в реестр/Реестр счетов.xlsx", "Счета", ["№", "Дата счёта", "Номер счёта", "Поставщик", "ИНН", "Сумма без НДС", "НДС", "Итого"], [
    [1, D(2026, 12, 3), "П-118", "ООО «Бумажный двор»", "9800100113", 15000, 3000, 18000],
    [2, D(2026, 12, 10), "77", "ООО «Тихий свет»", "9800100226", 8000, 1600, 9600],
], [6, 13, 14, 28, 14, 16, 13, 14], ["Сумма без НДС", "НДС", "Итого"])
sheet(f"{root}/Сверить две таблицы/Наш учёт.xlsx", "Счета", ["Номер счёта", "Дата", "Сумма"], [
    ["101", D(2026, 11, 3), 12000], ["102", D(2026, 11, 9), 4500.5], ["103", D(2026, 11, 14), 7300], ["105", D(2026, 11, 28), 990],
], [15, 13, 14], ["Сумма"])

d = Document()
d.styles["Normal"].font.name = "Liberation Serif"; d.styles["Normal"].font.size = Pt(11)
def p(text, bold=False, al=None):
    x = d.add_paragraph(); x.add_run(text).bold = bold
    if al is not None: x.alignment = al
    return x
p("ДОГОВОР ОКАЗАНИЯ УСЛУГ № {{номер договора}}", True, AL.CENTER)
p("от {{дата договора}}", al=AL.CENTER)
p("{{исполнитель}}, далее Исполнитель, и {{заказчик}}, ИНН {{ИНН заказчика}}, далее Заказчик, договорились о следующем.")
p("1. Исполнитель оказывает услуги:", True)
t = d.add_table(2, 5); t.style = "Table Grid"
for c, (h, m) in zip(range(5), [("№", "{{услуги.№}}"), ("Услуга", "{{услуги.название}}"), ("Количество", "{{услуги.количество}}"), ("Цена, руб.", "{{услуги.цена}}"), ("Сумма, руб.", "{{услуги.сумма}}")]):
    t.cell(0, c).paragraphs[0].add_run(h).bold = True
    t.cell(1, c).text = m
    for r in (0, 1): t.cell(r, c).width = Cm([1, 7, 2.6, 2.8, 2.8][c])
d.add_paragraph()
p("2. Стоимость услуг: {{сумма}} руб. ({{сумма прописью}}).")
p("3. Срок оказания услуг: {{срок}}.")
p("4. Телефон Заказчика для связи: {{телефон заказчика}}.")
p("От Заказчика подписывает: {{кто подписывает от заказчика}}.")
p("Исполнитель ____________            Заказчик ____________")
d.save(f"{root}/Заполнить бланк/Бланк договора.docx")
