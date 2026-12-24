// PDF -> документ/1: заголовки, абзацы, таблицы, формулы. У каждого места есть адрес: страница и строка.
// Работает без модели. Код берёт координаты букв и линий, ничего не пересказывает и не выбрасывает молча:
// что не удалось понять, лежит в «сомнениях», а в конце сверяется, что все знаки источника дошли до ответа.
//   read(lib, pdf, { ocr, ask, name }) -> { форма, блоки, листы, колонтитулы, сомнения, проверка }
//   lib  это pdf.js (в Obsidian его отдаёт loadPdfJs), ocr читает страницу-картинку, ask отвечает на вопрос выбором
import * as Q from "./questions.mjs";
import { sheet, joinSheets, a1 } from "./tables.mjs";

export const OPEN = { fontExtraProperties: true, verbosity: 0 }; // с этим открывать файл: иначе не видно имён шрифтов, а по ним жирности
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const STRANGE = /[\u2500-\u27bf\ue000-\uf8ff\ufffd]/g; // значки вместо букв
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : 0);
// сколько букв надо поменять, чтобы из одного слова вышло другое
function apart(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}
const bare = (s) => s.replace(/\s+/g, "");
const by = (k) => (a, b) => a[k] - b[k];

// ---------- 1. буквы и линии страницы ----------
async function letters(page, ops, view) {
  const { items } = await page.getTextContent();
  const fonts = new Map();
  const fontOf = (id) => {
    if (!fonts.has(id)) {
      let f = null;
      try { f = page.commonObjs.get(id); } catch { /* шрифт не загрузился: жирность не узнаем, текст это не портит */ }
      const n = f?.name ?? "";
      fonts.set(id, { bold: !!(f?.bold || f?.black || /bold|black|heavy|semibold|CMBX|SFBX/i.test(n)), math: /CMMI|CMSY|CMEX|MSBM|MSAM|Math|Symbol/i.test(n) });
    }
    return fonts.get(id);
  };
  const out = [];
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const t = mul(view.transform, it.transform);
    const turned = Math.abs(Math.atan2(t[1], t[0])) > 0.05;
    const size = Math.hypot(t[2], t[3]) || it.height || 1;
    const each = it.width / it.str.length;
    // несколько пробелов подряд внутри куска это граница колонки
    for (const m of it.str.matchAll(/\S+(?:\s\S+)*/g)) {
      const x0 = t[4] + (turned ? 0 : m.index * each);
      out.push({ s: m[0], x0, x1: turned ? x0 + size : x0 + m[0].length * each, y: t[5], size, turned, ...fontOf(it.fontName) });
    }
  }
  // Знак взят из запасного шрифта и лежит внутри чужого куска: «Поставщик ООО» и отдельно «:». Кусок делим по пробелу под знаком.
  for (const p of out.filter((x) => /^[^\p{L}\d\s]{1,2}$/u.test(x.s) && !x.turned)) {
    const i = out.findIndex((q) => q !== p && !q.turned && Math.abs(q.y - p.y) < 0.6 && q.x0 < p.x0 - 1 && q.x1 > p.x1 + 1 && q.s.includes(" "));
    if (i < 0) continue;
    const q = out[i];
    const at = q.x0 + 0.5 * (q.x1 - q.x0) / q.s.length;
    const cut = [...q.s.matchAll(/ /g)].map((m) => m.index).reduce((best, k) => (Math.abs(at + ((q.x1 - q.x0) * k) / q.s.length - p.x0) < Math.abs(at + ((q.x1 - q.x0) * best) / q.s.length - p.x0) ? k : best));
    out.splice(i, 1, { ...q, s: q.s.slice(0, cut), x1: p.x0 }, { ...q, s: q.s.slice(cut + 1), x0: p.x1 });
  }
  // поддельный жирный шрифт рисует одно и то же дважды
  const seen = new Map();
  return out.filter((p) => {
    const near = (seen.get(p.s) ?? []).some((q) => Math.abs(q.x0 - p.x0) < 0.6 && Math.abs(q.y - p.y) < 0.6);
    if (!near) seen.set(p.s, [...(seen.get(p.s) ?? []), p]);
    return !near;
  });
}

function rules(lib, ops, view) {
  const O = lib.OPS;
  const h = [];
  const v = [];
  const pics = [];
  const stack = [];
  let m = view.transform;
  let path = [];
  const PAINT = new Set([O.stroke, O.closeStroke, O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke]);
  const line = ([x0, y0], [x1, y1]) => {
    if (Math.abs(y0 - y1) < 1 && Math.abs(x0 - x1) > 4) h.push({ y: (y0 + y1) / 2, a: Math.min(x0, x1), b: Math.max(x0, x1) });
    else if (Math.abs(x0 - x1) < 1 && Math.abs(y0 - y1) > 4) v.push({ x: (x0 + x1) / 2, a: Math.min(y0, y1), b: Math.max(y0, y1) });
  };
  const paint = (filled) => {
    for (const sub of path) {
      const xs = sub.map((p) => p[0]);
      const ys = sub.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if (filled && (x1 - x0 < 3 || y1 - y0 < 3)) x1 - x0 > y1 - y0 ? line([x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]) : line([(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]);
      else if (!filled) for (let i = 1; i < sub.length; i++) line(sub[i - 1], sub[i]);
    }
    path = [];
  };
  const isFill = (o) => o === O.fill || o === O.eoFill;
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === O.save) stack.push(m);
    else if (fn === O.restore) m = stack.pop() ?? m;
    else if (fn === O.transform) m = mul(m, args);
    else if (fn === O.paintFormXObjectBegin) {
      stack.push(m);
      if (args?.[0]) m = mul(m, args[0]);
    } else if (fn === O.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject) {
      const c = [at(m, 0, 0), at(m, 1, 1)];
      pics.push({ x0: Math.min(c[0][0], c[1][0]), x1: Math.max(c[0][0], c[1][0]), y0: Math.min(c[0][1], c[1][1]), y1: Math.max(c[0][1], c[1][1]) });
    } else if (fn === O.constructPath) {
      const [first, second] = args;
      const cur = [];
      const go = (x, y) => cur.at(-1)?.push(at(m, x, y));
      if (Array.isArray(first)) {
        // pdf.js до пятой версии: отдельно команды, отдельно числа, краска следующей командой
        let k = 0;
        const c = second;
        for (const op of first) {
          if (op === O.moveTo) cur.push([at(m, c[k++], c[k++])]);
          else if (op === O.lineTo) go(c[k++], c[k++]);
          else if (op === O.curveTo) { k += 4; go(c[k++], c[k++]); }
          else if (op === O.curveTo2 || op === O.curveTo3) { k += 2; go(c[k++], c[k++]); }
          else if (op === O.closePath) { if (cur.at(-1)) cur.at(-1).push(cur.at(-1)[0]); }
          else if (op === O.rectangle) {
            const [x, y, w, q] = [c[k++], c[k++], c[k++], c[k++]];
            cur.push([[x, y], [x + w, y], [x + w, y + q], [x, y + q], [x, y]].map((p) => at(m, ...p)));
          }
        }
        path.push(...cur);
      } else {
        const c = second?.[0];
        for (let k = 0; c && k < c.length;) {
          const op = c[k++];
          if (op === 0) cur.push([at(m, c[k++], c[k++])]);
          else if (op === 1) go(c[k++], c[k++]);
          else if (op === 2) { k += 4; go(c[k++], c[k++]); }
          else if (op === 3) { k += 2; go(c[k++], c[k++]); }
          else if (cur.at(-1)) cur.at(-1).push(cur.at(-1)[0]);
        }
        path.push(...cur);
        if (PAINT.has(first)) paint(isFill(first));
        else path = [];
      }
    } else if (PAINT.has(fn)) paint(isFill(fn));
    else if (fn === O.endPath) path = [];
  });
  return { h: glue(h, "y"), v: glue(v, "x"), pics };
}

// Линия часто нарисована по кусочкам, а рамка ячейки дважды.
export function glue(list, k) {
  const out = [];
  for (const l of [...list].sort((p, q) => p[k] - q[k] || p.a - q.a)) {
    const same = out.find((o) => Math.abs(o[k] - l[k]) < 1.6 && l.a <= o.b + 3 && l.b >= o.a - 3);
    if (same) {
      same.a = Math.min(same.a, l.a);
      same.b = Math.max(same.b, l.b);
    } else out.push({ ...l });
  }
  return out;
}

// ---------- 2. таблицы с линиями ----------
const spots = (list) => {
  const out = [];
  for (const x of [...list].sort((a, b) => a - b)) if (!out.length || x - out.at(-1) > 3) out.push(x);
  return out;
};

