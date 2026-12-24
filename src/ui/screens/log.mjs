import * as T from "../../text.mjs";
import * as Trace from "../../trace.mjs";

export const Log = (Base) => class extends Base {
  // Трассировка: что сделала каждая строка, кто её выполнял и сколько это заняло.
  // steps есть, пока прогон идёт: тогда видно и то, что ещё впереди. fix(место, значение) продолжает прогон с исправленного шага.
  drawLog(el, log, title, { steps, fix } = {}) {
    const box = el.createDiv("pc-log");
    if (title) box.createDiv({ cls: "pc-extra-title", text: title });
    const longest = Math.max(1, ...log.map((x) => x.ms ?? 0));
    const words = (row, text) => T.mark(text).forEach((t) => row.createSpan({ cls: t.cls && `pc-w-${t.cls}`, text: t.cls === "link" ? t.text.replace(/^\[\[(?:.*\|)?|\]\]$/g, "") : t.text }));
    log.forEach((x, at) => {
      const now = x.ms === null;
      const row = box.createDiv({ cls: "pc-log-row", attr: { "data-bad": String(!!x.bad), "data-now": String(now), ...(x.rung !== null && { "data-rung": String(x.rung ?? 0) }) } });
      const line = row.createDiv("pc-log-line");
      words(line.createDiv("pc-log-text"), `${x.n}. ${x.text}`);
      if (x.round) line.createSpan({ cls: "pc-tag", text: x.round });
      const calls = x.calls ?? [];
      const said = [now ? "идёт" : Trace.time(x.ms ?? 0), calls.length > 1 ? `вызовов: ${calls.length}` : ""].filter(Boolean).join(" · ");
      line.createDiv({ cls: "pc-log-time", text: said, attr: now ? { "data-begun": String(x.begun) } : {} });
      row.createDiv("pc-time").createDiv().style.width = now ? "100%" : `${Math.max(1, (100 * (x.ms ?? 0)) / longest)}%`;
      if (now && x.going) row.createDiv({ cls: "pc-note-line", text: x.going });
      if (x.note) row.createDiv({ cls: "pc-note-line", text: x.note });
      const value = row.createDiv({ cls: "pc-said", text: x.fixed ? `исправлено вами: ${x.said}` : x.said });
      value.onclick = () => value.toggleClass("is-open", true);
      const links = row.createDiv("pc-links pc-log-links");
      if (!now && calls.length) {
        let open = null;
        const a = links.createEl("a", { text: "Что видела модель" });
        a.onclick = () => {
          if (open) return void (open = open.remove());
          open = row.createDiv("pc-calls");
          calls.forEach((c) => {
            open.createDiv({ cls: "pc-extra-title", text: `${c.role}, ${Trace.time(c.ms)}${c.tries > 1 ? `, со второй попытки` : ""}` });
            open.createEl("pre", { text: `${c.spec}\n\n${c.input}` });
            open.createEl("pre", { text: c.answer ? Object.entries(c.answer).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n") : c.errors.join("\n") });
          });
        };
      }
      const s = T.parseText(x.text)[0];
      if (fix && x.more) links.createEl("a", { text: x.more }).onclick = () => fix(at, "", true);
      if (fix && s.name && (s.slides || ["напиши", "достань", "найди", "посчитай", "вызови"].includes(s.op)))
        links.createEl("a", { text: "Исправить и продолжить" }).onclick = () => {
          value.empty();
          links.empty();
          const area = value.createEl("textarea", { attr: { "aria-label": `Правильный ответ шага ${x.n}`, rows: "4" } });
          area.value = x.bad ? "" : x.full ?? x.said;
          area.rows = Math.min(18, Math.max(4, area.value.split("\n").length));
          const go = value.createDiv("pc-actions").createEl("button", { cls: "mod-cta", text: "Продолжить отсюда" });
          go.onclick = () => area.value.trim() && fix(at, area.value);
          area.focus();
        };
    });
    const last = log.at(-1)?.n ?? 0;
    steps?.slice(last).forEach((s) => {
      const row = box.createDiv({ cls: "pc-log-row is-ahead" });
      words(row, `${s.n}. ${s.raw}`);
    });
  }
};
