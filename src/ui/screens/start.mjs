import { Menu, Notice, debounce, setIcon } from "obsidian";
import { EMPTY, drawOutside, named } from "../common.mjs";
import { TABS, phrasesOf } from "../../quick.mjs";
import * as L from "../../library.mjs";
import * as N from "../../normalize.mjs";
import * as T from "../../text.mjs";
import { drawHints } from "../hints.mjs";
import { Pick } from "../windows.mjs";

export const Start = (Base) => class extends Base {
  showStart() {
    const el = this.body.createDiv("pc-screen");
    el.createEl("h1", { text: "Расскажите, что нужно" });
    el.createEl("p", { cls: "pc-lead", text: "Пишите или диктуйте как думается: что есть, чего хочется, где обычно косяк. Сюда же можно вставить код, таблицы и переписку." });
    if (!this.plugin.settings.tour) {
      const b = el.createEl("button", { cls: "pc-chip pc-form pc-first", text: "" });
      setIcon(b.createSpan(), "route");
      b.appendText("Первый раз? Соберём процесс вместе за пять минут");
      b.onclick = () => this.plugin.startTour();
    }
    const box = el.createDiv("pc-input");
    const input = box.createEl("textarea", { attr: { rows: 4, placeholder: "Ну вот у меня есть отзывы, хочу на них отвечать по-человечески, но вечно обещаю лишнее…", "aria-labelledby": named("Ваша мысль") } });
    input.value = this.material.text;
    const tools = box.createDiv("pc-tools");
    const add = tools.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Добавить файл из хранилища" } });
    setIcon(add, "paperclip");
    const files = tools.createDiv("pc-files");
    const clear = tools.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Очистить" } });
    setIcon(clear, "x");
    const heed = el.createDiv();
    const cannot = el.createDiv();
    const main = el.createDiv("pc-actions");
    const go = main.createEl("button", { cls: "mod-cta pc-go", text: "Разложить на кирпичи" });
    const stop = main.createEl("button", { text: "Остановить" });
    const note = el.createDiv("pc-note");
    const queue = el.createDiv();
    this.updateActions = () => {
      const { job } = this.plugin;
      const { state } = this.plugin.status;
      this.drawTeam(queue);
      go.setText(job ? job.text : "Разложить на кирпичи");
      go.toggleClass("is-busy", !!job);
      go.disabled = !!job || state !== "ok" || !this.hasThought() || !!this.plugin.run?.active;
      stop.toggle(!!job);
      note.setText(state === "error" ? "Модель сейчас недоступна. Можно написать процесс кирпичами самому или взять готовую фразу ниже." : "");
    };
    go.onclick = () => this.think();
    stop.onclick = () => this.plugin.job && (this.plugin.job.stop = true);
    const pile = el.createDiv();
    this.drawReady(el, 3);
    const more = el.createEl("details", { cls: "pc-more" });
    more.createEl("summary", { text: "Собрать без рассказа" });
    const hand = more.createEl("button", { cls: "pc-card", text: "Написать кирпичами самому" });
    hand.onclick = () => this.startDraft({ notes: [], lora: null, values: {}, lines: T.numbered(["Достань материал как «вход».", "Напиши «ответ» по «вход»: {что получить}.", "Сохрани «ответ»."]), name: "" });
    const chips = more.createDiv("pc-chips");
    const list = more.createDiv("pc-list");

    const grow = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight + 2, 260)}px`;
    };
    const isPile = () => this.material.files.length > 0 || N.isDump(input.value);
    const drawFiles = () => {
      files.empty();
      this.material.files.forEach((path) => {
        const b = files.createEl("button", { cls: "pc-chip", text: `${path.split("/").pop()} ×`, attr: { "aria-label": `Убрать ${path}` } });
        b.onclick = () => {
          this.setMaterial({ files: this.material.files.filter((x) => x !== path) });
          drawAll();
        };
      });
      clear.toggle(!!input.value || this.material.files.length > 0);
    };
    const drawList = () => {
      chips.empty();
      list.empty();
      [{ id: null, name: "Все" }, ...TABS].forEach((g) => {
        const b = chips.createEl("button", { cls: "pc-chip", text: g.name });
        b.ariaPressed = String(this.group === g.id);
        b.onclick = () => {
          this.group = g.id;
          drawList();
        };
      });
      let found = 0;
      TABS.filter((g) => !this.group || g.id === this.group).forEach((g) => {
        const items = phrasesOf(g, isPile() ? "" : input.value);
        if (!items.length) return;
        found += items.length;
        const head = list.createDiv("pc-group");
        setIcon(head.createSpan("pc-group-icon"), g.icon);
        head.createSpan({ cls: "pc-group-name", text: g.name });
        head.createSpan({ cls: "pc-group-about", text: g.about });
        items.forEach((f) => this.card(list, f));
      });
      const free = list.createDiv("pc-group");
      free.createSpan({ cls: "pc-group-name", text: found ? "Ничего не подошло?" : "Готовой фразы нет, соберите свою" });
      this.card(list, L.FREE);
    };
    let turn = 0;
    const drawPile = async () => {
      const mine = ++turn;
      if (!isPile()) return pile.empty();
      let blocks;
      try {
        blocks = await this.materialBlocks();
      } catch (e) {
        new Notice(e.message);
        return;
      }
      // Обычный текст человек и так видит в поле, повторять его ниже незачем.
      if (mine !== turn) return;
      if (!this.material.files.length && blocks.every((b) => b.form === "текст")) return pile.empty();
      this.drawPile(pile, blocks);
    };
    const drawHeed = () => drawHints(heed, this.plugin, {
      text: input.value, files: this.material.files, here: N.isDump(input.value), skip: (this.unasked ??= new Set()),
      put: (text, more) => {
        input.value = text;
        this.setMaterial({ text });
        drawAll();
        if (more) input.focus();
        input.setSelectionRange(text.length, text.length);
      },
      pickFile: () => add.click(),
      again: () => drawAll(),
    });
    const drawAll = () => {
      grow();
      drawFiles();
      drawList();
      drawPile();
      drawHeed();
      drawOutside(cannot, input.value, true);
      this.updateActions();
    };
    const later = debounce(drawAll, 200, true);
    input.oninput = () => {
      this.setMaterial({ text: input.value });
      this.updateActions();
      grow();
      later();
    };
    clear.onclick = () => {
      input.value = "";
      this.unasked = new Set();
      this.setMaterial(EMPTY);
      drawAll();
      input.focus();
    };
    add.onclick = () => {
      const all = this.app.vault.getFiles().filter((f) => N.EXTENSIONS.includes(f.extension.toLowerCase()) && !this.material.files.includes(f.path));
      new Pick(this.app, all, (f) => f.path, (f) => {
        this.setMaterial({ files: [...this.material.files, f.path] });
        drawAll();
      }, "Какой файл добавить?").open();
    };
    drawAll();
  }

  materialFiles() {
    return this.material.files.map((p) => this.app.vault.getFileByPath(p)).filter(Boolean);
  }

  async materialBlocks() {
    const out = this.material.text.trim() ? N.blocks(this.material.text, "вставленный текст") : [];
    for (const f of this.materialFiles()) out.push(...N.blocks(await this.plugin.readDoc(f), f.name));
    return out;
  }

  drawPile(el, blocks) {
    el.empty();
    const box = el.createDiv("pc-pile");
    box.createDiv({ cls: "pc-group-name", text: "Вот что я вижу" });
    const chips = box.createDiv("pc-chips");
    const seen = box.createDiv("pc-seen");
    let shown = null;
    N.overview(blocks).forEach(({ form, count }) => {
      const b = chips.createEl("button", { cls: "pc-chip pc-form" });
      setIcon(b.createSpan(), N.FORMS[form].icon);
      b.appendText(`${N.FORMS[form].name}: ${count}`);
      b.onclick = () => {
        shown = shown === form ? null : form;
        chips.querySelectorAll("button").forEach((x) => (x.ariaPressed = String(x === b && !!shown)));
        seen.empty();
        blocks.filter((x) => x.form === shown && x.text.trim()).slice(0, 20).forEach((x) => {
          seen.createDiv({ cls: "pc-group-about", text: `${x.file}, строки ${x.from}–${x.to}` });
          seen.createEl("pre", { text: x.text.trim().split("\n").slice(0, 6).join("\n").slice(0, 400) });
        });
      };
    });
  }

  hasThought() {
    return !!this.material.text.trim() || this.material.files.length > 0;
  }

  async loraMenu(e) {
    const at = { x: e.clientX, y: e.clientY };
    const { list, protocol } = await this.plugin.loras();
    const menu = new Menu();
    const open = (name) => async () => this.openFile(await this.plugin.openLora(name));
    menu.addItem((m) => m.setTitle(`Как понимать мысль: ${protocol.name}`).setIcon("ear").onClick(open(L.PROTOCOL_NAME)));
    menu.addSeparator();
    list.forEach((l) => menu.addItem((m) => m.setTitle(l.name).setIcon(l.problems.length ? "alert-triangle" : "layers").onClick(open(l.file))));
    menu.addSeparator();
    menu.addItem((m) => m.setTitle("Новая заготовка").setIcon("plus").onClick(async () => {
      let name = "Моя заготовка";
      for (let n = 2; list.some((l) => l.file === name); n++) name = `Моя заготовка ${n}`;
      this.openFile(await this.plugin.openLora(name));
    }));
    menu.showAtPosition(at);
  }
};
