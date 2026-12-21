import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedPageIndexes,zipStore,rasterPdf,pdfPageLayout,videoClipRange} from '../public/exports.js';
import {adjustedTopSpace,splitCells,geometry,pageSize,refitBackground,resizePage,resizeCorners,resizeFromCorner} from '../public/geometry.js';
import {currentLanguage, relativeTime, setLanguage, t} from '../public/i18n.js';

test('extra top space shortens the top row without moving the internal dividers', () => {
  const page = { layout: 'classic', spacing: 24, items: [] };
  const before = geometry(page);
  page.topSpace = adjustedTopSpace(page, 100);
  const after = geometry(page);
  assert.equal(after.panels[0].y, before.panels[0].y + 100);
  assert.equal(after.panels[0].h, before.panels[0].h - 100);
  assert.deepEqual(after.panels.slice(1), before.panels.slice(1));
  assert.deepEqual(after.guides, before.guides);
  page.topSpace = adjustedTopSpace(page, 1200);
  assert.ok(geometry(page).panels[0].h >= 42);
});

test('resizing a panel refits its background and preserves a manual crop', () => {
  const from = { x: 24, y: 24, w: 800, h: 800 };
  const to = { ...from, y: 424, h: 400 };
  const background = { x: -366, y: 24, w: 1600, h: 800, backgroundFit: 'cover' };
  const resized = refitBackground(background, from, to);
  assert.deepEqual(resized, { x: 29, y: 424, w: 800, h: 400, backgroundFit: 'cover' });
  assert.deepEqual(refitBackground(resized, to, from), background);

  const legacyContained = { x: 24, y: 224, w: 800, h: 400 };
  assert.deepEqual(refitBackground(legacyContained, from, to), {
    x: 24, y: 424, w: 800, h: 400, backgroundFit: 'contain'
  });
});

test('switching locale updates editor labels without changing model identifiers', () => {
  const page = { size: 'story' };
  const originalSize = pageSize(page);
  const originalLanguage = currentLanguage();
  try {
    setLanguage('en');
    assert.equal(t('Khung {0}', 3), 'Panel 3');
    assert.equal(t('Dự án: {0}', 'Truyện Việt'), 'Project: Truyện Việt');
    assert.equal(t('Số trang xuất không hợp lệ.'), 'Invalid export page count.');
    assert.equal(relativeTime(-1, 'minute'), '1 minute ago');
    assert.equal(pageSize(page).label, '9:16 · Portrait');
    assert.equal(setLanguage('es'), false);
    assert.equal(currentLanguage(), 'en');

    setLanguage('vi');
    assert.equal(t('Khung {0}', 3), 'Khung 3');
    assert.equal(pageSize(page), originalSize);
    assert.equal(pageSize(page).label, '9:16 · Dọc');
  } finally {
    setLanguage(originalLanguage);
  }
});

test('page ranges reject bad input and deduplicate in reading order',()=>{
 assert.deepEqual(selectedPageIndexes('3,1-3,5',5),[0,1,2,4]);
 assert.deepEqual(selectedPageIndexes('',2),[0,1]);
 for(const input of ['0','2-1','6','1,','x','1-200000'])assert.throws(()=>selectedPageIndexes(input,5));
});
test('recursive split keeps other cells intact and uses requested ratio',()=>{
 const page={layout:'classic',items:[],spacing:20};const before=geometry(page).panels;
 const cells=splitCells(page,0,'x',.35);assert.ok(cells);assert.equal(cells.length,before.length+1);
 assert.ok(Math.abs((cells[0][2]-cells[0][0])/(cells[1][2]-cells[0][0])-.35)<1e-9);
 const next={...page,cells};const split=splitCells(next,1,'y',.6);assert.ok(split);assert.deepEqual(split[0],cells[0]);assert.equal(split.length,cells.length+1);
 assert.equal(splitCells({...page,cells:Array.from({length:32},()=>[0,0,1,1])},0,'x'),null);
});
test('ZIP preserves UTF-8 filename, file size and signature', async () => {
  const name = 'trang-001-Đẹp.txt';
  const data = new TextEncoder().encode('Truyện Việt');
  const blob = zipStore([{name, data}]);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const header = new DataView(bytes.buffer);
  assert.equal(header.getUint32(0, true), 0x04034b50);
  assert.equal(header.getUint32(22, true), data.length);
  const nameLength = header.getUint16(26, true);
  assert.equal(new TextDecoder().decode(bytes.subarray(30, 30 + nameLength)), name);
  const dataStart = 30 + nameLength + header.getUint16(28, true);
  assert.deepEqual(bytes.subarray(dataStart, dataStart + data.length), data);
});
test('PDF contains a page tree and byte-accurate xref offsets',async()=>{
 const blob=rasterPdf([{width:1,height:1,data:new Uint8Array([255,216,255,217])}]);const text=await blob.text();const start=Number(/startxref\n(\d+)/.exec(text)[1]);assert.equal(text.slice(start,start+4),'xref');
 for(const [i,row] of text.slice(start).split('\n').slice(3,8).entries()){const offset=Number(row.slice(0,10));assert.ok(text.slice(offset).startsWith(`${i+1} 0 obj`));}
});

