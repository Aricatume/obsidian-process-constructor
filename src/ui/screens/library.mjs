import { Menu, Notice, requestUrl, setIcon } from "obsidian";
import { KIT, withTimeout } from "../common.mjs";
import * as Compile from "../../compile.mjs";
import * as C from "../../contract.mjs";
import * as L from "../../library.mjs";
import { LINKS } from "../../links.mjs";
import { LinkWindow, linkMenu } from "../link.mjs";
import { listModels } from "../../llm.mjs";
import { aboutOf } from "../../sources.mjs";
import { Catalog, pickModel } from "../windows.mjs";

export const LibraryScreen = (Base) => class extends Base {
  async showKits() {
    const { plugin } = this;
    const el = this.body.createDiv("pc-screen");
    el.createEl("h1", { text: "Библиотека" });
    el.createEl("p", { cls: "pc-lead", text: "Скачанные инструкции и навыки лежат нетронутыми. «Разобрать» режет большой на карточки, которые помещаются в маленькую модель, и складывает из них процесс." });
    const actions = el.createDiv("pc-actions");
    const stop = actions.createEl("button", { text: "Остановить" });
    stop.onclick = () => plugin.job && (plugin.job.stop = true);
    const queue = el.createDiv();
    const buttons = [];
    const cards = await plugin.cards();
    const files = this.app.vault.getMarkdownFiles();
    const head = (icon, name, about) => {
      const h = el.createDiv("pc-group");
      setIcon(h.createSpan("pc-group-icon"), icon);
      h.createSpan({ cls: "pc-group-name", text: name });
      h.createSpan({ cls: "pc-group-about", text: about });
      return h;
    };
    const row = (name, about, open) => {
      const r = el.createDiv("pc-kit");
      const t = r.createDiv("pc-block-text");
      const a = t.createEl("a", { cls: "pc-row-name", text: name });
      a.onclick = open;
      if (about) t.createDiv({ cls: "pc-group-about", text: about });
      return r;
    };
    for (const [kind, icon, name] of [["spec", "scroll-text", "Инструкции"], ["skill", "graduation-cap", "Навыки"]]) {
      const h = head(icon, name, "Скачанные и ваши");
      const have = plugin.originals(kind);
      h.createEl("button", { cls: "pc-chip", text: "Каталог" }).onclick = () => new Catalog(this.app, plugin, kind, name, () => this.tab === "kits" && this.show()).open();
      h.createEl("button", { cls: "pc-chip", text: kind === "spec" ? "Добавить свою" : "Добавить свой" }).onclick = async () => this.openFile(await plugin.addMine(kind));
      if (!have.length) el.createDiv({ cls: "pc-note", text: "Пока пусто. Возьмите из каталога или добавьте своё." });
      for (const f of have) {
        const mine = plugin.isMine(kind, f);
        const x = { about: mine ? `${kind === "spec" ? "ваша" : "ваш"}, обновления не трогают` : aboutOf(kind, f.basename) };
        const text = await this.app.vault.cachedRead(f);
        if (Compile.isBlank(f.basename, text)) {
          row(f.basename, [x?.about, "бланк: его заполняют, а не разбирают на шаги"].filter(Boolean).join(" · "), () => this.openFile(f));
          continue;
        }
        const items = Compile.cut(text).items;
        const done = files.filter((y) => y.path.startsWith(`${plugin.dir(KIT[kind], "карточки", f.basename)}`) && y.basename !== "покрытие").length;
        const r = row(f.basename, [x?.about, `мест: ${items.length}`, done ? `карточек: ${done}` : `вызовов модели на разбор: около ${Compile.estimate(items)}`].filter(Boolean).join(" · "), () => this.openFile(f));
        const b = r.createEl("button", { text: done ? "Разобрать заново" : "Разобрать" });
        buttons.push(b);
        b.onclick = () => this.withJob("Режу на части…", async (tell, job) => {
          const out = await plugin.digest(kind, f, tell, () => job.stop);
          const { count } = out;
          new Notice(`${f.basename}: карточек ${out.cards}. Спорных мест ${count.doubt}, неразобранных ${count.lost}. Подробности в «покрытии».`, 10_000);
          if (this.tab === "kits") this.go("run", out.folder);
        });
      }
    }
    const own = cards.filter((c) => !L.CARDS.has(c.link)).length;
    el.createDiv({ cls: "pc-note", text: `Карточек, из которых плагин подбирает навыки под задачу: ${cards.length}${own ? `, из них ваших ${own}` : ", пока только встроенные"}.` });

    const reach = head("plug", "Подключения", "Почта, Телеграм, API и шины: откуда брать и куда отправлять");
    reach.createEl("button", { cls: "pc-chip", text: "Подключить" }).onclick = (e) => linkMenu(e, plugin, null, () => this.tab === "kits" && this.show());
    for (const l of plugin.settings.links) {
      const r = row(l.name, l.off || l.title || l.email || LINKS[l.kind].about, () => new LinkWindow(this.app, plugin, l, () => this.tab === "kits" && this.show()).open());
      if (LINKS[l.kind].take) {
        const b = r.createEl("button", { text: "Забрать сейчас" });
        b.onclick = async () => {
          b.disabled = true;
          try {
            const n = () => this.app.vault.getFiles().filter((f) => f.path.startsWith(`${plugin.eventsOf(l)}/`)).length;
            const was = n();
            await plugin.gather(l);
            new Notice(n() > was ? `«${l.name}»: новых событий ${n() - was}, лежат в «${plugin.eventsOf(l)}»` : `«${l.name}»: новых событий нет`);
          } catch (e) {
            new Notice(e.message, 10_000);
          }
          b.disabled = false;
        };
      }
      r.createEl("button", { text: "Настроить" }).onclick = () => new LinkWindow(this.app, plugin, l, () => this.tab === "kits" && this.show()).open();
    }

    const lores = head("layers", "Заготовки", "По ним мысль становится процессом");
    lores.createEl("button", { cls: "pc-chip", text: "Открыть" }).onclick = (e) => this.loraMenu(e);

    head("users", "Помощники", "Кто чем думает");
    for (const name of L.ROLES.keys()) {
      const role = await plugin.roleNote(name);
      const about = (C.sectionOf(role.file ? await this.app.vault.cachedRead(role.file) : L.ROLES.get(name), ["Когда зовут"]) ?? "").split("\n")[0];
      const r = row(name[0].toUpperCase() + name.slice(1), about, async () => this.openFile(await plugin.openNote(plugin.dir(KIT.agent), name, L.ROLES.get(name))));
      const b = r.createEl("button", { text: role.conn || role.model ? [role.conn, role.model].filter(Boolean).join(" · ") : "как у всех" });
      b.onclick = (e) => {
        const menu = new Menu();
        const set = async (conn, model) => {
          await plugin.setRole(name, conn, model);
          window.setTimeout(() => this.tab === "kits" && this.show(), 150); // заметка перечитывается не сразу
        };
        menu.addItem((m) => m.setTitle("Как у всех").setChecked(!role.conn && !role.model).onClick(() => set("", "")));
        menu.addSeparator();
        plugin.settings.conns.forEach((c) => menu.addItem((m) => m.setTitle(c.name).setChecked(role.conn === c.name).onClick(async () => {
          try {
            pickModel(this.app, await withTimeout(listModels(requestUrl, plugin.connection(c)), 15_000), (model) => set(c.name, model));
          } catch (err) {
            new Notice(`${c.name}: ${err.message}`);
          }
        })));
        menu.showAtMouseEvent(e);
      };
    }
    this.updateActions = () => {
      const { job, status, run } = plugin;
      this.drawTeam(queue);
      actions.toggle(!!job);
      buttons.forEach((b) => (b.disabled = !!job || !!run?.active || status.state !== "ok"));
    };
    this.updateActions();
  }
};
