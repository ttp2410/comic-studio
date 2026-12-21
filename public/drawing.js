import { t } from './i18n.js';
import { geometry, panelPath, panelDimensions, sketchPanelStrokes, clamp, frameBorder, resizeCorners } from './geometry.js';

export const fonts = {
  handcaps: {get name() { return t("Patrick Hand SC · Comic chữ hoa"); },css:'"Patrick Hand SC", "Be Vietnam Pro", sans-serif'},
  roboto: {name:"Roboto",css:'"Roboto", "Be Vietnam Pro", Arial, sans-serif'},
  vietnam: {name:'Be Vietnam Pro',css:'"Be Vietnam Pro", sans-serif'},
  nunito: {get name() { return t("Nunito · Tròn mềm"); },css:'"Nunito", sans-serif'},
  hand: {get name() { return t("Patrick Hand · Viết tay"); },css:'"Patrick Hand", "Be Vietnam Pro", cursive'},
  rounded: { get name() { return t("Tròn"); }, css: '"Trebuchet MS", Arial, sans-serif' },
  sans: { name: 'Sans', css: 'Arial, sans-serif' },
  serif: { name: 'Serif', css: 'Georgia, serif' },
  mono: { get name() { return t("Máy đánh chữ"); }, css: '"Courier New", monospace' },
  comic: { name: 'Comic', css: '"Comic Sans MS", "Trebuchet MS", Arial, sans-serif' }
};