export function grids(h, v, letters) {
  const lines = [...h.map((l) => ({ ...l, h: true })), ...v.map((l) => ({ ...l, h: false }))];
  const group = lines.map((_, i) => i);
  const root = (i) => (group[i] === i ? i : (group[i] = root(group[i])));
  lines.forEach((p, i) => p.h && lines.forEach((q, j) => {
    if (!q.h && q.x > p.a - 3 && q.x < p.b + 3 && p.y > q.a - 3 && p.y < q.b + 3) group[root(i)] = root(j);
  }));
  const sets = new Map();
  lines.forEach((l, i) => sets.set(root(i), [...(sets.get(root(i)) ?? []), l]));
  const out = [];
  for (const set of sets.values()) {
    const H = set.filter((l) => l.h);
    const V = set.filter((l) => !l.h);
    if (!H.length || !V.length) continue;
    const box = { x0: Math.min(...H.map((l) => l.a), ...V.map((l) => l.x)), x1: Math.max(...H.map((l) => l.b), ...V.map((l) => l.x)), y0: Math.min(...V.map((l) => l.a), ...H.map((l) => l.y)), y1: Math.max(...V.map((l) => l.b), ...H.map((l) => l.y)) };
    // Граница есть лишь у части строк и нигде не стоит между двумя текстами: это скругление плашки, а не колонка
    const near = letters.filter((p) => !p.used && !p.turned && p.y > box.y0 && p.y - p.size * 0.3 < box.y1 && p.x1 > box.x0 && p.x0 < box.x1);
    const real = (x) => {
      const own = V.filter((l) => Math.abs(l.x - x) < 3.5);
      const others = V.map((l) => l.x).filter((v) => Math.abs(v - x) >= 3.5);
      const left = Math.max(box.x0, ...others.filter((v) => v < x));
      const right = Math.min(box.x1, ...others.filter((v) => v > x));
      const share = own.reduce((n, l) => n + l.b - l.a, 0) / (box.y1 - box.y0);
      // узкая полоска у самого края пустая: тоже скругление, даже если строк с ним много
      const strip = [[box.x0, x], [x, box.x1]].find(([a, b]) => b - a < 25);
      const empty = strip && !near.some((p) => p.x0 >= strip[0] - 2 && p.x1 <= strip[1] + 2 && own.some((l) => p.y > l.a && p.y < l.b));
      if (share > 0.6 && !(empty && share < 0.95)) return true;
      const [a, b] = [near.filter((p) => p.x0 >= left - 2 && p.x1 <= x + 2), near.filter((p) => p.x0 >= x - 2 && p.x1 <= right + 2)];
      return a.some((p) => b.some((q) => own.some((l) => p.y > l.a && p.y < l.b && q.y > l.a && q.y < l.b)));
    };
    const xs = spots([box.x0, box.x1, ...V.map((l) => l.x)]).filter((x) => x - box.x0 < 3 || box.x1 - x < 3 || real(x));
    const ys = spots([box.y0, box.y1, ...H.map((l) => l.y)]);
    const [nc, nr] = [xs.length - 1, ys.length - 1];
    if (nc < 1 || nr < 1 || nc * nr < 2 || nc * nr > 20000) continue;
    const inside = letters.filter((p) => !p.used && !p.turned && p.x0 + p.x1 > 2 * box.x0 && p.x0 + p.x1 < 2 * box.x1 && p.y - p.size * 0.3 > box.y0 && p.y - p.size * 0.3 < box.y1);
    // нет линии между клетками, значит это одна клетка
    const cell = Array.from({ length: nr * nc }, (_, i) => i);
    const top = (i) => (cell[i] === i ? i : (cell[i] = top(cell[i])));
    const wall = (list, k, pos, mid) => list.some((l) => Math.abs(l[k] - pos) < 3.5 && l.a < mid && l.b > mid);
    for (let r = 0; r < nr; r++)
      for (let c = 0; c < nc; c++) {
        const [mx, my] = [(xs[c] + xs[c + 1]) / 2, (ys[r] + ys[r + 1]) / 2];
        if (c + 1 < nc && !wall(V, "x", xs[c + 1], my)) cell[Math.max(top(r * nc + c), top(r * nc + c + 1))] = Math.min(top(r * nc + c), top(r * nc + c + 1));
        if (r + 1 < nr && !wall(H, "y", ys[r + 1], mx)) cell[Math.max(top(r * nc + c), top((r + 1) * nc + c))] = Math.min(top(r * nc + c), top((r + 1) * nc + c));
      }
    const boxes = new Map();
    for (let r = 0; r < nr; r++)
      for (let c = 0; c < nc; c++) {
        const k = top(r * nc + c);
        const b = boxes.get(k) ?? { r0: r, r1: r, c0: c, c1: c, own: [] };
        boxes.set(k, { ...b, r0: Math.min(b.r0, r), r1: Math.max(b.r1, r), c0: Math.min(b.c0, c), c1: Math.max(b.c1, c) });
      }
    const find = (l, x) => Math.max(0, Math.min(l.length - 2, l.findLastIndex((e) => e <= x)));
    for (const p of inside) boxes.get(top(find(ys, p.y - p.size * 0.3) * nc + find(xs, (p.x0 + p.x1) / 2))).own.push(p);
    const full = [...boxes.values()].filter((b) => b.own.length);
    if (boxes.size < 2 || full.length < 2) continue;
    // рамка вокруг текста или одна колонка плашек это не таблица
    const cols = new Set(full.map((b) => b.c0)).size;
    if (cols < 2 && !(full.length >= 3 && full.every((b) => b.own.reduce((n, p) => n + p.s.length, 0) < 80))) continue;
    // сетка графика: клеток много, а подписей почти нет
    if (full.length < boxes.size * 0.15) continue;
    // линии только снаружи, а внутри одной клетки много рядов чисел: ряды и колонки ищем по самим строкам
    const packed = full.some((b) => toLines(b.own).filter((l) => /^[-−(]?\d[\d\s.,]*%?\)?$/.test(l.text.split(/\s{2,}/)[0])).length >= 3 || (b.c1 > b.c0 && toLines(b.own).filter((l) => cellsOf(l).length > 1 && /\d/.test(l.text)).length >= 3));
    out.push({ box, nr, nc, xs, h: H, packed, cells: [...boxes.values()], own: inside });
  }
  // таблица внутри клетки другой таблицы не считается дважды
  return out.filter((g) => !out.some((o) => o !== g && o.nr * o.nc > g.nr * g.nc && g.box.x0 >= o.box.x0 - 2 && g.box.x1 <= o.box.x1 + 2 && g.box.y0 >= o.box.y0 - 2 && g.box.y1 <= o.box.y1 + 2));
}

// Таблица, где есть только черты между рядами, а текст в клетках в несколько строк: каждая полоса это один ряд
export function bands(h, letters, taken) {
  const out = [];
  const free = h.filter((l) => l.b - l.a > 100 && !taken.some((g) => l.y > g.box.y0 - 3 && l.y < g.box.y1 + 3 && l.a < g.box.x1 && l.b > g.box.x0)).sort(by("y"));
  const seen = new Set();
  for (const first of free) {
    if (seen.has(first)) continue;
    let H = free.filter((l) => Math.abs(l.a - first.a) < 2 && Math.abs(l.b - first.b) < 2);
    H.forEach((l) => seen.add(l));
    const own = letters.filter((p) => !p.used && !p.turned && p.x0 > first.a - 3 && p.x1 < first.b + 3);
    const row = (a, b) => own.filter((p) => p.y - p.size * 0.3 > a && p.y - p.size * 0.3 < b);
    // над первой чертой тоже может быть ряд: строки сплошь до большого просвета
    const rows = (H, most = 99) => {
      const up = toLines(row(0, H[0].y)).reverse();
      let n = up.length && most && H[0].y - up[0].y < up[0].size * 3 ? 1 : 0;
      while (n && n < up.length && n < most && up[n - 1].y - up[n].y < up[n - 1].size * 1.9) n++;
      const top = n ? [{ a: up[n - 1].y - up[n - 1].size * 1.2, b: H[0].y, own: up.slice(0, n).flatMap((l) => l.own) }] : [];
      return [...top, ...H.slice(1).map((l, k) => ({ a: H[k].y, b: l.y, own: row(H[k].y, l.y) }))];
    };
    const cut = (list) => {
      const size = median(list.flatMap((b) => b.own.map((p) => p.size)));
      const spans = list.flatMap((b) => b.own).sort(by("x0"));
      const gaps = [];
      let end = spans[0].x1;
      for (const p of spans) {
        if (p.x0 - end > size) gaps.push((p.x0 + end) / 2);
        end = Math.max(end, p.x1);
      }
      const xs = [first.a, ...gaps, first.b];
      const used = xs.slice(1).map((x, c) => list.filter((b) => b.own.some((p) => p.x0 > xs[c] - 3 && p.x1 < x + 3)).length);
      return gaps.length && used.every((u) => u >= list.length * 0.5) && used.filter((u) => u >= list.length * 0.9).length > 1 ? xs : null;
    };
    // самая длинная цепочка полос, где у всех одни и те же колонки
    while (H.length >= 3) {
      let best = null;
      for (let i = 0; i + 2 < H.length && !best; i++)
        for (let j = H.length; j - i >= 3 && !best; j--) {
          let list = rows(H.slice(i, j));
          if (list.some((b) => !b.own.length)) continue;
          let xs = cut(list);
          for (const n of [1, 0]) if (!xs && list.length === j - i) xs = cut((list = rows(H.slice(i, j), n)));
          if (xs && list.length >= 3) best = { list, xs, j };
        }
      if (!best) break;
      const { list, xs, j } = best;
      const cells = list.flatMap((b, r) => xs.slice(1).map((x, c) => ({ r0: r, r1: r, c0: c, c1: c, own: b.own.filter((p) => p.x0 + p.x1 > 2 * xs[c] && p.x0 + p.x1 < 2 * x) })));
      // в полосе один ряд, если текст в её клетках перенесён; много полных строк с числами это уже несколько рядов
      const wraps = list.filter((_, r) => cells.some((c) => c.r0 === r && toLines(c.own).slice(1).some((l) => /^\p{Ll}/u.test(l.text)))).length;
      const many = list.some((b) => toLines(b.own).filter((l) => cellsOf(l, 0.5).length >= Math.min(4, xs.length - 1) && cellsOf(l, 0.5).slice(1).every((c) => /\d\S*$/.test(c.own.at(-1).s))).length >= 2);
      if (wraps >= list.length * 0.5 && !many) {
        const ys = [list[0].a, ...list.map((b) => b.b)];
        out.push({ box: { x0: first.a, x1: first.b, y0: ys[0], y1: ys.at(-1) }, nr: list.length, nc: xs.length - 1, xs, h: H, cells, own: list.flatMap((b) => b.own) });
      }
      H = H.slice(j);
    }
  }
  return out;
}

