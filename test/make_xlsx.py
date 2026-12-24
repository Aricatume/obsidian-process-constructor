# Выдуманные книги для проверок. Запуск: python3 собрать.py
import datetime as d, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Border, Side, Protection, Alignment
from openpyxl.worksheet.table import Table
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
from openpyxl.chart import BarChart, Reference
from openpyxl.comments import Comment
from openpyxl.workbook.defined_name import DefinedName
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "таблицы"))
thin = Side(style="thin"); box = Border(left=thin, right=thin, top=thin, bottom=thin); line = Border(bottom=thin)
def put(ws, a, v=None, fmt=None, border=None, bold=False, fill=None):
    c = ws[a]
    if v is not None: c.value = v
    if fmt: c.number_format = fmt
    if border: c.border = border
    if bold: c.font = Font(bold=True)
    if fill: c.fill = PatternFill("solid", fgColor=fill)
    return c

# 1. Реестр с итогом внизу, подписью, диаграммой, сводкой на другом листе
wb = Workbook(); ws = wb.active; ws.title = "Реестр оплат"
put(ws, "A1", "Реестр оплат за декабрь", bold=True); ws.merge_cells("A1:H1")
head = ["№ п/п", "Дата счёта", "Номер счёта", "Поставщик", "ИНН", "Сумма без НДС, руб.", "НДС", "Итого", "Доля"]
for i, h in enumerate(head): put(ws, f"{'ABCDEFGHI'[i]}3", h, border=box, bold=True)
rows = [(d.date(2026,12,1), "СЧ-101", "ООО «Ромашка»", "7701234567", 1000, 220), (d.date(2026,12,3), "45", "ИП Петров П. П.", "0501234567", 2500.5, 0), (d.date(2026,12,7), "А-12/3", "АО «Вектор»", "7812345678", 400, 88)]
for k, (dt, no, who, inn, s, v) in enumerate(rows):
    r = 4 + k
    for c, x, f in [("A", k+1, None), ("B", dt, "dd.mm.yyyy"), ("C", no, None), ("D", who, None), ("E", inn, "@"), ("F", s, "#,##0.00"), ("G", v, "#,##0.00"), ("H", f"=F{r}+G{r}", "#,##0.00"), ("I", f"=H{r}/SUM($H$4:$H$6)", "0.0%")]: put(ws, f"{c}{r}", x, f, box)
put(ws, "D7", "Итого", bold=True)
for c in "FGH": put(ws, f"{c}7", f"=SUM({c}4:{c}6)", "#,##0.00", box, True)
put(ws, "B9", "Главный бухгалтер"); put(ws, "D9", "Иванова А. А."); ws["D9"].comment = Comment("подпись", "т")
ws.merge_cells("B10:D10"); put(ws, "B10", "=\"Всего к оплате: \"&H7")
ws.conditional_formatting.add("F4:F6", FormulaRule(formula=["$F4>2000"], fill=PatternFill("solid", bgColor="FFFF00")))
dv = DataValidation(type="decimal", operator="greaterThanOrEqual", formula1="0"); dv.add("F4:F6"); ws.add_data_validation(dv)
ws.auto_filter.ref = "A3:I6"
ch = BarChart(); ch.add_data(Reference(ws, min_col=8, min_row=3, max_row=6), titles_from_data=True); ws.add_chart(ch, "K12")
s2 = wb.create_sheet("Сводка"); s2["A1"] = "Всего"; s2["B1"] = "=SUM('Реестр оплат'!H4:H6)"; s2["A2"] = "Итог реестра"; s2["B2"] = "='Реестр оплат'!H7"; s2["A3"] = "Своё"; s2["B3"] = "=SUM(H4:H6)"
wb.defined_names["Суммы"] = DefinedName("Суммы", attr_text="'Реестр оплат'!$H$4:$H$6")
wb.save("реестр с итогом.xlsx")

# 2. Умная таблица без итога, ИНН числом, под ней пусто
wb = Workbook(); ws = wb.active; ws.title = "Договоры"
for i, h in enumerate(["Номер", "Дата", "Контрагент", "ИНН", "Цена", "Количество", "Стоимость"]): ws.cell(1, i+1, h)
for k, x in enumerate([("Д-1", d.datetime(2026,1,12), "ООО Луч", 7701234567, 100, 3), ("Д-2", d.datetime(2026,2,2), "ООО Свет", 7709999999, 250, 2)]):
    for i, v in enumerate(x): ws.cell(k+2, i+1, v)
    ws.cell(k+2, 2).number_format = "dd.mm.yyyy"; ws.cell(k+2, 7, f"=E{k+2}*F{k+2}")
