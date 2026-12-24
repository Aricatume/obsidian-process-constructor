// Слушает мысль, пока человек её пишет. Что уже понятно, показывает словами, о недостающем спрашивает, по одному вопросу за раз.
// Работает код, модель не нужна: ответ на вопрос дописывается в саму мысль, и дальше все читают один и тот же текст.
//   новое умение       запись в WHAT
//   новый вопрос       запись в ASKS, порядок в списке это и есть важность
import { HERE, QUOTED } from "./outside.mjs";
import { MAP, linkFor, wantsOf } from "./reach.mjs";

const re = (s) => new RegExp(`(?<!\\p{L})(?:${s})`, "iu");
export const WHAT = [
  { id: "карта", name: "карта документа: ошибки, противоречия, что действует", icon: "map", is: MAP },
  { id: "презентация", name: "презентация", icon: "presentation", is: re("презентаци|слайд") },
  { id: "бланк", name: "заполненный бланк", icon: "file-pen-line", is: re("заполн\\p{L}*\\s+(?:\\p{L}+\\s+){0,2}(?:бланк|договор|заявлени|шаблон|форм|анкет)") },
  { id: "реестр", name: "строка в таблице Excel", icon: "table-rows-split", is: re("(?:внес|добав|запис|запиш|занес)\\p{L}*\\s+(?:\\p{L}+\\s+){0,4}(?:реестр|excel|эксел|таблиц)") },
  { id: "таблица", name: "таблица", icon: "table", is: re("таблиц|колонк|столбц|вытащ|выпиш|выписа|извле[кч]|достать|достан") },
  { id: "ответ", name: "ответ", icon: "reply", is: re("ответить|отвеча|ответь|ответ(?!\\p{L}*\\s+на\\s+вопрос)(?:ы|ов|а)?(?!\\p{L})") },
  { id: "сводка", name: "короткая сводка", icon: "align-left", is: re("сводк|кратк|коротк|выжимк|главное|пересказ|перескаж|бриф|обзор|дайджест|саммари|резюмир") },
  { id: "проверка", name: "проверка", icon: "list-checks", is: re("провер|нарушен|соответств|сверить|сверь|сверк|сравни|расхожден") },
  { id: "расчёт", name: "расчёт", icon: "calculator", is: re("посчита|подсчит|рассчита|расчёт|расчет|сколько|пересчита") },
  { id: "план", name: "список задач или план", icon: "list-todo", is: re("план(?!ет|ш)|чек-?лист|список\\s+(?:дел|задач|просьб)|задач") },
  { id: "поиск", name: "место в документе", icon: "search", is: re("найти|найди|где\\s+(?:сказан|написан)|ответ\\p{L}*\\s+на\\s+вопрос") },
  { id: "текст", name: "новый текст", icon: "pen-line", is: re("пост(?!\\p{L}*(?:ав|оян|уп|рои))\\p{L}{0,2}(?!\\p{L})|письмо\\s+(?:для|клиент|кому)|напис|напиш|перепис|перепиш|перевед|перевест|описани|рецепт|объявлени") },
];

