import { MarkdownRenderer, Menu, Notice, requestUrl, setIcon } from "obsidian";
import { EMPTY, withTimeout } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as L from "../../library.mjs";
import { draft } from "../../llm.mjs";
import * as N from "../../normalize.mjs";

export const Fill = (Base) => class extends Base {
  showBuilder(phrase) {
    const w = this.work;
    const el = this.body.createDiv("pc-screen");
    this.back(el, "Назад", () => {
      this.work = null;
      this.show();
    });

    const slots = [];
    const hints = createDiv("pc-hints");
    const changed = (fields = true) => {
      if (fields && !w.fields) drawFields();
      this.plugin.saveSoon();
      this.updateActions();
      preview();
    };
    const addSlot = (parent, slot) => {
      const s = parent.createSpan({
        cls: "pc-slot",
        attr: { contenteditable: "plaintext-only", role: "textbox", "aria-label": slot.hint, "data-hint": slot.hint, spellcheck: "false" },
      });
      s.textContent = w.values[slot.key] ?? "";
      const read = () => {
        // пустое поле браузер иногда оставляет с <br>, тогда подсказка не видна
        if (!s.textContent.trim()) s.empty();
        w.values[slot.key] = s.textContent;
        changed();
      };
      s.oninput = read;
      s.onkeydown = (e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        (slots[slots.indexOf(s) + 1] ?? name).focus();
      };
      s.onfocus = () => {
        hints.empty();
        parent.closest(".pc-sentence, .pc-line").after(hints);
        hints.createSpan({ cls: "pc-hints-label", text: "Например:" });
        (slot.key === "успех" ? L.presetOf(w.group).success : slot.examples).forEach((x) => {
          const b = hints.createEl("button", { cls: "pc-chip", text: x });
          b.onmousedown = (e) => e.preventDefault(); // не терять фокус в поле
          b.onclick = () => {
            s.textContent = x;
            read();
            const next = slots.find((q) => !q.textContent.trim());
            (next ?? s).focus();
          };
        });
      };
      slots.push(s);
    };

    const line = el.createDiv("pc-sentence");
    L.parts(phrase).forEach((x) => (x.slot ? addSlot(line, x.slot) : line.appendText(x.text)));
    line.appendText(".");
    L.COMMON.forEach((c) => {
      const l = el.createDiv("pc-line");
      l.appendText(`${c.before} `);
      addSlot(l, c);
      l.appendText(".");
    });

    if (phrase === L.FREE) {
      const kind = el.createDiv("pc-kind");
      kind.createDiv({ cls: "pc-label", text: "На что это больше похоже?" });
      const row = kind.createDiv("pc-chips");
      const about = kind.createDiv("pc-group-about");
      const drawKinds = () => {
        row.empty();
        L.GROUPS.forEach((g) => {
          const b = row.createEl("button", { cls: "pc-chip", text: g.name });
          b.ariaPressed = String(w.group === g.id);
          b.onclick = () => {
            w.group = g.id;
            w.fields = w.many = w.forms = null;
            drawKinds();
            changed();
          };
        });
        about.setText(L.GROUPS.find((g) => g.id === w.group).about);
      };
      drawKinds();
    }

    if (w.notes.length) {
      const n = el.createDiv("pc-extra");
      n.createDiv({ cls: "pc-extra-title", text: "Учту из вашего текста" });
      const ul = n.createEl("ul");
      w.notes.forEach((x) => ul.createEl("li", { text: x }));
    }

    const answer = el.createDiv("pc-answer-shape");
    const filled = () => phrase.slots.every((s) => w.values[s.key]?.trim());
    const fields = () => w.fields ?? L.fieldsFor(phrase, w.group, w.values);
    const many = () => w.many ?? L.manyFor(phrase, w.group);
    const forms = () => w.forms ?? L.formsFor(phrase, w.group);
    const drawForms = () => {
      answer.createDiv({ cls: "pc-label", text: "Что брать из материала" });
      const row = answer.createDiv("pc-chips");
      const all = Object.keys(N.FORMS);
      const on = forms().length ? forms() : all;
      all.forEach((form) => {
        const b = row.createEl("button", { cls: "pc-chip pc-form" });
        setIcon(b.createSpan(), N.FORMS[form].icon);
        b.appendText(N.FORMS[form].name);
        b.ariaPressed = String(on.includes(form));
        b.onclick = () => {
          const next = all.filter((x) => (x === form ? !on.includes(x) : on.includes(x)));
          if (!next.length) return;
          w.forms = next.length === all.length ? [] : next;
          drawFields();
          changed(false);
        };
      });
    };
    const drawFields = () => {
      answer.empty();
      if (!filled()) return;
      if (!L.presetOf(w.group).search) drawForms();
      answer.createDiv({ cls: "pc-label", text: "Что будет в ответе" });
      const row = answer.createDiv("pc-chips");
      [[false, "Одна запись на документ"], [true, "Список записей"]].forEach(([v, text]) => {
        const b = row.createEl("button", { cls: "pc-chip", text });
        b.ariaPressed = String(many() === v);
        b.onclick = () => {
          w.many = v;
          drawFields();
          changed(false);
        };
      });
      const edit = (f) => {
        w.fields = f;
        changed(false);
      };
      const list = fields();
      list.forEach((f, i) => {
        const r = answer.createDiv("pc-field");
        const nameEl = r.createEl("input", { cls: "pc-field-name", attr: { type: "text", "aria-label": "Имя поля" } });
        nameEl.value = f.name;
        nameEl.oninput = () => {
          f.name = nameEl.value.toLowerCase().replaceAll("|", " ").trim();
          edit(list);
        };
        const kind = r.createEl("select", { cls: "dropdown", attr: { "aria-label": "Вид поля" } });
        Object.entries(C.KINDS).forEach(([id, about]) => kind.createEl("option", { value: id, text: about }));
        kind.value = f.kind;
        kind.onchange = () => {
          f.kind = kind.value;
          edit(list);
          drawFields();
        };
        const more = r.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Настройки поля" } });
        setIcon(more, "sliders-horizontal");
        more.onclick = (e) => {
          const menu = new Menu();
          menu.addItem((m) => m.setTitle("Можно оставить пустым").setChecked(f.empty).onClick(() => { f.empty = !f.empty; edit(list); drawFields(); }));
          menu.addSeparator();
          Object.entries(C.ROLES).forEach(([id, t]) => menu.addItem((m) => m.setTitle(t[0].toUpperCase() + t.slice(1)).setChecked(f.role === id).onClick(() => {
            if (id === "ключ") list.forEach((x) => x.role === "ключ" && (x.role = ""));
            f.role = id;
            edit(list);
            drawFields();
          })));
          menu.showAtMouseEvent(e);
        };
        const del = r.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Убрать поле" } });
        setIcon(del, "x");
        del.disabled = list.length < 2;
        del.onclick = () => {
          list.splice(i, 1);
          edit(list);
          drawFields();
        };
        if (f.kind === "один из") {
          const o = r.createEl("input", { cls: "pc-field-options", attr: { type: "text", placeholder: "Варианты через запятую", "aria-label": "Варианты" } });
          o.value = f.options.join(", ");
          o.oninput = () => {
            f.options = o.value.split(",").map((x) => x.replaceAll("|", " ").trim()).filter(Boolean);
            edit(list);
          };
        }
      });
      const plus = answer.createEl("button", { cls: "pc-chip", text: "+ Поле" });
      plus.onclick = () => {
        edit([...list, { name: `поле ${list.length + 1}`, kind: "текст", options: [], empty: true, max: null, role: "" }]);
        drawFields();
        [...answer.querySelectorAll(".pc-field-name")].at(-1).select();
      };
    };
    const trouble = () => (filled() ? C.parseContract(`## Поля ответа\n${C.contractMd(fields())}`).errors[0] : null);

    const extraEl = el.createDiv("pc-extra");

    const field = el.createEl("label", { cls: "pc-name" });
    field.createSpan({ cls: "pc-label", text: "Название процесса" });
    const name = field.createEl("input", { attr: { type: "text", placeholder: "Как назвать папку" } });
    name.value = w.name;
    name.oninput = () => {
      w.name = name.value;
      this.plugin.saveSoon();
      this.updateActions();
      preview();
    };

    const actions = el.createDiv("pc-actions");
    const go = actions.createEl("button", { cls: "mod-cta pc-go", text: "Собрать процесс" });
    const ask = actions.createEl("button", { cls: "pc-ask" });
    const note = el.createDiv("pc-note");
    const details = el.createEl("details", { cls: "pc-preview" });
    details.createEl("summary", { text: "Посмотреть инструкцию" });
    const page = details.createDiv("pc-page markdown-rendered");

    const input = () => ({
      phrase, group: w.group, values: w.values, name: L.safeName(w.name), model: this.plugin.active.model, fields: fields(), many: many(), forms: forms(), notes: w.notes,
      extra: w.extra && Object.fromEntries(["details", "rules", "checks"].map((k) => [k, w.extra[k].filter((x) => x.on).map((x) => x.text)])),
    });
    const ready = () => !L.missing(phrase, w.values).length && !trouble();
    let turn = 0;
    const preview = async () => {
      details.toggle(ready());
      if (!ready() || !details.open) return;
      const mine = ++turn;
      const box = createDiv();
      const text = L.buildSpec({ ...input(), extra: input().extra ?? {} }).replace(/^---[\s\S]*?\n---\n/, "");
      await MarkdownRenderer.render(this.app, text, box, "", this);
      if (mine === turn) page.replaceChildren(...box.childNodes);
    };
    details.ontoggle = preview;

    let busy = false;
    this.updateActions = () => {
      const left = L.missing(phrase, w.values).length;
      const { state } = this.plugin.status;
      const bad = trouble();
      go.disabled = busy || left > 0 || !!bad || !L.safeName(w.name);
      ask.disabled = busy || left > 0 || !!bad || state !== "ok";
      ask.empty();
      setIcon(ask.createSpan("pc-ask-icon"), busy ? "loader-circle" : "sparkles");
      ask.toggleClass("is-busy", busy);
      ask.appendText(busy ? "Модель думает…" : "Уточнить с моделью");
      note.setText(
        bad ? bad : left > 0 ? `Осталось заполнить: ${left}` : state === "error" ? "Модель сейчас недоступна, но процесс можно собрать и без неё." : "",
      );
    };

    const drawExtra = () => {
      extraEl.empty();
      if (!w.extra) return;
      extraEl.createDiv({ cls: "pc-label", text: "Модель предлагает добавить. Отметьте то, с чем согласны." });
      [["details", "В результат"], ["rules", "В правила"], ["checks", "В проверку"]].forEach(([key, title]) => {
        if (!w.extra[key].length) return;
        extraEl.createDiv({ cls: "pc-extra-title", text: title });
        w.extra[key].forEach((x) => {
          const l = extraEl.createEl("label", { cls: "pc-option" });
          const c = l.createEl("input", { attr: { type: "checkbox" } });
          c.checked = x.on;
          c.onchange = () => {
            x.on = c.checked;
            changed(false);
          };
          l.createSpan({ text: x.text });
        });
      });
      if (w.extra.questions.length) {
        extraEl.createDiv({ cls: "pc-extra-title", text: "Подумайте над этим" });
        const ul = extraEl.createEl("ul");
        w.extra.questions.forEach((q) => ul.createEl("li", { text: q }));
      }
    };
    drawExtra();

    ask.onclick = async () => {
      busy = true;
      this.updateActions();
      try {
        const task = L.buildSpec({ ...input(), extra: {} }).replace(/^---[\s\S]*?\n---\n/, "");
        const d = await this.plugin.allow([this.plugin.active]).then(() => withTimeout(draft(requestUrl, this.plugin.connection(), task), 240_000));
        const off = (list) => list.map((text) => ({ text, on: false }));
        w.extra = { details: off(d.details), rules: off(d.rules), checks: off(d.checks), questions: d.questions };
        this.plugin.saveSoon();
        drawExtra();
      } catch (e) {
        new Notice(e.message);
      }
      busy = false;
      if (this.work === w) this.updateActions?.();
    };

    go.onclick = async () => {
      busy = true;
      this.updateActions();
      try {
        const files = L.buildFiles({ ...input(), extra: input().extra ?? {} });
        let copies = [];
        if (w.material) {
          copies = this.materialFiles();
          if (this.material.text.trim()) files["документы/материал.md"] = `${this.material.text.trim()}\n`;
        }
        const folder = await this.plugin.createFiles(input().name, files, copies);
        this.work = null;
        if (w.material) this.setMaterial(EMPTY);
        if (this.tab === "new") this.go("run", folder);
      } catch (e) {
        new Notice(`Не получилось создать папку: ${e.message}`);
        busy = false;
        this.updateActions();
      }
    };
    drawFields();
    this.updateActions();
    preview();
  }
};
