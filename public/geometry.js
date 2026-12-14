import { t } from './i18n.js';
export const WIDTH = 900;
export const HEIGHT = 1200;
export const pageSizes = {
  classic: { get label() { return t("3:4 · Trang truyện"); }, width: WIDTH, height: HEIGHT },
  story: { get label() { return t("9:16 · Dọc"); }, width: 900, height: 1600 },
  square: { get label() { return t("1:1 · Vuông"); }, width: 1080, height: 1080 },
  landscape: { get label() { return t("16:9 · Ngang"); }, width: 1280, height: 720 },
  wide: { get label() { return t("4:3 · Ngang"); }, width: 1200, height: 900 },
};
export const pageSize = page => Object.hasOwn(pageSizes, page?.size) ? pageSizes[page.size] : pageSizes.classic;
export const DEFAULT_SPACING = 24;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const resizeCorners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

export function resizeFromCorner(item, [sideX, sideY], dx, dy, keepAspect = item.lockAspect !== false) {
  const angle = (item.rotation || 0) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const deltaW = sideX * (dx * cos + dy * sin);
  const deltaH = sideY * (dy * cos - dx * sin);
  let w, h;
  const media = item.type === 'image';
  if (media && keepAspect) {
    const scale = clamp(1 + (deltaW * item.w + deltaH * item.h) / (item.w ** 2 + item.h ** 2),
      Math.min(1, Math.max(24 / item.w, 24 / item.h)), Math.max(1, Math.min(1800 / item.w, 2400 / item.h)));
    w = item.w * scale;
    h = item.h * scale;
  } else {
    w = clamp(item.w + deltaW, Math.min(item.w, media ? 24 : 50), Math.max(item.w, 1800));
    h = clamp(item.h + deltaH, Math.min(item.h, media ? 24 : 42), Math.max(item.h, 2400));
  }
  // Move the center along the rotated axes to pin the opposite corner.
  const dw = w - item.w, dh = h - item.h;
  return {
    w, h,
    x: item.x + (sideX * dw * cos - sideY * dh * sin - dw) / 2,
    y: item.y + (sideX * dw * sin + sideY * dh * cos - dh) / 2
  };
}

export const layouts = {
  classic: { get name() { return t("Toàn cảnh + cặp"); }, cells: [[0, 0, 1, .48], [0, .48, .5, 1], [.5, .48, 1, 1]] },
  splash: { get name() { return t("Một khung"); }, cells: [[0, 0, 1, 1]] },
  duo: { get name() { return t("Hai khung ngang"); }, cells: [[0, 0, 1, .5], [0, .5, 1, 1]] },
  columns: { get name() { return t("Hai khung dọc"); }, cells: [[0, 0, .5, 1], [.5, 0, 1, 1]] },
  diagonal: { get name() { return t("Hai khung xéo"); }, cells: [[0, 0, .5, 1], [.5, 0, 1, 1]], dividers: { 'x:0.5': [.36, .64] } },
  strips: { get name() { return t("Ba dải ngang"); }, cells: [0, 1, 2].map(i => [0, i / 3, 1, (i + 1) / 3]) },
  grid: { get name() { return t("Lưới 2 × 2"); }, cells: [0, .5].flatMap(y => [0, .5].map(x => [x, y, x + .5, y + .5])) },
  six: { get name() { return t("Lưới 2 × 3"); }, cells: [0, 1, 2].flatMap(i => [0, .5].map(x => [x, i / 3, x + .5, (i + 1) / 3])) },
  left: { get name() { return t("Dọc + hai khung"); }, cells: [[0, 0, .54, 1], [.54, 0, 1, .5], [.54, .5, 1, 1]] }
};

// Older projects inherit the original 4 px dark frame border.
export function frameBorder(page, index) {
  const panel = page.panels?.[index];
  return {
    borderColor: panel?.borderColor ?? page.borderColor ?? '#17252b',
    borderWidth: clamp(panel?.borderWidth ?? page.borderWidth ?? 4, 0, 32),
    borderStyle: panel?.borderStyle ?? page.borderStyle ?? 'solid'
  };
}

