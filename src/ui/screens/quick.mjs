import { drawRungs, rungsOf } from "../common.mjs";
import * as L from "../../library.mjs";
import * as T from "../../text.mjs";

// Быстрая фраза: вписали слова, строки процесса появляются тут же. Модель не зовём.
export const QuickScreen = (Base) => class extends Base {
  showQuick(phrase) {
    const w = this.work;
    const el = this.body.createDiv("pc-screen");
    this.back(el, "Назад", () => {
      this.work = null;
      this.show();
    });
    const line = el.createDiv("pc-sentence");
    const hints = el.createDiv("pc-hints");
    const page = el.createDiv("pc-ink pc-read");
    const rungs = el.createDiv("pc-ladder");
    const actions = el.createDiv("pc-actions");
    const go = actions.createEl("button", { cls: "mod-cta pc-go", text: "Собрать процесс" });
    const note = el.createDiv("pc-note");
    const left = () => phrase.slots.filter((s) => !w.values[s.key]?.trim()).length;
    // Пустые места видны и в строках: понятно, куда встанет слово
    const lines = () => T.numbered(phrase.lines(Object.fromEntries(phrase.slots.map((s) => [s.key, w.values[s.key]?.trim() || "…"]))));
    this.updateActions = () => {
      const text = lines();
      const bad = left() ? null : T.parseText(text).find((s) => s.error)?.error;
      page.empty();
      const [rung, inside] = [rungsOf(text), T.repeated(text)];
      text.split("\n").forEach((l, i) => {
        const row = page.createDiv({ attr: { ...(rung.has(i) && { "data-rung": String(rung.get(i)) }), ...(inside.has(i) && { "data-in": "" }) } });
        T.mark(l).forEach((x) => row.createSpan({ cls: x.cls && `pc-w-${x.cls}`, text: x.text }));
      });
      drawRungs(rungs, rung);
      go.disabled = left() > 0 || !!bad;
      note.setText(bad ?? (left() ? `Осталось заполнить: ${left()}` : "Строки можно будет поправить на следующем экране."));
    };
    const slots = [];
    L.parts(phrase).forEach((x) => {
      if (!x.slot) return line.appendText(x.text);
      const s = line.createSpan({ cls: "pc-slot", attr: { contenteditable: "plaintext-only", role: "textbox", "aria-label": x.slot.hint, "data-hint": x.slot.hint, spellcheck: "false" } });
      s.textContent = w.values[x.slot.key] ?? "";
      const read = () => {
        if (!s.textContent.trim()) s.empty();
        w.values[x.slot.key] = s.textContent;
        this.plugin.saveSoon();
        this.updateActions();
      };
      s.oninput = read;
      s.onkeydown = (e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        (slots[slots.indexOf(s) + 1] ?? go).focus();
      };
      s.onfocus = () => {
        hints.empty();
        hints.createSpan({ cls: "pc-hints-label", text: "Например:" });
        x.slot.examples.forEach((text) => {
          const b = hints.createEl("button", { cls: "pc-chip", text });
          b.onmousedown = (e) => e.preventDefault();
          b.onclick = () => {
            s.textContent = text;
            read();
            (slots.find((y) => !y.textContent.trim()) ?? s).focus();
          };
        });
      };
      slots.push(s);
    });
    line.appendText(".");
    go.onclick = () => {
      this.work = null;
      this.startDraft({ notes: [], lora: null, values: {}, demands: [], samples: [], lines: lines(), name: w.name, touched: true });
    };
    this.updateActions();
  }
};
