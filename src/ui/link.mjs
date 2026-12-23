import { Menu, Modal, Notice, Platform, Setting, setIcon } from "obsidian";
import { LINKS } from "../links.mjs";
import { linkFor } from "../reach.mjs";

// Окно одного подключения. Шаги, поля и проверка описаны в links.mjs, здесь только их вид.
export class LinkWindow extends Modal {
  constructor(app, plugin, link, done = () => {}) {
    super(app);
    Object.assign(this, { plugin, link, done, kind: LINKS[link.kind], values: plugin.valuesOf(link) });
  }
  onOpen() {
    const { contentEl: el, kind, values, plugin, link } = this;
    this.setTitle(`Подключить: ${kind.name}`);
    this.modalEl.addClass("pc-link");
    el.createEl("p", { cls: "pc-group-about", text: kind.about });
    const ol = el.createEl("ol", { cls: "pc-link-steps" });
    for (const s of kind.steps) {
      const li = ol.createEl("li", { text: s.say });
      if (s.link) li.createEl("a", { cls: "pc-link-open", text: "Открыть", href: s.link });
    }
    const say = createDiv({ cls: "pc-link-say", attr: { role: "status" } });
    const tell = (text, state) => {
      say.setText(text);
      say.dataset.state = state;
    };
    for (const f of kind.fields) {
      const row = new Setting(el).setName(f.title).setDesc(f.hint ?? "");
      let input;
      row.addText((t) => {
        input = t;
        t.setValue(String(values[f.id] ?? "")).onChange((v) => (values[f.id] = v.trim()));
        t.inputEl.setAttribute("aria-label", f.title);
        if (f.secret) t.inputEl.type = "password";
      });
      if (f.find) row.addButton((b) => b.setButtonText("Найти чат").onClick(async (e) => {
        b.setDisabled(true);
        try {
          const list = await kind[f.find](plugin.contextOf(link, values));
          if (!list.length) tell("Боту пока никто не писал. Напишите ему любое слово и нажмите ещё раз.", "bad");
          else if (list.length === 1) choose(list[0]);
          else {
            const menu = new Menu();
            list.forEach((c) => menu.addItem((m) => m.setTitle(`${c.title}, ${c.kind}`).onClick(() => choose(c))));
            menu.showAtMouseEvent(e);
          }
        } catch (err) {
          tell(err.message, "bad");
        }
        b.setDisabled(false);
      }));
      const choose = (c) => {
        values[f.id] = c.id;
        input.setValue(c.id);
        tell(`Отправлять буду сюда: ${c.title}.`, "ok");
      };
    }
    el.append(say);
    const go = new Setting(el);
    if (plugin.settings.links.includes(link)) go.addButton((b) => b.setButtonText("Отключить").onClick(() => {
      plugin.dropLink(link);
      this.close();
    }));
    go.addButton((b) => b.setButtonText("Проверить и сохранить").setCta().onClick(async () => {
      b.setDisabled(true);
      tell("Проверяю связь…", "");
      const res = await Promise.resolve().then(() => plugin.checkLink(link, values)).catch((e) => ({ ok: false, say: e.message }));
      b.setDisabled(false);
      if (!res.ok) return tell(res.say, "bad");
      if (res.title) link.title = res.title;
      plugin.saveLink(link, values);
      new Notice(`${link.name}: ${res.say}`);
      this.close();
      this.done(link);
    }));
    el.createEl("p", { cls: "pc-group-about", text: "Пароль и токен хранит секретное хранилище Obsidian. В заметки, настройки плагина и к модели они не попадают." });
  }
  onClose() {
    this.contentEl.empty();
  }
}

export function linkMenu(e, plugin, role, done) {
  const menu = new Menu();
  const all = Object.values(LINKS).filter((k) => (!role || k.role === role) && (!k.desktop || Platform.isDesktopApp));
  if (!all.length) return new Notice("Почту плагин читает только на компьютере.");
  const open = (k) => new LinkWindow(plugin.app, plugin, { id: Date.now().toString(36), kind: k.id }, done).open();
  if (all.length === 1) return open(all[0]);
  all.forEach((k) => menu.addItem((m) => m.setTitle(k.name).setIcon(k.icon).onClick(() => open(k))));
  menu.showAtMouseEvent(e);
}

