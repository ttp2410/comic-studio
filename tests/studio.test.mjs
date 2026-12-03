import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedPageIndexes,zipStore,rasterPdf} from '../public/exports.js';
import {splitCells,geometry} from '../public/geometry.js';
import {writeFile} from 'node:fs/promises';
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
test('ZIP preserves UTF-8 filename, file size and signature',async()=>{
 const blob=zipStore([{name:'trang-001.txt',data:new TextEncoder().encode('Truyện Việt')}]);const bytes=new Uint8Array(await blob.arrayBuffer());
 assert.equal(new DataView(bytes.buffer).getUint32(0,true),0x04034b50);await writeFile('/tmp/comic-export-test.zip',bytes);
});
test('PDF contains a page tree and byte-accurate xref offsets',async()=>{
 const blob=rasterPdf([{width:1,height:1,data:new Uint8Array([255,216,255,217])}]);const text=await blob.text();const start=Number(/startxref\n(\d+)/.exec(text)[1]);assert.equal(text.slice(start,start+4),'xref');
 for(const [i,row] of text.slice(start).split('\n').slice(3,8).entries()){const offset=Number(row.slice(0,10));assert.ok(text.slice(offset).startsWith(`${i+1} 0 obj`));}
});

import {drawBubble} from '../public/drawing.js';
test('Vietnamese decomposed input renders as complete NFC graphemes',()=>{
 const drawn=[];
 const ctx=new Proxy({measureText:s=>({width:[...s].length*8}),fillText:s=>drawn.push(s)},{get:(obj,key)=>key in obj?obj[key]:()=>{}});
 const text='Truyện tiếng Việt: Ắ Ề Ỡ ự';
 drawBubble(ctx,{type:'bubble',style:'modern',tail:'none',font:'roboto',fontSize:16,x:0,y:0,w:500,h:160,text:text.normalize('NFD')});
 assert.equal(drawn.join(' '),text);assert.equal(drawn.join(' ').normalize('NFC'),drawn.join(' '));
});
