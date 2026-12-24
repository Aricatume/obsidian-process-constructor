// Что процесс берёт снаружи и отдаёт наружу. Правила здесь, сама сеть в mail.mjs и telegram.mjs, кнопки в ui.
// Строки «Достань письма…» и «Отправь…» добавляет код по словам мысли: маленькую модель об этом не спрашиваем.
import { LINKS } from "./links.mjs";
import { outside } from "./outside.mjs";
import { parseText } from "./text.mjs";

const low = (s) => s.toLowerCase().replaceAll("ё", "е").trim();
const SPAN = [[/(?<!\p{L})(?:сегодня\p{L}*|за\s+(?:день|сутки))(?!\p{L})/iu, 1], [/вчера/iu, 2], [/недел[юиея]/iu, 7], [/месяц/iu, 30]];

// «Сделай презентацию для соседей, до 5 слайдов». Презентацию-источник («из презентации», «о презентации») не путаем с целью.
const DECK = /(?<!(?<!\p{L})(?:из|по|о|об|к|на|для|от)\s+(?:\p{L}+(?:ой|ей|ую|юю|их|ых)\s+)?)(?:презентаци[юия]|слайды|powerpoint|pptx)(?!\p{L})/iu;
const deckOf = (text) => DECK.test(text) && ([text.match(/для\s+(?:тех[^.;]*|[^.,;\n]+)/iu)?.[0], text.match(/(?:до\s+|не\s+больше\s+)?\d{1,2}\s+слайд\p{L}*/iu)?.[0]].filter(Boolean).join(", ") || "для тех, кто слышит об этом впервые, до 10 слайдов");
export const deckLines = (wish) => ["Достань материал как «текст».", `Построй слайды «слайды» по «текст»: ${wish}.`, "Построй «презентация» по «слайды».", "Сохрани «презентация»."];
// «Где договор спорит сам с собой», «найди противоречия в протоколах», «что сейчас действует после всех правок»: это карта документа
const PAPER = "(?:документ|договор|протокол|отч[её]т|положени|регламент|приложени|техзадани|расшифровк)\\p{L}*";
export const MAP = new RegExp(`(?<!\\p{L})карт[уа]\\s+(?:\\p{L}+\\s+)?${PAPER}|(?:противоречи|нестыков|спор(?:ит|ят)\\s+сам)[^.!?\\n]*${PAPER}|${PAPER}[^.!?\\n]*(?:противоречи|нестыков|спор(?:ит|ят)\\s+сам)|что[^.!?\\n]*(?:сейчас|теперь|в итоге)\\s+действует`, "iu");
export const MAP_LINES = ["Достань материал как «документ».", "Построй карту «карта» по «документ».", "Сохрани «карта»."];

// Боту писать можно, и это он прочитает: «собери сообщения боту», «что написали в бот». Личные переписки ему не видны.
const BOT = /(?:сообщени|вопрос|заявк|заметк)\p{L}*\s+(?:(?:мо|наш|сво)\p{L}+\s+)?(?:бот[ау]|из\s+бота|от\s+бота)(?!\p{L})|(?:пишут|написали|написал[иа]?|присла\p{L}+|кида\p{L}+)\s+(?:\p{L}+\s+)?(?:в\s+)?бот[ау]?(?!\p{L})/iu;

// Мысль -> { letters: { days, from }, send }. Нет слов о почте или Телеграме, значит и подключать нечего.
export function wantsOf(text) {
  const ids = outside(text).map((o) => o.id);
  const days = Number(text.match(/за\s+(?:последни[ей]\s+)?(\d{1,3})\s+(?:дн|день|сут)/iu)?.[1]) || (SPAN.find(([re]) => re.test(text))?.[1] ?? (/(?<!\p{L})(?:кажд\p{L}+\s+(?:день|утро|вечер|час)|по\s+(?:утрам|вечерам|будням)|раз\s+в\s+(?:день|час)|ежедневн|ежечасн)/iu.test(text) ? 1 : 7));
  const from = [...new Set(text.match(/(?<=(?:^|\s)(?:от|с)\s+)[^\s,;«»"]+@[^\s,;«»"]+\p{L}/giu) ?? [])];
  const fresh = /(?<!\p{L})(?:новы[ехм]\p{L}*\s+(?:письм|сообщен)|кажд(?:ый|ую|ое|ые)\s+(?:день|утро|вечер|час|недел|понедел)|раз\s+в\s+(?:час|день)|по\s+(?:утрам|вечерам|будням)|ежедневн|ежечасн)/iu.test(text) && { fresh: true };
  const chat = BOT.test(text);
  return { letters: ids.includes("почта") ? { days, from, ...(/вложен|прикрепл|(?<!\p{L})файл/iu.test(text) && { files: true }), ...fresh } : chat ? { days, from: [], what: "сообщения", place: "Телеграма", ...fresh } : null, send: ids.includes("телеграм"), ...(deckOf(text) && { deck: deckOf(text) }), ...(MAP.test(text) && { map: true }) };
}

const dayWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? "день" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "дня" : "дней");
export const lettersLine = ({ days, from = [], files = false, fresh = false, what = files ? "письма с файлами" : "письма", place = "почты", as = "письма" }) => `Достань ${fresh ? "новые " : ""}${what} из «${place}» за ${days} ${dayWord(days)}${from.length ? ` от ${from.map((x) => `«${x}»`).join(" и ")}` : ""} как «${as}».`;

export function wire(lines, want) {
  let out = [...lines];
  const steps = parseText(out.map((l, i) => `${i + 1}. ${l}`).join("\n"));
  if (want.letters && !steps.some((s) => s.letters)) {
    const at = steps.findIndex((s) => s.op === "загрузи" && !s.link && !s.book && !s.memory);
    if (at >= 0) out[at] = lettersLine({ ...want.letters, as: steps[at].name });
  }
  if (want.send && !steps.some((s) => s.op === "отправь")) {
    const last = steps.findLast((s) => s.op === "сохрани" && s.from?.length);
    if (last) out = [...out, `Отправь «${last.from.at(-1)}» в «Телеграм».`];
  }
  return out;
}

// «почты» это единственная подключённая почта, «Gmail» это подключение с таким именем.
export function linkFor(place, links) {
  const name = low(place);
  const exact = links.find((l) => low(l.name) === name);
  if (exact) return exact;
  const group = /^(почт|mail)/.test(name) ? "источник" : /^(телег|telegram|тг)/.test(name) ? "получатель" : null;
  return group ? links.find((l) => LINKS[l.kind]?.role === group && !LINKS[l.kind].events) ?? null : null;
}
const ROLE = { события: "источник", сообщения: "получатель", письма: "источник", встречи: "источник" };
// what: за чем идём. По нему видно, что предлагать, если подключения нет.
export const placesOf = (steps) => [...new Map(steps.filter((s) => s.letters || s.op === "отправь").map((s) => {
  const role = s.letters ? ROLE[s.letters] : "получатель";
  return [`${role} ${low(s.place)}`, { role, place: s.place, what: s.letters ?? "отправка" }];
})).values()];
