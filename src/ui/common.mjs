import { setIcon } from "obsidian";
import * as C from "../contract.mjs";
import * as K from "../core.mjs";
import * as Kits from "../kits.mjs";
import * as L from "../library.mjs";
import * as O from "../ops.mjs";
import { outside } from "../outside.mjs";
import { READY } from "../ready.mjs";
import * as T from "../text.mjs";

export const VIEW = "process-constructor";
export const SIDE = "process-constructor-side"; // значок рядом с файлами и поиском: лента слева бывает скрыта
export const SECRET = "process-constructor-key";
// Obsidian показывает aria-label всплывающей подсказкой, и у большого поля она закрывает текст.
// Поэтому имя поля для программ чтения с экрана лежит отдельно и невидимо.
export const named = (text) => {
  const id = `pc-name-${[...text].map((c) => c.codePointAt(0).toString(36)).join("")}`;
  if (!activeDocument.getElementById(id)) activeDocument.body.createSpan({ text, cls: "pc-unseen", attr: { id } });
  return id;
};
// Отпечаток файла: по нему видно, что его переписали, а не просто тронула синхронизация.
export const stamp = async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
// Чего процесс сам не достанет: говорим сразу, пока человек пишет, а не после неудачного запуска.
export const drawOutside = (el, text) => {
  el.empty();
  const list = outside(text);
  if (!list.length) return;
  const box = el.createDiv("pc-outside");
  list.forEach((o) => {
    const row = box.createDiv();
    setIcon(row.createSpan(), o.icon);
    row.createSpan({ text: o.say });
  });
};

// Этапы разбора мысли. По словам, которые показывает работа, видно, какой идёт сейчас.
export const STAGES = [
  { name: "слушаю", is: /^Слушаю/ },
  { name: "заготовка", is: /^(Подбираю|Меняю) заготовку/ },
  { name: "фраза", is: /^(Заполняю фразу|Складываю кирпичи|Учитываю)/ },
  { name: "навыки", is: /^Подбираю навыки/ },
  { name: "требования", is: /^Пишу требования/ },
  { name: "примеры", is: /^Придумываю примеры/ },
];
// Причина неудачи словами человека. Внутренние слова проверки ему ничего не скажут.
export const plainly = (e) => (/запись \d|такого места нет|не той формы|лишнее поле|не JSON|поля нет|Модель трижды|Не получилось (выбрать|заполнить)/i.test(e.message) ? "Модель ответила невпопад три раза подряд. С вашим текстом всё в порядке. Чаще всего помогает просто повторить." : e.message);

export const EMPTY = { text: "", files: [] };
export const OLD = "Процессы"; // папка прежних версий: свои лоры и агентов оттуда ещё читаем
export const DEFAULTS = { conns: [], links: [], out: [], sent: {}, autos: [], active: "", home: "", only: "", work: null, draft: null, dataset: true, trace: "30", tour: null, tidy: true, material: EMPTY };
export const { KIT } = Kits;
export const DRAFT = "процесс снова черновик, прогоните примеры до замка";
export const FIRST = { ollama: "qwen3.5:9b", claude: "claude-opus-5-6" }; // что предложить, если модель ещё не выбрана
export const TRIAL = 5;
export const TICK = 10_000; // раз в столько миллисекунд автоматизации смотрят, не пора ли
export const nfc = (s) => s.normalize("NFC");

// На какой ступени лестницы стоит каждая строка: чем ниже, тем надёжнее.
export const rungsOf = (lines) => new Map(T.parseText(lines).filter((s) => s.op && !s.error && O.rungOf(s) !== null).map((s) => [s.row, O.rungOf(s)]));
export const drawRungs = (el, rungs) => {
  el.empty();
  const all = [...rungs.values()];
  O.RUNGS.forEach((r, i) => {
    const n = all.filter((x) => x === i).length;
    if (n) el.createSpan({ attr: { "data-rung": String(i), "aria-label": r.about }, text: `${r.name}: ${n}` });
  });
};
export const demandsOf = (md) => (C.sectionOf(md, ["Требования"]) ?? "").split("\n").map((l) => l.match(/^\s*[-*]\s+(.+)$/)?.[1].trim()).filter(Boolean);
export const emptyFolders = () => ({
  "примеры/01 образец.md": "## Вход\nВставьте сюда кусок настоящего документа.\n\n## Правильный ответ\nВставьте сюда текст, который вас полностью устроит.\n",
});
export const READY_LOOK = [
  ["Сводка из почты", "mail", "Встречи и письма, где от вас чего-то ждут. Коротко, в Телеграм после вашего «да»"],
  ["Извлечь поля", "table-properties", "Из договора в строгую таблицу полей"],
  ["Проверить по правилам", "scale", "Факты достаёт модель, с вашей нормой сверяет код"],
  ["Разметить документ", "tags", "Каждому месту метки из вашей схемы"],
  ["Спросить документ", "message-circle-question", "Ответ это места из документа слово в слово"],
  ["Ответить по ТЗ", "mail-check", "На каждый вопрос из письма ответ и место, на котором он стоит"],
  ["Разметить по списку", "phone", "Тема, итог и следующий шаг разговора"],
  ["Разобрать на атомы", "atom", "Длинный текст на отдельные мысли словами автора"],
  ["Пост из текста", "scissors", "Ваш рассказ или расшифровка в короткий пост, вашими же словами"],
  ["Пост из атомов", "send", "Готовые мысли в короткий пост без новых фактов"],
  ["Пересчитать таблицу Excel", "table", "Просьба словами, новые итоги и готовая книга"],
].filter(([name]) => READY.has(name));
export const FIRST_READY = ["Спросить документ", "Пересчитать таблицу Excel", "Ответить по ТЗ"]; // видны на первом экране
// Первая сессия идёт на настоящем маленьком процессе, а не на странице с текстом.
export const EVERYDAY = ["загрузи", "найди", "напиши", "посчитай", "проверь", "сравни", "вызови", "сохрани"];
export const TOUR = {
  thought: "У меня есть отзывы покупателей, хочу отвечать на них тепло и коротко, но вечно обещаю лишнее, скидки там всякие",
  review: "Заказывала чайник, пришёл с трещиной на крышке, хотя упаковка была целая. Обидно, это был подарок маме.",
};
export const SAMPLE = { "Спросить документ": "Можно ли поднять цену и что с пени?", "Пересчитать таблицу Excel": "Аренда стала 200000" };
export const lastOf = (p) => (p.steps ? lastOf(p.steps.at(-1)) : p);
export const showOf = (p) => (lastOf(p).text ? (a) => T.answerText(lastOf(p).contract, a) : undefined);

