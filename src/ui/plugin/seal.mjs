import { Notice } from "obsidian";
import { KIT, nfc } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as Kits from "../../kits.mjs";
import * as L from "../../library.mjs";
import { zip } from "../../pack.mjs";
import * as Trace from "../../trace.mjs";

export const Seal = (Base) => class extends Base {
  async parts(proc) {
    const { vault } = this.app;
    const parts = new Map();
    const conn = this.settings.conns;
    const add = async (p, prefix) => {
      if (!p?.specFile || parts.has(`${prefix}спека`)) return;
      parts.set(`${prefix}спека`, Kits.hash(C.body(await vault.cachedRead(p.specFile))));
      for (const c of p.text?.cards?.values() ?? []) parts.set(`навык ${c.name}`, Kits.hash(c.text));
      // Реестр растёт с каждым запуском, это не меняет процесс
      const grows = new Set((p.text?.steps ?? []).filter((x) => ["добавь", "сопоставь"].includes(x.op)).map((x) => x.link));
      for (const f of [...[...(p.text?.notes ?? [])].filter(([link]) => !grows.has(link)).map(([, f]) => f), ...(p.text?.kept ?? []), ...(p.search ? p.docs : [])]) parts.set(`заметка ${f.basename}`, /^(pdf|xlsx|csv|docx|docm|dotx)$/i.test(f.extension) ? `${f.stat.size}` : Kits.hash(await vault.cachedRead(f)));
      for (const q of [...(p.steps ?? []), ...(p.text?.called.values() ?? [])]) if (q !== "loop") await add(q, `${q?.name}: `);
    };
    await add(proc, "");
    parts.set("примеры", Kits.hash(JSON.stringify(proc.examples)));
    for (const name of L.ROLES.keys()) {
      const r = await this.roleNote(name);
      const c = conn.find((x) => x.name === r.conn) ?? this.active;
      parts.set(`агент ${name}`, Kits.hash([r.text, r.adapter, c.kind, c.url, r.model || c.model].join("\n")));
    }
    parts.set("плагин", Kits.hash(this.manifest.version));
    return parts;
  }

  async lockOf(proc) {
    const { vault } = this.app;
    const runs = [];
    for (const f of proc.reports) {
      const md = await vault.cachedRead(f);
      const print = Kits.propOf(md, "отпечаток");
      if (print) runs.push({ print, ok: Kits.propOf(md, "зачёт") === "да" });
      if (runs.length >= 20) break;
    }
    const file = vault.getFileByPath(`${proc.folder}/${Kits.LOCK}`);
    const goal = Kits.goalOf(await vault.cachedRead(proc.specFile));
    const parts = await this.parts(proc);
    return { ...Kits.state({ parts, runs, goal, lock: file && Kits.parseLock(await vault.cachedRead(file)), examples: proc.examples.length }), parts, goal, file };
  }

  // После каждого прогона: если порог взят, состав процесса записывается в «замок».
  async tryLock(folder, model) {
    const proc = await this.readProcess(folder);
    const l = await this.lockOf(proc);
    if (!l.ready || (l.file && !l.changed.length)) return;
    const text = Kits.lockMd({ name: proc.name, parts: l.parts, goal: l.goal, model, date: window.moment().format("YYYY-MM-DD") });
    if (l.file) await this.app.vault.modify(l.file, text);
    else await this.app.vault.create(`${folder}/${Kits.LOCK}`, text);
    new Notice(`«${proc.name}» под замком: ${l.goal.runs} прогона подряд без ошибок`);
  }

  // Чистое хранилище с одним процессом: он сам, всё, на что он ссылается, агенты и плагин. Ключей внутри нет.
  async pack(proc) {
    const { vault } = this.app;
    const files = new Map();
    const put = async (f) => files.set(f.path, f.extension === "md" ? await vault.read(f) : await vault.readBinary(f));
    const seen = new Set();
    const add = async (p) => {
      if (!p?.folder || seen.has(p.folder)) return;
      seen.add(p.folder);
      for (const f of vault.getFiles().filter((x) => x.path.startsWith(`${p.folder}/`))) {
        const at = nfc(f.path.slice(p.folder.length + 1));
        if (at.startsWith("прогоны/") || at.startsWith(`${Trace.DIR}/`) || (at.startsWith("документы/") && !p.search)) continue;
        await put(f);
      }
      for (const c of p.text?.cards?.values() ?? []) c.file ? await put(c.file) : files.set(`${this.dir(KIT.skill, "карточки", "встроенные")}/${c.name}.md`, L.CARDS.get(c.name));
      for (const f of [...(p.text?.notes.values() ?? []), ...(p.text?.kept ?? [])]) await put(f);
      for (const q of [...(p.steps ?? []), ...(p.text?.called.values() ?? [])]) if (q !== "loop") await add(q);
    };
    await add(proc);
    const used = new Set([this.active]);
    for (const name of L.ROLES.keys()) {
      const { file, conn } = await this.roleNote(name);
      files.set(`${this.dir(KIT.agent)}/${name}.md`, file ? await vault.read(file) : L.ROLES.get(name));
      if (conn) used.add(this.settings.conns.find((c) => c.name === conn));
    }
    const home = `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    for (const f of ["main.js", "manifest.json", "styles.css"]) files.set(`.obsidian/plugins/${this.manifest.id}/${f}`, await vault.adapter.read(`${this.manifest.dir ?? home}/${f}`));
    const conns = [...used].filter(Boolean).map(({ id, kind, name, url, model }) => ({ id, kind, name, url, model }));
    files.set(`.obsidian/plugins/${this.manifest.id}/data.json`, JSON.stringify({ conns, active: this.active.id, home: this.settings.home, only: proc.folder, autos: this.settings.autos.filter((a) => a.process === proc.folder).map(({ id, name, when, time, days, take, path, to, process }) => ({ id, name, when, time, days, take, path, to, process, on: "", seen: [], log: [] })), dataset: false, trace: this.settings.trace }, null, 2));
    files.set(".obsidian/community-plugins.json", JSON.stringify([this.manifest.id]));
    const { ready } = await this.lockOf(proc);
    files.set("прочти меня.md", `# ${proc.name}

${ready ? `Процесс под замком: прошёл все примеры несколько прогонов подряд. Что именно проверено, записано в [[${proc.folder}/замок|замке]].` : "Это черновик: порог по примерам ещё не взят."}

## Как запустить в Obsidian
1. Откройте эту папку как хранилище и включите плагин «Конструктор процессов».
2. Проверьте подключение к модели. Ключей в этой папке нет, их нужно ввести заново.
3. Положите файлы в «${proc.folder}/документы» и нажмите «Обработать».

## Если переносить в код
- Порядок шагов: раздел «Ход» в [[${proc.folder}/спека|спеке]]. Каждая строка это один вызов модели или одно действие кода.
- Навыки по ссылкам из хода и слова помощников из папки «${this.dir(KIT.agent)}» входят в запрос к модели.
- Тесты: папка «${proc.folder}/примеры». Порог: свойства «держится» и «точность» в спеке.
- Правила сохранять: «Требования» и «Правила» в спеке.
`);
    const dir = this.dir("упаковка");
    if (!(await vault.adapter.exists(dir))) await vault.createFolder(dir);
    const path = `${dir}/${L.safeName(proc.name)}.zip`;
    await vault.adapter.writeBinary(path, zip([...files].map(([p, c]) => [`${L.safeName(proc.name)}/${p}`, c])).buffer);
    return path;
  }
};