export const spacingOf = page => clamp(page.spacing ?? DEFAULT_SPACING, 0, 80);
export const topSpaceOf = page => clamp(page.topSpace ?? 0, 0, pageSize(page).height);
const between = (a, b, t) => a + (b - a) * t;
const outer = value => value === 0 || value === 1;
const dividerKey = (axis, value) => `${axis}:${value}`;

function dividerSpecs(cells) {
  const specs = new Map();
  const add = (axis, value, start, end) => {
    if (outer(value)) return;
    const key = dividerKey(axis, value);
    const current = specs.get(key);
    specs.set(key, {
      key, axis, value,
      start: Math.min(start, current?.start ?? start),
      end: Math.max(end, current?.end ?? end)
    });
  };
  cells.forEach(([l, t, r, b]) => {
    add('x', l, t, b);
    add('x', r, t, b);
    add('y', t, l, r);
    add('y', b, l, r);
  });
  return specs;
}

const definitions = Object.fromEntries(Object.entries(layouts).map(([key, preset]) => [key, {
  ...preset, specs: dividerSpecs(preset.cells)
}]));

export function dividerValues(page, spec) {
  return page.dividers?.[spec.key] || definitions[page.layout]?.dividers?.[spec.key] || [spec.value, spec.value];
}

// Each edge is a line with a unit normal. Moving each side of a gutter by
// half the spacing preserves its width even when the divider is diagonal.
function edge(axis, value, definition, page, spacing) {
  const spec = definition.specs.get(dividerKey(axis, value));
  const size = pageSize(page);
  const width = size.width - 2 * spacing;
  const height = size.height - 2 * spacing;
  const extent = axis === 'x' ? width : height;
  const cross = axis === 'x' ? height : width;
  const [from, to] = spec ? dividerValues(page, spec) : [value, value];
  const start = spec?.start ?? 0;
  const end = spec?.end ?? 1;
  const slope = (to - from) * extent / ((end - start) * cross);
  const extraTop = axis === 'y' && value === 0 ? topSpaceOf(page) : 0;
  const intercept = spacing + extraTop + from * extent - slope * (spacing + start * cross);
  const norm = Math.hypot(1, slope);
  return {
    a: (axis === 'x' ? 1 : -slope) / norm,
    b: (axis === 'x' ? -slope : 1) / norm,
    c: intercept / norm,
    internal: Boolean(spec)
  };
}

function intersect(a, b, aOffset = 0, bOffset = 0) {
  const det = a.a * b.b - a.b * b.a;
  if (Math.abs(det) < .00001) return [NaN, NaN];
  const ac = a.c + aOffset;
  const bc = b.c + bOffset;
  return [(ac * b.b - a.b * bc) / det, (a.a * bc - ac * b.a) / det];
}

