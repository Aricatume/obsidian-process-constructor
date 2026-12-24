import { normalizePath, requestUrl } from "obsidian";
import { FIRST, nfc, showOf, withTimeout } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as K from "../../core.mjs";
import * as Kits from "../../kits.mjs";
import * as L from "../../library.mjs";
import { KINDS, isLocal, listModels, normalizeUrl } from "../../llm.mjs";
import { remember } from "../../memory.mjs";
import * as R from "../../run.mjs";
import * as Trace from "../../trace.mjs";

export const Traces = (Base) => class extends Base {
  async writeTrace(run) {
    const { trace } = this.settings;
    await this.dropOldTraces();
    if (trace === "0") return;
    const runs = run.mode === "examples"
      ? run.rows.flatMap((r) => r.cells.map((c, i) => ({ name: run.repeats > 1 ? `${r.name}, повтор ${i + 1}` : r.name, log: c.log, errors: c.errors })))
      : run.states.flatMap((s) => s.rows.map((r) => ({ name: run.states.length > 1 ? `${s.title}: ${r.name}` : r.name, log: r.log, errors: r.errors })));
    const list = runs.filter((r) => r.log?.length);
    if (!list.length) return;
    const state = run.stop ? "остановлен" : run.problem || list.some((r) => r.errors.length) ? "с замечаниями" : "готово";
    const text = Trace.traceMd({ name: run.proc.name, model: run.model, started: run.started.slice(0, 10), seconds: run.seconds, state, runs: list });
    if (run.trace) await this.app.vault.modify(run.trace, text);
    else run.trace = await this.newNote(run, run.mode === "examples" ? "примеры" : L.safeName(list[0].name.replace(/\.[a-z0-9]+$/i, "")).slice(0, 40), text, Trace.DIR);
  }
  // Убираем только свои заметки и туда, куда человек настроил удалять файлы в Obsidian.
  async dropOldTraces() {
    const mine = this.app.vault.getMarkdownFiles().filter((f) => nfc(f.parent.name) === Trace.DIR && this.app.vault.getFileByPath(`${f.parent.parent?.path}/спека.md`));
    for (const f of Trace.old(mine, this.settings.trace, Date.now())) if (Kits.propOf(await this.app.vault.cachedRead(f), "вид") === "трассировка") await this.app.fileManager.trashFile(f);
  }

  // Человек поправил один шаг: всё до него остаётся, дальше процесс идёт заново.
  async continueRun(run, row, at, value, deep = false) {
    if (this.run?.active) return;
    const { proc } = run;
    const state = K.newStates(proc, () => this.listeners.forEach((f) => f()))[0];
    const was = run.states[0];
    const i = was.rows.indexOf(row);
    Object.assign(run, { active: true, stop: false, problem: null, begun: Date.now() });
    this.run = run;
    run.states = [state];
    try {
      const conn = await this.agents();
      const call = async (p, job) => {
        const res = await withTimeout(R.once(requestUrl, conn, p, job, 1), 600_000);
        run.done++;
        return res;
      };
      await K.execute(proc, [row.unit], call, [state], { stopped: () => run.stop, room: conn.room, from: { log: row.log, at, value, deep } });
    } catch (e) {
      run.problem = e.message;
    }
    const fresh = state.rows[0];
    run.states = [Object.assign(was, { rows: was.rows.map((r, k) => (k === i && fresh ? fresh : r)), live: null, at: null })];
    run.active = false;
    run.seconds = (Date.now() - run.begun) / 1000;
    if (fresh && !run.problem) await this.saveStep(run, was).catch((e) => (run.problem = `Результат не записался: ${e.message}`));
    await this.writeTrace(run).catch((e) => console.error("трассировка", e));
    this.listeners.forEach((f) => f());
  }

  // Принятый ответ становится настоящим примером: так процесс сам обрастает проверками.
  async keepExample(proc, row, value) {
    const { vault } = this.app;
    const dir = `${proc.folder}/примеры`;
    if (!(await vault.adapter.exists(dir))) await vault.createFolder(dir);
    const plain = (t) => t.trim().replace(/^## /gm, "### ");
    const base = `${dir}/${window.moment().format("YYYY-MM-DD")} ${L.safeName(row.name.replace(/\.[^.]+$/, "")).slice(0, 40)}`;
    let path = `${base}.md`;
    for (let n = 2; await vault.adapter.exists(path); n++) path = `${base} ${n}.md`;
    return vault.create(path, `## Вход\n${plain(row.unit.text)}\n\n## Правильный ответ\n${plain(value)}\n`);
  }

  async freePath(dir, name) {
    const [, stem, ext] = name.match(/^(.*?)(\.\w+)?$/s);
    const base = `${dir}/${L.safeName(stem)}`;
    let path = `${base}${ext ?? ""}`;
    for (let k = 2; await this.app.vault.adapter.exists(path); k++) path = `${base} ${k}${ext ?? ""}`;
    return path;
  }

  // Дописать в таблицу человека. Сначала копия рядом с прогоном, записи в один файл идут по очереди.
  writeTable(run, file, make) {
    const { vault } = this.app;
    const work = async () => {
      const dir = file.parent.path === "/" ? "" : `${file.parent.path}/`;
      for (const lock of [`${dir}~$${file.name}`, `${dir}.~lock.${file.name}#`]) if (await vault.adapter.exists(lock)) throw new Error(`«${file.name}» открыт в другой программе. Закройте его и запустите снова`);
      const bytes = await this.bytes(file);
      const r = await make({ name: file.name, bytes });
      if (!r.added) return r;
      const box = `${run.proc.folder}/прогоны`;
      run.copies ??= new Set();
      if (!run.copies.has(file.path)) {
        if (!(await vault.adapter.exists(box))) await vault.createFolder(box);
        await vault.createBinary(await this.freePath(box, `${run.started} копия ${file.name}`), bytes.slice().buffer);
        run.copies.add(file.path);
      }
      try {
        await vault.modifyBinary(file, r.bytes.slice().buffer);
      } catch (e) {
        throw new Error(/EBUSY|EPERM|EACCES/.test(`${e.code} ${e.message}`) ? `«${file.name}» занят. Закройте его в Excel и запустите снова` : `Не записалось в «${file.name}»: ${e.message}`);
      }
      return r;
    };
    this.tables = (this.tables ?? Promise.resolve()).catch(() => {}).then(work);
    return this.tables;
  }

  // Память процесса между запусками: обычные заметки в его папке
  memoryOf(folder) {
    const { vault } = this.app;
    const at = (name) => normalizePath(`${folder}/память/${L.safeName(name)}.md`);
    return {
      get: async (name) => C.body(vault.getFileByPath(at(name)) ? await vault.read(vault.getFileByPath(at(name))) : ""),
      add: async (name, value) => {
        const file = vault.getFileByPath(at(name));
        const { text, added } = remember(file ? await vault.read(file) : "", value, { day: window.moment().format("DD.MM.YYYY") });
        if (added) await (file ? vault.modify(file, text) : this.writeAll({ [at(name)]: text }));
        return added;
      },
    };
  }
  // Что модель уже решила о парах мест в длинных документах: отпечаток вопроса и «да» или «нет», без текста.
  // Файл один на модель, поэтому «Карта документа» и «Спросить документ» не спрашивают об одном дважды.
  recallOf(model) {
    const { adapter } = this.app.vault;
    const dir = `${this.manifest.dir}/карты`;
    const at = `${dir}/${L.safeName(model).slice(0, 80)}.json`;
    return {
      open: async () => new Map(await adapter.read(at).then(JSON.parse).catch(() => [])),
      save: async (all) => {
        if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
        await adapter.write(at, JSON.stringify([...all].slice(-20_000)));
      },
    };
  }
  // Ответы на «Спроси»: их дают до запуска, и они остаются на следующий раз
  answersOf(folder) {
    return new Map(Object.entries(this.settings.asked[folder] ?? {}));
  }

  // Каждый шаг сохраняется сразу: если дальше что-то сломается, сделанное останется.
  async saveStep(run, s) {
    if (!s.rows.length) return;
    const n = run.states.indexOf(s) + 1;
    const last = n === run.states.length;
    const dir = `${run.proc.folder}/прогоны`;
    for (const r of s.rows) for (const b of r.books ?? []) {
      if (b.path) continue;
      if (!(await this.app.vault.adapter.exists(dir))) await this.app.vault.createFolder(dir);
      b.path = await this.freePath(dir, `${run.started} ${b.name}`);
      await this.app.vault.createBinary(b.path, b.bytes.buffer.slice(b.bytes.byteOffset, b.bytes.byteOffset + b.bytes.byteLength));
    }
    const text = R.resultNote({ name: s.title, contract: s.proc.contract, model: run.model, started: run.started.slice(0, 10), rows: s.rows, trial: s.skipped, show: showOf(s.proc) });
    if (s.file) await this.app.vault.modify(s.file, text);
    else s.file = await this.newNote(run, last ? "результат" : `шаг ${n}`, text);
    if (last) run.file = s.file;
  }

  async writeReport(run) {
    const { proc, rows, repeats, started, seconds, model } = run;
    const text = R.report({ name: proc.name, contract: proc.gives, model, rows, repeats, started: started.slice(0, 10), seconds, show: showOf(proc), print: run.print, ok: !run.problem && !run.stop && Kits.passed(rows, repeats, Kits.goalOf(await this.app.vault.cachedRead(proc.specFile))) });
    if (run.file) await this.app.vault.modify(run.file, text);
    else run.file = await this.newNote(run, "примеры", text);
    await this.tryLock(proc.folder, model);
  }

  setStatus(status) {
    this.status = status;
    this.listeners.forEach((f) => f());
  }

  async check(fresh) {
    const turn = (this.turn = (this.turn ?? 0) + 1);
    this.setStatus({ state: "busy", text: "Проверяю…", models: fresh ? [] : this.status.models });
    const c = this.active;
    let status;
    try {
      if (KINDS[c.kind].cloud && !this.keyOf(c)) throw new Error("Вставьте ключ доступа. Он хранится отдельно от заметок.");
      const models = await withTimeout(listModels(requestUrl, this.connection(c)), 15_000);
      if (models.length && !models.includes(c.model)) {
        const first = models.find((m) => m.startsWith(FIRST[c.kind] ?? "\n"));
        // в облаке дорогую модель за человека не выбираем
        c.model = first ?? (KINDS[c.kind].cloud ? "" : models[0]);
        await this.saveData(this.settings);
      }
      if (!models.length) status = { state: "error", text: "Модели не установлены", detail: "Сервер работает, но моделей в нём нет. Для Ollama: ollama pull qwen3.5:9b", models };
      else if (!c.model) status = { state: "error", text: "Выберите модель", detail: `Связь есть, моделей: ${models.length}. Выберите одну.`, models };
      else status = { state: "ok", text: `${c.model}${isLocal(normalizeUrl(c.url, c.kind)) ? "" : " · вне компьютера"}`, models };
    } catch (e) {
      status = { state: "error", text: "Нет связи с моделью", detail: e.message, models: [] };
    }
    if (turn === this.turn) this.setStatus(status);
  }
};