t = Table(displayName="Договоры", ref="A1:G3"); ws.add_table(t)
wb.save("умная таблица.xlsx")

# 3. Разлинованный журнал с готовыми пустыми строками, шапка в два этажа, вторая таблица сбоку
wb = Workbook(); ws = wb.active; ws.title = "Журнал"
for a, v in [("A1","№"),("B1","Входящее письмо"),("D1","Оплата"),("F1","Исполнитель")]: put(ws, a, v, border=box)
for m in ["A1:A2","B1:C1","D1:E1","F1:F2"]: ws.merge_cells(m)
for a, v in [("B2","Номер"),("C2","Дата"),("D2","Дата"),("E2","Сумма")]: put(ws, a, v, border=box)
for r in range(3, 13):
    put(ws, f"A{r}", r-2, border=box)
    for c in "BCDEF": put(ws, f"{c}{r}", None, "dd.mm.yyyy" if c in "CD" else None, box)
for c, v in zip("BCDEF", ["вх-1", d.date(2026,12,1), d.date(2026,12,2), 500, "Сидоров"]): ws[f"{c}3"].value = v
put(ws, "D13", "Всего"); put(ws, "E13", "=SUM(E3:E12)")
put(ws, "I1", "Курс"); put(ws, "I2", 90)
wb.save("журнал с пустыми строками.xlsx")

# 4. Только шапка
wb = Workbook(); ws = wb.active; ws.append(["№", "Дата", "Поставщик", "ИНН", "Сумма"]); wb.save("только шапка.xlsx")

# 5. Бланк заявки
wb = Workbook(); ws = wb.active; ws.title = "Заявка"
put(ws, "A1", "ЗАЯВКА НА ПОСТАВКУ № ____ от «__» __________ 20__ г.", bold=True); ws.merge_cells("A1:F1")
put(ws, "A3", "Заказчик", bold=True)
for r, (l, f) in enumerate([("Наименование", None), ("ИНН", "@"), ("Телефон:", None)], 4): put(ws, f"A{r}", l, border=box); put(ws, f"B{r}", None, f, box)
put(ws, "A8", "Поставщик", bold=True)
for r, (l, f) in enumerate([("Наименование", None), ("ИНН", "@")], 9): put(ws, f"A{r}", l, border=box); put(ws, f"B{r}", None, f, box)
put(ws, "A12", "Дата поставки:"); put(ws, "B12", None, "dd.mm.yyyy", line)
put(ws, "A13", "Способ доставки:"); put(ws, "B13", None, None, line)
dv = DataValidation(type="list", formula1='"Самовывоз,Курьер"'); dv.add("B13"); ws.add_data_validation(dv)
put(ws, "A14", "Комментарий:")
put(ws, "A15", "Договор {{номер договора}} от {{дата договора}}")
for i, h in enumerate(["№", "Наименование товара", "Кол-во", "Цена", "Сумма"]): put(ws, f"{'ABCDE'[i]}17", h, border=box, bold=True)
for r in (18, 19):
    put(ws, f"A{r}", r-17, border=box)
    for c in "BCD": put(ws, f"{c}{r}", None, "#,##0.00" if c == "D" else None, box)
    put(ws, f"E{r}", f"=C{r}*D{r}", "#,##0.00", box)
put(ws, "D20", "Итого"); put(ws, "E20", "=SUM(E18:E19)", "#,##0.00", box)
put(ws, "A22", "Директор"); put(ws, "B22", None, None, line); put(ws, "D22", None, None, line)
put(ws, "B23", "(подпись)"); put(ws, "D23", "(ФИО)")
wb.save("бланк заявки.xlsx")

# 6. Защищённая анкета: открыты только поля, ИНН по клеткам
wb = Workbook(); ws = wb.active; ws.title = "Анкета"
put(ws, "A1", "Анкета контрагента", bold=True)
put(ws, "A2", "Служебная отметка", border=box); put(ws, "B2", None, None, box)
put(ws, "A3", "Фамилия", border=box); put(ws, "B3", None, None, box).protection = Protection(locked=False); ws.merge_cells("B3:H3")
put(ws, "A4", "ИНН")
for i, c in enumerate("BCDEFGHIJK"): put(ws, f"{c}4", None, None, box).protection = Protection(locked=False); ws.column_dimensions[c].width = 3
ws.column_dimensions["A"].width = 22; ws.protection.sheet = True
wb.save("анкета под защитой.xlsx")