function measure(points) {
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const customDefinitions = new WeakMap();
export function cellsOf(page) { return page.cells || (definitions[page.layout] || definitions.classic).cells; }
function definitionOf(page) {
  if (!page.cells) return definitions[page.layout] || definitions.classic;
  if (!customDefinitions.has(page.cells)) customDefinitions.set(page.cells, {cells:page.cells,specs:dividerSpecs(page.cells)});
  return customDefinitions.get(page.cells);
}
export function splitCells(page, index, axis, ratio=.5) {
  const cells = cellsOf(page);
  if (!cells[index] || cells.length >= 32) return null;
  const [l,t,r,b] = cells[index];
  ratio=clamp(ratio,.15,.85);
  const mid = axis === 'x' ? l+(r-l)*ratio : t+(b-t)*ratio;
  const children = axis === 'x' ? [[l,t,mid,b],[mid,t,r,b]] : [[l,t,r,mid],[l,mid,r,b]];
  const next = [...cells.slice(0,index),...children,...cells.slice(index+1)];
  return valid(geometry({...page,cells:next})) ? next : null;
}
const cache = new WeakMap();
export function geometry(page) {
  const layout = definitionOf(page);
  const spacing = spacingOf(page);
  const topSpace = topSpaceOf(page);
  const previous = cache.get(page);
  const size = pageSize(page);
  if (previous?.size === size && previous?.layout === layout && previous.spacing === spacing
    && previous.topSpace === topSpace && previous.offsets === page.dividers) return previous;
  const get = (axis, value) => edge(axis, value, layout, page, spacing);
  const inset = line => line.internal ? spacing / 2 : 0;
  const panels = layout.cells.map(([l, t, r, b]) => {
    const [left, top, right, bottom] = [get('x', l), get('y', t), get('x', r), get('y', b)];
    const points = [
      intersect(left, top, inset(left), inset(top)), intersect(right, top, -inset(right), inset(top)),
      intersect(right, bottom, -inset(right), -inset(bottom)), intersect(left, bottom, inset(left), -inset(bottom))
    ];
    return { ...measure(points), points };
  });
  const guides = [...layout.specs.values()].map(spec => {
    const divider = get(spec.axis, spec.value);
    const opposite = spec.axis === 'x' ? 'y' : 'x';
    const start = intersect(divider, get(opposite, spec.start));
    const end = intersect(divider, get(opposite, spec.end));
    return { ...spec, startPoint: start, endPoint: end, midpoint: start.map((v, i) => (v + end[i]) / 2) };
  });
  const y = spacing + topSpace;
  const topGuide = { key: 'page-top', axis: 'y', top: true, startPoint: [spacing, y],
    endPoint: [size.width - spacing, y], midpoint: [size.width / 2, y] };
  const result = { panels, guides, layout, spacing, topSpace, topGuide, size, offsets: page.dividers };
  cache.set(page, result);
  return result;
}

export function panelResizeEdges(page, index) {
  const { layout, panels, guides, topGuide } = geometry(page);
  const cell = layout.cells[index];
  if (!cell) return [];
  const [left, top, right, bottom] = cell;
  const edges = [['y', top], ['x', right], ['y', bottom], ['x', left]];
  return edges.flatMap(([axis, value], edge) => {
    const guide = axis === 'y' && value === 0 ? topGuide : guides.find(entry => entry.key === dividerKey(axis, value));
    if (!guide) return [];
    const startPoint = panels[index].points[edge];
    const endPoint = panels[index].points[(edge + 1) % 4];
    const midpoint = startPoint.map((value, i) => (value + endPoint[i]) / 2);
    return [{ ...guide, startPoint, endPoint, midpoint }];
  });
}

function valid({ panels, size }) {
  return panels.every(({ points }) => points.every(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % 4];
    const [ax, ay] = points[(i + 2) % 4];
    return x >= 0 && y >= 0 && x <= size.width && y <= size.height
      && Math.hypot(nx - x, ny - y) >= 42
      && (nx - x) * (ay - ny) - (ny - y) * (ax - nx) > 1400;
  }));
}

export const panelDimensions = panel => `${Math.round(panel.w)} × ${Math.round(panel.h)} px`;

export function refitBackground(item, from, to) {
  if (!from || !to || !(item.w > 0 && item.h > 0)) return {};
  // Older projects stored only the rectangle for a fitted background.
  const fitsInside = (item.w < from.w - .01 && Math.abs(item.h - from.h) < .01)
    || (item.h < from.h - .01 && Math.abs(item.w - from.w) < .01);
  const backgroundFit = item.backgroundFit ?? (fitsInside ? 'contain' : 'cover');
  const fit = backgroundFit === 'contain' ? Math.min : Math.max;
  const scale = fit(to.w / item.w, to.h / item.h) / fit(from.w / item.w, from.h / item.h);
  return {
    backgroundFit,
    w: item.w * scale,
    h: item.h * scale,
    x: to.x + to.w / 2 + (item.x - from.x - from.w / 2) * scale,
    y: to.y + to.h / 2 + (item.y - from.y - from.h / 2) * scale
  };
}

