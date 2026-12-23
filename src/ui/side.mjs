import { ItemView, debounce, setIcon } from "obsidian";
import { SIDE, iconOf, stageOf, topOnly } from "./common.mjs";

// Боковая панель: всё по порядку, от нового процесса до последних результатов.
export class SideView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.navigation = false;
  }
  getViewType() {
    return SIDE;
  }
  getDisplayText() {
    return "Процессы";
  }
  getIcon() {
    return "puzzle";
  }
  async onOpen() {
    const later = debounce(() => this.draw(), 800, true);
    for (const e of ["create", "delete", "rename", "modify"]) this.registerEvent(this.app.vault.on(e, (f) => /спека\.md$|прогоны\/|примеры\//.test(f.path) && later()));
    await this.draw();
  }
  async draw() {
    const { plugin } = this;
    const all = topOnly(await plugin.processes());
    const el = this.contentEl;
    el.empty();
    el.addClass("pc-side");
    el.createEl("button", { cls: "mod-cta", text: "Новый процесс" }).onclick = () => plugin.open("new");
    const head = (text) => el.createDiv({ cls: "pc-side-head", text });
    const row = (icon, name, about, go) => {
      const r = el.createEl("button", { cls: "pc-side-row" });
      setIcon(r.createSpan("pc-group-icon"), icon);
      const t = r.createDiv();
      t.createDiv({ text: name });
      const a = t.createDiv({ cls: "pc-group-about", text: about });
      r.onclick = go;
      return a;
    };
    const own = all.filter((p) => !p.source && !plugin.inBase(p.folder));
    if (own.length) head("Мои процессы");
    for (const p of [...own, ...all.filter((p) => p.source && !plugin.inBase(p.folder))]) {
      if (p.source && p === all.find((x) => x.source)) head("Из инструкций и навыков");
      const a = row(p.source ? "layers" : iconOf(p.kind), p.name, "", () => plugin.open("run", p.folder));
      plugin.lockOf(p).then((l) => a.setText(stageOf(p, l).next), (e) => console.error("замок", e));
    }
    head("Начать");
    const rest = all.filter((p) => plugin.inBase(p.folder)).length;
    if (rest) row("package-open", "Готовые процессы", `${rest}, с образцом внутри`, () => plugin.open("list"));
    row("circle-help", "Как это работает", "первый процесс вместе, пять минут", () => plugin.startTour());
    const last = all.flatMap((p) => p.reports.map((f) => ({ p, f }))).sort((a, b) => b.f.stat.mtime - a.f.stat.mtime).slice(0, 5);
    if (last.length) head("Последние результаты");
    for (const { p, f } of last) row("file-text", p.name, window.moment(f.stat.mtime).calendar(), () => this.app.workspace.getLeaf("tab").openFile(f));
  }
}
