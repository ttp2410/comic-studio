import { currentLanguage, formatDate, t } from './i18n.js';
import {icon} from './icons.js';
import {uid} from './ids.js';
import {pageSize,geometry,cellsOf} from './geometry.js';
import {includesPoint,localPoint,drawBubble,fonts} from './drawing.js';
import {download} from './exports.js';
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copy=x=>structuredClone(x);
export function installStudio(b) {
 let ids=[],clipboard=null,gesture=null,lines=[],focusPanels=null,editing=null,replaceMode=false,lastProject=null;
 const overlay=document.createElement('div');overlay.id='studio-overlay';overlay.innerHTML='<svg></svg><div class="floating-tools" hidden></div>';
 document.body.append(overlay);const svg=overlay.querySelector('svg'),bar=overlay.querySelector('.floating-tools');
 const warning=document.createElement('div');warning.className='text-overflow';warning.hidden=true;overlay.append(warning);const measureCanvas=document.createElement('canvas');measureCanvas.width=1;measureCanvas.height=1;const measureContext=measureCanvas.getContext('2d');
 const dialog=document.createElement('dialog');dialog.className='dialog studio-dialog';dialog.innerHTML=`<header><h2></h2><button type="button" class="icon-button">×</button></header><div class="studio-dialog-body"></div>`;document.body.append(dialog);
 let pageEditTimer, pendingPageEdit;
 function commitPageEdit() {
  clearTimeout(pageEditTimer);
  const pending = pendingPageEdit;
  pendingPageEdit = null;
  if (!pending || s().project.id !== pending.projectId) return;
  const page = s().project.pages.find(page => page.id === pending.pageId);
  if (page && page[pending.field] !== pending.value) b.change(() => page[pending.field] = pending.value);
 }
 dialog.addEventListener('close', commitPageEdit);
 const body=dialog.lastElementChild;dialog.querySelector('button').onclick=()=>dialog.close();
 const buttons=(commands)=>commands.map(([id,label])=>`<button type="button" class="button outlined" data-pro="${id}">${label}</button>`).join('');
 const open=(title,html)=>{commitPageEdit();dialog.querySelector('h2').textContent=title;body.innerHTML=html;if(!dialog.open)dialog.showModal();};
 const s = () => b.state();
 function items() {
  const { page, selection } = s();
  if (!page || !selection) return [];
  const selected = new Set(ids.includes(selection) ? ids : [selection]);
  const groups = new Set(page.items.filter(item => selected.has(item.id) && item.group).map(item => item.group));
  return page.items.filter(item => selected.has(item.id) || (item.group && groups.has(item.group)));
 }
 const point=e=>{const state=s(), r=state.canvas.getBoundingClientRect(), size=pageSize(state.page);return {x:(e.clientX-r.left)*size.width/r.width,y:(e.clientY-r.top)*size.height/r.height};};
 const world=(i,x,y)=>{const a=(i.rotation||0)*Math.PI/180,cx=i.x+i.w/2,cy=i.y+i.h/2;return {x:cx+(x-cx)*Math.cos(a)-(y-cy)*Math.sin(a),y:cy+(x-cx)*Math.sin(a)+(y-cy)*Math.cos(a)};};
 const bounds=i=>{const pts=[[i.x,i.y],[i.x+i.w,i.y],[i.x+i.w,i.y+i.h],[i.x,i.y+i.h]].map(([x,y])=>world(i,x,y));const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);return {x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};};
 const groupBounds=list=>{const boxes=list.map(bounds);const x=Math.min(...boxes.map(i=>i.x)),y=Math.min(...boxes.map(i=>i.y));return {x,y,w:Math.max(...boxes.map(i=>i.x+i.w))-x,h:Math.max(...boxes.map(i=>i.y+i.h))-y};};
 function select(next){ids=[...new Set(next)].filter(id=>s().page.items.some(i=>i.id===id));b.select(ids.at(-1)||null);b.render();}
 function expandGroups(list) {
  const groups = new Set(list.map(item => item.group).filter(Boolean));
  return s().page.items.filter(item => list.includes(item) || groups.has(item.group)).map(item => item.id);
 }
 function insertCopies(source, offset) {
  if (!source.length) return;
  const groups = new Map();
  const model = s().page;
  const panelCount = geometry(model).panels.length;
  b.change(() => {
   ids = source.map(item => {
    const clone = { ...copy(item), id: uid(), x: item.x + offset, y: item.y + offset, panel: Math.min(item.panel, panelCount - 1) };
    if (clone.group) {
     if (!groups.has(clone.group)) groups.set(clone.group, uid());
     clone.group = groups.get(clone.group);
    }
    model.items.push(clone);
    return clone.id;
   });
   b.select(ids.at(-1));
  });
 }
 function command(id){const selected = items(); const list=selected.filter(i=>!i.locked); if(id==='split'){open(t("Chia khung theo tỉ lệ"),`<label>${t("Hướng chia")}<select id="split-axis"><option value="x">${t("Dọc · trái / phải")}</option><option value="y">${t("Ngang · trên / dưới")}</option></select></label><label>${t("Phần đầu (%)")}<input id="split-ratio" type="number" min="15" max="85" value="50"></label><label>${t("Nội dung hiện có")}<select id="split-policy"><option value="fit">${t("Co vừa ô mới")}</option><option value="keep">${t("Giữ vị trí và kích thước, cắt theo ô")}</option><option value="free">${t("Đưa ra lớp tự do trên trang")}</option></select></label>${buttons([['confirm-split',t("Chia khung")]])}`);return;}if(id==='confirm-split'){const ratio=Number($('split-ratio').value);if(!Number.isFinite(ratio)||ratio<15||ratio>85){b.toast(t("Nhập tỉ lệ từ 15 đến 85%."));return;}b.split($('split-axis').value,ratio/100,$('split-policy').value);dialog.close();return;}if(id==='project-tools'){open(t("Lưu trữ dự án"),`<p>${t("Lưu mốc để quay lại quá trình làm truyện, hoặc đóng gói cả trang và ảnh nguồn để chuyển máy.")}</p>${buttons([['history',t("Phiên bản & khôi phục")],['package',t("Đóng gói dự án")]])}`);return;}if(id==='pages')return pagesDialog();if(id==='history')return historyDialog();if(id==='templates')return templatesDialog();if(id==='package')return packageProject();if(id==='focus'){if(focusPanels){b.panel('library',focusPanels[0]);b.panel('properties',focusPanels[1]);focusPanels=null;}else {focusPanels=[$('toggle-library').ariaExpanded==='true',$('toggle-properties').ariaExpanded==='true'];b.panel('library',false);b.panel('properties',false);}return;}
 if(id==='spread'){
  const { project, page } = s();
  const index = project.pages.indexOf(page);
  const left = pageSize(page), right = pageSize(project.pages[index + 1] || page);
  b.zoom(Math.min((b.stage.clientWidth-96)/(left.width+right.width),(b.stage.clientHeight-85)/Math.max(left.height,right.height)));
  return;
 }
 if(id==='copy'){if(items().length){clipboard={project:s().project.id,items:copy(items())};b.toast(t("Đã chép {0} đối tượng.", clipboard.items.length));}return;}
 if (id === 'paste') {
  if (!clipboard) return;
  if (clipboard.project !== s().project.id) {
   b.toast(t("Bộ nhớ tạm hiện dùng trong cùng dự án."));
   return;
  }
  insertCopies(clipboard.items, 20);
  return;
 }
 if (id === 'duplicate') {
  insertCopies(selected, 14);
  return;
 }
 if (id === 'lock-group' && selected.length > 1) {
  const locked = !selected.every(item => item.locked);
  b.change(() => { for (const item of selected) item.locked = locked; });
  return;
 }
 if (id === 'ungroup' && selected.some(item => item.group)) {
  b.change(() => { for (const item of selected) delete item.group; });
  return;
 }
 if(id==='replace'){if(list[0]?.type==='image'){replaceMode=true;replaceBanner.hidden=false;b.view('assets');b.toast(t("Chọn trạng thái trong thư viện để thay ảnh, giữ vị trí và kích thước."));}return;}
 if(id==='favorite'){const asset=s().project.assets.find(a=>a.id===list[0]?.asset);if(asset)b.change(()=>{asset.favorite=!asset.favorite;});b.assets();return;}
 if(id==='text')return editText();
 if(id==='save-style'){if(list[0]?.type!=='bubble'||list[0].style==='text')return;open(t("Lưu kiểu thoại"),`<label>${t("Tên kiểu")}<input id="preset-name" maxlength="60" value="${t("Kiểu thoại của tôi")}"></label>${buttons([['confirm-style',t("Lưu kiểu")]])}`);return;}
 if(id==='save-layout'){open(t("Lưu bố cục"),`<label>${t("Tên bố cục")}<input id="preset-name" maxlength="60" value="${t("Bố cục của tôi")}"></label>${buttons([['confirm-layout',t("Lưu bố cục")]])}`);return;}
 if(id==='confirm-style'||id==='confirm-layout'){const name=$('preset-name').value.trim();if(!name)return;const value=id==='confirm-style'?copy(items()[0]):Object.fromEntries(['layout','cells','dividers','panels','spacing','radius','borderColor','borderWidth','borderStyle'].filter(k=>s().page[k]!==undefined).map(k=>[k,copy(s().page[k])]));if(id==='confirm-style'){delete value.group;delete value.id;}b.change(()=>{s().project.meta??={};const key=id==='confirm-style'?'styles':'layouts';s().project.meta[key]??=[];s().project.meta[key].push({id:uid(),name,value});});dialog.close();return;}
 if(id==='frames')return framesDialog();
 if(!list.length || (id==='group' && (list.length < 2 || list.length !== selected.length))) return;
 b.change(()=>{
   if(id==='delete'){s().page.items=s().page.items.filter(i=>!list.includes(i));ids=[];b.select(null);return;}
   if(id==='group'){const key=uid();list.forEach(i=>i.group=key);return;}
   const box=groupBounds(list);
   if(id.startsWith('align-')){const direction=id.slice(6);for(const i of list){const r=bounds(i);if(direction==='left')i.x+=box.x-r.x;if(direction==='right')i.x+=box.x+box.w-r.x-r.w;if(direction==='center')i.x+=box.x+box.w/2-r.x-r.w/2;if(direction==='top')i.y+=box.y-r.y;if(direction==='bottom')i.y+=box.y+box.h-r.y-r.h;if(direction==='middle')i.y+=box.y+box.h/2-r.y-r.h/2;}return;}
   if(id.startsWith('distribute-')&&list.length>2){const horizontal=id.endsWith('x'),key=horizontal?'x':'y',size=horizontal?'w':'h';const sorted=[...list].sort((a,c)=>bounds(a)[key]-bounds(c)[key]);const boxes=sorted.map(bounds),start=boxes[0][key],end=boxes.at(-1)[key]+boxes.at(-1)[size];const gap=(end-start-boxes.reduce((n,i)=>n+i[size],0))/(list.length-1);let at=start;sorted.forEach((i,k)=>{i[key]+=at-boxes[k][key];at+=boxes[k][size]+gap;});}
 });
 }
 $('inspector').addEventListener('click',e=>{const id=e.target.closest('[data-pro]')?.dataset.pro;if(id)command(id);});
 bar.onclick=e=>{const id=e.target.closest('[data-pro]')?.dataset.pro;if(id)command(id);};
 const replaceBanner=document.createElement('div');replaceBanner.className='background-banner';replaceBanner.hidden=true;replaceBanner.innerHTML='<span></span><button type="button" class="icon-button">×</button>';$('assets-view').prepend(replaceBanner);replaceBanner.querySelector('button').onclick=()=>{replaceMode=false;replaceBanner.hidden=true;};
 const tools = document.createElement('details');
 tools.className = 'studio-tools-menu';
 function translate() {
  dialog.querySelector('button').setAttribute('aria-label', t("Đóng bảng công cụ"));
  replaceBanner.querySelector('span').textContent = t("Chọn ảnh để thay trạng thái");
  replaceBanner.querySelector('button').setAttribute('aria-label', t("Hủy đổi trạng thái"));
  tools.innerHTML = `<summary class="button" title="${t("Trang, mẫu, chế độ xem và lưu trữ")}">${icon('sliders',16)}<span>${t("Công cụ")}</span></summary><div class="studio-tools-popover">${buttons([['pages',t("Trang & chương")],['templates',t("Mẫu đã lưu")],['focus',t("Tập trung")],['spread',t("Hai trang")],['project-tools',t("Lưu trữ…")]])}</div>`;
 }
 translate();
 document.querySelector('.workspace-actions').insertBefore(tools, $('toggle-properties'));
 tools.onclick = event => {
  const id = event.target.closest('[data-pro]')?.dataset.pro;
  if (id) { tools.open = false; command(id); }
 };
 document.addEventListener('pointerdown', event => { if (!tools.contains(event.target)) tools.open = false; });
 tools.addEventListener('keydown', event => { if(event.key === 'Escape') { tools.open = false; tools.querySelector('summary').focus(); } });

 function paint(){const state=s();if(!state.page||$('editor').hidden){overlay.hidden=true;return;}overlay.hidden=false;
  if(lastProject!==state.project.id){lastProject=state.project.id;ids=[];clipboard=null;replaceMode=false;}
  const selected = items();
  ids = selected.map(item => item.id);
  const group = selected.length > 1 && selected[0].group && selected.every(item => item.group === selected[0].group);
  const locked = selected.length > 1 && selected.every(item => item.locked);
  const groupActions = group
   ? [['lock-group', t(locked ? "Mở khóa nhóm" : "Khóa nhóm")], ['ungroup', t("Tách nhóm")]]
   : [...(!selected.some(item => item.locked) ? [['group', t("Nhóm")]] : []),
    ...(selected.some(item => item.group) ? [['ungroup', t("Tách nhóm")]] : [])];
  if (ids.length > 1) {
   $('selection-title').textContent = t(group ? "Nhóm · {0} đối tượng" : "{0} đối tượng", ids.length);
   const inspector = $('inspector');
   const key = JSON.stringify([currentLanguage(), selected.map(item => [item.id, item.group, item.locked])]);
   const images = selected.filter(item => item.type === 'image');
   if (inspector.firstElementChild?.dataset.multiSelection !== key) {
    inspector.innerHTML = `<section class="multi-inspector" data-multi-selection="${esc(key)}">
    ${images.length ? b.groupImageOpacityField(images) : ''}${buttons([
    ...groupActions, ['duplicate', t(group ? "Nhân bản nhóm" : "Nhân bản")], ['copy', t("Chép")],
    ...(!locked ? [['align-left', t("Căn trái")], ['align-center', t("Giữa ngang")],
     ['align-right', t("Căn phải")], ['align-top', t("Căn trên")], ['align-middle', t("Giữa dọc")],
     ['align-bottom', t("Căn dưới")], ['distribute-x', t("Giãn đều ngang")], ['distribute-y', t("Giãn đều dọc")]] : [])
   ])}</section>`;
   }
  }
  const r=state.canvas.getBoundingClientRect(),stage=b.stage.getBoundingClientRect(),z=r.width/pageSize(state.page).width;overlay.style.cssText=`position:fixed;left:${stage.left}px;top:${stage.top}px;width:${stage.width}px;height:${stage.height}px;pointer-events:none;overflow:hidden;z-index:3`;svg.setAttribute('width',stage.width);svg.setAttribute('height',stage.height);
  const ox=r.left-stage.left,oy=r.top-stage.top;let shapes='';
  if(ids.length>1 && !gesture?.outsidePage) for(const i of items()){if(i.hidden)continue;const box=bounds(i);shapes+=`<rect x="${ox+box.x*z}" y="${oy+box.y*z}" width="${box.w*z}" height="${box.h*z}" fill="none" stroke="#2b4d7d" stroke-dasharray="4 3"/>`;}
  if(gesture?.box){const box=gesture.box;shapes+=`<rect x="${ox+box.x*z}" y="${oy+box.y*z}" width="${box.w*z}" height="${box.h*z}" fill="#84cfd133" stroke="#2b4d7d"/>`;}
  for(const l of lines)shapes+=`<line x1="${ox+l.x1*z}" y1="${oy+l.y1*z}" x2="${ox+l.x2*z}" y2="${oy+l.y2*z}" stroke="#a84482" stroke-dasharray="4 3"/>`;
  const one=items().length===1?items()[0]:null;
  if(one?.type==='bubble'&&one.style!=='thought'&&one.tail!=='none'&&!['sfx','caption','note'].includes(one.style)&&!one.style.startsWith('tag')){const p=tailPoint(one);shapes+=`<circle cx="${ox+p.x*z}" cy="${oy+p.y*z}" r="6" fill="#84cfd1" stroke="#2b4d7d"/>`;}
  svg.innerHTML=shapes;warning.hidden=true;if(one?.type==='bubble'&&!state.pointer&&!gesture){measureContext.save();const metrics=drawBubble(measureContext,one);measureContext.restore();warning.hidden=!metrics.overflow;warning.textContent=t(one.style==='text'
    ? "Chữ đang bị cắt. Kéo rộng vùng chữ, giảm cỡ chữ hoặc bật Tự vừa chữ."
    : "Chữ đang bị cắt. Tăng kích thước thoại, giảm cỡ chữ hoặc bật Tự vừa chữ.");}bar.hidden=!ids.length||Boolean(gesture)||Boolean(editing)||Boolean(state.pointer)||state.tool==='crop';
  if(!bar.hidden){const box=groupBounds(items());bar.style.left=Math.max(8,Math.min(stage.width-270,ox+box.x*z))+'px';const above=oy+box.y*z-82;bar.style.top=(above>=6?above:oy+(box.y+box.h)*z+18)+'px';bar.innerHTML=ids.length>1?`<span>${t("{0} đối tượng", ids.length)}</span>`+buttons([...groupActions,['duplicate',t(group ? "Nhân bản nhóm" : "Nhân bản")],...(!locked ? [['delete',t("Xóa")]] : [])]):buttons(one?.type==='bubble'?[['text',t("Sửa chữ")],...(one.style==='text'?[]:[['save-style',t("Lưu kiểu")]]),['duplicate',t("Nhân bản")]]:[...(b.isVideoAsset(one?.asset) ? [] : [['replace',t("Đổi trạng thái")]]),['favorite','★'],['duplicate',t("Nhân bản")]]);}
 }
 function tailPoint(i){const direction=i.tail==='left'?-1:i.tail==='center'?0:1;return world(i,i.x+(i.tailPoint?.x??(.5+.30*direction))*i.w,i.y+(i.tailPoint?.y??1)*i.h);}
 function snap(item, disabled = false) {
  lines = [];
  if (disabled || !$('snap-toggle').checked) return;
  const state = s();
  const { width, height } = pageSize(state.page);
  const drag = state.pointer;
  const candidates = drag.snapTargets ??= [
    { x: 0, y: 0, w: width, h: height },
    ...geometry(state.page).panels,
    ...state.page.items.filter(other => other.id !== item.id && !other.hidden && !ids.includes(other.id)).map(bounds)
  ];
  const box = bounds(item), threshold = 6 / state.zoom;
  for (const axis of ['x', 'y']) {
    const size = axis === 'x' ? 'w' : 'h';
    let best = threshold, delta = 0, target = null;
    for (const candidate of candidates) {
      for (const from of [0, .5, 1]) for (const to of [0, .5, 1]) {
        const offset = candidate[axis] + candidate[size] * from - box[axis] - box[size] * to;
        if (Math.abs(offset) < best) {
          best = Math.abs(offset);
          delta = offset;
          target = candidate[axis] + candidate[size] * from;
        }
      }
    }
    if (target !== null) {
      item[axis] += delta;
      lines.push(axis === 'x' ? { x1: target, x2: target, y1: 0, y2: height } : { y1: target, y2: target, x1: 0, x2: width });
    }
  }
 }
 function down(event) {
  const state = s();
  if (event.button !== 0 || gesture || state.pointer || !state.page || state.tool !== 'select'
      || event.target !== state.canvas || b.panning()) return;
  const start = point(event);
  if (!event.shiftKey && b.panelEdgeAt(start.x, start.y)) return;
  if (!event.shiftKey && items().length <= 1 && b.handle(start.x, start.y)) return;
  const hit = b.hit(start.x, start.y, true);
  const selected = items();
  const one = selected.length === 1 ? selected[0] : null;
  let mode = null;
  if (one && !one.locked && !one.hidden && one.type === 'bubble' && one.style !== 'thought' && one.tail !== 'none'
      && !one.style.startsWith('tag') && !['sfx', 'caption', 'note'].includes(one.style)) {
    const tail = tailPoint(one);
    if (Math.hypot(tail.x - start.x, tail.y - start.y) * state.zoom < 10) mode = 'tail';
  }
  if (!mode && event.shiftKey && hit) {
    const members = expandGroups([hit]);
    select(ids.includes(hit.id) ? ids.filter(id => !members.includes(id)) : [...ids, ...members]);
    event.stopImmediatePropagation();
    event.preventDefault();
    return;
  }
  if (!mode && hit?.group && !ids.includes(hit.id)) select(expandGroups([hit]));
  if (!mode && hit && ids.includes(hit.id) && ids.length > 1) {
    if (hit.locked || (hit.group && items().some(item => item.group === hit.group && item.locked))) {
      event.stopImmediatePropagation();
      event.preventDefault();
      return;
    }
    mode = 'groupMove';
  }
  if (!mode && !hit) mode = 'marquee';
  if (!mode) return;
  event.stopImmediatePropagation();
  event.preventDefault();
  state.canvas.focus({ preventScroll: true });
  const selectedMembers = mode === 'groupMove' ? items() : [];
  const canTransfer = selectedMembers.length > 1 && selectedMembers.every(item => !item.locked && !item.background);
  gesture = {
    mode, start, id: event.pointerId, pageId: state.page.id, moved: false,
    previous: mode === 'marquee' ? null : b.capture(),
    members: selectedMembers.filter(item => !item.locked).map(item => ({ item, x: item.x, y: item.y })),
    transferItems: canTransfer ? selectedMembers.map(item => ({ ...item })) : null,
    anchorId: hit?.id,
    tail: mode === 'tail' ? one : null
  };
  b.stage.setPointerCapture(event.pointerId);
 }

 function applyPendingGesture() {
  if (!gesture?.sample) return;
  const event = gesture.sample;
  gesture.sample = null;
  if (s().page?.id !== gesture.pageId) return;
  const position = point(event);
  const dx = position.x - gesture.start.x, dy = position.y - gesture.start.y;
  if (!gesture.moved && Math.hypot(dx, dy) * s().zoom < 2) return;
  gesture.moved = true;
  if (gesture.mode === 'marquee') {
    gesture.box = { x: Math.min(position.x, gesture.start.x), y: Math.min(position.y, gesture.start.y), w: Math.abs(dx), h: Math.abs(dy) };
  } else if (gesture.mode === 'tail') {
    const item = gesture.tail;
    const local = localPoint(item, position.x, position.y);
    item.tailPoint = { x: (local.x - item.x) / item.w, y: (local.y - item.y) / item.h };
  } else {
    const outside = gesture.transferItems && b.previewPageDrop(event, gesture, gesture.start, gesture.transferItems, gesture.anchorId);
    for (const { item, x, y } of gesture.members) {
      item.x = outside ? x : x + dx;
      item.y = outside ? y : y + dy;
    }
  }
 }

 function finish(event, interrupted = false) {
  if (gesture?.id !== event.pointerId) return;
  event.stopImmediatePropagation();
  if (!interrupted) gesture.sample = event;
  applyPendingGesture();
  const completed = gesture;
  gesture = null;
  lines = [];
  if (completed.mode !== 'marquee') {
    if (b.finishPageDrop(completed, interrupted)) return;
    if (completed.moved) b.record(completed.previous);
    b.render();
  } else if (interrupted) {
    b.draw();
  } else if (!completed.moved) {
    ids = [];
    b.selectFrame(completed.start.x, completed.start.y);
    b.render();
  } else {
    const r = completed.box;
    select(expandGroups(s().page.items.filter(item => {
      if (item.hidden || item.locked) return false;
      const box = bounds(item);
      return box.x < r.x + r.w && box.x + box.w > r.x && box.y < r.y + r.h && box.y + box.h > r.y;
    })));
  }
 }

 b.stage.addEventListener('pointerdown', down, true);
 b.stage.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  event.stopImmediatePropagation();
  gesture.sample = gesture.moveEvent = event;
  b.draw();
 }, true);
 b.stage.addEventListener('pointerup', event => finish(event), true);
 b.stage.addEventListener('pointercancel', event => finish(event, true), true);
 b.stage.addEventListener('lostpointercapture', event => {
  if (event.target === b.stage) finish(event, true);
 }, true);
 function editText(){const item=items()[0]||s().page?.items.find(i=>i.id===s().selection);if(item?.type!=='bubble'||item.locked||editing)return;const r=s().canvas.getBoundingClientRect(),z=r.width/pageSize(s().page).width;const area=document.createElement('textarea');area.className='on-page-text';area.value=item.text;area.style.cssText=`left:${r.left+item.x*z}px;top:${r.top+item.y*z}px;width:${Math.max(150,item.w*z)}px;height:${Math.max(85,item.h*z)}px;font-family:${(fonts[item.font] || fonts.hand).css};font-size:${Math.max(13,(item.fontSize||32)*z)}px;transform:rotate(${item.rotation||0}deg)`;document.body.append(area);editing=area;let cancelled=false;area.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'){cancelled=true;area.blur();}if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))area.blur();};area.onblur=()=>{const value=area.value;editing=null;area.remove();if(!cancelled&&item.text!==value)b.change(()=>item.text=value);paint();};area.focus();area.select();paint();}
 b.stage.addEventListener('dblclick',e=>{if(e.target!==s().canvas)return;const p=point(e),hit=b.hit(p.x,p.y);if(hit?.type==='bubble'){select([hit.id]);editText();e.stopImmediatePropagation();}},true);
 document.addEventListener('keydown',e=>{if($('editor').hidden||document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable]'))return;const mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();let cmd=null;if(mod&&key==='c')cmd='copy';if(mod&&key==='v')cmd='paste';if(mod&&key==='g')cmd=e.shiftKey?'ungroup':'group';if(mod&&key==='a'){select(s().page.items.filter(i=>!i.hidden&&!i.locked).map(i=>i.id));e.preventDefault();e.stopImmediatePropagation();return;}if(!e.altKey&&ids.length>1&&['arrowleft','arrowright','arrowup','arrowdown'].includes(key)){e.preventDefault();e.stopImmediatePropagation();if(items().every(i=>i.locked))return;const step=e.shiftKey?10:1;b.change(()=>items().filter(i=>!i.locked).forEach(i=>{if(key==='arrowleft')i.x-=step;if(key==='arrowright')i.x+=step;if(key==='arrowup')i.y-=step;if(key==='arrowdown')i.y+=step;}));return;}if(ids.length>1&&['delete','backspace'].includes(key))cmd='delete';if(cmd){e.preventDefault();e.stopImmediatePropagation();command(cmd);}},true);
 $('asset-list').addEventListener('click',e=>{const aid=e.target.closest('[data-asset]')?.dataset.asset;if(!aid||!replaceMode)return;if(b.isVideoAsset(aid)){e.stopImmediatePropagation();return;}const target=items()[0];if(target?.type==='image'){e.stopImmediatePropagation();b.change(()=>target.asset=aid);replaceMode=false;replaceBanner.hidden=true;b.toast(t("Đã đổi ảnh và giữ nguyên vị trí, kích thước."));}},true);
 function pagesDialog(chapter = s().page?.chapter || '') {
  commitPageEdit();
  const state = s();
  const { pages, meta } = state.project;
  const saved = Array.isArray(meta?.chapters) ? meta.chapters.filter(name => typeof name === 'string') : [];
  const chapters = [...new Set(['', ...saved, ...pages.map(page => page.chapter || '')])];
  const visible = pages.filter(page => (page.chapter || '') === chapter);
  const options = selected => chapters.map(name =>
    `<option value="${esc(name)}" ${name === selected ? 'selected' : ''}>${esc(name || t("Chưa phân chương"))}</option>`
  ).join('');
  open(t("Trang & chương"), `
    <form id="new-chapter-form" class="chapter-controls">
      <label>${t("Tên chương mới")}<input name="name" maxlength="80" required placeholder="${t("Chương 1")}"></label>
      <button class="button outlined" type="submit">${icon('plus', 16)}${t("Tạo chương")}</button>
    </form>
    <div class="chapter-controls">
      <label>${t("Chương")}<select id="chapter-filter">${options(chapter)}</select></label>
      <button class="button outlined" type="button" id="add-chapter-page" ${pages.length >= 200 ? 'disabled' : ''}>${icon('plus', 16)}${t("Thêm trang vào chương")}</button>
    </div>
    <p>${t("{0} trang", visible.length)} · ${t("Kéo thẻ để đổi thứ tự trong chương.")}</p>
    <div class="page-manager">${visible.map(page => {
      const index = pages.indexOf(page);
      return `<article draggable="true" data-page-card="${page.id}">
        <button type="button" data-open="${page.id}"><canvas width="135" height="180" data-mini="${page.id}"></canvas><strong>${esc(page.name || t("Trang {0}", index + 1))}</strong></button>
        <label>${t("Tên trang")}<input data-page-field="name" value="${esc(page.name)}" maxlength="80"></label>
        <label>${t("Chuyển sang chương")}<select data-chapter-page="${page.id}">${options(chapter)}</select></label>
        <select aria-label="${t("Trạng thái trang")}" data-page-field="status">
          <option value="draft" ${page.status !== 'done' ? 'selected' : ''}>${t("Bản nháp")}</option>
          <option value="done" ${page.status === 'done' ? 'selected' : ''}>${t("Hoàn tất")}</option>
        </select></article>`;
    }).join('')}</div>
    ${visible.length ? '' : `<p>${t("Chương này chưa có trang.")}</p>`}`);
  $('new-chapter-form').onsubmit = event => {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name').trim().normalize('NFC');
    if (!name) return;
    if (!chapters.includes(name)) b.change(() => {
      state.project.meta ??= {};
      state.project.meta.chapters = [...saved, name];
    });
    pagesDialog(name);
  };
  $('chapter-filter').onchange = event => pagesDialog(event.currentTarget.value);
  $('add-chapter-page').onclick = () => {
    b.addChapterPage(chapter);
    pagesDialog(chapter);
  };
  const manager = body.querySelector('.page-manager');
  manager.querySelectorAll('canvas').forEach(canvas => b.drawPage(canvas, pages.find(page => page.id === canvas.dataset.mini)));
  manager.onchange = event => {
    const pageId = event.target.dataset.chapterPage;
    if (!pageId) return;
    const nextChapter = event.target.value;
    b.change(() => {
      const index = pages.findIndex(page => page.id === pageId);
      const [page] = pages.splice(index, 1);
      page.chapter = nextChapter;
      const last = pages.findLastIndex(entry => (entry.chapter || '') === nextChapter);
      pages.splice(last < 0 ? pages.length : last + 1, 0, page);
    });
    pagesDialog(chapter);
  };
  let dragged;
  manager.ondragstart = event => {
    dragged = event.target.closest('[data-page-card]')?.dataset.pageCard;
  };
  manager.ondragover = event => { if (dragged) event.preventDefault(); };
  manager.ondrop = event => {
    event.preventDefault();
    const target = event.target.closest('[data-page-card]')?.dataset.pageCard;
    if (!dragged || !target || target === dragged) return;
    b.change(() => {
      const from = pages.findIndex(page => page.id === dragged);
      const to = pages.findIndex(page => page.id === target);
      pages.splice(to, 0, pages.splice(from, 1)[0]);
    });
    pagesDialog(chapter);
  };
 }
 async function historyDialog(){try{await b.flush();const versions=await b.api(b.endpoint()+'/history');open(t("Phiên bản & khôi phục"),`<p>${t("Tự chụp trước khi sửa, tối đa một lần mỗi 5 phút. Khôi phục tạo thêm bản chụp bảo vệ phiên hiện tại.")}</p>${buttons([['checkpoint',t("Lưu mốc bây giờ")]])}<div class="version-list">${versions.map(v=>`<button class="button outlined" data-version="${v}">${t("{0} · Khôi phục", formatDate(new Date(Number(v.split('.')[0]))))}</button>`).join('')||`<p>${t("Chưa có phiên bản trước.")}</p>`}</div>`);}catch(e){b.toast(e.message);}}
 function templatesDialog(){const meta=s().project.meta||{};open(t("Mẫu của dự án"),`${buttons([['save-layout',t("Lưu bố cục hiện tại")]])}<h3>${t("Bố cục")}</h3>${(meta.layouts||[]).map(v=>`<button class="button outlined" data-layout-preset="${v.id}">${esc(v.name)}</button>`).join('')||`<p>${t("Chưa có bố cục đã lưu.")}</p>`}<h3>${t("Kiểu thoại")}</h3>${(meta.styles||[]).map(v=>`<button class="button outlined" data-style-preset="${v.id}">${esc(v.name)}</button>`).join('')||`<p>${t("Chọn lời thoại → Lưu kiểu trên thanh công cụ nổi.")}</p>`}`);}
 function framesDialog(){const state=s(),cells=cellsOf(state.page);open(t("Sắp xếp & gộp khung"),`<p>${t("Gộp hai ô cạnh nhau có cùng cạnh đầy đủ. Các đối tượng giữ tọa độ; thao tác có thể hoàn tác.")}</p><label>${t("Khung thứ nhất")}<select id="merge-a">${cells.map((_,i)=>`<option value="${i}" ${i===state.panel?'selected':''}>${t("Khung {0}", i+1)}</option>`).join('')}</select></label><label>${t("Khung thứ hai")}<select id="merge-b">${cells.map((_,i)=>`<option value="${i}">${t("Khung {0}", i+1)}</option>`).join('')}</select></label>${buttons([['merge',t("Gộp hai khung")],['delete-frame',t("Xóa khung thứ nhất")],['frame-before',t("Đổi thứ tự hai khung")],['move-frame-content',t("Chuyển nội dung khung 1 → khung 2")]])}<p>${t("Xóa khung sẽ đưa đối tượng trong khung thành đối tượng tự do trên trang.")}</p>`);}
 function frameCommand(id){const a=+$('merge-a').value,c=+$('merge-b').value,state=s(),cells=copy(cellsOf(state.page));if(id==='move-frame-content'){if(a===c)return;const panels=geometry(state.page).panels;b.change(()=>{for(const i of state.page.items.filter(i=>i.panel===a&&!i.free)){i.x+=panels[c].x-panels[a].x;i.y+=panels[c].y-panels[a].y;i.panel=c;}});dialog.close();return;}if(id==='frame-before'){if(a===c)return;b.change(()=>{[cells[a],cells[c]]=[cells[c],cells[a]];state.page.cells=cells;state.page.panels??=[];[state.page.panels[a],state.page.panels[c]]=[state.page.panels[c]||{},state.page.panels[a]||{}];for(const i of state.page.items){if(i.panel===a)i.panel=c;else if(i.panel===c)i.panel=a;}});dialog.close();return;}
 if(cells.length===1){b.toast(t("Trang cần ít nhất một khung."));return;}let keep=a,remove=a;if(id==='merge'){if(a===c)return;const x=cells[a],y=cells[c];const adjacent=(x[1]===y[1]&&x[3]===y[3]&&(x[2]===y[0]||y[2]===x[0]))||(x[0]===y[0]&&x[2]===y[2]&&(x[3]===y[1]||y[3]===x[1]));if(!adjacent){b.toast(t("Chọn hai khung kề nhau có chung toàn bộ cạnh."));return;}keep=Math.min(a,c);remove=Math.max(a,c);cells[keep]=[Math.min(x[0],y[0]),Math.min(x[1],y[1]),Math.max(x[2],y[2]),Math.max(x[3],y[3])];}
 b.change(()=>{cells.splice(remove,1);state.page.cells=cells;state.page.panels??=[];state.page.panels.splice(remove,1);for(const i of state.page.items){if(i.panel===remove){i.panel=id==='merge'?keep:Math.max(0,remove-1);if(id==='delete-frame'){i.free=true;i.background=false;}}else if(i.panel>remove)i.panel--;}});dialog.close();}
 async function packageProject(){try{await b.flush();b.toast(t("Đang đóng gói dự án và ảnh nguồn…"));const data=copy(s().project);const files=[];const assetUrls=new Map(data.assets.map(asset=>[asset.id,b.assetUrl(asset)]));for(const a of data.assets){const response=await fetch(assetUrls.get(a.id));if(!response.ok)throw Error(t("Không đọc được ảnh ")+a.state);const blob=await response.blob();const base64=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(blob);});files.push({key:a.key,data:base64});}download(new Blob([JSON.stringify({format:'comic-studio-1',project:data,files})],{type:'application/json'}),'du-an.comic.json');b.toast(t("Đã đóng gói truyện và ảnh nguồn."));}catch(e){b.toast(e.message);}}
 body.addEventListener('input', event => {
  const field = event.target.dataset.pageField;
  if (!field) return;
  const pageId = event.target.closest('[data-page-card]')?.dataset.pageCard;
  if (pendingPageEdit && (pendingPageEdit.pageId !== pageId || pendingPageEdit.field !== field)) commitPageEdit();
  pendingPageEdit = {projectId:s().project.id, pageId, field, value:event.target.value.normalize('NFC')};
  clearTimeout(pageEditTimer);
  pageEditTimer = setTimeout(commitPageEdit, 200);
 });
 body.addEventListener('change', commitPageEdit);
 body.addEventListener('click',async e=>{const button=e.target.closest('button');if(!button)return;try{if(button.dataset.open){commitPageEdit();dialog.close();b.focus(button.dataset.open);}if(button.dataset.pro){const id=button.dataset.pro;if(id==='checkpoint'){await b.api(b.endpoint()+'/history',{method:'POST'});await historyDialog();}else if(['merge','delete-frame','frame-before','move-frame-content'].includes(id))frameCommand(id);else command(id);}if(button.dataset.version){await b.api(b.endpoint()+'/history',{method:'POST'});const version=await b.api(b.endpoint()+'/history/'+button.dataset.version);b.change(()=>{s().project.title=version.title;s().project.pages=copy(version.pages);s().project.assets=copy(version.assets);s().project.meta=copy(version.meta||{});b.focus(version.pages[0].id);});dialog.close();b.assets();}if(button.dataset.layoutPreset){const preset=s().project.meta.layouts.find(p=>p.id===button.dataset.layoutPreset);b.change(()=>{const page=s().page;for(const key of ['layout','cells','dividers','panels','spacing','radius','borderColor','borderWidth','borderStyle']){if(preset.value[key]!==undefined)page[key]=copy(preset.value[key]);else delete page[key];}page.items.forEach(i=>i.panel=Math.min(i.panel,geometry(page).panels.length-1));});dialog.close();}if(button.dataset.stylePreset){const preset=s().project.meta.styles.find(p=>p.id===button.dataset.stylePreset);b.change(()=>{const item={...copy(preset.value),id:uid(),x:pageSize(s().page).width/2-preset.value.w/2,y:pageSize(s().page).height/2-preset.value.h/2,free:true,panel:0,locked:false};s().page.items.push(item);ids=[item.id];b.select(item.id);});dialog.close();}}catch(error){b.toast(error.message);}});
 return {paint,snap,translate,applyPendingGesture,
  scrollDuringGesture: () => { if (gesture?.transferItems) b.scrollDuringPageDrag(gesture); },
  setSelectedIds: next => { ids = next; },clearGuides:()=>{lines=[];},command,editText,busy:()=>Boolean(gesture||editing),selectedIds:()=>items().map(item=>item.id),reset:()=>{ids=[];replaceMode=false;replaceBanner.hidden=true;},favoritesOnly:false};
}