// ---------- 3. строки ----------
export function toLines(list) {
  const lines = [];
  for (const p of [...list].sort((a, b) => b.size - a.size || a.y - b.y)) {
    const mid = p.y - p.size * 0.3;
    const home = lines.filter((l) => mid > l.y - l.size * 0.95 && mid < l.y + l.size * 0.35 && Math.abs(p.y - l.y) < l.size * 0.62).sort((a, b) => Math.abs(p.y - a.y) - Math.abs(p.y - b.y))[0];
    if (home) home.own.push(p);
    else lines.push({ y: p.y, size: p.size, own: [p] });
  }
  for (const l of lines) {
    l.own.sort(by("x0"));
    l.x0 = l.own[0].x0;
    l.x1 = Math.max(...l.own.map((p) => p.x1));
    l.text = say(l.own, l);
    const n = l.own.reduce((s, p) => s + p.s.length, 0);
    l.bold = l.own.filter((p) => p.bold).reduce((s, p) => s + p.s.length, 0) > n * 0.8;
    l.math = l.own.filter((p) => p.math).reduce((s, p) => s + p.s.length, 0) / n;
  }
  return lines.sort(by("y"));
}

// Индексы и степени видны только по высоте строки: x₂ -> x_2, t² -> t^2
function say(own, line) {
  let out = "";
  let end = null;
  let prev = null;
  for (const p of own) {
    const small = p.size < line.size * 0.82;
    // индекс стоит после буквы обычного размера; мелкий текст рядом с мелким это просто мелкий текст
    const base = small && prev && prev.held;
    const mark = !base ? "" : p.x0 - end < line.size * 0.3 && p.y < line.y - line.size * 0.18 ? "^" : p.x0 - end < line.size * 0.3 && p.y > line.y + line.size * 0.06 ? "_" : "";
    if (mark) out += prev.mark === mark && p.x0 - end < 1 ? p.s : `${mark}${p.s.length > 1 ? `{${p.s}}` : p.s}`;
    else out += (end !== null && p.x0 - end > Math.min(line.size, p.size) * 0.14 ? " " : "") + p.s;
    p.mark = mark;
    p.held = !small || (base && p.x0 - end < line.size * 0.3);
    prev = p;
    end = Math.max(end ?? p.x1, p.x1);
  }
  return out;
}

const cellsOf = (l, gap = 0.95, fine = false) => {
  const out = [];
  for (const p of l.own) {
    const last = out.at(-1);
    // рядом с крупным заголовком приписка мелкая: просвет меряем по мелкому
    if (last && p.x0 - last.x1 < (fine ? Math.max(l.size * 0.8, Math.min(l.size, p.size, last.own.at(-1).size)) : l.size) * gap) {
      last.x1 = Math.max(last.x1, p.x1);
      last.own.push(p);
    } else out.push({ x0: p.x0, x1: p.x1, own: [p] });
  }
  return out;
};

// ---------- 4. колонки текста ----------
// Ищем самый высокий пустой просвет, у которого с обеих сторон сплошной текст, а не ячейки таблицы.
export function columns(list, h = []) {
  if (list.length < 12) return [list];
  const runs = toLines(list).flatMap((l) => cellsOf(l, 0.9, true).map((c) => ({ ...c, y: l.y, size: l.size })));
  const [X0, X1] = [Math.min(...runs.map((r) => r.x0)), Math.max(...runs.map((r) => r.x1))];
  const W = X1 - X0;
  let best = null;
  for (let x = X0 + W * 0.15; x < X1 - W * 0.15; x += 2) {
    const cross = runs.filter((r) => r.x0 < x && r.x1 > x).map((r) => r.y).sort((a, b) => a - b);
    const edges = [-Infinity, ...cross, Infinity];
    for (let i = 1; i < edges.length; i++) {
      const band = runs.filter((r) => r.y > edges[i - 1] + 0.5 && r.y < edges[i] - 0.5);
      if (band.length < 8) continue;
      // черты поперёк просвета делят строки таблицы, у колонок текста их нет
      if (h.filter((l) => l.a < x - 10 && l.b > x + 10 && l.y > Math.min(...band.map((r) => r.y)) && l.y < Math.max(...band.map((r) => r.y))).length >= 2) continue;
      const sides = [band.filter((r) => r.x1 <= x), band.filter((r) => r.x0 >= x)];
      const rows = sides.map((s) => {
        const m = new Map();
        for (const r of s) m.set(Math.round(r.y / 3), [...(m.get(Math.round(r.y / 3)) ?? []), r]);
        return [...m.values()];
      });
      const span = sides.map((s) => [Math.min(...s.map((r) => r.x0)), Math.max(...s.map((r) => r.x1))]);
      if (span[1][0] - span[0][1] < median(band.map((r) => r.size)) * 0.9) continue;
      // мелкая приписка на полях: даты и пометки слева или справа от текста
      const sz = sides.map((s) => median(s.map((r) => r.size)));
      const chars = sides[0].map((r) => r.own.reduce((n, p) => n + p.s.length, 0));
      const rare = rows[0].length >= 2 && rows[1].length >= 7 && rows[0].length <= rows[1].length * 0.3 && median(chars) >= 5 && rows.every((rr) => rr.filter((r) => r.length > 1).length <= rr.length * 0.05);
      const small = sz[0] < sz[1] * 0.88 || rare ? 0 : sz[1] < sz[0] * 0.88 ? 1 : -1;
      const letters_ = (rr) => median(rr.map((r) => r.reduce((n, c) => n + c.own.reduce((q, p) => q + p.s.length, 0), 0)));
      // у самого текста левый край ровный: заголовки по центру это не текст с приписками
      const even = small >= 0 && sides[1 - small].filter((r) => Math.abs(r.x0 - span[1 - small][0]) < 2).length >= rows[1 - small].length * 0.5;
      const margin = even && rows[small].length >= 2 && rows[1 - small].length >= 5 && span[small][1] - span[small][0] < W * 0.25 && letters_(rows[1 - small]) >= 16 && letters_(rows[small]) >= 4 && rows.every((rr) => rr.every((r) => r.length <= 2));
      if (!margin && (Math.min(rows[0].length, rows[1].length) < 3 || Math.max(rows[0].length, rows[1].length) < 6)) continue;
      const prose = margin || rows.every((rr, k) => {
        const w = span[k][1] - span[k][0];
        if (w < W * 0.17) return false;
        const filled = rr.filter((r) => r.length <= 4 && r.reduce((n, c) => n + c.x1 - c.x0, 0) > w * 0.7);
        return filled.length >= rr.length * 0.5 && median(filled.map((r) => r.reduce((n, c) => n + c.own.reduce((q, p) => q + p.s.length, 0), 0))) >= 16;
      });
      if (!prose) continue;
      const tall = Math.max(...band.map((r) => r.y)) - Math.min(...band.map((r) => r.y));
      if (!best || tall > best.tall + 1) best = { tall, from: edges[i - 1], to: edges[i], x, notes: margin && small === 0 ? sides[0].sort(by("y")) : null };
    }
  }
  if (!best) return [list];
  const part = (f) => list.filter(f);
  const mid = (p) => (p.x0 + p.x1) / 2;
  const slack = 2;
  if (best.notes) {
    // каждая приписка слева идёт перед тем куском текста, рядом с которым она начинается
    const n = best.notes;
    const starts = n.filter((r, k) => !k || r.y - n[k - 1].y > r.size * 2.5).map((r) => r.y - r.size * 1.2);
    const all = [-Infinity, ...starts, Infinity];
    const inside = (p) => p.y > best.from + slack && p.y < best.to - slack;
    const out = all.slice(1).flatMap((to, k) => [true, false].map((left) => part((p) => inside(p) && p.y >= all[k] && p.y < to && mid(p) < best.x === left)));
    return [part((p) => p.y <= best.from + slack), ...out, part((p) => p.y >= best.to - slack)].filter((x) => x.length).flatMap((x) => (x.length < list.length ? columns(x, h) : [x]));
  }
  return [part((p) => p.y <= best.from + slack), part((p) => p.y > best.from + slack && p.y < best.to - slack && mid(p) < best.x), part((p) => p.y > best.from + slack && p.y < best.to - slack && mid(p) >= best.x), part((p) => p.y >= best.to - slack)].filter((x) => x.length).flatMap((x) => columns(x, h));
}