import {drawBubble, drawPage, repeatedTextBounds} from '../public/drawing.js';
test('all four resize handles pin the opposite corner even on rotated objects', () => {
  const world = (item, xSide, ySide) => {
    const angle = item.rotation * Math.PI / 180;
    const x = xSide * item.w / 2, y = ySide * item.h / 2;
    return [item.x + item.w / 2 + x * Math.cos(angle) - y * Math.sin(angle),
      item.y + item.h / 2 + x * Math.sin(angle) + y * Math.cos(angle)];
  };
  for (const [type, lockAspect] of [['image', true], ['image', false], ['bubble', false]]) {
    const item = { type, lockAspect, rotation: 35, x: 125, y: 215, w: 180, h: 120 };
    const angle = item.rotation * Math.PI / 180;
    for (const [sideX, sideY] of resizeCorners) {
      const dx = -sideX * 39, dy = -sideY * 25;
      const resized = { ...item, ...resizeFromCorner(item, [sideX, sideY],
        dx * Math.cos(angle) - dy * Math.sin(angle), dx * Math.sin(angle) + dy * Math.cos(angle)) };
      assert.ok(resized.w < item.w && resized.h < item.h);
      const fixed = world(item, -sideX, -sideY);
      const actual = world(resized, -sideX, -sideY);
      assert.ok(Math.hypot(fixed[0] - actual[0], fixed[1] - actual[1]) < 1e-9);
      if (type === 'image' && lockAspect) assert.ok(Math.abs(resized.w / resized.h - item.w / item.h) < 1e-9);
      else assert.deepEqual([Math.round(resized.w), Math.round(resized.h)], [141, 95]);
    }
  }
});

test('hand-drawn dialogue and tags keep their fill and leave openings in the ink', () => {
  for (const style of ['modern', 'oval', 'thought', 'shout', 'whisper', 'tag', 'tagName', 'tagPlace', 'tagTime', 'note']) {
    const commands = [];
    const ctx = new Proxy({ measureText: text => ({ width: text.length * 8 }) }, {
      get: (target, key) => target[key] ?? ((...args) => commands.push([key, ...args]))
    });
    const item = { type: 'bubble', style, dialogueBorder: 'hand-drawn', tail: 'none',
      text: 'Lời thoại', stroke: 4, x: 10, y: 20, w: 190, h: 100 };
    drawBubble(ctx, item);
    const fill = commands.findIndex(([key]) => key === 'fill');
    const ink = commands.slice(fill + 1, commands.findIndex(([key]) => key === 'stroke'));
    assert.ok(fill >= 0 && ink.some(([key]) => key === 'lineTo'), style);
    assert.ok(ink.filter(([key]) => key === 'moveTo').length >= 2, style);
    assert.ok(!ink.some(([key]) => key === 'closePath' || key === 'setLineDash'), style);
    commands.length = 0;
    drawBubble(ctx, item);
    assert.deepEqual(commands.slice(commands.findIndex(([key]) => key === 'fill') + 1,
      commands.findIndex(([key]) => key === 'stroke')), ink, style);
  }
});

