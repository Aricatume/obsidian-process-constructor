import { Notice, Platform, requestUrl } from "obsidian";
import { SECRET } from "../common.mjs";
import { packed } from "../../letters.mjs";
import { LINKS, lacks, meetings, noteOf } from "../../links.mjs";
import { linkFor, placesOf } from "../../reach.mjs";
import { secure } from "../../sockets.mjs";

const DAY = 86_400_000;
const SENT = 200; // столько последних отправок помним, чтобы не отправить второй раз
const LETTERS = 50;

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
    if (!Platform.isDesktopApp) throw new Error("Почту плагин читает только на компьютере.");
    return { connect: secure(require("tls")), conn: { kind: link.kind, ...values }, zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }
  checkLink(link, values) {
    const none = lacks(LINKS[link.kind].fields.filter((f) => !f.find), values);
    if (none.length) return { ok: false, say: `Осталось заполнить: ${none.map((f) => f.title.toLowerCase()).join(", ")}.` };
    return LINKS[link.kind].check(this.contextOf(link, values));
  }
  saveLink(link, values) {
    const { links } = this.settings;
    const kind = LINKS[link.kind];
    for (const f of kind.fields) {
      if (f.secret) this.app.secretStorage.setSecret(this.secretId(link, f.id), values[f.id]);
      else link[f.id] = values[f.id];
    }
    if (!links.includes(link)) {
      let { name } = kind;
      for (let n = 2; links.some((l) => l.name === name); n++) name = `${kind.name} ${n}`;
      link.name = name;
      links.push(link);
    }
    this.saveSoon();
    this.tellAll();
  }
  dropLink(link) {
    for (const f of LINKS[link.kind].fields) if (f.secret) this.app.secretStorage.setSecret(this.secretId(link, f.id), "");
    this.settings.links = this.settings.links.filter((l) => l !== link);
    this.saveSoon();
    this.tellAll();
  }
  // Чего не хватает процессу: место в строке есть, а подключения нет.
  missing(proc) {
    return placesOf(proc.text?.steps ?? []).filter((x) => !linkFor(x.place, this.settings.links));
  }

  // ---------- письма ----------
  brings(proc) {
    return !!proc.text?.steps.some((s) => s.letters);
  }
  // Письма превращаются в обычный материал: его видно, его можно принять в примеры.
  async bring(proc) {
    const warn = [];
    const parts = [];
    const got = new Map();
    let from = "";
    for (const s of proc.text.steps.filter((x) => x.letters)) {
      const link = linkFor(s.place, this.settings.links);
      if (!link) throw new Error(`Не подключена почта «${s.place}». Подключите её или вставьте письма сами.`);
      from ||= link.name;
      const ask = { since: Date.now() - s.days * DAY, limit: LETTERS, filter: { from: s.who, subject: s.about } };
      const key = JSON.stringify([link.id, s.days, s.who, s.about]);
      if (!got.has(key)) got.set(key, await LINKS[link.kind].list(this.contextOf(link), ask));
      const { items, more } = got.get(key);
      if (more) warn.push(`Писем больше ${LETTERS}, взяты последние. Сузьте строку: меньше дней или от кого`);
      for (const x of items) for (const b of x.bad ?? []) warn.push(`Письмо «${x.name}»: ${typeof b === "string" ? b : JSON.stringify(b)}`);
      parts.push({ name: s.name, items: s.letters === "встречи" ? ahead(meetings(items)).map((e) => e.text) : items.map((x) => noteOf(x)) });
    }
    if (parts.every((p) => !p.items.length)) throw new Error("Подходящих писем за это время нет.");
    return { warn: [...new Set(warn)], unit: { name: `${from}, ${window.moment().format("DD.MM HH-mm")}`, text: packed(parts) } };
  }

  // ---------- отправка ----------
  // Готовое сообщение ждёт человека, даже если Obsidian закрыли. Без «да» не уходит ничего, в том числе из автоматизации.
  queueOut(run) {
    for (const [i, row] of (run.states.at(-1)?.rows ?? []).entries())
      for (const p of row.posts ?? []) this.settings.out.push({ key: `${run.begun}-${i}-${p.n}`, folder: run.proc.folder, name: run.proc.name, place: p.place, text: p.text, at: Date.now(), doubt: row.errors[0] ?? "" });
    const mine = this.settings.out.filter((x) => x.key.startsWith(`${run.begun}-`)).length;
    if (!mine) return;
    this.saveSoon();
    if (this.doing) new Notice(`«${run.proc.name}»: сообщение готово и ждёт вашего «да».`, 10_000);
  }
  // Что именно уйдёт и куда. Ничего не отправляет.
  previewOut(x) {
    const link = linkFor(x.place, this.settings.links);
    if (!link) return { lack: x.place };
    try {
      const values = this.valuesOf(link);
      return { link, values, message: LINKS[link.kind].prepare({ conn: values, text: x.text, key: x.key, title: link.title || values.chat }) };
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