// ---------- 5. таблицы без линий ----------
const topOf = (l) => l.pile?.[0].y ?? l.y;
const endOf = (l) => l.pile?.at(-1).y ?? l.y;
// Описание в две строки, а время и сумма стоят по его середине: базовые линии чередуются теснее, чем бывает в тексте.
// Значит это один ряд таблицы.
function pile(lines) {
  const out = [];
  const apart_ = (a, b) => a.own.every((p) => b.own.every((q) => p.x1 < q.x0 || p.x0 > q.x1));
  for (let i = 0; i < lines.length; i++) {
    let j = i;
    const ok = (a, b) => b && !a.grid && !b.grid && !a.mathy && !b.mathy && b.y - a.y < Math.min(a.size, b.size) * 0.95 && apart_(a, b);
    while (ok(lines[j], lines[j + 1])) j++;
    const group = lines.slice(i, j + 1);
    const own = group.flatMap((l) => l.own).sort(by("x0"));
    const one = { ...group[Math.floor(group.length / 2)], own, x0: Math.min(...group.map((l) => l.x0)), x1: Math.max(...group.map((l) => l.x1)), pile: group };
    if (j > i && cellsOf(one).length >= 3) {
      one.text = group.map((l) => l.text).join(" ");
      out.push(one);
      i = j;
    } else out.push(lines[i]);
  }
  return out;
}
// Ряд ниже стоит в тех же колонках: левые или правые края совпадают хотя бы у трёх клеток. Тогда просвет под шапкой не конец таблицы.
const under = (top, next) => top.length >= 3 && next.some((r) => r.length >= 3 && r.filter((c) => top.some((t) => Math.abs(t.x0 - c.x0) < 2 || Math.abs(t.x1 - c.x1) < 2)).length >= 3);
const byWord = (p) => {
  const each = (p.x1 - p.x0) / p.s.length;
  return [...p.s.matchAll(/\S+/g)].map((m) => ({ ...p, s: m[0], x0: p.x0 + m.index * each, x1: p.x0 + (m.index + m[0].length) * each }));
};
const LIST = /^(?:[-–—•·●○▪*‣◦]|\(?\d{1,3}(?:\.\d{1,3})*[.)]?|\(?[a-zа-яё][.)])$/i;
const LEADER = /(?:\.\s?){4,}|…{2,}/;

export function aligned(lines, h) {
  const out = [];
  const rows = lines.map((l) => (l.grid || l.mathy || LEADER.test(l.text) ? [] : cellsOf(l)));
  let i = 0;
  while (i < lines.length) {
    if (rows[i].length < 2) { i++; continue; }
    // под рядом сплошная строка сразу через несколько его клеток: это растянутый текст, а не начало таблицы
    const below = lines[i + 1];
    if (below && rows[i + 1].length === 1 && below.y - lines[i].y < lines[i].size * 2 && !h.some((l) => l.y > lines[i].y && l.y < below.y - below.size * 0.3) && rows[i].filter((c) => c.x0 < below.x1 && c.x1 > below.x0).length > 1) { i++; continue; }
    let j = i;
    const reach = (most) => {
      j = i;
      for (let k = i + 1; k < lines.length && k <= j + most; k++) {
        // строка другого кегля это заголовок, а не ряд
        if (lines[k].size > lines[i].size * 1.15 && lines[k].size > lines[k - 1].size * 1.15 && rows[k].length < 3) break;
        const [step, big] = [topOf(lines[k]) - endOf(lines[k - 1]), Math.max(lines[k].size, lines[k - 1].size)];
        if (lines[k].grid || (step > Math.max(big * 3.2, 24) && !(step < big * 6 && under(rows[j], rows.slice(k, k + 4))))) break;
        if (rows[k].length >= 2) j = k;
      }
      return lines.slice(i, j + 1);
    };
    const between = (l) => h.filter((q) => q.y > l[0].y && q.y < l.at(-1).y && q.a < l[0].x0 + 12 && q.b > l[0].x0 + 12);
    const whole = () => {
      const own = reach(2);
      const cols = own.length > 1 && slots(own, rows.slice(i, i + own.length), between(own).length >= 3);
      // клетка в несколько строк, а соседние стоят по её середине: между полными рядами много одиночных строк
      let far = reach(7);
      // дальше может стоять итог или заголовок следующей таблицы: смотрим до первой строки не из той же колонки
      const ones = far.flatMap((l, k) => (rows[i + k].length === 1 ? [k] : []));
      let stop = ones.find((k) => Math.abs(far[k].x0 - far[ones[0]].x0) > 2);
      if (stop && !stacked(far, rows.slice(i, i + far.length))) {
        while (stop > 1 && rows[i + stop - 1].length < 2) stop--;
        far = far.slice(0, stop);
      }
      if (far.length > own.length || !cols) {
        const rr = rows.slice(i, i + far.length);
        // одиночная строка поперёк колонок или левее таблицы это текст между таблицами
        const x0 = Math.min(...rr.filter((x) => x.length > 1).flat().map((c) => c.x0));
        const stray = (cols) => far.some((l, k) => rr[k].length === 1 && (l.x0 < x0 - l.size || cols.some((g) => l.x0 < g - 1 && l.x1 > g + 1)));
        let wide = (between(far).length >= 3 || stacked(far, rr)) && slots(far, rr, true);
        if (wide && stray(wide)) wide = null;
        if (wide && (!cols || wide.length >= cols.length)) return [far, wide];
      }
      return [own, cols];
    };
    // строки итогов под таблицей лежат поперёк колонок и склеивают их: без них колонок видно больше
    const best = () => {
      const [own, cols] = whole();
      const most = (n) => Math.max(...rows.slice(i, i + n).map((r) => r.length));
      for (let cut = own.length - 1; cut > 1 && own.length - cut <= 4 && rows[i + cut].length < most(cut); cut--) {
        const part = own.slice(0, cut);
        const rr = rows.slice(i, i + cut);
        const more = slots(part, rr, between(part).length >= 3 || stacked(part, rr));
        if (more && more.length > (cols ? cols.length : 1)) return [part, more];
      }
      // строка текста между двумя таблицами склеивает их в одну: до неё колонок видно больше
      for (let cut = 3; cut < own.length - 1; cut++) {
        if (rows[i + cut].length !== 1 || rows[i + cut - 1].length < 2) continue;
        const [part, rr] = [own.slice(0, cut), rows.slice(i, i + cut)];
        const more = slots(part, rr, between(part).length >= 3 || stacked(part, rr));
        if (more && more.length > (cols ? cols.length : 1) + 1) return [part, more];
      }
      return [own, cols];
    };
    let [own, cols] = best();
    if (rows[i + 1]?.length > rows[i].length) {
      // первая строка бывает заголовком над таблицей: без неё колонок видно больше
      i++;
      const [own1, cols1] = best();
      if (cols1 && cols1.length > (cols ? cols.length : 0)) [own, cols] = [own1, cols1];
      else i--;
    }
    if (cols) {
      // рядом сплошные строки с теми же ровными краями: это растянутый по ширине текст, а просветы в нём случайные
      const last = i + own.length;
      const plain = [i - 3, i - 2, i - 1, last, last + 1, last + 2, ...own.map((_, k) => i + k)].filter((k) => rows[k]?.length === 1).map((k) => lines[k]);
      const twin = (p) => own.filter((l) => Math.abs(l.x0 - p.x0) < 1.5 && Math.abs(l.x1 - p.x1) < 1.5 && Math.abs(l.size - p.size) < 0.6).length >= Math.max(1, (own.length - 1) * 0.5);
      if (plain.some(twin) && Math.max(...own.slice(1).map((l, k) => l.y - own[k].y)) < own[0].size * 2) cols = null;
    }
    if (cols) j = i + own.length - 1;
    if (cols) {
      // края той же клетки выше первого и ниже последнего полного ряда
      const col = (x) => cols.filter((g) => g < x).length;
      const inner = (l) => l && !l.grid && !l.mathy && rows[lines.indexOf(l)].length === 1 && col(l.x0 + 1) === col(l.x1 - 1) && col(l.x0) > 0;
      const near = (p, q) => q.y - p.y < Math.max(p.size, q.size) * 1.75 && !h.some((x) => x.y > p.y + 1 && x.y < q.y - q.size * 0.3);
      while (i > 0 && !(out.at(-1)?.to >= i - 1) && inner(lines[i - 1]) && near(lines[i - 1], lines[i]) && lines.slice(i, j + 1).some((l) => inner(l) && Math.abs(l.x0 - lines[i - 1].x0) < 2)) i--;
      while (inner(lines[j + 1]) && near(lines[j], lines[j + 1]) && lines.slice(i, j + 1).some((l) => inner(l) && Math.abs(l.x0 - lines[j + 1].x0) < 2)) j++;
      own = lines.slice(i, j + 1);
    }
    if (cols) {
      // шапка прямо над таблицей: слова в ней стоят тесно, но каждое над своей колонкой
      const up = lines[i - 1];
      if (up && !up.grid && !(out.at(-1)?.to >= i - 1) && own[0].y - up.y < Math.max(up.size * 1.6, (own[1].y - own[0].y) * 1.3) && !/[.:;,]$/.test(up.text) && !cellsOf(own[0]).every((c) => !/\d/.test(c.own.at(-1).s))) {
        const col = (x) => cols.filter((g) => g < x).length;
        const words = up.own.flatMap(byWord);
        if (words.every((w) => col(w.x0 + 1) === col(w.x1 - 1)) && new Set(words.map((w) => col((w.x0 + w.x1) / 2))).size >= Math.max(2, cols.length)) i--;
      }
      out.push({ from: i, to: j, cols, rules: h.filter((l) => l.y > own[0].y - own[0].size * 2 && l.y < own.at(-1).y + own[0].size * 1.5 && l.a < own[0].x1 && l.b > own[0].x0) });
      i = j + 1;
    } else i++;
  }
  return out;
}

