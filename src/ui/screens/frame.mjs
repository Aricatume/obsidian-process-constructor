import { Notice, debounce, setIcon } from "obsidian";
import { TOUR, VIEW } from "../common.mjs";
import { QUICK } from "../../quick.mjs";
import * as L from "../../library.mjs";
import { renderConnection } from "../settings.mjs";
import * as Trace from "../../trace.mjs";

export const Frame = (Base) => class extends Base {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.group = null;
  }

  getViewType() {
    return VIEW;
  }
  getDisplayText() {
    return "Конструктор процессов";
  }
  getIcon() {
    return "puzzle";
  }

  get work() {
    return this.plugin.settings.work;
  }
  set work(w) {
    this.plugin.settings.work = w;
    this.plugin.saveSoon();
  }
  get material() {
    return this.plugin.settings.material;
  }
  setMaterial(m) {
    this.plugin.settings.material = { ...this.material, ...m };
    this.plugin.saveSoon();
  }

  async onOpen() {
    // Секунды у текущего шага идут сами, остальное перерисовывается только по делу
    this.registerInterval(window.setInterval(() => this.contentEl.querySelectorAll("[data-begun]").forEach((x) => x.setText(`идёт, ${Trace.time(Date.now() - Number(x.dataset.begun))}`)), 1000));
    this.contentEl.empty();
    this.contentEl.addClass("pc-view");
    const top = this.contentEl.createDiv("pc-top");
    this.tabs = top.createDiv("pc-tabs");
    this.pill = top.createEl("button", { cls: "pc-pill" });
    this.panel = this.contentEl.createDiv("pc-panel");
    this.panel.hide();
    this.pill.onclick = () => this.togglePanel();
    this.tour = this.contentEl.createDiv("pc-tour");
    this.body = this.contentEl.createDiv("pc-body");
    this.onStatus = () => {
      this.drawTour();
      const { state, text } = this.plugin.status;
      this.pill.empty();
      this.pill.dataset.state = state;
      this.pill.createSpan("pc-dot");
      this.pill.createSpan({ text });
      this.pill.ariaLabel = "Подключение к модели";
      this.updateActions?.();
      this.updateRun?.();
    };
    this.plugin.listeners.add(this.onStatus);
    this.onStatus();
    // Спеку поправили рядом, в заметке: экран процесса показывает, как правка понята
    const again = debounce(() => {
      if (this.tab !== "run" || this.plugin.run?.active || this.body.querySelector(".pc-want-edit")) return;
      const top = this.contentEl.scrollTop;
      this.showProcess(this.folder).then(() => (this.contentEl.scrollTop = top));
    }, 900, true);
    this.registerEvent(this.app.vault.on("modify", (f) => this.tab === "run" && f.path === `${this.folder}/спека.md` && again()));
    const { run, settings } = this.plugin;
    // в чистом хранилище живёт один процесс, с него и начинаем
    if (run || settings.only) this.go("run", run?.proc.folder ?? settings.only);
    else this.go("new");
  }

  async onClose() {
    this.plugin.listeners.delete(this.onStatus);
    this.stopPanel?.();
  }

  go(tab, folder) {
    if (this.panel.isShown() && this.plugin.status.state === "ok") this.togglePanel(); // связь есть, панель больше не нужна
    this.tab = tab;
    this.folder = folder ?? (tab === "run" ? this.plugin.run?.proc.folder : null);
    this.show();
  }

  togglePanel() {
    const open = !this.panel.isShown();
    this.panel.toggle(open);
    this.pill.ariaExpanded = String(open);
    this.stopPanel?.();
    this.stopPanel = open ? renderConnection(this.panel, this.plugin) : null;
  }

  openFile(file) {
    return this.app.workspace.getLeaf("tab").openFile(file);
  }

  show() {
    this.updateActions = this.updateRun = null;
    this.body.empty();
    this.tabs.empty();
    [["new", "Новый"], ["list", "Мои процессы"], ["auto", "Автоматизация"], ["kits", "Библиотека"]].forEach(([id, text]) => {
      const b = this.tabs.createEl("button", { cls: "pc-tab", text });
      b.ariaPressed = String(id === (this.tab === "wish" ? "auto" : ["new", "kits", "auto"].includes(this.tab) ? this.tab : "list"));
      b.onclick = () => this.go(id);
    });
    this.contentEl.scrollTop = 0;
    this.drawTour();
    if (this.tab === "list") return this.showProcesses();
    if (this.tab === "kits") return this.showKits();
    if (this.tab === "auto") return this.showAutos();
    if (this.tab === "wish") return this.showAuto();
    if (this.tab === "run") return this.showProcess(this.folder);
    if (this.tab === "chain") return this.showChain();
    if (this.tab === "edit") return this.showEdit(this.folder);
    if (this.plugin.settings.draft) return this.showDraft();
    const phrase = this.work && [...L.PHRASES, L.FREE].find((f) => f.id === this.work.id);
    const quick = this.work && QUICK.find((f) => f.id === this.work.id);
    if (quick) this.showQuick(quick);
    else if (phrase) this.showBuilder(phrase);
    else this.showStart();
  }

  // Подсказка смотрит на то, что уже сделано, поэтому её нельзя обогнать или сбить.
  drawTour(again) {
    const { settings, run } = this.plugin;
    const t = settings.tour;
    if (!t || t === "off") {
      this.tourKey = null;
      return void this.tour.empty();
    }
    const set = (x) => {
      const mine = t.aside;
      settings.tour = x;
      if (x === "off" && mine) {
        const now = settings.material.text.trim();
        const texts = [mine.material.text, now === TOUR.thought ? "" : now].filter(Boolean);
        Object.assign(settings, mine, { material: { ...mine.material, text: texts.join("\n\n") } });
        new Notice("Ваш текст снова на вкладке «Новый».");
      }
      this.plugin.saveSoon();
      this.show();
    };
    const made = t.folder && this.app.vault.getFolderByPath(t.folder);
    const mine = run?.proc.folder === t.folder ? run : null;
    const text = this.material.text.trim();
    const pasted = this.plugin.pasted[t.folder]?.text;
    const here = made ? this.tab === "run" && this.folder === t.folder : this.tab === "new";
    let step;
    const at = !made ? (settings.draft ? 2 : 1) : t.kept ? 5 : mine?.file && !mine.active ? 4 : 3;
    if (!here) step = [at, "Знакомство на паузе.", "Вернуться", () => this.go(made ? "run" : "new", made ? t.folder : undefined)];
    else if (!made && settings.draft) step = [2, "Это ваш процесс. Одна строка это одно простое действие, любую можно поправить прямо здесь. Внизу имя уже подобрано, осталось нажать «Создать процесс»."];
    else if (!made && this.plugin.job) step = [1, "Модель раскладывает рассказ на шаги. Обычно это занимает до пары минут."];
    else if (!made) step = text ? [1, "Теперь нажмите «Разложить на кирпичи»."] : [1, "Соберём настоящий процесс, это минут пять. Расскажите задачу как другу: что есть, чего хочется, где бывают косяки.", "Вставить пример", () => {
      this.setMaterial({ text: TOUR.thought });
      this.show();
    }];
    else if (t.kept) step = [5, "Готово. Вы собрали процесс, запустили его и показали, какой ответ верный. Ещё два таких ответа, и он сможет закрыться на замок и работать сам.", "Закончить", () => set("off")];
    else if (mine?.active) step = [3, "Процесс идёт по строкам сверху вниз. Под каждой видно, что она сделала."];
    else if (mine?.file) step = [4, "Прочитайте ответ. Хорош, нажмите «Верно, в примеры». Не нравится, поправьте и сохраните как надо: по таким примерам процесс проверяет себя."];
    else step = pasted ? [3, "Нажмите «Запустить»."] : [3, "Теперь дайте процессу материал, с которым он будет работать.", "Вставить отзыв", () => {
      this.plugin.pasted[t.folder] = { text: TOUR.review, files: [] };
      this.show();
    }];
    const key = JSON.stringify([step[0], step[1]]);
    if (key === this.tourKey && !again) return;
    this.tourKey = key;
    this.tour.empty();
    const box = this.tour.createDiv("pc-tour-box");
    // В другом месте программы подсказка не мешает: одна строка с дорогой назад
    if (!here) {
      box.addClass("is-away");
      box.createSpan({ text: step[1] });
      box.createEl("a", { text: step[2] }).onclick = step[3];
      const x = box.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Закрыть подсказки" } });
      setIcon(x, "x");
      x.onclick = () => set("off");
      return;
    }
    const top = box.createDiv("pc-tour-top");
    ["Рассказать", "Увидеть шаги", "Запустить", "Поправить", "Готово"].forEach((name, i) => top.createSpan({ text: name, attr: { "data-state": i + 1 < step[0] ? "done" : i + 1 === step[0] ? "now" : "wait" } }));
    const x = top.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Закрыть подсказки" } });
    setIcon(x, "x");
    x.onclick = () => set("off");
    const line = box.createDiv("pc-tour-line");
    line.createDiv({ text: step[1] });
    if (step[2]) line.createEl("button", { cls: "mod-cta", text: step[2] }).onclick = step[3];
  }

  back(el, text, go) {
    const b = el.createEl("button", { cls: "pc-back" });
    setIcon(b.createSpan(), "arrow-left");
    b.appendText(text);
    b.onclick = go;
  }
};
