import { Notice, Platform, requestUrl } from "obsidian";
import { SECRET } from "../common.mjs";
import { HANDS, inFolder } from "../../auto.mjs";
import { circle, notesOf } from "../../buses.mjs";
import { packed, withFiles } from "../../letters.mjs";
import { LINKS, lacks, meetings, noteOf } from "../../links.mjs";
import { linkFor, placesOf } from "../../reach.mjs";
import * as L from "../../library.mjs";
import { dial, web } from "../../pipes.mjs";
import { secure } from "../../sockets.mjs";

const DAY = 86_400_000;
const SENT = 200; // столько последних отправок помним, чтобы не отправить второй раз
const LETTERS = 50;
const INVITES = 200; // приглашений за месяц больше не бывает, а полсотни обычных писем набираются за два дня

const INBOX = 500; // столько сообщений боту помним, и не дольше месяца
const IDS = 1000; // письма, которые процесс уже брал
const POLL = 10 * 60_000;
const TRIES = 4;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const has = (need, text) => !need.length || need.some((x) => text.toLowerCase().includes(x.toLowerCase()));

// Приглашения приходят заранее, а нужны только те встречи, что ещё не прошли.
const ahead = (list) => {
  const today = window.moment().startOf("day");
  return list.filter((e) => e.repeats || (e.start.at ? window.moment(e.start.at) : window.moment(e.start.day ?? e.start.wall)).isSameOrAfter(today));
};

