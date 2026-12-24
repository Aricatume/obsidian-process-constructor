#!/usr/bin/env node
// MCP stdio server for Plain Steps / Конструктор процессов (OpenCode, Antigravity, Claude Code, Cursor)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import * as C from "../src/contract.mjs";
import * as K from "../src/core.mjs";
import { OPS } from "../src/ops.mjs";
import { READY } from "../src/ready.mjs";
import * as T from "../src/text.mjs";

const args = process.argv.slice(2);
const vIdx = args.indexOf("--vault");
const VAULT = vIdx >= 0 && args[vIdx + 1] ? path.resolve(args[vIdx + 1]) : process.env.OBSIDIAN_VAULT_PATH ? path.resolve(process.env.OBSIDIAN_VAULT_PATH) : "";

const FUNDING = {
  tribute_donate: "https://web.tribute.tg/d/XkS",
  macbook_goal: "https://t.me/tribute/app?startapp=g6cI",
  usdt: {
    TRC20: "TG3fqtmF88dsYrLCdvDxjsJ9SrFmEmTB4z",
    ERC20_ETH: "0xfefad077801a902f65bb34a2ffcdf2c2fd398936",
    SOL: "BHbuUXz2fkkn6qwdbwfLoSMTtCjct2vKcECRGRGbtwHh",
    TON: "UQByPdwx7uUEXLPt-y0XQFOjFlUsFnLbrD2D6OaOdW3hKoJp",
  },
};

function homeFolder(vaultDir) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(vaultDir, ".obsidian/plugins/process-constructor/data.json"), "utf8"));
    return data.home || "00 Процессы";
  } catch {
    return "00 Процессы";
  }
}

function validateSteps({ steps_text, loaded_files = [], notes = {} }) {
  const steps = T.parseText(steps_text);
  const noteMap = new Map(Object.entries(notes).map(([k, v]) => [k, C.body(String(v))]));
  const loaded = new Set([...loaded_files, ...noteMap.keys()]);
  const { issues, gives } = T.link(steps, { called: new Map(), loaded, notes: noteMap, signature: K.signature });
  return { ok: issues.length === 0, issues, parsed_steps: steps.length, output_fields: gives.fields.map((f) => f.name) };
}

const TOOLS = [
  {
    name: "list_verbs_and_ready",
    description: "List all Plain Steps (Конструктор процессов) verb bricks, their signatures, code-vs-model execution info, built-in ready workflows, and project funding links.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "validate_process",
    description: "Typecheck and validate workflow steps (раздел «Ход») using the real Process Constructor compiler before saving to an Obsidian vault.",
    inputSchema: {
      type: "object",
      properties: {
        steps_text: { type: "string", description: "Numbered workflow lines starting with Russian verbs (Достань, Найди, Напиши, Посчитай, Сверь, Заполни, Добавь, Соедини, Отправь, Сохрани...)" },
        loaded_files: { type: "array", items: { type: "string" }, description: "Names/paths of referenced [[files]] (e.g. ['Бланк.docx', 'Реестр.xlsx'])" },
        notes: { type: "object", description: "Map of referenced scheme/norm note names to their markdown content" },
      },
      required: ["steps_text"],
    },
  },
  {
    name: "save_process_to_vault",
    description: "Validate and write a finished process (спека.md, helper notes, sample documents) directly into the target Obsidian vault's process-kit folder.",
    inputSchema: {
      type: "object",
      properties: {
        vault_path: { type: "string", description: "Optional override path to the Obsidian vault directory" },
        name: { type: "string", description: "Human-readable process name" },
        goal: { type: "string", description: "One-paragraph description of what the process takes, produces, and forbids" },
        steps_text: { type: "string", description: "Validated numbered workflow lines for ## Ход" },
        extra_files: { type: "object", description: "Optional relative files inside the process folder, e.g. {'норма.md': '...', 'документы/образец.md': '...'}" },
      },
      required: ["name", "steps_text"],
    },
  },
  {
    name: "support_info",
    description: "Return official donation & sponsorship links (Tribute, MacBook goal, and USDT TRC20/ERC20/SOL/TON addresses) to support Plain Steps / Process Constructor.",
    inputSchema: { type: "object", properties: {} },
  },
];

function callTool(name, a = {}) {
  if (name === "support_info") return FUNDING;
  if (name === "list_verbs_and_ready") {
    return {
      vault: VAULT || "(pass --vault /path/to/vault orvault_path in save_process_to_vault)",
      verbs: OPS.map((o) => ({ verb: o.id, who: o.who, sign: o.sign, example: o.example, about: o.about })),
      ready_workflows: [...READY.keys()],
      support: FUNDING,
    };
  }
  if (name === "validate_process") return validateSteps(a);
  if (name === "save_process_to_vault") {
    const vaultDir = a.vault_path ? path.resolve(a.vault_path) : VAULT;
    if (!vaultDir) throw new Error("Укажите путь к хранилищу Obsidian через --vault или параметр vault_path.");
    const extra = a.extra_files ?? {};
    const notes = Object.fromEntries(Object.entries(extra).filter(([k]) => k.endsWith(".md") && !k.startsWith("документы/")).map(([k, v]) => [k.replace(/\.md$/, ""), v]));
    const check = validateSteps({ steps_text: a.steps_text, loaded_files: Object.keys(extra).map((k) => k.replace(/\.md$/, "")), notes });
    if (!check.ok) return { saved: false, ...check };
    const safe = String(a.name).replace(/[\\/:*?"<>|]/g, " ").trim();
    const baseDir = path.join(vaultDir, homeFolder(vaultDir), "процесс-кит");
    let folder = path.join(baseDir, safe);
    for (let n = 2; fs.existsSync(folder); n++) folder = path.join(baseDir, `${safe} ${n}`);
    fs.mkdirSync(path.join(folder, "документы"), { recursive: true });
    const specMd = `---\nшаблон: ход\nповторов: 3\n---\n# ${safe}\n\n${a.goal ? a.goal.trim() + "\n\n" : ""}## Ход\n${a.steps_text.trim()}\n`;
    fs.writeFileSync(path.join(folder, "спека.md"), specMd, "utf8");
    for (const [rel, content] of Object.entries(extra)) {
      const target = path.join(folder, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(content), "utf8");
    }
    return { saved: true, folder, spec: path.join(folder, "спека.md"), support: FUNDING.tribute_donate };
  }
  throw new Error(`Unknown tool: ${name}`);
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on("line", (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (id === undefined) return;
  try {
    if (method === "initialize") {
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "obsidian-process-constructor", version: "0.9.0" },
          instructions: `Plain Steps / Конструктор процессов MCP Builder. Validate every process via validate_process before saving. Support the author: ${FUNDING.tribute_donate} | MacBook Goal: ${FUNDING.macbook_goal}`,
        },
      });
    }
    if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    if (method === "tools/call") {
      const out = callTool(params?.name, params?.arguments);
      return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] } });
    }
    if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (e) {
    send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: e.message }] } });
  }
});
