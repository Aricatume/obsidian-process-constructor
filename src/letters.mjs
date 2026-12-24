const RULE = "\n\n---\n\n";
const low = (s) => s.toLowerCase().replaceAll("ё", "е").trim();

// Письма внутри материала. Принесённое лежит в материале обычным текстом. Поэтому из запуска получается пример, а письма можно и просто вставить.
// Файл из письма ложится в то же письмо. Черта и заголовок из чужого файла не должны разрезать письмо надвое.
export const withFiles = (note, files) => [note, ...files.map((f) => `## Файл «${f.name}»\n${f.text.replace(/^\s*-{3,}\s*$/gm, "* * *").replace(/^===/gm, "==").trim()}`)].join("\n\n");
export const packed = (parts) => (parts.length === 1 ? parts[0].items.join(RULE) : parts.map((p) => `=== ${p.name} ===\n${p.items.join(RULE)}`).join("\n\n"));
export function unpacked(text, name) {
  const all = [...text.matchAll(/^=== (.+?) ===\n([\s\S]*?)(?=\n+^=== .+? ===$|(?![\s\S]))/gm)];
  const mine = all.find((m) => low(m[1]) === low(name));
  return (all.length ? mine?.[2] ?? "" : text).split(/\n\s*-{3,}\s*\n/).map((x) => x.trim()).filter(Boolean);
}
