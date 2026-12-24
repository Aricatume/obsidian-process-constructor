// Обработчик входа. Любую кучу раскладывает на куски одного вида и помнит, откуда каждый взят.
// Модель здесь не нужна: вид узнаётся по устройству строк.
import { split } from "./run.mjs";

export const FORMS = {
  текст: { name: "Текст", icon: "text" },
  переписка: { name: "Переписка", icon: "messages-square" },
  код: { name: "Код", icon: "code" },
  таблица: { name: "Таблицы", icon: "table" },
  данные: { name: "Данные", icon: "braces" },
  журнал: { name: "Журналы", icon: "scroll-text" },
};

const BY_EXT = {
  код: "py js mjs ts tsx jsx java kt go rs c h cpp cs rb php sh sql css html vue swift lua r ps1",
  данные: "json jsonl xml yaml yml toml ini",
  таблица: "csv tsv",
  журнал: "log",
  текст: "md txt pdf xlsx docx docm dotx",
};
const formOf = (ext) => Object.keys(BY_EXT).find((k) => BY_EXT[k].split(" ").includes(ext));
export const EXTENSIONS = Object.values(BY_EXT).join(" ").split(" ");

// Файл из старой программы часто лежит в windows-1251. Если байты не складываются в UTF-8, читаем по-старому.
export function decode(bytes) {
  const b = new Uint8Array(bytes);
  const as = (name, fatal = false) => new TextDecoder(name, { fatal }).decode(b);
  if (b[0] === 0xff && b[1] === 0xfe) return as("utf-16le");
  if (b[0] === 0xfe && b[1] === 0xff) return as("utf-16be");
  try {
    return as("utf-8", true);
  } catch {
    return as("windows-1251");
  }
}