export function resizePage(page, sizeKey) {
  if (!Object.hasOwn(pageSizes, sizeKey)) return null;
  const from = geometry(page);
  if (from.size === pageSizes[sizeKey]) return page;
  const result = { ...page, size: sizeKey };
  if (from.topSpace) {
    result.topSpace = adjustedTopSpace({ ...result, topSpace: 0 }, from.topSpace * pageSizes[sizeKey].height / from.size.height);
  }
  let to = geometry(result);
  if (!valid(to)) {
    result.spacing = adjustedSpacing(result, 0);
    to = geometry(result);
    if (!valid(to)) return null;
  }
  const bounds = size => ({ x: 0, y: 0, w: size.width, h: size.height });
  result.items = page.items.map(item => {
    if (item.background && !item.free) {
      return { ...item, ...refitBackground(item, from.panels[item.panel], to.panels[item.panel]) };
    }
    const source = (!item.free && from.panels[item.panel]) || bounds(from.size);
    const target = (!item.free && to.panels[item.panel]) || bounds(to.size);
    const scaleX = target.w / source.w, scaleY = target.h / source.h;
    const scale = Math.min(scaleX, scaleY);
    const w = item.w * scale, h = item.h * scale;
    const x = target.x + (item.x + item.w / 2 - source.x) * scaleX - w / 2;
    const y = target.y + (item.y + item.h / 2 - source.y) * scaleY - h / 2;
    return {
      ...item, x, y, w, h,
      ...(item.type === 'bubble' ? { fontSize: Math.max(8, (item.fontSize || 32) * scale) } : {}),
    };
  });
  return result;
}

export function adjustedTopSpace(page, requested, baseline = topSpaceOf(page)) {
  const target = Math.round(clamp(requested, 0, pageSize(page).height));
  const candidate = value => valid(geometry({ ...page, topSpace: value }));
  if (candidate(target)) return target;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 12; i++) {
    const t = (low + high) / 2;
    if (candidate(Math.round(between(baseline, target, t)))) low = t;
    else high = t;
  }
  return Math.round(between(baseline, target, low));
}

export function adjustedDivider(page, spec, baseline, requested) {
  function candidate(t) {
    const pair = baseline.map((value, i) => clamp(between(value, requested[i], t), .06, .94));
    return { ...page.dividers, [spec.key]: pair };
  }
  const full = candidate(1);
  if (valid(geometry({ ...page, dividers: full }))) return full;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 12; i++) {
    const t = (low + high) / 2;
    if (valid(geometry({ ...page, dividers: candidate(t) }))) low = t;
    else high = t;
  }
  return candidate(low);
}

export function adjustedSpacing(page, requested) {
  const target = clamp(requested, 0, 80);
  const current = spacingOf(page);
  if (valid(geometry({ ...page, spacing: target }))) return target;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 10; i++) {
    const t = (low + high) / 2;
    if (valid(geometry({ ...page, spacing: between(current, target, t) }))) low = t;
    else high = t;
  }
  return Math.round(between(current, target, low) * 10) / 10;
}

function panelCorners(points, desiredRadius) {
  return points.map(([x, y], i) => {
    const prev = points[(i + 3) % 4];
    const next = points[(i + 1) % 4];
    const a = [prev[0] - x, prev[1] - y];
    const b = [next[0] - x, next[1] - y];
    const lenA = Math.hypot(...a);
    const lenB = Math.hypot(...b);
    const angle = Math.acos(clamp((a[0] * b[0] + a[1] * b[1]) / (lenA * lenB), -1, 1));
    const tangent = Math.tan(angle / 2);
    const step = Math.min(desiredRadius / tangent, .48 * lenA, .48 * lenB);
    return {
      before: [x + a[0] * step / lenA, y + a[1] * step / lenA],
      after: [x + b[0] * step / lenB, y + b[1] * step / lenB],
      corner: [x, y], radius: step * tangent
    };
  });
}

