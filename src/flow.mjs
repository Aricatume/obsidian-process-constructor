// Общее для всех подключений с событиями: ошибки человеческими словами, защита от повторов на входе и на выходе.
import { decode, encode, parseRecords, parseSchema, readJson, render, tooBig } from "./events.mjs";

export class FlowError extends Error {
  constructor(say, code, more = {}) {
    super(say);
    Object.assign(this, { code, ...more }); // адрес | вход | сертификат | связь | ответ | занято | схема | текст | подождать | неизвестно | повтор
  }
}
const NET = [
  [/ENOTFOUND|EAI_AGAIN/, "адрес", (h) => `Сервер «${h}» не найден. Проверьте адрес, интернет и VPN.`],
  [/ECONNREFUSED/, "адрес", (h) => `«${h}» не принимает подключение. Проверьте адрес и порт.`],
  [/WRONG_VERSION|EPROTO|packet length|SSL routines/i, "адрес", (h) => `«${h}» отвечает без шифрования. Проверьте порт и настройку защиты.`],
  [/CERT|certificate|self.signed|ALTNAME/i, "сертификат", (h) => `Не получилось убедиться, что «${h}» настоящий: его сертификат неизвестен компьютеру. Пароль не отправлен. На рабочем сервере с этим поможет администратор.`],
];
export function netError(e, host) {
  if (e instanceof FlowError) return e;
  const text = `${e?.code ?? ""} ${e?.message ?? ""}`;
  const [, code, say] = NET.find(([re]) => re.test(text)) ?? [, "связь", (h) => `Не получилось связаться с «${h}». Проверьте интернет и VPN.`];
  return new FlowError(say(host), code);
}

// Свой компьютер или своя сеть. Нужен только для предупреждения о пароле без шифрования.
export const near = (host) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)|\.(local|lan|internal)$/i.test(host) || !/[.:]/.test(host);

export function schemaOf(conn) {
  const s = parseSchema(conn.schema);
  if (s.errors.length) throw new FlowError(`Схема события: ${s.errors[0]}`, "схема");
  return s;
}

// Отпечаток: одинаковые данные дают одну строку
export function seal(x) {
  let a = 5381, b = 52711;
  const s = JSON.stringify(x);
  for (let i = 0; i < s.length; i++) {
    a = (Math.imul(a, 33) ^ s.charCodeAt(i)) >>> 0;
    b = (Math.imul(b, 31) + s.charCodeAt(i)) >>> 0;
  }
  return `${a.toString(36)}-${b.toString(36)}`;
}

// ---------- вход ----------
// raws: [{ text | event, id?, again?, date?, from? }]
//   id     точное место события, если его знает сама шина (Kafka)
//   again  шина говорит, что уже отдавала это событие
// Повтор это тот же ключ с теми же значениями. Тот же заказ с новым статусом это новое событие.
const SEEN = 2000;
export function sift(schema, raws, { state, zone, limit = Infinity, always = false, now = Date.now() }) {
  const seen = new Set(state?.seen ?? []);
  const here = [];
  const items = [], broken = [];
  const key = schema.fields.find((f) => f.key);
  const time = schema.fields.find((f) => f.kind === "время" && !f.list);
  let skipped = 0, repeats = 0, more = false, used = 0;
  for (const [i, r] of raws.entries()) {
    if (items.length + broken.length >= limit) {
      more = true;
      break;
    }
    used = i + 1;
    let event = r.event, why = r.bad;
    if (!why && event === undefined) {
      try {
        if (tooBig(r.text)) why = "событие больше миллиона знаков";
        else event = readJson(r.text);
      } catch {
        why = "это не JSON";
      }
    }
    const got = why ? { bad: [why], values: {} } : decode(schema, event, zone);
    if (got.skip) {
      skipped++;
      continue;
    }
    const token = got.bad.length ? seal(["bad", r.text ?? JSON.stringify(event), r.id ?? ""]) : seal([key ? "" : r.id ?? "", got.values]);
    here.push(token);
    // Без ключа и без места в шине два одинаковых события могут быть настоящими. Верим только слову шины «уже отдавала».
    if ((key || r.id || r.again || !always) && seen.has(token)) {
      repeats++;
      continue;
    }
    seen.add(token);
    const id = r.id ?? (key || !always ? token : `${token}.${now.toString(36)}.${i}`);
    if (got.bad.length) {
      broken.push({ id, why: got.bad.join("; "), raw: String(r.text ?? JSON.stringify(event)).slice(0, 4000) });
      continue;
    }
    const text = render(schema, got.values);
    items.push({ id, key: token, name: key ? `Событие ${got.values[key.name]}` : "Событие", date: new Date(r.date ?? now).toISOString(), from: r.from ?? "", type: "событие", text, note: text, files: [], values: got.values, order: time && got.values[time.name] });
  }
  if (time && items.every((x) => x.order)) items.sort((a, b) => sortable(a.order).localeCompare(sortable(b.order)));
  for (const x of items) delete x.order;
  // То, что пришло сейчас, помним всегда: иначе длинный ответ API вытеснит сам себя
  const now_ = new Set(here);
  const old = [...seen].filter((t) => !now_.has(t));
  return { items, broken, skipped, repeats, more, used, seen: [...old.slice(-Math.max(0, SEEN - now_.size)), ...now_] };
}
const sortable = (s) => `${s.slice(6, 10)}${s.slice(3, 5)}${s.slice(0, 2)}${s.slice(10)}`;

