import { loadPdfJs } from "obsidian";
import * as Cards from "../../cards.mjs";
import { KIT, OLD, demandsOf, nfc } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as K from "../../core.mjs";
import { readDocx } from "../../docx.mjs";
import * as F from "../../fields.mjs";
import * as Kits from "../../kits.mjs";
import * as L from "../../library.mjs";
import * as Lora from "../../lora.mjs";
import * as N from "../../normalize.mjs";
import { fieldsOf, keyFor } from "../../office.mjs";
import * as Pdf from "../../pdf.mjs";
import * as R from "../../run.mjs";
import * as Book from "../../table.mjs";
import * as T from "../../text.mjs";

export const Processes = (Base) => class extends Base {
  async processes() {
    const specs = this.app.vault.getFiles().filter((f) => nfc(f.name) === "спека.md");
    const all = await Promise.all(specs.map((f) => this.readProcess(f.parent.path)));
    // Свежие сверху. Папки, которые легли в одну минуту (распаковали набор), идут по именам: «1», «2», «10».
    const minute = (p) => Math.floor(p.time / 60000);
    return all.filter(Boolean).sort((a, b) => minute(b) - minute(a) || a.folder.localeCompare(b.folder, "ru", { numeric: true }));
  }

  // above: папки, внутри которых мы уже находимся. Так видно цепочку, которая вызывает саму себя.
  async readProcess(folder, above = []) {
    const { vault } = this.app;
    const files = vault.getFiles().filter((f) => f.path.startsWith(`${folder}/`));
    const at = (f) => nfc(f.path.slice(folder.length + 1));
    const specFile = files.find((f) => at(f) === "спека.md");
    if (!specFile) return null;
    const md = await vault.cachedRead(specFile);
    const front = md.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
    const prop = (k) => front.match(new RegExp(`^${k}:[ \\t]*"?([^"\\n]*)`, "m"))?.[1].trim() ?? "";
    const kind = prop("шаблон");
    const chain = kind === K.CHAIN;
    const asText = kind === T.TEXT;
    if (!chain && !kind) return null;
    const inside = (dir, types) =>
      files.filter((f) => at(f).startsWith(`${dir}/`) && types.includes(f.extension.toLowerCase()) && nfc(f.basename) !== "читай").sort((a, b) => a.path.localeCompare(b.path, "ru", { numeric: true }));
    const proc = {
      folder, kind, specFile, broken: [],
      time: specFile.stat.mtime,
      source: prop("источник"),
      about: md.match(/\[\[([^\]|]*\/покрытие)\|/)?.[1],
      name: md.match(/^# (.+)$/m)?.[1].trim() ?? specFile.parent.name,
      repeats: Math.min(10, Math.max(1, Number(prop("повторов")) || 3)),
      docs: inside("документы", N.EXTENSIONS),
      reports: inside("прогоны", ["md"]).sort((a, b) => b.stat.mtime - a.stat.mtime),
    };
    if (chain) {
      proc.steps = [];
      for (const link of K.parseSteps(md)) {
        const file = this.findNote(link, specFile.path);
        const next = file?.parent.path;
        if (!next) proc.broken.push(`не найден шаг ${link}`);
        else if (next === folder || above.includes(next)) proc.broken.push("цепочка вызывает саму себя");
        else {
          const step = await this.readProcess(next, [...above, folder]);
          if (step) proc.steps.push(step);
          else proc.broken.push(`${link} не похож на процесс`);
        }
      }
    } else if (asText) {
      proc.lines = C.sectionOf(md, ["Ход"]) ?? "";
      proc.phrase = (md.replace(/^---[\s\S]*?\n---\n/, "").match(/^# .+\n+([^#\n][\s\S]*?)\n+## /m)?.[1] ?? "").replace(/ Откуда что взялось: \[\[.*?\]\]\./, "");
      const { text, gives } = await this.readText(proc.lines, { folder, path: specFile.path, above, rules: C.sectionOf(md, ["Правила"]) ?? "", keep: C.sectionOf(md, ["Держать в контексте"]) ?? "", demands: demandsOf(md), goal: proc.phrase });
      Object.assign(proc, { text, contract: gives, needs: [], forms: [] });
    } else {
      proc.contract = F.readFields(md);
      proc.clash = F.clash(md, proc.contract.fields);
      proc.needs = R.needs(md);
      proc.spec = R.specPrompt(md);
      proc.search = prop("поиск") === "да";
      proc.forms = prop("берёт").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
      for (const f of proc.forms) if (!(f in N.FORMS)) proc.broken.push(`«берёт: ${f}»: бывает ${Object.keys(N.FORMS).join(", ")}`);
    }
    const hint = files.find((f) => at(f) === "документы/читай.md");
    const said = hint ? (await vault.cachedRead(hint)).trim() : "";
    if (said && !/^Положите сюда (файлы, с которыми|материал для)/.test(said)) proc.hint = said;
    proc.gives = K.signature(proc).gives;
    proc.examples = [];
    if (!above.length)
      for (const f of inside("примеры", ["md"])) {
        const text = await vault.cachedRead(f);
        const e = R.parseExample(text, proc.gives);
        if (e) proc.examples.push({ name: f.basename, made: Kits.propOf(text, "придуман") === "да", ...e });
      }
    return proc;
  }

  // Точный путь важнее похожего имени: папки «Ответ» и «ответ» это разные процессы.
  findNote(link, from) {
    return this.app.vault.getFileByPath(`${link}.md`) ?? this.app.metadataCache.getFirstLinkpathDest(link, from);
  }

  // Строки хода вместе со всем, на что они ссылаются. Годится и для черновика, которого ещё нет в хранилище.
  async readText(lines, { folder = null, path = "", above = [], rules = "", keep = "", demands = [], goal = "" } = {}) {
    const find = (link) => this.findNote(link, path);
    const steps = T.parseText(lines);
    const called = new Map();
    const notes = new Map();
    const cards = new Map();
    const schemes = new Map(); // схемы и нормы нужны до запуска: ошибка в них видна сразу
    for (const s of steps) {
      for (const k of s.skills ?? []) {
        const file = find(k);
        const md = file ? await this.app.vault.cachedRead(file) : L.CARDS.get(k);
        if (md) cards.set(k, { ...(Cards.parseCard(md, nfc(k.split("/").pop())) ?? { name: nfc(file.basename), text: C.body(md).trim() }), file });
      }
      if (!s.link) continue;
      const file = find(s.link);
      if (s.op !== "вызови") {
        if (file) notes.set(s.link, file);
        if (file?.extension === "md") schemes.set(s.link, C.body(await this.app.vault.cachedRead(file)));
      }
      else if (file && (file.parent.path === folder || above.includes(file.parent.path))) called.set(s.link, "loop");
      else if (file) called.set(s.link, nfc(file.name) === "спека.md" ? await this.readProcess(file.parent.path, [...above, folder].filter(Boolean)) : null);
    }
    const kept = [...keep.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim());
    const words = keep.split("\n").filter((l) => l.trim() && !l.includes("[["));
    const { issues, gives } = T.link(steps, { called, loaded: new Set(notes.keys()), notes: schemes, cards, demands, signature: K.signature });
    for (const k of kept) if (!find(k)) issues.push({ n: 0, row: 0, text: `В «Держать в контексте» нет заметки [[${k}]]` });
    return { gives, text: { steps, issues, called, notes, cards, demands, goal, kept: kept.map(find).filter(Boolean), rules: [rules, ...words].filter((x) => x.trim()).join("\n") } };
  }

  // Своя заметка из папки «лоры» важнее встроенной с тем же именем.
  loraFolder() {
    return this.dir(KIT.process, "лоры");
  }
  async loras() {
    const own = this.app.vault.getMarkdownFiles().filter((f) => [`${OLD}/лоры`, this.loraFolder()].includes(f.parent.path)).sort((a) => (a.parent.path === this.loraFolder() ? 1 : -1));
    const all = new Map(L.LORAS);
    for (const f of own) all.set(nfc(f.basename), await this.app.vault.cachedRead(f));
    const protocol = Lora.parseProtocol(all.get(L.PROTOCOL_NAME), L.PROTOCOL_NAME);
    all.delete(L.PROTOCOL_NAME);
    return { protocol, list: [...all].map(([file, md]) => ({ ...Lora.parseLora(md, file), file })) };
  }
  openLora(name) {
    return this.openNote(this.loraFolder(), name, L.LORAS.get(name) ?? L.LORAS.get("Ответить человеку").replace(/^# .*$/m, `# ${name}`));
  }

  async readDoc(file) {
    return (await this.openDoc(file)).text;
  }
  // Документ как единица работы: текст, адреса строк и то, что при чтении вызвало сомнение.
  async openDoc(file, ask = null) {
    const ext = file.extension.toLowerCase();
    if (ext === "xlsx") return { name: file.name, text: Book.noteOf(await Book.openBook(await this.bytes(file), file.name)) };
    if (["docx", "docm", "dotx", "doc", "rtf", "odt"].includes(ext)) {
      try {
        return { name: file.name, ...(await readDocx(await this.bytes(file))) };
      } catch (e) {
        throw new Error(`${file.name}: ${e.message}`);
      }
    }
    if (ext !== "pdf") return { name: file.name, text: ext === "md" && file.path ? await this.app.vault.cachedRead(file) : N.decode(await this.bytes(file)) };
    const lib = await loadPdfJs();
    const pdf = await lib.getDocument({ data: await this.bytes(file), ...Pdf.OPEN }).promise;
    try {
      const doc = await Pdf.read(lib, pdf, { name: file.name, ask });
      const { текст, адреса } = Pdf.toMd(doc);
      if (!текст.trim()) throw new Error(`${file.name}: в этом PDF нет текста, только картинки`);
      return { name: file.name, text: текст, where: адреса, doubts: doc.сомнения };
    } finally {
      await pdf.destroy();
    }
  }
  bytes = async (file) => file.bytes ?? new Uint8Array(await this.app.vault.readBinary(file));

  // Книги Excel для процесса, который с ними работает: названные в тексте ссылкой или лежащие среди выбранных документов.
  async withBooks(proc, units, books = []) {
    if (!K.everyone(proc).some((p) => p.text?.steps.some((s) => s.book || s.op === "сопоставь"))) return units;
    const all = new Map();
    for (const f of books) all.set(f.name, await this.bytes(f));
    for (const u of units.length ? units : [{ name: books[0]?.name ?? "книга", text: "" }]) {
      const named = [...u.text.matchAll(/\[\[([^\]|#]+\.xlsx)/gi)].map((m) => this.app.vault.getFileByPath(m[1]) ?? this.app.metadataCache.getFirstLinkpathDest(m[1], proc.specFile?.path ?? "")).filter(Boolean);
      u.books = named.length ? new Map(await Promise.all(named.map(async (f) => [f.name, await this.bytes(f)]))) : all;
      if (!units.length) units = [u];
    }
    return units;
  }

  // Процесс переходит на другой бланк или таблицу. take: файл хранилища или файл, выбранный на компьютере.
  async swapFile(p, link, take) {
    const { vault } = this.app;
    const bytes = take.path ? await this.bytes(take) : new Uint8Array(await take.arrayBuffer());
    const step = p.text.steps.find((s) => s.link === link && s.key);
    const fresh = step ? await keyFor({ name: take.name, bytes }, step.key) : (await fieldsOf({ name: take.name, bytes })) && [];
    if (step?.op === "сопоставь" && !fresh.length) throw new Error(`В «${take.name}» не видно колонки с номером. Впишите её в строку «Сопоставь» сами`);
    const folder = await this.ownOf(p.folder);
    let { path } = take;
    if (!vault.getFileByPath(path)) {
      const [, stem, ext] = take.name.match(/^(.*)(\.\w+)$/s);
      path = `${folder}/${take.name}`;
      for (let n = 2; await vault.adapter.exists(path); n++) path = `${folder}/${stem} ${n}${ext}`;
      await vault.createBinary(path, bytes.slice().buffer);
    }
    const old = link.startsWith(`${p.folder}/`) ? `${folder}${link.slice(p.folder.length)}` : link;
    await vault.process(vault.getFileByPath(`${folder}/спека.md`), (md) => md.split("\n").map((l) => {
      if (!l.includes(`[[${old}`)) return l;
      const to = l.replace(/\[\[([^\]|#]+)[^\]]*\]\]/g, (x, n) => (n.trim() === old ? `[[${path}|${path.split("/").pop()}]]` : x));
      if (!step) return to;
      const names = fresh.map((k) => `«${k}»`).join(", ");
      return /сопоставь/i.test(to) ? to.replace(/(\]\]\s+по\s+).+?(\s+как\s+)/, `$1${names}$2`) : to.replace(/(\]\]),?\s+повтор\s+по\s+.+?\.?$/, names ? `$1, повтор по ${names}.` : "$1.");
    }).join("\n"));
    return folder;
  }

  async createFiles(name, files, copies = [], dir = this.dir(KIT.process)) {
    const { vault } = this.app;
    const folder = await this.freeFolder(dir, name);
    const place = async (path) => {
      await this.folderFor(`${folder}/${path}`);
      return `${folder}/${path}`;
    };
    if (typeof files === "function") files = files(folder);
    const bytes = Object.entries(files).filter(([, t]) => typeof t !== "string");
    await this.writeAll(Object.fromEntries(Object.entries(files).filter(([, t]) => typeof t === "string").map(([p, t]) => [`${folder}/${p}`, t])));
    for (const [p, { b64 }] of bytes) await vault.createBinary(await place(p), Uint8Array.from(window.atob(b64), (x) => x.charCodeAt(0)).buffer);
    await place("документы/x"); // папка для файлов человека есть сразу, без заметки-подсказки внутри
    for (const f of copies) {
      let to = await place(`документы/${f.name}`);
      for (let n = 2; await vault.adapter.exists(to); n++) to = await place(`документы/${f.basename} ${n}.${f.extension}`);
      await vault.copy(f, to);
    }
    return folder;
  }
};
