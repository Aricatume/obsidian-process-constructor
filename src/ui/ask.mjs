import { Setting } from "obsidian";
import * as K from "../core.mjs";

const low = (s) => s.toLowerCase().replaceAll("ё", "е").trim();
// Вопросы строк «Спроси» во всём процессе, вместе с теми, что он вызывает
export const asksOf = (proc) => [...new Map(K.everyone(proc).flatMap((p) => p.text?.steps ?? []).filter((s) => s.op === "спроси").map((s) => [low(s.name), s])).values()];
export const unasked = (plugin, proc) => asksOf(proc).filter((s) => !plugin.answersOf(proc.folder).get(low(s.name))?.trim());

// Вопросы стоят перед материалом: ответил один раз, и ответ остаётся на следующий
export function drawAsks(el, plugin, proc, folder, done) {
  const all = asksOf(proc);
  if (!all.length) return;
  const mine = (plugin.settings.asked[folder] ??= {});
  const box = el.createDiv("pc-asks");
  box.createDiv({ cls: "pc-group-name", text: "Процесс спросит" });
  for (const s of all) {
    const row = new Setting(box).setName(s.text[0].toUpperCase() + s.text.slice(1));
    const set = (v) => {
      mine[low(s.name)] = v;
      plugin.saveSoon();
      done();
    };
    if (s.options.length > 1) row.addDropdown((d) => d.addOptions({ "": "Выберите", ...Object.fromEntries(s.options.map((o) => [o, o])) }).setValue(s.options.includes(mine[low(s.name)]) ? mine[low(s.name)] : "").onChange(set));
    else row.addText((t) => {
      t.setValue(mine[low(s.name)] ?? "").onChange(set);
      t.inputEl.setAttribute("aria-label", s.text);
    });
  }
}
