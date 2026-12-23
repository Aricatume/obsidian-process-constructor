// Подключение к модели. send(запрос) передаётся снаружи, поэтому код можно проверять без Obsidian.
// cloud: тексты уходят в чужой сервис. body: чем запрос этого сервиса отличается от общего вида.
export const KINDS = {
  ollama: { name: "Ollama", start: "ollama serve", url: "http://localhost:11434", group: "На этом компьютере" },
  llamacpp: { name: "llama.cpp", about: "Умеет адаптеры LoRA.", start: "llama-server -m ПУТЬ_К_МОДЕЛИ.gguf -c 8192 --cache-ram 0 --port 8080", url: "http://localhost:8080/v1", group: "На этом компьютере" },
  openai: { name: "Свой хост или LM Studio", about: "Любой сервер, который понимает формат OpenAI.", url: "http://localhost:1234/v1", group: "На этом компьютере" },
  claude: { name: "Claude", url: "https://api.anthropic.com", group: "Облако", cloud: true },
  gpt: { name: "OpenAI", url: "https://api.openai.com/v1", group: "Облако", cloud: true, body: (out) => ({ max_completion_tokens: out }) },
  deepseek: { name: "DeepSeek", url: "https://api.deepseek.com", group: "Облако", cloud: true, plainJson: true, body: (out) => ({ max_tokens: out, thinking: { type: "disabled" } }) },
  kimi: { name: "Kimi", url: "https://api.moonshot.ai/v1", group: "Облако", cloud: true, body: (out) => ({ max_completion_tokens: out, reasoning_effort: "low" }) },
  openrouter: { name: "OpenRouter", url: "https://openrouter.ai/api/v1", group: "Облако", cloud: true, body: (out) => ({ max_tokens: out, provider: { require_parameters: true } }) },
};
// Облачная модель может сначала думать, и это тоже тратит лимит ответа.
const CLOUD_OUT = 16_000;

