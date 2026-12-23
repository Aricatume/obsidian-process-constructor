import { MarkdownRenderer, Menu, Notice, setIcon } from "obsidian";
import { SAMPLE, TRIAL, drawPath, named, nfc, partOf, rungsOf, showOf, whereNow } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as K from "../../core.mjs";
import * as F from "../../fields.mjs";
import * as N from "../../normalize.mjs";
import * as O from "../../ops.mjs";
import * as R from "../../run.mjs";
import * as T from "../../text.mjs";
import * as Trace from "../../trace.mjs";
import { drawMissing, drawOut, linkName } from "../link.mjs";
import { Pick } from "../windows.mjs";

export const Process = (Base) => class extends Base {
  async showProcess(folder) {
    const { plugin } = this;
    let p;
    try {
      p = await plugin.readProcess(folder);
    } catch (e) {
      new Notice(`Не получилось прочитать процесс: ${e.message}`);
    }
    if (this.tab !== "run" || this.folder !== folder) return;
    if (!p) return this.go("list");
    this.body.empty();
    const el = this.body.createDiv("pc-screen");
    this.back(el, "Мои процессы", () => this.go("list"));
    el.createEl("h1", { text: p.name });
    if (plugin.inBase(folder)) el.createEl("p", { cls: "pc-group-about", text: "Готовый процесс. Запустите или поменяйте, и дальше вы работаете со своей копией." });
    const links = el.createDiv("pc-links");
    if (p.text) links.createEl("a", { text: "Изменить ход" }).onclick = async () => this.go("edit", await plugin.ownOf(folder));
    if (p.steps) links.createEl("a", { text: "Изменить шаги" }).onclick = () => this.editChain({ folder, name: p.name, steps: [...p.steps] });
    if (p.reports[0]) links.createEl("a", { text: "Последний результат" }).onclick = () => this.openFile(p.reports[0]);
    links.createEl("a", { text: "Ещё" }).onclick = (e) => {
      const menu = new Menu();
      const add = (title, icon, go) => menu.addItem((m) => m.setTitle(title).setIcon(icon).onClick(go));
      add("Инструкция процесса", "file-text", () => this.openFile(p.specFile));
      add("Файлы процесса", "folder", () => this.reveal(`${folder}/документы`));
      if (!p.steps) add("Соединить со следующим", "workflow", () => this.editChain({ folder: null, name: "", steps: [p] }));
      if (p.source) add("Что взято из источника", "list-checks", () => this.app.workspace.openLinkText(p.about, p.specFile.path, "tab"));
      menu.showAtMouseEvent(e);
    };
    if (p.steps) el.createEl("p", { cls: "pc-lead", text: p.steps.map((s) => s.name).join(" → ") });
    if (p.text) {
      if (p.phrase) el.createEl("p", { cls: "pc-lead", text: p.phrase });
      const ink = el.createEl("div", { cls: "pc-ink pc-read" });
      const rung = rungsOf(p.lines);
      p.lines.split("\n").forEach((l, i) => {
        if (!l.trim()) return;
        const row = ink.createDiv({ attr: rung.has(i) ? { "data-rung": String(rung.get(i)) } : {} });
        const step = T.parseText(l)[0];
        T.mark(l).forEach((t) => {
          if (t.cls === "link") return void (row.createEl("a", { cls: "pc-w-link", text: t.text.replace(/^\[\[(?:.*\|)?|\]\]$/g, "") }).onclick = () => this.app.workspace.openLinkText(t.text.replace(/^\[\[|(?:[|#].*)?\]\]$/g, ""), p.specFile.path, "tab"));
          if (t.cls !== "verb") return void row.createSpan({ cls: t.cls && `pc-w-${t.cls}`, text: t.text });
          const v = row.createEl("a", { cls: "pc-w-verb", text: t.text, attr: { "aria-label": "Что делает этот шаг" } });
          v.onclick = () => this.explain(row, step, p);
        });
        if (step?.op === "загрузи" && !step.link) row.createSpan({ cls: "pc-from", text: step.letters ? "почта, только чтение" : step.book ? "книга Excel из поля ниже или папки «документы»" : "из поля ниже или папки «документы»" });
      });
    }
    if (p.contract && !p.text && !p.steps) await this.drawWants(el.createDiv("pc-setup pc-wants"), p);
    if (this.tab !== "run" || this.folder !== folder || !el.isConnected) return;
    const path = el.createDiv("pc-path");
    const seal = el.createDiv("pc-lock");
    let sealed = null;
    const drawLock = async () => {
      const fresh = await plugin.readProcess(folder);
      if (!fresh) return;
      const l = await plugin.lockOf(fresh);
      drawPath(path, fresh, l);
      seal.empty();
      seal.dataset.ready = String(l.ready);
      setIcon(seal.createSpan("pc-group-icon"), l.ready ? "lock" : "lock-open");
      const t = seal.createDiv("pc-block-text");
      t.createDiv({ cls: "pc-group-name", text: l.ready ? "Под замком" : `Черновик. Проверок подряд без ошибок: ${l.streak} из ${l.need}` });
      const why = l.changed.length ? `После замка изменилось: ${l.changed.slice(0, 4).map((x) => x.replace(/спека$/, "инструкция").replace(/^агент /, "помощник ")).join(", ")}${l.changed.length > 4 ? " и ещё" : ""}. Прогоните заново.` : l.ready ? "Все примеры пройдены, с тех пор ничего не менялось." : `${l.lack ? `${l.lack} ` : ""}Считаются проверки на примерах, кнопка «Проверить» выше. Обычные запуски сюда не входят.`;
      const made = fresh.examples.filter((x) => x.made).length;
      t.createDiv({ cls: "pc-group-about", text: `${why}${made ? ` Примеров, придуманных моделью: ${made} из ${fresh.examples.length}. Замените их настоящими, чтобы замку можно было верить.` : ""}` });
      if (l.ready) seal.createEl("button", { text: "Автоматизировать" }).onclick = () => this.editAuto({ process: folder, name: fresh.name });
      const b = seal.createEl("button", { text: "Упаковать", attr: { "aria-label": "Чистое хранилище с этим процессом одним файлом" } });
      b.onclick = async () => {
        b.disabled = true;
        try {
          new Notice(`Готово: ${await plugin.pack(fresh)}`, 8000);
        } catch (e) {
          new Notice(`Не упаковалось: ${e.message}`);
        }
        b.disabled = false;
      };
    };
    const problems = K.typecheck(p);
    if (!problems.length) drawLock().catch((e) => console.error("замок", e));
    if (problems.length) {
      const box = el.createDiv("pc-trouble");
      box.createDiv({ cls: "pc-group-name", text: "Сначала поправьте инструкцию" });
      const ul = box.createEl("ul");
      problems.forEach((t) => ul.createEl("li", { text: t }));
    }

    // Сообщения этого процесса ждут «да» и переживают перезапуск. Рисуем заново, только когда список поменялся.
    const out = el.createDiv("pc-outs");
    let outs = null;
    const drawOuts = () => {
      const list = plugin.settings.out.filter((x) => x.folder === folder);
      const print = `${list.map((x) => x.key).join()} ${plugin.settings.links.length}`;
      if (print === outs) return;
      outs = print;
      out.empty();
      drawOut(out, plugin, list);
    };
    const setup = el.createDiv("pc-setup");
    const needs = setup.createDiv();
    const drawNeeds = () => {
      needs.empty();
      drawMissing(needs, plugin, plugin.missing(p), () => this.showProcess(folder));
    };
    drawNeeds();
    const block = (title, about) => {
      const d = tests.createDiv("pc-block");
      const t = d.createDiv("pc-block-text");
      t.createDiv({ cls: "pc-group-name", text: title });
      t.createDiv({ cls: "pc-group-about", text: about });
      return d;
    };
    const buttons = [];
    const button = (parent, text, ready, run) => {
      const b = parent.createEl("button", { text });
      b.onclick = run;
      buttons.push([b, ready]);
      return b;
    };
    // Процесс из базы запускается своей копией, материал переезжает вместе с ним
    const begin = async (mode, docs = [], limit, texts) => {
      try {
        const own = await plugin.ownOf(folder);
        if (own === folder) return plugin.startRun(p, mode, docs, limit, texts);
        const q = await plugin.readProcess(own);
        plugin.pasted[own] = plugin.pasted[folder];
        delete plugin.pasted[folder];
        plugin.startRun(q, mode, docs.map((f) => (f.path.startsWith(`${folder}/`) ? this.app.vault.getFileByPath(own + f.path.slice(folder.length)) : f)), limit, texts);
        this.go("run", own);
      } catch (e) {
        new Notice(`Не получилось запустить: ${e.message}`);
      }
    };
    let sampleOf = () => false;
    const search = K.leaves(p)[0]?.proc.search;
    const judged = p.gives?.fields.some((f) => f.role);
    if (!search) {
      const first = K.leaves(p)[0]?.proc.text?.steps.find((x) => x.op === "загрузи" && !x.link && !x.book);
      const kept = (plugin.pasted[folder] ??= { text: "", files: [] });
      const letters = p.text?.steps.find((s) => s.letters);
      const mail = letters && linkName(plugin, letters.place); // почта подключена: образец больше не нужен
      const chosen = new Set([...(p.docs.length === 1 && !mail ? p.docs : []), ...kept.files.map((x) => this.app.vault.getFileByPath(x)).filter(Boolean)]);
      let trial = true;
      setup.createDiv({ cls: "pc-group-name", text: "Материал" });
      if (p.hint) setup.createDiv({ cls: "pc-group-about", text: p.hint });
      const box = setup.createDiv("pc-input");
      const input = box.createEl("textarea", { attr: { rows: 3, placeholder: `${first && !["вход", "материал", "текст"].includes(first.name) ? `Сюда «${first.name}»: вставьте` : "Вставьте сюда"} текст или бросьте файл с компьютера`, "aria-labelledby": named("Материал для процесса") } });
      input.value = kept.text;
      const tools = box.createDiv("pc-tools");
      const add = tools.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Добавить файл" } });
      setIcon(add, "paperclip");
      const files = tools.createDiv("pc-files");
      const sample = SAMPLE[nfc(folder.split("/").pop())] ?? (p.docs.length ? "" : p.examples[0]?.input ?? "");
      const go0 = tools.createEl("button", { cls: "pc-chip pc-sample", text: "Вставить образец" });
      sampleOf = () => sample && !input.value.trim();
      go0.onclick = () => {
        kept.text = input.value = sample.trim();
        this.updateRun();
      };
      const start = () => (window.setTimeout(() => live.scrollIntoView({ behavior: "smooth", block: "nearest" }), 200), begin("docs", [...chosen], trial && chosen.size > 1 ? TRIAL : undefined, input.value.trim() ? [{ name: first?.name ?? "текст", text: input.value.trim() }] : []));
      if (mail) input.placeholder = `Оставьте пустым: письма возьму сам, из «${mail}». Или вставьте их сюда`;
      const go = button(tools, "Запустить", () => chosen.size || input.value.trim() || mail, start);
      go.addClass("mod-cta");
      input.oninput = () => {
        kept.text = input.value;
        this.updateRun();
      };
      const trials = setup.createDiv("pc-trial");
      const drawFiles = () => {
        files.empty();
        const extra = [...chosen].filter((f) => !p.docs.includes(f));
        for (const f of [...p.docs, ...extra]) {
          const b = files.createEl("button", { cls: "pc-chip", text: f.name, attr: { "aria-label": chosen.has(f) ? "Не брать" : "Взять" } });
          b.ariaPressed = String(chosen.has(f));
          b.onclick = () => {
            if (chosen.has(f)) chosen.delete(f);
            else chosen.add(f);
            kept.files = kept.files.filter((x) => x !== f.path);
            drawFiles();
            this.updateRun?.();
          };
        }
        trials.empty();
        if (chosen.size < 2) return;
        const l = trials.createEl("label", { cls: "pc-option" });
        const c = l.createEl("input", { attr: { type: "checkbox" } });
        c.checked = trial;
        c.onchange = () => (trial = c.checked);
        l.createSpan({ text: `Сначала проба: не больше ${TRIAL} вызовов модели на шаг` });
      };
      drawFiles();
      // Файл с компьютера копируется в папку процесса: туда же, куда его положили бы руками
      const bring = async (list) => {
        for (const f of list) {
          const [, name, ext] = f.name.match(/^(.*)\.([^.]+)$/) ?? [];
          if (!N.EXTENSIONS.includes((ext ?? "").toLowerCase())) {
            new Notice(`${f.name}: такой вид файла пока не читаю. Можно ${N.EXTENSIONS.slice(0, 8).join(", ")} и другие.`);
            continue;
          }
          let to = `${folder}/документы/${name}.${ext}`;
          for (let n = 2; await this.app.vault.adapter.exists(to); n++) to = `${folder}/документы/${name} ${n}.${ext}`;
          await plugin.folderFor(to);
          const made = await this.app.vault.createBinary(to, await f.arrayBuffer());
          chosen.add(made);
          kept.files.push(made.path);
        }
        drawFiles();
        this.updateRun();
      };
      const safely = (list) => bring([...list]).catch((e) => new Notice(`Файл не добавился: ${e.message}`));
      box.ondragover = (e) => e.dataTransfer?.types.includes("Files") && (e.preventDefault(), box.addClass("is-over"));
      box.ondragleave = () => box.removeClass("is-over");
      box.ondrop = (e) => {
        box.removeClass("is-over");
        if (!e.dataTransfer?.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        safely(e.dataTransfer.files);
      };
      add.onclick = (e) => {
        const menu = new Menu();
        menu.addItem((m) => m.setTitle("С компьютера").setIcon("hard-drive").onClick(() => {
          const pick = activeDocument.createElement("input");
          Object.assign(pick, { type: "file", multiple: true, accept: N.EXTENSIONS.map((x) => `.${x}`).join(",") });
          pick.onchange = () => safely(pick.files);
          pick.click();
        }));
        menu.addItem((m) => m.setTitle("Из хранилища").setIcon("vault").onClick(choose));
        menu.showAtMouseEvent(e);
      };
      const choose = () => {
        const all = this.app.vault.getFiles().filter((f) => N.EXTENSIONS.includes(f.extension.toLowerCase()) && !chosen.has(f));
        new Pick(this.app, all, (f) => f.path, (f) => {
          chosen.add(f);
          kept.files.push(f.path);
          drawFiles();
          this.updateRun();
        }, "Какой файл взять?").open();
      };
    }
    const note = setup.createDiv("pc-note");
    if (search) setup.hide();
    const live = el.createDiv("pc-live");
    // Пока процесс ни разу не запускали, проверять и закрывать нечего
    const later = el.createEl("details", { cls: "pc-more" });
    later.open = p.reports.length > 0 || (plugin.run?.proc.folder === folder && plugin.run.mode === "examples");
    later.createEl("summary", { text: "Проверка и замок" });
    const tests = later.createDiv("pc-setup");
    const ex = block(
      search ? "Вопросы" : "Проверка на примерах",
      p.examples.length
        ? `Примеров: ${p.examples.length}, повторов: ${p.repeats}.${judged ? "" : " Оценку ставите вы."}${p.examples.length < R.GOAL.examples ? " Лучше собрать хотя бы 10." : ""}`
        : "Примите верный ответ, и он сам станет примером. На примерах видно, держит ли процесс качество.",
    );
    button(ex, "Проверить", () => p.examples.length, () => begin("examples"));
    later.append(seal);
    const opened = new Set();
    this.updateRun = () => {
      const { run, status } = plugin;
      drawOuts();
      el.querySelector(".pc-sample")?.toggle(!!sampleOf() && !run?.active);
      buttons.forEach(([b, ready]) => (b.disabled = run?.active || status.state !== "ok" || problems.length > 0 || !ready()));
      note.setText(status.state === "error" ? "Сначала подключите модель: кнопка справа вверху." : !search && p.docs.length > 1 && buttons.length && !buttons[0][1]() ? "Нажмите на файл, который взять в работу, или вставьте текст." : run?.active && run.proc.folder !== folder ? `Сейчас идёт прогон «${run.proc.name}».` : "");
      live.empty();
      const at = run?.active && run.proc.folder === folder ? run.states[0]?.at : null;
      el.querySelectorAll(".pc-read > div").forEach((x, i) => x.toggleClass("is-now", i + 1 === at));
      if (run?.proc.folder === folder) this.drawRun(live, run, opened, drawLock);
      // после прогона состояние замка могло смениться
      if (sealed !== run?.active) {
        if (sealed) drawLock().catch((e) => console.error("замок", e));
        sealed = run?.active;
      }
    };
    this.updateRun();
  }

  // Нажали на глагол: что это за кирпич, кто его выполняет и как его пишут.
  explain(row, step, p) {
    const old = row.querySelector(".pc-why");
    if (old) return old.remove();
    const o = O.OPS.find((x) => x.id === step?.op);
    if (!o) return;
    const box = row.createDiv("pc-why");
    box.createDiv({ text: `${o.about[0].toUpperCase()}${o.about.slice(1)}.` });
    box.createDiv({ cls: "pc-group-about", text: `Выполняет: ${o.who}. Пример: ${o.example}` });
    if (step.letters) box.createDiv({ text: "Письма берутся из подключённой почты в момент запуска. Поменяйте в строке число дней, допишите от «Анна» или со словами «договор», если нужны не все. Можно и вставить письма в поле ниже, тогда в почту процесс не пойдёт." });
    if (step.op !== "загрузи" || step.link || step.letters) return;
    box.createDiv({ text: "Материал берётся из поля ниже: вставьте текст или бросьте туда файл. Файлы из папки «документы» этого процесса появятся там же." });
    box.createEl("button", { cls: "pc-chip", text: "Показать папку «документы»" }).onclick = () => this.reveal(`${p.folder}/документы`);
  }
  async reveal(path) {
    if (!this.app.vault.getFolderByPath(path)) await this.app.vault.createFolder(path);
    this.app.internalPlugins?.getEnabledPluginById?.("file-explorer")?.revealInFolder(this.app.vault.getFolderByPath(path));
  }

  drawRun(el, run, opened, drawn) {
    const { proc, rows, states, mode } = run;
    const docs = mode === "docs";
    const head = el.createDiv("pc-run-head");
    const sum = docs ? null : R.summary(rows, run.repeats);
    const skipped = states.reduce((n, s) => n + s.skipped, 0);
    const title = run.active ? (run.stop ? "Останавливаю после этого ответа…" : "Идёт прогон") : run.problem ? "Прогон прервался" : sum ? sum.verdict : run.stop ? "Остановлено" : skipped ? "Проба готова" : "Готово";
    head.createEl("h2", { text: title });
    if (run.problem) head.createEl("p", { cls: "pc-lead", text: run.problem });
    if (!docs) {
      const bar = head.createDiv({ cls: "pc-bar", attr: { role: "progressbar", "aria-valuenow": run.done, "aria-valuemax": run.total } });
      bar.createDiv().style.width = `${run.total ? (100 * (run.done + (run.active ? partOf(run.now) : 0))) / run.total : 0}%`;
    }
    const now = docs ? states.find((s) => s.state === "run") : null;
    const [done, total] = docs ? [now?.done ?? 0, now?.total ?? 0] : [run.done, run.total];
    const left = run.done ? (((Date.now() - run.begun) / run.done) * (total - done)) / 60_000 : 0;
    const facts = docs ? [`Вызовов модели: ${run.done}`] : run.active && run.now ? [whereNow(run)] : [`${run.done} из ${run.total || "…"}`];
    if (run.active && run.done && total && !now?.proc.text) facts.push(`${docs && states.length > 1 ? "на этот шаг " : ""}${left < 1 ? "меньше минуты" : `ещё около ${Math.round(left)} мин`}`);
    if (sum && !run.active) facts.push(`${sum.auto ? "стабильно верны" : "прошли проверку формы"}: ${sum.stable} из ${rows.length}`);
    if (!run.active && skipped) facts.push(`не обработано частей: ${skipped}`);
    head.createDiv({ cls: "pc-group-about", text: facts.join(" · ") });
    if (!run.active && run.diff) {
      const { better, worse, spec } = run.diff;
      const names = (list) => `${list.length} (${list.slice(0, 3).join(", ")}${list.length > 3 ? " и ещё" : ""})`;
      const box = head.createDiv({ cls: "pc-diff", attr: { "data-bad": String(worse.length > 0) } });
      box.createSpan({ text: worse.length || better.length ? `По сравнению с прошлой проверкой ${[better.length && `лучше стало ${names(better)}`, worse.length && `хуже стало ${names(worse)}`].filter(Boolean).join(", ")}.` : "Не хуже, чем в прошлую проверку." });
      if (worse.length && spec && !run.diff.solved) {
        box.createEl("button", { cls: "pc-chip", text: "Вернуть прошлую инструкцию" }).onclick = async () => {
          await this.app.vault.modify(proc.specFile, spec);
          delete this.plugin.settings.seen?.[proc.folder];
          run.diff.solved = true;
          new Notice("Вернул инструкцию, с которой примеры проходили лучше.");
          this.showProcess(proc.folder);
        };
        box.createEl("button", { cls: "pc-chip", text: "Оставить новую" }).onclick = async () => {
          await this.plugin.weigh(run, true);
          run.diff.solved = true;
          this.updateRun();
        };
      }
    }
    const actions = head.createDiv("pc-actions");
    if (run.active)
      actions.createEl("button", { text: "Остановить" }).onclick = () => {
        run.stop = true;
        this.updateRun();
      };
    if (!run.active && run.trace) actions.createEl("button", { text: "Ход работы" }).onclick = () => this.openFile(run.trace);
    if (!run.active && run.file) actions.createEl("button", { text: docs ? "Открыть результат" : "Открыть отчёт" }).onclick = () => this.openFile(run.file);

    const fold = (id, title) => {
      const box = el.createEl("details", { cls: "pc-row" });
      if (docs && states.length === 1 && !opened.has(`seen ${run.started}`)) opened.add(id).add(`seen ${run.started}`); // ход одного процесса виден сразу
      box.open = opened.has(id);
      box.ontoggle = () => (box.open ? opened.add(id) : opened.delete(id));
      const s = box.createEl("summary");
      s.createSpan({ cls: "pc-row-name", text: title });
      return [s, box.createDiv("pc-row-body")];
    };
    if (docs) {
      states.forEach((s, i) => {
        const [line, inside] = fold(i, states.length > 1 ? `${i + 1}. ${s.title}` : s.title);
        line.parentElement.dataset.state = s.state;
        line.createSpan({ cls: "pc-group-about", text: s.state === "wait" ? "ждёт" : `${s.done} из ${s.total}${s.at ? ` · шаг ${s.at}` : ""} · получилось ${s.made}` });
        const bar = line.createDiv("pc-bar pc-bar-step");
        // внутри одного документа полоса идёт по шагам
        const part = s.live && s.proc.text ? ((s.at ?? 1) - 1) / s.proc.text.steps.length : 0;
        bar.createDiv().style.width = `${s.total ? (100 * (s.done + part)) / s.total : 0}%`;
        const errors = [...(run.warn ?? []), ...s.rows.flatMap((r) => r.errors)];
        if (errors.length) {
          const ul = inside.createEl("ul");
          errors.slice(0, 20).forEach((t) => ul.createEl("li", { text: t }));
        }
        if (s.file && states.length > 1) inside.createEl("a", { text: "Открыть, что получилось" }).onclick = () => this.openFile(s.file);
        else if (!errors.length && !s.proc.text && !s.rows.length) inside.setText(s.state === "wait" ? "Ещё не запускался." : "Замечаний нет.");
        const alone = states.length === 1 && !run.active;
        if (s.live && run.active) this.drawLog(inside, s.live.log, s.total > 1 ? s.live.name : null, { steps: s.proc.text.steps });
        s.rows.slice(0, 10).forEach((r) => {
          if (alone && !s.proc.text && r.unit && r.answer) {
            if (s.rows.length > 1) inside.createDiv({ cls: "pc-extra-title", text: r.name });
            this.drawRecord(inside, proc, r, () => this.plugin.saveStep(run, s));
            return;
          }
          if (!r.log) return;
          if (alone && r.unit && r.answer) {
            // Сначала ответ и решение человека, ход ниже
            if (s.rows.length > 1) inside.createDiv({ cls: "pc-extra-title", text: r.name });
            MarkdownRenderer.render(this.app, showOf(proc)?.(r.answer) ?? C.answerMd(proc.gives, r.answer), inside.createDiv("pc-answer markdown-rendered"), "", this);
            this.drawAccept(inside, proc, r);
            inside.createDiv({ cls: "pc-extra-title", text: "Как получилось" });
          }
          this.drawLog(inside, r.log, s.rows.length > 1 ? r.name : null, alone && r.unit ? { fix: (at, value) => this.plugin.continueRun(run, r, at, value) } : {});
        });
      });
      return;
    }
    const words = { ok: "верно", done: "по форме верно", weak: "неточно", bad: "не прошёл проверку", wait: "ждёт" };
    // Пример, который сейчас в работе, раскрыт сам: видно, что модель занята делом
    const first = run.active && run.now?.row.name;
    if (first && !opened.has(`seen ${run.started}`)) opened.add(first).add(`seen ${run.started}`);
    rows.forEach((row) => {
      const [line, inside] = fold(row.name, row.name);
      const dots = line.createSpan("pc-dots");
      for (let i = 0; i < run.repeats; i++) {
        const state = R.cellState(row.cells[i]);
        dots.createSpan({ cls: "pc-cell", attr: { "data-state": state, "aria-label": `Повтор ${i + 1}: ${words[state]}` } });
      }
      const notes = [...new Set(row.cells.flatMap((c) => [...c.errors, ...(c.score?.notes ?? [])]))];
      if (notes.length) {
        const ul = inside.createEl("ul");
        notes.forEach((n) => ul.createEl("li", { text: n }));
      }
      const live = run.active && run.now?.row === row ? run.now.states.at(-1)?.live : null;
      if (live) this.drawLog(inside.createDiv(), live.log, `Повтор ${run.now.repeat}`, { steps: run.now.states.at(-1).proc.text?.steps });
      const last = row.cells.at(-1);
      if (!last) return live ? null : inside.setText("Ещё не запускался.");
      if (!sum.auto && !run.active) {
        const stars = inside.createDiv("pc-chips");
        stars.createSpan({ cls: "pc-hints-label", text: "Ваша оценка:" });
        for (let n = 1; n <= 5; n++) {
          const b = stars.createEl("button", { cls: "pc-chip", text: String(n) });
          b.ariaPressed = String(row.rating === n);
          b.onclick = async () => {
            row.rating = n;
            this.updateRun();
            await this.plugin.writeReport(run).then(() => drawn?.(), (e) => new Notice(`Оценка не записалась: ${e.message}`));
          };
        }
      }
      const answer = inside.createDiv("pc-answer markdown-rendered");
      MarkdownRenderer.render(this.app, showOf(proc)?.(last.answer) ?? C.answerMd(proc.gives, last.answer), answer, "", this);
      if (last.log) this.drawLog(inside, last.log);
    });
  }

  // Что процесс достаёт из материала. Слова человека лежат в спеке как есть, здесь видно, как они поняты.
  async drawWants(el, p) {
    const { plugin } = this;
    const { contract: c, folder } = p;
    const { settings } = plugin;
    if (C.isPlain(c) && !c.fields[0].about) c.notes.length || el.addClass("is-plain");
    const now = Object.fromEntries(c.fields.map((f) => [f.name, F.saidOf(f)]));
    const seen = (settings.seen ??= {})[folder];
    // Спеку поправили раньше, чем открыли этот экран: своими словами записанное всё равно показываем как новое
    const own = c.fields.filter((f) => f.about || f.guess || f.must).map((f) => f.name);
    if (!seen && !own.length) {
      settings.seen[folder] = now;
      plugin.saveSoon();
    }
    const fresh = seen ? c.fields.filter((f) => seen[f.name] !== now[f.name]).map((f) => f.name) : own;
    const gone = seen ? Object.keys(seen).filter((n) => !(n in now)) : [];
    const redo = async () => {
      if (this.tab !== "run" || this.folder !== folder) return;
      const top = this.contentEl.scrollTop;
      await this.showProcess(folder);
      this.contentEl.scrollTop = top;
    };
    const write = async (name, next) => {
      try {
        const own = await plugin.ownOf(folder);
        const file = this.app.vault.getFileByPath(`${own}/спека.md`);
        await this.app.vault.process(file, (md) => F.setField(md, name, next));
        if (own !== folder) return this.go("run", own);
        const after = F.readFields(await this.app.vault.read(file));
        settings.seen[folder] = { ...(settings.seen[folder] ?? Object.fromEntries(c.fields.filter((f) => !own.includes(f.name)).map((f) => [f.name, now[f.name]]))), ...Object.fromEntries(after.fields.filter((f) => f.name === name || f.name === next?.name.toLowerCase()).map((f) => [f.name, F.saidOf(f)])) };
        if (name && name !== next?.name.toLowerCase()) delete settings.seen[folder][name];
        plugin.saveSoon();
        redo();
      } catch (e) {
        new Notice(`Поле не записалось: ${e.message}`);
      }
    };
    const kindOf = (f, extra = {}) => C.kindText({ ...f, ...extra });
    el.createDiv({ cls: "pc-group-name", text: "Что получится" });
    if (fresh.length || gone.length) {
      const top = el.createDiv("pc-wants-top");
      top.createSpan({ text: `Вы изменили инструкцию.${fresh.length ? " Я понял так:" : ""}${gone.length ? ` Убрано: ${gone.join(", ")}.` : ""}` });
      top.createEl("a", { text: "Всё верно" }).onclick = () => {
        settings.seen[folder] = now;
        plugin.saveSoon();
        redo();
      };
    }
    c.notes.forEach((t) => el.createDiv({ cls: "pc-group-about", text: t }));
    const edit = (row, f) => {
      if (row.querySelector(".pc-want-edit")) return row.querySelector(".pc-want-edit").remove();
      const box = row.createDiv("pc-want-edit");
      const name = box.createEl("input", { attr: { type: "text", placeholder: "Название, например «тональность»", "aria-label": "Название поля" } });
      name.value = f?.name ?? "";
      const words = box.createEl("textarea", { attr: { rows: 2, placeholder: "Что сюда писать, своими словами: «спокойно, злится или нейтрально»", "aria-label": "Что сюда писать" } });
      words.value = f ? kindOf(f, { empty: false }).replace(/^текст(; )?/, "").replace(/;? ?до 300$/, "") : "";
      const hear = box.createDiv("pc-group-about");
      const flag = (text, on) => {
        const l = box.createEl("label", { cls: "pc-option" });
        const i = l.createEl("input", { attr: { type: "checkbox" } });
        i.checked = on;
        l.createSpan({ text });
        i.onchange = () => listen();
        return i;
      };
      const row2 = () => ({ name: name.value.replaceAll("|", " ").trim(), kind: [words.value.trim(), may.checked && "можно пусто"].filter(Boolean).join("; "), role: check.checked ? "сверять" : f?.role === "ключ" ? "ключ" : "" });
      const listen = () => {
        const x = row2();
        const as = F.readFields(F.setField("## Поля ответа\n", null, { ...x, name: x.name || "поле" })).fields[0];
        hear.setText(`Понимаю так: ${F.saidOf(as)}`);
        ok.disabled = !x.name || (x.name.toLowerCase() !== f?.name && c.fields.some((y) => y.name === x.name.toLowerCase()));
      };
      const may = flag("Если в тексте этого нет, оставлять пустым", f ? f.empty : true);
      const check = flag("Сверять с верными ответами при проверке", f ? f.role === "сверять" : false);
      const acts = box.createDiv("pc-actions");
      const ok = acts.createEl("button", { cls: "mod-cta", text: f ? "Сохранить" : "Добавить" });
      ok.onclick = () => write(f?.name ?? null, row2());
      if (f && c.fields.length > 1) acts.createEl("button", { text: "Убрать поле" }).onclick = () => write(f.name, null);
      name.oninput = words.oninput = listen;
      listen();
      (f ? words : name).focus();
    };
    for (const f of c.fields) {
      const row = el.createDiv({ cls: "pc-want", attr: { "data-new": String(fresh.includes(f.name)) } });
      const line = row.createEl("button", { cls: "pc-want-line", attr: { "aria-label": `Изменить поле «${f.name}»` } });
      line.createSpan({ cls: "pc-want-name", text: f.name });
      line.createSpan({ cls: "pc-want-said", text: now[f.name] });
      line.onclick = () => edit(row, f);
      const ask = (text, answers) => {
        const q = row.createDiv("pc-want-ask");
        q.createSpan({ text });
        answers.forEach(([label, go]) => (q.createEl("button", { cls: "pc-chip", text: label }).onclick = go));
        return q;
      };
      const base = { name: f.name, role: f.role };
      if (p.clash?.includes(f.name))
        ask("Если в тексте этого нет, что делать?", [["Оставить пустым", () => write(f.name, { ...base, kind: kindOf(f, { empty: true }) })], ["Считать ошибкой", async () => {
          const own = await plugin.ownOf(folder);
          await this.app.vault.process(this.app.vault.getFileByPath(`${own}/спека.md`), (md) => F.settle(md, f.name));
          own === folder ? redo() : this.go("run", own);
        }]]);
      else if (f.guess)
        ask("Выбирать что-то одно или выписывать всё это?", [["Выбирать одно", () => write(f.name, { ...base, kind: kindOf(f) })], ["Выписывать", () => write(f.name, { ...base, kind: `текст: ${f.options.join(", ")}` })]]);
      else if (F.canList(f) && plugin.status.state === "ok") {
        // Код слов не узнал. Модель один раз предлагает строгий вид, решает человек.
        const key = `${f.name}|${f.about}`;
        const offers = ((plugin.offers ??= {})[folder] ??= {});
        const show = (o) => {
          if (!o?.options?.length || !row.isConnected) return;
          const several = o.kind === "несколько из";
          ask(`${several ? "Может, отмечать из списка" : "Может, выбирать из списка"}: ${o.options.join(", ")}?`, [["Да, так", () => write(f.name, { ...base, kind: `${o.kind}: ${o.options.join(", ")}${f.empty ? "; можно пусто" : ""}` })], ["Нет, словами", () => {
            offers[key] = null;
            settings.words = [...new Set([...(settings.words ?? []), `${folder}|${key}`])].slice(-200);
            plugin.saveSoon();
            redo();
          }]]);
        };
        if (settings.words?.includes(`${folder}|${key}`)) continue;
        if (!(key in offers) && !plugin.run?.active && fresh.includes(f.name)) offers[key] = plugin.offerList(p, f).catch(() => null);
        if (offers[key]) {
          const wait = row.createDiv({ cls: "pc-group-about", text: "Смотрю, не сделать ли из этого список…" });
          Promise.resolve(offers[key]).then((o) => (wait.remove(), show(o)));
        }
      }
    }
    const plus = el.createDiv("pc-want");
    plus.createEl("button", { cls: "pc-chip", text: "+ Добавить поле" }).onclick = () => edit(plus, null);
    if (fresh.length && p.examples.length) {
      const old = p.examples.some((e) => e.expected?.some((r) => fresh.some((n) => !(n in r))));
      el.createDiv({ cls: "pc-group-about", text: old ? "В старых примерах новых полей нет, поэтому по ним сверяется только прежнее. Примите пару новых ответов, и проверка узнает и их." : "Инструкция изменилась. Проверка на примерах покажет, не стало ли хуже." });
    }
  }

  // Ответ по полям: прочитать, принять или поправить на месте
  drawRecord(el, proc, row, save) {
    const { gives: c } = proc;
    const box = el.createDiv("pc-record");
    const list = C.records(c, row.answer);
    const draw = (editing) => {
      box.empty();
      if (!list.length) box.createDiv({ cls: "pc-group-about", text: "Записей в этом материале не нашлось." });
      const inputs = list.slice(0, editing ? 40 : 200).map((r, i) => {
        if (c.many) box.createDiv({ cls: "pc-extra-title", text: `Запись ${i + 1}` });
        return c.fields.map((f) => {
          const line = box.createDiv("pc-record-line");
          line.createSpan({ cls: "pc-want-name", text: C.isPlain(c) ? "" : f.name });
          if (!editing) return void line.createSpan({ cls: r[f.name] ? "" : "pc-group-about", text: r[f.name] || "пусто" });
          if (f.kind === "один из") {
            const s = line.createEl("select", { cls: "dropdown", attr: { "aria-label": f.name } });
            [...(f.empty || !r[f.name] ? [""] : []), ...f.options].forEach((o) => s.createEl("option", { value: o, text: o || "пусто" }));
            s.value = r[f.name];
            return () => s.value;
          }
          if (f.kind === "несколько из") {
            const chips = line.createDiv("pc-chips");
            const on = new Set(String(r[f.name]).split(", ").filter(Boolean));
            f.options.forEach((o) => {
              const b = chips.createEl("button", { cls: "pc-chip", text: o });
              b.ariaPressed = String(on.has(o));
              b.onclick = () => (on.has(o) ? on.delete(o) : on.add(o), (b.ariaPressed = String(on.has(o))));
            });
            return () => f.options.filter((o) => on.has(o)).join(", ");
          }
          const a = line.createEl("textarea", { attr: { rows: String(Math.min(5, 1 + Math.floor(String(r[f.name]).length / 60))), "aria-label": f.name } });
          a.value = r[f.name];
          return () => a.value.replace(/\s+/g, " ").trim();
        });
      });
      const bar = box.createDiv("pc-accept");
      if (row.kept) return void bar.setText("Добавлено в примеры. По ним видно, не стало ли хуже после правок.");
      const keep = async () => {
        try {
          await this.plugin.keepExample(proc, row, C.answerMd(c, row.answer));
          row.kept = true;
          draw(false);
        } catch (e) {
          new Notice(`Пример не записался: ${e.message}`);
        }
      };
      if (!editing) {
        bar.createEl("button", { text: "Верно, в примеры" }).onclick = keep;
        if (list.length) bar.createEl("button", { text: "Поправить" }).onclick = () => draw(true);
        return;
      }
      bar.createEl("button", { cls: "mod-cta", text: "Сохранить как верный ответ" }).onclick = async () => {
        inputs.forEach((fields, i) => fields.forEach((get, k) => (list[i][c.fields[k].name] = get())));
        await save().catch((e) => new Notice(`Результат не записался: ${e.message}`));
        await keep();
      };
      bar.createEl("button", { text: "Отмена" }).onclick = () => draw(false);
    };
    draw(false);
  }

  // Трассировка: что сделала каждая строка, кто её выполнял и сколько это заняло.
  // steps есть, пока прогон идёт: тогда видно и то, что ещё впереди. fix(место, значение) продолжает прогон с исправленного шага.
  drawLog(el, log, title, { steps, fix } = {}) {
    const box = el.createDiv("pc-log");
    if (title) box.createDiv({ cls: "pc-extra-title", text: title });
    const longest = Math.max(1, ...log.map((x) => x.ms ?? 0));
    const words = (row, text) => T.mark(text).forEach((t) => row.createSpan({ cls: t.cls && `pc-w-${t.cls}`, text: t.cls === "link" ? t.text.replace(/^\[\[(?:.*\|)?|\]\]$/g, "") : t.text }));
    log.forEach((x, at) => {
      const now = x.ms === null;
      const row = box.createDiv({ cls: "pc-log-row", attr: { "data-bad": String(!!x.bad), "data-now": String(now), ...(x.rung !== null && { "data-rung": String(x.rung ?? 0) }) } });
      const line = row.createDiv("pc-log-line");
      words(line.createDiv("pc-log-text"), `${x.n}. ${x.text}`);
      const calls = x.calls ?? [];
      const said = [now ? "идёт" : Trace.time(x.ms ?? 0), calls.length > 1 ? `вызовов: ${calls.length}` : ""].filter(Boolean).join(" · ");
      line.createDiv({ cls: "pc-log-time", text: said, attr: now ? { "data-begun": String(x.begun) } : {} });
      row.createDiv("pc-time").createDiv().style.width = now ? "100%" : `${Math.max(1, (100 * (x.ms ?? 0)) / longest)}%`;
      if (x.note) row.createDiv({ cls: "pc-note-line", text: x.note });
      const value = row.createDiv({ cls: "pc-said", text: x.fixed ? `исправлено вами: ${x.said}` : x.said });
      value.onclick = () => value.toggleClass("is-open", true);
      const links = row.createDiv("pc-links pc-log-links");
      if (!now && calls.length) {
        let open = null;
        const a = links.createEl("a", { text: "Что видела модель" });
        a.onclick = () => {
          if (open) return void (open = open.remove());
          open = row.createDiv("pc-calls");
          calls.forEach((c) => {
            open.createDiv({ cls: "pc-extra-title", text: `${c.role}, ${Trace.time(c.ms)}${c.tries > 1 ? `, со второй попытки` : ""}` });
            open.createEl("pre", { text: `${c.spec}\n\n${c.input}` });
            open.createEl("pre", { text: c.answer ? Object.entries(c.answer).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n") : c.errors.join("\n") });
          });
        };
      }
      const s = T.parseText(x.text)[0];
      if (fix && s.name && ["напиши", "найди", "посчитай", "вызови"].includes(s.op))
        links.createEl("a", { text: "Исправить и продолжить" }).onclick = () => {
          value.empty();
          links.empty();
          const area = value.createEl("textarea", { attr: { "aria-label": `Правильный ответ шага ${x.n}`, rows: "4" } });
          area.value = x.bad ? "" : x.full ?? x.said;
          const go = value.createDiv("pc-actions").createEl("button", { cls: "mod-cta", text: "Продолжить отсюда" });
          go.onclick = () => area.value.trim() && fix(at, area.value);
          area.focus();
        };
    });
    const last = log.at(-1)?.n ?? 0;
    steps?.slice(last).forEach((s) => {
      const row = box.createDiv({ cls: "pc-log-row is-ahead" });
      words(row, `${s.n}. ${s.raw}`);
    });
  }

  // Процесс работает и без примеров. Они копятся из ответов, которые человек принял или поправил.
  drawAccept(el, proc, row) {
    const bar = el.createDiv("pc-accept");
    const text = showOf(proc)?.(row.answer) ?? C.answerMd(proc.gives, row.answer);
    const keep = async (value) => {
      try {
        await this.plugin.keepExample(proc, row, value);
        row.kept = true;
        const { tour } = this.plugin.settings;
        if (tour?.folder === proc.folder) {
          this.plugin.settings.tour = { ...tour, kept: true };
          this.plugin.saveSoon();
          this.drawTour();
        }
        bar.setText("Добавлено в примеры. Замок проверит процесс и на нём.");
      } catch (e) {
        new Notice(`Пример не записался: ${e.message}`);
      }
    };
    if (row.kept) return void bar.setText("Добавлено в примеры. Замок проверит процесс и на нём.");
    bar.createEl("button", { text: "Верно, в примеры" }).onclick = () => keep(C.answerMd(proc.gives, row.answer));
    if (C.isPlain(proc.gives))
      bar.createEl("button", { text: "Поправить ответ" }).onclick = () => {
        bar.empty();
        const area = bar.createEl("textarea", { attr: { "aria-label": "Правильный ответ", rows: "6" } });
        area.value = text;
        bar.createEl("button", { cls: "mod-cta", text: "Сохранить как пример" }).onclick = () => area.value.trim() && keep(area.value);
        area.focus();
      };
  }
};