// ---------- выход ----------
const EVENTS = 50;
// key один на одно намерение отправить. where: что именно и куда, входит в отпечаток.
export function pack({ conn, text, key, title, zone, kind, where }) {
  if (!key) throw new FlowError("Нет ключа от повторной отправки.", "повтор");
  const schema = schemaOf(conn);
  const { records, bad } = parseRecords(schema, text);
  if (bad.length) throw new FlowError(bad.slice(0, 3).join(". "), "текст");
  if (records.length > EVENTS) throw new FlowError(`Событий вышло ${records.length}, а больше ${EVENTS} за раз не отправляю.`, "текст");
  const id = schema.fields.find((f) => f.key);
  const parts = records.map((r, i) => {
    const e = encode(schema, r, zone);
    if (e.bad.length) throw new FlowError(`${records.length > 1 ? `Событие ${i + 1}. ` : ""}${e.bad.slice(0, 3).join("; ")}`, "текст");
    return { text: e.text, key: id ? String(r[id.name]).trim() : "" };
  });
  const name = title || where.join(", ");
  const p = { kind, key: String(key), where, title: name, parts, say: `Отправить ${parts.length > 1 ? `событий: ${parts.length}` : "событие"} в «${name}»?` };
  return Object.freeze({ ...p, print: seal([p.key, p.where, p.parts]) });
}

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const busy = new Set();
// Правила те же, что у Телеграма: перед каждой частью ставим «идёт», после обрыва сами не повторяем.
// push(часть, номер, отпечаток) бросает FlowError. Код «неизвестно» значит, что событие могло дойти.
export async function sendOnce(ctx, p, { sent, again = false } = {}, where, push) {
  if (!sent?.get || !sent?.set) throw new FlowError("Нет журнала отправок.", "повтор");
  if (!p?.key || p.print !== seal([p.key, p.where, p.parts]) || seal(p.where) !== seal(where)) throw new FlowError("Событие или адрес изменились после показа. Посмотрите ещё раз.", "повтор");
  if (busy.has(p.key)) throw new FlowError("Это событие уже отправляется.", "повтор");
  busy.add(p.key);
  try {
    const was = await sent.get(p.key);
    if (was && was.print !== p.print) throw new FlowError("С этим ключом уже отправляли другое событие. Нужна новая отправка.", "повтор");
    if (was?.state === "ушло") return { ok: true, repeat: true, say: "Это событие уже отправлено, второй раз не отправляю." };
    if (was?.state === "идёт" && !again) throw new FlowError("В прошлый раз связь пропала во время отправки, и неизвестно, дошло ли событие. Проверьте на той стороне. Если его там нет, отправьте ещё раз.", "неизвестно");
    let done = was?.parts ?? 0;
    const note = (state) => sent.set(p.key, { state, parts: done, print: p.print });
    for (; done < p.parts.length; done++) {
      await note("идёт");
      for (let n = 0; ; n++) {
        try {
          await push(p.parts[done], done, `${seal(p.key)}-${done}`);
          break;
        } catch (e) {
          if (e.code === "подождать" && e.after <= 60 && n < 3) {
            await (ctx.pause ?? pause)(e.after * 1000);
            continue;
          }
          const many = p.parts.length > 1;
          if (!(e instanceof FlowError) || e.code === "неизвестно") throw new FlowError(`${e instanceof FlowError ? e.message : "Связь оборвалась."} Неизвестно, дошло ли событие${many ? ` ${done + 1} из ${p.parts.length}` : ""}: проверьте на той стороне, прежде чем отправлять ещё раз.`, "неизвестно");
          await note("не ушло");
          throw done ? new FlowError(`${e.message} Дошло событий: ${done} из ${p.parts.length}, при повторе отправлю остальные.`, e.code) : e;
        }
      }
    }
    await note("ушло");
    return { ok: true, say: `Отправлено: ${p.title}${p.parts.length > 1 ? `, событий: ${p.parts.length}` : ""}.` };
  } finally {
    busy.delete(p.key);
  }
}

// Кнопка «Проверить» никогда не бросает ошибку: она всегда отвечает словами.
export const checked = (f) => async (ctx) => {
  try {
    return { ok: true, ...(await f(ctx)) };
  } catch (e) {
    return { ok: false, say: e instanceof FlowError ? e.message : `Не получилось проверить: ${e.message}`, code: e.code };
  }
};
