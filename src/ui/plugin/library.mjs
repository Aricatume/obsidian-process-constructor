import { normalizePath, requestUrl } from "obsidian";
import * as Cards from "../../cards.mjs";
import { KIT, OLD, emptyFolders, nfc, withTimeout } from "../common.mjs";
import * as Compile from "../../compile.mjs";
import * as C from "../../contract.mjs";
import * as K from "../../core.mjs";
import * as Kits from "../../kits.mjs";
import * as L from "../../library.mjs";
import { lackOf, listAdapters, windowOf } from "../../llm.mjs";
import * as R from "../../run.mjs";
import { REPOS, aboutOf, catalog, lawName } from "../../sources.mjs";
import * as T from "../../text.mjs";

export const Library = (Base) => class extends Base {
  dir(...path) {
    return normalizePath([this.settings.home, ...path].filter(Boolean).join("/"));
  }
  // Своя заметка важнее встроенной.
  ownNote(kit, sub, name) {
    const { vault } = this.app;
    return vault.getFileByPath(`${this.dir(kit, sub)}/${name}.md`) ?? vault.getFileByPath(`${OLD}/${sub || "роли"}/${name}.md`);
  }

  async roleNote(name) {
    const file = this.ownNote(KIT.agent, "", name);
    const md = file ? await this.app.vault.cachedRead(file) : L.ROLES.get(name);
    return { file, text: C.sectionOf(md, ["Что ему сказать"]) ?? "", model: Kits.propOf(md, "модель"), adapter: Kits.propOf(md, "адаптер"), conn: Kits.propOf(md, "подключение") };
  }

  async setRole(name, conn, model) {
    const file = await this.openNote(this.dir(KIT.agent), name, L.ROLES.get(name));
    await this.app.fileManager.processFrontMatter(file, (f) => {
      f.подключение = conn;
      f.модель = model;
    });
  }

  // Агенты из агент-кита: у каждого свои слова, подключение, модель и адаптер.
  async agents() {
    const main = this.connection();
    const used = new Map([[main.id, main]]);
    const roles = new Map();
    for (const name of L.ROLES.keys()) {
      const r = await this.roleNote(name);
      let conn;
      if (r.conn) {
        const own = this.settings.conns.find((c) => c.name === r.conn);
        if (!own) throw new Error(`У помощника «${name}» указано подключение «${r.conn}», а такого нет.`);
        conn = used.get(own.id) ?? this.connection(own);
        used.set(own.id, conn);
      }
      roles.set(name, { text: r.text, model: r.model, adapter: r.adapter, conn });
    }
    const conn = Object.assign(main, { roles });
    for (const [name, r] of roles) if (!(r.model || (r.conn ?? conn).model)) throw new Error(`Для помощника «${name}» не выбрана модель в «${(r.conn ?? conn).name}».`);
    await this.allow([...used.values()].filter((c) => [...roles.values()].some((r) => (r.conn ?? conn) === c)));
    for (const c of used.values()) c.adapters = [...roles.values()].some((r) => r.adapter && (r.conn ?? conn) === c) || c === conn ? await listAdapters(requestUrl, c) : [];
    // Длинное читается целиком, если влезает к каждому, кто его увидит.
    for (const c of used.values()) c.ctx = await windowOf(requestUrl, c);
    conn.room = R.roomOf(Math.min(...[...used.values()].map((c) => c.ctx)));
    const lack = lackOf(conn);
    if (lack) throw new Error(lack);
    if (this.settings.dataset) conn.log = (x) => this.remember(x);
    return conn;
  }

  async openNote(dir, name, text) {
    const { vault } = this.app;
    const old = dir === this.dir(KIT.agent) ? this.ownNote(KIT.agent, "", name) : dir === this.loraFolder() ? this.ownNote(KIT.process, "лоры", name) : null;
    if (old) return old;
    await this.writeAll({ [`${dir}/${name}.md`]: text }, true);
    return vault.getFileByPath(`${dir}/${name}.md`);
  }

  // Каждый вызов модели остаётся строкой в файле своей роли. Из удачных и исправленных потом собирается датасет.
  remember({ role, conn, ...x }) {
    const line = `${JSON.stringify({ когда: new Date().toISOString(), прогон: this.run?.active ? this.run.started : null, подключение: conn, ...x })}\n`;
    this.writing = (this.writing ?? Promise.resolve()).then(async () => {
      const { adapter } = this.app.vault;
      const dir = this.dir("датасет");
      if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
      const path = `${dir}/${role}.jsonl`;
      await ((await adapter.exists(path)) ? adapter.append(path, line) : adapter.write(path, line));
    }).catch((e) => console.error("датасет", e));
  }

  async folderFor(path) {
    const { vault } = this.app;
    let at = "";
    for (const p of path.split("/").slice(0, -1)) {
      at = at ? `${at}/${p}` : p;
      if (!(await vault.adapter.exists(at))) await vault.createFolder(at);
    }
  }
  async writeAll(files, keep) {
    const { vault } = this.app;
    for (const [path, text] of Object.entries(files)) {
      if (keep && (await vault.adapter.exists(path))) continue;
      await this.folderFor(path);
      await vault.create(path, text);
    }
  }
  // Готовое никогда не перезаписываем: рядом встаёт папка с номером.
  async freeFolder(dir, name) {
    let folder = `${dir}/${name}`;
    for (let n = 2; await this.app.vault.adapter.exists(folder); n++) folder = `${dir}/${name} ${n}`;
    return folder;
  }

  // Скачанное лежит в «оригиналах», и туда пишет только плагин. Своё человек кладёт в «моё»: обновления его не трогают.
  isMine(kind, f) {
    return f.path.startsWith(`${this.dir(KIT[kind], Kits.MINE)}/`);
  }
  originals(kind) {
    const dir = this.dir(KIT[kind], "оригиналы");
    const theirs = (f) => f.path.startsWith(`${dir}/`) && !f.path.startsWith(`${dir}/лицензии/`);
    return this.app.vault.getMarkdownFiles().filter((f) => theirs(f) || this.isMine(kind, f)).sort((a, b) => this.isMine(kind, b) - this.isMine(kind, a) || a.path.localeCompare(b.path));
  }
  async addMine(kind) {
    const dir = this.dir(KIT[kind], Kits.MINE);
    const name = kind === "spec" ? "Моя инструкция" : "Мой навык";
    let path = `${dir}/${name}.md`;
    for (let n = 2; await this.app.vault.adapter.exists(path); n++) path = `${dir}/${name} ${n}.md`;
    await this.writeAll({ [path]: kind === "spec" ? "Опишите обычными словами, как делать эту работу: порядок, правила, частые ошибки.\n" : "Опишите обычными словами, что надо уметь для этой работы и как отличить хороший результат от плохого.\n" });
    return this.app.vault.getFileByPath(path);
  }

  // Список прямо из репозитория. За сеанс читаем один раз: у GitHub есть предел запросов без ключа.
  catalog(kind) {
    this.lists ??= {};
    return (this.lists[kind] ??= catalog(kind, async (url) => {
      const res = await withTimeout(requestUrl({ url, throw: false }), 30_000);
      if (res.status !== 200) throw new Error(`код ${res.status}`);
      return res.json;
    }).then((c) => {
      if (!c.live) this.lists[kind] = null; // в другой раз попробуем снова
      return c;
    }));
  }
  async download(kind, x) {
    const dir = this.dir(KIT[kind], "оригиналы");
    const take = async (url) => {
      const res = await withTimeout(requestUrl({ url, throw: false }), 30_000);
      if (res.status !== 200) throw new Error(`Не скачалось, код ${res.status}: ${url}`);
      return res.text;
    };
    const [text, law] = [await take(x.url), await take(x.licenseUrl)];
    const license = lawName(law);
    if (!license) throw new Error(`${x.name}: лицензия не свободная или незнакомая, поэтому не скачал. Посмотрите её сами: ${x.licenseUrl}`);
    await this.writeAll({ [`${dir}/${x.name}.md`]: text, [`${dir}/лицензии/${x.source.replace("/", " ")} ${license}.md`]: `${law}\n` }, true);
    const path = `${dir}/лицензии/откуда.md`;
    const row = `- ${x.name}: ${x.source}, ${x.path}, версия ${x.sha.slice(0, 12)}, ${license}\n`;
    const file = this.app.vault.getFileByPath(path);
    if (file) await this.app.vault.process(file, (old) => old.split("\n").filter((l) => l && !l.startsWith(`- ${x.name}: `)).join("\n") + `\n${row}`);
    else await this.app.vault.create(path, row);
    return license;
  }
  async originOf(kind, name) {
    const file = this.app.vault.getFileByPath(`${this.dir(KIT[kind], "оригиналы")}/лицензии/откуда.md`);
    const m = file && (await this.app.vault.cachedRead(file)).split("\n").find((l) => l.startsWith(`- ${name}: `))?.slice(name.length + 4).split(", ");
    return m ? { source: m[0], name, license: m.at(-1) } : aboutOf(kind, name) ? { source: REPOS[kind].repo, name, license: "" } : null;
  }

  // Все карточки хранилища: разобранные, свои и встроенные. У своей карточки приоритет перед встроенной с тем же именем.
  async cards() {
    const out = new Map();
    for (const [name, md] of L.CARDS) out.set(name, { ...Cards.parseCard(md, name), link: name });
    for (const kit of [KIT.skill, KIT.spec]) {
      const dir = `${this.dir(kit, "карточки")}/`;
      for (const f of this.app.vault.getMarkdownFiles().filter((x) => x.path.startsWith(dir))) {
        const c = Cards.parseCard(await this.app.vault.cachedRead(f), nfc(f.basename));
        if (!c) continue;
        const built = L.CARDS.has(c.name);
        out.set(built ? c.name : f.path, { ...c, link: built ? c.name : f.path.slice(0, -3) });
      }
    }
    return [...out.values()];
  }

  // Большой источник -> карточки и отчёт в ките, готовая линия в процесс-ките.
  async digest(kind, file, tell, stopped) {
    const conn = await this.agents();
    const known = this.isMine(kind, file) ? null : await this.originOf(kind, file.basename);
    this.sifted ??= new Map();
    const made = await Compile.compile(requestUrl, conn, await this.app.vault.cachedRead(file), { tell, stopped, cache: this.sifted });
    const title = L.safeName(file.basename === "SKILL" ? made.name || file.parent.name : file.basename);
    const cardsDir = await this.freeFolder(this.dir(KIT[kind], "карточки"), title);
    const out = Compile.filesOf(made, {
      title, cardsDir, source: known ? `${known.source}, ${known.name}` : file.path, license: known?.license ?? "", model: this.modelOf(conn),
      check: (lines, links) => T.link(T.parseText(T.numbered(lines)), { cards: new Map(links.map((l) => [l, true])), signature: K.signature }).issues,
    });
    await this.writeAll(Object.fromEntries(Object.entries(out.notes).map(([n, t]) => [`${cardsDir}/${n}`, t])));
    const folder = await this.createFiles(title, { "спека.md": out.spec, ...emptyFolders() });
    return { folder, cardsDir, count: out.count, cards: made.cards.length, spare: out.spare.length };
  }

  // Кто отвечает: одна модель или несколько, если агентам назначены разные.
  modelOf(conn) {
    return [...new Set([...conn.roles.values()].map((r) => r.model || (r.conn ?? conn).model))].join(", ");
  }
};