const CODE = [
  /[;{}]\s*$/,
  /^\s*(def|class|import|from|function|const|let|var|return|async|await|export|public|private|static|void|fn|func|package|using|namespace|elif|except|with|raise|yield|lambda|print|SELECT|INSERT|UPDATE|DELETE FROM|CREATE|ALTER|FROM|WHERE|JOIN)\b/,
  /^\s*(else:|try:|finally:|#include\b|#!\/)/,
  /^\s*(if|for|while|switch|catch)\b.*[:{(]\s*$/,
  /=>|===?|!==?|\+=|&&|\|\||::|->/,
  /^\s*[\w.[\]]+\s*=\s*\S/,
  /^\s*[\w.]+\([^)]*\)\s*;?$/,
  /^\s*(\/\/|\/\*|\*\/|<\/?[a-z][\w-]*[^>]*>\s*$)/i,
  /^\s*(\$|npm|pip|git|docker|curl|cd|sudo|ollama)\s\S/,
];
const cyrillic = (l) => (l.match(/[а-яё]/gi)?.length ?? 0) / (l.match(/\p{L}/gu)?.length || 1);
const isCode = (l) => CODE.some((r) => r.test(l)) && (cyrillic(l) < 0.6 || /["'`#]|\/\//.test(l));
const STAMP = /^\s*\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\d{2}[./]\d{2}[./]\d{2,4},? \d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2}[.,]?\d*\]?\s+(\[|DEBUG|INFO|WARN|ERROR))/;
const LEVEL = /^\s*\[?(TRACE|DEBUG|INFO|WARN(ING)?|ERROR|FATAL)\b/;
const SAYS = /^\s*(?:\[?(?:\d{1,2}[./]\d{1,2}[./]\d{2,4},?\s*)?(\d{1,2}:\d{2})(?::\d{2})?\]?\s*[-–—]?\s*)?([\p{Lu}@][\p{L}\d_.]*(?:\s[\p{Lu}][\p{L}.]*){0,2}):\s+\S/u;

function isJson(text) {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function isTable(lines) {
  if (lines.length > 1 && lines.every((l) => l.includes("|")) && /^\s*\|?\s*:?-{2,}/.test(lines[1])) return true;
  if (lines.length < 3) return false;
  return ["\t", ";", ","].some((d) => {
    const n = lines.map((l) => l.split(d).length);
    const cells = lines.flatMap((l) => l.split(d));
    return n[0] > (d === "," ? 2 : 1) && n.every((x) => x === n[0]) && cells.reduce((s, x) => s + x.trim().length, 0) / cells.length < 40;
  });
}

function isTalk(lines) {
  const said = lines.map((l) => l.match(SAYS)).filter(Boolean);
  if (said.length < 2 || said.length < lines.length * 0.4) return false;
  // «Сумма: 5» это поле, а не собеседник: собеседники повторяются или пишут со временем
  return said.filter((m) => m[1]).length >= 2 || new Set(said.map((m) => m[2])).size < said.length;
}

function guess(lines) {
  const some = lines.filter((l) => l.trim());
  if (!some.length) return null;
  const share = (f) => some.filter(f).length / some.length;
  if (isJson(some.join("\n"))) return "данные";
  if (share((l) => STAMP.test(l) || LEVEL.test(l)) >= 0.5) return "журнал";
  if (isTable(some)) return "таблица";
  if (isTalk(some)) return "переписка";
  if (/^\s*<\?xml/.test(some[0])) return "данные";
  if (!/^#{1,6} \S/.test(some[0]) && share(isCode) >= 0.5) return "код";
  return "текст";
}

// Куски вместе всегда дают исходный текст: ничего не теряется и не меняется.
export function blocks(text, file = "") {
  const ext = file.match(/\.([^.]+)$/)?.[1].toLowerCase() ?? "";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const whole = formOf(ext);
  if (whole && whole !== "текст") return [{ file, form: whole, from: 1, to: lines.length, text: lines.join("\n") }];

  const raw = [];
  let from = 0;
  const push = (to, form) => {
    if (to > from) raw.push({ from, to, form: form ?? guess(lines.slice(from, to)) });
    from = to;
  };
  const front = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  if (front > 0) push(front + 1, "данные");
  for (let i = from; i < lines.length; i++) {
    const fence = lines[i].match(/^\s*(```+|~~~+)\s*(\w*)/);
    if (fence) {
      push(i);
      let end = i + 1;
      while (end < lines.length && !lines[end].trim().startsWith(fence[1])) end++;
      push(Math.min(end + 1, lines.length), formOf(fence[2].toLowerCase()) ?? (fence[2] ? "код" : guess(lines.slice(i + 1, end)) === "текст" ? "текст" : guess(lines.slice(i + 1, end)) ?? "код"));
      i = from - 1;
    } else if (/^\s*[[{]\s*$/.test(lines[i]) && i === from) {
      // JSON с пустыми строками внутри
      const close = lines.findIndex((l, j) => j > i && /^[\]}]\s*$/.test(l) && isJson(lines.slice(i, j + 1).join("\n")));
      if (close > 0) {
        push(close + 1, "данные");
        i = from - 1;
      }
    } else if (!lines[i].trim() && i > from) push(i + 1);
  }
  push(lines.length);

  const out = [];
  raw.forEach((b, i) => {
    const prev = out.at(-1);
    const indented = prev?.form === "код" && /^\s{2,}\S/.test(lines[b.from]) && b.form === "текст" && cyrillic(lines[b.from]) < 0.6;
    const bridge = b.form === null || indented;
    if (prev && (bridge || (prev.form === b.form && !(b.form === "таблица" || b.form === "данные")))) prev.to = b.to;
    else out.push({ ...b, form: b.form ?? raw[i + 1]?.form ?? "текст" });
  });
  return out.map((b) => ({ file, form: b.form, from: b.from + 1, to: b.to, text: lines.slice(b.from, b.to).join("\n") }));
}

// Каждый вид режется по своим границам.
export function cut(block, limit = 3000) {
  const text = block.text.trim();
  if (!text) return [];
  if (block.form === "текст") return split(text, limit);
  if (text.length <= limit) return [text];
  const lines = text.split("\n").flatMap((l) => (l.length > limit - 300 ? l.match(new RegExp(`.{1,${limit - 300}}`, "g")) : [l]));
  const head = block.form === "таблица" ? lines.slice(0, /^\s*\|?\s*:?-{2,}/.test(lines[1]) ? 2 : 1).join("\n").slice(0, 300) : "";
  const out = [];
  let cur = [];
  let size = 0;
  const flush = (keep = 0) => {
    const rest = keep ? cur.splice(cur.length - keep) : [];
    if (cur.join("").trim()) out.push((out.length && head ? `${head}\n` : "") + cur.join("\n").replace(/^\n+|\s+$/g, ""));
    cur = rest;
    size = cur.reduce((n, l) => n + l.length + 1, 0);
  };
  for (const l of lines) {
    if (size + l.length + 1 + head.length > limit) {
      // код рвём перед последним началом функции или пустой строкой, а не посреди тела
      let at = block.form === "код" ? cur.findLastIndex((x, i) => i > cur.length / 3 && (!x.trim() || /^\S/.test(x) && /^(def|class|function|async|export|const|public|fn|func|@|SELECT|CREATE)\b/.test(x))) : -1;
      flush(at > 0 ? cur.length - at : 0);
    }
    cur.push(l);
    size += l.length + 1;
  }
  flush();
  return out;
}

// Готовые к модели части: соседние мелкие куски одного вида идут вместе, у каждой части есть адрес.
export function prepare(text, file, forms = []) {
  return blocks(text, file)
    .filter((b) => !(b.form === "данные" && b.from === 1 && b.text.startsWith("---")))
    .filter((b) => !forms.length || forms.includes(b.form))
    .flatMap((b) => cut(b).map((t) => ({ text: t, form: b.form, where: `${file}, строки ${b.from}–${b.to}` })));
}

export function overview(list) {
  return Object.keys(FORMS).map((form) => {
    const own = list.filter((b) => b.form === form && b.text.trim());
    return { form, count: own.length, chars: own.reduce((n, b) => n + b.text.length, 0) };
  }).filter((x) => x.count);
}

// Несколько слов это поиск, а куча текста это материал.
export const isDump = (s) => s.trim().length > 160 || s.trim().split("\n").length > 2;
