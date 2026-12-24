// Контракт: какие поля в ответе и какого они вида. Живёт таблицей в спеке процесса.
// Код знает только виды полей. Что это за поля и о чём они, он не знает.

import { CHECKS, rub } from "./checks.mjs";

export const KINDS = {
  текст: "свободный текст",
  дословно: "кусок из документа, слово в слово",
  "один из": "выбор из готового списка",
  "несколько из": "всё, что подходит, из готового списка",
  число: "число",
  дата: "дата вида 31.12.2026",
  ...Object.fromEntries(Object.entries(CHECKS).map(([id, k]) => [id, k.say])),
};
const digitsOf = (s) => String(s).replace(/\D/g, "");
// Номер обязан стоять в материале: иначе после отказа модель подберёт цифру, при которой он сойдётся.
function codeWhy(c, f, r, source) {
  const v = r[f.name];
  const needs = CHECKS[f.kind].needs && c.fields.find((x) => x.kind === CHECKS[f.kind].needs);
  const res = CHECKS[f.kind].check(v, needs ? r[needs.name] : undefined);
  if (!res.ok) return res.why;
  const d = digitsOf(f.kind === "деньги" ? v.replace(/[.,]\d{2}(?!\d).*$/s, "") : v).slice(f.kind === "телефон" ? 1 : 0);
  return source === undefined || digitsOf(source).includes(d) ? null : "таких цифр в материале нет";
}
export const ROLES = { "": "не сверять", сверять: "сверять с примером", ключ: "узнавать запись по этому полю" };

const TABLE = ["Поля ответа"];
export const LISTS = new Set(["один из", "несколько из"]);

export function parseContract(md) {
  const rows = tableRows(sectionOf(md, TABLE) ?? "");
  const errors = [];
  const fields = rows.map(([name, kind = "", role = ""]) => {
    const [base, ...more] = kind.split(";").map((x) => x.trim());
    const f = { name: name.toLowerCase(), kind: base.toLowerCase(), options: [], empty: false, max: null, role: role.trim().toLowerCase() };
    const pick = base.match(/^один из\s*:\s*(.*)$/i);
    const some = base.match(/^несколько из\s*:\s*(.*)$/i);
    if (pick ?? some) Object.assign(f, { kind: pick ? "один из" : "несколько из", options: optionsOf((pick ?? some)[1]) });
    for (const m of more) {
      if (/^можно пусто$/i.test(m)) f.empty = true;
      else if (/^до \d+$/i.test(m)) f.max = Number(m.slice(3));
      else errors.push(`Поле «${name}»: непонятно «${m}»`);
    }
    if (!(f.kind in KINDS)) errors.push(`Поле «${name}»: нет такого вида «${base}». Бывают: ${Object.keys(KINDS).join(", ")}`);
    if (LISTS.has(f.kind) && f.options.length < 2) errors.push(`Поле «${name}»: нужно хотя бы два варианта`);
    if (!(f.role in ROLES)) errors.push(`Поле «${name}»: в последней колонке бывает только «сверять» или «ключ»`);
    return f;
  });
  if (!fields.length) errors.push("В инструкции нет таблицы «Поля ответа»");
  if (new Set(fields.map((f) => f.name)).size < fields.length) errors.push("Два поля с одним именем");
  if (fields.filter((f) => f.role === "ключ").length > 1) errors.push("Ключ может быть только один");
  return { fields, many: /^выход:\s*"?много записей/m.test(md), errors };
}

// Запятая внутри числа не делит: «не больше 0,1 %» это один вариант. «1,2,3» это три.
export const optionsOf = (s) => s.split(/^\s*\d+(\s*,\s*\d+){2,}\s*$/.test(s) ? /,/ : /(?<!\d),|,(?!\d)/).map((x) => x?.trim()).filter((x) => x && x !== ",");

export function kindText(f) {
  return [LISTS.has(f.kind) ? `${f.kind}: ${f.options.join(", ")}` : f.kind, f.about, f.max && `до ${f.max}`, f.empty && "можно пусто"].filter(Boolean).join("; ");
}

export function contractMd(fields) {
  return `| поле | вид | проверка |\n|---|---|---|\n${fields.map((f) => `| ${esc(f.name)} | ${esc(kindText(f))} | ${f.role} |`).join("\n")}`;
}

export const isPlain = (c) => !c.many && c.fields.length === 1 && c.fields[0].kind === "текст";

// Число, которого может не быть, это число или null. Если вместо null разрешить пустую строку, маленькая модель открывает кавычку и теряет все числа.
export function toSchema({ fields, many, most = 12 }) {
  const record = {
    type: "object",
    additionalProperties: false,
    required: fields.map((f) => f.name),
    properties: Object.fromEntries(
      fields.map((f) => [f.name, f.kind === "несколько из" ? { type: "array", minItems: f.empty ? 0 : 1, maxItems: f.options.length, items: { type: "string", enum: f.options } } : f.kind === "один из" ? { type: "string", enum: [...f.options, ...(f.empty ? [""] : [])] } : f.kind === "номера" && f.one ? { type: "string", enum: [...f.ids.map(String), ...(f.empty ? [""] : [])] } : f.kind === "число" ? (f.empty ? { anyOf: [{ type: "number" }, { type: "null" }] } : { type: "number" }) : { type: "string", maxLength: f.max ?? (most > 12 ? 200 : 3000) }]),
    ),
  };
  const key = fields.find((f) => f.role === "ключ" && f.kind === "один из");
  return many ? { type: "object", additionalProperties: false, required: ["записи"], properties: { записи: { type: "array", maxItems: key?.options.length ?? most, items: record } } } : record;
}

export function shape({ fields, many, most = 12 }) {
  const about = (f) => (({ текст: "текст", дословно: "точная копия места из материала", "один из": f.options.join(" | "), "несколько из": `список всего, что подходит: ${f.options.join(" | ")}`, число: "число", дата: "ДД.ММ.ГГГГ", номера: f.one ? "один номер" : "номера через запятую", деньги: "сумма, как в материале" })[f.kind] ?? CHECKS[f.kind]?.say) + (f.about ? `: ${f.about}` : "") + (f.max && !(f.kind in CHECKS) ? `, до ${f.max} знаков` : "") + (f.empty ? ", или пусто" : "");
  const one = Object.fromEntries(fields.map((f) => [f.name, about(f)]));
  const text = JSON.stringify(many ? { записи: [one, one] } : one);
  // Число без кавычек и в схеме, и в подсказке: иначе 9B открывает кавычку и теряет само число
  return text.replace(/:"число((?:[^"\\]|\\.)*?)(, или пусто)?"/g, (_, more, empty) => `:число${more}${empty ? " или null" : ""}`);
}

