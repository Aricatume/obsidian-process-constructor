// Собирает папку «готовые» в src/ready.mjs, чтобы процессы ехали внутри плагина.
import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
const root = fileURLToPath(new URL("./готовые/", import.meta.url));
const files = (dir, at = "") => readdirSync(dir).sort().flatMap((f) => (statSync(`${dir}/${f}`).isDirectory() ? files(`${dir}/${f}`, `${at}${f}/`) : [[`${at}${f}`, /\.(xlsx|docx)$/.test(f) ? { b64: readFileSync(`${dir}/${f}`).toString("base64") } : readFileSync(`${dir}/${f}`, "utf8")]]));
const all = readdirSync(root).sort().map((name) => [name.normalize("NFC"), Object.fromEntries(files(root + name).map(([p, t]) => [p.normalize("NFC"), t]))]);
writeFileSync(new URL("./src/ready.mjs", import.meta.url), `// Файл собран из папки «готовые» скриптом готовые.mjs, руками не править.
export const READY = new Map(${JSON.stringify(all, null, 1)});
// Ссылки внутри процесса ведут в ту папку, куда он встал.
export const readyFiles = (name, folder) => Object.fromEntries(Object.entries(READY.get(name)).map(([p, t]) => [p, typeof t !== "string" ? t : t.replaceAll(\`[[\${name}/\`, \`[[\${folder}/\`).replace(/\\[\\[([^\\]|]+\\/)([^\\]|/]+)\\]\\]/g, "[[$1$2|$2]]")]));
`);