// Одиночные строки стоят друг под другом внутри одной колонки и не задевают соседние клетки полных рядов
function stacked(lines, rows) {
  const single = lines.filter((_, k) => rows[k].length === 1);
  const full = rows.filter((x) => x.length >= 3);
  if (!single.length || full.length < 2) return false;
  const x = median(single.map((l) => l.x0));
  const right = Math.max(...single.map((l) => l.x1));
  if (x < Math.min(...full.flat().map((c) => c.x0)) + lines[0].size * 2 || single.some((l) => Math.abs(l.x0 - x) > 2)) return false;
  return rows.every((q) => q.length === 1 || q.every((c) => c.x1 < x || c.x0 > right || Math.abs(c.x0 - x) < 2));
}

// Границы колонок: полосы, где почти во всех строках пусто.
// sure: между рядами проведены черты, значит это точно таблица
function slots(lines, rows, sure = false) {
  const many = rows.filter((r) => r.length >= 2);
  if (many.length < 2) return null;
  if (!sure && many.length < lines.length * 0.5) return null;
  if (sure) many.push(...rows.filter((x) => x.length === 1));
  const size = median(lines.map((l) => l.size));
  const edges = [...new Set(many.flatMap((r) => r.flatMap((c) => [c.x0, c.x1])))].sort((a, b) => a - b);
  const allowed = many.length >= 5 ? Math.floor(many.length * 0.15) : 0;
  const cuts = [];
  for (let k = 1; k < edges.length; k++) {
    const [a, b] = [edges[k - 1], edges[k]];
    const hit = many.filter((r) => r.some((c) => c.x0 < b - 0.01 && c.x1 > a + 0.01)).length;
    if (hit > allowed) continue;
    const last = cuts.at(-1);
    if (last && last.b === a) last.own.push({ a, b, hit });
    else cuts.push({ a, own: [{ a, b, hit }] });
    cuts.at(-1).b = b;
  }
  // в просвете берём самое пустое место: шапка бывает шире своей колонки
  const gaps = cuts.filter((c) => c.b - c.a >= size * 0.55).map((c) => {
    const least = Math.min(...c.own.map((x) => x.hit));
    const core = c.own.filter((x) => x.hit === least).sort((p, q) => q.b - q.a - (p.b - p.a))[0];
    return (core.a + core.b) / 2;
  });
  if (!gaps.length) return null;
  const n = gaps.length + 1;
  const col = (c) => gaps.filter((g) => g < (c.x0 + c.x1) / 2).length;
  const used = Array.from({ length: n }, (_, k) => many.filter((r) => r.some((c) => col(c) === k)).length);
  if (n === 2 && many.length < 3) return null;
  if (n === 2) {
    const first = many.map((r) => r.filter((c) => col(c) === 0).map((c) => c.own.map((p) => p.s).join(" ")).join(" "));
    if (!sure && first.filter((s) => !s || LIST.test(s)).length > first.length * 0.6) return null;
  }
  if (used.filter((u) => u >= many.length * 0.4).length < 2) return null;
  // растянутый по ширине текст тоже бывает с просветами, но он занимает почти всю строку
  const wide1 = Math.max(...lines.map((l) => l.x1)) - Math.min(...lines.map((l) => l.x0));
  const dense = many.filter((r) => r.reduce((k, c) => k + c.x1 - c.x0, 0) > wide1 * 0.78).length;
  const plain = many.filter((r) => r.filter((c) => /\d/.test(c.own.at(-1).s)).length < 2).length;
  if (!sure && dense > many.length * 0.5 && plain > many.length * 0.5) return null;
  const [x0, x1] = [Math.min(...lines.map((l) => l.x0)), Math.max(...lines.map((l) => l.x1))];
  const flush = lines.filter((l) => l.x0 - x0 < 1.5 && x1 - l.x1 < 1.5).length; // оба края ровные: это выключка по ширине
  const open = many.filter((r) => r.length < 2 || Math.max(...r.slice(1).map((c, k) => c.x0 - r[k].x1)) > size * 3).length;
  const spread = sure || open > many.length * 0.85; // между словами таких просветов не бывает
  if (!spread && flush > lines.length * 0.6 && plain > many.length * 0.6 && !lines[0].bold) return null;
  if (many.length < 4 && plain === many.length && !many.every((r) => r.length === n)) return null;
  if (many.length < 4 && plain === many.length && !lines[0].bold) return null;
  // строка сплошного текста попала между рядами
  const wide = sure ? 0 : lines.filter((l, k) => rows[k].length < 2 && l.x1 - l.x0 > (lines[0].x1 - lines[0].x0) * 0.8).length;
  return wide > lines.length * 0.2 ? null : gaps;
}

// ---------- 6. слова на стыке строк ----------
const KEEP = /-(?:то|либо|нибудь|ка|таки)$/i;
export function joinWords(parts, words, unsure = () => {}) {
  let out = "";
  for (const t of parts) {
    const m = /([\p{L}\d]+)[-\u00ad\u2010]$/u.exec(out);
    const n = /^([\p{Ll}]+)/u.exec(t);
    if (out.endsWith("\u00ad")) out = out.slice(0, -1) + t;
    else if (m && n && !/\d$/.test(m[1])) {
      const [solid, dash] = [m[1] + n[1], `${m[1]}-${n[1]}`];
      const low = (s) => s.toLowerCase();
      const keep = KEEP.test(dash) || /^(?:кое|юго|северо)$/i.test(m[1]) || (/^по$/i.test(m[1]) && /(?:[сц]ки|[оеё]му)$/i.test(t.match(/^\p{L}+/u)?.[0] ?? "")) || ((words.get(low(dash)) ?? 0) > (words.get(low(solid)) ?? 0));
      if (!keep && !words.get(low(solid))) unsure(solid, dash);
      out = keep ? out + t : out.slice(0, -1) + t;
    } else out += (out && !/[-/]$/.test(out) ? " " : m && !n ? "" : out ? " " : "") + t;
  }
  return out;
}

