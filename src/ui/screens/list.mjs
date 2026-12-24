import { Notice, setIcon } from "obsidian";
import { FIRST_READY, KIT, READY_LOOK, TILE, iconOf, nfc, promiseOf, topOnly } from "../common.mjs";
import * as Kits from "../../kits.mjs";
import * as L from "../../library.mjs";
import { readyFiles } from "../../ready.mjs";

export const List = (Base) => class extends Base {
  async showProcesses() {
    const el = this.body.createDiv("pc-screen");
    el.createEl("h1", { text: "Мои процессы" });
    const all = topOnly(await this.plugin.processes());
    if (!all.length) {
      el.createEl("p", { cls: "pc-lead", text: "Пока пусто. Соберите свой процесс или посмотрите, как всё работает, на готовом." });
      const a = el.createDiv("pc-actions");
      a.createEl("button", { cls: "mod-cta", text: "Новый процесс" }).onclick = () => this.go("new");
      this.drawReady(el);
      a.createEl("button", { text: "Попробовать на примере" }).onclick = async () => {
        try {
          this.go("run", await this.plugin.createFiles("Разбор обращений", L.demoFiles(this.plugin.active.model)));
        } catch (e) {
          new Notice(`Не получилось создать пример: ${e.message}`);
        }
      };
      return;
    }
    // Процессы, собранные из чужих спек и скиллов, отдельно: это заготовки, а не работа человека
    const tiles = (all) => {
    const list = el.createDiv("pc-tiles");
    all.forEach((p, i) => {
      const b = list.createEl("button", { cls: "pc-tile", attr: { "data-color": TILE[i % TILE.length] } });
      const top = b.createDiv("pc-tile-top");
      setIcon(top.createSpan("pc-group-icon"), p.source ? "layers" : iconOf(p.kind));
      const badge = top.createSpan("pc-badge");
      this.plugin.lockOf(p).then((l) => {
        if (l.ready) setIcon(badge, "lock");
        else badge.setText(l.streak ? `${l.streak} из ${l.need}` : "черновик");
        badge.ariaLabel = l.ready ? "Под замком: проверен и не менялся" : "Черновик";
      }, (e) => console.error("замок", e));
      const t = b.createDiv();
      t.createDiv({ cls: "pc-group-name", text: p.name });
      t.createDiv({ cls: "pc-group-about", text: promiseOf(p) });
      b.onclick = () => this.go("run", p.folder);
    });
    };
    const [foreign, own] = [all.filter((p) => p.source), all.filter((p) => !p.source && !this.plugin.inBase(p.folder))];
    if (own.length) tiles(own);
    else el.createEl("p", { cls: "pc-lead", text: "Своих пока нет. Соберите первый или запустите готовый, в каждом уже лежит образец." });
    const a = el.createDiv("pc-actions");
    const link = a.createEl("button", { cls: "pc-ask" });
    setIcon(link.createSpan("pc-ask-icon"), "workflow");
    link.appendText("Соединить процессы");
    link.onclick = () => this.editChain({ folder: null, name: "", steps: [] });
    if (own.length < 2) link.remove();
    if (foreign.length) {
      const h = el.createDiv("pc-group");
      setIcon(h.createSpan("pc-group-icon"), "layers");
      h.createSpan({ cls: "pc-group-name", text: "Из инструкций и навыков" });
      h.createSpan({ cls: "pc-group-about", text: "Собраны из файлов на вкладке «Библиотека»." });
      tiles(foreign);
    }
    this.drawReady(el);
  }

  // Готовые процессы: ставятся целой папкой, дальше это обычный свой процесс.
  // Готовый процесс лежит в базе. Удалили его оттуда, значит кладём заново к своим.
  async openReady(name, b) {
    const at = (dir) => this.app.vault.getFolderByPath(this.plugin.dir(dir))?.children.find((f) => nfc(f.name) === name)?.path;
    const old = at(KIT.process) ?? at(Kits.BASE);
    if (old) return this.go("run", old);
    if (b) b.disabled = true;
    try {
      this.go("run", await this.plugin.createFiles(name, (folder) => readyFiles(name, folder)));
    } catch (e) {
      new Notice(`Не получилось поставить процесс: ${e.message}`);
      if (b) b.disabled = false;
    }
  }

  drawReady(el, few = 0) {
    const { vault } = this.app;
    const at = (dir, name) => vault.getFolderByPath(this.plugin.dir(dir))?.children.find((f) => nfc(f.name) === name)?.path;
    // Готовый, с которым уже работают, стоит среди своих: второй раз его не показываем
    const fresh = READY_LOOK.filter(([name]) => !at(KIT.process, name));
    if (!fresh.length) return;
    const h = el.createDiv("pc-group");
    setIcon(h.createSpan("pc-group-icon"), "package-open");
    h.createSpan({ cls: "pc-group-name", text: few ? "Или начните с готового" : "Готовые" });
    if (few) h.createEl("button", { cls: "pc-chip", text: `Все готовые: ${fresh.length}` }).onclick = () => this.go("list");
    else h.createSpan({ cls: "pc-group-about", text: "Внутри каждого лежит образец. Запустите или поменяйте, и у вас появится своя копия, а готовый останется как был." });
    const list = el.createDiv("pc-tiles");
    const show = few ? [...FIRST_READY.map((n) => fresh.find(([name]) => name === n)).filter(Boolean), ...fresh.filter(([name]) => !FIRST_READY.includes(name))].slice(0, few) : fresh;
    show.forEach(([name, icon, about], i) => {
      const b = list.createEl("button", { cls: "pc-tile", attr: { "data-color": TILE[(i + 3) % TILE.length] } });
      setIcon(b.createDiv("pc-tile-top").createSpan("pc-group-icon"), icon);
      const t = b.createDiv();
      t.createDiv({ cls: "pc-group-name", text: name });
      t.createDiv({ cls: "pc-group-about", text: about });
      b.onclick = () => this.openReady(name, b);
    });
  }
};
