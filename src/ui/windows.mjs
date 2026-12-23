import { FuzzySuggestModal, Menu, Modal, Notice, Setting } from "obsidian";
import { KINDS } from "../llm.mjs";
import { REPOS, catalog } from "../sources.mjs";

export class Ask extends Modal {
  constructor(app, name, url, claude) {
    super(app);
    Object.assign(this, { name, url, claude, yes: false });
  }
  onOpen() {
    const { contentEl: el } = this;
    this.setTitle(`Отправлять тексты в «${this.name}»?`);
    el.createEl("p", { text: `Всё, что вы дадите процессам на этом подключении, будет уходить на ${this.url}: мысли, документы, примеры и навыки. Спрошу один раз.` });
    if (this.claude) el.createEl("p", { cls: "pc-group-about", text: "Для части моделей Claude, в том числе Opus 5.6, Anthropic хранит запросы 30 дней." });
    new Setting(el)
      .addButton((b) => b.setButtonText("Не отправлять").onClick(() => this.close()))
      .addButton((b) => b.setButtonText("Разрешить").setCta().onClick(() => {
        this.yes = true;
        this.close();
      }));
  }
  onClose() {
    this.contentEl.empty();
    this.done(this.yes);
  }
  answer() {
    return new Promise((ok) => {
      this.done = ok;
      this.open();
    });
  }
}

export const FEW = 12; // столько моделей удобно держать в обычном списке
export function pickModel(app, models, done) {
  new Pick(app, models, (m) => m, done, "Какую модель взять?").open();
}

export function connectionMenu(e, done) {
  const menu = new Menu();
  for (const group of new Set(Object.values(KINDS).map((k) => k.group))) {
    menu.addItem((m) => m.setTitle(group).setIsLabel(true));
    Object.entries(KINDS).filter(([, k]) => k.group === group).forEach(([id, k]) => menu.addItem((m) => m.setTitle(k.name).setIcon(k.cloud ? "cloud" : "laptop").onClick(() => done(id))));
    menu.addSeparator();
  }
  menu.showAtMouseEvent(e);
}

export const NEW_FOLDER = "+ Новая папка";
export class Name extends Modal {
  constructor(app, title, done) {
    super(app);
    this.setTitle(title);
    let v = "";
    const go = () => {
      if (!v.trim()) return;
      this.close();
      done(v.trim());
    };
    new Setting(this.contentEl).setName("Название").addText((t) => {
      t.onChange((x) => (v = x));
      t.inputEl.onkeydown = (e) => e.key === "Enter" && !e.isComposing && go();
    });
    new Setting(this.contentEl).addButton((b) => b.setButtonText("Создать").setCta().onClick(go));
  }
}

export class Pick extends FuzzySuggestModal {
  constructor(app, items, text, done, hint) {
    super(app);
    Object.assign(this, { items, text, done });
    this.setPlaceholder(hint);
  }
  getItems() {
    return this.items;
  }
  getItemText(x) {
    return this.text(x);
  }
  onChooseItem(x) {
    this.done(x);
  }
}

// Каталог показывает, что есть в официальном репозитории сейчас, и качает только то, что нажали.
export class Catalog extends Modal {
  constructor(app, plugin, kind, title, closed) {
    super(app);
    Object.assign(this, { plugin, kind, title, closed, took: false });
  }
  async onOpen() {
    const el = this.contentEl;
    el.addClass("pc-catalog");
    this.titleEl.setText(this.title);
    const note = el.createDiv({ cls: "pc-group-about", text: "Читаю список из репозитория…" });
    const { items, live } = await this.plugin.catalog(this.kind);
    const { repo } = REPOS[this.kind];
    note.setText(live ? `Сейчас в ${repo}: ${items.length}. Файл ляжет в хранилище нетронутым, вместе с лицензией.` : `GitHub не отдал список, поэтому здесь только знакомые: ${items.length}. Откройте каталог ещё раз позже.`);
    const find = el.createEl("input", { attr: { type: "search", placeholder: "Найти", "aria-label": "Найти в каталоге" } });
    const list = el.createDiv();
    const have = new Set(this.plugin.originals(this.kind).map((f) => f.basename));
    const draw = () => {
      list.empty();
      const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
      const found = items.filter((x) => words.every((w) => `${x.name} ${x.about} ${x.group}`.toLowerCase().includes(w)));
      for (const g of new Set(found.map((x) => x.group))) {
        const some = found.filter((x) => x.group === g);
        const box = list.createEl("details");
        box.open = words.length > 0 || !/^(Внутри|Расширение)/.test(g);
        box.createEl("summary", { text: `${g}: ${some.length}` });
        for (const x of some) {
          const r = box.createDiv("pc-catalog-row");
          const t = r.createDiv();
          t.createDiv({ text: x.name });
          if (x.about) t.createDiv({ cls: "pc-group-about", text: x.about });
          const b = r.createEl("button", { text: have.has(x.name) ? "Скачан" : "Скачать" });
          b.disabled = have.has(x.name);
          b.onclick = async () => {
            b.disabled = true;
            b.setText("Качаю…");
            try {
              await this.plugin.download(this.kind, x);
              have.add(x.name);
              this.took = true;
              b.setText("Скачан");
            } catch (e) {
              new Notice(e.message, 10_000);
              b.disabled = false;
              b.setText("Скачать");
            }
          };
        }
      }
      if (!found.length) list.createDiv({ cls: "pc-group-about", text: "Ничего не нашлось." });
    };
    find.oninput = draw;
    draw();
    find.focus();
  }
  onClose() {
    this.contentEl.empty();
    if (this.took) this.closed();
  }
}
