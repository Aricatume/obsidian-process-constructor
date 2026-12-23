// Что процесс берёт снаружи и отдаёт наружу. Правила здесь, сама сеть в mail.mjs и telegram.mjs, кнопки в ui.
// Строки «Загрузи письма…» и «Отправь…» добавляет код по словам мысли: маленькую модель об этом не спрашиваем.
import { LINKS } from "./links.mjs";
import { outside } from "./outside.mjs";
import { parseText } from "./text.mjs";

const low = (s) => s.toLowerCase().replaceAll("ё", "е").trim();
const SPAN = [[/(?<!\p{L})(?:сегодня\p{L}*|за\s+(?:день|сутки))(?!\p{L})/iu, 1], [/вчера/iu, 2], [/недел[юиея]/iu, 7], [/месяц/iu, 30]];

// Мысль -> { letters: { days, from }, send }. Нет слов о почте или Телеграме, значит и подключать нечего.
export function wantsOf(text) {
  const ids = outside(text).map((o) => o.id);
  const days = Number(text.match(/за\s+(?:последни[ей]\s+)?(\d{1,3})\s+(?:дн|день|сут)/iu)?.[1]) || (SPAN.find(([re]) => re.test(text))?.[1] ?? 7);
  const from = [...new Set(text.match(/(?<=(?:^|\s)(?:от|с)\s+)[^\s,;«»"]+@[^\s,;«»"]+\p{L}/giu) ?? [])];
  return { letters: ids.includes("почта") ? { days, from } : null, send: ids.includes("телеграм") };
}

const dayWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? "день" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "дня" : "дней");
export const lettersLine = ({ days, from = [], what = "письма", place = "почты", as = "письма" }) => `Загрузи ${what} из «${place}» за ${days} ${dayWord(days)}${from.length ? ` от ${from.map((x) => `«${x}»`).join(" и ")}` : ""} как «${as}».`;

export function wire(lines, want) {
  let out = [...lines];
  const steps = parseText(out.map((l, i) => `${i + 1}. ${l}`).join("\n"));
  if (want.letters && !steps.some((s) => s.letters)) {
    const at = steps.findIndex((s) => s.op === "загрузи" && !s.link && !s.book);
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
  return group ? links.find((l) => LINKS[l.kind]?.role === group) ?? null : null;
}
export const placesOf = (steps) => [...new Map(steps.filter((s) => s.letters || s.op === "отправь").map((s) => [`${s.letters ? "источник" : "получатель"} ${low(s.place)}`, { role: s.letters ? "источник" : "получатель", place: s.place }])).values()];