export function withTimeout(promise, ms) {
  let id;
  const timer = new Promise((_, no) => {
    id = window.setTimeout(() => no(new Error("Сервер не ответил вовремя.")), ms);
  });
  return Promise.race([promise, timer]).finally(() => window.clearTimeout(id));
}

export const TILE = ["blue", "purple", "orange", "green", "pink", "cyan"];
export const AGENT_ICON = { планировщик: "route", сжиматель: "shrink", память: "brain", исполнитель: "pen-line", критик: "scan-eye" };
export const short = (s) => (s.length > 40 ? s.slice(0, 40).replace(/\s+\S*$/, "") : s);
export const iconOf = (kind) => L.GROUPS.find((g) => g.id === kind)?.icon ?? (kind === K.CHAIN ? "workflow" : kind === T.TEXT ? "text" : "puzzle");
// Насколько сделан пример, который сейчас в работе: по шагам процесса.
export const partOf = (now) => {
  const s = now?.states.at(-1);
  return s?.proc.text && s.at ? (s.at - 1) / s.proc.text.steps.length : 0;
};
export const whereNow = ({ now, rows, repeats }) => {
  const s = now.states.at(-1);
  return [`Пример ${rows.indexOf(now.row) + 1} из ${rows.length}`, repeats > 1 && `повтор ${now.repeat} из ${repeats}`, s?.proc.text && s.at && `шаг ${s.at} из ${s.proc.text.steps.length}`].filter(Boolean).join(", ");
};
// Что процесс даёт человеку, его словами. Имя переменной вроде «находки» никому ничего не скажет.
export const promiseOf = (p) => {
  if (p.steps) return p.steps.map((s) => s.name).join(" → ") || "Шагов пока нет";
  const ready = READY_LOOK.find(([name]) => name === p.name)?.[2];
  const want = p.phrase?.match(/получить\s+(.+?)(?:\.(?:\s|$)|,\s+не допускай)/i)?.[1];
  const said = want ? `Получите ${want}` : ready ?? p.phrase?.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? (p.phrase || `Отдаёт ${givesText(p)}`);
  return said.length > 110 ? `${said.slice(0, 108).replace(/\s+\S*$/, "")}…` : said;
};
export const givesText = (p) => {
  const c = K.signature(p).gives;
  if (!c) return "ничего";
  return `${c.many ? "список: " : ""}${c.fields.map((f) => f.title ?? f.name).join(", ")}`;
};

// Процесс внутри папки другого это его деталь, в списках она только мешает.
export const topOnly = (all) => all.filter((p) => !all.some((q) => q !== p && p.folder.startsWith(`${q.folder}/`)));
// Где процесс сейчас и что делать дальше. Одна дорожка на экране процесса и в боковой панели.
export function stageOf(p, lock) {
  const real = p.examples.filter((x) => !x.made).length;
  const done = [true, p.reports.length > 0, real >= lock.need, lock.ready];
  const at = done.indexOf(false);
  const next = ["", "запустите на своём материале", `примите верные ответы, есть ${real} из ${lock.need}`, "нажмите «Проверить»", ""];
  return { done, at, next: at < 0 ? "готов к работе" : next[at] };
}
export function drawPath(el, p, lock) {
  el.empty();
  const { done, at, next } = stageOf(p, lock);
  ["Сборка", "Запуск", "Верные ответы", "Замок"].forEach((text, i) => {
    const s = el.createSpan({ cls: "pc-stage", attr: { "data-state": done[i] ? "done" : i === at ? "now" : "wait" } });
    const n = s.createSpan("pc-stage-n");
    if (done[i]) setIcon(n, "check");
    else n.setText(String(i + 1));
    s.appendText(text);
  });
  el.createDiv({ cls: "pc-group-about", text: at < 0 ? "Процесс проверен, можно автоматизировать." : `Дальше: ${next}.` });
}
