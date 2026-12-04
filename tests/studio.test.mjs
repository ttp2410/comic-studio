import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedPageIndexes,zipStore,rasterPdf} from '../public/exports.js';
import {splitCells,geometry,pageSize,resizePage} from '../public/geometry.js';
import {currentLanguage, relativeTime, setLanguage, t} from '../public/i18n.js';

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

test('legacy per-panel text renders only once per page', () => {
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
    drawPage(ctx, { layout: 'classic', items: [] }, () => null, {
      repeatedText: { text: '@hihihi', scope: 'frame', allowOverflow: true },
    });
    assert.deepEqual(labels, ['@hihihi']);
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
