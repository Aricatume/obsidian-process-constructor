import { Notice, requestUrl } from "obsidian";
import { askOf } from "../../ask.mjs";
import { withTimeout } from "../common.mjs";
import * as C from "../../contract.mjs";
import * as K from "../../core.mjs";
import * as F from "../../fields.mjs";
import * as Kits from "../../kits.mjs";
import { OFFICE } from "../../office.mjs";
import * as L from "../../library.mjs";
import * as R from "../../run.mjs";

export const Runs = (Base) => class extends Base {
  // Прогон живёт в плагине: вкладку можно закрыть, он продолжится.
  async startRun(proc, mode, docs = [], limit, texts = []) {
    if (this.run?.active) return;
    let conn = this.active;
    const begun = Date.now();
    const started = window.moment().format("YYYY-MM-DD HH-mm");
    const tick = () => this.listeners.forEach((f) => f());
    const run = (this.run = { proc, mode, limit, docs, active: true, stop: false, rows: [], states: [], done: 0, total: 0, begun, started, model: conn.model, repeats: mode === "examples" ? proc.repeats : 1, problem: null, file: null });
    const call = (seed, cell) => async (p, job) => {
      const res = await withTimeout(R.once(requestUrl, conn, p, job, seed), 600_000);
      if (cell) Object.assign(cell, { tokens: Math.max(cell.tokens, res.tokens), tries: Math.max(cell.tries, res.tries) });
      run.done += mode === "docs" ? 1 : 0;
      return res;
    };
    const stopped = () => run.stop;
    try {
      conn = await this.agents();
      run.model = this.modelOf(conn);
      if (mode === "examples") run.spec = await this.app.vault.read(proc.specFile);
      if (mode === "examples") run.print = Kits.printOf(await this.parts(proc));
      const problems = K.typecheck(proc);
      if (problems.length) throw new Error(problems[0]);
      for (const p of K.everyone(proc)) {
        if (p.text) {
          p.text.files = new Map();
          p.text.blobs = new Map();
          for (const [link, f] of p.text.notes) {
            // Бланк и реестр нужны целиком, а не текстом
            if (OFFICE.test(f.name) && p.text.steps.some((s) => s.link === link && s.op !== "загрузи")) p.text.blobs.set(link, { name: f.name, bytes: await this.bytes(f) });
            else p.text.files.set(link, C.body(await this.readDoc(f)));
          }
          // Проверка на примерах чужие файлы не меняет
          p.text.write = mode === "docs" ? (link, make) => this.writeTable(run, p.text.notes.get(link), make) : null;
          p.text.recall = this.recallOf(conn.model);
          p.text.memory = mode === "docs" ? this.memoryOf(proc.folder) : null;
          p.text.asked = this.answersOf(proc.folder);
          p.text.picture = async (name) => {
            const f = this.app.metadataCache.getFirstLinkpathDest(name, proc.folder);
            return f && this.bytes(f);
          };
          // У процесса есть своя заметка «документ», а человек принёс файл и отдельно написал вопрос: ищем в его файле
          const own = p === proc && mode === "docs" && docs.length && texts.length && [...p.text.notes].find(([, f]) => f.path === `${proc.folder}/документ.md`);
          if (own) {
            p.text.files.set(own[0], (await Promise.all(docs.map((f) => this.readDoc(f)))).join("\n\n"));
            docs = [];
          }
          p.text.context = await Promise.all(p.text.kept.map(async (f) => ({ name: f.basename, text: C.body(await this.readDoc(f)) })));
        }
        if (p.search) p.base = await Promise.all([...p.docs, ...(p.folder === proc.folder ? [] : proc.docs)].map(async (f) => ({ file: f.name, text: await this.readDoc(f) })));
      }
      if (mode === "examples") {
        run.rows = proc.examples.map((e) => ({ name: e.name, example: e, cells: [], rating: 0 }));
        run.total = run.rows.length * run.repeats;
        tick();
        for (let r = 0; r < run.repeats; r++)
          for (const row of run.rows) {
            if (run.stop) break;
            const { input, expected } = row.example;
            const cell = { answer: null, errors: [], tokens: 0, tries: 0, score: null };
            const states = K.newStates(proc, tick);
            run.now = { row, repeat: r + 1, states };
            tick();
            await K.execute(proc, await this.withBooks(proc, R.toUnits(row.name, input)), call(r + 1, cell), states, { stopped, room: conn.room });
            if (run.stop && states.some((s) => s.state === "stop")) break;
            cell.errors = states.flatMap((s) => s.rows.flatMap((x) => x.errors.map((e) => (states.length > 1 ? `${s.title}: ${e}` : e))));
            cell.log = states.at(-1).rows.at(-1)?.log;
            const answers = states.at(-1).rows.map((x) => x.answer).filter(Boolean);
            if (answers.length) cell.answer = C.merge(proc.gives, answers);
            else if (proc.gives.many) cell.answer = { записи: [] };
            else if (!cell.errors.length) cell.errors.push("ответа нет: предыдущий шаг ничего не нашёл");
            if (cell.answer) cell.score = C.compare(proc.gives, cell.answer, expected, input);
            row.cells.push(cell);
            run.done++;
            tick();
          }
      } else {
        let units = [];
        const books = K.everyone(proc).some((p) => p.text?.steps.some((s) => s.book || s.op === "сопоставь")) ? docs.filter((f) => f.extension.toLowerCase() === "xlsx") : [];
        // Где код в PDF не уверен, модель выбирает из двух готовых ответов
        const ask = askOf((p, j) => withTimeout(R.once(requestUrl, conn, p, j), 600_000), C.parseContract);
        for (const f of docs) {
          if (run.stop) break;
          if (books.includes(f)) continue;
          const doc = await this.openDoc(f, ask);
          units.push(...R.toUnits(f.name, doc.text).map((u) => (u.record ? u : { ...u, where: doc.where, doubts: doc.doubts })));
        }
        for (const t of texts) units.push(...R.toUnits(t.name, t.text));
        // Человек ничего не вставил, а процесс сам берёт письма: идём в почту
        if (!units.length && this.brings(proc)) {
          run.now = null;
          const got = await this.bring(proc);
          run.warn = got.warn;
          run.left = got.left;
          run.taken = got.taken;
          units.push(got.unit);
        }
        units = await this.withBooks(proc, units, books);
        run.states = K.newStates(proc, tick);
        tick();
        await K.execute(proc, units, call(1), run.states, { limit, stopped, room: conn.room, saved: (s) => this.saveStep(run, s) });
        if (!run.stop) this.queueOut(run);
        if (!run.stop && !limit) run.taken?.();
      }
    } catch (e) {
      run.problem = e.message;
      run.empty = !!e.empty;
      const s = run.states.find((x) => x.state === "run");
      if (s) await this.saveStep(run, s).catch(() => {});
    }
    run.active = false;
    run.seconds = (Date.now() - begun) / 1000;
    await this.writeTrace(run).catch((e) => console.error("трассировка", e));
    if (mode === "examples" && run.done && !run.stop && !run.problem) await this.weigh(run).catch((e) => console.error("сравнение", e));
    if (mode === "examples" && run.done) await this.writeReport(run).catch((e) => (run.problem = `Отчёт не записался: ${e.message}`));
    tick();
    if (run.done && !this.doing) new Notice(`${proc.name}: ${run.stop ? "прогон остановлен" : run.problem ? "прогон прервался" : "прогон закончен"}`);
  }

  // Сравниваем с лучшей прошлой проверкой той же моделью: правка спеки не должна тихо портить то, что уже работало.
  async weigh(run, force) {
    const { proc, rows, model } = run;
    const share = (x) => x.cells.reduce((n, c) => n + (c.errors.length ? 0 : !c.score?.total ? 1 : c.score[proc.gives.many ? "typed" : "right"] / c.score.total), 0) / x.cells.length;
    const marks = Object.fromEntries(rows.filter((x) => x.cells.length).map((x) => [x.name, Math.round(share(x) * 1000) / 1000]));
    const md = run.spec; // та спека, с которой проверяли: пока шла проверка, её могли поправить
    const all = (this.settings.best ??= {});
    const old = all[proc.folder];
    const both = old?.model === model && !force ? Object.keys(marks).filter((n) => n in old.marks) : [];
    if (both.length) run.diff = { better: both.filter((n) => marks[n] > old.marks[n] + 0.01), worse: both.filter((n) => marks[n] < old.marks[n] - 0.01), spec: old.spec === md ? null : old.spec };
    if (force || !run.diff?.worse.length) all[proc.folder] = { spec: md, model, marks };
    this.saveSoon();
  }

  // Человек описал поле словами. Модель один раз смотрит, не удобнее ли готовый список, и отдаёт его строго.
  async offerList(p, f) {
    const conn = await this.agents();
    const sample = p.examples.slice(0, 3).map((e) => e.input.slice(0, 300)).join("\n---\n");
    const res = await withTimeout(R.once(requestUrl, conn, { name: p.name, contract: null, own: F.offerCall(p, f, sample) }, { input: "", n: 1, of: 1 }), 120_000);
    return F.offerOf(res.answer);
  }

  async newNote(run, title, text, folder = "прогоны") {
    const { vault } = this.app;
    const dir = `${run.proc.folder}/${folder}`;
    if (!(await vault.adapter.exists(dir))) await vault.createFolder(dir);
    const base = `${dir}/${run.started} ${L.safeName(title)}`;
    let path = `${base}.md`;
    for (let n = 2; await vault.adapter.exists(path); n++) path = `${base} ${n}.md`;
    return vault.create(path, text);
  }
};
