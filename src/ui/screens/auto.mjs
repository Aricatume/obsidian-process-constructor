import { Menu, Notice, normalizePath, setIcon } from "obsidian";
import * as Auto from "../../auto.mjs";
import * as L from "../../library.mjs";
import { LINKS } from "../../links.mjs";
import { unasked } from "../ask.mjs";
import { drawOut } from "../link.mjs";
import { NEW_FOLDER, Name, Pick } from "../windows.mjs";

export const AutoScreen = (Base) => class extends Base {
  editAuto(a = {}) {
    this.wish = { id: Date.now().toString(36), name: "", when: "file", time: "09:00", days: [], take: "new", path: "", to: "", process: "", on: "", seen: [], log: [], ...structuredClone(a) };
    this.go("wish");
  }

  autoText(a) {
    const days = a.days.length ? a.days.map((d) => Auto.DAYS[d]).join(", ") : "каждый день";
    const source = a.path && this.plugin.sourceOf(a.path);
    const when = { file: source ? `Событие из «${source.name}»` : `Файл в «${a.path || "корне"}»`, time: `${days}, ${a.time}`, hour: "Каждый час", button: "По кнопке" }[a.when];
    return `${when[0].toUpperCase()}${when.slice(1)} → ${a.process.split("/").pop()}${a.to ? ` → «${a.to}»` : ""}`;
  }

  async showAutos() {
    const { plugin } = this;
    const el = this.body.createDiv("pc-screen");
    el.createEl("h1", { text: "Автоматизация" });
    el.createEl("p", { cls: "pc-lead", text: "Процесс запускается сам, пока открыт Obsidian. Без присмотра работают только процессы под замком." });
    el.createDiv("pc-actions").createEl("button", { cls: "mod-cta pc-go", text: "Новая автоматизация" }).onclick = () => this.editAuto();
    const outs = el.createDiv("pc-outs");
    const list = el.createDiv("pc-list pc-autos");
    let shown = null;
    const draw = () => {
      const print = `${plugin.settings.out.map((x) => x.key).join()} ${plugin.settings.links.length}`;
      if (print !== shown) {
        shown = print;
        outs.empty();
        drawOut(outs, plugin, plugin.settings.out);
      }
      list.empty();
      plugin.settings.autos.forEach((a) => {
        const mine = a.on === plugin.device;
        const r = list.createDiv("pc-kit");
        setIcon(r.createSpan("pc-group-icon"), Auto.WHEN[a.when].icon);
        const t = r.createDiv("pc-block-text");
        t.createEl("a", { cls: "pc-row-name", text: a.name }).onclick = () => this.editAuto(a);
        t.createDiv({ cls: "pc-group-about", text: this.autoText(a) });
        const inLine = plugin.line?.filter((w) => w.a === a).length ?? 0;
        const last = a.log?.[0];
        const say = plugin.doing?.a === a ? `Работает: ${plugin.doing.path?.split("/").pop() ?? plugin.doing.name}${inLine ? `, в очереди ${inLine}` : ""}` : a.off || (a.on && !mine ? "Включена на другом компьютере" : last ? `${window.moment(last.at).format("DD.MM HH:mm")}, ${last.what.split("/").pop()} ${last.text}` : mine && a.when === "time" ? `В следующий раз: ${window.moment(Auto.nextMoment(a, Date.now())).format("DD.MM HH:mm")}` : "");
        if (say) {
          const line = t.createDiv({ cls: "pc-group-about", attr: { "data-bad": String(!!a.off || last?.ok === false || !!last?.doubt) } });
          if (last?.file && !a.off && plugin.doing?.a !== a) line.createEl("a", { text: say }).onclick = () => this.app.workspace.openLinkText(last.file, "", "tab");
          else line.setText(say);
        }
        if (mine && a.when !== "file") {
          const go = r.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Запустить сейчас" } });
          setIcon(go, "play");
          go.onclick = () => plugin.press(a);
        }
        const sw = r.createDiv({ cls: `checkbox-container${mine ? " is-enabled" : ""}`, attr: { role: "switch", tabindex: "0", "aria-checked": String(mine), "aria-label": `Включить «${a.name}»` } });
        const flip = () => this.turnAuto(a, !mine);
        sw.onclick = flip;
        sw.onkeydown = (e) => ["Enter", " "].includes(e.key) && (e.preventDefault(), flip());
      });
      if (!plugin.settings.autos.length) list.createDiv({ cls: "pc-note", text: "Пока пусто. Например: когда появится файл в папке «входящие», применить процесс и положить ответ в «готово»." });
    };
    this.updateActions = draw;
    draw();
  }

  async turnAuto(a, on) {
    const { plugin } = this;
    if (on) {
      const proc = await plugin.readProcess(a.process);
      const bad = Auto.problems(a, plugin.settings.autos, plugin.closed())[0] ?? plugin.circleOf(a, proc) ?? (proc && unasked(plugin, proc).length ? "Сначала откройте процесс и ответьте на его вопросы" : null);
      if (bad) return new Notice(bad);
      try {
        await plugin.agents(); // разрешение на облако спросим сейчас, а не ночью
      } catch (e) {
        if (/согласия|не выбрана|нет\.$/.test(e.message)) return new Notice(e.message);
      }
    }
    plugin.saveAuto(a, on);
  }

  // Одно предложение, каждый выделенный кусок меняется по нажатию.
  async showAuto() {
    const { plugin } = this;
    const a = this.wish;
    if (!a) return this.go("auto");
    const all = await plugin.processes();
    const locks = new Map(await Promise.all(all.map(async (p) => [p.folder, (await plugin.lockOf(p)).ready])));
    if (this.wish !== a || this.tab !== "wish") return;
    const old = plugin.settings.autos.find((x) => x.id === a.id);
    this.body.empty();
    const el = this.body.createDiv("pc-screen");
    this.back(el, "Автоматизация", () => this.go("auto"));
    const line = el.createDiv("pc-sentence");
    const extra = el.createDiv();
    const field = el.createEl("label", { cls: "pc-name" });
    field.createSpan({ cls: "pc-label", text: "Название" });
    const name = field.createEl("input", { attr: { type: "text", placeholder: "Как назвать" } });
    const actions = el.createDiv("pc-actions");
    const save = actions.createEl("button", { cls: "mod-cta pc-go", text: "Включить" });
    const note = el.createDiv("pc-note");
    const folders = (done, hint, none) => {
      const list = this.app.vault.getAllLoadedFiles().filter((f) => f.children && f.path !== "/" && !plugin.closed().some((c) => f.path === c || f.path.startsWith(`${c}/`))).map((f) => f.path);
      new Pick(this.app, [...(none ? [none] : []), ...list, NEW_FOLDER], (x) => x, (x) => {
        if (x !== NEW_FOLDER) return done(x === none ? "" : x);
        new Name(this.app, "Новая папка", async (v) => {
          const path = normalizePath(v);
          try {
            await plugin.folderFor(`${path}/x`);
            done(path);
          } catch (e) {
            new Notice(e.message);
          }
        }).open();
      }, hint).open();
    };
    const draw = () => {
      line.empty();
      extra.empty();
      const slot = (text, click) => {
        const b = line.createEl("button", { cls: "pc-slot pc-slot-pick", text });
        b.onclick = click;
      };
      const menu = (items) => (e) => {
        const m = new Menu();
        items.forEach(([title, on, run]) => m.addItem((i) => i.setTitle(title).setChecked(on).onClick(() => {
          run();
          draw();
        })));
        m.showAtMouseEvent(e);
      };
      const set = (k) => (v) => {
        a[k] = v;
        draw();
      };
      const kind = Auto.WHEN[a.when];
      line.appendText("Когда ");
      // Событие приходит заметкой в свою папку, поэтому это тот же «файл в папке», только названный по-человечески
      const source = a.when === "file" && a.path && plugin.sourceOf(a.path);
      const events = plugin.settings.links.map((l) => [l, plugin.eventsOf(l)]).filter(([l]) => LINKS[l.kind]?.take);
      slot(source ? `придёт событие из «${source.name}»` : kind.name, menu([...events.map(([l, path]) => [`придёт событие из «${l.name}»`, l === source, () => Object.assign(a, { when: "file", take: "new", path })]), ...Object.entries(Auto.WHEN).map(([id, w]) => [w.name, a.when === id && !source, () => {
        if (source) a.path = "";
        a.when = id;
        if (!w.takes.includes(a.take)) Object.assign(a, { take: w.takes[0], path: "" });
      }])]));
      if (a.when === "file" && !source) {
        line.appendText(" ");
        slot(a.path || "какой?", () => folders(set("path"), "За какой папкой следить?"));
      }
      line.appendText(", применить ");
      const p = all.find((x) => x.folder === a.process);
      slot(p?.name ?? "какой процесс?", () => new Pick(this.app, all, (x) => `${x.name}${locks.get(x.folder) ? "" : " (черновик)"}`, (x) => {
        a.process = x.folder;
        // Процесс сам берёт письма: файл ему не нужен, а чужому процессу не достанутся письма
        if (plugin.brings(x)) Object.assign(a, { when: a.when === "file" ? "time" : a.when, take: "self", path: "" });
        else if (a.take === "self") Object.assign(a, { take: "new", path: "" });
        if (!a.name) a.name = x.name;
        draw();
      }, "Какой процесс?").open());
      if (a.when !== "file") {
        line.appendText(" к ");
        slot(Auto.TAKE[a.take].name, menu(kind.takes.filter((id) => id !== "self" || plugin.brings(p ?? {})).map((id) => [Auto.TAKE[id].name, a.take === id, () => Object.assign(a, { take: id, path: "" })])));
        if (a.take === "new") {
          line.appendText(" ");
          slot(a.path || "какой?", () => folders(set("path"), "Из какой папки брать?"));
        }
        if (a.take === "note") {
          line.appendText(" ");
          slot(a.path.split("/").pop() || "какой?", () => new Pick(this.app, plugin.inputs().map((f) => f.path), (x) => x, set("path"), "Какая заметка?").open());
        }
      }
      line.appendText(" и положить ответ ");
      slot(a.to ? `в «${a.to}»` : "к прогонам процесса", () => folders(set("to"), "Куда класть ответы?", "К прогонам процесса"));
      line.appendText(".");
      if (a.when === "time") {
        const row = extra.createDiv("pc-chips");
        const time = row.createEl("input", { attr: { type: "time", "aria-label": "Время" } });
        time.value = a.time;
        time.onchange = () => {
          a.time = time.value;
          check();
        };
        [1, 2, 3, 4, 5, 6, 0].forEach((d) => {
          const b = row.createEl("button", { cls: "pc-chip", text: Auto.DAYS[d] });
          b.ariaPressed = String(!a.days.length || a.days.includes(d));
          b.onclick = () => {
            const was = a.days.length ? a.days : [0, 1, 2, 3, 4, 5, 6];
            const next = was.includes(d) ? was.filter((x) => x !== d) : [...was, d].sort();
            if (next.length) a.days = next.length === 7 ? [] : next;
            draw();
          };
        });
        extra.createDiv({ cls: "pc-note", text: "Если в это время Obsidian закрыт, сработает один раз при открытии." });
      }
      if (a.when === "button") extra.createDiv({ cls: "pc-note", text: "Появится команда «Запустить: …». Ей можно дать сочетание клавиш в настройках Obsidian." });
      if (document.activeElement !== name) name.value = a.name;
      check();
    };
    const check = () => {
      const bad = Auto.problems(a, plugin.settings.autos, plugin.closed())[0];
      save.disabled = !!bad || !L.safeName(a.name);
      note.setText(bad ?? (!L.safeName(a.name) ? "Осталось назвать." : locks.get(a.process) ? (a.take === "new" ? "Файлы, которые уже лежат в папке, не трону." : "") : "Процесс ещё черновик. Автоматизация подождёт, пока он не закроется на замок."));
    };
    name.oninput = () => {
      a.name = name.value;
      check();
    };
    save.onclick = async () => {
      a.name = L.safeName(a.name);
      await this.turnAuto(a, true);
      if (a.on) this.go("auto");
    };
    if (old) actions.createEl("button", { text: "Удалить" }).onclick = () => {
      plugin.dropAuto(old);
      this.go("auto");
    };
    draw();
    if (a.log.length) {
      const log = el.createEl("details", { cls: "pc-preview" });
      log.createEl("summary", { text: "Журнал" });
      a.log.slice(0, 30).forEach((x) => {
        const row = log.createDiv("pc-heard");
        row.createSpan({ cls: "pc-tag", text: window.moment(x.at).format("DD.MM HH:mm") });
        const t = `${x.what.split("/").pop()} ${x.text}`;
        if (x.file) row.createEl("a", { text: t }).onclick = () => this.app.workspace.openLinkText(x.file, "", "tab");
        else row.createSpan({ text: t });
      });
    }
  }
};