export function normalizeUrl(url, kind) {
  let u = url.trim().replace(/\/+$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return kind === "ollama" ? u.replace(/\/(api|v1)$/, "") : u;
}

export function isLocal(url) {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export class ConnectionError extends Error {}

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Облако просит подождать, если запросов много. Ждём и повторяем, но не бесконечно.
async function call(send, conn, path, body, more) {
  for (let n = 0; ; n++) {
    try {
      return await request(send, conn, path, body, more);
    } catch (e) {
      if (!KINDS[conn.kind].cloud || ![429, 500, 502, 503, 529].includes(e.status) || n === 2) throw e;
      await pause(Math.min(60, e.after || 3 * 2 ** n) * (conn.tick ?? 1000));
    }
  }
}

async function request(send, conn, path, body, more = {}) {
  const url = normalizeUrl(conn.url, conn.kind) + path;
  const headers = conn.kind === "claude" ? { "x-api-key": conn.key ?? "", "anthropic-version": "2026-10-21" } : conn.key ? { Authorization: `Bearer ${conn.key}` } : {};
  let res;
  try {
    res = await send({
      url,
      method: body ? "POST" : "GET",
      headers: { ...headers, ...more },
      throw: false,
      ...(body && { contentType: "application/json", body: JSON.stringify(body) }),
    });
  } catch {
    throw new ConnectionError("По этому адресу никто не отвечает. Проверьте, что программа с моделью запущена.");
  }
  if (res.status === 401 || res.status === 403) throw new ConnectionError("Сервер не пустил: проверьте ключ доступа.");
  let json;
  try {
    json = JSON.parse(res.text);
  } catch {
    throw new ConnectionError(`Сервер ответил непонятно (код ${res.status}). Проверьте адрес и тип подключения.`);
  }
  if (res.status >= 400) {
    const why = typeof json.error === "string" ? json.error : json.error?.message;
    const after = Number(Object.entries(res.headers ?? {}).find(([k]) => k.toLowerCase() === "retry-after")?.[1]) || 0;
    throw Object.assign(new ConnectionError(`Сервер вернул ошибку ${res.status}${why ? `: ${why}` : ""}`), { status: res.status, after });
  }
  return json;
}

export async function listModels(send, conn) {
  const json = await call(send, conn, { ollama: "/api/tags", claude: "/v1/models?limit=1000" }[conn.kind] ?? "/models");
  const list = conn.kind === "ollama" ? json.models?.map((m) => m.name) : json.data?.map((m) => m.id);
  if (!list) throw new ConnectionError("Сервер отвечает, но списка моделей нет. Проверьте тип подключения.");
  return list;
}

// Загруженные на сервер адаптеры. Их умеет переключать по запросу только llama.cpp.
export async function listAdapters(send, conn) {
  if (conn.kind !== "llamacpp") return [];
  const list = await call(send, { ...conn, url: normalizeUrl(conn.url, conn.kind).replace(/\/v1$/, "") }, "/lora-adapters");
  return Array.isArray(list) ? list.map((a) => ({ id: a.id, name: String(a.path ?? "").split(/[\\/]/).pop() })) : [];
}

// Сколько токенов модель держит в голове за один вызов. llama.cpp говорит это сам, для Ollama размер задаём мы.
export const WINDOW = { ollama: 16_384, llamacpp: 8192, openai: 8192, cloud: 64_000 };
export async function windowOf(send, conn) {
  if (conn.window) return conn.window;
  if (KINDS[conn.kind].cloud) return WINDOW.cloud;
  if (conn.kind === "llamacpp") {
    const own = await call(send, { ...conn, url: normalizeUrl(conn.url, conn.kind).replace(/\/v1$/, "") }, "/props").catch(() => null);
    const n = Number(own?.default_generation_settings?.n_ctx);
    if (n >= 2048) return Math.min(n, WINDOW.cloud);
  }
  return WINDOW[conn.kind];
}

// Агент это роль: свои слова, своё подключение, модель или адаптер. Кто именно за ней стоит, остальной код не знает.
export function as(base, role) {
  const r = base.roles?.get(role);
  const conn = r?.conn ?? base;
  const own = r?.adapter && conn.adapters?.find((a) => a.name === r.adapter || a.name.replace(/\.gguf$/, "") === r.adapter);
  return { ...conn, log: base.log, role, say: r?.text ?? "", model: r?.model || conn.model, lora: conn.adapters?.length ? (own ? [{ id: own.id, scale: 1 }] : []) : undefined };
}

export function lackOf(base) {
  for (const [name, r] of base.roles ?? []) {
    const conn = r.conn ?? base;
    if (!r.adapter) continue;
    if (conn.kind !== "llamacpp") return `У роли «${name}» указан адаптер, а переключать их умеет только подключение llama.cpp. Для Ollama соберите модель с адаптером и впишите её в «модель».`;
    if (!as(base, name).lora?.length) return `Адаптер «${r.adapter}» для роли «${name}» не загружен на сервер. Загружены: ${conn.adapters?.map((a) => a.name).join(", ") || "никаких"}`;
  }
  return null;
}

const ITEMS = { type: "array", maxItems: 5, items: { type: "string", maxLength: 200 } };
export const DRAFT_SCHEMA = {
  type: "object",
  required: ["details", "rules", "checks", "questions"],
  properties: { details: ITEMS, rules: ITEMS, checks: ITEMS, questions: ITEMS },
};

const SYSTEM = `Ты помогаешь уточнить задачу для маленькой языковой модели. Отвечай по-русски, короткими простыми фразами. Верни только JSON с четырьмя списками, в каждом от 0 до 4 строк:
details: что именно должно быть в результате;
rules: чего придерживаться, чтобы не ошибиться;
checks: как проверить результат ответом «да» или «нет»;
questions: чего не хватает в задаче и о чём спросить человека.
Не повторяй то, что уже сказано. Не придумывай факты о документах.`;

export async function chat(send, conn, messages, schema, { ctx, out, seed = 1 }) {
  if (conn.kind === "ollama") {
    const json = await call(send, conn, "/api/chat", {
      model: conn.model, messages, stream: false, think: false, format: schema,
      options: { temperature: 0.2, seed, num_ctx: ctx, num_predict: out },
    });
    return { text: json.message?.content ?? "", tokens: (json.prompt_eval_count ?? 0) + (json.eval_count ?? 0), cut: json.done_reason === "length" };
  }
  if (KINDS[conn.kind].cloud) return cloudChat(send, conn, messages, schema);
  const body = {
    model: conn.model, messages, temperature: 0.2, seed, max_tokens: out, ...(conn.lora && { lora: conn.lora }),
    response_format: { type: "json_schema", json_schema: { name: "answer", schema } },
  };
  // Без этого Qwen и похожие сначала долго рассуждают про себя и тратят на это весь ответ. Сервер, который такой настройки не знает, переспросим без неё.
  const id = `quiet ${conn.url}`;
  if (learned.has(id)) return fromOpenai(await call(send, conn, "/chat/completions", body));
  try {
    return fromOpenai(await call(send, conn, "/chat/completions", { ...body, chat_template_kwargs: { enable_thinking: false } }));
  } catch (e) {
    if (e.status !== 400) throw e;
    const res = fromOpenai(await call(send, conn, "/chat/completions", body));
    learned.set(id, true);
    return res;
  }
}

const fromOpenai = (json) => {
  const c = json.choices?.[0];
  return { text: c?.message?.content ?? "", tokens: json.usage?.total_tokens ?? 0, cut: c?.finish_reason === "length" };
};

// Длины и количество облака в схеме не принимают. Их всё равно проверяет плагин.
const loose = (x) => (Array.isArray(x) ? x.map(loose) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([k, v]) => !(["maxLength", "maxItems", "minItems"].includes(k) && typeof v === "number")).map(([k, v]) => [k, loose(v)])) : x);

