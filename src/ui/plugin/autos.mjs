import { Notice } from "obsidian";
import * as Auto from "../../auto.mjs";
import { DRAFT, KIT, VIEW, showOf, stamp } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as Kits from "../../kits.mjs";
import * as L from "../../library.mjs";
import * as N from "../../normalize.mjs";

export const Autos = (Base) => class extends Base {
  // Включается на одном компьютере: если хранилище синхронизируется, второй не сделает то же самое ещё раз.
  get device() {
    let id = this.app.loadLocalStorage(`${VIEW}-device`);
    if (!id) this.app.saveLocalStorage(`${VIEW}-device`, (id = Math.random().toString(36).slice(2)));
    return id;
  }
  closed() {
    return [...Object.values(KIT), Kits.BASE, "датасет", "упаковка"].map((k) => this.dir(k));
  }
  inputs() {
    return this.app.vault.getFiles().filter((f) => N.EXTENSIONS.includes(f.extension.toLowerCase())).map((f) => ({ path: f.path, size: f.stat.size, time: f.stat.mtime }));
  }

  saveAuto(a, on) {
    const { autos } = this.settings;
    const old = autos.findIndex((x) => x.id === a.id);
    const was = autos[old];
    if (old < 0) autos.push(a);
    else autos[old] = a;
    // Уже лежавшее в папке новым не считается: иначе первый же запуск возьмётся за весь архив.
    if (a.take === "new" && was?.path !== a.path) a.seen = this.inputs().filter((f) => Auto.inFolder(f.path, a.path)).map((f) => f.path);
    if (on && !(was?.on === this.device && was.when === a.when && was.time === a.time && String(was.days) === String(a.days))) a.last = Date.now();
    Object.assign(a, { on: on ? this.device : "", off: "", fails: 0, wait: 0 });
    this.autoCommand(a);
    this.saveSoon();
    this.tellAll();
  }
  dropAuto(a) {
    this.settings.autos = this.settings.autos.filter((x) => x !== a);
    this.removeCommand(`auto-${a.id}`);
    this.saveSoon();
  }
  // Кнопка это обычная команда Obsidian: ей можно дать сочетание клавиш или место на панели телефона.
  autoCommand(a) {
    this.removeCommand(`auto-${a.id}`);
    if (a.when === "button" && a.on === this.device) this.addCommand({ id: `auto-${a.id}`, name: `Запустить: ${a.name}`, callback: () => this.press(a) });
  }
  tellAll() {
    this.listeners.forEach((f) => f());
  }

  // Работа на сейчас: [{ a, path }] или [{ a, name, text }]
  workOf(a) {
    if (a.take === "note") return [{ a, path: a.path }];
    if (a.take === "self") return [{ a, name: "письма" }];
    if (a.take === "new") return Auto.fresh(a, this.inputs(), this.sizes).map((path) => ({ a, path }));
    const editor = this.app.workspace.activeEditor?.editor;
    const file = this.app.workspace.getActiveFile();
    const text = editor?.getSelection();
    if (text?.trim()) return [{ a, name: file?.basename ?? "выделенное", text }];
    return file && N.EXTENSIONS.includes(file.extension.toLowerCase()) ? [{ a, path: file.path }] : [];
  }

  press(a) {
    this.inputs().forEach((f) => this.sizes.set(f.path, f.size));
    const work = this.workOf(a);
    if (!work.length) return new Notice(a.take === "open" ? "Откройте заметку или выделите текст" : `«${a.name}»: новых файлов нет`);
    this.line = [...(this.line ?? []), ...work];
    new Notice(`«${a.name}»: ${work.length > 1 ? `в очереди ${work.length}` : "взял в работу"}`);
    this.drain();
  }

  watch() {
    const now = Date.now();
    this.watchLinks(now);
    for (const a of this.settings.autos) {
      if (a.on !== this.device || Auto.waiting(a, now) || !Auto.WHEN[a.when].due(a, now)) continue;
      const line = (this.line ??= []);
      const work = this.workOf(a).filter((w) => !line.some((x) => x.a === a && x.path === w.path) && this.doing?.path !== w.path);
      // время отмечаем до работы: если что-то упадёт, оно не сработает второй раз за тот же момент
      if (a.when !== "file") {
        const growing = a.take === "new" && this.inputs().some((f) => Auto.inFolder(f.path, a.path) && Auto.isNew(a, f, now) && this.sizes.get(f.path) !== f.size);
        if (growing) continue;
        a.last = now;
        this.saveSoon();
      }
      line.push(...work);
    }
    this.sizes = new Map(this.inputs().map((f) => [f.path, f.size]));
    this.drain();
  }

  // Одна очередь на всех и одна работа за раз. Ручной прогон и разбор навыков важнее.
  async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.line?.length && !this.run?.active && !this.job) {
        const w = this.line.shift();
        if (!this.settings.autos.includes(w.a) || w.a.on !== this.device || Auto.waiting(w.a, Date.now())) continue;
        this.doing = w;
        await this.doWork(w);
        this.doing = null;
        this.saveSoon();
        this.tellAll();
      }
    } finally {
      this.draining = false;
      this.doing = null;
    }
  }

  async doWork({ a, path, name, text }) {
    const now = Date.now();
    const done = (x) => Auto.settle(a, { path, now, ...x });
    try {
      const file = path && this.app.vault.getFileByPath(path);
      if (path && !file) return;
      const mark = file && { time: file.stat.mtime, hash: await stamp(await this.app.vault.readBinary(file)) };
      if (file && a.take === "new" && Auto.sameAsDone(a, { path, time: mark.time }, mark.hash)) return;
      const proc = await this.readProcess(a.process);
      if (!proc) return done({ ok: false, text: "процесс не найден" });
      // Без присмотра работает только проверенное. Файл остаётся новым и дождётся замка.
      if (!(await this.lockOf(proc)).ready) {
        if (a.off !== DRAFT) new Notice(`«${a.name}» ждёт: ${DRAFT}`);
        a.off = DRAFT;
        a.wait = now + 60_000;
        return;
      }
      a.off = "";
      const before = this.run;
      await this.startRun(proc, "docs", file ? [file] : [], undefined, text ? [{ name, text }] : []);
      const { run } = this;
      if (before && !before.active) this.run = before; // свои результаты человек ещё смотрит
      if (run.stop) {
        this.line = this.line.filter((x) => x.a !== a);
        a.off = "Вы остановили работу. Включите снова, когда будете готовы.";
        a.on = "";
        return;
      }
      const rows = run.states.at(-1)?.rows ?? [];
      const errors = [...(run.warn ?? []), ...run.states.flatMap((s) => s.rows.flatMap((x) => x.errors))];
      if (run.empty) return done({ ok: true, text: run.problem }); // новых писем нет, это не поломка
      if (run.problem) return done({ ok: false, text: run.problem });
      const answers = rows.filter((x) => x.answer);
      let put = run.file?.path ?? "";
      if (a.to && (answers.length || errors.length)) put = await this.putAnswer(a, proc, file?.basename ?? name, answers, errors);
      done({ ok: true, doubt: !!errors.length, mark, text: errors.length ? `проверьте руками: ${errors[0]}` : answers.length ? "готово" : "ответа нет", file: put });
      new Notice(`«${a.name}»: ${file?.basename ?? name} ${errors.length ? "надо проверить руками" : "готово"}`);
    } catch (e) {
      done({ ok: false, text: e.message });
    }
  }

  // Ответ, который не прошёл проверку, лежит отдельно и начинается с причины: его нельзя спутать с готовым.
  async putAnswer(a, proc, name, answers, errors = []) {
    const show = showOf(proc) ?? ((x) => C.answerMd(proc.gives, x));
    const base = `${a.to}/${errors.length ? `${Auto.HANDS}/` : ""}${L.safeName(name)}`;
    const why = errors.length ? `> [!warning] Проверьте руками\n${[...new Set(errors)].slice(0, 8).map((e) => `> - ${e.replace(/\s+/g, " ")}`).join("\n")}\n\n` : "";
    let path = `${base}.md`;
    for (let n = 2; await this.app.vault.adapter.exists(path); n++) path = `${base} ${n}.md`;
    await this.writeAll({ [path]: `${why}${answers.map((x) => show(x.answer)).join("\n\n") || "Ответа нет."}\n` });
    return path;
  }
};
