// Записи для списка LINKS. Каждое подключение человек создаёт сам и называет как хочет: «Заказы», «Склад», «Заявки».
// Источник умеет take и samples, получатель prepare и send, все умеют check. Вид тот же, что у почты и Телеграма.
import * as Api from "./api.mjs";
import * as Kafka from "./kafka.mjs";
import * as Rabbit from "./rabbit.mjs";
import { seal } from "./flow.mjs";
import { HANDS } from "./auto.mjs";

const full = (list) => list.map((f) => ({ hint: "", secret: false, ...f }));
const TAKE = "Берёт события и ничего не меняет на сервере.";
const YES = "Отправляет события, каждое только после вашего «да».";
const make = (id, name, icon, M, about) => ({
  [`${id}-in`]: { id: `${id}-in`, name: `${name}: брать события`, group: "События", icon, role: "источник", events: true, desktop: true, about, fields: full(M.IN), steps: M.STEPS_IN, asks: [], check: M.checkIn, take: M.take, samples: M.samples },
  [`${id}-out`]: { id: `${id}-out`, name: `${name}: отправлять события`, group: "События", icon, role: "получатель", events: true, desktop: true, about: YES, fields: full(M.OUT), steps: M.STEPS_OUT, asks: [], check: M.checkOut, prepare: M.prepare, send: M.send },
});
export const BUSES = {
  ...make("api", "API", "plug", Api, TAKE),
  ...make("kafka", "Kafka", "radio-tower", Kafka, `${TAKE} Другим читателям не мешает.`),
  ...make("rabbit", "RabbitMQ", "rabbit", Rabbit, "Забирает события из вашей отдельной очереди. Прочитанное из очереди исчезает, поэтому сначала сохраняется у вас."),
};

// Круг: процесс берёт события там же, куда их отправляет. Такой запустит сам себя без конца.
const spot = (link, values) => {
  const v = (k) => String(values[k] ?? "").trim().toLowerCase();
  const kind = link.kind.split("-")[0];
  if (kind === "kafka") return `kafka ${v("topic")}`;
  if (kind === "rabbit") return `rabbit ${v("host")} ${link.kind.endsWith("in") ? v("queue") : v("exchange") ? "" : v("route")}`;
  return `api ${v("url").split("?")[0].replace(/\/+$/, "")}`;
};
export const circle = (from, to) => spot(from.link, from.values) === spot(to.link, to.values);

// Каждое событие становится заметкой в папке, дальше его берёт обычная автоматизация «появится файл в папке».
// Имя зависит только от события: принесли второй раз, файл уже есть, и второго не будет.
const nameOf = (s) => s.replace(/[\\/:*?"<>|#^[\]\n]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 60);
export function notesOf(out, folder) {
  return Object.fromEntries([
    ...out.items.map((x) => [`${folder}/${nameOf(x.name)} ${seal(x.id)}.md`, `${x.note}\n`]),
    ...out.broken.map((x) => [`${folder}/${HANDS}/Событие ${seal(x.id)}.md`, `> [!warning] Событие не подходит к схеме\n> ${x.why.replace(/\s+/g, " ")}\n\n${x.raw.split("\n").map((l) => `    ${l}`).join("\n")}\n`]),
  ]);
}