const DAYS = [["понедельник", 1], ["вторник", 2], ["сред", 3], ["четверг", 4], ["пятниц", 5], ["суббот", 6], ["воскресень", 0]];
// «Каждое утро», «по пятницам в 17:30», «раз в час». Нет таких слов, значит, запускает человек.
export function whenOf(text) {
  const t = text.toLowerCase();
  if (re("кажд\\p{L}+\\s+час(?!\\p{L})|раз\\s+в\\s+час(?!\\p{L})|ежечасн").test(t)) return { when: "hour", say: "каждый час" };
  const days = DAYS.filter(([d]) => re(`(?:кажд\\p{L}+|по)\\s+${d}`).test(t)).map(([, n]) => n);
  const work = re("(?:по\\s+будням|кажд\\p{L}+\\s+рабоч)").test(t);
  if (work) days.push(1, 2, 3, 4, 5);
  const daily = re("кажд\\p{L}+\\s+(?:день|утро|вечер|сутки)|ежедневн|раз\\s+в\\s+день|по\\s+(?:утрам|вечерам)").test(t);
  const weekly = re("кажд\\p{L}+\\s+недел|раз\\s+в\\s+недел|еженедельн").test(t);
  if (!days.length && !daily && !weekly) return null;
  if (weekly && !days.length) days.push(1);
  const evening = re("вечер").test(t);
  const m = t.match(/(?<!\p{L})(?:в|к)\s+(\d{1,2})(?:[:.](\d{2}))?(?:\s*(?:час\p{L}*))?(?:\s+(утра|вечера|дня))?(?![\d\p{L}%])/u);
  let h = m ? Number(m[1]) : evening ? 18 : 9;
  if (m && h < 12 && (/вечера|дня/.test(m[3] ?? "") || (!m[3] && evening && h > 3))) h += 12;
  if (h > 23) h = 9;
  const time = `${String(h).padStart(2, "0")}:${m?.[2] && Number(m[2]) < 60 ? m[2] : "00"}`;
  const list = [...new Set(days)].sort((a, b) => (a || 7) - (b || 7));
  const names = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  return { when: "time", time, days: list, say: `${work ? "по будням" : list.length ? list.map((d) => names[d]).join(", ") : "каждый день"} в ${time}` };
}

const day = (n) => (n === 1 ? "за день" : n === 7 ? "за неделю" : n === 30 ? "за месяц" : `за ${n} дн.`);
const SPAN = /за\s+(?:последн\p{L}+\s+)?(?:\d|день|сутки|недел|месяц)|сегодня|вчера|новы[ехм]\p{L}*\s+(?:письм|сообщен)|кажд\p{L}+\s+(?:день|утро|вечер|час|недел|рабоч)|по\s+(?:утрам|вечерам|будням)/iu;
// Колонки названы, если после двоеточия идёт перечисление или сказано «с полями …»
const COLUMNS = /(?:колонк|столбц|пол[яе]|данны)\p{L}*\s*(?::|—|-)?\s*\p{L}{2,}|:\s*\p{L}[^.\n]*,|(?:вытащ|выпиш|выписа|извле[кч]|достать|достан)\p{L}*\s+[^.\n]*(?:,|\sи\s)/iu;
// Колонки, которые человек назвал сам: их не пересказывает никто, модель тоже
export const columnsOf = (text) => {
  const m = text.match(/(?<!\p{L})(?:с\s+)?(?:колонк|столбц|пол)(?:и|ы|ами|я|ями)\s*(?::|—|-)?\s+([^.!?\n]+)/iu);
  const list = m?.[1].replace(/\s+и\s+(?=[^,]*$)/u, ", ").split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean) ?? [];
  return list.length > 1 && list.every((x) => x.split(/\s+/).length <= 5) ? list.join(", ") : "";
};
const WHO = /для\s+\p{L}{3,}|(?:начальник|клиент|сосед|коллег|директор|учител|инвестор)\p{L}*/iu;

const ASKS = [
  { id: "что", need: (x) => !x.what.length, say: "Что получить на выходе?", options: [["Короткую сводку", "Нужна короткая сводка."], ["Таблицу", "Нужна таблица."], ["Ответ на письмо", "Нужно ответить."], ["Презентацию", "Нужна презентация."], ["Проверку", "Нужно проверить по правилам."]] },
  { id: "откуда", need: (x) => !x.from && x.what.some((w) => w.id !== "текст"), say: "Откуда брать материал?", options: [["Вставлю сам", "Материал вставлю сам."], ["Из файла", "", "файл"], ["Из почты", "Материал в моей почте."], ["Из сообщений боту", "Возьми сообщения боту."]] },
  { id: "срок", need: (x) => x.want.letters && !x.when && !SPAN.test(x.own), say: "За какой срок брать?", options: [["За день", "Брать за день."], ["За неделю", "Брать за неделю."], ["Только новые", "Брать только новые письма."]] },
  { id: "колонки", need: (x) => x.what.some((w) => w.id === "таблица") && !COLUMNS.test(x.own), say: "Какие колонки нужны? Напишите через запятую.", options: [["Дописать колонки", "Колонки: ", "писать"]] },
  { id: "кому", need: (x) => x.what.some((w) => w.id === "презентация") && !WHO.test(x.own), say: "Для кого презентация?", options: [["Кто слышит впервые", "Для тех, кто слышит об этом впервые."], ["Для начальника", "Для начальника."], ["Для клиентов", "Для клиентов."]] },
  { id: "почта", need: (x) => x.want.letters && !x.want.letters.what && !linkFor("почты", x.links), say: "Почта ещё не подключена. Можно сейчас, можно потом.", options: [["Подключить", "", "письма"]] },
  { id: "телеграм", need: (x) => (x.want.send || x.want.letters?.what === "сообщения") && !linkFor("Телеграм", x.links), say: "Телеграм ещё не подключён. Можно сейчас, можно потом.", options: [["Подключить", "", "отправка"]] },
];

