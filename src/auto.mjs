// Автоматизация: «когда» + «процесс» + «к чему» + «куда положить». Здесь только правила, без Obsidian.
// Новый вид запуска это ещё одна запись в WHEN: очередь, замок, журнал и защита от кругов общие для всех.
export const DAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
export const TAKE = {
  new: { name: "новым файлам в папке", folder: true },
  note: { name: "одной и той же заметке" },
  open: { name: "открытой заметке или выделенному" },
  self: { name: "тому, что возьмёт сам" },
};
// due(a, now) отвечает, пора ли. takes: к чему такой запуск умеет применяться.
export const WHEN = {
  file: { name: "появится файл в папке", icon: "file-plus-2", takes: ["new"], due: () => true },
  time: { name: "настанет время", icon: "clock", takes: ["new", "note", "self"], due: (a, now) => lastMoment(a, now) > (a.last ?? now) },
  hour: { name: "пройдёт час", icon: "timer", takes: ["new", "note", "self"], due: (a, now) => now - (a.last ?? now) >= 3_600_000 },
  button: { name: "я нажму кнопку", icon: "mouse-pointer-click", takes: ["open", "new", "note", "self"], due: () => false },
};
const RETRY = 5 * 60_000;
const FAILS = 4;
const KEEP = 60;

// Последний момент расписания, который уже наступил. Поэтому пропущенное догоняется один раз, а не за каждый день.
export function lastMoment(a, now) {
  const [h, m] = a.time.split(":").map(Number);
  for (let back = 0; back < 8; back++) {
    const d = new Date(now);
    d.setDate(d.getDate() - back);
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= now && (!a.days.length || a.days.includes(d.getDay()))) return d.getTime();
  }
  return 0;
}
export function nextMoment(a, now) {
  const [h, m] = a.time.split(":").map(Number);
  for (let on = 0; on < 8; on++) {
    const d = new Date(now);
    d.setDate(d.getDate() + on);
    d.setHours(h, m, 0, 0);
    if (d.getTime() > now && (!a.days.length || a.days.includes(d.getDay()))) return d.getTime();
  }
  return 0;
}

const inside = (path, dir) => path === dir || path.startsWith(`${dir}/`);
export const inFolder = (path, dir) => dir === "" || inside(path, dir);

// closed: папки самого плагина. Из них нельзя брать новое и в них нельзя класть.
export function problems(a, all, closed) {
  const out = [];
  if (!a.process) out.push("Выберите процесс");
  if (!WHEN[a.when].takes.includes(a.take)) out.push("Такой запуск не умеет брать то, что выбрано");
  if (a.when === "time" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time)) out.push("Впишите время вида 09:00");
  if (a.take === "note" && !a.path) out.push("Выберите заметку");
  if (a.take === "new") {
    if (!a.path) out.push("Выберите папку, откуда брать файлы");
    else if (closed.some((c) => inside(a.path, c) || inside(c, a.path))) out.push(`В «${a.path}» пишет сам плагин. Выберите другую папку, иначе он будет обрабатывать свои же ответы`);
  }
  if (a.to && closed.some((c) => inside(a.to, c))) out.push(`«${a.to}» занята плагином, ответы туда класть нельзя`);
  if (!out.length && loops(a, all)) out.push("Получается круг: ответы попадут туда, откуда снова берётся работа");
  return out;
}

// Папка с ответами кормит другую автоматизацию, та следующую. Если путь вернулся к началу, это круг.
function loops(a, all) {
  if (!a.to) return false;
  const others = all.filter((x) => x.id !== a.id && x.on && x.take === "new");
  // то, что автоматизация сама кладёт внутрь своей папки, она не берёт
  const feeds = (to, x) => x.take === "new" && inside(to, x.path) && !(x.to && x.to !== x.path && inside(to, x.to));
  const seen = new Set();
  const walk = (x) => {
    if (!x.to) return false;
    if (feeds(x.to, a)) return true;
    return others.some((y) => !seen.has(y.id) && feeds(x.to, y) && (seen.add(y.id), walk(y)));
  };
  return walk(a);
}

// Сюда ложится ответ, которому нельзя верить на слово. Другие автоматизации отсюда не берут.
export const HANDS = "Проверить руками";
const QUIET = 60_000;
const byHand = (path) => path.split("/").includes(HANDS);

// files: [{ path, size, time }]. Новое это то, чего нет в журнале, и то, что с тех пор переписали. Файл берём, когда он перестал расти.
export function fresh(a, files, sizes, now = Date.now()) {
  const mine = files.filter((f) => inFolder(f.path, a.path) && !(a.to && inside(f.path, a.to)) && !byHand(f.path));
  const have = new Set(mine.map((f) => f.path));
  a.seen = a.seen.filter((p) => have.has(p)); // удалённый и положенный заново файл снова новый
  a.marks = Object.fromEntries(Object.entries(a.marks ?? {}).filter(([p]) => have.has(p)));
  return mine.filter((f) => f.size > 0 && sizes.get(f.path) === f.size && isNew(a, f, now)).map((f) => f.path);
}
// Переписанный файл ждёт минуту тишины: возможно, человек ещё печатает.
export function isNew(a, f, now = Date.now()) {
  if (!a.seen.includes(f.path)) return true;
  const m = a.marks?.[f.path];
  return !!m && f.time > m.time && now - f.time > QUIET;
}
// Время у файла меняется и от синхронизации. Заново делаем, только если изменился сам текст.
export function sameAsDone(a, f, hash) {
  const m = a.seen.includes(f.path) && a.marks?.[f.path];
  if (!m || m.hash !== hash) return false;
  m.time = f.time;
  return true;
}

export const waiting = (a, now) => (a.wait ?? 0) > now;

// ok: сделано. doubt: сделано, но ответ надо проверить человеку. mark: каким файл был, когда его взяли.
export function settle(a, { ok, doubt = false, path, text, file, now, mark }) {
  a.log = [{ at: now, ok, ...(doubt ? { doubt } : {}), what: path ?? "", text: text ?? "", file: file ?? "" }, ...(a.log ?? [])].slice(0, KEEP);
  if (ok) {
    if (path && a.take === "new") {
      if (!a.seen.includes(path)) a.seen.push(path);
      if (mark) (a.marks ??= {})[path] = mark;
    }
    a.fails = a.wait = 0;
    return;
  }
  a.fails = (a.fails ?? 0) + 1;
  a.wait = now + RETRY * 2 ** (a.fails - 1);
  if (a.fails >= FAILS) {
    a.on = "";
    a.off = `Выключил после ${FAILS} неудач подряд: ${text}`;
  }
}