export const records = (c, answer) => (c.many ? answer.записи : [answer]);

// ---------- мелкая правка формы ----------
// Модель нашла верно, но написала «124 руб.» или «5 февраля 2027». Такое поправит код, переспрашивать незачем.
const MONTHS = ["янв", "фев", "мар", "апр", "ма", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
export function tidyValue(f, v, source) {
  if (f.kind === "несколько из") {
    // Порядок как в списке, повторы и чужие слова не нужны
    const got = (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => flat(x).replace(/[".]+$/g, ""));
    return f.options.filter((o) => got.includes(flat(o))).join(", ");
  }
  if (typeof v === "number" && f.kind === "число") return String(v).replace(".", ",");
  if (v === null) return "";
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (f.kind in CHECKS && t) {
    const res = CHECKS[f.kind].check(t);
    return res.ok ? (f.kind === "деньги" ? rub(res.value).replace(/\s*руб\.?$/, "") : res.value) : t;
  }
  if (f.kind === "число") {
    const all = t.match(/-?\d+(?:[ \u00a0]\d{3})*(?:[.,]\d+)?/g) ?? [];
    return all.length === 1 ? all[0] : t;
  }
  if (f.kind === "дата") {
    const two = (n) => String(n).padStart(2, "0");
    const day = t.toLowerCase().replace(/[«"„“](\d{1,2})[»"“”]/g, "$1");
    // Промежуток или две разные даты: какая нужна, код не знает. Пусть модель ответит ещё раз.
    const all = [...day.matchAll(/(?<!\d)(\d{1,2})\s+(янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)|\d{4}-\d{2}-\d{2}|(?<![\d./])\d{1,2}[./]\d{1,2}[./]\d{4}/g)].map(([x, d, m]) => (d ? [d, MONTHS.findIndex((y) => m.startsWith(y)) + 1] : x.includes("-") ? x.split("-").slice(1).reverse() : x.split(/[./]/)).slice(0, 2).map(Number).join("."));
    if (new Set(all).size > 1 || /(?<!\d)\d{1,2}\s*(?:по|до|и|-|–|—)\s*\d{1,2}\s+[а-я]/.test(day)) return t;
    let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}.${m[2]}.${m[1]}`;
    if ((m = t.match(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{4})/))) return `${two(m[1])}.${two(m[2])}.${m[3]}`;
    m = day.match(/(?<!\d)(\d{1,2})\s+([а-я]+)\s+(\d{4})/);
    const month = m ? MONTHS.findIndex((x) => m[2].startsWith(x)) : -1;
    return month >= 0 ? `${two(m[1])}.${two(month + 1)}.${m[3]}` : t;
  }
  if (f.kind === "номера") {
    // «3-5, 12» и «[3], [12]» это тоже номера
    const ids = [...t.matchAll(/(\d+)\s*[-–—]\s*(\d+)|(\d+)/g)].flatMap((m) => (m[3] ? [Number(m[3])] : f.ids.filter((n) => n >= Number(m[1]) && n <= Number(m[2]))));
    return [...new Set(ids)].join(", ");
  }
  if (f.kind === "один из") return f.options.find((o) => flat(o) === flat(t).replace(/^"|[".]+$/g, "")) ?? v;
  if (f.kind === "дословно" && f.source !== undefined) source = f.source;
  if (f.kind === "дословно" && !flat(source).includes(flat(t))) {
    const bare = t.replace(/^["«“„'\s-]+|["»”'\s]+$/g, "");
    return bare && flat(source).includes(flat(bare)) ? bare : v;
  }
  return v;
}
export function tidyAnswer(c, answer, source) {
  const list = c.many ? answer?.записи : answer && [answer];
  if (Array.isArray(list)) for (const r of list) if (r && typeof r === "object") for (const f of c.fields) if (f.name in r) r[f.name] = tidyValue(f, r[f.name], source);
  return answer;
}

// ---------- жёсткие проверки ----------
// Пробелы и вид кавычек не считаем отличием, слова считаем.
export const flat = (s) => String(s ?? "").normalize("NFC").replace(/[«»„“”"]/g, '"').replace(/[—–]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
export const same = (a, b) => {
  const f = (s) => flat(s).replace(/(\d) (?=\d)/g, "$1").replace(/^"|[."]+$/g, "");
  return f(a) === f(b);
};

// Модель иногда переписывает в ответ кусок задания.
// Текст документа не должен закрыть свой тег раньше времени и притвориться указанием.
export const inert = (s) => String(s).replace(/<(\/?)\s*(материал|вопрос)\s*>/giu, "‹$1$2›");
const SERVICE = /Вид ответа:|<\/?материал>|\{\s*"(ответ|записи)"\s*:/;


export function check(c, answer, source) {
  const list = c.many ? answer?.записи : answer && [answer];
  if (!Array.isArray(list) || list.some((r) => !r || typeof r !== "object" || Array.isArray(r))) return ["ответ не той формы"];
  const src = flat(source);
  const bad = [];
  list.forEach((r, i) => {
    const say = (f, why) => bad.push(`${c.many ? `запись ${i + 1}, ` : ""}«${f}»: ${why}`);
    Object.keys(r).filter((k) => !c.fields.some((f) => f.name === k)).forEach((k) => say(k.slice(0, 40), "лишнее поле"));
    for (const f of c.fields) {
      const v = r[f.name];
      if (typeof v !== "string") say(f.name, "поля нет");
      else if (!v.trim()) !f.empty && say(f.name, "пусто");
      else if (f.max && v.length > f.max) say(f.name, `длиннее ${f.max} знаков`);
      else if (f.kind === "текст" && SERVICE.test(v) && !SERVICE.test(source ?? "")) say(f.name, "попали служебные слова из задания, нужен только сам текст");
      else if (f.kind === "один из" && !f.options.includes(v)) say(f.name, `«${v.slice(0, 40)}» нет среди вариантов`);
      else if (f.kind === "дословно" && !(f.source === undefined ? src : flat(f.source)).includes(flat(v))) say(f.name, `такого места нет в ${f.source === undefined ? "документе" : "просьбе"}`);
      else if (f.kind === "число" && !/^-?\d[\d\s]*([.,]\d+)?$/.test(v.trim())) say(f.name, "это не число");
      else if (f.kind === "номера" && v.split(",").some((n) => !f.ids.includes(Number(n)))) say(f.name, `бывают только номера от ${f.ids[0]} до ${f.ids.at(-1)}`);
      else if (f.kind === "номера" && f.one && v.includes(",")) say(f.name, "нужен один номер");
      else if (f.kind === "дата" && !isDate(v.trim())) say(f.name, "это не дата вида 31.12.2026");
      else if (f.kind in CHECKS) {
        const why = codeWhy(c, f, r, source);
        if (why) say(f.name, why);
      }
    }
  });
  if (bad.length) return bad;
  const key = c.fields.find((f) => f.role === "ключ");
  const ids = list.map((r) => (key ? flat(r[key.name]) : flat(JSON.stringify(r))));
  if (!c.most && new Set(ids).size < ids.length) bad.push("есть повторы");
  return bad;
}

// Одно негодное поле не губит остальные: его очищаем и называем, прочее отдаём.
export function mend(c, answer, source) {
  const list = c.many ? answer?.записи : answer && [answer];
  if (!Array.isArray(list) || !list.length || list.some((r) => !r || typeof r !== "object" || Array.isArray(r)) || c.fields.length < 2) return null;
  const cleared = new Set();
  const rows = list.map((r) => Object.fromEntries(c.fields.map((f) => {
    const one = { [f.name]: r[f.name] };
    const bad = check({ many: false, fields: [{ ...f, role: "" }] }, one, source).length > 0;
    if (bad) cleared.add(f.name);
    return [f.name, bad ? "" : r[f.name]];
  })));
  const key = c.many && c.fields.find((f) => f.role === "ключ");
  const seen = new Set();
  const kept = rows.filter((r) => {
    const id = key ? flat(r[key.name]) : flat(JSON.stringify(r));
    return c.fields.some((f) => r[f.name].trim()) && !(key && !id) && !seen.has(id) && seen.add(id);
  });
  return kept.length ? { answer: c.many ? { записи: kept } : kept[0], cleared: [...cleared] } : null;
}

function isDate(v) {
  const m = v.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1;
}

// ---------- сравнение с правильным ответом ----------
// null значит «оценивает человек»
export function compare(c, answer, expected, source) {
  const key = c.fields.find((f) => f.role === "ключ");
  const checked = c.fields.filter((f) => f.role === "сверять");
  if (!expected || (!key && !checked.length)) return null;
  const got = records(c, answer);
  const has = (e, f) => e[f.name] !== undefined; // в старом примере нового поля ещё нет: его не сверяем
  const title = (r) => String(r[c.fields[0].name] ?? "").slice(0, 60);
  const wrong = (g, e) => checked.filter((f) => has(e, f) && !same(tidyValue(f, g[f.name]), f.kind === "несколько из" ? tidyValue(f, e[f.name]) : e[f.name])).map((f) => `${f.name}: получено «${g[f.name] || "пусто"}», а нужно «${e[f.name] || "пусто"}»`);
  if (!c.many) {
    const notes = wrong(got[0], expected[0] ?? {});
    const total = checked.filter((f) => has(expected[0] ?? {}, f)).length;
    if (!total) return null;
    const right = total - notes.length;
    return { total, right, typed: right, extra: 0, given: 1, notes };
  }
  const src = flat(source);
  const place = (v) => {
    const q = flat(v);
    const at = q ? src.indexOf(q) : -1;
    return at < 0 ? null : [at, at + q.length];
  };
  const near = (g, e) => {
    if (!key) return 1 - wrong(g, e).length / checked.length;
    if (key.kind !== "дословно") return same(g[key.name], e[key.name]) ? 1 : 0;
    const [a, b] = [place(g[key.name]), place(e[key.name])];
    return a && b ? Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) / Math.min(a[1] - a[0], b[1] - b[0]) : 0;
  };
  const pairs = expected.flatMap((e, i) => got.map((g, j) => ({ i, j, near: near(g, e), bad: wrong(g, e) }))).filter((p) => p.near >= 0.5).sort((a, b) => b.near - a.near || a.bad.length - b.bad.length);
  const [ei, gj] = [new Set(), new Set()];
  const notes = [];
  let typed = 0;
  for (const p of pairs) {
    if (ei.has(p.i) || gj.has(p.j)) continue;
    ei.add(p.i);
    gj.add(p.j);
    if (p.bad.length) notes.push(...p.bad.map((b) => `${title(expected[p.i])}: ${b}`));
    else typed++;
  }
  return {
    total: expected.length, right: ei.size, typed, extra: got.length - gj.size, given: got.length,
    notes: [...expected.filter((_, i) => !ei.has(i)).map((e) => `не найдено: ${title(e)}`), ...got.filter((_, j) => !gj.has(j)).map((g) => `лишнее: ${title(g)}`), ...notes],
  };
}

// ---------- сборка ответа из частей документа ----------
export function merge(c, answers) {
  const join = (list) => {
    const out = { ...list[0] };
    for (const r of list.slice(1))
      for (const { name, kind } of c.fields) {
        const [a, b] = [out[name] ?? "", r[name] ?? ""];
        if (!a.trim()) out[name] = b;
        else if (kind === "несколько из") out[name] = tidyValue(c.fields.find((f) => f.name === name), `${a}, ${b}`);
        else if (b.trim() && kind === "текст" && isPlain(c)) out[name] = `${a}\n\n${b}`;
        else if (b.trim() && !a.split(" / ").some((x) => same(x, b))) {
          // дословные куски о разном не спорят, спорят значения
          if (kind !== "дословно" || c.fields.find((f) => f.name === name).role === "сверять") {
            out[name] = `${a} / ${b}`;
            (out.спорно ??= []).push(name);
          }
        }
      }
    return out;
  };
  if (!c.many) return join(answers);
  const all = answers.flatMap((a) => a.записи);
  const key = c.fields.find((f) => f.role === "ключ" && f.kind === "один из");
  if (!key) return { записи: all };
  return { записи: key.options.map((o) => all.filter((r) => r[key.name] === o)).filter((l) => l.length).map(join) };
}

// ---------- запись <-> заметка ----------
const esc = (s) => String(s ?? "").replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
const line = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const keys = (c, r) => [...c.fields.map((f) => f.name), ...(r.файл && !c.fields.some((f) => f.name === "файл") ? ["файл"] : [])];

export function recordMd(c, r) {
  if (isPlain(c)) return r[c.fields[0].name];
  const [first, ...rest] = keys(c, r);
  const list = (names) => names.map((k) => `- **${k}:** ${line(r[k])}`).join("\n");
  return c.many ? `### ${line(r[first]) || "без имени"}\n${list(rest)}`.trim() : list([first, ...rest]);
}

export function answerMd(c, answer) {
  if (!answer) return "_Ответа нет._";
  return records(c, answer).map((r) => recordMd(c, r)).join("\n\n") || "_Записей нет._";
}

export function tableMd(c, rows) {
  const head = c.fields.map((f) => f.name);
  return [`| файл | ${head.map(esc).join(" | ")} |`, `|${"---|".repeat(head.length + 1)}`, ...rows.map(({ name, answer }) => `| ${esc(name)} | ${head.map((h) => esc(answer?.[h])).join(" | ")} |`)].join("\n");
}

export function parseRecords(c, md) {
  const text = md.trim();
  if (!text) return null;
  if (isPlain(c)) return [{ [c.fields[0].name]: text }];
  const names = c.fields.map((f) => f.name);
  const blank = () => Object.fromEntries(names.map((n) => [n, ""]));
  const rows = tableRows(text, true);
  if (rows.length) return rows.slice(1).map((r) => ({ ...blank(), ...Object.fromEntries(rows[0].map((h, i) => [h.toLowerCase(), r[i] ?? ""])) }));
  const blocks = /^### /m.test(text) ? text.split(/^### /m).slice(1) : /^- \*\*/m.test(text) ? [`\n${text}`] : [];
  return blocks.map((b) => {
    const [title, ...rest] = b.split("\n");
    const r = blank();
    if (title.trim()) r[names[0]] = title.trim();
    let k = null;
    for (const l of rest) {
      const m = l.match(/^- \*\*([^:*]+):\*\*\s*(.*)$/);
      if (m) r[(k = m[1].trim().toLowerCase())] = m[2].trim();
      else if (k && l.trim()) r[k] = `${r[k]} ${l.trim()}`.trim();
    }
    return r;
  });
}

export function sampleMd(c) {
  if (isPlain(c)) return "Вставьте сюда текст, который вас полностью устроит.";
  return recordMd(c, Object.fromEntries(c.fields.map((f) => [f.name, f === c.fields[0] && c.many ? `Сюда ${f.name}` : ""])));
}

// ---------- мелочи разбора заметок ----------
export const body = (md) => md.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "");

export function sectionOf(md, names) {
  const lines = body(md).split("\n");
  const from = lines.findIndex((l) => names.some((n) => flat(l) === flat(`## ${n}`)));
  if (from < 0) return null;
  let to = lines.findIndex((l, i) => i > from && /^## /.test(l));
  if (to < 0) to = lines.length;
  return lines.slice(from + 1, to).join("\n").trim();
}

export function tableRows(md, head = false) {
  const rows = md.split("\n").filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((x) => x.replaceAll("\\|", "|").trim()));
  if (rows.length < 2) return [];
  const data = rows.slice(2).filter((r) => r.some(Boolean));
  return head ? [rows[0], ...data] : data.filter((r) => r[0]);
}
