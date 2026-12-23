// Справочник текста: длинное делится на пронумерованные места, у каждого есть адрес.
// Модель называет только номера, а слова собирает код. Поэтому выдумать или исказить место нельзя.
import { blocks } from "./normalize.mjs";

const SIZE = 220; // короткие соседние предложения одного абзаца держатся вместе

export function places(text, file = "") {
  const out = [];
  let head = "";
  const add = (t, line, own) => {
    for (const x of t.trim().match(/[\s\S]{1,2000}/g) ?? []) out.push({ id: out.length + 1, text: x, head, line, own });
  };
  for (const b of blocks(text, file)) {
    const lines = b.text.split("\n");
    if (b.form !== "текст") {
      // журнал, таблица, переписка: место это строка, код держится кусками между пустыми строками
      if (b.form !== "код" && b.form !== "данные") lines.forEach((l, i) => /^\s*\|?[\s:|-]*-{3}[\s:|-]*$/.test(l) || add(l, b.from + i, b));
      else {
        let from = 0;
        for (let i = 0; i <= lines.length; i++)
          if (i === lines.length || !lines[i].trim()) {
            add(lines.slice(from, i).join("\n"), b.from + from, b);
            from = i + 1;
          }
      }
      continue;
    }
    lines.forEach((l, i) => {
      if (/^\s*%%.*%%\s*$|^\*\*Стр \d+, таблица \d+\*\*$/.test(l)) return; // пометки Obsidian и подписи к таблицам из PDF ставим мы сами
      const h = l.match(/^#{1,6}\s+(.+)/);
      if (h) return void (head = h[1].trim());
      const own = `${b.from}:${i}`;
      for (const s of l.split(/(?<=[.!?…])\s+(?=[\p{Lu}\d«"—-])/u)) {
        const last = out.at(-1);
        if (last?.own === own && last.text.length + s.length < SIZE) last.text += ` ${s.trim()}`;
        else add(s, b.from + i, own);
      }
    });
  }
  return out;
}

// Абзац целиком: внутри него автор уже связал фразы сам, поэтому ничего не отрывается от своего «она» и «поэтому».
// Имя говорящего в расшифровке снимается, реплики и заголовки в пару слов не место.
export function paragraphs(text, file = "") {
  const out = [];
  for (const p of places(text, file)) {
    const talk = p.own?.form === "переписка";
    const t = talk ? p.text.replace(/^[^:\n]{1,40}:\s+/, "") : p.text;
    const last = out.at(-1);
    if (typeof p.own === "string" && last?.own === p.own) last.text += ` ${t}`;
    else if (talk ? t.length >= 25 : t.length >= 40 || !/^[^.!?…]*[.!?…]?$/.test(t)) out.push({ ...p, id: out.length + 1, text: t });
  }
  return out;
}

// Фразы одного абзаца. Нужны, чтобы вычеркнуть лишнюю, не трогая остальных.
export const phrases = (text) => text.split(/(?<=[.!?…])\s+(?=[\p{Lu}\d«"—-])/u).filter((x) => x.trim());

// Код вычёркивает готовые слова: в начале фразы или между запятыми. Середину фразы не трогает, чтобы не сломать её.
export function strike(text, words) {
  const list = words.map((w) => w.trim()).filter(Boolean).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!list.length) return text;
  const any = list.join("|");
  // «Третье место» это не вводное слово: после слова из списка должна стоять запятая или точка. Обороты на «что» снимаются и без неё.
  const open = list.filter((w) => /\sчто$/i.test(w)).join("|");
  const start = new RegExp(`^(?:${open ? `(?:${open})\\s+|` : ""}(?:${any})(?:,\\s+(?:и\\s+)?(?!(?:что|чтобы|котор\\p{L}*|чем|как)(?!\\p{L}))|\\s*[.!…]+$))`, "iu");
  const mid = new RegExp(`,\\s+(?:${any}),(?=\\s+(\\p{L}+))`, "giu");
  return text.split("\n").map((l) => phrases(l).map((x) => {
    const cut = x.replace(mid, (_, next) => (/^(что|чтобы|котор\p{L}*|где|когда|если|а|но|как)$/iu.test(next) ? "," : "")).replace(start, "").trim();
    return cut && cut !== x ? cut[0].toUpperCase() + cut.slice(1) : cut;
  }).filter(Boolean).join(" ")).join("\n");
}

// «не больше трёх абзацев»: модель называет самые нужные абзацы по номерам. Предел держит код.
const FEW = { одного: 1, двух: 2, трёх: 3, трех: 3, четырёх: 4, четырех: 4, пяти: 5 };
export function fewOf(text) {
  const m = text.match(/^не больше ([\dа-яё]+) абзац(?:а|ев)[,:.]?\s+(.+)$/is);
  const max = m && (Number(m[1]) || FEW[m[1].toLowerCase()]);
  return max ? { max, what: m[2].trim() } : null;
}
export const fewSpec = ({ max, what }, question = "") => `## Задача
${question ? `Собираем короткий текст: «${question}». ` : ""}${what[0].toUpperCase()}${what.slice(1)}${/[.!?]$/.test(what) ? "" : "."}

Назови ${max === 1 ? "один номер" : `до ${max} номеров через запятую, начиная с самого важного`}. Если не подходит ни один, верни пустую строку.`;

export const addressOf = (p) => [p.head, p.where || `строка ${p.line}`].filter(Boolean).join(", ");

export function windows(list, size, most = Infinity) {
  const out = [];
  let n = Infinity;
  for (const p of list) {
    if (n + p.text.length > size || out.at(-1).length >= most) {
      out.push([]);
      n = 0;
    }
    out.at(-1).push(p);
    n += p.text.length + 6;
  }
  return out;
}

export function numberedPlaces(list) {
  let head = null;
  return list.map((p) => {
    const top = p.head !== head && p.head ? `## ${p.head}\n` : "";
    head = p.head;
    return `${top}[${p.id}] ${p.text}`;
  }).join("\n");
}

// Про каждое место модель отвечает отдельно: «да» или «нет». Промолчать про место нельзя, поэтому потерь меньше, чем в списке номеров.
// Под чужой вопрос слова другие: если просить «место, которое нужно», модель на узкий вопрос отвечает «нет» везде.
export const pickSpec = (what, question = "") => question ? `## Задача
Человек спросил: «${question}»
Про каждое место реши, поможет ли оно ответить. Ищем: ${what}.

## Правила
- «да»: из места видно ответ или хотя бы его часть, даже если слова в вопросе другие. Условие или исключение, которое меняет ответ, тоже «да».
- «нет»: место о другом.
- Ответь про каждый номер.` : `## Задача
Про каждое место реши, нужно ли оно. Нужно: ${what}.

## Правила
- «да»: в месте об этом говорится прямо, или это там меняется, или там сказано условие, причина или исключение.
- «да» и там, где нужного слова нет, но без этого места ответ не получится: сколько прибавилось или убыло, чему равно то, на что ссылаются.
- «нет»: место о другом, даже если оно рядом с нужным.
- Ответь про каждый номер.`;

// «Можно ли поднять цену и что с пени?» это два вопроса. Вместе маленькая модель видит только один из них.
const ASKS = "что|кто|кого|кому|чей|когда|сколько|как|какой|какая|какое|какие|каков\\p{L}*|где|куда|откуда|почему|зачем|чем|можно|нужно|должен|должна|должны|есть|будет";
export function questionsOf(text) {
  const parts = String(text).split(/(?<=\?)\s+|\n+/).flatMap((x) => {
    const some = x.split(new RegExp(`,?\\s+(?:и|а|а также)\\s+(?=(?:${ASKS})(?!\\p{L}))`, "iu"));
    const whole = some.every((y) => y.trim().split(/\s+/).length > 1) && !some.slice(1).some((y) => /(?<!\p{L})(он|она|оно|они|его|её|ее|их|ему|ей|им|это|этого|там|тогда)(?!\p{L})/iu.test(y));
    return whole ? some : [x];
  }).map((x) => x.trim().replace(/^[-*]\s+/, "").replace(/[?.\s]+$/, "")).filter(Boolean);
  return parts.length > 1 && parts.length <= 5 ? parts.map((x) => `${x[0].toUpperCase()}${x.slice(1)}?`) : [String(text).trim()];
}

// Рядом с «за просрочку оплаты пени 0,1 %» стоит «за просрочку услуг пени 0,5 %». Спросили про пени, значит нужны обе,
// а модель часто берёт одну. Берём место, если в нём то же слово из вопроса и оно сказано почти теми же словами.
const roots = (t) => [...new Set((t.toLowerCase().replaceAll("ё", "е").match(/\p{L}{3,}/gu) ?? []).map((w) => w.slice(0, 5)))];
export function twins(question, list, got) {
  const asked = roots(question).filter((w) => w.length > 3);
  const like = (a, b) => a.filter((w) => b.includes(w)).length / Math.min(a.length, b.length);
  const taken = got.map((p) => roots(p.text));
  return list.filter((p) => {
    if (got.some((g) => g.id === p.id)) return false;
    const r = roots(p.text);
    return taken.some((t) => like(r, t) >= 0.5 && asked.some((w) => r.includes(w) && t.includes(w)));
  });
}

export const pickContract = (list) => ({ many: false, errors: [], fields: list.map((p) => ({ name: String(p.id), kind: "один из", options: ["да", "нет"], empty: false, max: null, role: "" })) });
export const chosen = (list, answer) => list.filter((p) => answer?.[p.id] === "да");

// Второй взгляд, если под вопрос не нашлось ничего: тут модель называет номера. Ошибаются эти два способа в разных местах.
export const againSpec = (question) => `## Задача
Человек спросил: «${question}»
Назови номера мест, по которым можно ответить, полностью или частично.

## Правила
- Слова в месте и в вопросе могут отличаться, смотри на смысл.
- Бери и место с условием или исключением, которое меняет ответ.
- Места о другом не бери. Если ответа нет нигде, верни пустую строку.`;
export const againContract = (list) => ({ many: false, errors: [], fields: [{ name: "номера", kind: "номера", ids: list.map((p) => p.id), options: [], empty: true, max: 400, role: "" }] });
export const chosenAgain = (list, answer) => {
  const ids = new Set(String(answer?.номера ?? "").split(",").map(Number));
  return list.filter((p) => ids.has(p.id));
};

// Когда ответа нет нигде, второй взгляд всё равно называет какие-нибудь номера. Поэтому каждое названное место подтверждаем отдельно.
export const sameSpec = (question) => `## Задача
Человек спросил: «${question}»
Про каждое место скажи, о том ли оно, о чём спрашивают.

## Правила
- «об этом»: в месте есть число, срок, запрет, условие или факт про то же самое, даже если вывод надо сделать самому.
- «о другом»: в месте говорится про другой предмет, хотя слова могут быть похожи.`;
export const sameContract = (list) => ({ many: false, errors: [], fields: list.map((p) => ({ name: String(p.id), kind: "один из", options: ["об этом", "о другом"], empty: false, max: null, role: "" })) });
export const same = (list, answer) => list.filter((p) => answer?.[p.id] === "об этом");
