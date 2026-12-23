import { KIT, READY_LOOK, nfc } from "../common.mjs";
import * as Kits from "../../kits.mjs";
import { readyFiles } from "../../ready.mjs";

export const Shelf = (Base) => class extends Base {
  inBase(folder) {
    return folder.startsWith(`${this.dir(Kits.BASE)}/`);
  }
  async textsOf(folder) {
    const list = this.app.vault.getFiles().filter((f) => f.path.startsWith(`${folder}/`)).sort((a, b) => a.path.localeCompare(b.path));
    return Object.fromEntries(await Promise.all(list.map(async (f) => [nfc(f.path.slice(folder.length + 1)), f.extension === "md" ? await this.app.vault.read(f) : { file: f }])));
  }
  // Готовые процессы лежат в хранилище сразу. Каждый кладём один раз, удалённый не возвращаем.
  // Новая версия плагина обновляет базу. Если человек правил файл базы руками, его вариант уходит к своим процессам.
  async giveReady() {
    const { settings } = this;
    if (settings.only) return;
    const print = (files) => Kits.hash(JSON.stringify(Object.entries(files).filter(([, t]) => typeof t === "string").sort(([a], [b]) => (a < b ? -1 : 1))));
    const dir = this.dir(Kits.BASE);
    if (!settings.given || Array.isArray(settings.given)) settings.given = {};
    for (const [name] of READY_LOOK) {
      const folder = `${dir}/${name}`;
      const fresh = print(readyFiles(name, folder));
      if (settings.given[name] === fresh) continue;
      const old = this.app.vault.getFolderByPath(folder);
      if (!old && settings.given[name]) continue;
      if (old) {
        const now = print(await this.textsOf(folder));
        if (now === fresh) {
          settings.given[name] = fresh;
          continue;
        }
        if (now !== settings.given[name]) await this.ownOf(folder, `${name}, ваш вариант`);
        await this.app.fileManager.trashFile(old);
      }
      await this.createFiles(name, (to) => readyFiles(name, to), [], dir);
      settings.given[name] = fresh;
      await this.saveData(settings);
    }
  }
  // Своя копия процесса из базы: на ней человек запускает и меняет, база остаётся целой. Уже сделанную копию второй раз не плодим.
  async ownOf(folder, as) {
    if (!this.inBase(folder)) return folder;
    const { vault } = this.app;
    const name = as ?? folder.split("/").pop();
    const mine = `${this.dir(KIT.process)}/${name}`;
    if (vault.getFileByPath(`${mine}/спека.md`)) return mine;
    const files = await this.textsOf(folder);
    const texts = Object.fromEntries(Object.entries(files).filter(([, t]) => typeof t === "string"));
    const to = await this.createFiles(name, (made) => Object.fromEntries(Object.entries(texts).map(([p, t]) => [p, t.replaceAll(`[[${folder}/`, `[[${made}/`)])));
    for (const [p, t] of Object.entries(files)) if (t.file && !vault.getFileByPath(`${to}/${p}`)) {
      await this.folderFor(`${to}/${p}`);
      await vault.copy(t.file, `${to}/${p}`);
    }
    return to;
  }
};
