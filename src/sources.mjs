// Официальные источники. Список живёт в самих репозиториях: плагин читает его по нажатию и качает только выбранное.
// Файл берётся из той версии, что показана в списке, и ложится нетронутым вместе с лицензией.
const FALLBACK = { // последняя проверенная версия, если GitHub не отдал список
  "github/spec-kit": "571736d35db0f0611f2faf90bc0703f2eb632670",
  "anthropics/skills": "719bc4d770751e89b8937629f83a2f87bcdef070",
};
export const REPOS = {
  spec: { repo: "github/spec-kit", want: /^(templates|presets|extensions)\/.+\.md$/, skip: /(^|\/)(readme|changelog)[^/]*\.md$|self-?test|scaffold|extensions\/template\// },
  skill: { repo: "anthropics/skills", want: /^skills\/.+\.md$/, skip: /(^|\/)(readme|changelog|third_party[^/]*)\.md$/ },
};
const GROUP = [
  [/^templates\/commands\//, "Команды"], [/-template\.md$/, "Бланки"], [/^presets\/lean\//, "Короткие команды"], [/^presets\//, "Наборы"],
  [/^extensions\/([^/]+)\//, (m) => `Расширение ${m[1]}`], [/^skills\/([^/]+)\/SKILL\.md$/, "Скиллы"], [/^skills\/([^/]+)\//, (m) => `Внутри ${m[1]}`],
];
const ABOUT = {
  "templates/commands/specify.md": "из идеи в спецификацию",
  "templates/commands/clarify.md": "какие вопросы задать, чтобы убрать неясности",
  "templates/commands/plan.md": "из спецификации в план",
  "templates/commands/tasks.md": "из плана в список задач",
  "templates/commands/implement.md": "как выполнять задачи по списку",
  "templates/commands/converge.md": "что ещё не сделано по спецификации",
  "templates/commands/checklist.md": "проверка самих требований",
  "templates/commands/analyze.md": "поиск противоречий между документами",
  "templates/commands/constitution.md": "принципы проекта",
  "templates/spec-template.md": "образец спецификации",
  "templates/tasks-template.md": "образец списка задач",
  "templates/plan-template.md": "образец плана",
  "templates/checklist-template.md": "образец чек-листа",
  "templates/constitution-template.md": "образец принципов проекта",
  "skills/academy-guide/SKILL.md": "учебные материалы Anthropic",
  "skills/algorithmic-art/SKILL.md": "рисунки кодом",
  "skills/brand-guidelines/SKILL.md": "оформление в стиле Anthropic",
  "skills/canvas-design/SKILL.md": "плакаты и обложки",
  "skills/claude-api/SKILL.md": "как работать с API Claude",
  "skills/discernment-nudge/SKILL.md": "что в ответе стоит перепроверить",
  "skills/docx/SKILL.md": "документы Word",
  "skills/frontend-design/SKILL.md": "как придумать заметный интерфейс",
  "skills/internal-comms/SKILL.md": "внутренние письма и отчёты",
  "skills/internal-comms/examples/3p-updates.md": "отчёт: сделано, планы, проблемы",
  "skills/internal-comms/examples/company-newsletter.md": "рассылка для компании",
  "skills/internal-comms/examples/faq-answers.md": "ответы на частые вопросы",
  "skills/mcp-builder/SKILL.md": "как описывать инструменты для модели",
  "skills/pdf/SKILL.md": "работа с PDF",
  "skills/pptx/SKILL.md": "презентации PowerPoint",
  "skills/skill-creator/SKILL.md": "как писать и испытывать скиллы",
  "skills/skill-creator/agents/grader.md": "как оценивать ответ по ожиданиям",
  "skills/slack-gif-creator/SKILL.md": "гифки для Slack",
  "skills/theme-factory/SKILL.md": "готовые темы оформления",
  "skills/web-artifacts-builder/SKILL.md": "сложные веб-страницы",
  "skills/webapp-testing/SKILL.md": "как проверять веб-страницы",
  "skills/xlsx/SKILL.md": "таблицы Excel",
};
// Имена файлов прежних версий, чтобы уже скачанное не предлагалось второй раз.
const OLD = { "skills/internal-comms/examples/3p-updates.md": "internal-comms 3p", "skills/internal-comms/examples/company-newsletter.md": "internal-comms newsletter", "skills/internal-comms/examples/faq-answers.md": "internal-comms faq", "skills/skill-creator/agents/grader.md": "skill-creator grader" };

const nameOf = (path) => {
  if (OLD[path]) return OLD[path];
  const parts = path.replace(/\.md$/, "").split("/");
  if (parts[0] === "templates") return parts.at(-1);
  if (parts[0] === "skills") return parts.at(-1) === "SKILL" ? parts[1] : `${parts[1]} ${parts.slice(2).filter((x) => !["references", "reference", "examples", "agents"].includes(x)).join(" ")}`;
  return `${parts[1]} ${parts.at(-1).replace(/^speckit\./, "").replace(new RegExp(`^${parts[1]}\\.`), "")}`;
};

// tree: пути всех файлов репозитория. Лицензия ищется от папки файла вверх; без неё файл не предлагаем.
export function listOf(kind, tree, sha) {
  const { repo, want, skip } = REPOS[kind];
  const laws = new Set(tree.filter((p) => /(^|\/)LICENSE(\.txt|\.md)?$/i.test(p)));
  const lawOf = (path) => {
    for (let at = path.split("/").slice(0, -1); ; at = at.slice(0, -1)) {
      const found = ["LICENSE", "LICENSE.txt", "LICENSE.md"].map((n) => [...at, n].join("/")).find((p) => laws.has(p));
      if (found || !at.length) return found;
    }
  };
  const raw = (path) => `https://raw.githubusercontent.com/${repo}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const items = tree.filter((p) => want.test(p) && !skip.test(p.toLowerCase())).flatMap((path) => {
    const law = lawOf(path);
    if (!law) return [];
    const [re, title] = GROUP.find(([x]) => x.test(path)) ?? [/^/, "Прочее"];
    return [{ name: nameOf(path), path, group: typeof title === "string" ? title : title(path.match(re)), about: ABOUT[path] ?? "", url: raw(path), licenseUrl: raw(law), source: repo, sha }];
  });
  const rank = (x) => (/^(Команды|Скиллы)$/.test(x.group) ? 0 : x.group === "Бланки" ? 1 : /^Внутри/.test(x.group) ? 3 : 2);
  return items.sort((a, b) => rank(a) - rank(b) || a.group.localeCompare(b.group, "ru") || a.name.localeCompare(b.name));
}

// Свободные лицензии узнаём по тексту. Другую не принимаем молча: файл не качается.
export const lawName = (text) => (/Apache License/i.test(text) ? "Apache 2.0" : /MIT License|Permission is hereby granted, free of charge/i.test(text) ? "MIT" : null);

export const aboutOf = (kind, name) => Object.entries(ABOUT).find(([path]) => REPOS[kind].want.test(path) && nameOf(path) === name)?.[1];

// get(адрес) -> разобранный ответ GitHub
export async function catalog(kind, get) {
  const { repo } = REPOS[kind];
  try {
    const sha = (await get(`https://api.github.com/repos/${repo}/commits?per_page=1`))[0].sha;
    const { tree } = await get(`https://api.github.com/repos/${repo}/git/trees/${sha}?recursive=1`);
    return { items: listOf(kind, tree.filter((x) => x.type === "blob").map((x) => x.path), sha), live: true };
  } catch {
    const known = Object.keys(ABOUT).filter((p) => REPOS[kind].want.test(p));
    const laws = kind === "spec" ? ["LICENSE"] : [...new Set(known.map((p) => `${p.split("/").slice(0, 2).join("/")}/LICENSE.txt`))];
    return { items: listOf(kind, [...known, ...laws], FALLBACK[repo]), live: false };
  }
}
