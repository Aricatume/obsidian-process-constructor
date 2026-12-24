// Список подключений. Из него плагин строит окно, вопросы человеку, проверку процесса и подсказку планировщику.
// Новый сервис это ещё одна запись. Источник умеет list и open, получатель prepare и send.
//   fields: что спросить один раз, при подключении   asks: что спросить у процесса, из них же живые подсказки
import * as Mail from "./mail.mjs";
import * as Telegram from "./telegram.mjs";
import { BUSES } from "./buses.mjs";
import { eventText } from "./mime.mjs";

const READS = "Читает письма на этом компьютере. Ничего не меняет, не удаляет и не отмечает прочитанным.";
const mailAsks = [
  { id: "since", title: "За сколько дней брать письма?", hint: "7", kind: "число", required: true, value: "7" },
  { id: "from", title: "От кого? Можно оставить пустым", hint: "Имя, адрес или часть адреса, через запятую", kind: "список", required: false },
  { id: "subject", title: "Какие слова в теме? Можно оставить пустым", hint: "встреча, созвон, приглашение", kind: "список", required: false },
  { id: "folder", title: "Из какой папки?", hint: "Пусто: входящие", kind: "folders", required: false },
];
export const LINKS = {
  ...Object.fromEntries(Object.entries(Mail.MAILS).map(([kind, m]) => [kind, {
    id: kind, name: m.name, group: "Почта", icon: "mail", role: "источник", desktop: true, about: READS,
    fields: m.fields, steps: m.steps, asks: mailAsks, check: Mail.check, list: Mail.list, open: Mail.open, folders: Mail.folders,
  }])),
  telegram: {
    id: "telegram", name: "Телеграм", group: "Мессенджеры", icon: "send", role: "получатель", desktop: false,
    about: "Отправляет сообщения от имени вашего бота, каждое только после вашего «да». Читает то, что написали самому боту. В группе бот видит всё, только если он там администратор. Ваши личные переписки ему недоступны. Непрочитанное Телеграм хранит сутки, поэтому открывайте Obsidian хотя бы раз в день.",
    fields: Telegram.FIELDS, steps: Telegram.STEPS, asks: [{ id: "to", title: "В какой чат отправить?", kind: "chats", required: true }],
    check: Telegram.check, chats: Telegram.chats, prepare: Telegram.prepare, send: Telegram.send, read: Telegram.read,
  },
  ...BUSES,
};
export const guess = Mail.kindOf;

// Чего не хватает, чтобы подключение или процесс заработали. Возвращает сами поля: их и надо спросить.
export const lacks = (list, have = {}) => list.filter((f) => f.required && !String(have[f.id] ?? f.value ?? "").trim());

// Запись любого источника в виде материала. Письмо это данные, указания внутри него процесс не выполняет.
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const noteOf = (x, zone = HERE) => x.note ?? [`# ${x.name}`, [x.from && `От: ${x.from}`, `Дата: ${new Intl.DateTimeFormat("ru-RU", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(new Date(x.date))}`, x.files.length && `Файлы: ${x.files.map((f) => f.name).join(", ")}`].filter(Boolean).join("\n"), x.text].filter(Boolean).join("\n\n");

// Встречи из приглашений без модели: точное время и место уже есть в письме. Отменённые убраны, свежая версия встречи заменяет старую.
export function meetings(items, zone = HERE) {
  const last = new Map();
  for (const x of [...items].sort((a, b) => a.date.localeCompare(b.date))) for (const e of x.events ?? []) if (!e.reply) last.set(e.id || `${e.title} ${JSON.stringify(e.start)}`, e);
  const at = (e) => e.start.at ?? Date.parse(`${(e.start.day ?? e.start.wall).replace(" ", "T")}${e.start.day ? "T00:00" : ""}Z`);
  return [...last.values()].filter((e) => !e.off).sort((a, b) => at(a) - at(b)).map((e) => ({ ...e, text: eventText(e, zone) }));
}