export function tracePanel(points, desiredRadius = 0) {
  const path = new Path2D();
  if (!desiredRadius) {
    path.moveTo(...points[0]);
    points.slice(1).forEach(point => path.lineTo(...point));
  } else {
    const corners = panelCorners(points, desiredRadius);
    path.moveTo(...corners[0].before);
    corners.forEach(({ corner, after, radius }) => path.arcTo(...corner, ...after, radius));
  }
  path.closePath();
  return path;
}

function insetPoints(points, inset) {
  if (!inset) return points;
  const edges = points.map(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    const length = Math.hypot(nx - x, ny - y);
    const a = -(ny - y) / length, b = (nx - x) / length;
    return { a, b, c: a * x + b * y };
  });
  return edges.map((edge, i) => intersect(edges[(i + edges.length - 1) % edges.length], edge, inset, inset));
}

export function panelPath(page, panel, index, inset = 0) {
  const radius = page.panels?.[index]?.radius ?? page.radius ?? 0;
  const key = `${radius}:${inset}`;
  panel.paths ??= new Map();
  if (!panel.paths.has(key)) {
    panel.paths.set(key, tracePanel(insetPoints(panel.points, inset), Math.max(0, radius - inset)));
  }
  return panel.paths.get(key);
}

export function sketchPanelStrokes(page, panel, index, width) {
  const radius = page.panels?.[index]?.radius ?? page.radius ?? 0;
  // Preserve the original closed path for fill, clipping and selection.
  const key = `sketch:${radius}:${width}:${index}`;
  panel.paths ??= new Map();
  if (panel.paths.has(key)) return panel.paths.get(key);

  const inset = Math.min(width * .6 + 3, panel.w / 8, panel.h / 8);
  const corners = panelCorners(insetPoints(panel.points, inset), Math.max(0, radius - inset));

  function inkEdge(path, from, to, edge, trimStart) {
    const dx = to[0] - from[0], dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    if (length < .01) return;
    const start = Math.min(trimStart, length * .15);
    const steps = Math.max(2, Math.ceil((length - start) / 13));
    const marks = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      const distance = start + (length - start) * t;
      const phase = edge * 1.8 + index * .9;
      const drift = Math.sin(Math.PI * t) *
        (2.4 * Math.sin(distance / 42 + phase) + .8 * Math.sin(distance / 17 - phase));
      return [from[0] + (dx * distance - dy * drift) / length,
        from[1] + (dy * distance + dx * drift) / length];
    });
    if (trimStart) path.moveTo(...marks[0]);
    else path.lineTo(...marks[0]);
    for (let i = 1; i < marks.length - 1; i++) {
      const [x, y] = marks[i], [nextX, nextY] = marks[i + 1];
      path.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
    }
    path.lineTo(...marks.at(-1));
  }

  // Two pen lifts leave small, unequal openings on opposite corners.
  const startCorner = index % 2;
  const strokes = [0, 2].map((offset, run) => {
    const start = (startCorner + offset) % 4;
    const middle = (start + 1) % 4;
    const end = (start + 2) % 4;
    const path = new Path2D();
    const gap = width * .9 + (run ? 7 : 12);
    inkEdge(path, corners[start].after, corners[middle].before, start, gap);
    path.arcTo(...corners[middle].corner, ...corners[middle].after, corners[middle].radius);
    inkEdge(path, corners[middle].after, corners[end].before, middle, 0);
    path.arcTo(...corners[end].corner, ...corners[end].after, corners[end].radius);
    return { path, width: width * (run ? .83 : 1.04) };
  });
  panel.paths.set(key, strokes);
  return strokes;
}
