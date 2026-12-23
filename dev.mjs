// Сборка на лету прямо в хранилище: node dev.mjs "/путь/к/хранилищу". После правки нажмите в Obsidian «Перезагрузить без сохранения».
import fs from "node:fs";
import path from "node:path";
import { context } from "esbuild";
import { OPTIONS } from "./build.mjs";

const vault = process.argv[2] ?? process.env.VAULT;
if (!vault || !fs.existsSync(path.join(vault, ".obsidian"))) {
  console.error('Укажите хранилище Obsidian: npm run dev -- "/путь/к/хранилищу"');
  process.exit(1);
}
const to = path.join(vault, ".obsidian/plugins/process-constructor");
fs.mkdirSync(to, { recursive: true });
const copy = {
  name: "в хранилище",
  setup: (b) => b.onEnd((r) => {
    if (r.errors.length) return;
    for (const f of ["main.js", "manifest.json", "styles.css"]) fs.copyFileSync(f, path.join(to, f));
    console.log(`${new Date().toLocaleTimeString()} положил в ${to}`);
  }),
};
await (await context({ ...OPTIONS, plugins: [copy], logLevel: "warning" })).watch();