export const Reach = (Base) => class extends Base {
  // ---------- подключения к почте и Телеграму ----------
  // Пароли и токены лежат только в секретном хранилище Obsidian, в настройках остаётся имя и адрес.
  secretId(link, field) {
    return `${SECRET}-link-${link.id}-${field}`;
  }
  valuesOf(link) {
    const kind = LINKS[link.kind];
    return Object.fromEntries(kind.fields.map((f) => [f.id, (f.secret ? this.app.secretStorage.getSecret(this.secretId(link, f.id)) : link[f.id]) ?? f.value ?? ""]));
  }
  contextOf(link, values = this.valuesOf(link)) {
    if (!LINKS[link.kind].desktop) return { send: requestUrl, conn: values };
    if (!Platform.isDesktopApp) throw new Error("Это подключение работает только на компьютере.");
    // requestUrl сам идёт по переадресации и унёс бы ключ на чужой сервер, поэтому у событий свой запрос
    if (LINKS[link.kind].events) return { connect: dial({ tls: require("tls"), net: require("net") }), web: web({ http: require("http"), https: require("https"), tls: require("tls") }), zlib: require("zlib"), conn: values, zone: zone() };
    return { connect: secure(require("tls")), conn: { kind: link.kind, ...values }, zone: zone() };
  }
  checkLink(link, values) {
    const none = lacks(LINKS[link.kind].fields.filter((f) => !f.find), values);
    if (none.length) return { ok: false, say: `Осталось заполнить: ${none.map((f) => f.title.toLowerCase()).join(", ")}.` };
    return LINKS[link.kind].check(this.contextOf(link, values));
  }
  saveLink(link, values, name = LINKS[link.kind].name) {
    const { links } = this.settings;
    const kind = LINKS[link.kind];
    for (const f of kind.fields) {
      if (f.secret) this.app.secretStorage.setSecret(this.secretId(link, f.id), values[f.id]);
      else link[f.id] = values[f.id];
    }
    delete link.off;
    if (!links.includes(link)) {
      link.name = name;
      for (let n = 2; links.some((l) => l.name === link.name); n++) link.name = `${name} ${n}`;
      links.push(link);
      // Папка нужна сразу: её выбирают в автоматизации
      if (kind.take) this.folderFor(`${this.eventsOf(link)}/x`).catch((e) => console.error("папка событий", e));
    }
    this.saveSoon();
    this.tellAll();
  }
  dropLink(link) {
    for (const f of LINKS[link.kind].fields) if (f.secret) this.app.secretStorage.setSecret(this.secretId(link, f.id), "");
    this.settings.links = this.settings.links.filter((l) => l !== link);
    delete this.settings.inbox[link.id];
    for (const key of Object.keys(this.settings.marks)) if (key.split("|")[1] === link.id) delete this.settings.marks[key];
    this.saveSoon();
    this.tellAll();
  }
  // Чего не хватает процессу: место в строке есть, а подключения нет.
  missing(proc) {
    return placesOf(proc.text?.steps ?? []).filter((x) => !linkFor(x.place, this.settings.links));
  }

  // ---------- события ----------
  // Событие становится заметкой в папке, дальше его берёт обычная автоматизация «появится файл в папке».
  eventsOf(link) {
    return this.dir("события", L.safeName(link.name));
  }
  // Подключение, чьи события падают в эту папку
  sourceOf(path) {
    return this.settings.links.find((l) => LINKS[l.kind]?.take && inFolder(path, this.eventsOf(l)));
  }
  // Сначала заметки, потом место в очереди. Если упадёт между ними, повтор найдёт готовый файл.
  async gather(link) {
    const busy = (this.gathering ??= new Set());
    if (busy.has(link.id)) return { items: [], say: "" };
    busy.add(link.id);
    try {
      const { adapter } = this.app.vault;
      const keep = async (out) => {
        const files = notesOf(out, this.eventsOf(link));
        for (const path of Object.keys(files)) if (await adapter.exists(path)) delete files[path];
        if (Object.keys(files).length) await this.writeAll(files);
        link.flow = out.state;
        await this.saveData(this.settings);
      };
      for (let n = 0; ; n++) {
        const out = await LINKS[link.kind].take(this.contextOf(link), { state: link.flow, keep });
        if (!out.more || n > 20) return out;
      }
    } finally {
      busy.delete(link.id);
    }
  }
  // Собираем только то, чего ждёт включённая здесь автоматизация: чужую очередь зря не читаем.
  watchLinks(now = Date.now()) {
    const waits = (this.linkWaits ??= new Map());
    const want = this.settings.links.filter((l) => !l.off && (LINKS[l.kind]?.take ? this.settings.autos.some((a) => a.on === this.device && a.take === "new" && inFolder(this.eventsOf(l), a.path)) : l.reads === this.device));
    for (const link of want) {
      const w = waits.get(link.id) ?? { at: 0, fails: 0 };
      if (w.at > now) continue;
      const events = !!LINKS[link.kind].take;
      waits.set(link.id, { ...w, at: now + POLL });
      (events ? this.gather(link) : this.readChat(link)).then(() => waits.set(link.id, { at: events ? 0 : now + POLL, fails: 0 }), (e) => {
        const fails = w.fails + 1;
        waits.set(link.id, { at: Date.now() + 5 * 60_000 * 2 ** (fails - 1), fails });
        if (fails < TRIES) return;
        waits.delete(link.id);
        link.off = `Перестал забирать после ${TRIES} неудач подряд: ${e.message}`;
        new Notice(`«${link.name}»: ${link.off}`, 10_000);
        this.saveSoon();
        this.tellAll();
      });
    }
  }
  // Процесс берёт события там же, куда отправляет: такой запустит сам себя без конца
  circleOf(a, proc) {
    const from = a.take === "new" && this.sourceOf(a.path);
    if (!from) return null;
    for (const s of (proc?.text?.steps ?? []).filter((x) => x.op === "отправь")) {
      const to = linkFor(s.place, this.settings.links);
      if (to && LINKS[to.kind].events && circle({ link: from, values: this.valuesOf(from) }, { link: to, values: this.valuesOf(to) })) return `Получается круг: события берутся из «${from.name}» и туда же отправляются через «${to.name}»`;
    }
    return null;
  }

  // ---------- сообщения боту ----------
  async readChat(link) {
    link.reads = this.device; // раз читали, дальше забираем сами: Телеграм хранит непрочитанное сутки
    await LINKS[link.kind].read(this.contextOf(link), {
      keep: async (list) => {
        const old = this.settings.inbox[link.id] ?? [];
        const have = new Set(old.map((x) => x.id));
        const month = Date.now() - 30 * DAY;
        const next = [...old, ...list.filter((x) => !have.has(x.id))].filter((x) => Date.parse(x.date) > month).slice(-INBOX);
        if (next.length === old.length && next.every((x, i) => x === old[i])) return;
        this.settings.inbox[link.id] = next;
        await this.saveData(this.settings);
      },
    });
    return this.settings.inbox[link.id] ?? [];
  }

  // ---------- письма ----------
  brings(proc) {
    return !!proc.text?.steps.some((s) => s.letters);
  }
  // Письма превращаются в обычный материал: его видно, его можно принять в примеры.
  // Вложения качаем только там, где их просили и где файл умеем прочитать
  async readAttached(x, link, warn) {
    const known = (f) => /\.(pdf|xlsx|docx|docm|csv|txt|md)$/i.test(f.name);
    if (!x.files.some(known)) return noteOf(x);
    const full = await LINKS[link.kind].open(this.contextOf(link), x.id);
    const texts = [];
    for (const f of full.files.filter(known)) {
      try {
        if (!f.bytes) throw new Error(full.bad.find((b) => b.includes(f.name)) ?? "сервер его не отдал");
        texts.push({ name: f.name, text: (await this.openDoc({ name: f.name, extension: f.name.split(".").pop(), bytes: f.bytes })).text });
      } catch (e) {
        warn.push(`Письмо «${x.name}», файл «${f.name}» не прочитан: ${e.message}`);
      }
    }
    return withFiles(noteOf(x), texts);
  }
  // «Новые» значит те, что этот процесс ещё не брал. Отметку ставим после удачного запуска, иначе упавший потеряет письма.
  markOf(proc, link, s) {
    return this.settings.marks[`${proc.folder}|${link.id}|${s.letters}`] ?? { at: 0, ids: [] };
  }
  hasMarks(folder) {
    return Object.keys(this.settings.marks).some((k) => k.startsWith(`${folder}|`));
  }
  // Папку процесса переименовали: отметки едут с ней. Удалили: новый процесс с тем же именем начнёт с чистого листа.
  moveMarks(was, now) {
    this.moveKeys(this.settings.marks, "|", was, now);
  }
  moveMemory(was, now) {
    this.moveMarks(was, now);
    this.moveKeys(this.settings.asked, null, was, now);
  }
  moveKeys(all, cut, was, now) {
    for (const key of Object.keys(all)) {
      const path = cut ? key.split(cut)[0] : key;
      if (path !== was && !path.startsWith(`${was}/`)) continue;
      if (now) all[now + key.slice(was.length)] = all[key];
      delete all[key];
    }
    this.saveSoon();
  }
  async itemsOf(link, s, since) {
    const kind = LINKS[link.kind];
    const now = Date.now();
    const mine = (x) => Date.parse(x.date) >= since && has(s.who, `${x.from} ${x.name}`) && has(s.about, x.text);
    if (s.letters === "сообщения") {
      if (!kind.read) throw new Error(`Из «${link.name}» сообщения не читаются.`);
      return { items: (await this.readChat(link)).filter(mine) };
    }
    if (s.letters === "события") {
      if (!kind.take) throw new Error(`Из «${link.name}» события не берутся.`);
      const ctx = this.contextOf(link);
      if (kind.samples) return { items: (await kind.take({ ...ctx, conn: { ...ctx.conn, start: "всё, что есть" } }, { days: Math.ceil((now - since) / DAY), limit: INVITES })).items.filter((x) => has(s.about, x.text)) };
      // Прочитанное из очереди исчезает, поэтому сначала заметки в папке, потом читаем их
      await this.gather(link);
      const files = this.app.vault.getFiles().filter((f) => inFolder(f.path, this.eventsOf(link)) && !f.path.includes(`/${HANDS}/`) && f.stat.mtime >= since).sort((a, b) => a.stat.mtime - b.stat.mtime);
      return { items: (await Promise.all(files.map(async (f) => ({ id: f.path, note: (await this.app.vault.cachedRead(f)).trim() })))).filter((x) => has(s.about, x.note)) };
    }
    if (!kind.list) throw new Error(`Из «${link.name}» письма не берутся.`);
    const events = s.letters === "встречи";
    return kind.list(this.contextOf(link), { since, limit: events || s.fresh ? INVITES : LETTERS, events, filter: { from: s.who, subject: s.about } });
  }
  async bring(proc) {
    const warn = [];
    const parts = [];
    const got = new Map();
    const marks = {};
    let from = "";
    let left = 0;
    for (const s of proc.text.steps.filter((x) => x.letters)) {
      const link = linkFor(s.place, this.settings.links);
      if (!link) throw new Error(`Не подключено: «${s.place}». Подключите или вставьте материал сами.`);
      from ||= link.name;
      const mark = this.markOf(proc, link, s);
      const since = Math.min(Date.now() - s.days * DAY, s.fresh && mark.at ? mark.at - DAY / 24 : Infinity);
      const key = JSON.stringify([s.attached, link.id, s.days, s.who, s.about, s.letters, s.fresh]);
      if (!got.has(key)) got.set(key, await this.itemsOf(link, s, since));
      let { items, more } = got.get(key);
      if (s.fresh) {
        const had = new Set(mark.ids);
        const all = items.filter((x) => !had.has(x.id));
        items = all.slice(0, LETTERS); // сначала старые: остальные дождутся следующего запуска
        if (all.length > items.length) left += all.length - items.length;
        marks[`${proc.folder}|${link.id}|${s.letters}`] = { at: Date.now(), ids: [...mark.ids, ...items.map((x) => x.id)].slice(-IDS) };
      } else if (more) warn.push(`${s.letters === "встречи" ? "Приглашений" : "Писем"} больше ${s.letters === "встречи" ? INVITES : LETTERS}, взяты последние. Сузьте строку: меньше дней или от кого`);
      if (s.attached) for (const x of items) x.note ??= await this.readAttached(x, link, warn);
      for (const x of items) for (const b of x.bad ?? []) warn.push(`Письмо «${x.name}»: ${typeof b === "string" ? b : JSON.stringify(b)}`);
      parts.push({ name: s.name, items: s.letters === "встречи" ? ahead(meetings(items)).map((e) => e.text) : items.map((x) => x.note ?? noteOf(x)) });
    }
    const taken = () => Object.keys(marks).length && Object.assign(this.settings.marks, marks) && this.saveSoon();
    if (parts.every((p) => !p.items.length)) {
      const none = new Error(proc.text.steps.some((s) => s.fresh) ? "Ничего нового с прошлого запуска." : "За это время ничего подходящего нет.");
      throw Object.assign(none, { empty: true });
    }
    return { warn: [...new Set(warn)], left, taken, unit: { name: `${from}, ${window.moment().format("DD.MM HH-mm")}`, text: packed(parts) } };
  }

  // ---------- отправка ----------
  // Готовое сообщение ждёт человека, даже если Obsidian закрыли. Без «да» не уходит ничего, в том числе из автоматизации.
  queueOut(run) {
    // Событие, обработанное второй раз, второй раз не отправляем: ключ берём от него, а не от времени запуска
    const [doc] = run.docs?.length === 1 ? run.docs : [];
    const key = doc && this.sourceOf(doc.path) ? `событие ${doc.path}` : run.begun;
    const was = this.settings.out.length;
    for (const [i, row] of (run.states.at(-1)?.rows ?? []).entries())
      for (const p of row.posts ?? []) if (this.settings.sent[`${key}-${i}-${p.n}`]?.state !== "ушло" && !this.settings.out.some((x) => x.key === `${key}-${i}-${p.n}`)) this.settings.out.push({ key: `${key}-${i}-${p.n}`, folder: run.proc.folder, name: run.proc.name, place: p.place, text: p.text, at: Date.now(), doubt: row.errors[0] ?? "" });
    if (this.settings.out.length === was) return;
    this.saveSoon();
    if (this.doing) new Notice(`«${run.proc.name}»: сообщение готово и ждёт вашего «да».`, 10_000);
  }
  // Что именно уйдёт и куда. Ничего не отправляет.
  previewOut(x) {
    const link = linkFor(x.place, this.settings.links);
    if (!link) return { lack: x.place };
    try {
      const values = this.valuesOf(link);
      return { link, values, message: LINKS[link.kind].prepare({ conn: values, text: x.text, key: x.key, zone: zone(), title: LINKS[link.kind].events ? link.name : link.title || values.chat }) };
    } catch (e) {
      return { link, problem: e.message };
    }
  }
  // Журнал отправок пишем на диск сразу: после обрыва по нему видно, дошло ли сообщение.
  journal() {
    const { settings } = this;
    return {
      get: async (key) => settings.sent[key],
      set: async (key, value) => {
        settings.sent[key] = value;
        const old = Object.keys(settings.sent);
        for (const k of old.slice(0, Math.max(0, old.length - SENT))) if (!settings.out.some((x) => x.key === k)) delete settings.sent[k];
        await this.saveData(settings);
      },
    };
  }
  async sendOut(x, again = false) {
    const was = this.settings.sent[x.key];
    if (was?.state === "не ушло" && !was.parts) x.key += "+"; // ничего не дошло, значит текст и чат ещё можно поменять
    const { link, values, message, problem } = this.previewOut(x);
    if (!message) throw new Error(problem ?? `Не подключено: «${x.place}».`);
    const res = await LINKS[link.kind].send(this.contextOf(link, values), message, { sent: this.journal(), again });
    this.dropOut(x);
    return res;
  }
  dropOut(x) {
    this.settings.out = this.settings.out.filter((y) => y !== x);
    this.saveSoon();
    this.tellAll();
  }
};