// here: материал уже лежит на экране (файл, таблица, переписка). skip: вопросы, от которых человек отмахнулся.
export function listen(text, { files = [], here = false, links = [], skip = new Set() } = {}) {
  const own = text.replace(QUOTED, " ").split("\n").filter((l) => l.length <= 400).join("\n").trim();
  if (!files.length && (own.match(/\p{L}{2,}/gu) ?? []).length < 3) return { parts: [], ask: null };
  const want = wantsOf(text);
  const found = WHAT.filter((w) => w.is.test(own));
  const what = found[0]?.id === "карта" ? found.slice(0, 1) : found; // карта отвечает и на «найди», и на «проверь»
  // «Выписать главное в таблицу»: точное слово важнее общего
  const clear = what.filter((w) => w.id !== "текст" || what.length === 1).slice(0, 3);
  const l = want.letters;
  const from = l ? { icon: l.what ? "message-circle" : "mail", text: `${l.what ? "сообщения боту" : l.files ? "письма с файлами" : "письма"}${l.fresh ? ", только новые" : SPAN.test(own) ? ` ${day(l.days)}` : ""}` }
    : files.length ? { icon: "paperclip", text: files.length > 1 ? `файлы: ${files.length}` : files[0].split("/").pop() }
    : here ? { icon: "clipboard-check", text: "то, что вы вставили" }
    : HERE.test(own) ? { icon: "clipboard", text: "вставите сами" }
    : null;
  const when = whenOf(own);
  const parts = [
    from && { name: "Откуда", ...from },
    clear.length && { name: "Что получить", icon: clear[0].icon, text: clear.map((w) => w.name).join(", ") },
    { name: "Куда", icon: want.send ? "send" : "file-text", text: want.send ? "в Телеграм, после вашего «да»" : "останется в заметке" },
    { name: "Когда", icon: when ? "clock" : "mouse-pointer-click", text: when ? when.say : "когда нажмёте кнопку" },
  ].filter(Boolean);
  const x = { own, want, what: clear, from, links, when };
  const ask = ASKS.find((a) => !skip.has(a.id) && a.need(x)) ?? null;
  return { parts, ask: ask && { id: ask.id, say: ask.say, options: ask.options.map(([name, add, act]) => ({ name, add, act })) } };
}
// Имя процесса, когда источник и цель ясны из слов: «Таблица из писем», «Ответы на письма»
export function titleOf(text) {
  const own = text.replace(QUOTED, " ");
  const l = wantsOf(text).letters;
  const [w] = WHAT.filter((x) => x.is.test(own));
  if (!l || !w || w.id === "текст") return "";
  const bot = l.what === "сообщения";
  if (w.id === "ответ") return bot ? "Ответы на сообщения боту" : "Ответы на письма";
  const name = { план: "Задачи", бланк: "Бланк", реестр: "Реестр", сводка: "Сводка", поиск: "Поиск" }[w.id] ?? w.name[0].toUpperCase() + w.name.slice(1);
  return `${name} ${w.id === "проверка" ? (bot ? "сообщений боту" : "писем") : w.id === "расчёт" || w.id === "бланк" || w.id === "поиск" ? (bot ? "по сообщениям боту" : "по письмам") : bot ? "из сообщений боту" : "из писем"}`;
}
// Ответ встаёт в конец мысли отдельной фразой
export const append = (text, add) => `${text.trimEnd()}${!text.trim() ? "" : /[.!?…:;,]$/.test(text.trimEnd()) ? " " : ". "}${add}`;
