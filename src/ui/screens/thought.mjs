import { Menu, Notice, requestUrl, setIcon } from "obsidian";
import * as Cards from "../../cards.mjs";
import { AGENT_ICON, EMPTY, EVERYDAY, KIT, STAGES, demandsOf, drawOutside, drawRungs, named, plainly, promiseOf, rungsOf, short, topOnly, withTimeout } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as K from "../../core.mjs";
import * as L from "../../library.mjs";
import * as Lora from "../../lora.mjs";
import * as N from "../../normalize.mjs";
import { outside } from "../../outside.mjs";
import { MAP_LINES, deckLines, wantsOf, wire } from "../../reach.mjs";
import * as R from "../../run.mjs";
import * as T from "../../text.mjs";
import { Pick } from "../windows.mjs";
import { columnsOf, titleOf, whenOf } from "../../listen.mjs";

export const Thought = (Base) => class extends Base {
  startDraft(d) {
    this.plugin.settings.draft = { answers: {}, touched: false, left: 0, ...d };
    this.plugin.saveSoon();
    if (this.tab === "new") this.show();
  }

  // Работа идёт в плагине: вкладку можно закрыть и вернуться.
  async withJob(text, work) {
    const { plugin } = this;
    if (plugin.job) return;
    plugin.failed = null;
    const job = (plugin.job = { text, stop: false });
    const tell = (t, role = job.role) => {
      if (job.stop) throw new Error("stop");
      Object.assign(job, { text: t, role });
      plugin.listeners.forEach((f) => f());
    };
    try {
      tell(text);
      await work(tell, job);
    } catch (e) {
      // Уведомление исчезает, и человек не знает, что делать. Поэтому причина остаётся на экране вместе с кнопкой.
      if (!job.stop) plugin.failed = { text: plainly(e), again: () => this.withJob(text, work) };
      console.error(e);
    }
    plugin.job = null;
    plugin.listeners.forEach((f) => f());
  }

  // Агенты работают по очереди. Видно, чья сейчас.
  drawTeam(el) {
    const { job, failed } = this.plugin;
    el.empty();
    if (!job && failed) {
      const box = el.createDiv({ cls: "pc-failed", attr: { role: "alert" } });
      box.createDiv({ cls: "pc-extra-title", text: "Не получилось" });
      box.createDiv({ text: failed.text });
      const row = box.createDiv("pc-actions");
      row.createEl("button", { cls: "mod-cta", text: "Ещё раз" }).onclick = failed.again;
      row.createEl("button", { text: "Убрать" }).onclick = () => {
        this.plugin.failed = null;
        this.updateActions();
      };
      return;
    }
    if (!job || (!job.role && !job.stages)) return;
    const at = job.stages?.findIndex((s) => s.is.test(job.text)) ?? -1;
    if (at >= 0) job.at = Math.max(at, job.at ?? 0);
    if (job.stages) {
      const { length } = job.stages;
      const bar = el.createDiv({ cls: "pc-way", attr: { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(length), "aria-valuenow": String(job.at ?? 0) } });
      job.stages.forEach((s, i) => {
        const x = bar.createDiv({ cls: "pc-way-item", attr: { "data-state": i < (job.at ?? 0) ? "done" : i === (job.at ?? 0) ? "now" : "next" } });
        x.createDiv("pc-way-line");
        x.createSpan({ text: s.name });
      });
    }
    const row = el.createDiv({ cls: "pc-team", attr: { "aria-label": "Сейчас работает" } });
    for (const name of L.ROLES.keys()) {
      const a = row.createSpan({ cls: "pc-agent", attr: { "data-on": String(name === (job.role ?? "планировщик")) } });
      setIcon(a.createSpan(), AGENT_ICON[name] ?? "bot");
      a.appendText(name);
    }
    el.createDiv({ cls: "pc-note", text: job.text });
  }

  send = (...a) => withTimeout(requestUrl(...a), 600_000);

  think() {
    return this.withJob("Слушаю…", async (tell, job) => {
      // Ход виден по этапам: человек знает, сколько уже сделано и сколько осталось.
      job.stages = STAGES;
      tell("Слушаю…", "планировщик");
      const { protocol, list } = await this.plugin.loras();
      if (protocol.problems.length) throw new Error(`Заметка «${protocol.name}»: ${protocol.problems[0]}`);
      const loras = list.filter((l) => !l.problems.length);
      const units = this.material.text.trim() ? [{ name: "мысль", text: this.material.text }] : [];
      for (const f of this.materialFiles()) if (!units.length) units.push({ name: f.name, text: await this.plugin.readDoc(f) });
      const conn = await this.plugin.agents();
      const [state] = K.newStates(protocol, () => tell(state.total > 1 ? `Слушаю… ${state.done} из ${state.total}` : "Слушаю…", "планировщик"));
      // Одна неточная цитата не должна губить всю мысль: негодные записи выбрасываем, остальные оставляем.
      let dropped = 0;
      const listen = async (p, j) => {
        const res = await R.once(this.send, conn, p, j);
        if (!res.errors.length || !Array.isArray(res.answer?.записи)) return res;
        const good = res.answer.записи.filter((x) => x && typeof x === "object").map((x) => Lora.settle(p, x, j.input)).filter((x) => !C.check(p.contract, { записи: [x] }, j.input).length);
        dropped += res.answer.записи.length - good.length;
        return good.length ? { ...res, answer: { записи: good }, errors: [] } : res;
      };
      await K.execute(protocol, units, listen, [state], { limit: 20, room: conn.room, stopped: () => job.stop });
      const all = state.rows.flatMap((x) => x.answer?.записи ?? []);
      let notes = all.filter((x, i) => all.findIndex((y) => C.flat(y[protocol.gist]) === C.flat(x[protocol.gist])) === i);
      // Модель так и не выписала ничего годного: берём строки человека как есть, работа на этом не встаёт.
      if (!notes.length && !job.stop) notes = Lora.plainNotes(protocol, units[0]?.text ?? "");
      if (!notes.length) throw new Error("Здесь пока нет мысли. Напишите одной-двумя фразами, что есть и что хочется получить.");
      tell("Подбираю заготовку…");
      const lora = await Lora.choose(this.send, conn, protocol, loras, notes);
      await this.lay(tell, { notes, lora: lora.name, left: state.skipped + dropped + state.rows.reduce((n, x) => n + x.errors.length, 0), answers: {} });
    });
  }

  // Заполнить выбранную лору словами человека
  async lay(tell, d) {
    const { protocol, list } = await this.plugin.loras();
    const lora = list.find((l) => l.name === d.lora);
    const conn = await this.plugin.agents();
    const said = Object.entries(d.answers).filter(([, a]) => a.trim()).map(([k, a]) => `${k} ${a}`);
    const answers = [...said, ...outside(this.material.text).map((o) => o.plan)];
    tell("Заполняю фразу…");
    const values = await Lora.fill(this.send, conn, protocol, lora, { notes: d.notes, answers, thought: this.material.text });
    const columns = columnsOf(this.material.text);
    if (columns && lora.blanks.includes("колонки")) values["колонки"] = columns;
    const want = wantsOf(this.material.text);
    const known = want.deck ? deckLines(want.deck) : want.map ? MAP_LINES : null; // такие строки известны заранее, складывать их модели незачем
    let lines = known ?? lora.lines;
    let name = "";
    if (!lines.length) {
      tell("Складываю кирпичи…");
      const all = (await this.plugin.processes()).filter((p) => !lora.calls.length || lora.calls.some((c) => p.folder.endsWith(c.replace(/\/спека$/, ""))));
      const forms = N.overview(await this.materialBlocks()).map((x) => x.form);
      const texts = new Map();
      // проверка черновика идёт тем же кодом, что и запуск
      const known = new Map(all.map((p) => [`${p.folder}/спека`, p]));
      const got = await Lora.compose(this.send, conn, protocol, lora, {
        notes: d.notes, answers, forms, processes: all.filter((p) => !K.typecheck(p).length),
        check: (rows) => T.link(T.parseText(T.numbered(rows)), { called: known, loaded: texts, signature: K.signature }).issues,
      });
      ({ lines, name } = got);
    }
    lines = wire(lines, want); // почту и отправку добавляет код, а не модель
    const seen = Lora.fillIn(lines.join("\n"), values).split("\n");
    const task = `${Lora.fillIn(lora.phrase, values)}\n${Lora.thoughts(protocol, d.notes, said)}`;
    const avoid = Lora.tidy(values["чего не допускать"]);
    // Без навыков, требований и примеров процесс тоже работает, поэтому их неудача не отменяет сделанное.
    const extra = async (text, role, or, work) => {
      tell(text, role);
      try {
        return await work();
      } catch (e) {
        console.error(text, e);
        return or;
      }
    };
    const skills = known ? [] : await extra("Подбираю навыки…", "планировщик", [], async () => Cards.pick(this.send, conn, await this.plugin.cards(), task));
    const { lines: checked, moved } = Cards.fold(Cards.guard(Cards.equip(lines, skills)));
    lines = checked;
    // Колонки таблицы и есть требования: их проверяет код
    const table = T.parseText(T.numbered(lines)).some((s) => s.columns);
    const demands = table || known || Cards.several(T.parseText(T.numbered(lines))) ? [] : [...moved, ...(await extra("Пишу требования…", "критик", [], () => Cards.demands(this.send, conn, { task, lines: seen, ban: !!avoid })))].slice(0, 5);
    const samples = known ? [] : await extra("Придумываю примеры для проверки…", "планировщик", [], () => Cards.samples(this.send, conn, { task, lines: seen, traps: avoid }));
    if (!demands.length && !avoid) lines = lines.filter((l) => !/: все требования\. Если нет/.test(l));
    const what = values["что получить"] ?? "";
    this.startDraft({ ...d, values, demands, samples, lines: T.numbered(lines), name: L.safeName((titleOf(this.material.text) || name || (what && short(what[0].toUpperCase() + what.slice(1))) || d.lora).replace(/[\s,;:–—-]+$/, "")), touched: !lora.lines.length });
  }

  async showDraft() {
    const d = this.plugin.settings.draft;
    const { protocol, list } = await this.plugin.loras();
    if (this.plugin.settings.draft !== d || this.tab !== "new") return;
    this.body.empty();
    const lora = list.find((l) => l.name === d.lora);
    const el = this.body.createDiv("pc-screen");
    this.back(el, "Назад к мысли", () => {
      this.plugin.settings.draft = null;
      this.plugin.saveSoon();
      this.show();
    });
    const filled = () => (d.touched ? d.lines : Lora.fillIn(d.lines, d.values));
    const demands = () => {
      const avoid = Lora.tidy(d.values["чего не допускать"]);
      return [...(avoid ? [`Нет такого: ${avoid}`] : []), ...(d.demands ?? []).map((x) => x.trim()).filter(Boolean)];
    };

    if (lora) {
      const top = el.createDiv("pc-chips pc-lora");
      top.createSpan({ cls: "pc-hints-label", text: "Заготовка" });
      const pick = top.createEl("button", { cls: "pc-chip pc-form" });
      setIcon(pick.createSpan(), "layers");
      pick.appendText(lora.name);
      pick.onclick = (e) => {
        const menu = new Menu();
        list.filter((l) => !l.problems.length).forEach((l) => menu.addItem((m) => m.setTitle(l.name).setChecked(l.name === d.lora).onClick(() => this.withJob("Меняю заготовку…", (tell) => this.lay(tell, { ...d, lora: l.name })))));
        menu.showAtMouseEvent(e);
      };
      const line = el.createDiv("pc-sentence");
      lora.phrase.split(/(\{[^{}]+\})/).forEach((part) => {
        const key = part.match(/^\{(.+)\}$/)?.[1].trim();
        if (!key) return line.appendText(part);
        const slot = line.createSpan({ cls: "pc-slot", attr: { contenteditable: "plaintext-only", role: "textbox", "aria-label": key, "data-hint": key, spellcheck: "false" } });
        slot.textContent = d.values[key] ?? "";
        slot.onkeydown = (e) => e.key === "Enter" && !e.isComposing && (e.preventDefault(), slot.blur());
        slot.oninput = () => {
          if (!slot.textContent.trim()) slot.empty();
          d.values[key] = slot.textContent;
          if (!d.touched) editor.set(filled());
          this.plugin.saveSoon();
        };
      });
      const rest = lora.blanks.filter((b) => !Lora.blanks(lora.phrase).includes(b));
      rest.forEach((key) => {
        const l = el.createDiv("pc-line");
        l.appendText(`${key[0].toUpperCase()}${key.slice(1)}: `);
        const slot = l.createSpan({ cls: "pc-slot", attr: { contenteditable: "plaintext-only", role: "textbox", "aria-label": key, "data-hint": "впишите", spellcheck: "false" } });
        slot.textContent = d.values[key] ?? "";
        slot.oninput = () => {
          d.values[key] = slot.textContent.replace(/\s+/g, " ");
          if (!d.touched) editor.set(filled());
          this.plugin.saveSoon();
        };
      });
      const hints = [...lora.traps];
      if (hints.length && !d.values["чего не допускать"]?.trim()) {
        const row = el.createDiv("pc-hints");
        row.createSpan({ cls: "pc-hints-label", text: "Частые косяки:" });
        hints.forEach((t) => (row.createEl("button", { cls: "pc-chip", text: t }).onclick = () => {
          const was = d.values["чего не допускать"]?.trim();
          d.values["чего не допускать"] = [was, t].filter(Boolean).join(", ");
          el.querySelector('[aria-label="чего не допускать"]').textContent = d.values["чего не допускать"];
          if (!d.touched) editor.set(filled());
          this.plugin.saveSoon();
        }));
      }
    }

    drawOutside(el.createDiv(), this.material.text);

    const asks = d.notes.filter((x) => protocol.ask && x[protocol.kind] === protocol.ask);
    if (asks.length) {
      const box = el.createDiv("pc-extra");
      box.createDiv({ cls: "pc-extra-title", text: "Без этого не обойтись" });
      asks.forEach((x) => {
        const k = x[protocol.gist];
        const l = box.createEl("label", { cls: "pc-ask-me" });
        l.createSpan({ text: k });
        const i = l.createEl("input", { attr: { type: "text", placeholder: "Ответ, если знаете" } });
        i.value = d.answers[k] ?? "";
        i.oninput = () => {
          d.answers[k] = i.value;
          this.plugin.saveSoon();
        };
      });
      const again = box.createDiv("pc-actions").createEl("button", { text: "Учесть ответы" });
      again.onclick = () => this.withJob("Учитываю…", (tell) => this.lay(tell, { ...d }));
    }

    const editor = this.textEditor(el, filled(), { path: "", keep: (lora?.keep ?? []).join("\n"), get demands() { return demands(); } }, (text, own) => {
      if (own) {
        d.lines = text;
        d.touched = true;
      }
      this.plugin.saveSoon();
    }, () => this.updateActions());

    const test = el.createEl("details", { cls: "pc-preview" });
    const count = test.createEl("summary");
    const recount = () => count.setText(`Как буду проверять. Требований: ${demands().length}, примеров: ${d.samples?.length ?? 0}`);
    recount();
    const list2 = test.createEl("textarea", { cls: "pc-demands", attr: { rows: 5, placeholder: "По требованию на строку. На каждое можно ответить «да» или «нет»", "aria-labelledby": named("Требования") } });
    list2.value = (d.demands ?? []).join("\n");
    list2.oninput = () => {
      d.demands = list2.value.split("\n");
      recount();
      editor.check();
      this.plugin.saveSoon();
    };
    (d.samples ?? []).forEach((x) => {
      const p = test.createDiv("pc-heard");
      p.createSpan({ cls: "pc-tag", text: x.sort });
      p.createSpan({ text: x.input.length > 220 ? `${x.input.slice(0, 220)}…` : x.input });
    });
    if (d.samples?.length) test.createDiv({ cls: "pc-note", text: "Примеры придумала модель. Для честной проверки замените их настоящими." });

    if (d.notes.length) {
      const how = el.createEl("details", { cls: "pc-preview" });
      how.createEl("summary", { text: `Как я понял вашу мысль${d.left ? `. Не разобрано мест: ${d.left}` : ""}` });
      d.notes.forEach((x) => {
        const p = how.createDiv("pc-heard");
        p.createSpan({ cls: "pc-tag", text: x[protocol.kind] });
        p.createSpan({ text: x[protocol.gist] });
      });
    }

    const field = el.createEl("label", { cls: "pc-name" });
    field.createSpan({ cls: "pc-label", text: "Название процесса" });
    const name = field.createEl("input", { attr: { type: "text", placeholder: "Как назвать папку" } });
    name.value = d.name;
    name.oninput = () => {
      d.name = name.value;
      this.plugin.saveSoon();
      this.updateActions();
    };
    const actions = el.createDiv("pc-actions");
    const go = actions.createEl("button", { cls: "mod-cta pc-go", text: "Создать процесс" });
    const note = el.createDiv("pc-note");
    const queue = el.createDiv("pc-queue");
    let busy = false;
    this.updateActions = () => {
      const { job } = this.plugin;
      this.drawTeam(queue);
      el.toggleClass("pc-waiting", !!job);
      go.disabled = busy || !!job || editor.issues.length > 0 || !L.safeName(d.name);
      note.setText(job ? "" : editor.issues.length ? "Сначала поправьте подчёркнутые строки." : L.safeName(d.name) ? "" : "Осталось назвать процесс.");
    };
    go.onclick = async () => {
      busy = true;
      this.updateActions();
      try {
        const title = L.safeName(d.name);
        const avoid = Lora.tidy(d.values["чего не допускать"]);
        const lines = editor.value;
        const material = N.blocks(this.material.text).filter((b) => !["текст", "переписка"].includes(b.form) && b.text.trim());
        const files = {
          "спека.md": Lora.buildText({
            name: title, protocol, lora, model: this.plugin.active.model, lines, phrase: lora ? Lora.fillIn(lora.phrase, d.values).replace(/\{([^}]+)\}/g, "…") : "",
            demands: demands(), rules: [...(avoid ? [`Не допускай: ${avoid}`] : []), ...(lora?.traps ?? []).filter((t) => !avoid?.includes(t)).map((t) => `Не допускай: ${t}`)], notes: d.notes, thought: this.material.text,
          }),
        };
        (d.samples ?? []).forEach((x, i) => (files[`примеры/${String(i + 1).padStart(2, "0")} ${x.sort}.md`] = `---\nпридуман: да\n---\n## Вход\n${x.input.trim().replace(/^## /gm, "")}\n`));
        if (material.length) files["документы/материал.md"] = `${material.map((b) => b.text.trim()).join("\n\n")}\n`;
        const built = Object.fromEntries(T.parseText(lines).flatMap((x) => x.skills ?? []).filter((k) => L.CARDS.has(k) && !this.plugin.findNote(k, "")).map((k) => [`${this.plugin.dir(KIT.skill, "карточки", "встроенные")}/${k}.md`, L.CARDS.get(k)]));
        await this.plugin.writeAll(built, true);
        const folder = await this.plugin.createFiles(title, files, this.materialFiles());
        // «Каждое утро» человек уже сказал. Включает он сам: без присмотра работает только процесс под замком
        const when = !N.isDump(this.material.text) && whenOf(this.material.text);
        if (when && T.parseText(lines).some((x) => x.letters)) {
          this.plugin.saveAuto({ id: Date.now().toString(36), name: title, time: "09:00", days: [], path: "", to: "", process: folder, seen: [], log: [], ...when, say: undefined, take: "self" }, false);
          new Notice(`Автоматизация «${when.say}» готова и пока выключена. Включите её во вкладке «Автоматизация», когда процесс вас устроит.`, 12_000);
        }
        this.plugin.settings.draft = null;
        this.setMaterial(EMPTY);
        const { tour } = this.plugin.settings;
        if (tour && tour !== "off" && !tour.folder) this.plugin.settings.tour = { ...tour, folder };
        this.plugin.saveSoon();
        if (this.tab === "new") this.go("run", folder);
      } catch (e) {
        new Notice(`Не получилось создать папку: ${e.message}`);
        busy = false;
        this.updateActions();
      }
    };
    this.updateActions();
  }

  // Текст процесса: обычное поле, под которым лежит та же строка в цвете.
  textEditor(el, value, where, changed, checked) {
    const wrap = el.createDiv("pc-text");
    const ink = wrap.createEl("pre", { cls: "pc-ink", attr: { "aria-hidden": "true" } });
    const area = wrap.createEl("textarea", { attr: { spellcheck: "false", "aria-labelledby": named("Ход процесса") } });
    const ladder = el.createDiv("pc-ladder");
    const trouble = el.createEl("ul", { cls: "pc-issues" });
    const palette = el.createDiv("pc-chips pc-bricks");
    const api = { value, issues: [{}], gives: null, check: () => check() };
    const paint = () => {
      const bad = new Set(api.issues.filter((i) => i.n).map((i) => i.row));
      ink.empty();
      const rung = rungsOf(area.value);
      drawRungs(ladder, rung);
      area.value.split("\n").forEach((l, i) => {
        const row = ink.createDiv({ cls: bad.has(i) ? "is-bad" : "", attr: rung.has(i) ? { "data-rung": String(rung.get(i)) } : {} });
        T.mark(l).forEach((t) => row.createSpan({ cls: t.cls && `pc-w-${t.cls}`, text: t.text }));
        if (!l) row.appendText("\u200b");
      });
    };
    let turn = 0;
    const check = async () => {
      const mine = ++turn;
      const { text, gives } = await this.plugin.readText(area.value, where);
      if (mine !== turn) return;
      api.issues = text.issues;
      api.gives = gives;
      paint();
      trouble.empty();
      text.issues.slice(0, 5).forEach((i) => trouble.createEl("li", { text: i.n ? `Шаг ${i.n}. ${i.text}` : i.text }));
      checked();
    };
    const update = (own) => {
      api.value = area.value;
      paint();
      changed(area.value, own);
      check();
    };
    api.set = (v) => {
      area.value = v;
      update(false);
    };
    area.oninput = () => update(true);
    // новая строка встаёт под той, где стоит курсор, номера и переходы сдвигаются
    const put = (line) => {
      const at = area.value.slice(0, area.selectionStart).split("\n").length;
      area.value = T.insert(area.value, at, T.fitted(line, area.value, at));
      update(true);
      area.focus();
    };
    // Свой процесс как шаг: выбрать из списка, ссылку и имена впишет плагин
    const callOne = async () => {
      const all = topOnly(await this.plugin.processes()).filter((p) => p.folder !== where.folder && !K.typecheck(p).length);
      if (!all.length) return new Notice("Других готовых процессов пока нет.");
      new Pick(this.app, all, (p) => `${p.name}. ${promiseOf(p)}`, (p) => {
        const gives = L.safeName(K.signature(p).gives?.fields?.[0]?.name ?? "").replace(/[«»]/g, "") || "итог";
        put(`Вызови [[${p.folder}/спека|${p.name}]] по «письму» и получи «${gives}».`);
      }, "Какой процесс сделать шагом?").open();
    };
    const rare = createDiv("pc-chips pc-bricks");
    rare.hide();
    // Сначала путь материала: достать, поработать, отдать. Остальные под «Ещё кирпичи»
    const everyday = EVERYDAY.map((id) => T.BRICKS.find((b) => b.id === id));
    [...everyday, ...T.BRICKS.filter((b) => !everyday.includes(b))].forEach((b) => {
      const c = (everyday.includes(b) ? palette : rare).createEl("button", { cls: "pc-chip pc-form", attr: { "aria-label": `${b.about}. ${b.example}` } });
      setIcon(c.createSpan(), b.icon);
      c.appendText(b.id === "вызови" ? "Вызови процесс" : b.id[0].toUpperCase() + b.id.slice(1));
      c.onclick = () => (b.id === "вызови" ? callOne() : put(b.example));
    });
    const more = palette.createEl("button", { cls: "pc-chip", text: "Ещё кирпичи" });
    more.onclick = () => (more.remove(), rare.show());
    palette.after(rare);
    area.value = value;
    paint();
    window.requestAnimationFrame(paint); // высота известна только после вставки на экран
    check();
    return api;
  }

  async showEdit(folder) {
    const p = await this.plugin.readProcess(folder);
    if (this.tab !== "edit" || this.folder !== folder) return;
    if (!p?.text) return this.go("run", folder);
    this.body.empty();
    const el = this.body.createDiv("pc-screen");
    this.back(el, "К процессу", () => this.go("run", folder));
    el.createEl("h1", { text: p.name });
    const md = await this.app.vault.cachedRead(p.specFile);
    const editor = this.textEditor(el, p.lines, { folder, path: p.specFile.path, rules: "", keep: C.sectionOf(md, ["Держать в контексте"]) ?? "", demands: demandsOf(md) }, () => {}, () => this.updateActions?.());
    const save = el.createDiv("pc-actions").createEl("button", { cls: "mod-cta pc-go", text: "Сохранить" });
    this.updateActions = () => (save.disabled = editor.issues.length > 0);
    this.updateActions();
    save.onclick = async () => {
      try {
        await this.app.vault.process(p.specFile, (t) => K.replaceSection(t, "Ход", editor.value.trim()));
        this.go("run", folder);
      } catch (e) {
        new Notice(`Не получилось сохранить: ${e.message}`);
      }
    };
  }

  begin(phrase, more = {}) {
    this.work = { id: phrase.id, group: phrase.group || "извлечь", values: {}, name: phrase.title, extra: null, fields: null, many: null, forms: null, notes: [], material: this.material.files.length > 0 || N.isDump(this.material.text), ...more };
    this.show();
    this.body.querySelector(".pc-slot")?.focus();
  }

  card(list, phrase) {
    const b = list.createEl("button", { cls: "pc-card" });
    L.parts(phrase).forEach((x) => (x.slot ? b.createSpan({ cls: "pc-blank", text: x.slot.hint }) : b.appendText(x.text)));
    if (phrase.ready) setIcon(b.createSpan("pc-card-ready"), "package-open");
    b.onclick = () => (phrase.ready ? this.openReady(phrase.ready) : this.begin(phrase));
  }
};
