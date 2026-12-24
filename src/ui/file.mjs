import { Notice, setIcon } from "obsidian";
import { OFFICE } from "../office.mjs";
import { drawMissing } from "./link.mjs";
import { Pick } from "./windows.mjs";

// Бланки и таблицы, на которых стоит процесс. Образец меняется на свой файл одной кнопкой, строки процесса правит код.
const ROLE = { напиши: "Бланк", заполни: "Бланк", добавь: "Дописываю в", сопоставь: "Сверяю с" };
function drawFiles(el, plugin, p, done) {
  const all = new Map();
  for (const s of p.text?.steps ?? []) if (ROLE[s.op] && s.link) all.set(s.link, ROLE[s.op]);
  for (const [link, role] of all) {
    const file = p.text.notes.get(link);
    const box = el.createDiv("pc-need");
    setIcon(box.createSpan("pc-group-icon"), /\.do/i.test(link) ? "file-text" : "table");
    box.createSpan({ text: `${role}: ${file?.name ?? `${link.split("/").pop()}, файла нет`}` });
    const swap = async (take) => {
      try {
        done(await plugin.swapFile(p, link, take));
      } catch (e) {
        new Notice(e.message, 10000);
      }
    };
    if (file) box.createEl("button", { text: "Открыть" }).onclick = () => plugin.app.openWithDefaultApp(file.path);
    const own = box.createEl("button", { text: "Взять свой" });
    own.onclick = () => {
      const from = plugin.app.vault.getFiles().filter((f) => OFFICE.test(f.name) && !/\/прогоны\//.test(f.path) && !plugin.inBase(f.path) && f !== file);
      const outside = { outside: true };
      new Pick(plugin.app, [outside, ...from], (x) => (x.outside ? "Файл с компьютера: копия ляжет в хранилище" : x.path), (x) => {
        if (!x.outside) return swap(x);
        const pick = activeDocument.createElement("input");
        Object.assign(pick, { type: "file", accept: ".docx,.docm,.dotx,.xlsx,.csv" });
        pick.onchange = () => pick.files[0] && swap(pick.files[0]);
        pick.click();
      }, "Какой файл взять").open();
    };
  }
}

// Что нужно процессу до запуска: подключения, а потом файлы, на которых он стоит.
export function drawSetup(el, plugin, p, done) {
  el.empty();
  drawMissing(el, plugin, plugin.missing(p), () => done(p.folder));
  drawFiles(el, plugin, p, done);
}