export function localPoint(box,x,y) {
  const angle = -(box.rotation || 0)*Math.PI/180;
  const cx=box.x+box.w/2,cy=box.y+box.h/2;
  return {x:cx+(x-cx)*Math.cos(angle)-(y-cy)*Math.sin(angle),y:cy+(x-cx)*Math.sin(angle)+(y-cy)*Math.cos(angle)};
}
export function includesPoint(box, x, y) {
  if (box.rotation) ({x,y}=localPoint(box,x,y));
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

const graphemes = new Intl.Segmenter('vi', {granularity:'grapheme'});
function linesFor(ctx, text, maxWidth) {
  return String(text ?? '').normalize('NFC').split('\n').flatMap((paragraph) => {
    const lines = [];
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const {segment:character} of graphemes.segment(word)) {
        if (line && ctx.measureText(line + character).width > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line);
    return lines;
  });
}

export const bubbleStyles = {
  tag: {get name() { return t("Tag trắng · Tùy chỉnh"); },font: 'hand',get text() { return t("NHÃN CỦA BẠN"); },fill:'#ffffff',stroke:2,tag:true,bold:false},
  modern: {get name() { return t("Thoại viết tay"); },font: 'hand',stroke:2,bold:false},
  soft: {get name() { return t("Thoại mềm"); },font: 'hand',stroke:0,fill:'#e5f5f5',bold:false},
  tagName: {get name() { return t("Tag · Nhân vật"); },font: 'hand',text:'MINH AN',fill:'#2b4d7d',color:'#ffffff',stroke:0,tag:true},
  tagPlace: {get name() { return t("Tag · Địa điểm"); },font: 'hand',get text() { return t("SÀI GÒN"); },fill:'#84cfd1',stroke:0,tag:true},
  tagTime: {get name() { return t("Tag · Thời gian"); },font: 'hand',get text() { return t("08:30 · SÁNG"); },fill:'#f1f3f8',stroke:0,tag:true},
  note: {get name() { return t("Thẻ chú thích"); },font: 'hand',get text() { return t("Một ngày mới bắt đầu…"); },fill:'#f4f0f7',stroke:0,tag:true,bold:false},
  oval: { get name() { return t("Bầu dục"); }, font: 'hand' },
  rounded: { get name() { return t("Hội thoại"); }, font: 'hand' },
  thought: { get name() { return t("Suy nghĩ"); }, font: 'hand' },
  shout: { get name() { return t("Hét"); }, font: 'hand' },
  whisper: { get name() { return t("Thì thầm"); }, font: 'hand', italic: true, bold: false },
  caption: { get name() { return t("Chú thích"); }, font: 'hand', align: 'left', fill: '#fff7dd', bold: false },
  sfx: { get name() { return t("Hiệu ứng"); }, font: 'hand', get text() { return t("RẦM!"); }, bold: true }
};

function burstPath(ctx, x, y, w, h) {
  const teeth = 14;
  for (let i = 0; i < teeth * 2; i++) {
    const angle = -Math.PI / 2 + i / (teeth * 2) * Math.PI * 2;
    const radius = i % 2 ? .80 : 1;
    const dx = x + w / 2 + Math.cos(angle) * w / 2 * radius;
    const dy = y + h / 2 + Math.sin(angle) * h / 2 * radius;
    if (i === 0) ctx.moveTo(dx, dy);
    else ctx.lineTo(dx, dy);
  }
  ctx.closePath();
}

function thoughtPath(ctx, x, y, w, h) {
  const count = 11;
  const point = (angle, scale) => [x + w / 2 + Math.cos(angle) * w / 2 * scale,
    y + h / 2 + Math.sin(angle) * h / 2 * scale];
  ctx.moveTo(...point(0, .90));
  for (let i = 0; i < count; i++) {
    const angle = i / count * Math.PI * 2;
    const span = Math.PI * 2 / count;
    ctx.bezierCurveTo(...point(angle + span * .14, 1.06), ...point(angle + span * .86, 1.06),
      ...point(angle + span, .90));
  }
  ctx.closePath();
}

function bubbleOutline(ctx, style, x, y, w, h, radius) {
  if (style === 'oval' || style === 'whisper') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (style === 'thought') thoughtPath(ctx, x, y, w, h);
  else if (style === 'shout') burstPath(ctx, x, y, w, h);
  else ctx.roundRect(x, y, w, h, radius);
}

function sketchBubbleBorder(ctx, style, x, y, w, h, radius, width) {
  const points = [];
  const add = (x, y) => points.push([x, y]);
  const arc = (cx, cy, rx, ry, from, to, steps) => {
    for (let i = 0; i <= steps; i++) {
      const angle = from + (to - from) * i / steps;
      add(cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry);
    }
  };
  bubbleOutline({
    moveTo: add,
    lineTo: add,
    closePath() {},
    ellipse: (cx, cy, rx, ry) => arc(cx, cy, rx, ry, 0, 2 * Math.PI, 48),
    roundRect(left, top, w, h, r) {
      const turn = Math.PI / 2;
      const centers = [[left + w - r, top + r], [left + w - r, top + h - r],
        [left + r, top + h - r], [left + r, top + r]];
      centers.forEach(([cx, cy], i) => arc(cx, cy, r, r, (i - 1) * turn, i * turn, 6));
    },
    bezierCurveTo(ax, ay, bx, by, endX, endY) {
      const [startX, startY] = points.at(-1);
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const u = 1 - t;
        add(u ** 3 * startX + 3 * u * u * t * ax + 3 * u * t * t * bx + t ** 3 * endX,
          u ** 3 * startY + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * endY);
      }
    }
  }, style, x, y, w, h, radius);
  points.push(points[0]);
  const edges = points.slice(1).map(([endX, endY], i) => {
    const [startX, startY] = points[i];
    return { startX, startY, dx: endX - startX, dy: endY - startY, length: Math.hypot(endX - startX, endY - startY) };
  });
  const perimeter = edges.reduce((sum, edge) => sum + edge.length, 0);
  const gap = Math.min(perimeter * .04, Math.max(6, width * 1.7));
  const wobble = Math.min(w, h, 75) * .035;
  let distance = 0;
  let drawing = false;
  ctx.beginPath();
  for (const { startX, startY, dx, dy, length } of edges) {
    if (length < .001) continue;
    const steps = Math.ceil(length / Math.min(3, gap / 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const d = distance + length * t;
      if (d < gap || d > perimeter - gap / 2 || Math.abs(d - perimeter * .57) < gap * .6) {
        drawing = false;
        continue;
      }
      const drift = wobble * (.72 * Math.sin(d / 11) + .5 * Math.sin(d / 23 + 1));
      const px = startX + dx * t - dy / length * drift;
      const py = startY + dy * t + dx / length * drift;
      if (drawing) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
      drawing = true;
    }
    distance += length;
  }
  ctx.stroke();
}

// Text layout depends on lettering and box dimensions, not page position.
const textLayouts = new WeakMap();

function bubbleTextLayout(ctx, item, textWidth, maxHeight) {
  const lineHeight = item.lineHeight ?? 1.18;
  const face = (fonts[item.font] || fonts.hand).css;
  const desiredSize = item.fontSize || 32;
  const weight = item.bold ? 700 : 400;
  const italic = item.italic ? 'italic ' : '';
  const fontAt = size => `${italic}${weight} ${size}px ${face}`;
  const key = `${fontAt(desiredSize)}|${lineHeight}|${textWidth}|${maxHeight}|${item.autoFit !== false}`;
  const cached = textLayouts.get(item);
  if (cached?.key === key && cached.text === item.text) return cached;
  const measure = (size) => {
    ctx.font = fontAt(size);
    return linesFor(ctx, item.text, textWidth);
  };
  let size = desiredSize;
  let lines = measure(size);
  if (item.autoFit !== false && lines.length * size * lineHeight > maxHeight) {
    let low = 8;
    let high = size;
    while (high - low > 1) {
      const next = Math.floor((low + high) / 2);
      if (measure(next).length * next * lineHeight <= maxHeight) low = next;
      else high = next;
    }
    size = low;
    lines = measure(size);
  }
  const leading = size * lineHeight;
  const maxLines = Math.max(1, Math.floor(maxHeight / leading));
  const overflow=lines.length > maxLines;
  if (overflow) {
    lines = lines.slice(0, maxLines);
    let last = lines.at(-1);
    while (last && ctx.measureText(last + '…').width > textWidth) last = [...graphemes.segment(last)].slice(0,-1).map(p=>p.segment).join('');
    lines[maxLines - 1] = last + '…';
  }
  const result = { key, text: item.text, font: fontAt(size), lines, leading, overflow, size };
  textLayouts.set(item, result);
  return result;
}

export function drawBubble(ctx, item) {
  const { x, y, w, h } = item;
  const style = item.style;
  const speech = ['modern','soft','oval', 'rounded', 'thought', 'shout', 'whisper'].includes(style);
  const hasTail = speech && item.tail !== 'none';
  const body = hasTail ? h * .82 : h;
  const outline = item.outline || '#142025';
  const stroke = item.stroke ?? 4;
  ctx.fillStyle = item.fill || '#fff';
  ctx.strokeStyle = outline;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = stroke || 1;
  const plainText = style === 'text';
  if (plainText && item.fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, body, Math.min(item.radius ?? 10, w / 2, body / 2));
    ctx.fill();
  }
  if (!plainText && style !== 'sfx') {
    const radius = item.radius !== undefined ? Math.min(item.radius, w / 2, body / 2)
      : style === 'tag' ? Math.min(12, body / 2, w / 2)
        : style.startsWith('tag') ? body / 2
          : ['modern','soft','note'].includes(style) ? Math.min(18, body * .16)
            : style === 'caption' ? Math.min(6, body / 3) : Math.min(w, body) * .22;
    const border = item.dialogueBorder ?? (style === 'whisper' ? 'dashed' : 'solid');
    ctx.beginPath();
    bubbleOutline(ctx, style, x, y, w, body, radius);
    ctx.fill();
    if (stroke && border === 'hand-drawn') {
      sketchBubbleBorder(ctx, style, x, y, w, body, radius, stroke);
    } else {
      if (border === 'dashed') ctx.setLineDash([Math.max(3, stroke * 2), Math.max(4, stroke * 2)]);
      if (stroke) ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  if (hasTail) {
    const direction = item.tail === 'left' ? -1 : item.tail === 'center' ? 0 : 1;
    const edge = x + w * (.5 + .16 * direction);
    const join = y + body * (['oval', 'whisper', 'shout', 'thought'].includes(style) ? .92 : 1);
    if (style === 'thought') {
      for (const [dx, dy, radius] of [[.038, .88, .042], [.082, .97, .022]]) {
        ctx.beginPath();
        ctx.ellipse(edge + w * dx * direction, y + h * dy, Math.min(radius * w, .09 * h), radius * h, 0, 0, Math.PI * 2);
        ctx.fill();
        if (stroke) ctx.stroke();
      }
    } else {
      const left = edge - w * .055;
      const right = edge + w * .055;
      const tailTop = join - Math.min(5, body * .07);
      const tip = item.tailPoint ? x+item.tailPoint.x*w : edge + direction * w * .14;
      const tipY=item.tailPoint ? y+item.tailPoint.y*h : y+h;
      const curve=item.tailCurve ?? .5;
      ctx.beginPath();
      ctx.moveTo(left, tailTop);
      ctx.quadraticCurveTo(edge+(tip-edge)*curve, join+(tipY-join)*.5, tip, tipY);
      ctx.quadraticCurveTo(edge+w*.08+(tip-edge)*curve, join+(tipY-join)*.5, right, tailTop);
      ctx.fill();
      if (stroke) {
        ctx.stroke();
        ctx.strokeStyle = item.fill || '#fff';
        ctx.lineWidth = stroke + 2;
        ctx.beginPath();
        ctx.moveTo(left + stroke / 2, tailTop);
        ctx.lineTo(right - stroke / 2, tailTop);
        ctx.stroke();
      }
    }
  }

  const widthRatio = plainText ? 1 : ['oval', 'whisper', 'thought', 'shout'].includes(style) ? .67 : .88;
  const heightRatio = plainText ? 1 : style === 'sfx' ? .94 : .76;
  const textWidth = Math.max(8, Math.min(w - 2 * (item.textPadding ?? 0), w * widthRatio));
  const maxHeight = Math.max(8, Math.min(body - 2 * (item.textPadding ?? 0), body * heightRatio));
  const { font, lines, leading, overflow, size } = bubbleTextLayout(ctx, item, textWidth, maxHeight);
  ctx.font = font;
  const align = item.align || 'center';
  const middle = x + w / 2;
  const textX = middle + textWidth / 2 * (align === 'left' ? -1 : align === 'right' ? 1 : 0);
  ctx.fillStyle = item.color || '#142025';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  lines.forEach((line, index) => {
    const textY = y + body / 2 + (index - (lines.length - 1) / 2) * leading;
    if (style === 'sfx' && stroke) {
      ctx.lineWidth = stroke * 2;
      ctx.strokeStyle = outline;
      ctx.strokeText(line, textX, textY, textWidth);
    }
    ctx.fillText(line, textX, textY, textWidth);
  });
  return {overflow,size};
}

function drawGuides(ctx, guides, zoom, key, theme, allowSlant = true) {
  for (const guide of guides) {
    const active = guide.key === key;
    ctx.strokeStyle = active ? theme.galaxy : theme.purple;
    ctx.lineWidth = (active ? 2 : 1.3) / zoom;
    ctx.setLineDash([5 / zoom, 4 / zoom]);
    ctx.beginPath();
    ctx.moveTo(...guide.startPoint);
    ctx.lineTo(...guide.endPoint);
    ctx.stroke();
    ctx.setLineDash([]);
    const slant = allowSlant && !guide.top;
    const handles = slant ? [guide.startPoint, guide.midpoint, guide.endPoint] : [guide.midpoint];
    for (const [index, [x, y]] of handles.entries()) {
      const center = !slant || index === 1;
      ctx.fillStyle = active || center ? theme.aqua : '#fff';
      ctx.beginPath();
      ctx.roundRect(x - 5 / zoom, y - 5 / zoom, 10 / zoom, 10 / zoom, center ? 2 / zoom : 5 / zoom);
      ctx.fill();
      ctx.stroke();
    }
  }
}

function drawItem(ctx, item, getImage) {
  if (item.hidden) return;
  ctx.save();
  if (item.rotation) {
    ctx.translate(item.x+item.w/2,item.y+item.h/2);
    ctx.rotate(item.rotation*Math.PI/180);
    ctx.translate(-item.x-item.w/2,-item.y-item.h/2);
  }
  ctx.globalAlpha = clamp((item.opacity ?? 100) / 100, 0, 1);
  if (item.type === 'bubble') drawBubble(ctx, item);
  else {
    const image = getImage(item.asset, item);
    if (image && ((image.complete && image.naturalWidth) || (image.readyState >= 2 && image.videoWidth))) {
      ctx.translate(item.x + (item.flip ? item.w : 0), item.y + (item.flipVertical ? item.h : 0));
      ctx.scale(item.flip ? -1 : 1, item.flipVertical ? -1 : 1);
      ctx.drawImage(image, 0, 0, item.w, item.h);
    }
  }
  ctx.restore();
}

export function drawPage(ctx, page, getImage, preview = {}) {
  const { panels, guides, topGuide, size } = geometry(page);
  const { width: WIDTH, height: HEIGHT } = size;
  const itemLists = Array.from(panels, () => []);
  for (const item of page.items) if (!item.free && !item.hidden) itemLists[item.panel]?.push(item);
  const zoom = preview.zoom || 1;
  const theme = preview.theme;
  ctx.save();
  ctx.setTransform(ctx.canvas.width / WIDTH, 0, 0, ctx.canvas.height / HEIGHT, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  panels.forEach((panel, index) => {
    const path = panelPath(page, panel, index);
    const items = itemLists[index].filter(item => item.background).concat(itemLists[index].filter(item => !item.background));
    const color = page.panels?.[index]?.fill || '#ffffff';
    ctx.fillStyle = preview.guides && !items.length && color === '#ffffff' ? theme.panel : color;
    ctx.fill(path);
    ctx.save();
    ctx.clip(path);
    if (preview.guides && !items.length && !preview.dimensionPanels?.includes(index)) {
      ctx.fillStyle = theme.label;
      ctx.font = `400 ${14 / zoom}px ${theme.labelFont || fonts.hand.css}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t("Khung {0}", index + 1), panel.x + panel.w / 2, panel.y + panel.h / 2);
    }
    for (const item of items) drawItem(ctx, item, getImage);
    const border = frameBorder(page, index);
    if (border.borderWidth > 0 && border.borderStyle !== 'none') {
      ctx.strokeStyle = border.borderColor;
      // Clip the outer half: the requested width is the visible inner stroke.
      const dotted = border.borderStyle === 'dotted';
      const handDrawn = border.borderStyle === 'hand-drawn';
      ctx.lineWidth = border.borderWidth * (dotted || handDrawn ? 1 : 2);
      ctx.lineJoin = 'round';
      ctx.lineCap = dotted || handDrawn ? 'round' : 'butt';
      ctx.setLineDash(border.borderStyle === 'dashed' ? [border.borderWidth * 4, border.borderWidth * 3]
        : dotted ? [.01, border.borderWidth * 2] : []);
      if (handDrawn) {
        for (const stroke of sketchPanelStrokes(page, panel, index, border.borderWidth)) {
          ctx.lineWidth = stroke.width;
          ctx.stroke(stroke.path);
        }
      } else {
        ctx.stroke(dotted ? panelPath(page, panel, index, border.borderWidth / 2) : path);
      }
    }
    ctx.restore();
    // Selection is an editor guide outside the artwork, never the real border.
    if (preview.guides && preview.panel === index && !preview.item) {
      ctx.save();
      ctx.strokeStyle = theme.galaxy;
      ctx.lineWidth = 1 / zoom;
      ctx.setLineDash([3 / zoom, 4 / zoom]);
      const outside = new Path2D();
      outside.rect(-WIDTH, -HEIGHT, WIDTH * 3, HEIGHT * 3);
      outside.addPath(path);
      ctx.clip(outside, 'evenodd');
      ctx.lineWidth = 3 / zoom;
      ctx.stroke(path);
      ctx.restore();
    }
  });
  for (const item of page.items.filter(item => item.free)) drawItem(ctx, item, getImage);
  const repeat = preview.repeatedText;
  if (repeat && !page.hideRepeatedText) drawRepeatedText(ctx, repeat, { w: WIDTH, h: HEIGHT });
  if (preview.editLayout) drawGuides(ctx, [topGuide, ...guides], zoom, preview.divider, theme);
  else if (preview.panelEdges?.length) drawGuides(ctx, preview.panelEdges, zoom, preview.divider, theme, false);
  for (const index of preview.dimensionPanels || []) {
    const panel = panels[index];
    const x = panel.points.reduce((sum, point) => sum + point[0], 0) / panel.points.length;
    const y = panel.points.reduce((sum, point) => sum + point[1], 0) / panel.points.length;
    ctx.font = `600 ${14 / zoom}px ${theme.labelFont || fonts.hand.css}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = panelDimensions(panel);
    const w = ctx.measureText(label).width + 20 / zoom;
    const h = 25 / zoom;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, 6 / zoom);
    ctx.fillStyle = theme.galaxy;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x, y);
  }
  const selected = preview.item && page.items.find(item => item.id === preview.item);
  if (selected && !selected.hidden) {
    const { x, y, w, h } = selected;
    ctx.save();
    ctx.translate(x+w/2,y+h/2);
    ctx.rotate((selected.rotation || 0)*Math.PI/180);
    ctx.translate(-x-w/2,-y-h/2);
    const handle = 10 / zoom;
    ctx.strokeStyle = theme.galaxy;
    ctx.lineWidth = 1.5 / zoom;
    ctx.strokeRect(x, y, w, h);
    if (!selected.locked && !preview.crop) {
      ctx.beginPath();
      ctx.moveTo(x+w/2,y);
      ctx.lineTo(x+w/2,y-28/zoom);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x+w/2,y-28/zoom,6/zoom,0,Math.PI*2);
      ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
    }
    if (!selected.locked || preview.crop) {
      ctx.fillStyle = theme.aqua;
      for (const [sideX, sideY] of resizeCorners) {
        const left = x + (sideX > 0 ? w : 0) - handle / 2;
        const top = y + (sideY > 0 ? h : 0) - handle / 2;
        ctx.fillRect(left, top, handle, handle);
        ctx.strokeRect(left, top, handle, handle);
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

export function repeatedTextBounds(ctx, style, page) {
  const fontSize = clamp(Number(style.fontSize) || 30, 10, 160);
  const margin = Math.min(24, page.w / 5, page.h / 5);
  const padding = style.fill ? 8 : 0;
  const availableWidth = page.w - 2 * margin;
  const h = Math.min(fontSize * 1.25 + padding * 2, page.h - 2 * margin);
  const font = `400 ${fontSize}px ${(fonts[style.font] || fonts.hand).css}`;
  ctx.save();
  ctx.font = font;
  const w = Math.min(ctx.measureText(style.text).width + padding * 2 + 2, availableWidth);
  ctx.restore();
  const corner = typeof style.corner === 'string' ? style.corner : 'bottom-right';
  const { x, y } = style.position || {};
  const left = margin, top = margin;
  const travelX = Math.max(1, availableWidth - w);
  const travelY = Math.max(1, page.h - 2 * margin - h);
  const minU = -left / travelX;
  const maxU = (page.w - left - w) / travelX;
  const minV = -top / travelY;
  const maxV = (page.h - top - h) / travelY;
  const u = corner === 'custom' && Number.isFinite(x) ? clamp(x, minU, maxU) : Number(corner.endsWith('right'));
  const v = corner === 'custom' && Number.isFinite(y) ? clamp(y, minV, maxV) : Number(corner.startsWith('bottom'));
  return { x: left + u * travelX, y: top + v * travelY, w, h, left, top, travelX, travelY, u, v, minU, maxU, minV, maxV, font, padding };
}

function drawRepeatedText(ctx, style, page) {
  if (typeof style.text !== 'string' || !style.text.trim()) return;
  const { x, y, w, h, font, padding } = repeatedTextBounds(ctx, style, page);
  ctx.save();
  ctx.font = font;
  if (style.fill) {
    ctx.fillStyle = style.fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(8, w / 2, h / 2));
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = style.color;
  ctx.fillText(style.text, x + w / 2, y + h / 2, Math.max(1, w - padding * 2));
  ctx.restore();
}