// «Процессу нужна почта»: одна строка и одна кнопка на каждое, чего не хватает.
export function drawMissing(el, plugin, missing, done) {
  for (const x of missing) {
    const box = el.createDiv("pc-need");
    setIcon(box.createSpan("pc-group-icon"), x.role === "источник" ? "mail" : "send");
    box.createSpan({ text: x.role === "источник" ? "Чтобы брать письма самому, процессу нужна почта. Или вставьте письма ниже." : "Чтобы отправлять сообщения, нужен ваш бот в Телеграме." });
    box.createEl("button", { text: "Подключить" }).onclick = (e) => linkMenu(e, plugin, x.role, done);
  }
}

// Сообщения, которые ждут «да». Видно ровно то, что уйдёт, и куда.
export function drawOut(el, plugin, list) {
  for (const x of list) {
    const box = el.createDiv("pc-out");
    const top = box.createDiv("pc-out-top");
    setIcon(top.createSpan("pc-group-icon"), "send");
    const title = top.createSpan({ cls: "pc-group-name" });
    top.createSpan({ cls: "pc-group-about", text: `${x.name}, ${window.moment(x.at).format("DD.MM HH:mm")}` });
    if (x.doubt) box.createDiv({ cls: "pc-group-about", text: `Процесс сам в ответе не уверен: ${x.doubt}`, attr: { "data-bad": "true" } });
    const text = box.createEl("textarea", { attr: { rows: Math.min(12, x.text.split("\n").length + 1), "aria-label": "Текст сообщения" } });
    text.value = x.text;
    const say = box.createDiv({ cls: "pc-link-say", attr: { role: "status" } });
    const row = box.createDiv("pc-actions");
    const draw = () => {
      const p = plugin.previewOut(x);
      title.setText(p.message?.say ?? (p.lack ? `Сообщение для «${p.lack}» готово` : "Сообщение готово"));
      say.setText(p.problem ?? "");
      say.dataset.state = p.problem ? "bad" : "";
      row.empty();
      const was = plugin.settings.sent[x.key];
      const lost = was?.state === "идёт"; // связь оборвалась на полпути, решает человек
      text.disabled = lost || was?.parts > 0; // часть уже дошла, остальное должно быть тем же текстом
      const send = async (again) => {
        row.querySelectorAll("button").forEach((b) => (b.disabled = true));
        try {
          const res = await plugin.sendOut(x, again);
          new Notice(res.say);
        } catch (e) {
          draw();
          say.setText(e.message);
          say.dataset.state = "bad";
        }
      };
      if (p.lack) row.createEl("button", { cls: "mod-cta", text: "Подключить" }).onclick = (e) => linkMenu(e, plugin, "получатель", () => plugin.tellAll());
      else if (lost) {
        say.setText("Связь оборвалась во время отправки. Посмотрите в Телеграме, пришло ли сообщение.");
        say.dataset.state = "bad";
        row.createEl("button", { text: "Пришло" }).onclick = () => plugin.journal().set(x.key, { ...was, state: "ушло" }).then(() => plugin.dropOut(x));
        row.createEl("button", { cls: "mod-cta", text: "Не пришло, отправить" }).onclick = () => send(true);
      } else row.createEl("button", { cls: "mod-cta", text: "Да, отправить", attr: p.message ? {} : { disabled: "true" } }).onclick = () => send(false);
      row.createEl("button", { text: "Не надо" }).onclick = () => plugin.dropOut(x);
    };
    text.oninput = () => {
      x.text = text.value;
      plugin.saveSoon();
      draw();
    };
    draw();
  }
}

export const linkName = (plugin, place) => linkFor(place, plugin.settings.links)?.name ?? null;
