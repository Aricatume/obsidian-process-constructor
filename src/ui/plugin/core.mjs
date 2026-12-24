import { debounce } from "obsidian";
import { DEFAULTS, EMPTY, KIT, SIDE, TICK, VIEW } from "../common.mjs";
import { ConstructorSettings } from "../settings.mjs";
import { SideView } from "../side.mjs";
import { ConstructorView } from "../view.mjs";

export const Core = (Base) => class extends Base {
  async onload() {
    this.settings = { ...DEFAULTS, marks: {}, inbox: {}, asked: {}, ...(await this.loadData()) };
    this.migrate();
    if (this.settings.work && !Array.isArray(this.settings.work.notes)) this.settings.work = null; // черновик старой версии
    this.status = { state: "unknown", text: "Не проверено", models: [] };
    this.listeners = new Set();
    this.pasted = {}; // что человек вставил на экране процесса, до перезапуска
    this.saveSoon = debounce(() => this.saveData(this.settings), 400);
    this.registerView(VIEW, (leaf) => new ConstructorView(leaf, this));
    this.registerView(SIDE, (leaf) => new SideView(leaf, this));
    this.addRibbonIcon("puzzle", "Конструктор процессов", () => this.open());
    this.addCommand({ id: "open", name: "Новый процесс", callback: () => this.open("new") });
    this.addCommand({ id: "processes", name: "Мои процессы", callback: () => this.open("list") });
    this.addSettingTab(new ConstructorSettings(this.app, this));
    this.addCommand({ id: "tour", name: "Как это работает: первый процесс вместе", callback: () => this.startTour() });
    this.addCommand({ id: "tidy", name: "Показать или спрятать служебные папки", callback: () => {
      this.settings.tidy = !this.settings.tidy;
      this.tidyTree();
      this.saveSoon();
    } });
    this.app.workspace.onLayoutReady(() => this.tidyTree());
    this.addCommand({ id: "side", name: "Процессы в боковой панели", callback: () => this.app.workspace.ensureSideLeaf(SIDE, "left", { active: true, reveal: true }) });
    this.app.workspace.onLayoutReady(() => {
      // Значок ставим один раз. Закрыли его, значит не нужен, вернуть можно командой.
      if (!this.settings.side) {
        this.settings.side = true;
        this.saveSoon();
        this.app.workspace.ensureSideLeaf(SIDE, "left", { active: false, reveal: false }).catch((e) => console.error("боковая панель", e));
      }
      this.check();
      if (this.settings.only) this.open();
      this.settings.autos.forEach((a) => this.autoCommand(a));
      this.sizes = new Map();
      this.giveReady().catch((e) => console.error("готовые процессы", e));
      this.registerEvent(this.app.vault.on("rename", (f, was) => f.children && this.moveMemory(was, f.path)));
      this.registerEvent(this.app.vault.on("delete", (f) => f.children && this.moveMemory(f.path)));
      this.registerInterval(window.setInterval(() => this.watch(), TICK));
      this.watch();
    });
  }

  // В дереве папок остаётся своё: процессы и их файлы. Роли, карточки, оригиналы и датасет плагин ведёт сам, они открываются из вкладки «Библиотека».
  // Файлы никуда не переезжают, их только не видно.
  // Пути зависят от корня из настроек, поэтому в styles.css их не записать.
  tidyTree() {
    if (!this.tidied) document.adoptedStyleSheets.push((this.tidied = new CSSStyleSheet()));
    const hide = [KIT.agent, KIT.spec, KIT.skill, "датасет"].map((k) => this.dir(k)).concat(this.dir(KIT.process, "лоры"));
    const q = (x) => JSON.stringify(x);
    this.tidied.replaceSync(this.settings.tidy ? `${[...hide.map((x) => `.nav-folder:has(> .nav-folder-title[data-path=${q(x)}])`), `.nav-file:has(> .nav-file-title[data-path^=${q(`${this.dir(KIT.process)}/`)}][data-path$="/читай.md"])`].join(",\n")} { display: none; }` : "");
  }

  onunload() {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== this.tidied);
    if (this.run) this.run.stop = true;
    if (this.job) this.job.stop = true;
    this.stopServer();
    this.saveData(this.settings);
  }

  async startTour() {
    // То, что человек уже написал или разложил, ждёт в стороне и вернётся после знакомства
    const { tour, draft, material, work } = this.settings;
    const own = draft || work || material.text.trim() || material.files.length;
    Object.assign(this.settings, { tour: { aside: tour?.aside ?? (own ? { draft, material, work } : undefined) }, draft: null, work: null, material: EMPTY });
    this.saveSoon();
    await this.open("new");
  }

  async open(tab, folder) {
    const { workspace } = this.app;
    const leaf = workspace.getLeavesOfType(VIEW)[0] ?? workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW, active: true });
    await workspace.revealLeaf(leaf);
    if (tab && !(tab === "new" && this.settings.only) && leaf.view instanceof ConstructorView) leaf.view.go(tab, folder);
  }
};
