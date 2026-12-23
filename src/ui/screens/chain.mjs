import { Notice, setIcon } from "obsidian";
import { givesText, iconOf } from "../common.mjs";
import * as K from "../../core.mjs";
import * as L from "../../library.mjs";
import { Pick } from "../windows.mjs";

export const Chain = (Base) => class extends Base {
  editChain(chain) {
    this.chain = chain;
    this.go("chain");
  }

  async showChain() {
    const c = this.chain;
    if (!c) return this.go("list");
    const all = await this.plugin.processes();
    const el = this.body.createDiv("pc-screen");
    this.back(el, c.folder ? "К процессу" : "Мои процессы", () => (c.folder ? this.go("run", c.folder) : this.go("list")));
    el.createEl("h1", { text: "Соединить процессы" });
    el.createEl("p", { cls: "pc-lead", text: "Что отдал один процесс, то получает следующий. Готовую цепочку можно вставить шагом в другую." });
    const flow = el.createDiv("pc-flow");
    const field = el.createEl("label", { cls: "pc-name" });
    field.createSpan({ cls: "pc-label", text: "Название" });
    const name = field.createEl("input", { attr: { type: "text", placeholder: "Как назвать цепочку" } });
    name.value = c.name;
    name.disabled = !!c.folder;
    const actions = el.createDiv("pc-actions");
    const save = actions.createEl("button", { cls: "mod-cta pc-go", text: "Сохранить" });
    const note = el.createDiv("pc-note");
    const code = el.createEl("details", { cls: "pc-preview" });
    code.createEl("summary", { text: "То же самое строками" });
    const pre = code.createEl("pre");
    const uses = (p) => p.folder === c.folder || (p.steps ?? []).some(uses);

    const draw = () => {
      flow.empty();
      const wire = (text, bad) => {
        const w = flow.createDiv({ cls: "pc-wire", attr: { "data-bad": String(!!bad) } });
        w.createSpan({ text: bad || text });
      };
      flow.createDiv({ cls: "pc-node pc-node-start", text: "Любой материал" });
      c.steps.forEach((s, i) => {
        wire(i ? givesText(c.steps[i - 1]) : "текст, код, таблицы, переписка", i ? K.fits(c.steps[i - 1], s) : null);
        const n = flow.createDiv("pc-node");
        setIcon(n.createSpan("pc-group-icon"), iconOf(s.kind));
        n.createSpan({ cls: "pc-row-name", text: s.name });
        const tool = (icon, label, off, run) => {
          const b = n.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
          setIcon(b, icon);
          b.disabled = off;
          b.onclick = () => {
            run();
            draw();
          };
        };
        const swap = (a, b) => ([c.steps[a], c.steps[b]] = [c.steps[b], c.steps[a]]);
        tool("arrow-up", "Выше", i === 0, () => swap(i, i - 1));
        tool("arrow-down", "Ниже", i === c.steps.length - 1, () => swap(i, i + 1));
        tool("x", "Убрать", false, () => c.steps.splice(i, 1));
      });
      if (c.steps.length) wire(givesText(c.steps.at(-1)));
      const add = flow.createEl("button", { cls: "pc-node pc-node-add", text: c.steps.length ? "+ Следующий шаг" : "+ Первый шаг" });
      add.onclick = () => {
        const last = c.steps.at(-1);
        const good = all.filter((p) => !uses(p) && !K.typecheck(p).length && (!last || !K.fits(last, p)));
        if (!good.length) return new Notice("Подходящих процессов пока нет. Соберите ещё один на вкладке «Новый».");
        new Pick(this.app, good, (p) => `${p.name} → ${givesText(p)}`, (p) => {
          c.steps.push(p);
          draw();
        }, "Что сделать дальше?").open();
      };
      const problems = K.typecheck({ name: c.name, steps: c.steps });
      save.disabled = problems.length > 0 || !L.safeName(name.value);
      note.setText(c.steps.length ? problems[0] ?? (L.safeName(name.value) ? "" : "Осталось назвать цепочку") : "");
      code.toggle(c.steps.length > 0);
      pre.setText(K.asCode(c.steps));
    };
    name.oninput = () => {
      c.name = name.value;
      draw();
    };
    save.onclick = async () => {
      save.disabled = true;
      try {
        if (c.folder) await this.app.vault.process(this.app.vault.getFileByPath(`${c.folder}/спека.md`), (md) => K.replaceSteps(md, c.steps));
        else {
          const title = L.safeName(c.name);
          c.folder = await this.plugin.createFiles(title, {
            "спека.md": K.chainSpec(title, c.steps),
          });
        }
        this.go("run", c.folder);
      } catch (e) {
        new Notice(`Не получилось сохранить: ${e.message}`);
        draw();
      }
    };
    draw();
  }
};
