import { Platform, PluginSettingTab, Setting, debounce } from "obsidian";
import { KINDS, isLocal, normalizeUrl } from "../llm.mjs";
import * as Trace from "../trace.mjs";
import { FEW, connectionMenu, pickModel } from "./windows.mjs";

// Один и тот же блок стоит и в настройках Obsidian, и внутри конструктора.
export function renderConnection(el, plugin) {
  const recheck = debounce(() => plugin.check(), 700, true);
  const save = () => {
    plugin.saveSoon();
    recheck();
  };
  const draw = () => {
    el.empty();
    const s = plugin.settings;
    const c = plugin.active;
    const kind = KINDS[c.kind];
    // другое подключение: старый список моделей к нему не относится
    const again = () => {
      plugin.saveSoon();
      plugin.check(true);
      draw();
    };
    const where = new Setting(el).setName("Где работает модель").setDesc(kind.about ?? "");
    where.addDropdown((d) => {
      s.conns.forEach((x) => d.addOption(x.id, x.name));
      d.setValue(c.id).onChange((v) => {
        s.active = v;
        again();
      });
    });
    where.addButton((b) => b.setButtonText("Добавить").onClick((e) => connectionMenu(e, (id) => {
      plugin.addConnection(id);
      again();
    })));
    if (s.conns.length > 1)
      where.addExtraButton((b) => b.setIcon("trash-2").setTooltip("Убрать подключение").onClick(() => {
        plugin.setKey(c, "");
        s.conns = s.conns.filter((x) => x !== c);
        s.active = s.conns[0].id;
        again();
      }));
    const local = () => isLocal(normalizeUrl(c.url, c.kind));
    if (kind.cloud) new Setting(el).setName("Тексты уходят из компьютера").setDesc(`На ${new URL(kind.url).hostname}. Перед первой отправкой спрошу.`);
    else {
      const address = new Setting(el).setName("Адрес");
      const describe = () => address.setDesc(local() ? "Этот компьютер. Тексты никуда не уходят." : "Другой компьютер. Тексты будут уходить на этот адрес.");
      address.addText((t) => t.setPlaceholder(kind.url).setValue(c.url).onChange((v) => {
        c.url = v;
        describe();
        save();
      }));
      describe();
    }
    if (kind.start && local() && Platform.isDesktopApp) {
      const mine = plugin.server?.id === c.id;
      new Setting(el)
        .setName("Запуск")
        .setDesc(mine ? "Работает. Остановится вместе с Obsidian." : "Команда, которая включает сервер. Можно поправить.")
        .addText((t) => {
          t.inputEl.addClass("pc-command");
          t.setValue(c.start || kind.start).onChange((v) => {
            c.start = v.trim();
            plugin.saveSoon();
          });
        })
        .addButton((b) => b.setButtonText(mine ? "Остановить" : "Включить").onClick(() => {
          if (mine) plugin.stopServer();
          else plugin.startServer(c);
          again();
        }));
    }
    if (kind.cloud || c.kind !== "ollama")
      new Setting(el)
        .setName("Ключ доступа")
        .setDesc(kind.cloud ? "Хранится в секретах Obsidian, не в заметках и не в настройках плагина." : "Нужен только для сервера с защитой.")
        .addText((t) => {
          t.inputEl.type = "password";
          t.setPlaceholder(kind.cloud ? "Вставьте ключ" : "Необязательно").setValue(plugin.keyOf(c)).onChange((v) => {
            plugin.setKey(c, v);
            recheck();
          });
        });
    const model = new Setting(el).setName("Модель");
    const fill = () => {
      model.clear();
      const { state, detail, models } = plugin.status;
      model.setDesc(state === "error" ? detail : state === "busy" ? "Проверяю связь…" : "Связь есть.");
      model.settingEl.toggleClass("pc-problem", state === "error");
      const choose = (v) => {
        c.model = v;
        plugin.saveSoon();
        plugin.check();
      };
      if (models.length > FEW) model.addButton((b) => b.setButtonText(c.model || "Выбрать").onClick(() => pickModel(plugin.app, models, choose)));
      else if (models.length)
        model.addDropdown((d) => {
          if (!c.model) d.addOption("", "Выберите");
          models.forEach((m) => d.addOption(m, m));
          d.setValue(c.model).onChange(choose);
        });
      model.addButton((b) => b.setButtonText("Проверить связь").setDisabled(state === "busy").onClick(() => plugin.check()));
    };
    if (el.pcFill) plugin.listeners.delete(el.pcFill);
    el.pcFill = fill;
    plugin.listeners.add(fill);
    fill();
  };
  draw();
  return () => plugin.listeners.delete(el.pcFill);
}

export class ConstructorSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.stop?.();
    this.containerEl.empty();
    this.stop = renderConnection(this.containerEl.createDiv(), this.plugin);
    new Setting(this.containerEl)
      .setName("Где лежит библиотека")
      .setDesc("Папка, внутри которой плагин держит процессы, инструкции, навыки и помощников: процесс-кит, спек-кит, скиллс-кит и агент-кит. Пусто: в корне хранилища.")
      .addText((t) =>
        t.setPlaceholder("Корень хранилища").setValue(this.plugin.settings.home).onChange((v) => {
          this.plugin.settings.home = v.trim().replace(/^\/+|\/+$/g, "");
          this.plugin.tidyTree();
          this.plugin.saveSoon();
        }),
      );
    new Setting(this.containerEl)
      .setName("Прятать служебные папки")
      .setDesc("В дереве остаются только ваши процессы. Помощники, карточки, оригиналы и записи для обучения лежат на месте и открываются из вкладки «Библиотека».")
      .addToggle((t) => t.setValue(this.plugin.settings.tidy).onChange((v) => {
        this.plugin.settings.tidy = v;
        this.plugin.tidyTree();
        this.plugin.saveSoon();
      }));
    new Setting(this.containerEl)
      .setName("Копить записи для обучения")
      .setDesc("Вопросы и ответы каждого помощника вместе с вашими текстами пишутся в папку «датасет». Понадобятся, если решите дообучить свою модель. Ответы облачных моделей помечены именем подключения: правила сервиса могут запрещать на них учить.")
      .addToggle((t) => t.setValue(this.plugin.settings.dataset).onChange((v) => {
        this.plugin.settings.dataset = v;
        this.plugin.saveSoon();
      }));
    new Setting(this.containerEl)
      .setName("Хранить ход работы")
      .setDesc("Каждый запуск оставляет заметку в папке «трассировка» внутри процесса: что делал каждый шаг, сколько это заняло и что видела модель. Старые заметки уходят в корзину сами.")
      .addDropdown((d) => d.addOptions({ 7: Trace.KEEP[7], 30: Trace.KEEP[30], all: Trace.KEEP.all, 0: Trace.KEEP[0] }).setValue(this.plugin.settings.trace).onChange((v) => {
        this.plugin.settings.trace = v;
        this.plugin.saveSoon();
      }));
  }

  hide() {
    this.stop?.();
  }
}