// ---------- 7. документ целиком ----------
const MATH = /[=≈≠≤≥∑∏∫√±×÷∂∞∈]/;
const isFormula = (l) => l.text.length < 160 && ((l.math > 0.25 && MATH.test(l.text)) || (/[=≈≤≥]/.test(l.text) && /[_^×÷∑∫√±/*+−]/.test(l.text) && (l.text.match(/\p{L}{4,}/gu)?.length ?? 0) <= 1));
// Строка, где слов почти нет, а знаков и символов много. Короткий обломок рядом с формулой это её этаж.
function markMath(lines) {
  const wordy = (l) => l.text.match(/\p{L}{4,}/gu)?.length ?? 0;
  for (const l of lines) l.mathy = !l.grid && l.text.length < 160 && ((l.math > 0.35 && wordy(l) <= 1 && l.text.length > 2) || (isFormula(l) && wordy(l) <= 1));
  for (let again = true; again;) {
    again = false;
    lines.forEach((l, i) => {
      if (l.grid || l.mathy || wordy(l) || l.text.length > 40 || !(l.math > 0.1 || /[()⊤ˆ∑∏]/.test(l.text))) return;
      if ([lines[i - 1], lines[i + 1]].some((x) => x?.mathy && Math.abs(x.y - l.y) < l.size * 2)) again = l.mathy = true;
    });
  }
}
const mask = (s) => s.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

export async function read(lib, pdf, { ocr = null, ask: model = null, questions = 40, name = "", tick = () => {} } = {}) {
  // модель на своём компьютере думает над вопросом секунды, поэтому вопросов на документ не больше questions, остальные идут в сомнения
  let asked_ = 0;
  const ask = model && (async (q) => (asked_++ < questions ? model(q) : null));
  const doubts = [];
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const ops = await page.getOperatorList();
    let own = await letters(page, ops, view);
    let { h, v, pics } = rules(lib, ops, view);
    const area = view.width * view.height;
    const picture = pics.some((p) => (p.x1 - p.x0) * (p.y1 - p.y0) > area * 0.45);
    let scan = false;
    let reread = null;
    const letters_ = own.map((p) => p.s).join("");
    const strange = (letters_.match(STRANGE)?.length ?? 0) / (bare(letters_).length || 1);
    const mute = bare(letters_).length < 20 && pics.length && (picture || !own.length);
    if (mute || strange > 0.2) {
      if (ocr) {
        if (!mute) doubts.push({ где: `стр. ${n}`, что: "текст в файле зашифрован шрифтом, поэтому страница прочитана как картинка" });
        const got = await ocr(page, n);
        scan = true;
        own = got.letters;
        ({ h, v } = got);
        reread = got.reread;
        if (own.length) doubts.push({ где: `стр. ${n}`, что: `страница прочитана с картинки, средняя уверенность ${Math.round(own.reduce((s, p) => s + p.sure, 0) / own.length)}%` });
      } else doubts.push({ где: `стр. ${n}`, что: mute ? "на странице только картинка, а читать картинки сейчас нечем" : "вместо букв в файле значки: шрифт не говорит, что это за буквы. Нужно чтение с картинки", важно: true });
    }
    pages.push({ n, w: view.width, h: view.height, own, h_: h, v, scan, reread, pics: pics.filter((p) => !scan && (p.x1 - p.x0) * (p.y1 - p.y0) > area * 0.01) });
    page.cleanup?.();
    tick(n, pdf.numPages);
  }
  const total = pages.reduce((s, p) => s + p.own.reduce((k, x) => k + bare(x.s).length, 0), 0);

  // колонтитулы: одинаковое на том же месте нескольких страниц. Числа могут отличаться только как номера страниц,
  // иначе это данные: первая строка таблицы на каждой странице тоже похожа на соседние
  const digits = (l) => (l.text.match(/\d+/g) ?? []).map(Number);
  const running = [];
  const all = pages.map((p) => toLines(p.own.filter((x) => !x.turned)));
  const zone = pages.map((p, i) => all[i].filter((l) => l.y < p.h * 0.1 || l.y > p.h * 0.9));
  const seen = new Map();
  zone.forEach((ls, i) => ls.forEach((l) => {
    const k = `${mask(l.text)}@${Math.round(l.y / 6)}`;
    seen.set(k, (seen.get(k) ?? new Map()).set(i, digits(l)));
  }));
  zone.forEach((ls, i) => {
    for (const l of ls) {
      const k = Math.round(l.y / 6);
      const mine = digits(l);
      const same = (theirs, q) => theirs.length === mine.length && theirs.every((d, n) => d === mine[n] || d - mine[n] === q - i);
      const times = Math.max(...[k - 1, k, k + 1].map((y) => [...(seen.get(`${mask(l.text)}@${y}`) ?? [])].filter(([q, d]) => same(d, q)).length));
      const alone = l.text.replace(/[-–—\s]/g, "") === String(i + 1);
      l.running = (times >= 2 && times >= Math.min(3, pages.length * 0.3)) || alone;
    }
    // колонтитул стоит у самого края: если дальше к краю есть обычный текст, это повтор внутри страницы, например шапка таблицы
    const mid = pages[i].h / 2;
    const touch = (l) => all[i].some((q) => q !== l && !q.running && Math.abs(q.y - l.y) > 1 && (q.y - l.y) * (l.y < mid ? 1 : -1) > 0 && Math.abs(q.y - l.y) < Math.max(q.size, l.size) * 1.5 && q.x0 < l.x1 && q.x1 > l.x0);
    // вплотную к тексту колонтитулы не ставят: это первая или последняя строка самого текста, просто одинаковая на разных страницах
    for (const l of [...ls].sort((a, b) => Math.abs(b.y - mid) - Math.abs(a.y - mid)).reverse()) if (l.running && touch(l)) l.running = false;
    for (const l of ls) {
      if (l.running && !ls.some((q) => !q.running && (l.y < mid ? q.y < l.y - 1 : q.y > l.y + 1))) {
        l.own.forEach((p) => (p.used = true));
        running.push({ текст: l.text, страница: i + 1 });
      }
    }
  });

  // словарь самого документа решает, был ли дефис настоящим
  const words = new Map();
  for (const p of pages) for (const x of p.own) for (const w of x.s.toLowerCase().match(/[\p{L}\d]+(?:-[\p{L}\d]+)*(?!-?$)/gu) ?? []) words.set(w, (words.get(w) ?? 0) + 1);

  // слово прочитано неуверенно, а в документе есть почти такое же, прочитанное уверенно: выбор из двух
  const firm = new Map();
  for (const p of pages) if (p.scan) for (const x of p.own) if (x.sure >= 88) for (const w of x.s.toLowerCase().match(/\p{L}{5,}/gu) ?? []) firm.set(w, (firm.get(w) ?? 0) + 1);
  for (const p of pages) if (p.scan) for (const x of p.own) {
    const w = x.s.match(/\p{L}{4,}/u)?.[0];
    if (x.sure >= 80 || (w && firm.has(w.toLowerCase()))) continue;
    const like = w && [...firm.keys()].filter((k) => Math.abs(k.length - w.length) <= 2 && apart(k, w.toLowerCase()) <= (w.length > 7 ? 2 : 1)).sort((a, b) => apart(a, w.toLowerCase()) - apart(b, w.toLowerCase()))[0];
    if (!like) { x.odd = x.sure < 60; continue; }
    const fix = /^\p{Lu}/u.test(w) ? like[0].toUpperCase() + like.slice(1) : like;
    const near_ = p.own.slice(Math.max(0, p.own.indexOf(x) - 6), p.own.indexOf(x) + 7).map((y) => (y === x ? "___" : y.s)).join(" ");
    const say = ask ? await ask(Q.word(near_, fix, w)) : null;
    if (say === 0) {
      x.was = x.s;
      x.s = x.s.replace(w, fix);
      doubts.push({ где: `стр. ${p.n}`, что: `прочитано «${w}», по смыслу выбрано «${fix}»`, мелочь: true });
    } else if (say === null) x.odd = fix;
  }

  // размер основного текста: сплошные строки вне таблиц, где знаков больше всего
  const sizes = new Map();
  for (const p of pages) {
    p.found = grids(p.h_, p.v, p.own.filter((x) => !x.used));
    for (const g of p.found) g.own.forEach((x) => (x.used = true));
    const more = p.scan ? [] : bands(p.h_, p.own.filter((x) => !x.used), p.found);
    for (const g of more) g.own.forEach((x) => (x.used = true));
    p.found.push(...more);
    for (const l of toLines(p.own.filter((x) => !x.used && !x.turned)))
      if (l.text.length > 40) sizes.set(Math.round(l.size * 2) / 2, (sizes.get(Math.round(l.size * 2) / 2) ?? 0) + l.text.length);
  }
  const main = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? median(pages.flatMap((p) => p.own.map((x) => x.size)));

  // если жирным набран сам текст, жирность больше не признак заголовка
  const long = pages.flatMap((p) => toLines(p.own.filter((x) => !x.used && !x.turned))).filter((l) => l.text.length > 40);
  const allBold = long.length > 0 && long.filter((l) => l.bold).length > long.length * 0.5;
  const blocks = [];
  const hyphens = [];
  const text = (parts, where) => joinWords(parts, words, (solid, dash) => hyphens.push({ solid, dash, where }));
  for (const p of pages) {
    let line = 0;
    const where = (a, b = a) => ({ страница: p.n, строки: [a, b] });
    const free = p.own.filter((x) => !x.used);
    const found = p.found;
    // таблица остаётся в потоке одной «буквой» своего размера, поэтому порядок чтения не ломается
    const flow = [...free.filter((x) => !x.used && !x.turned), ...found.map((g) => ({ s: "▦", grid: g, x0: g.box.x0, x1: g.box.x1, y: g.box.y0 + 1, size: 0.01 }))];
    for (const region of columns(flow, p.h_)) {
      const gridOf = region.filter((x) => x.grid);
      const lines = [...toLines(region.filter((x) => !x.grid)), ...gridOf.map((x) => ({ grid: x.grid, y: x.y, x0: x.x0, x1: x.x1, own: [], text: "", size: 10 }))].sort(by("y"));
      markMath(lines);
      const rowsUp = pile(lines);
      const loose = aligned(rowsUp, p.h_);
      // что не вошло в таблицы, возвращается обычными строками
      const taken = new Set(loose.flatMap((t) => Array.from({ length: t.to - t.from + 1 }, (_, k) => rowsUp[t.from + k])));
      const flat_ = rowsUp.flatMap((l) => (l.pile && !taken.has(l) ? l.pile : [l]));
      for (const t of loose) [t.from, t.to] = [flat_.indexOf(rowsUp[t.from]), flat_.indexOf(rowsUp[t.to])];
      lines.splice(0, lines.length, ...flat_);
      const left = median(lines.filter((l) => !l.grid).map((l) => l.x0));
      const right = Math.max(...lines.map((l) => l.x1));
      // в строке хватало места для следующего слова, а его перенесли: это новая строка по замыслу, а не продолжение
      const near = (a, b) => a && b && !a.grid && !b.grid && Math.abs(a.x0 - b.x0) < 1.5 && Math.abs(a.size - b.size) < 0.6 && b.y - a.y < b.size * 2;
      const broken = (k) => {
        const [a, b] = [lines[k - 1], lines[k]];
        if (p.scan || !near(a, b)) return false;
        let [from, to] = [k - 1, k];
        while (near(lines[from - 1], lines[from])) from--;
        while (near(lines[to], lines[to + 1])) to++;
        const edge = Math.max(...lines.slice(from, to + 1).map((x) => x.x1));
        return edge - a.x1 > ((b.x1 - b.x0) * b.text.split(" ")[0].length) / b.text.length + b.size * 1.5;
      };
      const step = median(lines.slice(1).map((l, i) => l.y - lines[i].y).filter((d) => d > 2));
      let cur = null;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const t = loose.find((x) => x.from === i);
        if (l.grid || t) {
          cur = null;
          const s = l.grid ? sheet((l.grid.packed && unpack(l.grid, text)) || fromGrid(l.grid, text), { ...p, line }) : sheet(fromLines(lines.slice(t.from, t.to + 1), t, text), { ...p, line });
          line += s.lines;
          blocks.push({ вид: "таблица", где: where(s.first, line), sheet: s });
          if (t) i = t.to;
          continue;
        }
        line++;
        if (l.mathy) {
          // дроби, корни и суммы стоят в несколько этажей: держим их одной формулой и честно говорим, что порядок знаков условный
          let j = i;
          while (lines[j + 1]?.mathy && lines[j + 1].y - lines[j].y < l.size * 2.2) j++;
          const own = lines.slice(i, j + 1);
          const b = { вид: "формула", где: where(line, line + own.length - 1), parts: [own.map((x) => x.text).join(" ")], size: 0, рамка: [Math.min(...own.map((x) => x.x0)), own[0].y - l.size, Math.max(...own.map((x) => x.x1)), own.at(-1).y + 3].map(Math.round) };
          const floors = own.some((x, k) => k && x.y - own[k - 1].y < l.size * 1.05);
          if (floors) {
            b.этажи = true;
            doubts.push({ где: `стр. ${p.n}, строка ${line}`, что: "формула в несколько этажей: все знаки на месте, но порядок надо сверить с PDF" });
          }
          line += own.length - 1;
          blocks.push(b);
          cur = null;
          i = j;
          continue;
        }
        let kind = isFormula(l) ? "формула" : (l.size > main * (p.scan ? 1.3 : 1.12) || (l.bold && !allBold && l.text.length < 120 && l.size > main * 0.92)) && /[\p{L}\d]/u.test(l.text) && !/[;,]$/.test(l.text) ? "заголовок" : "абзац";
        const prev = lines[i - 1];
        if (kind === "заголовок" && l.size <= main * 1.12 && cur?.kind === "абзац" && /^\p{Ll}/u.test(l.text) && l.y - prev.y < step * 1.2) kind = "абзац";
        // «4.2. » в начале строки бывает и посреди абзаца: пункт начинается после короткой строки или с другим отступом
        const inside = cur && prev && !/^[^\p{L}\d(]/u.test(l.text) && l.x0 - prev.x0 < 1.5 && prev.x0 - l.x0 < l.size * 3 && right - prev.x1 < l.size * 1.5 && l.y - prev.y < step * 1.2;
        const mark = LIST.test(l.text.split(" ")[0]) && l.text.includes(" ") && !inside;
        const glued = cur && cur.kind === kind && kind !== "формула" && !mark && !(kind === "абзац" && broken(i)) && l.y - prev.y < Math.max(step * 1.35, l.size * 1.5) &&
          (kind === "заголовок" ? Math.abs(l.size - prev.size) < 0.6 && l.bold === prev.bold : !(l.x0 > cur.left + l.size * 0.7 && prev.x0 < l.x0 - l.size * 0.7) && !(prev.x1 < right - (right - left) * 0.25 && /[.!?:;]$/.test(prev.text)));
        if (glued) {
          cur.parts.push(l.text);
          cur.left = Math.min(cur.left, l.x0);
          cur.b.где.строки[1] = line;
        } else {
          cur = { kind, parts: [l.text], left: l.x0, b: { вид: kind, где: where(line), size: Math.round(l.size * 2) / 2 + (l.bold ? 0.25 : 0), x0: l.x0, full: right, edge: left } };
          blocks.push(cur.b);
        }
        cur.b.parts = cur.parts;
        cur.b.last = l;
        if (p.scan) for (const x of l.own) if (x.odd) doubts.push({ где: `стр. ${p.n}, строка ${line}`, что: `неуверенно прочитано: «${x.s}»${x.odd === true ? "" : `, может быть «${x.odd}»`}`, уверенность: Math.round(x.sure) });
      }
    }
    const turned = free.filter((x) => x.turned && !x.used);
    if (turned.length) {
      blocks.push({ вид: "абзац", где: where(++line), parts: [turned.map((x) => x.s).join(" ")], size: 0, повёрнут: true });
      doubts.push({ где: `стр. ${p.n}`, что: "повёрнутый текст собран в конец страницы, порядок слов мог нарушиться" });
    }
    p.pics.forEach((x, i) => blocks.push({ вид: "картинка", где: where(line), текст: "", рамка: [x.x0, x.y0, x.x1, x.y1].map(Math.round), имя: `картинка ${i + 1}` }));
  }

  // крупный шрифт на несколько строк это не заголовок, а врезка
  for (const b of blocks) if (b.вид === "заголовок" && (b.parts.join(" ").length > 200 || (b.parts.length > 1 && /\.$/.test(b.parts.at(-1))))) b.вид = "абзац";

  // абзац, разрезанный границей страницы или колонки
  // если абзацы начинаются с красной строки, то кусок без неё после полной строки это продолжение, даже когда выше стоит точка
  const long_ = blocks.filter((b) => b.вид === "абзац" && b.parts.length > 1);
  const red = long_.length >= 4 && long_.filter((b) => b.x0 - b.edge > b.size * 0.7).length >= long_.length * 0.6;
  const out = [];
  for (const b of blocks) {
    const prev = out.findLast((x) => x.вид !== "картинка");
    const open = prev?.вид === "абзац" && b.вид === "абзац" && prev.last && b.size === prev.size && !/[.!?:;»")]$/.test(prev.parts.at(-1)) && /^[\p{Ll}\d(«]/u.test(b.parts[0]) && !/^(?:\d+(?:\.\d+)*[.)]|[-–—•·●○▪*‣◦])\s/.test(b.parts[0]);
    const flows = red && prev?.вид === "абзац" && b.вид === "абзац" && prev.last && b.size === prev.size && Math.abs(b.x0 - b.edge) < 1.5 && prev.full - prev.last.x1 < 1.5 && !LIST.test(b.parts[0].split(" ")[0]);
    if ((open || flows) && prev.last !== b.last && (b.где.страница !== prev.где.страница || b.x0 !== prev.x0)) {
      prev.parts.push(...b.parts);
      (prev.ещё ??= []).push(b.где);
      prev.last = b.last;
    } else out.push(b);
  }

  for (const b of out) if (b.parts) b.текст = text(b.parts, b.где);
  // настоящий дефис или перенос: спрашиваем только то, чего нет в самом документе
  const asked = new Map();
  for (const x of hyphens) {
    if (asked.has(x.solid)) continue;
    asked.set(x.solid, null);
    const at = `стр. ${x.where?.страница ?? "?"}, строка ${x.where?.строки?.[0] ?? "?"}`;
    const say = ask ? await Q.dash(ask, x.solid, x.dash) : null;
    if (say === 1) {
      const fix = (s) => s.replaceAll(x.solid, x.dash);
      for (const b of out) if (b.текст) b.текст = fix(b.текст);
      for (const b of out) b.sheet?.fix(fix);
      doubts.push({ где: at, что: `слово на стыке строк: модель выбрала «${x.dash}», а не «${x.solid}»`, мелочь: true });
    } else if (say === null) doubts.push({ где: at, что: `слово на стыке строк собрано как «${x.solid}», возможно «${x.dash}»`, мелочь: true });
  }

  // уровни заголовков по убыванию размера
  const ranks = [...new Set(out.filter((b) => b.вид === "заголовок").map((b) => b.size))].sort((a, b) => b - a);
  for (const b of out) if (b.вид === "заголовок") b.уровень = Math.min(6, ranks.indexOf(b.size) + 1);

  const { sheets, blocks: done } = await joinSheets(out, { ask, doubts, name, reread: (n, box) => pages[n - 1].reread?.(box, true) });
  const clean = done.map(({ parts, last, size, x0, full, edge, sheet: s, ...b }) => b);

  // сверка: каждый знак источника должен найтись в ответе
  const bag = new Map();
  const add = (s, k) => { for (const ch of bare(s ?? "").normalize("NFKC")) bag.set(ch, (bag.get(ch) ?? 0) + k); };
  pages.forEach((p) => p.own.forEach((x) => add(x.s, 1))); // исправленное слово считается уже исправленным
  clean.forEach((b) => add(b.текст, -1));
  running.forEach((r) => add(r.текст, -1));
  out.forEach((b) => b.sheet?.cells.forEach((c) => add(c.dots, -1)));
  sheets.forEach((s) => { Object.values(s.ячейки).forEach((c) => add(c.было ?? c.текст, -1)); s.снято?.forEach((t) => add(t, -1)); });
  const lost = [...bag].filter(([ch, k]) => k > 0 && !/[-\u00ad\u2010^_{}]/.test(ch));
  const gone = lost.reduce((s, [, k]) => s + k, 0);
  if (gone) doubts.push({ где: "весь документ", что: `не дошло знаков: ${gone} из ${total} (${lost.slice(0, 12).map(([c, k]) => `${c}×${k}`).join(" ")})`, важно: true });
  return { форма: "документ/1", файл: name, страниц: pdf.numPages, блоки: clean, листы: sheets, колонтитулы: [...new Map(running.map((r) => [mask(r.текст), r.текст])).values()], сомнения: doubts, проверка: { знаков: total, потеряно: gone, вопросов_модели: Math.min(asked_, questions) } };
}

// ---------- клетки ----------
const DOTS = /(?:\s?[.…_]){4,}\s*/g; // отточие ведёт глаз к числу, в данных оно не нужно
const rowText = (own, text) => {
  const lines = toLines(own);
  const raw = lines.map((l) => l.text);
  return { text: text(raw.map((t) => t.replace(DOTS, " ").trim()).filter(Boolean)), dots: raw.flatMap((t) => t.match(DOTS) ?? []).join(""), lines, bold: lines.length > 0 && lines.every((l) => l.bold), sure: Math.min(100, ...own.map((p) => p.sure ?? 100)), box: own[0]?.top === undefined ? null : { x0: Math.min(...own.map((p) => p.x0)), x1: Math.max(...own.map((p) => p.x1)), y0: Math.min(...own.map((p) => p.top)), y1: Math.max(...own.map((p) => p.bottom)) } };
};

function fromGrid(g, text) {
  const cells = g.cells.map((b) => ({ r: b.r0, c: b.c0, rs: b.r1 - b.r0 + 1, cs: b.c1 - b.c0 + 1, ...rowText(b.own, text) }));
  return { nr: g.nr, nc: g.nc, cells, xs: g.xs, ruled: true };
}

// Ряд без единого числа это либо подзаголовок, либо первая строка длинного названия: тогда следующая начинается со строчной.
function unpack(g, text) {
  const lines = toLines(g.own);
  const numeric = lines.find((l) => cellsOf(l, 0.8).filter((c) => /^[-−(]?\d[\d\s.,]*%?\)?$/.test(c.own.map((p) => p.s).join(" "))).length >= 2);
  const wide = (l) => l.b - l.a > (g.box.x1 - g.box.x0) * 0.6;
  const first = Math.max(-Infinity, ...g.h.filter((l) => wide(l) && l.y > lines[0].y && (!numeric || l.y < numeric.y)).map((l) => l.y));
  const rest = lines.filter((l) => l.y >= first);
  const cols = rest.length > 2 && slots(rest, rest.map((l) => cellsOf(l, 0.8)));
  if (!cols) return null;
  for (const x of g.xs.slice(1, -1)) if (cols.every((c) => Math.abs(c - x) > 8) && rest.filter((l) => l.own.some((p) => p.x0 < x - 1 && p.x1 > x + 1)).length < rest.length * 0.1) cols.push(x);
  cols.sort((a, b) => a - b);
  const body = fromLines(rest, { cols, rules: [] }, text);
  const col = (x) => cols.filter((c) => c < x).length;
  // короткая черта в шапке показывает, какие колонки накрывает общее слово над ней
  const short = g.h.filter((l) => !wide(l) && l.y < first);
  const parts = new Map();
  for (const p of g.own.filter((x) => x.y < first)) {
    const mid = (p.x0 + p.x1) / 2;
    const over = short.filter((l) => l.a < mid && l.b > mid && l.y > p.y - 1).sort(by("y"))[0];
    const k = over ? `0 ${col(over.a + 3)} ${col(over.b - 3)}` : `${short.length ? 1 : 0} ${col(mid)} ${col(mid)}`;
    parts.set(k, [...(parts.get(k) ?? []), p]);
  }
  const named = [...parts].map(([k, own]) => {
    const [r, a, b] = k.split(" ").map(Number);
    return { r, c: a, rs: 1, cs: b - a + 1, ...rowText(own, text) };
  });
  const shift = named.length ? (short.length ? 2 : 1) : 0;
  return { ...body, nr: body.nr + shift, cells: [...named, ...body.cells.map((c) => ({ ...c, r: c.r + shift }))], head: shift };
}

function fromLines(lines, { cols, rules }, text) {
  const col = (x) => cols.filter((g) => g < x).length;
  const size = median(lines.map((l) => l.size));
  const steps = lines.slice(1).map((l, i) => l.y - lines[i].y);
  const rows = [];
  const cutAt = (i) => i > 0 && rules.some((r) => r.y > lines[i - 1].y && r.y < lines[i].y - lines[i].size * 0.3);
  const cuts = lines.filter((_, i) => cutAt(i)).length;
  const full = lines.map((l) => cellsOf(l, 0.5).length >= 2);
  const ruled = cuts >= 3 && cuts >= (full.filter(Boolean).length - 1) * 0.6;
  // строки одной клетки между двумя полными рядами: ряд кончается там, где просвет больше всего
  const stick = new Set();
  const core = full.flatMap((f, i) => (f ? [i] : []));
  if (!ruled) for (let k = 0; k <= core.length; k++) {
    const [a, b] = [core[k - 1] ?? -1, core[k] ?? lines.length];
    if (b - a < 2) continue;
    const mid = lines.slice(a + 1, b);
    if (mid.some((l) => col(l.x0 + 1) === 0)) continue;
    const gaps = Array.from({ length: b - a }, (_, q) => (lines[a + q] && lines[a + q + 1] && a + q >= 0 ? steps[a + q] : Infinity));
    const [most, least] = [Math.max(...gaps), Math.min(...gaps)];
    if (most < least * 1.08) continue;
    const at = gaps.findLastIndex((g) => g >= most * 0.95);
    for (let q = 0; q < gaps.length; q++) if (q !== at && a + q >= 0 && a + q + 1 < lines.length) stick.add(a + q + 1);
  }
  lines.forEach((l, i) => {
    const cells = new Map();
    for (const c of cellsOf(l, l.pile ? 0.95 : 0.5)) {
      const [a, b] = [col(c.x0 + 1), col(c.x1 - 1)];
      // кусок длиннее колонки: либо общая шапка, либо длинное слово
      const k = a === b ? a : c.own.flatMap(byWord).length > 1 && c.own.flatMap(byWord).every((p) => col(p.x0 + 1) === col(p.x1 - 1)) ? null : a;
      if (k === null) for (const p of c.own.flatMap(byWord)) cells.set(col((p.x0 + p.x1) / 2), [...(cells.get(col((p.x0 + p.x1) / 2)) ?? []), p]);
      else cells.set(k, [...(cells.get(k) ?? []), ...c.own]);
    }
    const cut = cutAt(i);
    // вторая строка той же клетки: первая колонка пуста и строка прижата к предыдущей
    const digits = cells.size >= 3 && [...cells.values()].every((own) => /^\D?\d[\d.,%]*$/.test(own.map((p) => p.s).join("")));
    const tight = i && !digits && steps[i - 1] < size * 1.35 && Math.max(...steps) > steps[i - 1] * 1.25;
    const after = rows.at(-1);
    if (i && !cut && after.cells.size === 1 && after.cells.has(0) && cells.has(0) && cells.size > 1 && /^\p{Ll}/u.test(say(cells.get(0), l))) {
      for (const [k, own] of cells) after.cells.set(k, [...(after.cells.get(k) ?? []), ...own]);
    } else if (i && !cut && (ruled || stick.has(i) || (tight && !cells.has(0)))) for (const [k, own] of cells) rows.at(-1).cells.set(k, [...(rows.at(-1).cells.get(k) ?? []), ...own]);
    else rows.push({ cells, cut });
  });
  const head = rules.length ? rows.findIndex((r, i) => i > 0 && r.cut) : -1;
  const cells = rows.flatMap((r, i) => [...r.cells].map(([k, own]) => ({ r: i, c: k, rs: 1, cs: 1, ...rowText(own, text) })));
  const xs = [lines.reduce((m, l) => Math.min(m, l.x0), Infinity), ...cols, Math.max(...lines.map((l) => l.x1))];
  return { nr: rows.length, nc: cols.length + 1, cells, xs, ruled: false, head: !ruled && head > 0 && head < 4 ? head : 0 };
}

// ---------- документ -> текст заметки ----------
// Рядом с текстом отдаётся карта адресов: какая строка заметки с какой страницы и строки.
export function toMd(doc) {
  const out = [];
  const map = [];
  let page = 0;
  const put = (s, w) => {
    for (const l of s.split("\n")) {
      out.push(l);
      map.push(w);
    }
  };
  const addr = (w) => (w ? `стр. ${w.страница}, строк${w.строки[0] === w.строки[1] ? `а ${w.строки[0]}` : `и ${w.строки.join("–")}`}` : "");
  for (const b of doc.блоки) {
    if (b.где.страница !== page) put(`%% стр. ${(page = b.где.страница)} %%\n`, `стр. ${page}`);
    const w = addr(b.где);
    if (b.вид === "заголовок") put(`${"#".repeat(b.уровень)} ${b.текст}\n`, w);
    else if (b.вид === "формула") put(`Формула: ${b.текст}\n`, w);
    else if (b.вид === "картинка") put(`%% ${b.имя}, ${w} %%\n`, w);
    else if (b.вид === "таблица") {
      const s = doc.листы.find((x) => x.имя === b.лист);
      put(`**${s.имя}**\n`, w);
      const esc = (t) => String(t ?? "").replaceAll("|", "\\|");
      const rows = Math.max(0, ...Object.keys(s.ячейки).map((k) => Number(k.match(/\d+/)[0])));
      const row = (r) => `| ${s.колонки.map((_, c) => esc(s.ячейки[a1(r, c + 1)]?.текст)).join(" | ")} |`;
      put(`| ${s.колонки.map((c) => esc(c.имя)).join(" | ")} |\n|${"---|".repeat(s.колонки.length)}`, w);
      for (let r = s.шапка + 1; r <= rows; r++) put(row(r), s.колонки.map((_, c) => s.ячейки[a1(r, c + 1)]?.где).find(Boolean) ?? w);
      put("", w);
    } else put(`${b.текст}\n`, w);
  }
  return { текст: out.join("\n").trimEnd() + "\n", адреса: map };
}

// Только таблицы, в общем виде с процессом «Таблица Excel»
export const tables = (doc) => ({ форма: "таблица/1", файл: doc.файл, листы: doc.листы });