test('free text renders lettering without a bubble and uses the full text area', () => {
  const drawn = [];
  const ctx = {
    measureText: text => ({ width: [...text].length * 8 }),
    fillText: (...args) => drawn.push(args),
  };
  const item = { type: 'bubble', style: 'text', tail: 'none', font: 'hand',
    fontSize: 16, x: 10, y: 20, w: 80, h: 32, align: 'left', text: 'Đêm yên ả' };
  assert.deepEqual(drawBubble(ctx, item), { overflow: false, size: 16 });
  assert.deepEqual(drawn, [[item.text, item.x, 36, item.w]]);
});

test('free text can draw a rounded background behind its lettering', () => {
  const drawn = [];
  const ctx = {
    beginPath() {},
    roundRect: (...args) => drawn.push(args),
    fill() { drawn.push(this.fillStyle); },
    fillText() { drawn.push(this.fillStyle); },
    measureText: text => ({ width: [...text].length * 8 }),
  };
  drawBubble(ctx, { type: 'bubble', style: 'text', x: 4, y: 8, w: 100, h: 50,
    text: 'Title', fontSize: 22, fill: '#fff7dd', color: '#142025', radius: 12 });
  assert.deepEqual(drawn, [[4, 8, 100, 50, 12], '#fff7dd', '#142025']);
});

test('a dragged repeating label keeps its relative position across page sizes', () => {
  const ctx = { save() {}, restore() {}, measureText: () => ({width: 70}) };
  const style = { text: '@hihihi', corner: 'bottom-right', fontSize: 32, margin: 24 };
  const page = { w: 900, h: 1200 };
  const anchored = repeatedTextBounds(ctx, style, page);
  assert.equal(anchored.x + anchored.w, page.w - 24);
  assert.equal(anchored.y + anchored.h, page.h - 24);
  const custom = { ...style, corner: 'custom', position: {x: .25, y: .75} };
  for (const target of [page, { w: 1280, h: 720 }]) {
    const bounds = repeatedTextBounds(ctx, custom, target);
    assert.equal(bounds.x, bounds.left + bounds.travelX * .25);
    assert.equal(bounds.y, bounds.top + bounds.travelY * .75);
  }
});

test('a repeating label can reach the gutter without leaving the page', () => {
  const ctx = { save() {}, restore() {}, measureText: () => ({width: 70}) };
  const page = { w: 900, h: 1200 };
  const style = { text: '@hihihi', corner: 'custom', fontSize: 32, position: {x: .5, y: -.01} };
  const onPage = repeatedTextBounds(ctx, style, page);
  assert.ok(onPage.y >= 0 && onPage.y < 24);
  style.position.y = -999;
  assert.equal(repeatedTextBounds(ctx, style, page).y, 0);
});

test('shared text renders once per page and stays hidden on pages with a local copy', () => {
  const originalPath = globalThis.Path2D;
  globalThis.Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
  };
  try {
    const labels = [];
    const ctx = new Proxy({
      canvas: { width: 900, height: 1200 },
      measureText: () => ({ width: 70 }),
      fillText: text => labels.push(text),
    }, { get: (target, key) => key in target ? target[key] : () => {} });
    const page = { layout: 'classic', items: [] };
    const preview = { repeatedText: { text: '@hihihi', scope: 'frame', allowOverflow: true } };
    drawPage(ctx, page, () => null, preview);
    assert.deepEqual(labels, ['@hihihi']);
    labels.length = 0;
    drawPage(ctx, { ...page, hideRepeatedText: true }, () => null, preview);
    assert.deepEqual(labels, []);
  } finally {
    if (originalPath) globalThis.Path2D = originalPath;
    else delete globalThis.Path2D;
  }
});

test('Vietnamese decomposed input renders as complete NFC graphemes',()=>{
 const drawn=[];
 const ctx=new Proxy({measureText:s=>({width:[...s].length*8}),fillText:s=>drawn.push(s)},{get:(obj,key)=>key in obj?obj[key]:()=>{}});
 const text='Truyện tiếng Việt: Ắ Ề Ỡ ự';
 drawBubble(ctx,{type:'bubble',style:'modern',tail:'none',font:'roboto',fontSize:16,x:0,y:0,w:500,h:160,text:text.normalize('NFD')});
 assert.equal(drawn.join(' '),text);assert.equal(drawn.join(' ').normalize('NFC'),drawn.join(' '));
});