// Модели одного сервиса понимают разные настройки. Начинаем с полного запроса, на ошибку 400 упрощаем и запоминаем, что подошло.
const learned = new Map();
async function cloudChat(send, conn, messages, schema) {
  const id = `${conn.kind} ${conn.url} ${conn.model}`;
  const forms = conn.kind === "claude" ? claudeForms(conn, messages, loose(schema)) : openaiForms(conn, messages, loose(schema));
  let first;
  for (let i = learned.get(id) ?? 0; i < forms.length; i++) {
    try {
      const res = await forms[i](send);
      learned.set(id, i);
      return res;
    } catch (e) {
      if (e.status !== 400) throw e;
      first ??= e;
    }
  }
  throw first;
}

function openaiForms(conn, messages, schema) {
  const { body, plainJson } = KINDS[conn.kind];
  const post = (more) => async (send) => fromOpenai(await call(send, conn, "/chat/completions", { model: conn.model, messages, ...more }));
  const object = { response_format: { type: "json_object" } };
  return [
    ...(plainJson ? [] : [post({ ...body(CLOUD_OUT), response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } } })]),
    post({ ...body(CLOUD_OUT), ...object }),
    post(object),
    post({}),
  ];
}

function claudeForms(conn, messages, schema) {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const base = { model: conn.model, max_tokens: CLOUD_OUT, system, messages: messages.filter((m) => m.role !== "system") };
  const post = (more, headers) => async (send) => {
    const json = await call(send, conn, "/v1/messages", { ...base, ...more }, headers);
    if (json.stop_reason === "refusal") throw new ConnectionError("Claude отказался отвечать на этот запрос.");
    const text = json.stop_reason === "schema_enforcement_failed" ? "" : json.content?.findLast((b) => b.type === "text")?.text ?? "";
    return { text, tokens: (json.usage?.input_tokens ?? 0) + (json.usage?.output_tokens ?? 0), cut: json.stop_reason === "max_tokens" };
  };
  const format = { type: "json_schema", schema };
  return [
    // если модель отказывает по ошибке защиты, тот же запрос выполнит запасная модель Claude
    post({ output_config: { effort: "low", format }, fallbacks: "default" }, { "anthropic-beta": "server-side-fallback-2026-07-01" }),
    post({ output_config: { effort: "low", format } }),
    post({ output_config: { effort: "low" } }),
    post({}),
  ];
}

export function parseJson(text) {
  const body = String(text).replace(/<think>[\s\S]*?<\/think>/g, "");
  const from = body.indexOf("{");
  const to = body.lastIndexOf("}");
  if (from < 0 || to < from) throw new Error("нет JSON");
  return JSON.parse(body.slice(from, to + 1));
}

export function parseDraft(text) {
  const raw = parseJson(text);
  const out = {};
  for (const key of DRAFT_SCHEMA.required) {
    if (!Array.isArray(raw[key])) throw new Error(`нет списка ${key}`);
    out[key] = [...new Set(raw[key].filter((x) => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 5);
  }
  return out;
}

export async function draft(send, conn, task) {
  // схему проверяем сами: Ollama с выключенными рассуждениями могла её не соблюдать
  for (let attempt = 0; ; attempt++) {
    const messages = [
      { role: "system", content: SYSTEM },
      { role: "user", content: task },
      ...(attempt ? [{ role: "user", content: "Прошлый ответ не был правильным JSON. Верни только JSON." }] : []),
    ];
    const { text } = await chat(send, conn, messages, DRAFT_SCHEMA, { ctx: 4096, out: 900 });
    try {
      return parseDraft(text);
    } catch {
      if (attempt) throw new ConnectionError("Модель дважды ответила не по форме. Спеку можно собрать и без неё.");
    }
  }
}
