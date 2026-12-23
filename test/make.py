# Готовит письма для проверки: каждое ломает что-то своё
import os, base64
from email.header import Header
D='письма/'
def w(n,b): open(D+n,'wb').write(b.replace(b'\r\n',b'\n').replace(b'\n',b'\r\n'))
u=lambda s:s.encode()
c=lambda s:s.encode('cp1251')
b64=lambda b:base64.encodebytes(b).decode()
eh=lambda s,cs='utf-8':Header(s,cs).encode()
w('01.eml',u(f"From: {eh('Мария Лебедева')} <maria@example.com>\nSubject: {eh('Созвон по складу во вторник, просим подтвердить участие и прислать вопросы заранее')}\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: base64\n\n")+u(b64(u('Добрый день!\n\nСозвон во вторник в 11:00.\n'))))
html='<html><head><style>p{color:red}</style></head><body><div style="display:none">скрытая строка</div><p>Здравствуйте, Иван!</p><p>Счёт&nbsp;№&nbsp;15 на <b>12&nbsp;000</b> руб.<br>Оплатить до пятницы.</p><table><tr><td>Товар</td><td>Цена</td></tr><tr><td>Кабель</td><td>300</td></tr></table><p><a href="https://zoom.us/j/123?a=1&amp;b=2">Войти в звонок</a></p></body></html>'
import quopri
w('02.eml',b"From: \"Bill, Inc\" <bill@example.com>\nSubject: "+u(eh('Счёт','windows-1251'))+b"\nMIME-Version: 1.0\nContent-Type: text/html; charset=windows-1251\nContent-Transfer-Encoding: quoted-printable\n\n"+quopri.encodestring(c(html)))
# голая windows-1251 без указания кодировки, даже в теме
w('03.eml',b"From: old@example.com\nSubject: "+c('Старая программа')+b"\n\n"+c('Письмо без кодировки.\nВторая строка.\n'))
pdf=b'%PDF-1.4\n'+bytes(range(256))*20
ics="BEGIN:VCALENDAR\nMETHOD:REQUEST\nBEGIN:VTIMEZONE\nTZID:Russian Standard Time\nBEGIN:STANDARD\nDTSTART:16010101T000000\nTZOFFSETFROM:+0300\nTZOFFSETTO:+0300\nEND:STANDARD\nEND:VTIMEZONE\nBEGIN:VEVENT\nUID:m1\nSUMMARY:Бриф с подрядчиком\\, этап 2\nDTSTART;TZID=Russian Standard Time:20261224T100000\nDTEND;TZID=Russian Standard Time:20261224T110000\nLOCATION:Переговорная 3\nORGANIZER;CN=\"Пётр Орлов\":mailto:petr@example.com\nBEGIN:VALARM\nTRIGGER:-PT15M\nDESCRIPTION:REMINDER\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR\n"
w('04.eml',u(f"""From: {eh('Пётр Орлов')} <petr@example.com>
Subject: {eh('Приглашение: бриф')}
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary=M

--M
Content-Type: multipart/alternative; boundary=A

--A
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: 8bit

Жду всех. Повестка во вложении.
--A
Content-Type: text/html; charset=utf-8
Content-Transfer-Encoding: 8bit

<p>Жду всех. Повестка во вложении.</p>
--A
Content-Type: text/calendar; charset=utf-8; method=REQUEST
Content-Transfer-Encoding: base64

{b64(u(ics))}--A--
--M
Content-Type: application/pdf; name="=?utf-8?B?{base64.b64encode(u('повестка.pdf')).decode()}?="
Content-Transfer-Encoding: base64
Content-Disposition: attachment; filename*0*=UTF-8''%D0%BF%D0%BE%D0%B2%D0%B5; filename*1*=%D1%81%D1%82%D0%BA%D0%B0.pdf

{b64(pdf)}
--M
Content-Type: image/png; name=logo.png
Content-ID: <logo>
Content-Disposition: inline; filename=logo.png
Content-Transfer-Encoding: base64

iVBORw0KGgo=
--M--
"""))
w('05.eml',u(f"""From: boss@example.com
Subject: Fwd: {eh('пересылка')}
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary=F

--F
Content-Type: text/plain; charset=koi8-r
Content-Transfer-Encoding: 8bit

""")+'Смотри ниже.'.encode('koi8-r')+u("""
--F
Content-Type: message/rfc822

From: x@example.com
Subject: inner (1)
Content-Type: text/plain

inner body
--F--
"""))
w('06.eml',b"From: spam@example.com\nMIME-Version: 1.0\nContent-Type: multipart/alternative; boundary=Z\n\n--Z\nContent-Type: text/plain\n\nOpen in browser\n--Z\nContent-Type: text/html; charset=utf-8\n\n"+u('<p>'+'Большая новость про выставку и программу на неделю. '*6+'</p>')+b"\n--Z--\n")