test('bubble layout reuses measurements during movement and updates after edits', () => {
  let measurements = 0;
  const drawn = [];
  const ctx = new Proxy({
    measureText: text => { measurements++; return {width: [...text].length * 8}; },
    fillText: text => drawn.push(text),
  }, { get: (obj, key) => key in obj ? obj[key] : () => {} });
  const item = { type: 'bubble', style: 'modern', tail: 'none', font: 'hand',
    fontSize: 16, x: 0, y: 0, w: 500, h: 160, text: 'Đây là lời thoại.' };
  drawBubble(ctx, item);
  const initialMeasurements = measurements;
  item.x = 30;
  drawBubble(ctx, item);
  assert.equal(measurements, initialMeasurements);
  item.text = 'Câu thoại đã đổi.';
  drawBubble(ctx, item);
  assert.equal(drawn.at(-1), item.text);
  const updatedMeasurements = measurements;
  item.w = 80;
  drawBubble(ctx, item);
  assert.ok(measurements > updatedMeasurements);
});

test('resizing a page preserves item proportions and keeps legacy dimensions', () => {
  const page = {
    layout: 'diagonal',
    items: [{ type: 'image', panel: 0, x: 120, y: 300, w: 160, h: 80 }],
  };
  assert.deepEqual([pageSize(page).width, pageSize(page).height], [900, 1200]);
  for (const [key, width, height] of [['story', 900, 1600], ['square', 1080, 1080], ['landscape', 1280, 720]]) {
    const resized = resizePage(page, key);
    assert.deepEqual([pageSize(resized).width, pageSize(resized).height], [width, height]);
    assert.equal(resized.items[0].w / resized.items[0].h, 2);
    assert.ok(geometry(resized).panels.every(panel => panel.points.every(([x, y]) =>
      x >= 0 && y >= 0 && x <= width && y <= height)));
    assert.equal(page.items[0].x, 120);
  }
});

test('PDF preserves each page aspect ratio in a mixed-size export', async () => {
  const data = new Uint8Array([255, 216, 255, 217]);
  const pdf = await rasterPdf([{ width: 900, height: 1600, data },
    { width: 2160, height: 2160, data }]).text();
  assert.match(pdf, /\/MediaBox \[0 0 405 720\]/);
  assert.match(pdf, /\/MediaBox \[0 0 720 720\]/);
  assert.match(pdf, /q 405 0 0 720 0 0 cm/);
});

test('print PDFs encode the trim and bleed sizes and keep fitted artwork in the safe area', async () => {
  const image = { width: 900, height: 1200, data: new Uint8Array([255, 216, 255, 217]) };
  const paper = { width: 210, height: 297, bleed: 3, safe: 5, fill: false };
  const portrait = pdfPageLayout(image, paper);
  const landscape = pdfPageLayout({ ...image, width: 1200, height: 900 }, paper);
  assert.equal(portrait.width, landscape.height);
  assert.equal(portrait.height, landscape.width);
  assert.ok(portrait.art[2] >= (paper.bleed + paper.safe) * 72 / 25.4 - .001);
  assert.ok(portrait.art[3] >= (paper.bleed + paper.safe) * 72 / 25.4 - .001);
  const fill = pdfPageLayout(image, { ...paper, fill: true });
  assert.ok(fill.art[2] <= 0 && fill.art[3] <= 0);
  const pdf = await rasterPdf([image], paper).text();
  assert.match(pdf, /\/TrimBox \[8\.504 8\.504 603\.78 850\.394\]/);
  assert.match(pdf, /\/BleedBox \[0 0 612\.283 858\.898\]/);
});

test('video trim ranges stay within source duration', () => {
  assert.deepEqual(videoClipRange({}, 4), { start: 0, end: 4 });
  assert.deepEqual(videoClipRange({ videoStart: .5, videoEnd: 1.25 }, 4), { start: .5, end: 1.25 });
  assert.deepEqual(videoClipRange({ videoStart: 8, videoEnd: 9 }, 4), { start: 3.95, end: 4 });
});
