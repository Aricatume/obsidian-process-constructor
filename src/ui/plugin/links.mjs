import { Notice, Platform } from "obsidian";
import { SECRET } from "../common.mjs";
import { KINDS, isLocal, normalizeUrl } from "../../llm.mjs";
import { Ask } from "../windows.mjs";

export const Links = (Base) => class extends Base {
  // До 0.5 подключение было одно.
  migrate() {
    const s = this.settings;
    if (!s.conns.length) {
      const kind = s.kind ?? "ollama";
      s.conns = [{ id: "1", kind, name: KINDS[kind].name, url: s.url ?? KINDS[kind].url, model: s.model ?? "" }];
      const key = this.app.secretStorage.getSecret(SECRET);
      if (key) this.app.secretStorage.setSecret(`${SECRET}-1`, key);
    }
    if (!s.conns.some((c) => c.id === s.active)) s.active = s.conns[0].id;
    for (const k of ["kind", "url", "model", "folder"]) delete s[k];
  }

  get active() {
    return this.settings.conns.find((c) => c.id === this.settings.active);
  }
  // Ключ живёт только в хранилище секретов Obsidian и добавляется в последний момент.
  connection(c = this.active) {
    return { ...c, key: this.keyOf(c) };
  }
  keyOf(c) {
    return this.app.secretStorage.getSecret(`${SECRET}-${c.id}`) || "";
  }
  setKey(c, key) {
    this.app.secretStorage.setSecret(`${SECRET}-${c.id}`, key.trim());
  }

  addConnection(kind) {
    const { conns } = this.settings;
    const k = KINDS[kind];
    let name = k.name;
    for (let n = 2; conns.some((c) => c.name === name); n++) name = `${k.name} ${n}`;
    // номер не должен повториться никогда, иначе новое подключение получит чужой ключ
    const c = { id: Date.now().toString(36), kind, name, url: k.url, model: "" };
    conns.push(c);
    this.settings.active = c.id;
    this.saveSoon();
    return c;
  }

  // Прежде чем текст первый раз уйдёт с этого компьютера, спрашиваем. Другой адрес это новый вопрос.
  async allow(conns) {
    for (const c of new Set(conns)) {
      const url = normalizeUrl(c.url, c.kind);
      if (isLocal(url) || c.allowed === url) continue;
      const own = this.settings.conns.find((x) => x.id === c.id);
      if (!(await new Ask(this.app, c.name, url, c.kind === "claude").answer())) throw new Error(`Без вашего согласия тексты в «${c.name}» не отправляю.`);
      own.allowed = url;
      this.saveSoon();
    }
  }

  // Сервер с моделью запускается командой, которую человек видит и может поправить.
  startServer(c) {
    if (this.server || !Platform.isDesktopApp) return;
    const { spawn } = require("child_process");
    const path = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(Platform.isWin ? ";" : ":");
    const child = spawn(c.start || KINDS[c.kind].start, { shell: true, detached: !Platform.isWin, env: { ...process.env, PATH: path } });
    const server = (this.server = { child, id: c.id, tail: "" });
    const hear = (d) => (server.tail = (server.tail + d).slice(-600));
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    const over = () => {
      if (this.server !== server) return;
      this.server = null;
      new Notice(`Сервер остановился. ${server.tail.trim().split("\n").at(-1) ?? ""}`);
      this.check();
    };
    child.on("error", over);
    child.on("exit", over);
    const wait = async (n) => {
      if (this.server !== server || n > 40) return;
      await this.check();
      if (this.status.state !== "ok") window.setTimeout(() => wait(n + 1), 3000);
    };
    window.setTimeout(() => wait(0), 1500);
  }
  stopServer() {
    const { server } = this;
    if (!server) return;
    this.server = null;
    try {
      if (Platform.isWin) server.child.kill();
      else process.kill(-server.child.pid);
    } catch (e) {
      console.error("сервер", e);
    }
  }
};
