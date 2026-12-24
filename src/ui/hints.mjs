import { setIcon } from "obsidian";
import { append, listen } from "../listen.mjs";
import { linkMenu } from "./link.mjs";

// Под полем мысли: что плагин уже понял и один вопрос о том, чего не хватает.
// put(текст, писать) кладёт дополненную мысль в поле, pickFile открывает выбор файла.
export function drawHints(el, plugin, { text, files, here, skip, put, pickFile, again }) {
  const { parts, ask } = listen(text, { files, here, links: plugin.settings.links, skip });
  const print = JSON.stringify([parts, ask]);
  if (el.dataset.print === print) return; // перерисовка на каждой букве сбивала бы нажатие и чтение вслух
  el.dataset.print = print;
  el.empty();
  if (!parts.length) return;
  const box = el.createDiv({ cls: "pc-heed", attr: { role: "status" } });
  const row = box.createDiv("pc-heed-parts");
  for (const p of parts) {
    const c = row.createDiv("pc-heed-part");
    setIcon(c.createSpan(), p.icon);
    const t = c.createDiv();
    t.createDiv({ cls: "pc-group-about", text: p.name });
    t.createDiv({ text: p.text });
  }
  if (!ask) return;
  const q = box.createDiv("pc-heed-ask");
  q.createDiv({ cls: "pc-group-name", text: ask.say });
  const chips = q.createDiv("pc-chips");
  for (const o of ask.options) {
    chips.createEl("button", { cls: "pc-chip", text: o.name }).onclick = (e) => {
      if (o.act === "файл") return pickFile();
      if (o.act === "письма" || o.act === "отправка") return linkMenu(e, plugin, o.act, again);
      put(append(text, o.add), o.act === "писать");
    };
  }
  chips.createEl("button", { cls: "pc-chip pc-quiet", text: "Не важно" }).onclick = () => {
    skip.add(ask.id);
    again();
  };
}
