import { bindStaticCopy, currentLanguage, formatDate, relativeTime, setLanguage, t } from './i18n.js';
import { installStudio } from './studio.js';
import { zipStore, rasterPdf, selectedPageIndexes, videoClipRange } from './exports.js';
import { icon, languageFlag } from './icons.js';
import { uid } from './ids.js';
import { fonts, drawPage, drawBubble, includesPoint, localPoint, bubbleStyles, repeatedTextBounds } from './drawing.js';
import { WIDTH, HEIGHT, layouts, clamp, geometry, panelPath, spacingOf, dividerValues, adjustedDivider, adjustedSpacing, adjustedTopSpace, topSpaceOf, panelResizeEdges, panelDimensions, refitBackground, frameBorder, splitCells, pageSize, pageSizes, resizePage, resizeFromCorner } from './geometry.js';

const $ = (id) => document.getElementById(id);
let pro;
let canvas;
let ctx;
const stage = $('stage');
const inspector = $('inspector');
const theme = getComputedStyle(document.documentElement);
const swatch = (name) => theme.getPropertyValue(`--${name}`).trim();
const canvasTheme = {
  aqua: swatch('aqua'),
  galaxy: swatch('galaxy'),
  purple: swatch('purple'),
  panel: '#fbfdfd',
  label: '#526b78',
  labelFont: swatch('ui-font')
};
const layoutSwatches = ['preview-aqua', 'preview-cosmic', 'preview-mauve'].map(swatch);
const images = new Map();
const maxPages = 200;
const supported = new Map([['png', 'png'], ['jpg', 'jpeg'], ['jpeg', 'jpeg'], ['webp', 'webp'], ['gif', 'gif'], ['svg', 'svg']]);
const assetMime = 'application/x-comic-asset';
const layoutMime = 'application/x-comic-layout';
const bubbleMime = 'application/x-comic-bubble';
let canOpenFolder = false;
let currentFolder = null;
let folders = [];
let libraryProjects = [];
let currentDivider = null;
let backgroundTarget = null;
let pageListKey = '';
const visiblePages = new Set();
let backgroundRequest = null;
let videoRequest = null;
let videoPlayback = 0;
let project;
let activePage;
let selectedPanel = 0;
let selection = null;
let tool = 'select';
let zoom = 1;
let autoFit = true;
let pointer = null;
let pageDropPreview = null;
let space = false;
let pendingImport = [];
let sharedCharacters = [];
let characterLibraryRequest = 0;
let importing = false;
let exporting = false;
let switching = false;
let activeToast;
let toastTimer;
let saveTimer;
let saveInFlight;
let revision = 0;
let savedRevision = 0;
let past = [];
let future = [];
let drawFrame;
let viewTimer;

const translateStatic = bindStaticCopy(document.documentElement);
const languageControls = document.querySelectorAll('[data-language]');
const languageNames = { en: 'English', vi: 'Tiếng Việt' };
for (const control of languageControls) {
  control.innerHTML = `<summary class="language-trigger"><span class="language-current"></span>${icon('down', 13)}</summary>
    <div class="language-options" role="group">${Object.entries(languageNames).map(([code, name]) =>
      `<button type="button" data-locale="${code}" lang="${code}">${languageFlag(code)}<span>${name}</span>${icon('check', 14)}</button>`
    ).join('')}</div>`;
}

function updateLanguageControls() {
  const language = currentLanguage();
  document.documentElement.lang = language;
  translateStatic();
  for (const control of languageControls) {
    const trigger = control.querySelector('summary');
    trigger.setAttribute('aria-label', `${t("Ngôn ngữ")}: ${languageNames[language]}`);
    control.querySelector('.language-current').innerHTML = `${languageFlag(language)}<span>${language.toUpperCase()}</span>`;
    control.querySelector('.language-options').setAttribute('aria-label', t("Ngôn ngữ"));
    for (const option of control.querySelectorAll('[data-locale]')) {
      option.setAttribute('aria-pressed', option.dataset.locale === language);
    }
  }
}
updateLanguageControls();

for (const entry of document.querySelectorAll('[data-icon]')) entry.innerHTML = icon(entry.dataset.icon);

const number = (value) => String(value).padStart(2, '0');
const nameOfPage = (index) => t("Trang {0}", number(index + 1));
const escapeHtml = (value) => String(value).normalize("NFC").replace(/[&<>"']/g, (char) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));
const normalize = (value) => value.toLocaleLowerCase('vi').replaceAll('đ', 'd').normalize('NFD').replace(/\p{M}/gu, '');
const page = () => project?.pages.find((entry) => entry.id === activePage);
const frames = () => geometry(page()).panels;
const divider = () => geometry(page()).guides.find(guide => guide.key === currentDivider);
const selected = () => page()?.items.find((item) => item.id === selection);
const positionLocked = item => item.locked && !(tool === 'crop' && item.background && item.id === selection);
const assetOf = (id) => project?.assets.find((asset) => asset.id === id);
const assetName = (id) => imageTitle((sharedCharacters.find(asset => asset.id === id) || assetOf(id))?.state || '');
const projectApi = () => `/api/projects/${project.id}`;
const characterApi = (folder = project?.folderId) => `/api/folders/${folder}/characters`;

async function api(path, { method = 'GET', json, body, keepalive = false } = {}) {
  const headers = method === 'GET' ? {} : { 'X-Comic-Studio': '1' };
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  }
  const response = await fetch(path, { method, headers, body, keepalive });
  const result = await response.json();
  if (!response.ok) throw new Error(t(result.error || "Không thể hoàn tất thao tác."));
  return result;
}

function toast(message, node = $('toast')) {
  clearTimeout(toastTimer);
  if (activeToast && activeToast !== node) activeToast.hidden = true;
  activeToast = node;
  node.textContent = message;
  node.hidden = false;
  toastTimer = setTimeout(() => { node.hidden = true; }, 3600);
}

function timeAgo(value) {
  const date=new Date(value),seconds=Math.max(0,Math.floor((Date.now()-date.getTime())/1000));
  if(!Number.isFinite(seconds))return t("chưa rõ thời điểm");
  if(seconds<10)return t("vừa xong");
  if(seconds<60)return relativeTime(-seconds, 'second');
  if(seconds<3600)return relativeTime(-Math.floor(seconds/60), 'minute');
  if(seconds<86400)return relativeTime(-Math.floor(seconds/3600), 'hour');
  if(seconds<604800)return relativeTime(-Math.floor(seconds/86400), 'day');
  return formatDate(date);
}
function refreshTimes(){
  const indicator=$('save-status');
  if(project&&!indicator.dataset.state){indicator.lastElementChild.textContent=t("Đã lưu {0}", timeAgo(project.updatedAt));indicator.title=t("Lưu trên máy lúc {0}", formatDate(new Date(project.updatedAt)));}
  for(const node of document.querySelectorAll('[data-saved-at]'))node.textContent=t("Lưu {0}", timeAgo(node.dataset.savedAt));
}
let saveMessage = 'Đang mở…';
function status(message, state = '') {
  saveMessage = message;
  const indicator = $('save-status');
  indicator.dataset.state = state;
  indicator.lastElementChild.textContent = t(message);
  indicator.title=state==='error'?t("Thay đổi chưa được lưu thành công. Bấm Lưu để thử lại."):state==='working'?t("Đang ghi thay đổi lên máy."):'';
  $('save-now').disabled=state==='working';
  refreshTimes();
}
setInterval(refreshTimes,15000);

async function flushSave() {
  clearTimeout(saveTimer);
  if (saveInFlight) return saveInFlight;
  if (!project || savedRevision === revision) return;
  status("Đang lưu…", 'working');
  saveInFlight = (async () => {
    while (savedRevision !== revision) {
      const sentRevision = revision;
      const payload = JSON.stringify(project);
      const saved=await api(projectApi(), { method: 'PUT', body: payload, keepalive: new Blob([payload]).size < 60000 });
      project.updatedAt=saved.updatedAt;
      savedRevision = sentRevision;
      if(savedRevision===revision){try{localStorage.removeItem('comic-draft-'+project.id);}catch{}}
    }
  })();
  try {
    await saveInFlight;
    status("Đã lưu");
  } catch (error) {
    status("Lưu chưa thành công", 'error');
    throw error;
  } finally {
    saveInFlight = null;
  }
}

function scheduleSave() {
  revision += 1;
  try{localStorage.setItem('comic-draft-'+project.id,JSON.stringify({at:Date.now(),project}));}catch{}
  status("Đang lưu…", 'working');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { flushSave().catch((error) => toast(error.message)); }, 230);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushSave().catch(() => {});
});
window.addEventListener('beforeunload', (event) => {
  rememberHomeView();
  saveEditorView();
  if (savedRevision !== revision) {
    void flushSave().catch(() => {});
    event.preventDefault();
    event.returnValue = '';
  }
});

function capture() {
  return { assets: structuredClone(project.assets), meta: structuredClone(project.meta || {}), title: project.title, pages: structuredClone(project.pages), activePage, selectedPanel, selection, currentDivider };
}

function captureGesture(model = page()) {
  return { pageState: structuredClone(model), activePage, selectedPanel, selection, currentDivider };
}

function record(previous) {
  past.push(previous);
  if (past.length > 60) past.shift();
  future = [];
  scheduleSave();
}

function change(mutator) {
  if (!page()) return;
  const previous = capture();
  mutator();
  record(previous);
  render();
}

function restore(from, to) {
  if (!from.length || !project) return;
  const previous = from.pop();
  if (previous.pageState) {
    const states = [previous.pageState, previous.extraPageState].filter(Boolean);
    const indexes = states.map(state => project.pages.findIndex(entry => entry.id === state.id));
    if (indexes.includes(-1)) return;
    const inverse = captureGesture(project.pages[indexes[0]]);
    if (indexes.length > 1) inverse.extraPageState = structuredClone(project.pages[indexes[1]]);
    to.push(inverse);
    indexes.forEach((index, position) => { project.pages[index] = states[position]; });
  } else {
    to.push(capture());
    project.assets = previous.assets;
    project.meta = previous.meta;
    project.title = previous.title;
    project.pages = previous.pages;
  }
  pro?.reset();
  activePage = previous.activePage;
  selectedPanel = previous.selectedPanel;
  selection = previous.selection;
  currentDivider = previous.currentDivider;
  scheduleSave();
  render();
  if (!previous.pageState) renderAssets();
  scrollToPage();
}

function assetUrl(asset, variant, endpoint = `${projectApi()}/assets`) {
  const path = `${endpoint}/${asset.key}`;
  return variant && /\.(png|jpeg)$/.test(asset.key) ? `${path}/${variant}` : path;
}

const videoLimit = 100 * 1024 * 1024;
const isVideoAsset = asset => /\.(mp4|webm)$/i.test(asset?.key || '');
const mediaDimensions = media => ({
  naturalWidth: media?.videoWidth || media?.naturalWidth || 0,
  naturalHeight: media?.videoHeight || media?.naturalHeight || 0
});

function loadVideo(url, name) {
  const image = document.createElement('video');
  image.preload = 'auto';
  image.muted = true;
  image.playsInline = true;
  image.loop = true;
  const ready = new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timeout);
      image.onloadeddata = image.onerror = null;
      if (error) {
        releaseMedia(image);
        reject(error);
      } else resolve(image);
    };
    const failed = () => finish(new Error(t("Không thể đọc video “{0}”.", name)));
    const timeout = setTimeout(failed, 15000);
    image.onloadeddata = () => image.videoWidth ? finish() : failed();
    image.onerror = failed;
    image.src = url;
  });
  return { image, ready };
}

function releaseMedia(image) {
  if (image instanceof HTMLVideoElement) {
    image.pause();
    image.onended = null;
    image.removeAttribute('src');
    image.load();
  } else {
    image.onload = image.onerror = null;
    image.src = '';
  }
}

function pauseVideos(except) {
  ++videoPlayback;
  for (const { image } of images.values()) {
    if (image instanceof HTMLVideoElement && image !== except) {
      image.pause();
      image.onended = null;
    }
  }
}

function clearMediaCache() {
  for (const { image } of images.values()) releaseMedia(image);
  images.clear();
}

function loadAssetImage(asset, variant, endpoint) {
  if (isVideoAsset(asset)) return loadVideo(assetUrl(asset, undefined, endpoint), asset.state);
  const image = new Image();
  if (variant === 'preview') image.fetchPriority = 'high';
  if (variant === 'thumb') image.fetchPriority = 'low';
  const ready = new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t("Không thể đọc ảnh “{0}”.", asset.state)));
  });
  image.src = assetUrl(asset, variant, endpoint);
  return { image, ready };
}

function imageEntry(id, retry = false) {
  const asset = assetOf(id);
  if (!asset) return undefined;
  if (retry && images.get(id)?.failed) images.delete(id);
  if (!images.has(id)) {
    const entry = loadAssetImage(asset, 'preview');
    entry.ready.then(() => {
      if (images.get(id) !== entry) return;
      scheduleDraw();
      scheduleThumbnails();
    }).catch(() => { entry.failed = true; });
    images.set(id, entry);
  }
  return images.get(id);
}

async function readMedia(entry) {
  entry.readers = (entry.readers || 0) + 1;
  try {
    return await entry.ready;
  } finally {
    entry.readers--;
  }
}

function trimImageCache() {
  if (!project || exporting) return;
  const retained = new Set(project.pages
    .filter(entry => entry.id === activePage || visiblePages.has(entry.id))
    .flatMap(entry => entry.items.filter(item => item.type === 'image' && !item.hidden).map(item => item.asset)));
  for (const [id, entry] of images) {
    if (!entry.readers && !retained.has(id) && (entry.image.complete || entry.image instanceof HTMLVideoElement)) {
      images.delete(id);
      releaseMedia(entry.image);
    }
  }
}
let thumbnailFrame;
function scheduleThumbnails() {
  if (thumbnailFrame) return;
  thumbnailFrame = requestAnimationFrame(() => {
    thumbnailFrame = null;
    drawThumbnails();
    trimImageCache();
  });
}

function getImage(id) {
  return imageEntry(id)?.image;
}

function draw() {
  drawFrame = null;
  applyPendingDrag();
  if (canMoveAcrossPages(pointer)) scrollDuringPageDrag(pointer);
  pro?.applyPendingGesture();
  pro?.scrollDuringGesture();
  paintActivePage();
  if (page() && !$('editor').hidden) scheduleViewSave();
  pro?.paint();
}

function paintActivePage() {
  if (!page() || $('editor').hidden) return;
  const preview = pageDropPreview;
  const model = preview ? { ...page(), items: page().items.filter(item => !preview.ids.has(item.id)) } : page();
  drawPage(ctx, model, getImage, {
    guides: true, panel: selectedPanel, item: preview || pro?.selectedIds().length > 1 ? null : selection, zoom,
    editLayout: tool === 'layout', divider: currentDivider, theme: canvasTheme, crop: tool === 'crop',
    panelEdges: tool === 'select' && !selection && selectedPanel !== null
      ? panelResizeEdges(model, selectedPanel) : [],
    dimensionPanels: pointer?.mode === 'divider' ? pointer.dimensionPanels : [],
    repeatedText: project.meta?.repeatedText
  });
}

function seekVideo(video, time) {
  if (!video.seeking && Math.abs(video.currentTime - time) < .005) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const events = new AbortController();
    const finish = error => {
      clearTimeout(timeout);
      events.abort();
      if (error) reject(error);
      else resolve();
    };
    const failed = () => finish(Error(t("Không thể tua video.")));
    const timeout = setTimeout(failed, 10000);
    video.addEventListener('seeked', () => finish(), { signal: events.signal, once: true });
    video.addEventListener('error', failed, { signal: events.signal, once: true });
    try { video.currentTime = time; }
    catch { failed(); }
  });
}

function paintVideoFrames(video, item, playback) {
  const next = () => {
    if (playback !== videoPlayback) return;
    if ($('editor').hidden || !page()?.items.some(entry => entry.id === item.id && !entry.hidden)) {
      video.pause();
      return;
    }
    if (!drawFrame) paintActivePage();
    if (video.currentTime >= videoClipRange(item, video.duration).end || video.ended) {
      video.pause();
      video.onended = null;
      if (selected()?.id === item.id) renderInspector();
      return;
    }
    if (video.paused) return;
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(next);
    else requestAnimationFrame(next);
  };
  video.onended = next;
  next();
}

function saveEditorView() {
  if (!page() || $('editor').hidden) return;
  try {
    localStorage.setItem('comic-view-' + project.id, JSON.stringify({
      page: activePage, zoom, autoFit, left: stage.scrollLeft, top: stage.scrollTop
    }));
  } catch {}
}

function scheduleViewSave() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(saveEditorView, 200);
}

function scheduleDraw() {
  if (!drawFrame) drawFrame = requestAnimationFrame(draw);
}

const pageObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const id = entry.target.dataset.sheet;
    if (entry.isIntersecting) {
      visiblePages.add(id);
      paintSheet(id);
    } else {
      visiblePages.delete(id);
      if (id !== activePage) {
        const offscreen = entry.target.querySelector('canvas');
        offscreen.width = offscreen.height = 1;
      }
    }
  }
  trimImageCache();
}, { root: stage, rootMargin: '250px' });

function paintSheet(id) {
  if (id === activePage) { scheduleDraw(); return; }
  const sheet = $('board').querySelector(`[data-sheet="${id}"] canvas`);
  const model = project?.pages.find(entry => entry.id === id);
  if (!sheet || !model) return;
  const { width, height } = pageSize(model);
  const scaledWidth = Math.round(width / 2), scaledHeight = Math.round(height / 2);
  if (sheet.width !== scaledWidth || sheet.height !== scaledHeight) {
    sheet.width = scaledWidth;
    sheet.height = scaledHeight;
  }
  const drop = pageDropPreview;
  const preview = drop?.model === model ? { ...model, items: [...model.items, ...drop.items] } : model;
  drawPage(sheet.getContext('2d'), preview, getImage, { repeatedText: project.meta?.repeatedText });
}

function drawThumbnails() {
  for (const id of visiblePages) paintSheet(id);
}

function renderPages() {
  const index = project.pages.findIndex(entry => entry.id === activePage);
  $('page-heading').textContent = nameOfPage(index);
  $('work-context').textContent = [page().status === 'done' ? t("Hoàn tất") : t("Đang làm"),
    page().chapter, nameOfPage(index), page().name].filter(Boolean).join(' · ');
  $('new-page').disabled = project.pages.length >= maxPages;
  $('copy-page').disabled = project.pages.length >= maxPages;
  $('delete-page').disabled = project.pages.length <= 1;
  $('previous-sheet').disabled = $('page-up').disabled = index === 0;
  $('next-sheet').disabled = $('page-down').disabled = index === project.pages.length - 1;
  $('page-menu-title').textContent = nameOfPage(index);
  const key = JSON.stringify(project.pages.map(entry => [entry.id, entry.name, entry.status, entry.size]));
  if (key !== pageListKey) {
    const board = $('board');
    const existing = new Map(Array.from(board.children, sheet => [sheet.dataset.sheet, sheet]));
    project.pages.forEach((entry, position) => {
      let sheet = existing.get(entry.id);
      const fresh = !sheet;
      if (fresh) {
        sheet = document.createElement('article');
        sheet.className = 'page-sheet';
        sheet.dataset.sheet = entry.id;
        sheet.innerHTML = '<button type="button" class="sheet-label" aria-pressed="false"></button><canvas width="1" height="1" tabindex="0"></canvas>';
        sheet.firstElementChild.dataset.openPage = entry.id;
      }
      const size = pageSize(entry);
      sheet.style.setProperty('--sheet-width', `${size.width}px`);
      sheet.style.setProperty('--sheet-height', `${size.height}px`);
      if (board.children[position] !== sheet) board.insertBefore(sheet, board.children[position] || null);
      if (fresh) pageObserver.observe(sheet);
      existing.delete(entry.id);
    });
    for (const [id, sheet] of existing) {
      pageObserver.unobserve(sheet);
      visiblePages.delete(id);
      sheet.remove();
    }
    $('page-jump').replaceChildren(...project.pages.map(entry => new Option('', entry.id)));
    translatePageList();
    pageListKey = key;
  }
  $('page-jump').value = activePage;
  const previousCanvas = canvas;
  const activeSheet = $('board').querySelector(`[data-sheet="${activePage}"]`);
  canvas = activeSheet.querySelector('canvas');
  if (previousCanvas !== canvas) {
    if (previousCanvas?.isConnected) {
      const previousSheet = previousCanvas.closest('.page-sheet');
      previousSheet.classList.remove('active');
      previousSheet.querySelector('.sheet-label').setAttribute('aria-pressed', 'false');
      previousCanvas.removeAttribute('id');
      if (!visiblePages.has(previousSheet.dataset.sheet)) previousCanvas.width = previousCanvas.height = 1;
    }
    activeSheet.classList.add('active');
    activeSheet.querySelector('.sheet-label').setAttribute('aria-pressed', 'true');
    canvas.id = 'page-canvas';
    ctx = canvas.getContext('2d');
  }
  const size = pageSize(page());
  if (canvas.width !== size.width) canvas.width = size.width;
  if (canvas.height !== size.height) canvas.height = size.height;
  updatePageScale();
  drawThumbnails();
}

function translatePageList() {
  for (const [index, sheet] of Array.from($('board').children).entries()) {
    const entry = project.pages[index];
    const label = nameOfPage(index);
    const button = sheet.querySelector('.sheet-label');
    button.textContent = label + (entry.name ? ` · ${entry.name}` : '') + (entry.status === 'done' ? ' ✓' : '');
    button.toggleAttribute('data-page-reorder', project.pages.length > 1);
    button.title = button.hasAttribute('data-page-reorder') ? t("Kéo tên trang để đổi thứ tự.") : '';
    sheet.querySelector('canvas').setAttribute('aria-label', t("{0} — bấm để chỉnh sửa", label));
    $('page-jump').options[index].textContent = `${label} / ${project.pages.length}`;
  }
}

function focusPage(id, scroll = true) {
  if (!project?.pages.some(entry => entry.id === id) || pointer) return;
  if (id !== activePage) {
    const previousSize = pageSize(page());
    choosePage(id);
    render();
    if (scroll && autoFit && previousSize !== pageSize(page())) { fitZoom(); return; }
  }
  if (scroll) scrollToPage();
}

function updatePageScale() {
  $('board').style.setProperty('--page-zoom', zoom);
  $('board').style.setProperty('--page-width', `${pageSize(page()).width * zoom}px`);
}

function scrollToPage() {
  const sheet = canvas?.closest('.page-sheet');
  if (!sheet) return;
  stage.scrollLeft = sheet.offsetLeft - 30;
}

function activateSheet(event) {
  const target = event.target.closest?.('.page-sheet');
  if (target && target.dataset.sheet !== activePage && !pointer) focusPage(target.dataset.sheet, false);
}

// Activate the sheet before the studio's capture listener resolves grouped layers.
stage.addEventListener('pointerdown', event => {
  if (event.button === 0 && event.target.tagName === 'CANVAS' && tool !== 'hand' && !space && !pro?.busy()) {
    activateSheet(event);
  }
}, true);

function onCanvas(type, handler) {
  stage.addEventListener(type, event => {
    if (event.target.tagName !== 'CANVAS') return;
    if (type !== 'dragover') activateSheet(event);
    handler(event);
  });
}
const pageBoard = $('board');
let pageDrag;
let suppressPageClick = false;

pageBoard.addEventListener('click', event => {
  if (suppressPageClick && event.detail > 0) {
    suppressPageClick = false;
    return;
  }
  const id = event.target.closest('[data-open-page]')?.dataset.openPage;
  if (id) focusPage(id);
});

function pageDropTarget(drag, bounds) {
  const { clientX, clientY } = drag;
  if (clientX < bounds.left || clientX >= bounds.left + stage.clientWidth
    || clientY < bounds.top || clientY >= bounds.top + stage.clientHeight) return null;
  const x = clientX - bounds.left + stage.scrollLeft;
  let low = 0, high = drag.sheets.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (x < drag.sheets[middle].middle) high = middle;
    else low = middle + 1;
  }
  if (low === drag.source || low === drag.source + 1) return null;
  const before = drag.sheets[low - 1];
  const after = drag.sheets[low];
  return {
    sheet: (after || before).sheet,
    after: !after,
    slot: low
  };
}

function showPagePlaceholder(drag, target) {
  const slot = target?.slot ?? drag.source;
  if (slot === drag.previewSlot) return;
  drag.previewSlot = slot;
  for (const sheet of drag.shifted) sheet.style.removeProperty('--page-drag-shift');
  drag.shifted.length = 0;

  const source = drag.sheets[drag.source];
  const width = source.right - source.left;
  const movingForward = slot > drag.source;
  let left = source.left;
  if (slot !== drag.source) {
    const first = movingForward ? drag.source + 1 : slot;
    const end = movingForward ? slot : drag.source;
    const shift = (width + drag.gap) * (movingForward ? -1 : 1);
    for (let i = first; i < end; i++) {
      const { sheet } = drag.sheets[i];
      sheet.style.setProperty('--page-drag-shift', `${shift}px`);
      drag.shifted.push(sheet);
    }
    left = movingForward ? drag.sheets[slot - 1].right - width : drag.sheets[slot].left;
  }
  drag.placeholder.style.translate = `${left}px`;
}

function pageDragScroll(drag, bounds, now) {
  const elapsed = drag.lastFrame ? Math.min(32, now - drag.lastFrame) : 16;
  const x = drag.clientX - bounds.left;
  const y = drag.clientY - bounds.top;
  if (y < 0 || y >= stage.clientHeight || x < -20 || x > stage.clientWidth + 20) return false;
  const edge = Math.min(80, stage.clientWidth / 4);
  const bias = x < edge ? -clamp((edge - x) / edge, 0, 1) : clamp((x - stage.clientWidth + edge) / edge, 0, 1);
  if (bias === 0) return false;
  const before = stage.scrollLeft;
  stage.scrollLeft += Math.sign(bias) * Math.max(1, 27 * bias * bias * elapsed / 16);
  return stage.scrollLeft !== before;
}

function paintPageDrag(now) {
  const drag = pageDrag;
  if (!drag?.preview) return;
  drag.frame = 0;
  const bounds = stage.getBoundingClientRect();
  const scrolling = pageDragScroll(drag, bounds, now);
  drag.lastFrame = now;
  showPagePlaceholder(drag, pageDropTarget(drag, bounds));
  const left = clamp(drag.clientX + 12, 6, window.innerWidth - drag.previewWidth - 6);
  const top = clamp(drag.clientY + 15, 6, window.innerHeight - drag.previewHeight - 6);
  drag.preview.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  if (scrolling) drag.frame = requestAnimationFrame(paintPageDrag);
}

pageBoard.addEventListener('pointerdown', event => {
  suppressPageClick = false;
  const label = event.target.closest('[data-page-reorder]');
  if (!label || event.button !== 0 || !event.isPrimary || space || pageDrag || pointer || switching || exporting) return;
  pageDrag = {
    id: event.pointerId, label, startX: event.clientX, startY: event.clientY,
    sourceSheet: label.closest('[data-sheet]'), model: project
  };
  label.setPointerCapture(event.pointerId);
});

pageBoard.addEventListener('pointermove', event => {
  const drag = pageDrag;
  if (drag?.id !== event.pointerId) return;
  if (!drag.preview) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < (event.pointerType === 'touch' ? 9 : 5)) return;
    const stageBounds = stage.getBoundingClientRect();
    const origin = stageBounds.left - stage.scrollLeft;
    drag.sheets = Array.from(pageBoard.children, sheet => {
      const bounds = sheet.getBoundingClientRect();
      const left = bounds.left - origin, right = bounds.right - origin;
      return { sheet, left, right, middle: (left + right) / 2 };
    });
    drag.source = drag.sheets.findIndex(entry => entry.sheet === drag.sourceSheet);
    drag.gap = drag.sheets[1].left - drag.sheets[0].right;
    drag.shifted = [];
    const paper = drag.sourceSheet.querySelector('canvas').getBoundingClientRect();
    drag.placeholder = document.createElement('div');
    drag.placeholder.className = 'page-drop-placeholder';
    drag.placeholder.setAttribute('aria-hidden', 'true');
    drag.placeholder.textContent = t("Thả trang ở đây");
    Object.assign(drag.placeholder.style, {
      top: `${paper.top - stageBounds.top + stage.scrollTop}px`,
      width: `${paper.width}px`, height: `${paper.height}px`
    });
    showPagePlaceholder(drag, null);
    stage.append(drag.placeholder);
    drag.preview = document.createElement('div');
    drag.preview.className = 'page-drag-preview';
    drag.preview.setAttribute('aria-hidden', 'true');
    drag.preview.textContent = drag.label.textContent;
    document.body.append(drag.preview);
    drag.previewWidth = drag.preview.offsetWidth;
    drag.previewHeight = drag.preview.offsetHeight;
    stage.classList.add('reordering-pages');
    drag.sourceSheet.setAttribute('data-page-dragging', '');
    suppressPageClick = true;
  }
  event.preventDefault();
  drag.clientX = event.clientX;
  drag.clientY = event.clientY;
  if (!drag.frame) drag.frame = requestAnimationFrame(paintPageDrag);
});

function finishPageReorder(event, commit) {
  const drag = pageDrag;
  if (!drag) return;
  const target = commit && drag.preview && drag.model === project
    ? pageDropTarget({ ...drag, clientX: event.clientX, clientY: event.clientY }, stage.getBoundingClientRect())
    : null;
  pageDrag = null;
  cancelAnimationFrame(drag.frame);
  drag.preview?.remove();
  drag.placeholder?.remove();
  drag.sourceSheet.removeAttribute('data-page-dragging');
  stage.classList.remove('reordering-pages');
  for (const sheet of drag.shifted || []) sheet.style.removeProperty('--page-drag-shift');
  if (drag.label.hasPointerCapture(drag.id)) drag.label.releasePointerCapture(drag.id);
  if (target) reorderPage(drag.sourceSheet.dataset.sheet, target.sheet.dataset.sheet, target.after);
}

pageBoard.addEventListener('pointerup', event => {
  if (pageDrag?.id === event.pointerId) finishPageReorder(event, true);
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  pageBoard.addEventListener(type, event => {
    if (pageDrag?.id === event.pointerId) finishPageReorder(event, false);
  });
}
document.addEventListener('keydown', event => {
  if (!pageDrag || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  finishPageReorder(event, false);
}, true);
window.addEventListener('blur', event => finishPageReorder(event, false));
window.addEventListener('resize', event => finishPageReorder(event, false));
stage.addEventListener('scroll', () => {
  if (pageDrag?.preview && !pageDrag.frame) pageDrag.frame = requestAnimationFrame(paintPageDrag);
});
$('page-jump').addEventListener('change', event => focusPage(event.target.value));
function stepPage(offset) {
  const index = project?.pages.findIndex(entry => entry.id === activePage) ?? -1;
  const next = project?.pages[index + offset];
  if (next) focusPage(next.id);
}
$('previous-sheet').addEventListener('click', () => stepPage(-1));
$('next-sheet').addEventListener('click', () => stepPage(1));


async function refreshCharacterLibrary({ report = false } = {}) {
  const folder = project?.folderId;
  if (!folder || $('editor').hidden) return;
  const request = ++characterLibraryRequest;
  try {
    const entries = normalizeText(await api(characterApi(folder)));
    if (request !== characterLibraryRequest || project?.folderId !== folder) return;
    if (JSON.stringify(entries) === JSON.stringify(sharedCharacters)) return;
    sharedCharacters = entries;
    renderAssets();
  } catch (error) {
    if (report && request === characterLibraryRequest) toast(error.message);
  }
}

window.addEventListener('focus', () => {
  if (!importing && !switching) void refreshCharacterLibrary();
});

function libraryAssetKind(asset) {
  if (isVideoAsset(asset)) return 'video';
  if (asset.kind) return asset.kind;
  if (['Ảnh nền', 'Background image'].includes(asset.character)) return 'background';
  if (['Ảnh trên trang', 'Page image'].includes(asset.character)) return 'artwork';
  return 'character';
}

let assetDragActive = false;
let deferredAssetRender;
function renderAssets({ openArtwork = false } = {}) {
  if (!project) return;
  if (assetDragActive) {
    deferredAssetRender = { openArtwork: openArtwork || deferredAssetRender?.openArtwork };
    return;
  }
  const list = $('asset-list');
  const query = normalize($('asset-search').value.trim());
  const favorites = $('favorites-only').checked;
  const filtering = Boolean(query || favorites);
  const choosingBackground = backgroundTarget !== null;
  const local = new Map(project.assets.map(asset => [asset.id, asset]));
  const sharedIds = new Set(sharedCharacters.map(asset => asset.id));
  const sections = [
    [true, sharedCharacters],
    [false, project.assets.filter(asset => !sharedIds.has(asset.id))]
  ];
  const otherImages = new Map();
  const cards = (entries) => `<div class="asset-grid">${entries.map(({asset, endpoint}, index) => {
    const state = imageTitle(asset.state) || assetDisplayFallback(asset, index);
    const rename = escapeHtml(t("Đổi tên ảnh {0}", state));
    const thumbnail = isVideoAsset(asset) ? `<span class="asset-video-preview">${icon('video', 24)}</span>`
      : `<img src="${assetUrl(asset, 'thumb', endpoint)}" alt="" loading="lazy" decoding="async" fetchpriority="low" draggable="false">`;
    return `<div class="asset-tile">
      <button class="asset-card" type="button" draggable="true" data-asset="${asset.id}" title="${escapeHtml(t("{0} · Bấm để đặt vào khung đang chọn", state))}">${thumbnail}<span>${escapeHtml(state)}</span></button>
      <button type="button" class="icon-button rename-asset" data-rename-asset="${asset.id}" data-asset-title="${escapeHtml(state)}" aria-label="${rename}" title="${rename}">${icon('edit', 13)}</button>
    </div>`;
  }).join('')}</div>`;

  const characters = sections.map(([shared, assets]) => {
    const grouped = new Map();
    const endpoint = shared ? characterApi() : `${projectApi()}/assets`;
    for (const asset of assets) {
      if (favorites && !(asset.favorite || local.get(asset.id)?.favorite)) continue;
      if (!normalize(`${asset.character} ${imageTitle(asset.state)}`).includes(query)) continue;
      const kind = libraryAssetKind(asset);
      const groups = kind === 'character' ? grouped : otherImages;
      const key = kind === 'character' ? asset.character : kind;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ asset, endpoint });
    }
    if (!grouped.size) return '';
    const label = shared ? t("Dùng chung trong thư mục") : t("Riêng trong comic này");
    return `<div class="asset-section">${project.folderId ? `<p class="asset-section-label">${label}</p>` : ''}
      <div class="asset-groups">
      ${Array.from(grouped, ([character, entries]) => `
        <section class="asset-group${entries.length === 1 ? ' asset-group-single' : ''}">
          <div class="asset-group-head"><h3>${escapeHtml(character)}</h3>
          ${!shared && project.folderId ? `<button type="button" class="button asset-share" data-share-character="${escapeHtml(character)}" title="${t("Chia sẻ mọi trạng thái của nhân vật này với thư mục")}">${t("Chia sẻ")}</button>` : ''}
          </div>
          ${cards(entries)}
        </section>`).join('')}</div></div>`;
  }).join('');
  const art = [['background', t("Ảnh nền khung")], ['artwork', t("Ảnh riêng của comic")], ['video', t("Video của comic")]].map(([kind, label]) => {
    const entries = otherImages.get(kind);
    if (!entries?.length) return '';
    const open = choosingBackground || filtering || (openArtwork && kind === 'artwork')
      || list.querySelector(`[data-library-kind="${kind}"]`)?.open;
    return `<details class="asset-collection" data-library-kind="${kind}"${open ? ' open' : ''}>
      <summary>${label} <span>${entries.length}</span></summary>${cards(entries)}</details>`;
  }).join('');
  const empty = filtering
    ? `<div class="empty"><strong>${t("Không tìm thấy ảnh")}</strong></div>`
    : `<div class="empty"><strong>${t("Chưa có nhân vật")}</strong><p>${t("Bấm Thêm nhân vật hoặc thả ảnh vào đây để nhập.")}</p></div>`;
  const scroll = list.scrollTop;
  list.innerHTML = choosingBackground ? (art + characters || empty)
    : ((characters || (!filtering ? empty : '')) + art || empty);
  list.scrollTop = scroll;
}

async function shareCharacter(character, button) {
  if (importing || switching || !project?.folderId) return;
  importing = true;
  button.disabled = true;
  try {
    await flushSave();
    const { added, images: entries } = await api(`${projectApi()}/share-character`, {
      method: 'POST', json: { character }
    });
    ++characterLibraryRequest;
    sharedCharacters = normalizeText(entries);
    renderAssets();
    toast(added ? t("Đã chia sẻ {0} ảnh nhân vật với thư mục.", added) : t("Nhân vật này đã có trong thư viện chung."));
  } catch (error) {
    toast(error.message);
  } finally {
    importing = false;
    button.disabled = false;
  }
}

function layoutCard(key, attribute, drag = false) {
  return `<button type="button" class="layout-card" ${attribute}="${key}" ${drag ? 'draggable="true" aria-pressed="false"' : ''} title="${layouts[key].name}">
    <canvas class="layout-preview" width="135" height="100" data-preview="${key}" aria-hidden="true"></canvas><span>${layouts[key].name}</span></button>`;
}

function paintLayoutPreviews(container) {
  for (const preview of container.querySelectorAll('canvas[data-preview]')) {
    const drawing = preview.getContext('2d');
    const { panels } = geometry({ layout: preview.dataset.preview });
    const scale = Math.min((preview.width - 20) / WIDTH, (preview.height - 11) / HEIGHT);
    drawing.save();
    drawing.translate((preview.width - WIDTH * scale) / 2, (preview.height - HEIGHT * scale) / 2);
    drawing.scale(scale, scale);
    drawing.fillStyle = '#fff';
    drawing.fillRect(0, 0, WIDTH, HEIGHT);
    panels.forEach(({ points }, index) => {
      drawing.beginPath();
      drawing.moveTo(...points[0]);
      points.slice(1).forEach(point => drawing.lineTo(...point));
      drawing.closePath();
      drawing.fillStyle = layoutSwatches[index % layoutSwatches.length];
      drawing.fill();
      drawing.strokeStyle = canvasTheme.galaxy;
      drawing.lineWidth = 16;
      drawing.stroke();
    });
    drawing.restore();
  }
}

function initPresets() {
  const layoutsList = $('layout-list');
  layoutsList.innerHTML = Object.keys(layouts).map(key => layoutCard(key, 'data-layout', true)).join('');
  paintLayoutPreviews(layoutsList);
  const homeLayouts = $('home-layouts');
  homeLayouts.innerHTML = ['classic', 'columns', 'diagonal', 'grid'].map(key => layoutCard(key, 'data-home-layout')).join('');
  paintLayoutPreviews(homeLayouts);
  for (const group of ['bubble-list','tag-list']) {
  const bubbles = $(group);
  bubbles.innerHTML = Object.entries(bubbleStyles).filter(([,preset])=>Boolean(preset.tag) === (group === 'tag-list')).map(([key, preset]) =>
    `<button type="button" class="layout-card" data-bubble="${key}" draggable="true" title="${preset.name}"><canvas class="layout-preview" width="160" height="102" aria-hidden="true"></canvas><span>${preset.name}</span></button>`).join('');
  for (const button of bubbles.children) {
    const style = button.dataset.bubble;
    const preset = bubbleStyles[style];
    drawBubble(button.querySelector('canvas').getContext('2d'), {
      x: 16, y: 15, w: 128, h: 74, style, text: preset.text || (style === 'sfx' ? t("RẦM!") : t("Xin chào!")),
      font: preset.font, fontSize: preset.tag ? 17 : 24, stroke: preset.stroke ?? 2, bold: preset.bold ?? true,
      italic: preset.italic, tail: preset.tag ? 'none' : 'right', fill: preset.fill, color: preset.color || (style === 'sfx' ? '#fff' : '#192d30')
    });
  }
  }
}

function renderLayouts() {
  for (const button of $('layout-list').children) {
    button.setAttribute('aria-pressed', page()?.layout === button.dataset.layout);
  }
}

function field(name, label, content) {
  return `<label class="field"><span>${label}</span>${content.replace('FIELD', `data-field="${name}" aria-label="${label}"`)}</label>`;
}

function input(name, label, value, attrs = '') {
  const isPixel = label.endsWith('(px)') || name === 'fontSize' || name === 'repeatSize';
  if (isPixel && attrs.includes('type="number"')) {
    return `<div class="field pixel-field"><span>${label}</span><div class="pixel-controls">
      <input data-pixel-range ${attrs.replace('type="number"', 'type="range"')} value="${escapeHtml(value)}" aria-label="${label}">
      <input data-field="${name}" data-pixel-number ${attrs} value="${escapeHtml(value)}" aria-label="${t("{0} (nhập số)", label)}">
    </div></div>`;
  }
  return field(name, label, `<input FIELD value="${escapeHtml(value)}" ${attrs}>`);
}

function syncPixelSlider(control) {
  const slider = control.closest('.pixel-controls')?.querySelector('[data-pixel-range]');
  if (slider && Number.isFinite(control.valueAsNumber)) slider.value = control.value;
}

for (const type of ['input', 'change']) {
  document.addEventListener(type, event => {
    const control = event.target;
    if (!(control instanceof HTMLInputElement)) return;
    if (control.matches('[data-pixel-number]')) syncPixelSlider(control);
    if (!control.matches('[data-pixel-range]')) return;
    const number = control.closest('.pixel-controls').querySelector('[data-pixel-number]');
    number.value = control.value;
    number.dispatchEvent(new Event(type, { bubbles: true }));
    if (type === 'change') delete number.dataset.edited;
  });
}

function select(name, label, value, options, fontPreview = false) {
  const choices = Object.entries(options).map(([key, title]) => (
    `<option value="${key}" ${key === value ? 'selected' : ''}${fontPreview && fonts[key] ? ` style="font-family:${escapeHtml(fonts[key].css)}"` : ''}>${title}</option>`
  )).join('');
  return field(name, label, `<select FIELD>${choices}</select>`);
}

function action(name, symbol, label, pressed) {
  return `<button type="button" class="button outlined" data-action="${name}" ${pressed === undefined ? '' : `aria-pressed="${pressed}"`}>${icon(symbol)}${label}</button>`;
}

const bubbleLabels = () => Object.fromEntries(Object.entries(bubbleStyles).map(([key, entry]) => [key, entry.name]));
const fontChoices = ['hand', 'handcaps', 'nunito', 'vietnam', 'roboto'];
function fontLabels(current) {
  const keys = Object.hasOwn(fonts, current) && !fontChoices.includes(current) ? [...fontChoices, current] : fontChoices;
  return Object.fromEntries(keys.map(key => [key, fonts[key].name.split(' · ')[0]]));
}
const borderLabels = () => ({solid:t("Nét liền"),dashed:t("Nét đứt"),dotted:t("Nét chấm"),'hand-drawn':t("Vẽ tay"),none:t("Không viền")});
const borderKeys = ['borderColor', 'borderWidth', 'borderStyle'];
const rangeNumber = (min, max, step = 1) => `type="number" min="${min}" max="${max}" step="${step}"`;

function textLayerLabel(item) {
  if (item.style === 'text') return t("Chữ tự do");
  return bubbleStyles[item.style]?.tag ? 'Tag' : t("Lời thoại");
}

const collapsedLayerGroups = new Set();
const layerList = $('layer-list');
let draggedLayer = null;
let layerToRename = null;
let layerMarkup = '';

function layerName(item) {
  return item.layerName || (item.type === 'bubble' ? item.text || textLayerLabel(item) : assetName(item.asset) || t("Ảnh"));
}

function layerStack(item) {
  return item.free ? 'page' : `${item.panel}:${item.background ? 'background' : 'artwork'}`;
}

function renderLayers() {
  const model = page();
  if (!model) return;
  const entries = [...model.items.filter(item => item.background && !item.free),
    ...model.items.filter(item => !item.background && !item.free), ...model.items.filter(item => item.free)].reverse();
  const groups = new Map();
  for (const item of entries) {
    if (!item.group) continue;
    if (!groups.has(item.group)) groups.set(item.group, { count: 0, number: groups.size + 1 });
    groups.get(item.group).count++;
  }
  const shownGroups = new Set();
  const markup = entries.length ? entries.map(item => {
    const name = layerName(item);
    const group = groups.get(item.group);
    const grouped = group?.count > 1;
    const collapsed = grouped && collapsedLayerGroups.has(`${model.id}:${item.group}`);
    let heading = '';
    if (grouped && !shownGroups.has(item.group)) {
      shownGroups.add(item.group);
      heading = `<button type="button" class="layer-group" data-layer-group="${escapeHtml(item.group)}" aria-expanded="${!collapsed}">
        ${icon(collapsed ? 'chevronRight' : 'down', 14)} <span>${t("Nhóm {0}", group.number)}</span><small>${group.count}</small></button>`;
    }
    if (collapsed) return heading;
    return heading + `<div class="layer-row ${item.hidden ? 'layer-hidden' : ''}${grouped ? ' layer-group-member' : ''}" data-layer="${item.id}" data-selected="${selection === item.id}">
      <button type="button" class="layer-control layer-handle" draggable="true" title="${t("Kéo để xếp lớp · Alt + ↑ hoặc ↓")}" aria-label="${t("Xếp lớp {0}", escapeHtml(name))}">${icon('grip', 14)}</button>
      <button type="button" class="layer-select" draggable="true" data-select-layer="${item.id}" aria-pressed="${selection === item.id}">${icon(item.type === 'bubble' ? 'bubble' : 'image', 15)}<span>${escapeHtml(name)}</span><small>${item.background ? t("Nền") : item.free ? t("Trang") : 'K' + (item.panel + 1)}</small></button>
      <button type="button" class="layer-control" data-layer-action="rename" title="${t("Đổi tên lớp")}" aria-label="${t("Đổi tên lớp")}">${icon('edit', 14)}</button>
      <button type="button" class="layer-control" data-layer-action="hidden" aria-label="${item.hidden ? t("Hiện") : t("Ẩn")} ${escapeHtml(name)}" title="${item.hidden ? t("Hiện lớp") : t("Ẩn lớp")}">${icon(item.hidden ? 'eyeOff' : 'eye', 14)}</button>
      <button type="button" class="layer-control" data-layer-action="locked" aria-label="${item.locked ? t("Mở khóa") : t("Khóa")} ${escapeHtml(name)}" title="${item.locked ? t("Mở khóa") : t("Khóa vị trí")}">${icon(item.locked ? 'lock' : 'unlock', 14)}</button></div>`;
  }).join('') : `<p class="muted">${t("Thêm ảnh hoặc lời thoại để bắt đầu.")}</p>`;
  if (markup !== layerMarkup) {
    layerList.innerHTML = markup;
    layerMarkup = markup;
  }
}
layerList.addEventListener('click', event => {
  const group = event.target.closest('[data-layer-group]');
  if (group) {
    const key = `${activePage}:${group.dataset.layerGroup}`;
    if (!collapsedLayerGroups.delete(key)) collapsedLayerGroups.add(key);
    renderLayers();
    layerList.querySelector(`[data-layer-group="${CSS.escape(group.dataset.layerGroup)}"]`)?.focus();
    return;
  }
  const id = event.target.closest('[data-layer]')?.dataset.layer;
  const item = page()?.items.find(item => item.id === id);
  if (!item) return;
  const property = event.target.closest('[data-layer-action]')?.dataset.layerAction;
  if (property === 'rename') {
    layerToRename = { page: activePage, id };
    $('layer-name').value = layerName(item);
    $('layer-name-dialog').showModal();
    $('layer-name').select();
    return;
  }
  if (property) {
    const layers = property === 'locked' && item.group
      ? page().items.filter(entry => entry.group === item.group) : [item];
    const value = !layers.every(entry => entry[property]);
    change(() => { for (const entry of layers) entry[property] = value; });
    return;
  }
  selection = id;
  selectedPanel = item.panel;
  setTool('select');
  renderInspector();
  scheduleDraw();
});

$('layer-name-form').addEventListener('submit', event => {
  event.preventDefault();
  const item = layerToRename?.page === activePage && page().items.find(entry => entry.id === layerToRename.id);
  const name = $('layer-name').value.trim().normalize('NFC');
  if (item && name !== (item.layerName || '')) change(() => {
    if (name) item.layerName = name;
    else delete item.layerName;
  });
  $('layer-name-dialog').close();
  if (item) layerList.querySelector(`[data-layer="${CSS.escape(item.id)}"] [data-layer-action="rename"]`)?.focus();
});

function canReorderLayer(source, target) {
  return source && target && source !== target && layerStack(source) === layerStack(target);
}

function reorderLayer(source, target, above) {
  if (!canReorderLayer(source, target)) return;
  const { items } = page();
  const sourceIndex = items.indexOf(source);
  const targetIndex = items.indexOf(target);
  if (sourceIndex < 0 || targetIndex < 0) return;
  const destination = targetIndex + Number(above) - Number(sourceIndex < targetIndex);
  if (destination === sourceIndex) return;
  change(() => {
    items.splice(sourceIndex, 1);
    items.splice(destination, 0, source);
  });
}

const layerRow = event => event.target.closest('[data-layer]');
layerList.addEventListener('dragstart', event => {
  const row = layerRow(event);
  if (!row || !event.target.closest('.layer-handle, .layer-select')) return;
  draggedLayer = page().items.find(item => item.id === row.dataset.layer);
  event.dataTransfer.setData('application/x-comic-layer', row.dataset.layer);
  event.dataTransfer.effectAllowed = 'move';
});

function clearLayerDrop() {
  layerList.querySelector('[data-layer-drop]')?.removeAttribute('data-layer-drop');
}

function layerDrop(event) {
  const row = layerRow(event);
  const target = row && page()?.items.find(item => item.id === row.dataset.layer);
  if (!event.dataTransfer.types.includes('application/x-comic-layer') || !canReorderLayer(draggedLayer, target)) return null;
  const box = row.getBoundingClientRect();
  return { row, target, above: event.clientY < box.top + box.height / 2 };
}

layerList.addEventListener('dragover', event => {
  clearLayerDrop();
  const drop = layerDrop(event);
  if (!drop) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  drop.row.dataset.layerDrop = drop.above ? 'above' : 'below';
});
layerList.addEventListener('dragleave', event => {
  if (!layerList.contains(event.relatedTarget)) clearLayerDrop();
});
layerList.addEventListener('dragend', () => {
  clearLayerDrop();
  draggedLayer = null;
});
layerList.addEventListener('drop', event => {
  const drop = layerDrop(event);
  clearLayerDrop();
  if (!drop) return;
  event.preventDefault();
  reorderLayer(draggedLayer, drop.target, drop.above);
  draggedLayer = null;
});
layerList.addEventListener('keydown', event => {
  if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || !event.target.closest('.layer-handle')) return;
  const source = page().items.find(item => item.id === layerRow(event)?.dataset.layer);
  if (!source) return;
  event.preventDefault();
  const stack = page().items.filter(item => layerStack(item) === layerStack(source));
  const above = event.key === 'ArrowUp';
  reorderLayer(source, stack[stack.indexOf(source) + (above ? 1 : -1)], above);
  layerList.querySelector(`[data-layer="${CSS.escape(source.id)}"] .layer-handle`)?.focus();
});

function opacityField(item, key = 'opacity', label = t("Độ mờ"), readout) {
  const value = item.opacity ?? 100;
  return `<label class="field opacity-field"><span>${label} <output data-output="${key}">${readout ?? value + '%'}</output></span>
    <input type="range" data-field="${key}" aria-label="${label}" min="0" max="100" step="1" value="${value}"></label>`;
}

function groupImageOpacityField(images) {
  const first = images[0].opacity ?? 100;
  const mixed = images.some(image => (image.opacity ?? 100) !== first);
  const opacity = Math.round(images.reduce((sum, image) => sum + (image.opacity ?? 100), 0) / images.length);
  return opacityField({ opacity }, 'groupImageOpacity', t("Độ mờ ảnh trong nhóm"), mixed ? t("Nhiều mức") : undefined);
}

function fold(title, content, initiallyOpen = false) {
  return `<details class="property-group" data-group="${title}" ${(foldState.get(title) ?? initiallyOpen) ? 'open' : ''}><summary>${t(title)}</summary><div class="property-content">${content}</div></details>`;
}

function imageSizeField(name, label, value, max, disabled) {
  return field(name, label, `<input FIELD ${rangeNumber(25, max)} inputmode="numeric" value="${Math.round(value)}"${disabled}>`);
}

function pageDurationField(model) {
  return field('videoDuration', t("Thời lượng trang (giây)"),
    `<input FIELD type="number" min="0.1" max="600" step="0.01" placeholder="${t("Tự động")}" value="${model.videoDuration ?? ''}">`);
}

function panelsOnGuide(model, key) {
  return geometry(model).panels.flatMap((_, index) =>
    panelResizeEdges(model, index).some(edge => edge.key === key) ? [index] : []);
}

function panelSizeReadout(panels, indexes) {
  return `<div class="panel-sizes">${indexes.map(index => `<div>
    <span>${indexes.length === 1 ? t("Kích thước khung") : t("Khung {0}", index + 1)}</span>
    <output data-frame-size="${index}">${panelDimensions(panels[index])}</output>
  </div>`).join('')}</div>`;
}

function refreshPanelSizes(panels) {
  for (const output of inspector.querySelectorAll('[data-frame-size]')) {
    const panel = panels[output.dataset.frameSize];
    if (panel) output.textContent = panelDimensions(panel);
  }
}

function resizePanelBackgrounds(model, before, baseline = model.items) {
  const after = geometry(model).panels;
  for (const [index, source] of baseline.entries()) {
    if (source.background && !source.free) {
      Object.assign(model.items[index], refitBackground(source, before[source.panel], after[source.panel]));
    }
  }
  return after;
}

function editPanelGeometry(model, mutate) {
  const before = geometry(model).panels;
  mutate();
  refreshPanelSizes(resizePanelBackgrounds(model, before));
}

function renderInspector() {
  renderLayers();
  const current = page();
  if (!current) return;
  const item = selected();
  const titleNode = $('selection-title');
  if (tool === 'crop' && !item?.background) setTool('select');
  if (!item) {
    const frame = frames()[selectedPanel];
    const guide = tool === 'layout' ? divider() : null;
    const style = current.panels?.[selectedPanel];
    const border = frameBorder(current, selectedPanel);
    const pageBorder = frameBorder(current, -1);
    const background = current.items.find(item => item.background && item.panel === selectedPanel && !item.free);
    const size = pageSize(current);
    const pageFields = `<div class="inspector-actions">${action('pageSize', 'fit', t("Kích thước · {0} × {1}", size.width, size.height))}</div><div class="fields">${input('spacing', t("Lề và khe (px)"), spacingOf(current), rangeNumber(0, 80, .1))}
      ${input('pageRadius', t("Bo trang (px)"), current.radius ?? 0, rangeNumber(0, 160))}</div>
      ${pageDurationField(current)}
      <p class="property-caption">${t("Viền mặc định · Khung chỉnh riêng sẽ giữ kiểu riêng.")}</p>
      <div class="fields">${input('pageBorderColor', t("Màu viền chung"), pageBorder.borderColor, 'type="color"')}${input('pageBorderWidth', t("Độ dày chung (px)"), pageBorder.borderWidth, rangeNumber(0,32,.5))}</div>
      ${select('pageBorderStyle', t("Kiểu viền chung"), pageBorder.borderStyle, borderLabels())}
      <div class="inspector-actions">${action('showLayouts', 'layouts', t("Chọn bố cục"))}${!frame ? action('editLayout', 'cursor', t("Chỉnh khung"), tool === 'layout') : ''}</div>`;
    const resetPanels = action('resetPanels', 'undo', t("Đặt lại khung"));
    if (tool === 'layout' && currentDivider === 'page-top') {
      titleNode.textContent = t("Khoảng trống đầu trang");
      inspector.innerHTML = `<p class="selection-note">${t("Kéo mép trên xuống để chừa chỗ cho tag chung.")}</p>
        ${panelSizeReadout(frames(), panelsOnGuide(current, currentDivider))}
        ${input('topSpace', t("Khoảng trống đầu trang (px)"), topSpaceOf(current), rangeNumber(0, size.height))}
        <div class="inspector-actions">${resetPanels}</div>${fold("Thiết lập trang", pageFields)}`;
      return;
    }
    titleNode.textContent = guide ? t("Đường chia") : frame ? t("Khung {0}", selectedPanel + 1) : t("Trang truyện");
    if (guide) {
      const pair = dividerValues(current, guide);
      inspector.innerHTML = `<p class="selection-note">${t("Kéo hai đầu để tạo độ xéo. Kéo nút giữa để dời đường chia.")}</p>
        ${panelSizeReadout(frames(), panelsOnGuide(current, guide.key))}
        <div class="fields">${input('dividerStart', guide.axis === 'x' ? t("Đầu trên (%)") : t("Đầu trái (%)"), Math.round(pair[0] * 100), rangeNumber(6, 94))}
        ${input('dividerEnd', guide.axis === 'x' ? t("Đầu dưới (%)") : t("Đầu phải (%)"), Math.round(pair[1] * 100), rangeNumber(6, 94))}</div>
        <div class="inspector-actions">${action('straighten', 'layouts', t("Làm thẳng"))}${action('resetDivider', 'undo', t("Theo mẫu"))}${resetPanels}</div>
        ${fold("Thiết lập trang", pageFields)}`;
      return;
    }
    if (!frame) {
      inspector.innerHTML = `<p class="selection-note">${t("Chọn một khung, ảnh hoặc lời thoại trên trang để chỉnh sửa.")}</p><div class="inspector-actions">${resetPanels}</div>${pageFields}`;
      return;
    }
    const edges = panelResizeEdges(current, selectedPanel);
    const resizeHint = edges.some(edge => edge.top) ? t("Kéo mép trên xuống để chừa chỗ cho tag chung.")
      : edges.length ? t("Kéo mép chung để đổi kích thước hai khung.") : '';
    inspector.innerHTML = `<section class="insp-block">
      ${panelSizeReadout(frames(), [selectedPanel])}
      <div class="inspector-actions panel-edit-actions">${action('editLayout', 'layouts', t(tool === 'layout' ? "Xong chỉnh khung" : "Chỉnh khung"), tool === 'layout')}${resetPanels}</div>
      ${resizeHint ? `<p class="property-caption">${resizeHint}</p>` : ''}
      <div class="frame-actions">${background ? action('cropBackground','fit',t("Dời / cắt ảnh nền")) : ''}
      ${action('background', 'image', background ? t("Thay nền") : t("Tải ảnh hoặc video nền"))}
      ${action('backgroundLibrary', 'folder', t("Chọn từ thư viện"))}
      ${action('importVideo', 'video', t("Nhập video"))}</div>
      ${background ? opacityField(background, 'backgroundOpacity') : ''}</section>
      ${fold("Viền & nền khung", `<div class="fields">
        ${input('panelBorderColor', t("Màu viền"), border.borderColor, 'type="color"')}
        ${input('panelBorderWidth', t("Độ dày viền (px)"), border.borderWidth, rangeNumber(0,32,.5))}
        ${input('panelFill', t("Màu nền"), style?.fill || '#ffffff', 'type="color"')}
        ${input('panelRadius', t("Bo góc (px)"), style?.radius ?? current.radius ?? 0, rangeNumber(0,160))}</div>
        ${select('panelBorderStyle', t("Kiểu viền"), border.borderStyle, borderLabels())}
        <div class="frame-actions compact-actions">${action('applyBorderToPage','check',t("Dùng viền này cho cả trang"))}${action('inheritBorder','undo',t("Theo viền chung của trang"))}
        ${style?.radius !== undefined ? action('inheritRadius','undo',t("Theo bo trang")) : ''}</div>`, true)}
      ${fold("Thiết lập trang", pageFields)}`;
    return;
  }
  const video = isVideoAsset(assetOf(item.asset));
  titleNode.textContent = item.type === 'bubble' ? textLayerLabel(item)
    : video ? t(item.background ? "Video nền" : "Video") : item.background ? t("Ảnh nền") : t("Ảnh");
  const cropping = tool === 'crop' && item.background;
  const lockedSize = positionLocked(item) ? ' disabled' : '';
  const sizes = `<p class="property-caption">${t("{0} · Mũi tên: 1 px · Shift: 10 px", item.free ? t("Căn theo trang") : t("Căn theo khung {0}", item.panel + 1))}</p><div class="alignment-controls">${['left','center','right','top','middle','bottom'].map((key,i)=>`<button type="button" class="icon-button outlined" data-align="${key}" title="${[t("Căn trái"),t("Căn giữa ngang"),t("Căn phải"),t("Căn trên"),t("Căn giữa dọc"),t("Căn dưới")][i]}" aria-label="${[t("Căn trái"),t("Căn giữa ngang"),t("Căn phải"),t("Căn trên"),t("Căn giữa dọc"),t("Căn dưới")][i]}" ${lockedSize}>${icon('align'+key)}</button>`).join('')}</div><div class="fields">${input('x','X (px)',Math.round(item.x),rangeNumber(-1800,1800) + lockedSize)}${input('y','Y (px)',Math.round(item.y),rangeNumber(-2400,2400) + lockedSize)}${item.type === 'image' ? '' : input('w', t("Rộng (px)"), Math.round(item.w), rangeNumber(25, 1800) + lockedSize) + input('h', t("Cao (px)"), Math.round(item.h), rangeNumber(25, 2400) + lockedSize)}</div>`;
  const placement = select('placement', t("Hiển thị"), item.free ? 'page' : 'frame', {page:t("Tự do trên trang"),frame:t("Cắt theo khung")});
  if (item.type === 'bubble') {
    const freeText = item.style === 'text';
    const textField = field('text', t("Nội dung"), `<textarea FIELD maxlength="1000" rows="3" placeholder="${t(freeText ? "Nhập chữ…" : "Viết lời thoại…")}">${escapeHtml(item.text)}</textarea>`);
    const fontFields = `<div class="fields font-fields">${select('font', 'Font', item.font, fontLabels(item.font), true)}${input('fontSize', t("Cỡ chữ"), item.fontSize || 32, rangeNumber(10,160))}</div>`;
    const rotation = `<div class="rotation-row">${input('rotation',t("Góc xoay (°)"),Math.round((item.rotation || 0)*10)/10,rangeNumber(-180,180,.1))}${action('rotateLeft','rotate','−15°')}${action('rotateRight','rotate','+15°')}${action('resetRotation','undo','0°')}</div>`;
    const typography = `<div class="fields">${select('align', t("Căn chữ"), item.align || 'center', {left:t("Trái"),center:t("Giữa"),right:t("Phải")})}
      ${input('textPadding',t("Lề chữ (px)"),item.textPadding ?? (freeText ? 0 : 12),rangeNumber(0,100))}${input('lineHeight', t("Giãn dòng"), item.lineHeight ?? 1.18, rangeNumber(.9, 2.5, .01))}</div>
      <div class="inspector-actions">${action('bold', 'type', t("In đậm"), Boolean(item.bold))}${action('italic', 'type', t("In nghiêng"), Boolean(item.italic))}
      ${action('autoFit', 'fit', t("Tự vừa chữ"), item.autoFit !== false)}${freeText ? '' : action('defaultFont','type',t("Dùng font này cho thoại mới"))}</div>`;
    if (freeText) {
      inspector.innerHTML = `${textField}${fontFields}
        ${input('color', t("Màu chữ"), item.color || '#142025', 'type="color"')}${opacityField(item)}
        <div class="inspector-actions">${action('toggleTextBackground', 'panel', t("Nền chữ"), Boolean(item.fill))}</div>
        ${item.fill ? `<div class="fields">${input('fill', t("Màu nền"), item.fill, 'type="color"')}${input('radius', t("Bo góc (px)"), item.radius ?? 10, rangeNumber(0, 160))}</div>` : ''}
        ${placement}${rotation}${fold("Căn chữ & kiểu chữ", typography)}${fold("Vị trí & kích thước", sizes)}
        <p class="context-tip">${t("Chuột phải để nhân bản, sắp lớp hoặc xóa.")}</p>`;
      return;
    }
    const tag = bubbleStyles[item.style]?.tag;
    const shapeBorder = select('dialogueBorder', t("Kiểu viền"), item.dialogueBorder ?? (item.style === 'whisper' ? 'dashed' : 'solid'),
      {solid:t("Nét liền"),dashed:t("Nét đứt"),'hand-drawn':t("Vẽ tay")});
    const appearance = `<div class="fields">${select('style', t("Mẫu thoại"), item.style, bubbleLabels())}
      ${isDialogue(item) ? shapeBorder : ''}
      ${input('radius',t("Bo góc (px)"),item.radius ?? 18,rangeNumber(0,120))}${input('tailCurve',t("Độ cong đuôi"),item.tailCurve ?? .5,rangeNumber(0,1,.05))}${select('tail', t("Đuôi"), item.tail, {left:t("Trái"),center:t("Giữa"),right:t("Phải"),none:t("Không đuôi")})}
      ${input('color', t("Màu chữ"), item.color || '#142025', 'type="color"')}${input('fill', t("Màu nền"), item.fill || '#ffffff', 'type="color"')}
      ${input('outline', t("Màu viền"), item.outline || '#142025', 'type="color"')}${input('stroke', t("Viền (px)"), item.stroke ?? 4, rangeNumber(0, 24))}</div>${opacityField(item)}`;
    inspector.innerHTML = `${textField}${fontFields}<div class="font-sample" style="font-family:${escapeHtml((fonts[item.font] || fonts.hand).css)}">${t("Tiếng Việt — Ắ Ề Ỡ Ự · Một ngày mới!")}</div>${isDialogue(item) ? `<div class="inspector-actions">${action('applyDialogueFont','type',t("Áp dụng font cho toàn bộ thoại"))}</div>` : ''}
      <div class="placement-switch" role="group" aria-label="${t("Phạm vi lời thoại")}">${action('speechFree','pages',t("Ra ngoài khung"),Boolean(item.free))}${action('speechClip','panel',t("Cắt trong khung"),!item.free)}</div><p class="property-caption">${t("Tự do: vượt khung · Cắt: chỉ hiện bên trong khung {0}.", item.panel+1)}</p>${rotation}${fold("Căn chữ & kiểu chữ", typography)}${tag ? `<div class="fields">${shapeBorder}${input('fill',t("Màu tag"),item.fill || '#ffffff','type="color"')}${input('color',t("Màu chữ"),item.color || '#142025','type="color"')}${input('outline',t("Màu viền"),item.outline || '#142025','type="color"')}${input('stroke',t("Độ dày viền (px)"),item.stroke ?? 2,rangeNumber(0,24))}${item.style === 'tag' ? input('radius',t("Bo góc tag (px)"),item.radius ?? 12,rangeNumber(0,120)) : ''}</div>` : fold("Bong bóng & màu sắc", appearance)}${fold("Vị trí & kích thước", sizes)}`;
  } else {
    const panelNavigation = item.background ? `<div class="crop-navigation">
      ${action('backToPanel', cropping ? 'check' : 'chevronLeft', cropping ? t("Xong · về khung {0}", item.panel + 1) : t("Về khung {0}", item.panel + 1))}
      ${cropping ? `<p class="property-caption">${t("Kéo nền trực tiếp hoặc chỉnh rộng và cao. Nhấn Esc để về khung.")}</p>` : action('cropBackground', 'fit', t("Dời / cắt ảnh nền"))}
    </div>` : '';
    inspector.innerHTML = `${panelNavigation}<div class="image-selection-details">
      <p class="selection-note">${escapeHtml(assetName(item.asset) || t("Ảnh trên trang"))}</p>
      ${video ? `${action('toggleVideo', 'video', t(images.get(item.asset)?.image.paused === false ? "Tạm dừng video" : "Phát video"))}
        ${fold("Video & âm thanh", `<div class="fields">
          ${input('videoStart', t("Bắt đầu (giây)"), item.videoStart ?? 0, rangeNumber(0, 3600, .01))}
          ${field('videoEnd', t("Kết thúc (giây)"), `<input FIELD type="number" min="0.05" max="3600" step="0.01" placeholder="${t("Hết clip")}" value="${item.videoEnd ?? ''}">`)}
        </div>
        ${pageDurationField(current)}
        <label class="aspect-lock"><input type="checkbox" data-field="videoMuted" ${item.videoMuted ? 'checked' : ''}> ${t("Tắt tiếng clip khi xuất")}</label>`, true)}` : ''}
      ${opacityField(item, 'opacity', t(item.background ? "Độ mờ ảnh nền" : "Độ mờ ảnh"))}
      <div class="image-size-fields" role="group" aria-label="${t("Kích thước trên trang")}">
        <p>${t("Kích thước trên trang")}</p>
        <div class="fields">
          ${imageSizeField('w', t("Rộng (px)"), item.w, 1800, lockedSize)}
          ${imageSizeField('h', t("Cao (px)"), item.h, 2400, lockedSize)}
        </div>
        <label class="aspect-lock">
          <input type="checkbox" data-field="lockAspect"${item.lockAspect !== false ? ' checked' : ''}${lockedSize}>
          ${t("Giữ tỷ lệ khung hình")}
        </label>
      </div>
      </div>
      <div class="frame-actions">${action('cover', 'fit', t("Phủ kín khung"))}${action('contain', 'image', t("Vừa toàn bộ ảnh"))}</div>
      ${cropping ? '' : placement}
      <div class="inspector-actions">
        ${action('flip', 'flip', t("Lật ngang"), Boolean(item.flip))}
        ${action('flipVertical', 'flipVertical', t("Lật dọc"), Boolean(item.flipVertical))}
        ${cropping ? '' : action('lock', item.locked ? 'lock' : 'unlock', item.locked ? t("Mở khóa") : t("Khóa vị trí"), Boolean(item.locked))}
      </div>${fold("Vị trí & kích thước", sizes)}`;
  }
  inspector.innerHTML += `<p class="context-tip">${t("Chuột phải để nhân bản, sắp lớp hoặc xóa.")}</p>`;
}

function render() {
  if (!project) return;
  $('project-title').textContent = project.title;
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  $('export').disabled = exporting;
  renderLayouts();
  renderInspector();
  renderPages();
  scheduleDraw();
}

function chooseView(view, reveal = true) {
  if (reveal) setPanel('library', true);
  for (const tab of document.querySelectorAll('[data-view]')) {
    const active = tab.dataset.view === view;
    tab.setAttribute('aria-pressed', active);
    tab.classList.toggle('active', active);
    $(`${tab.dataset.view}-view`).hidden = !active;
  }
}

function choosePage(id) {
  pauseVideos();
  pro?.reset();
  backgroundTarget = null;
  $('background-banner').hidden = true;
  activePage = id;
  selection = null;
  selectedPanel = 0;
  currentDivider = null;
  if (tool === 'crop') setTool('select');
}

function translateRecoveryNotice(note) {
  note.children[0].textContent = t("Có bản nháp chưa lưu từ phiên trước.");
  note.children[1].textContent = t("Khôi phục");
  note.children[2].textContent = t("Bỏ bản nháp");
}

function openProject(next, navigate = true) {
  const route = `#truyen/${next.id}`;
  if (navigate && window.location.hash !== route) {
    rememberHomeView();
    window.history.pushState(null, '', route);
  }
  project = normalizeText(next);
  sharedCharacters = [];
  ++characterLibraryRequest;
  try{localStorage.setItem("comic-recent-project",project.id);}catch{}
  document.querySelector('.recovery-notice')?.remove();
  try{const raw=localStorage.getItem('comic-draft-'+project.id);if(raw){const draft=JSON.parse(raw);if(draft.project?.id===project.id&&Array.isArray(draft.project.pages)){const note=document.createElement('div');note.className='recovery-notice';note.innerHTML='<span></span><button class="button primary"></button><button class="button outlined"></button>';translateRecoveryNotice(note);document.body.append(note);note.querySelectorAll('button')[0].onclick=()=>{change(()=>{project.pages=draft.project.pages;project.assets=draft.project.assets;project.meta=draft.project.meta||{};project.title=draft.project.title;choosePage(project.pages[0].id);});renderAssets();note.remove();};note.querySelectorAll('button')[1].onclick=()=>{localStorage.removeItem('comic-draft-'+project.id);note.remove();};}}}catch{}
  pageListKey = '';
  let view;
  try { view = JSON.parse(localStorage.getItem('comic-view-' + project.id)); } catch {}
  const initialPage = project.pages.find(entry => entry.id === view?.page) || project.pages[0];
  autoFit = !(view?.autoFit === false && Number.isFinite(view.zoom));
  zoom = autoFit ? 0.5 : clamp(view.zoom, .12, 2);
  choosePage(initialPage.id);
  clearMediaCache();
  past = [];
  future = [];
  revision = savedRevision = 0;
  $('home').hidden = true;
  $('editor').hidden = false;
  setTool('select');
  chooseView('assets', false);
  $('asset-search').value = '';
  renderAssets();
  void refreshCharacterLibrary({ report: true });
  render();
  status("Đã lưu");
  if (autoFit) fitZoom();
  else {
    $('zoom-value').textContent = `${Math.round(zoom * 100)}%`;
    stage.scrollTop = 0;
    scrollToPage();
  }
  if (view?.page === activePage && Math.abs(view.zoom - zoom) < 0.001) {
    if (Number.isFinite(view.left)) stage.scrollLeft = view.left;
    if (Number.isFinite(view.top)) stage.scrollTop = view.top;
  }
}

function changeLayout(layout) {
  if (!page() || !layouts[layout] || (layout === page().layout && !page().cells)) return;
  const before = frames();
  change(() => {
    const current = page();
    const oldFills = current.panels || [];
    current.layout = layout;
    delete current.cells;
    delete current.dividers;
    if (current.topSpace) current.topSpace = adjustedTopSpace(current, current.topSpace, 0);
    currentDivider = null;
    const after = frames();
    current.panels = after.map((_, index) => oldFills[index] || {});
    current.items.forEach((item) => {
      if (item.free) return;
      const previous = before[item.panel] || before[0];
      item.panel = Math.min(item.panel, after.length - 1);
      const next = after[item.panel];
      if (item.background) {
        Object.assign(item, refitBackground(item, previous, next));
        return;
      }
      const scale = Math.min(next.w / previous.w, next.h / previous.h);
      const relX = (item.x + item.w / 2 - previous.x) / previous.w;
      const relY = (item.y + item.h / 2 - previous.y) / previous.h;
      item.w = Math.max(25, item.w * scale);
      item.h = Math.max(25, item.h * scale);
      item.x = next.x + relX * next.w - item.w / 2;
      item.y = next.y + relY * next.h - item.h / 2;
    });
    selectedPanel = Math.min(selectedPanel ?? 0, after.length - 1);
    if (selected()) selectedPanel = selected().panel;
  });
}

function splitFrame(axis, ratio=.5, policy='fit') {
  const current = page();
  const index = selectedPanel;
  if (!current || index == null) return;
  const cells = splitCells(current,index,axis,ratio);
  if (!cells) { toast(t("Khung quá nhỏ để chia tiếp hoặc trang đã đủ 32 khung.")); return; }
  const before = frames()[index];
  change(() => {
    // Freeze inherited diagonal offsets before adopting custom cells.
    current.dividers = Object.fromEntries(geometry(current).guides.map(g=>[g.key,dividerValues(current,g)]));
    current.cells = cells;
    const style = structuredClone(current.panels?.[index] || {});
    current.panels = Array.from({length:cells.length},(_,i)=>i === index || i === index+1 ? structuredClone(style) : structuredClone(current.panels?.[i > index ? i-1 : i] || {}));
    const after = frames();
    const copies = [];
    for (const item of current.items) {
      if (item.panel > index) { item.panel++; continue; }
      if (item.panel !== index || item.free) continue;
      if(policy==='free'){item.free=true;item.background=false;continue;}
      if (item.background) {
        copies.push({...structuredClone(item),id:uid(),panel:index+1});
        continue;
      }
      const cx = item.x + item.w/2, cy = item.y + item.h/2;
      const second = axis === 'x' ? cx > before.x+before.w*ratio : cy > before.y+before.h*ratio;
      item.panel = index + Number(second);
      const target = after[item.panel];
      if(policy==='keep')continue;
      const scale = Math.min(1,target.w/item.w*.9,target.h/item.h*.9);
      item.w *= scale; item.h *= scale;
      item.x = clamp(item.x,target.x,target.x+target.w-item.w);
      item.y = clamp(item.y,target.y,target.y+target.h-item.h);
    }
    current.items.push(...copies);
    selection = null;
    currentDivider = null;
  });
  setTool('layout');
  renderInspector();
  toast(t("Đã chia khung. Kéo đường chia hoặc hai đầu để chỉnh; ⌘/Ctrl+Z để hoàn tác."));
}

function addPage(copy = false, chapter) {
  if (!project || project.pages.length >= maxPages) return;
  change(() => {
    const index = project.pages.findIndex((entry) => entry.id === activePage);
    const entry = copy
      ? { ...structuredClone(page()), id: uid() }
      : { id: uid(), layout: 'classic', size: page().size, chapter: page().chapter, status: 'draft', panels: [], items: [] };
    if (copy) entry.items.forEach((item) => { item.id = uid(); });
    else if (project.meta?.frameDefaults) applyFrameDefaults(entry, project.meta.frameDefaults);
    let insertAt = index + 1;
    if (chapter !== undefined) {
      Object.assign(entry, { chapter, name: '', status: 'draft' });
      const last = project.pages.findLastIndex(candidate => (candidate.chapter || '') === chapter);
      insertAt = last >= 0 ? last + 1 : project.pages.length;
    }
    project.pages.splice(insertAt, 0, entry);
    choosePage(entry.id);
  });
  scrollToPage();
}

function reorderPage(sourceId, targetId, after) {
  if (!project || sourceId === targetId) return false;
  const from = project.pages.findIndex(entry => entry.id === sourceId);
  const target = project.pages.findIndex(entry => entry.id === targetId);
  if (from < 0 || target < 0) return false;
  const to = target + Number(after) - Number(from < target);
  if (from === to) return false;
  change(() => {
    const [entry] = project.pages.splice(from, 1);
    project.pages.splice(to, 0, entry);
  });
  return true;
}

function movePage(offset) {
  const index = project?.pages.findIndex(entry => entry.id === activePage) ?? -1;
  const target = project?.pages[index + offset];
  if (target && reorderPage(activePage, target.id, offset > 0)) scrollToPage();
}

function removePage() {
  if (!project || project.pages.length <= 1) return;
  change(() => {
    const index = project.pages.findIndex((entry) => entry.id === activePage);
    project.pages.splice(index, 1);
    choosePage(project.pages[Math.min(index, project.pages.length - 1)].id);
  });
  scrollToPage();
  toast(t("Đã xóa trang. Bạn có thể hoàn tác."));
}

function place(item) {
  page().items.push(item);
  selection = item.id;
  selectedPanel = item.panel;
}

function panelTarget(index) {
  const panels = frames();
  const panel = panels[index ?? 0];
  return { panel, index: index ?? 0 };
}

function focusTextField() {
  setPanel('properties', true);
  const text = inspector.querySelector('textarea');
  text?.focus();
  text?.select();
}

function addFreeText(point, edit = true) {
  const current = page();
  if (!current) return;
  const { width, height } = pageSize(current);
  const w = Math.min(360, width);
  const h = Math.min(110, height);
  const center = point ?? { x: width / 2, y: height / 2 };
  const panel = panelAt(center.x, center.y);
  setTool('select');
  change(() => place({
    id: uid(),
    type: 'bubble',
    style: 'text',
    free: true,
    panel: panel >= 0 ? panel : (selectedPanel ?? 0),
    x: clamp(center.x - w / 2, 0, width - w),
    y: clamp(center.y - h / 2, 0, height - h),
    w, h,
    text: t("Nhập chữ…"),
    font: 'hand',
    fontSize: 48,
    align: 'left',
    lineHeight: 1.18,
    textPadding: 8,
    color: '#142025',
    stroke: 0,
    tail: 'none',
    autoFit: false
  }));
  if (edit) focusTextField();
}

$('add-free-text').addEventListener('click', () => addFreeText());

function addBubble(index = selectedPanel, style = 'modern', point) {
  const preset = bubbleStyles[style];
  if (!page() || !preset) return;
  const { panel, index: target } = panelTarget(index);
  if (!panel) return;
  const { width: WIDTH, height: HEIGHT } = pageSize(page());
  const w = Math.min(preset.tag ? 300 : style === 'caption' ? 328 : 275, panel.w * .78);
  const h = Math.min(preset.tag ? 72 : style === 'sfx' ? 125 : style === 'caption' ? 105 : 137, panel.h * .58);
  setTool('select');
  change(() => place({
    id: uid(), type: 'bubble', panel: target, free: true, w, h,
    x: clamp((point?.x ?? panel.x + panel.w / 2) - w / 2, 0, WIDTH - w),
    y: clamp(point ? point.y - h / 2 : panel.y + Math.max(36/zoom, Math.min(45, panel.h * .12)), 0, HEIGHT - h),
    text: preset.text || t("Nhập lời thoại…"), style, rotation:0, stroke:preset.stroke ?? 3, tail:preset.tag ? 'none' : 'right', font: !preset.tag&&['modern','soft','oval','rounded','thought','whisper','shout'].includes(style)?(project.meta?.dialogueFont||'hand'):preset.font, lineHeight:1.28, fontSize: preset.tag ? 24 : style === 'sfx' ? 64 : 32,
    bold: preset.bold ?? true, italic: preset.italic ?? false, color: preset.color || (style === 'sfx' ? '#ffffff' : '#142025'),
    fill: preset.fill || '#ffffff', align: preset.align || 'center'
  }));
  if (!point) focusTextField();
}

function imagePlacement(asset, image, panel, index, point, background = false) {
  const widthScale = panel.w / image.naturalWidth;
  const heightScale = panel.h / image.naturalHeight;
  const scale = background ? Math.max(widthScale, heightScale) : Math.min(widthScale * .8, heightScale * .82);
  const w = Math.max(1, image.naturalWidth * scale);
  const h = Math.max(1, image.naturalHeight * scale);
  const cx = panel.x + panel.w / 2;
  const cy = panel.y + panel.h / 2;
  return {
    id: uid(), type: 'image', asset, panel: index,
    x: background ? cx - w / 2 : clamp((point?.x ?? cx) - w / 2, panel.x, panel.x + panel.w - w),
    y: background ? cy - h / 2 : clamp((point?.y ?? cy) - h / 2, panel.y, panel.y + panel.h - h),
    w, h, flip: false, background, opacity: 100, locked: background,
    ...(background ? { backgroundFit: 'cover' } : {})
  };
}

async function addAsset(id, index = selectedPanel, position, background = false) {
  if (!page() || switching) return;
  const local = assetOf(id);
  const shared = !local && sharedCharacters.find(asset => asset.id === id);
  if (!local && !shared) return;
  const targetPage = activePage;
  const projectId = project.id;
  try {
    const entry = local ? imageEntry(id, true) : loadAssetImage(shared, 'preview', characterApi());
    const image = await readMedia(entry);
    if (project?.id !== projectId || activePage !== targetPage || switching || $('editor').hidden) return;
    const imported = shared && await api(`${projectApi()}/use-character-image/${id}`, { method: 'POST' });
    if (project?.id !== projectId || activePage !== targetPage || switching || $('editor').hidden) return;
    const { panel, index: target } = panelTarget(index);
    if (!panel) return;
    setTool('select');
    change(() => {
      if (imported && !assetOf(id)) {
        project.assets.push(imported);
        images.set(id, entry);
      }
      if (background) page().items = page().items.filter(item => !(item.background && item.panel === target));
      place(imagePlacement(id, mediaDimensions(image), panel, target, position, background));
    });
  } catch (error) {
    toast(error.message);
  }
}

let pendingFit;
async function fitImage(mode) {
  const item = selected();
  if (item?.type !== 'image') return;
  const model = page();
  const request = {};
  pendingFit = request;
  const current = () => pendingFit === request && page() === model && selected() === item && !$('editor').hidden;
  try {
    const entry = imageEntry(item.asset, true);
    if (!entry) throw Error(t("Trang bị thiếu ảnh nguồn."));
    const { naturalWidth, naturalHeight } = mediaDimensions(await readMedia(entry));
    if (!current() || pointer) return;
    if (!naturalWidth || !naturalHeight) throw Error(t("Không thể đọc ảnh “{0}”.", assetName(item.asset)));
    change(() => {
      const frame = frames()[item.panel] || frames()[0];
      const ratio = (mode === 'cover' ? Math.max : Math.min)(frame.w / naturalWidth, frame.h / naturalHeight);
      item.free = false;
      if (item.background) item.backgroundFit = mode;
      item.w = naturalWidth * ratio;
      item.h = naturalHeight * ratio;
      item.x = frame.x + (frame.w - item.w) / 2;
      item.y = frame.y + (frame.h - item.h) / 2;
    });
  } catch (error) {
    if (current()) toast(error.message);
  } finally {
    if (pendingFit === request) pendingFit = undefined;
  }
}

function alignItem(direction) {
  const item = selected();
  if (!item || positionLocked(item)) return;
  const { width: WIDTH, height: HEIGHT } = pageSize(page());
  const box = item.free ? {x:0,y:0,w:WIDTH,h:HEIGHT} : frames()[item.panel];
  if (!box) return;
  change(() => {
    if (direction === 'left') item.x = box.x;
    if (direction === 'center') item.x = box.x + (box.w-item.w)/2;
    if (direction === 'right') item.x = box.x + box.w-item.w;
    if (direction === 'top') item.y = box.y;
    if (direction === 'middle') item.y = box.y + (box.h-item.h)/2;
    if (direction === 'bottom') item.y = box.y + box.h-item.h;
  });
}

function isDialogue(item) {
  return item.type === 'bubble' && ['modern', 'soft', 'oval', 'rounded', 'thought', 'whisper', 'shout'].includes(item.style);
}

function pageSizeOptions() {
  return Object.entries(pageSizes).map(([key, size]) =>
    `<option value="${key}">${size.label} (${size.width} × ${size.height})</option>`).join('');
}

function showPageSize() {
  if (!page()) return;
  closePageMenu();
  $('page-size').innerHTML = pageSizeOptions();
  $('page-size').value = Object.hasOwn(pageSizes, page().size) ? page().size : 'classic';
  $('page-size-scope').value = 'current';
  formMessage($('page-size-form'), '');
  $('page-size-dialog').showModal();
}

$('page-size-button').addEventListener('click', showPageSize);
$('page-size-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!page()) return;
  const all = $('page-size-scope').value === 'all';
  const sizeKey = $('page-size').value;
  const next = project.pages.map(entry =>
    all || entry.id === activePage ? resizePage(entry, sizeKey) : entry);
  const invalid = next.findIndex(entry => !entry);
  if (invalid >= 0) {
    formMessage(event.currentTarget, t("Bố cục trang {0} có khung quá nhỏ với tỉ lệ này.", invalid + 1));
    return;
  }
  if (next.some((entry, index) => entry !== project.pages[index])) {
    change(() => { project.pages = next; });
    if (autoFit) fitZoom();
    else scrollToPage();
  }
  $('page-size-dialog').close();
});

const inspectorActions = {
  pageSize: showPageSize,
  toggleTextBackground: () => {
    const item = selected();
    if (item?.type !== 'bubble' || item.style !== 'text') return;
    change(() => { item.fill = item.fill ? null : '#fff7dd'; });
  },
  applyDialogueFont: () => {
    const item = selected();
    if (!item || !isDialogue(item)) return;
    const font = item.font || 'hand';
    let count = 0;
    change(() => {
      for (const entry of project.pages) {
        for (const bubble of entry.items) {
          if (isDialogue(bubble)) {
            bubble.font = font;
            count += 1;
          }
        }
      }
      project.meta ??= {};
      project.meta.dialogueFont = font;
    });
    toast(t("Đã áp dụng {0} cho {1} lời thoại và đặt mặc định cho thoại mới. ⌘/Ctrl+Z để hoàn tác.", fonts[font]?.name || font, count));
  },
  defaultFont:()=>{if(selected()?.type!=='bubble')return;change(()=>{project.meta??={};project.meta.dialogueFont=selected().font;});toast(t("Đã đặt font mặc định cho thoại mới trong truyện này."));},
  speechFree: () => change(()=>{selected().free=true;}),
  speechClip: () => change(()=>{selected().free=false;}),
  rotateLeft: () => {if(selected() && !selected().locked) change(()=>{selected().rotation=clamp((selected().rotation || 0)-15,-180,180);});},
  rotateRight: () => {if(selected() && !selected().locked) change(()=>{selected().rotation=clamp((selected().rotation || 0)+15,-180,180);});},
  resetRotation: () => {if(selected() && !selected().locked) change(()=>{selected().rotation=0;});},
  splitVertical: () => splitFrame('x'),
  splitHorizontal: () => splitFrame('y'),
  applyBorderToPage: () => change(() => {
    Object.assign(page(), frameBorder(page(), selectedPanel));
    for (const panel of page().panels || []) if (panel) for (const key of borderKeys) delete panel[key];
  }),
  inheritBorder: () => change(() => {
    const panel = page().panels?.[selectedPanel];
    if (panel) for (const key of borderKeys) delete panel[key];
  }),
  lock: () => change(() => { selected().locked = !selected().locked; }),
  cropBackground: () => {
    const item = page().items.find(item => item.background && item.panel === selectedPanel && !item.free);
    if (!item) return;
    pro?.reset();
    selection = item.id;
    setTool('crop');
    renderInspector();
    inspector.querySelector('[data-action="backToPanel"]')?.focus({ preventScroll: true });
  },
  backToPanel: () => {
    const item = selected();
    if (!item) return;
    selectedPanel = item.panel;
    selection = currentDivider = null;
    setTool('select');
    renderInspector();
    inspector.querySelector('[data-action="editLayout"]')?.focus({ preventScroll: true });
  },
  importVideo: () => {
    if (importing || switching || exporting || selectedPanel === null) return;
    videoRequest = { projectId: project.id, pageId: activePage, panel: selectedPanel };
    $('panel-video-file').click();
  },
  toggleVideo: async () => {
    const item = selected();
    if (!isVideoAsset(assetOf(item?.asset))) return;
    try {
      const entry = imageEntry(item.asset, true);
      const { image } = entry;
      if (!image.paused) pauseVideos();
      else {
        pauseVideos(image);
        const playback = videoPlayback;
        if (image.readyState < 2) await readMedia(entry);
        if (playback !== videoPlayback || selected() !== item || $('editor').hidden) return;
        image.loop = false;
        const clip = videoClipRange(item, image.duration);
        if (image.currentTime < clip.start || image.currentTime >= clip.end || image.ended) await seekVideo(image, clip.start);
        if (playback !== videoPlayback || selected() !== item) return;
        await image.play();
        if (playback !== videoPlayback) return;
        paintVideoFrames(image, item, playback);
      }
      renderInspector();
      scheduleDraw();
    } catch (error) {
      toast(error.message);
    }
  },
  background: () => {
    backgroundRequest = { projectId: project.id, pageId: activePage, panel: selectedPanel ?? 0 };
    $('background-file').click();
  },
  backgroundLibrary: () => {
    chooseView('assets');
    toast(t("Bấm ảnh hoặc video trong thư viện để đặt làm nền khung đang chọn."));
    backgroundTarget = selectedPanel ?? 0;
    $('background-banner').hidden = false;
    $('background-banner-text').textContent = t("Chọn ảnh nền cho khung {0}", backgroundTarget + 1);
    renderAssets();
    $('asset-list').scrollTop = 0;
  },
  cover: () => fitImage('cover'),
  contain: () => fitImage('contain'),
  panelBubble: () => chooseView('bubbles'),
  editLayout: () => toggleLayout(),
  inheritRadius: () => change(() => { delete page().panels[selectedPanel].radius; }),
  straighten: () => {
    const guide = divider();
    if (!guide) return;
    const pair = dividerValues(page(), guide);
    const middle = (pair[0] + pair[1]) / 2;
    change(() => editPanelGeometry(page(), () => {
      page().dividers = adjustedDivider(page(), guide, pair, [middle, middle]);
    }));
  },
  resetPanels: () => {
    const current = page();
    if (!current || (!current.dividers && !topSpaceOf(current))) return;
    change(() => editPanelGeometry(current, () => {
      delete current.dividers;
      delete current.topSpace;
    }));
  },
  resetDivider: () => {
    const guide = divider();
    if (!guide) return;
    const original = dividerValues({ layout: page().layout }, guide);
    change(() => editPanelGeometry(page(), () => {
      page().dividers = adjustedDivider(page(), guide, dividerValues(page(), guide), original);
    }));
  },
  showLayouts: () => chooseView('layouts'),
  deleteItem: () => removeItem(),
  duplicateItem: () => pro?.command('duplicate'),
  flip: () => change(() => { selected().flip = !selected().flip; }),
  flipVertical: () => change(() => { selected().flipVertical = !selected().flipVertical; }),
  bold: () => change(() => { selected().bold = !selected().bold; }),
  italic: () => change(() => { selected().italic = !selected().italic; }),
  autoFit: () => change(() => { selected().autoFit = selected().autoFit === false; }),
  front: () => layerItem(true),
  back: () => layerItem(false)
};

function layerItem(front) {
  if (!selected()) return;
  change(() => {
    const items = page().items;
    const index = items.findIndex((entry) => entry.id === selection);
    const [item] = items.splice(index, 1);
    if (front) items.push(item);
    else items.unshift(item);
  });
}

function removeItem() {
  if (!selected()) return;
  change(() => {
    page().items = page().items.filter((item) => item.id !== selection);
    selection = null;
  });
}

inspector.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (button) inspectorActions[button.dataset.action]();
  const alignment = event.target.closest('[data-align]');
  if (alignment && !alignment.disabled) alignItem(alignment.dataset.align);
});

function updateInspector(modelChange, first = true) {
  const previous = first ? capture() : null;
  modelChange();
  if (previous) record(previous);
  else scheduleSave();
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  scheduleDraw();
  drawThumbnails(activePage);
  renderLayers();
}

function changeInspectorValue(control, commit = true) {
  const key = control.dataset.field;
  if (!page() || !key || key === 'text') return;
  if (['videoStart', 'videoEnd', 'videoDuration', 'videoMuted'].includes(key)) {
    if (!commit) return;
    const model = key === 'videoDuration' ? page() : selected();
    if (!model) return;
    let value = control.value === '' ? undefined : control.valueAsNumber;
    if (key === 'videoMuted') value = control.checked || undefined;
    else if (value !== undefined) {
      if (!Number.isFinite(value)) return;
      let min = Number(control.min), max = Number(control.max);
      if (key === 'videoStart' || key === 'videoEnd') {
        const duration = images.get(model.asset)?.image.duration;
        if (Number.isFinite(duration)) max = Math.min(max, Math.max(0, duration - (key === 'videoStart' ? .05 : 0)));
        if (key === 'videoStart' && model.videoEnd) max = Math.min(max, Math.max(0, model.videoEnd - .05));
        if (key === 'videoEnd') min = Math.max(min, (model.videoStart || 0) + .05);
      }
      value = clamp(value, Math.min(min, max), max);
      if (key === 'videoStart' && value === 0) value = undefined;
    }
    if (control.type === 'number') control.defaultValue = control.value = value ?? (key === 'videoStart' ? 0 : '');
    if (model[key] === value) return;
    pauseVideos();
    updateInspector(() => {
      if (value === undefined) delete model[key];
      else model[key] = value;
    });
    const play = inspector.querySelector('[data-action="toggleVideo"]');
    if (play) play.lastChild.textContent = t("Phát video");
    return;
  }
  const numeric = control.type === 'number' || control.type === 'range';
  let value = control.value;
  if (numeric) {
    const typed = control.valueAsNumber;
    if (!Number.isFinite(typed)) {
      if (commit) control.value = control.defaultValue;
      return;
    }
    value = clamp(typed, Number(control.min), Number(control.max));
    if (!commit && value !== typed) return;
  }

  const current = page();
  const item = selected();
  if (key === 'lockAspect') {
    if (item?.type === 'image' && !positionLocked(item) && (item.lockAspect !== false) !== control.checked) {
      updateInspector(() => { item.lockAspect = control.checked; });
    }
    return;
  }
  if (key === 'placement' && item) {
    change(() => { item.free = value === 'page'; if (item.free) item.background = false; });
    return;
  }
  const update = (mutator) => {
    updateInspector(mutator, !control.dataset.edited);
    control.dataset.edited = 'true';
  };
  if (key === 'opacity' || key === 'backgroundOpacity' || key === 'groupImageOpacity') {
    const ids = key === 'groupImageOpacity' ? new Set(pro.selectedIds()) : null;
    const targets = ids ? current.items.filter(item => item.type === 'image' && ids.has(item.id))
      : [key === 'opacity' ? item : current.items.find(item => item.background && item.panel === selectedPanel && !item.free)];
    const changed = targets.filter(target => target && (target.opacity ?? 100) !== value);
    if (changed.length) update(() => { for (const target of changed) target.opacity = value; });
    const output = inspector.querySelector(`[data-output="${key}"]`);
    if (output) output.textContent = value + '%';
    if (commit) delete control.dataset.edited;
  } else if (/^(panel|page)Border(Color|Width|Style)$/.test(key)) {
    const local = key.startsWith('panel');
    const property = key.replace(/^(panel|page)B/, 'b');
    const effective = frameBorder(current, local ? selectedPanel : -1);
    if (effective[property] !== value) update(() => {
      if (local) {
        current.panels ??= [];
        current.panels[selectedPanel] = {...current.panels[selectedPanel], [property]:value};
      } else current[property] = value;
    });
    if (!local && current.panels?.[selectedPanel]?.[property] === undefined) {
      const linked = inspector.querySelector(`[data-field="panel${key.slice(4)}"]`);
      if (linked) {
        linked.value = value;
        syncPixelSlider(linked);
      }
    }
  } else if (key === 'panelFill' || key === 'panelRadius') {
    const property = key === 'panelFill' ? 'fill' : 'radius';
    const fallback = property === 'fill' ? '#ffffff' : current.radius ?? 0;
    if ((current.panels?.[selectedPanel]?.[property] ?? fallback) !== value) {
      update(() => {
        current.panels ??= [];
        current.panels[selectedPanel] = { ...current.panels[selectedPanel], [property]: value };
      });
    }
    if (key === 'panelRadius' && current.panels?.[selectedPanel]?.radius !== undefined && !inspector.querySelector('[data-action="inheritRadius"]')) {
      inspector.querySelector('.compact-actions').insertAdjacentHTML('beforeend', action('inheritRadius', 'undo', t("Theo bo trang")));
    }
  } else if (key === 'topSpace') {
    value = adjustedTopSpace(current, value);
    if (value !== topSpaceOf(current)) update(() => editPanelGeometry(current, () => { current.topSpace = value; }));
  } else if (key === 'spacing') {
    value = adjustedSpacing(current, value);
    if (spacingOf(current) !== value) {
      update(() => editPanelGeometry(current, () => { current.spacing = value; }));
    }
  } else if (key === 'pageRadius') {
    if ((current.radius ?? 0) !== value) {
      update(() => { current.radius = value; });
      const radiusInput = inspector.querySelector('[data-field="panelRadius"]');
      if (radiusInput && current.panels?.[selectedPanel]?.radius === undefined) {
        radiusInput.defaultValue = radiusInput.value = value;
        syncPixelSlider(radiusInput);
      }
    }
  } else if (key === 'dividerStart' || key === 'dividerEnd') {
    const guide = divider();
    if (!guide) return;
    const prior = dividerValues(current, guide);
    const next = [...prior];
    const index = key === 'dividerStart' ? 0 : 1;
    if (value !== Math.round(prior[index] * 100)) {
      next[index] = value / 100;
      const offsets = adjustedDivider(current, guide, prior, next);
      value = Math.round(offsets[guide.key][index] * 100);
      if (offsets[guide.key][index] !== prior[index]) {
        update(() => editPanelGeometry(current, () => { current.dividers = offsets; }));
      }
    }
  } else if (item) {
    if (key === 'dialogueBorder' && (value === 'hand-drawn' || (value === 'dashed' && bubbleStyles[item.style]?.tag)) && item.stroke === 0) {
      update(() => { item.dialogueBorder = value; item.stroke = 3; });
      const width = inspector.querySelector('[data-field="stroke"]');
      width.defaultValue = width.value = item.stroke;
      syncPixelSlider(width);
      return;
    }
    if (positionLocked(item) && ['x','y','w','h','rotation'].includes(key)) return;
    if (numeric && (key === 'w' || key === 'h') && item.type === 'image' && item.lockAspect !== false) {
      const other = key === 'w' ? 'h' : 'w';
      const ratio = item[other] / item[key];
      value = Math.min(value, (other === 'w' ? 1800 : 2400) / ratio);
      if (value !== Math.round(item[key])) {
        update(() => {
          item[key] = value;
          item[other] = value * ratio;
        });
        const linked = inspector.querySelector(`[data-field="${other}"]`);
        linked.defaultValue = linked.value = Math.round(item[other]);
        syncPixelSlider(linked);
      }
    } else if (value !== item[key]) {
      update(() => { item[key] = value; });
    }
  }
  if (numeric && commit) {
    control.value = Number(value.toFixed(2));
    control.defaultValue = control.value;
    syncPixelSlider(control);
  }
}

inspector.addEventListener('input', ({ target }) => {
  if (target.dataset.field === 'text' && selected()) {
    if (selected().text !== target.value) {
      updateInspector(() => { selected().text = target.value; }, !target.dataset.edited);
      target.dataset.edited = 'true';
    }
  } else if (target.type === 'number' || target.type === 'range' || target.type === 'color') {
    changeInspectorValue(target, false);
  }
});
inspector.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || !event.target.matches('.image-size-fields input, input[type="number"][data-field^="video"]')) return;
  event.preventDefault();
  event.target.blur();
});
inspector.addEventListener('change', ({ target }) => changeInspectorValue(target));
inspector.addEventListener('focusout', ({ target }) => {
  if ((target.type === 'number' || target.type === 'range') && target.value !== target.defaultValue) changeInspectorValue(target);
  delete target.dataset.edited;
});

function position(event, target = event.target.tagName === 'CANVAS' ? event.target : canvas, model = page()) {
  const rect = target.getBoundingClientRect();
  const { width: WIDTH, height: HEIGHT } = pageSize(model);
  return { x: (event.clientX - rect.left) * WIDTH / rect.width, y: (event.clientY - rect.top) * HEIGHT / rect.height };
}

function panelAt(x, y, model = page(), panels = model && geometry(model).panels) {
  return panels ? panels.findIndex((frame, index) => includesPoint(frame, x, y)
    && ctx.isPointInPath(panelPath(model, frame, index), x, y)) : -1;
}

function findItem(x, y, index, includeLockedGroups = false) {
  const hit = item => !item.hidden && (!item.locked || (includeLockedGroups && item.group))
    && includesPoint(item, x, y);
  return page().items.findLast(item => item.free && hit(item))
    || page().items.findLast(item => !item.free && !item.background && item.panel === index && hit(item))
    || page().items.findLast(item => !item.free && item.background && item.panel === index && hit(item));
}

function dragItemAt(x, y, index) {
  if (tool !== 'crop') return findItem(x, y, index);
  const background = selected();
  return background && !background.hidden && background.panel === index && includesPoint(background, x, y)
    ? background : null;
}

function onHandle(item, x, y) {
  if (!item || positionLocked(item) || item.hidden) return null;
  const point = localPoint(item, x, y);
  const sideX = point.x < item.x + item.w / 2 ? -1 : 1;
  const sideY = point.y < item.y + item.h / 2 ? -1 : 1;
  const cornerX = item.x + (sideX > 0 ? item.w : 0);
  const cornerY = item.y + (sideY > 0 ? item.h : 0);
  return Math.abs(point.x - cornerX) <= 10 / zoom && Math.abs(point.y - cornerY) <= 10 / zoom
    ? [sideX, sideY] : null;
}

function resizeCursor(item, [sideX, sideY]) {
  const angle = (item.rotation || 0) * Math.PI / 180 + Math.atan2(sideY, sideX);
  return Math.sin(angle * 2) >= 0 ? 'nwse-resize' : 'nesw-resize';
}

function onRotationHandle(item,x,y) {
  if (!item || tool === 'crop' || item.locked || item.hidden) return false;
  ({x,y}=localPoint(item,x,y));
  return Math.hypot(x-item.x-item.w/2,y-item.y+28/zoom)<=10/zoom;
}

function setTool(name) {
  tool = name;
  stage.classList.toggle('panning', tool === 'hand' || space);
  for (const key of ['layout']) {
    $(`${key}-tool`).classList.toggle('active', key === tool);
    $(`${key}-tool`).setAttribute('aria-pressed', key === tool);
  }
  $('canvas-hint-text').textContent = tool === 'crop' ? t("Chỉnh ảnh nền · Esc để về khung") : tool === 'layout'
    ? t("Kéo giữa để dời · Kéo đầu để tạo độ xéo · G để hoàn tất") : tool === 'hand' ? t("Kéo để di chuyển vùng nhìn · V để trở lại chỉnh sửa") : t("Cuộn ngang để xem trang · Giữ Space + kéo để di chuyển");
  if (canvas) canvas.style.cursor = 'default';
  scheduleDraw();
}

function toggleLayout() {
  if (!page()) return;
  const editing = tool !== 'layout';
  if (editing) {
    selection = null;
    currentDivider = geometry(page()).guides[0]?.key ?? null;
    chooseView('layouts');
  }
  setTool(editing ? 'layout' : 'select');
  renderInspector();
}

function guideAt(x, y, guides, allowSlant = true) {
  if (!guides) {
    const layout = geometry(page());
    guides = [layout.topGuide, ...layout.guides];
  }
  let result = null;
  let best = 13 / zoom;
  for (const guide of guides) {
    const handles = allowSlant && !guide.top ? { start: guide.startPoint, end: guide.endPoint, move: guide.midpoint }
      : { move: guide.midpoint };
    for (const [handle, [a, b]] of Object.entries(handles)) {
      const distance = Math.hypot(a - x, b - y);
      if (distance < best) {
        result = { guide, handle };
        best = distance;
      }
    }
  }
  if (result) return result;
  for (const guide of guides) {
    const [a, b] = guide.startPoint;
    const dx = guide.endPoint[0] - a;
    const dy = guide.endPoint[1] - b;
    const length = Math.hypot(dx, dy);
    const t = ((x - a) * dx + (y - b) * dy) / (length * length);
    if (t < 0 || t > 1) continue;
    const distance = Math.abs(dx * (y - b) - dy * (x - a)) / length;
    if (distance < best && distance < 7 / zoom) {
      result = { guide, handle: 'move' };
      best = distance;
    }
  }
  return result;
}

function selectedPanelEdgeAt(x, y) {
  if (tool !== 'select' || selection !== null || selectedPanel === null) return null;
  return guideAt(x, y, panelResizeEdges(page(), selectedPanel), false);
}

function clearCanvasSelection() {
  if (selection === null && selectedPanel === null && currentDivider === null) return;
  selection = null;
  selectedPanel = null;
  currentDivider = null;
  pro?.reset();
  pro?.clearGuides();
  renderInspector();
  scheduleDraw();
}

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || pointer || !page()) return;
  if (!space && event.target.closest('[data-open-page]')) return;
  if (tool === 'hand' || space) {
    pointer = { mode: 'pan', id: event.pointerId, clientX: event.clientX, clientY: event.clientY, top: stage.scrollTop, left: stage.scrollLeft };
    stage.setPointerCapture(event.pointerId);
    stage.classList.add('dragging');
    event.preventDefault();
    return;
  }
  activateSheet(event);
  if (event.target !== canvas) {
    // Handle background presses before any canvas gesture captures the pointer.
    // A captured pointer can send its later click to the stage too.
    const rect = stage.getBoundingClientRect();
    const insideViewport = event.clientX < rect.left + stage.clientWidth
      && event.clientY < rect.top + stage.clientHeight;
    if (insideViewport && (event.target === stage || event.target === $('board')
        || event.target.matches('.page-sheet'))) clearCanvasSelection();
    return;
  }
  const { x, y } = position(event);
  const index = panelAt(x, y);
  const hit = tool === 'layout' ? guideAt(x, y) : (!event.shiftKey && selectedPanelEdgeAt(x, y));
  if (hit || tool === 'layout') {
    if (hit) {
      const previous = captureGesture();
      currentDivider = hit.guide.key;
      selection = null;
      if (tool === 'layout') selectedPanel = null;
      pointer = {
        mode: 'divider', id: event.pointerId, x, y, previous,
        guide: hit.guide, handle: hit.handle,
        beforePanels: frames(), dimensionPanels: panelsOnGuide(page(), hit.guide.key),
        baseline: hit.guide.top ? topSpaceOf(page()) : dividerValues(page(), hit.guide),
        moved: false
      };
      stage.setPointerCapture(event.pointerId);
      event.preventDefault();
    } else {
      currentDivider = null;
      selectedPanel = index < 0 ? null : index;
      selection = null;
    }
    canvas.focus({ preventScroll: true });
    renderInspector();
    scheduleDraw();
    return;
  }
  const current = selected();
  const rotating = onRotationHandle(current,x,y);
  const resizing = !rotating && onHandle(current, x, y);
  const item = resizing || rotating ? current : dragItemAt(x, y, index);
  if (tool === 'crop' && !item) return;
  const previous = item ? captureGesture() : null;
  const nextPanel = item?.panel ?? (index < 0 ? null : index);
  const selectionChanged = selection !== (item?.id ?? null) || selectedPanel !== nextPanel;
  selection = item?.id ?? null;
  selectedPanel = nextPanel;
  if (selectionChanged) renderInspector();
  scheduleDraw();
  canvas.focus({ preventScroll: true });
  if (item) {
    pointer = { mode: rotating ? 'rotate' : resizing ? 'size' : 'move', id: event.pointerId, x, y,
      previous, base: { ...item }, item, corner: resizing, moved: false };
    stage.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
});

stage.addEventListener('pointermove', event => {
  if (pointer?.id === event.pointerId) {
    pointer.sample = pointer.moveEvent = event;
    scheduleDraw();
  } else if (!pointer) {
    if (tool === 'hand' || space || event.target !== canvas || !page()) return;
    const { x, y } = position(event);
    const hit = tool === 'layout' ? guideAt(x, y) : (!event.shiftKey && selectedPanelEdgeAt(x, y));
    if (hit || tool === 'layout') {
      canvas.style.cursor = !hit ? 'default' : hit.guide.axis === 'x' ? 'ew-resize' : 'ns-resize';
      return;
    }
    const item = selected();
    const corner = onHandle(item, x, y);
    canvas.style.cursor = onRotationHandle(item, x, y) ? 'grab' : corner ? resizeCursor(item, corner)
      : dragItemAt(x, y, panelAt(x, y)) ? 'move' : 'default';
  }
});

function canMoveAcrossPages(gesture) {
  return gesture?.mode === 'move' && !gesture.item.locked && !gesture.item.background;
}

function scrollAtStageEdge({ clientX, clientY }) {
  const bounds = stage.getBoundingClientRect();
  if (clientY < bounds.top || clientY >= bounds.top + stage.clientHeight) return;
  const x = clientX - bounds.left;
  if (x < 0 || x >= stage.clientWidth) return;
  const edge = Math.min(52, stage.clientWidth / 4);
  const movement = x < edge ? x - edge : Math.max(0, x - stage.clientWidth + edge);
  if (!movement) return;
  const before = stage.scrollLeft;
  stage.scrollLeft += Math.sign(movement) * Math.max(1, Math.abs(movement) / 4);
  return stage.scrollLeft !== before;
}

function scrollDuringPageDrag(gesture) {
  if (gesture.moved && gesture.moveEvent && scrollAtStageEdge(gesture.moveEvent)) {
    gesture.sample = gesture.moveEvent;
    scheduleDraw();
  }
}

function previewPageDrop(event, gesture, start, members, anchorId) {
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.page-sheet canvas');
  const model = target && target !== canvas
    ? project.pages.find(entry => entry.id === target.closest('.page-sheet').dataset.sheet)
    : null;
  const previous = pageDropPreview;
  pageDropPreview = null;
  if (model && model.id !== activePage) {
    const point = position(event, target, model);
    const panels = geometry(model).panels;
    const hit = panelAt(point.x, point.y, model, panels);
    const anchor = members.find(item => item.id === anchorId) || members[0];
    if (hit >= 0 || members.every(item => item.free)) {
      const size = pageSize(model);
      const bounds = anchor.free ? { x: 0, y: 0, w: size.width, h: size.height } : panels[hit];
      const visibleW = Math.min(40, anchor.w), visibleH = Math.min(40, anchor.h);
      const dx = clamp(anchor.x + point.x - start.x, bounds.x + visibleW - anchor.w, bounds.x + bounds.w - visibleW) - anchor.x;
      const dy = clamp(anchor.y + point.y - start.y, bounds.y + visibleH - anchor.h, bounds.y + bounds.h - visibleH) - anchor.y;
      const items = members.map(item => {
        const x = item.x + dx, y = item.y + dy;
        const panel = members.length === 1 ? hit : panelAt(x + item.w / 2, y + item.h / 2, model, panels);
        return { ...item, x, y, panel: panel < 0 ? Math.max(0, hit) : panel };
      });
      pageDropPreview = { target, model, items, ids: new Set(items.map(item => item.id)), anchorId };
    }
    gesture.outsidePage = true;
    pro?.clearGuides();
  } else {
    gesture.outsidePage = !target && gesture.outsidePage;
  }
  if (previous && previous.target !== pageDropPreview?.target) {
    previous.target.classList.remove('file-drop-active');
    paintSheet(previous.model.id);
  }
  if (pageDropPreview) {
    const newTarget = previous?.target !== target;
    if (newTarget) target.classList.add('file-drop-active');
    if (newTarget || pageDropPreview.items.some((item, index) => {
      const last = previous.items[index];
      return !last || last.x !== item.x || last.y !== item.y || last.panel !== item.panel;
    })) paintSheet(model.id);
  }
  return gesture.outsidePage;
}

function finishPageDrop(gesture, interrupted) {
  if (!gesture.outsidePage) return false;
  const drop = pageDropPreview;
  pageDropPreview = null;
  drop?.target.classList.remove('file-drop-active');
  if (!drop || interrupted) {
    if (drop) paintSheet(drop.model.id);
    renderInspector();
    scheduleDraw();
    return true;
  }
  gesture.previous.extraPageState = structuredClone(drop.model);
  page().items = page().items.filter(item => !drop.ids.has(item.id));
  drop.model.items.push(...drop.items);
  choosePage(drop.model.id);
  const anchor = drop.items.find(item => item.id === drop.anchorId) || drop.items[0];
  selection = anchor.id;
  selectedPanel = anchor.panel;
  pro?.setSelectedIds(drop.items.map(item => item.id));
  record(gesture.previous);
  render();
  canvas.focus({ preventScroll: true });
  return true;
}

function applyPendingDrag() {
  const event = pointer?.sample;
  if (!event) return;
  pointer.sample = null;
  if (pointer.mode === 'pan') {
    stage.scrollTop = pointer.top - event.clientY + pointer.clientY;
    stage.scrollLeft = pointer.left - event.clientX + pointer.clientX;
    return;
  }
  if (pointer.previous.pageState.id !== activePage) return;
  const { x, y } = position(event, canvas);
  const dx = x - pointer.x;
  const dy = y - pointer.y;
  if (!pointer.moved && Math.hypot(dx, dy) * zoom < 2) return;
  pointer.moved = true;
  if (canMoveAcrossPages(pointer) && previewPageDrop(event, pointer, pointer, [pointer.base], pointer.base.id)) {
    Object.assign(pointer.item, pointer.base);
    selectedPanel = pointer.base.panel;
    return;
  }
  if (pointer.mode === 'divider') {
    const { guide, handle, baseline, beforePanels, previous } = pointer;
    if (guide.top) {
      page().topSpace = adjustedTopSpace(page(), baseline + dy, baseline);
      const control = inspector.querySelector('[data-field="topSpace"]');
      if (control) {
        control.defaultValue = control.value = page().topSpace;
        syncPixelSlider(control);
      }
      refreshPanelSizes(resizePanelBackgrounds(page(), beforePanels, previous.pageState.items));
      return;
    }
    const horizontal = guide.axis === 'x';
    const size = pageSize(page());
    const range = (horizontal ? size.width : size.height) - 2 * spacingOf(page());
    const delta = (horizontal ? dx : dy) / range;
    const applied = handle === 'move' ? clamp(delta, .06 - Math.min(...baseline), .94 - Math.max(...baseline)) : delta;
    const requested = baseline.map((value, i) => {
      if (handle !== 'move' && i !== Number(handle === 'end')) return value;
      const next = value + applied;
      return event.shiftKey ? Math.round(next * 20) / 20 : next;
    });
    page().dividers = adjustedDivider(page(), guide, baseline, requested);
    const values = page().dividers[guide.key];
    const start = inspector.querySelector('[data-field="dividerStart"]');
    const end = inspector.querySelector('[data-field="dividerEnd"]');
    if (start) {
      start.defaultValue = start.value = Math.round(values[0] * 100);
      syncPixelSlider(start);
    }
    if (end) {
      end.defaultValue = end.value = Math.round(values[1] * 100);
      syncPixelSlider(end);
    }
    refreshPanelSizes(resizePanelBackgrounds(page(), beforePanels, previous.pageState.items));
    return;
  }
  const item = pointer.item;
  if (positionLocked(item)) return;
  const base = pointer.base;
  if (pointer.mode === 'rotate') {
    const cx=base.x+base.w/2,cy=base.y+base.h/2;
    let degrees=(base.rotation || 0)+(Math.atan2(y-cy,x-cx)-Math.atan2(pointer.y-cy,pointer.x-cx))*180/Math.PI;
    if (event.shiftKey) degrees=Math.round(degrees/15)*15;
    item.rotation=Math.round((((degrees+180)%360+360)%360-180)*10)/10;
    const control=inspector.querySelector('[data-field="rotation"]');
    if(control) control.value=Math.round(item.rotation);
  } else if (pointer.mode === 'size') {
    const keepAspect = (base.lockAspect !== false) !== event.shiftKey;
    Object.assign(item, resizeFromCorner(base, pointer.corner, dx, dy, keepAspect));
    if (item.type === 'image') {
      for (const axis of ['w', 'h']) {
        const control = inspector.querySelector(`.image-size-fields [data-field="${axis}"]`);
        if (control) control.value = Math.round(item[axis]);
      }
    }
  } else {
    const index = panelAt(x, y);
    if (index >= 0 && !item.free && !item.background) item.panel = selectedPanel = index;
    const panel = item.free ? {x:0,y:0,w:pageSize(page()).width,h:pageSize(page()).height} : frames()[item.panel];
    const visibleW = Math.min(40, item.w);
    const visibleH = Math.min(40, item.h);
    item.x = clamp(base.x + dx, panel.x + visibleW - item.w, panel.x + panel.w - visibleW);
    item.y = clamp(base.y + dy, panel.y + visibleH - item.h, panel.y + panel.h - visibleH);
    pro?.snap(item,event.altKey);
  }
}

function finishDrag(event, interrupted = false) {
  if (pointer?.id !== event.pointerId) return;
  if (!interrupted) pointer.sample = event;
  applyPendingDrag();
  const gesture = pointer;
  pro?.clearGuides();
  pointer = null;
  stage.classList.remove('dragging');
  if (finishPageDrop(gesture, interrupted)) return;
  if (gesture.moved) {
    record(gesture.previous);
    render();
  } else scheduleDraw();
}

stage.addEventListener('pointerup', (event) => finishDrag(event));
stage.addEventListener('pointercancel', event => finishDrag(event, true));
stage.addEventListener('lostpointercapture', event => {
  if (event.target === stage) finishDrag(event, true);
});

onCanvas('dblclick', (event) => {
  if (!page() || tool !== 'select') return;
  const { x, y } = position(event);
  const index = panelAt(x, y);
  const item = findItem(x, y, index);
  if (item?.type === 'bubble') {
    setPanel('properties', true);
    inspector.querySelector('textarea')?.focus();
  } else if (!item && index >= 0) {
    addBubble(index);
  }
});

const dragTypes = [
  { id: 'asset-list', selector: '[data-asset]', key: 'asset', mime: assetMime },
  { id: 'add-free-text', selector: '[data-bubble]', key: 'bubble', mime: bubbleMime },
  { id: 'tag-list', selector: '[data-bubble]', key: 'bubble', mime: bubbleMime },
  { id: 'bubble-list', selector: '[data-bubble]', key: 'bubble', mime: bubbleMime },
  { id: 'layout-list', selector: '[data-layout]', key: 'layout', mime: layoutMime }
];
for (const { id, selector, key, mime } of dragTypes) {
  $(id).addEventListener('dragstart', (event) => {
    const value = event.target.closest(selector)?.dataset[key];
    if (!value) return;
    if (mime === assetMime) assetDragActive = true;
    event.dataTransfer.setData(mime, value);
    event.dataTransfer.effectAllowed = 'copy';
  });
}
$('asset-list').addEventListener('dragend', () => {
  assetDragActive = false;
  const options = deferredAssetRender;
  deferredAssetRender = undefined;
  if (options) renderAssets(options);
});

onCanvas('dragover', (event) => {
  const drag = dragTypes.find(({ mime }) => event.dataTransfer.types.includes(mime));
  if (!drag) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = drag.mime === layoutMime || drag.mime === bubbleMime || imageDropTarget(event) ? 'copy' : 'none';
});

onCanvas('drop', (event) => {
  const drag = dragTypes.find(({ mime }) => event.dataTransfer.types.includes(mime));
  if (!drag) return;
  event.preventDefault();
  const value = event.dataTransfer.getData(drag.mime);
  if (drag.mime === layoutMime) {
    applyLayout(value);
    return;
  }
  const point = position(event);
  const index = panelAt(point.x, point.y);
  if (index < 0 && drag.mime !== bubbleMime) return;
  if (drag.mime === bubbleMime) {
    if (value === 'text') addFreeText(point, false);
    else addBubble(index < 0 ? 0 : index, value, point);
  }
  else void addAsset(value, index, point);
});

function imageDropTarget(event) {
  const target = event.target.closest?.('.page-sheet canvas');
  if (!target) return null;
  const model = project?.pages.find(entry => entry.id === target.closest('.page-sheet').dataset.sheet);
  if (!model || !ctx) return null;
  const point = position(event, target, model);
  const panel = panelAt(point.x, point.y, model);
  return panel < 0 ? null : { target, model, point, panel };
}

const libraryDropZone = $('library-panel');
let highlightedDropZone;
function highlightDropZone(target) {
  if (target === highlightedDropZone) return;
  highlightedDropZone?.classList.remove('file-drop-active');
  target?.classList.add('file-drop-active');
  highlightedDropZone = target;
}

function isEditorFileDrag(event) {
  return !$('editor').hidden && event.dataTransfer?.types.includes('Files');
}

function libraryAcceptsDrop(event) {
  return libraryDropZone.contains(event.target);
}

document.addEventListener('dragover', event => {
  if (!isEditorFileDrag(event)) return;
  event.preventDefault();
  const blocked = importing || exporting || switching || document.querySelector('dialog[open]');
  const zone = !blocked && (libraryAcceptsDrop(event) ? libraryDropZone : imageDropTarget(event)?.target);
  highlightDropZone(zone);
  event.dataTransfer.dropEffect = zone ? 'copy' : 'none';
});

document.addEventListener('dragleave', event => {
  if (highlightedDropZone && !highlightedDropZone.contains(event.relatedTarget)) highlightDropZone(null);
});

document.addEventListener('drop', event => {
  if (!isEditorFileDrag(event)) return;
  event.preventDefault();
  highlightDropZone(null);
  if (importing) {
    toast(t("Đợi tệp đang nhập xong rồi thử lại."));
    return;
  }
  if (exporting || switching || document.querySelector('dialog[open]')) return;
  const files = Array.from(event.dataTransfer.files);
  if (libraryAcceptsDrop(event)) {
    prepareImport(files, false);
    return;
  }
  const drop = imageDropTarget(event);
  if (drop && files.length === 1 && /\.(mp4|webm)$/i.test(files[0].name)) {
    void importPanelMedia(files[0], {
      projectId: project.id, pageId: drop.model.id, panel: drop.panel, point: drop.point
    }, false);
  } else if (drop) void importComicImages(files, drop);
  else if (stage.contains(event.target)) toast(t("Thả ảnh vào bên trong khung truyện."));
});

const assetRenameDialog = $('asset-rename-dialog');
const assetRenameForm = $('asset-rename-form');
const assetRenameInput = $('asset-rename-name');

function showAssetRename(button) {
  if (switching || importing || exporting) return;
  assetRenameForm.dataset.asset = button.dataset.renameAsset;
  assetRenameInput.value = button.dataset.assetTitle;
  formMessage(assetRenameForm, '');
  assetRenameDialog.showModal();
  assetRenameInput.select();
}

assetRenameForm.addEventListener('submit', event => {
  event.preventDefault();
  const state = assetRenameInput.value.trim().normalize('NFC');
  if (!state) {
    formMessage(assetRenameForm, t("Nhập tên ảnh."));
    return;
  }
  void dialogTask(assetRenameDialog, async () => {
    const id = assetRenameForm.dataset.asset;
    const shared = sharedCharacters.find(asset => asset.id === id);
    const local = assetOf(id);
    if (shared) {
      const updated = await api(`${characterApi()}/${shared.key}`, { method: 'PATCH', json: { state } });
      ++characterLibraryRequest;
      sharedCharacters = sharedCharacters.map(asset => asset.id === id ? updated : asset);
    }
    if (local && local.state !== state) {
      change(() => { local.state = state; });
      await flushSave();
    }
    renderAssets();
    toast(t("Đã đổi tên ảnh."));
  });
});

$('asset-list').addEventListener('contextmenu', event => {
  const button = event.target.closest('.asset-tile')?.querySelector('[data-rename-asset]');
  if (!button) return;
  event.preventDefault();
  showAssetRename(button);
});

$('asset-list').addEventListener('click', (event) => {
  const rename = event.target.closest('[data-rename-asset]');
  if (rename) {
    showAssetRename(rename);
    return;
  }
  const share = event.target.closest('[data-share-character]');
  if (share) {
    void shareCharacter(share.dataset.shareCharacter, share);
    return;
  }
  const id = event.target.closest('[data-asset]')?.dataset.asset;
  if (id && backgroundTarget !== null) {
    const target = backgroundTarget;
    backgroundTarget = null;
    $('background-banner').hidden = true;
    renderAssets();
    void addAsset(id, target, undefined, true);
  } else if (id) void addAsset(id);
});

function zoomTo(value, fit = false) {
  if (!canvas) return;
  autoFit = fit;
  const rect = canvas.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const anchorX = (stageRect.left + stage.clientWidth / 2 - rect.left) / zoom;
  const anchorY = (stageRect.top + stage.clientHeight / 2 - rect.top) / zoom;
  zoom = clamp(value, .12, 2);
  updatePageScale();
  $('zoom-value').textContent = `${Math.round(zoom * 100)}%`;
  if (fit) {
    scrollToPage();
    stage.scrollTop = 0;
  } else {
    const next = canvas.getBoundingClientRect();
    stage.scrollLeft += next.left + anchorX * zoom - stageRect.left - stage.clientWidth / 2;
    stage.scrollTop += next.top + anchorY * zoom - stageRect.top - stage.clientHeight / 2;
  }
  scheduleDraw();
}

function fitZoom() {
  if (!stage.clientWidth || !stage.clientHeight || !canvas) return;
  const size = pageSize(page());
  zoomTo(Math.min((stage.clientWidth - 65) / size.width, (stage.clientHeight - 85) / size.height, 1), true);
}

stage.addEventListener('wheel', event => {
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    if (pageDrag?.preview) return;
    zoomTo(zoom * Math.exp(-event.deltaY * .008));
  } else if (stage.scrollHeight <= stage.clientHeight + 2 && Math.abs(event.deltaX) < Math.abs(event.deltaY)) {
    event.preventDefault();
    const scale = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? stage.clientWidth : 1;
    stage.scrollLeft += event.deltaY * scale;
  }
}, { passive: false });

// Panel toggles change the workspace, not the user's chosen view. Only
// refit after a real window resize, once it has settled.
let viewportResizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(viewportResizeTimer);
  viewportResizeTimer = setTimeout(() => {
    if (!autoFit || $('editor').hidden || !canvas) return;
    const size = pageSize(page());
    const next = Math.min((stage.clientWidth - 65) / size.width, (stage.clientHeight - 85) / size.height, 1);
    zoomTo(next);
    autoFit = true;
  }, 140);
});
$('zoom-in').addEventListener('click', () => zoomTo(zoom * 1.2));
$('zoom-out').addEventListener('click', () => zoomTo(zoom / 1.2));
$('zoom-fit').addEventListener('click', fitZoom);
$('layout-tool').addEventListener('click', toggleLayout);
$('undo').addEventListener('click', () => restore(past, future));
$('redo').addEventListener('click', () => restore(future, past));
$('new-page').addEventListener('click', () => addPage());
$('copy-page').addEventListener('click', () => addPage(true));
$('delete-page').addEventListener('click', removePage);
$('page-up').addEventListener('click', () => movePage(-1));
$('page-down').addEventListener('click', () => movePage(1));
$('asset-search').addEventListener('input', renderAssets);

for (const tab of document.querySelectorAll('[data-view]')) {
  tab.addEventListener('click', () => chooseView(tab.dataset.view));
}
function applyLayout(layout) {
  if (!layouts[layout] || !page()) return;
  changeLayout(layout);
  if (tool !== 'layout') toggleLayout();
  else {
    currentDivider = geometry(page()).guides[0]?.key ?? null;
    renderInspector();
    scheduleDraw();
  }
}
$('layout-list').addEventListener('click', (event) => {
  const layout = event.target.closest('[data-layout]')?.dataset.layout;
  if (layout) applyLayout(layout);
});
for (const id of ['bubble-list','tag-list']) $(id).addEventListener('click', (event) => {
  const style = event.target.closest('[data-bubble]')?.dataset.bubble;
  if (style) addBubble(selectedPanel, style);
});

document.addEventListener('keydown', (event) => {
  if (!$('home').hidden || !page() || pointer || document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape' && tool === 'crop') {
    event.preventDefault();
    inspectorActions.backToPanel();
    return;
  }
  if (event.target.closest('input, textarea, select, [contenteditable]')) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) restore(future, past);
    else restore(past, future);
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key) && event.target === canvas && selected()) {
    event.preventDefault();
    const item = selected();
    if (positionLocked(item) || item.hidden) return;
    const step = event.shiftKey ? 10 : 1;
    updateInspector(() => {
      item.x += event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      item.y += event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    }, !event.repeat);
    for (const key of ['x','y']) {
      const control = inspector.querySelector(`[data-field="${key}"]`);
      if (control) {
        control.value = Math.round(item[key]);
        syncPixelSlider(control);
      }
    }
    return;
  }
  switch (event.key.toLowerCase()) {
    case ' ': {
      if (event.target.closest('button')) break;
      event.preventDefault();
      space = true;
      setTool(tool);
      break;
    }
    case 'pagedown':
    case 'pageup': {
      event.preventDefault();
      stepPage(event.key.toLowerCase() === 'pagedown' ? 1 : -1);
      break;
    }
    case 'v': setTool('select'); renderInspector(); break;
    case 'h': setTool('hand'); renderInspector(); break;
    case 'g': if (!event.repeat) toggleLayout(); break;
    case 't': if (!event.repeat) chooseView('bubbles'); break;
    case 'delete':
    case 'backspace':
      event.preventDefault();
      removeItem();
      break;
    case 'escape':
      clearCanvasSelection();
      break;
    default: break;
  }
});

document.addEventListener('keyup', (event) => {
  if (event.key === ' ' && space) {
    space = false;
    setTool(tool);
  }
});
window.addEventListener('blur', () => { space = false; setTool(tool); });

function fileEntry(file) {
  const dot = file.name.lastIndexOf('.');
  const extension = supported.get(file.name.slice(dot + 1).toLowerCase());
  if (dot <= 0 || !extension) return null;
  const path = (file.webkitRelativePath || '').split('/').filter(Boolean);
  const filename = file.name.slice(0, dot);
  return { file, path, filename, extension };
}

function prepareImport(files, isFolder) {
  if (!project || importing || switching) return;
  pendingImport = Array.from(files, fileEntry).filter(Boolean);
  const selectedFiles = files.length;
  if (!pendingImport.length) {
    toast(t("Chọn ảnh PNG, JPG, WebP, GIF hoặc SVG."));
    return;
  }
  chooseView('assets', false);
  const root = pendingImport[0].path[0];
  const skipped = selectedFiles - pendingImport.length;
  const description = skipped ? t(" {0} tệp có định dạng khác sẽ được bỏ qua.", skipped) : '';
  $('import-description').textContent = isFolder
    ? t("{0} ảnh trong “{1}”. Để trống tên nếu muốn nhóm theo thư mục con.{2}", pendingImport.length, root || t("thư mục"), description)
    : t("{0} ảnh. Tên tệp sẽ dùng làm tên trạng thái.{1}", pendingImport.length, description);
  $('character-name').value = '';
  $('character-name').required = !isFolder;
  $('import-image-name-field').hidden = pendingImport.length !== 1;
  $('import-image-name').value = pendingImport.length === 1 ? imageTitle(friendlyName(pendingImport[0].filename)) : '';
  $('character-scope-field').hidden = !project.folderId;
  $('character-scope').value = project.folderId ? 'folder' : 'comic';
  $('character-names').replaceChildren(...[...new Set([...sharedCharacters, ...project.assets].filter(asset => libraryAssetKind(asset) === 'character').map(asset => asset.character))]
    .map((name) => Object.assign(document.createElement('option'), { value: name })));
  $('import-dialog').showModal();
  $('character-name').focus();
}

async function readLocalImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    if (image.naturalWidth && image.naturalHeight) {
      return { naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight };
    }
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function checkImage(file) {
  return Boolean(await readLocalImage(file));
}

async function importComicImages(files, drop = null) {
  if (!project || importing || switching || exporting || !files.length) return;
  const entries = files.map(fileEntry).filter(Boolean);
  if (!entries.length) {
    toast(t("Chọn ảnh PNG, JPG, WebP, GIF hoặc SVG."));
    return;
  }
  const projectId = project.id;
  const endpoint = projectApi();
  const uploaded = [];
  importing = true;
  $('import-comic-images').disabled = true;
  try {
    for (const { file, filename, extension } of entries) {
      const image = file.size <= 24 * 1024 * 1024 && await readLocalImage(file);
      if (!image) continue;
      const id = uid();
      const key = `${id}.${extension}`;
      try {
        await api(`${endpoint}/assets/${key}`, { method: 'PUT', body: file });
        uploaded.push({ asset: { id, key, character: t("Ảnh riêng của comic"), state: imageTitle(friendlyName(filename)) || t("Ảnh {0}", project.assets.length + uploaded.length + 1), kind: "artwork" }, image });
      } catch {
        continue;
      }
    }
    if (!uploaded.length) {
      toast(t("Không nhập được ảnh. Kiểm tra định dạng và dung lượng (tối đa 24 MB/ảnh)."));
      return;
    }
    if (project?.id !== projectId) return;
    const target = drop && project.pages.find(entry => entry.id === drop.model.id);
    const point = drop?.point;
    const panels = target && geometry(target).panels;
    const panel = panels ? panelAt(point.x, point.y, target, panels) : -1;
    const frame = panels && panels[panel];
    if (target?.id === activePage && frame) setTool('select');
    change(() => {
      for (const [index, { asset, image }] of uploaded.entries()) {
        project.assets.push(asset);
        if (!frame) continue;
        const offset = (index % 8) * 12;
        const item = imagePlacement(asset.id, image, frame, panel, { x: point.x + offset, y: point.y + offset });
        if (target.id === activePage) place(item);
        else target.items.push(item);
      }
    });
    if (!drop) {
      $('asset-search').value = '';
      $('favorites-only').checked = false;
    }
    renderAssets({ openArtwork: !frame });
    if (!drop) $('asset-list').querySelector('[data-library-kind="artwork"]')?.scrollIntoView({ block: 'nearest' });
    await flushSave();
    const skipped = files.length - uploaded.length;
    const details = skipped ? t(" {0} ảnh không nhập được.", skipped) : '';
    const message = frame ? "Đã đặt {0} ảnh vào khung.{1}"
      : drop ? "Khung đã thay đổi. Đã lưu {0} ảnh vào thư viện.{1}" : "Đã nhập {0} ảnh riêng cho comic này.{1}";
    toast(t(message, uploaded.length, details));
  } catch (error) {
    toast(error.message);
  } finally {
    importing = false;
    $('import-comic-images').disabled = false;
  }
}

function assetSlug(value) {
  return value.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 72).replace(/-$/, '');
}

function importTimestamp(date = new Date()) {
  return Math.floor(date.getTime() / 1000);
}

function assetDisplayFallback(asset, index) {
  const slug = libraryAssetKind(asset) === 'character' && assetSlug(asset.character);
  return slug ? (index ? `${slug}-${index + 1}` : slug) : t("Ảnh {0}", index + 1);
}

function imageTitle(value) {
  const name = value.trim();
  if (/^(?:chatgpt\s+(?:image|ảnh)\b|dall\s*e\b|openai\s+image\b)/iu.test(name)) return '';
  return name.replace(/\s*\((?:AI|AI generated)\)\s*/giu, ' ').trim();
}

function friendlyName(value) {
  return value.replace(/[_-]+/g, ' ').trim();
}

$('import-folder').addEventListener('click', () => { if (project) $('folder').click(); });
$('import-files').addEventListener('click', () => { if (project) $('files').click(); });
$('import-comic-images').addEventListener('click', () => {
  if (project && !importing && !switching && !exporting) $('comic-files').click();
});
$('comic-files').addEventListener('change', ({ target }) => {
  const files = Array.from(target.files);
  target.value = '';
  void importComicImages(files);
});
for (const [id, isFolder] of [['folder', true], ['files', false]]) {
  $(id).addEventListener('change', ({ target }) => {
    const files = Array.from(target.files);
    target.value = '';
    prepareImport(files, isFolder);
  });
}
$('import-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (importing || !pendingImport.length) return;
  const entered = $('character-name').value.trim().normalize('NFC');
  if (!entered && $('character-name').required) {
    $('character-name').focus();
    return;
  }
  importing = true;
  const button = event.submitter || event.currentTarget.querySelector('[type="submit"]');
  button.disabled = true;
  $('import-dialog').querySelector('[data-close]').disabled = true;
  $('character-name').disabled = true;
  $('character-scope').disabled = true;
  $('import-image-name').disabled = true;
  const customName = pendingImport.length === 1 ? $('import-image-name').value.trim().normalize('NFC') : '';
  const shared = Boolean(project.folderId && $('character-scope').value === 'folder');
  const endpoint = shared ? characterApi() : `${projectApi()}/assets`;
  let errors = 0;
  let added = 0;
  const timestamp = importTimestamp();
  try {
    for (const [index, entry] of pendingImport.entries()) {
      $('import-description').textContent = t("Đang nhập ảnh {0} / {1}…", index + 1, pendingImport.length);
      const { file, path, filename, extension } = entry;
      const character = entered || friendlyName(path.length > 2 ? path[1] : path[0] || t("Nhân vật"));
      const stateParts = path.slice(entered ? 1 : 2, -1).map(friendlyName);
      const originalName = imageTitle(friendlyName(filename));
      const slug = assetSlug(character) || 'character';
      const suffix = pendingImport.length > 1 ? `-${index + 1}` : '';
      const automaticName = `${slug}-${timestamp}${suffix}`;
      const state = customName || [...stateParts, originalName || automaticName].filter(Boolean).join(' / ');
      const id = uid();
      const fileName = customName || originalName ? `${assetSlug(customName || originalName) || slug}-${timestamp}${suffix}` : automaticName;
      const key = `${fileName}--${id}.${extension}`;
      if (file.size > 24 * 1024 * 1024 || !(await checkImage(file))) {
        errors++;
        continue;
      }
      try {
        const name = character || t("Nhân vật");
        if (shared) {
          const labels = new URLSearchParams({ character: name, state });
          const asset = await api(`${endpoint}/${key}?${labels}`, { method: 'PUT', body: file });
          ++characterLibraryRequest;
          sharedCharacters.push(asset);
        } else {
          await api(`${endpoint}/${key}`, { method: 'PUT', body: file });
          project.assets.push({ id, key, character: name, state, kind: 'character' });
        }
        added++;
      } catch {
        errors++;
      }
    }
    if (added) {
      if (!shared) {
        scheduleSave();
        await flushSave();
      }
      $('asset-search').value = '';
      $('favorites-only').checked = false;
      renderAssets();
    }
    $('import-dialog').close();
    toast(added
      ? t("Đã nhập {0} ảnh.{1}", added, errors ? t(" {0} ảnh không nhập được.", errors) : '')
      : t("Không nhập được ảnh. Kiểm tra định dạng và dung lượng (tối đa 24 MB/ảnh)."));
  } catch (error) {
    $('import-description').textContent = error.message;
  } finally {
    pendingImport = [];
    importing = false;
    button.disabled = false;
    $('import-dialog').querySelector('[data-close]').disabled = false;
    $('character-name').disabled = false;
    $('character-scope').disabled = false;
    $('import-image-name').disabled = false;
  }
});

let viewingTrash = false;
function folderOptions() {
  return folders.map(folder =>
    `<option value="${folder.id}">${escapeHtml(folder.name)}</option>`).join('');
}

function setCreateFolder(id = '') {
  $('create-folder').innerHTML = `<option value="" disabled>${t("Chọn thư mục")}</option>` + folderOptions();
  $('create-folder').value = id;
}

function createFolderTemplate() {
  return folders.find(folder => folder.id === $('create-folder').value)?.template;
}

function updateCreateTemplate(preferTemplate) {
  const template = createFolderTemplate();
  $('use-folder-layout').checked = Boolean(template && preferTemplate);
  $('use-folder-layout-field').hidden = !template;
  $('folder-layout-summary').textContent = template
    ? [t("Viền khung"), template.repeatedText?.text ? t("Chữ lặp lại") : ''].filter(Boolean).join(' · ')
    : '';
  paintCreatePreview();
}

function paintCreatePreview() {
  const model = { layout: $('create-layout').value, size: $('create-page-size').value, items: [], panels: [] };
  const template = $('use-folder-layout').checked ? createFolderTemplate() : null;
  if (template?.frameDefaults) {
    for (const field of [...borderKeys, 'radius']) {
      if (template.frameDefaults[field] !== undefined) model[field] = template.frameDefaults[field];
    }
  }
  const { panels, size } = geometry(model);
  model.panels = panels.map((_, index) => ({ fill: layoutSwatches[index % layoutSwatches.length] }));
  const preview = $('create-preview');
  const scale = Math.min(440 / size.width, 460 / size.height);
  preview.width = Math.round(size.width * scale);
  preview.height = Math.round(size.height * scale);
  $('create-preview-size').textContent = `${size.width} × ${size.height} px`;
  drawPage(preview.getContext('2d'), model, () => null, { repeatedText: template?.repeatedText });
}

function selectHomeFolder(id) {
  currentFolder = id || null;
  viewingTrash = false;
  renderHome();
  rememberHomeView();
}

function rememberHomeView() {
  if ($('home').hidden || window.location.hash || document.documentElement.classList.contains('booting')) return;
  const dashboard = { folder: currentFolder, trash: viewingTrash, top: scrollY };
  const saved = history.state?.dashboard;
  if (saved?.folder === dashboard.folder && saved.trash === dashboard.trash && saved.top === dashboard.top) return;
  history.replaceState({ ...history.state, dashboard }, '');
}

function restoreHomeView(fallback = null) {
  const saved = history.state?.dashboard;
  viewingTrash = Boolean(saved?.trash);
  currentFolder = viewingTrash ? null : saved ? saved.folder : fallback;
  return saved?.top ?? 0;
}

history.scrollRestoration = 'manual';

let dashboardScrollTimer;
window.addEventListener('scroll', () => {
  clearTimeout(dashboardScrollTimer);
  dashboardScrollTimer = setTimeout(rememberHomeView, 150);
}, { passive: true });

window.addEventListener('pagehide', () => {
  if (document.documentElement.classList.contains('booting')) return;
  rememberHomeView();
  saveEditorView();
});

const coverCache = new Map();
const coverQueue = [];
let coversLoading = 0;
const coverObserver = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting || !target.isConnected) continue;
    coverObserver.unobserve(target);
    coverQueue.push(target);
  }
  loadVisibleCovers();
}, { rootMargin: '120px' });

function paintCover(target, image) {
  target.width = image.width;
  target.height = image.height;
  target.getContext('2d').drawImage(image, 0, 0);
  target.dataset.coverReady = '';
}

async function loadCover(target) {
  const { coverProject, coverRevision } = target.dataset;
  const key = `${coverProject}:${coverRevision}`;
  if (coverCache.has(key)) {
    paintCover(target, coverCache.get(key));
    return;
  }
  const endpoint = `/api/projects/${coverProject}`;
  const [cover] = await Promise.all([api(`${endpoint}/cover`), loadEditorFonts()]);
  if (!target.isConnected) return;
  const sources = new Map();
  for (const asset of cover.assets) {
    if (isVideoAsset(asset)) continue;
    if (!target.isConnected) return;
    const { ready } = loadAssetImage(asset, 'thumb', `${endpoint}/assets`);
    const image = await ready.catch(() => null);
    if (image) sources.set(asset.id, image);
  }
  if (!target.isConnected) return;
  const image = document.createElement('canvas');
  const { width, height } = pageSize(cover.page);
  const scale = Math.min(270 / width, 192 / height);
  image.width = Math.round(width * scale);
  image.height = Math.round(height * scale);
  drawPage(image.getContext('2d'), cover.page, id => sources.get(id), { repeatedText: cover.repeatedText });
  if (coverCache.size >= 32) coverCache.delete(coverCache.keys().next().value);
  coverCache.set(key, image);
  paintCover(target, image);
}

function loadVisibleCovers() {
  while (coversLoading < 2 && coverQueue.length) {
    const target = coverQueue.shift();
    if (!target.isConnected) continue;
    coversLoading++;
    // Keep the layout preview if the page or image cannot be rendered.
    void loadCover(target).catch(() => {}).finally(() => {
      coversLoading--;
      loadVisibleCovers();
    });
  }
}

function renderHome() {
  coverObserver.disconnect();
  coverQueue.length = 0;
  const active = folders.find(folder => folder.id === currentFolder);
  const folderNames = new Map(folders.map(folder => [folder.id, folder.name]));
  const folderLocation = entry => {
    const name = escapeHtml(folderNames.get(entry.folderId) || t("Không có thư mục"));
    return `${icon('folder', 14)} <span title="${name}">${name}</span>`;
  };
  const workspaceLabel = t("Không gian làm việc");
  const sectionTitle = viewingTrash ? t("Thùng rác") : active?.name || t("Tất cả truyện");
  $('home-path').innerHTML = active || viewingTrash
    ? `<button type="button" data-home-location>${workspaceLabel}</button>${icon('chevronRight', 13)}<span aria-current="page">${escapeHtml(sectionTitle)}</span>`
    : `<span aria-current="page">${icon('layouts', 16)} ${workspaceLabel}</span>`;
  $('home-projects-heading').textContent = sectionTitle;
  $('trash-projects').setAttribute('aria-current', viewingTrash ? 'page' : 'false');
  if (active || viewingTrash) $('all-projects').removeAttribute('aria-current');
  else $('all-projects').setAttribute('aria-current', 'page');
  $('folder-finder').hidden = !canOpenFolder || !active || viewingTrash;
  $('folder-layout').hidden = !active || viewingTrash;
  const comicCounts = new Map();
  for (const entry of libraryProjects) {
    if (!entry.trashed) comicCounts.set(entry.folderId, (comicCounts.get(entry.folderId) || 0) + 1);
  }
  $('folder-list').innerHTML = folders.map(folder => `<button type="button" class="nav-button" data-folder="${folder.id}" aria-keyshortcuts="Shift+F10" title="${escapeHtml(folder.name)}" ${folder.id === currentFolder ? 'aria-current="page"' : ''}>
    ${icon('folder', 16)} <span class="nav-name">${escapeHtml(folder.name)}</span>
    <span class="nav-count">${comicCounts.get(folder.id) || 0}</span></button>`).join('');
  document.querySelector('.home-hero').hidden = viewingTrash;
  document.querySelector('.home-templates').hidden = viewingTrash;
  $('home-list-section').classList.toggle('home-list-leading', viewingTrash);
  const list = $('home-projects');
  const filtered = libraryProjects.filter(entry => viewingTrash ? entry.trashed : !entry.trashed && (!active || entry.folderId === active.id));
  $('home-project-count').textContent = filtered.length === 1 ? t("Một truyện") : t("{0} truyện", filtered.length);
  let lastId;try{lastId=localStorage.getItem('comic-recent-project');}catch{}
  const recent=filtered.find(entry=>entry.id===lastId)||filtered[0];
  $('resume-project').hidden=!recent;$('resume-meta').hidden=!recent;
  $('hero-create').classList.toggle('primary',!recent);$('hero-create').classList.toggle('outlined',Boolean(recent));
  $('home-eyebrow').textContent=recent?(recent.completedPages===recent.pages?t("DỰ ÁN ĐÃ HOÀN TẤT"):t("TIẾP TỤC ĐANG LÀM")):t("KHÔNG GIAN SÁNG TÁC");
  $('home-title').textContent=recent?recent.title:t("Câu chuyện bắt đầu từ đây.");
  $('home-description').textContent=recent?t("Trở lại trang đang vẽ. Ý tưởng của bạn vẫn ở đây."):t("Chọn bố cục, thêm nhân vật và kể câu chuyện theo cách của bạn.");
  if (recent) {
    $('resume-project').dataset.project = recent.id;
    $('resume-meta').innerHTML = `<span>${t("{0} trang", recent.pages)}</span>
      <span>${t("{0}/{1} trang đánh dấu xong", recent.completedPages || 0, recent.pages)}</span>
      <time data-saved-at="${escapeHtml(recent.updatedAt)}" title="${escapeHtml(formatDate(new Date(recent.updatedAt)))}">${t("Lưu {0}", timeAgo(recent.updatedAt))}</time>
      ${active ? '' : `<span class="comic-location">${folderLocation(recent)}</span>`}`;
  }
  if (!filtered.length) {
    list.innerHTML = `<div class="empty-projects"><div><strong>${viewingTrash ? t("Thùng rác đang trống") : active ? t("Thư mục đang trống") : t("Chưa có truyện")}</strong>
      <p>${viewingTrash ? t("Truyện đã xóa sẽ xuất hiện ở đây để khôi phục.") : t("Tạo truyện hoặc chọn một bố cục bên dưới.")}</p></div></div>`;
    return;
  }
  list.innerHTML = filtered.map(entry => {
    const updated = new Date(entry.updatedAt);
    const done = entry.completedPages || 0;
    const date = Number.isNaN(updated.valueOf()) ? '' : formatDate(updated);
    const locationId = `comic-location-${entry.id}`;
    return `<div class="project-card">
      <button type="button" data-project="${entry.id}" class="project-tile" aria-label="${escapeHtml(entry.title)}"${active ? '' : ` aria-describedby="${locationId}"`}>
        <span class="tile-preview"><canvas width="135" height="180" data-preview="${Object.hasOwn(layouts, entry.layout) ? entry.layout : 'classic'}" data-cover-project="${entry.id}" data-cover-revision="${escapeHtml(entry.updatedAt)}" aria-hidden="true"></canvas></span>
        <span class="tile-details">
          <strong title="${escapeHtml(entry.title)}">${escapeHtml(entry.title)}</strong>
          ${active ? '' : `<small class="comic-location" id="${locationId}">${folderLocation(entry)}</small>`}
          <small>${t("{0} trang · {1} trang đánh dấu xong", entry.pages, done)}</small>
          <time data-saved-at="${escapeHtml(entry.updatedAt)}" title="${escapeHtml(date)}">${t("Lưu {0}", timeAgo(entry.updatedAt))}</time>
        </span>
      </button>
      <button type="button" class="project-more icon-button" data-project-menu="${entry.id}" aria-haspopup="menu" aria-label="${t("Thao tác với {0}", escapeHtml(entry.title))}" title="${t("Thao tác truyện")}">⋯</button>
    </div>`;
  }).join('');
  paintLayoutPreviews(list);
  list.querySelectorAll('[data-cover-project]').forEach(cover => coverObserver.observe(cover));
}

async function loadHome(ready) {
  [folders, libraryProjects] = await Promise.all([api('/api/folders'), api('/api/projects'), ready]);
  if (!folders.some(folder => folder.id === currentFolder)) currentFolder = null;
  libraryProjects=normalizeText(libraryProjects);
  folders = normalizeText(folders).sort((a, b) => a.name.localeCompare(b.name));
  renderHome();
  for (const id of ['hero-create', 'new-folder']) $(id).disabled = false;
}

function formMessage(form, message) {
  let node = form.querySelector('[data-form-message]');
  if (!node) {
    node = document.createElement('p');
    node.dataset.formMessage = '';
    node.setAttribute('role', 'alert');
    form.querySelector('.dialog-actions').before(node);
  }
  node.textContent = message;
  node.hidden = !message;
}

const repeatStyleKey = 'comic-last-repeated-text';
const settingsPreviews = new WeakMap();
const repeatCorners = () => ({
  'bottom-right': t("Dưới phải"), 'bottom-left': t("Dưới trái"),
  'top-right': t("Trên phải"), 'top-left': t("Trên trái"), custom: t("Tự đặt")
});

function lastRepeatStyle() {
  try { return JSON.parse(localStorage.getItem(repeatStyleKey)); }
  catch { return null; }
}

function renderProjectSettings(form, model) {
  const folderDefaults = form.id === 'folder-layout-form';
  const repeat = model?.meta?.repeatedText || {};
  const showShared = !folderDefaults && Boolean(repeat.text);
  const current = model === project ? page() : model?.pages[0];
  const defaults = model?.meta?.frameDefaults;
  const layout = {
    ...frameBorder(current || {}, -1), radius: current?.radius ?? 0,
    spacing: spacingOf(current || {}), ...defaults
  };
  form.querySelector('[data-project-settings]').innerHTML = `
    <div class="project-settings-controls">
    <div class="settings-categories" role="group" aria-label="${t("Thiết lập truyện")}">
      <button type="button" data-settings-category="layout" aria-pressed="${!showShared}">${icon('layouts', 16)}${t(folderDefaults ? "Viền khung" : "Bố cục & khung")}</button>
      <button type="button" data-settings-category="shared" aria-pressed="${showShared}">${icon('pages', 16)}${t("Nội dung dùng chung")}</button>
    </div>
    <section class="project-setting" data-settings-section="shared" ${showShared ? '' : 'hidden'}>
      <h3>${t("Chữ lặp lại")}</h3>
      ${input('repeatText', t("Nội dung"), repeat.text || '', 'maxlength="100" placeholder="@hihihi"')}
      <small class="repeat-scope-note">${t("Hiện một lần trên mỗi trang.")}</small>
      ${select('repeatCorner', t("Vị trí"), repeat.corner || 'bottom-right', repeatCorners())}
      <input type="hidden" data-field="repeatX" value="${escapeHtml(repeat.position?.x ?? 1)}">
      <input type="hidden" data-field="repeatY" value="${escapeHtml(repeat.position?.y ?? 1)}">
      <div class="fields font-fields">${select('repeatFont', 'Font', repeat.font || 'hand', fontLabels(repeat.font), true)}
        ${input('repeatSize', t("Cỡ chữ"), repeat.fontSize ?? 32, rangeNumber(10,160))}</div>
      <div class="fields">
        ${input('repeatColor', t("Màu chữ"), repeat.color || '#142025', 'type="color"')}
        <div class="project-setting-row">
          <label><input type="checkbox" data-field="repeatBackground" ${repeat.fill ? 'checked' : ''}> ${t("Nền chữ")}</label>
          <input type="color" data-field="repeatFill" aria-label="${t("Màu nền")}" value="${escapeHtml(repeat.fill || '#fff7dd')}">
        </div>
      </div>
      <button type="button" class="button outlined" data-reuse-repeat ${lastRepeatStyle()?.text ? '' : 'hidden'}>${t("Dùng lại chữ lặp lần trước")}</button>
    </section>
    <section class="project-setting" data-settings-section="layout" ${showShared ? 'hidden' : ''}>
      ${folderDefaults ? '' : `<label><input type="checkbox" data-field="applyFrameDefaults"> ${t("Áp dụng cho tất cả trang trong truyện")}</label>
        ${input('projectSpacing', t("Lề và khe (px)"), layout.spacing, rangeNumber(0,80,.1))}`}
      <div class="fields">${input('frameColor', t("Màu viền"), layout.borderColor, 'type="color"')}
        ${input('frameWidth', t("Độ dày viền (px)"), layout.borderWidth, rangeNumber(0,32,.5))}</div>
      <div class="fields">${select('frameStyle', t("Kiểu viền"), layout.borderStyle, borderLabels())}
        ${input('frameRadius', t("Bo góc (px)"), layout.radius, rangeNumber(0,160))}</div>
    </section>
    </div>
    <figure class="project-settings-preview">
      <figcaption>
        <strong>${t(folderDefaults ? "Xem trước viền khung" : "Xem trước bố cục")}</strong>
        <span data-preview-hint></span>
      </figcaption>
      <div class="project-preview-surface">
        <canvas tabindex="0" aria-label="${t("Xem trước vị trí chữ lặp")}" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"></canvas>
      </div>
    </figure>`;
  setupProjectPreview(form, current);
}

function readProjectSettings(form, sample = false) {
  const get = key => form.querySelector(`[data-field="${key}"]`);
  const value = key => get(key).value;
  const numberInRange = (key, fallback) => {
    const control = get(key);
    const number = control.valueAsNumber;
    return clamp(Number.isFinite(number) ? number : fallback, Number(control.min), Number(control.max));
  };
  const text = value('repeatText').trim().normalize('NFC');
  const corner = value('repeatCorner');
  const position = corner === 'custom' ? {
    x: Number(value('repeatX')) || 0,
    y: Number(value('repeatY')) || 0
  } : null;
  return {
    repeatedText: text || sample ? {
      text: text || '@hihihi', corner, font: value('repeatFont'),
      fontSize: numberInRange('repeatSize', 32), color: value('repeatColor'),
      fill: get('repeatBackground').checked ? value('repeatFill') : null,
      ...(position ? { position } : {})
    } : null,
    frameDefaults: (!get('applyFrameDefaults') || get('applyFrameDefaults').checked) ? {
      borderColor: value('frameColor'), borderWidth: numberInRange('frameWidth', 4),
      borderStyle: value('frameStyle'), radius: numberInRange('frameRadius', 0),
      ...(get('projectSpacing') ? { spacing: numberInRange('projectSpacing', 24) } : {})
    } : null
  };
}

function setupProjectPreview(form, source) {
  const paper = form.querySelector('.project-settings-preview canvas');
  const drawing = paper.getContext('2d');
  const get = key => form.querySelector(`[data-field="${key}"]`);
  let scene, drag;

  function render() {
    const { repeatedText, frameDefaults } = readProjectSettings(form, true);
    const shared = form.querySelector('[data-settings-category="shared"]').getAttribute('aria-pressed') === 'true';
    const hasText = Boolean(get('repeatText').value.trim());
    form.querySelector('[data-preview-hint]').textContent = shared
      ? t("Kéo chữ để đặt vị trí. Dùng phím mũi tên để chỉnh nhẹ.")
      : form.id === 'folder-layout-form' ? '' : t("Xem trước lề trang, khe giữa khung và viền.");
    paper.toggleAttribute('data-preview-draggable', shared);
    paper.tabIndex = shared ? 0 : -1;
    const model = { layout: 'classic', ...source, items: [], panels: structuredClone(source?.panels || []) };
    delete model.hideRepeatedText;
    if (frameDefaults) applyFrameDefaults(model, frameDefaults);
    const { size, panels } = geometry(model);
    model.panels = panels.map((_, index) => ({ ...model.panels[index], fill: model.panels[index]?.fill ||
      ['#e7f3f3', '#eef0f8', '#f4edf4'][index % 3] }));
    const scale = Math.min(420 / size.width, 510 / size.height);
    const width = Math.round(size.width * scale), height = Math.round(size.height * scale);
    if (paper.width !== width || paper.height !== height) {
      paper.width = width;
      paper.height = height;
    }
    drawPage(drawing, model, () => null, { repeatedText: shared || hasText ? repeatedText : null });
    const bounds = repeatedTextBounds(drawing, repeatedText, { w: size.width, h: size.height });
    if (shared) {
      drawing.save();
      drawing.scale(paper.width / size.width, paper.height / size.height);
      drawing.strokeStyle = '#24888e';
      drawing.lineWidth = 1 / scale;
      drawing.setLineDash([3 / scale, 2 / scale]);
      drawing.strokeRect(bounds.x - 1, bounds.y - 1, bounds.w + 2, bounds.h + 2);
      drawing.restore();
    }
    scene = { size, bounds, shared };
  }

  function point(event) {
    const rect = paper.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * scene.size.width / rect.width,
      y: (event.clientY - rect.top) * scene.size.height / rect.height
    };
  }

  function move(x, y, bounds) {
    get('repeatCorner').value = 'custom';
    get('repeatX').value = clamp(x, bounds.minU, bounds.maxU).toFixed(4);
    get('repeatY').value = clamp(y, bounds.minV, bounds.maxV).toFixed(4);
    render();
  }

  function dragTo(position) {
    const { left, top, travelX, travelY } = drag.bounds;
    move(travelX ? (position.x - drag.dx - left) / travelX : 0,
      travelY ? (position.y - drag.dy - top) / travelY : 0, drag.bounds);
  }

  paper.addEventListener('pointerdown', event => {
    if (!scene.shared || event.button !== 0 || drag) return;
    const at = point(event);
    const bounds = scene.bounds;
    const hit = includesPoint(bounds, at.x, at.y);
    drag = { id: event.pointerId, bounds, dx: hit ? at.x - bounds.x : bounds.w / 2,
      dy: hit ? at.y - bounds.y : bounds.h / 2 };
    paper.focus({ preventScroll: true });
    paper.setPointerCapture(event.pointerId);
    if (!hit) dragTo(at);
  });
  paper.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) dragTo(point(event));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    paper.addEventListener(type, event => { if (drag?.id === event.pointerId) drag = null; });
  }
  paper.addEventListener('keydown', event => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!scene.shared || !delta) return;
    event.preventDefault();
    const bounds = scene.bounds;
    const step = event.shiftKey ? .1 : .02;
    move(bounds.u + delta[0] * step, bounds.v + delta[1] * step, bounds);
  });
  settingsPreviews.set(form, render);
  render();
}

function applyFrameDefaults(model, defaults) {
  const spacing = defaults.spacing === undefined ? undefined : adjustedSpacing(model, defaults.spacing);
  const before = spacing === undefined ? null : geometry(model).panels;
  Object.assign(model, defaults);
  if (spacing !== undefined) model.spacing = spacing;
  if (before) resizePanelBackgrounds(model, before);
  for (const panel of model.panels || []) {
    if (!panel) continue;
    for (const key of [...borderKeys, 'radius']) delete panel[key];
  }
}

function rememberRepeatStyle(style) {
  if (style) {
    try { localStorage.setItem(repeatStyleKey, JSON.stringify(style)); } catch {}
  }
}

for (const id of ['rename-form', 'folder-layout-form']) {
  const form = $(id);
  for (const type of ['input', 'change']) {
    form.addEventListener(type, event => {
      const target = event.target;
      if (target.closest('[data-settings-section="layout"]') && target.dataset.field && target.dataset.field !== 'applyFrameDefaults') {
        const applyDefaults = form.querySelector('[data-field="applyFrameDefaults"]');
        if (applyDefaults) applyDefaults.checked = true;
      }
      if (target.matches('[data-field]')) settingsPreviews.get(form)?.();
    });
  }
  form.addEventListener('click', event => {
    const category = event.target.closest('[data-settings-category]')?.dataset.settingsCategory;
    if (category) {
      for (const button of form.querySelectorAll('[data-settings-category]')) {
        button.setAttribute('aria-pressed', button.dataset.settingsCategory === category);
      }
      for (const section of form.querySelectorAll('[data-settings-section]')) section.hidden = section.dataset.settingsSection !== category;
      settingsPreviews.get(form)?.();
      return;
    }
    if (!event.target.closest('[data-reuse-repeat]')) return;
    const repeat = lastRepeatStyle();
    if (!repeat?.text) return;
    for (const [field, key] of Object.entries({
      repeatText: 'text', repeatCorner: 'corner', repeatFont: 'font',
      repeatSize: 'fontSize', repeatColor: 'color', repeatFill: 'fill'
    })) {
      if (repeat[key] != null) form.querySelector(`[data-field="${field}"]`).value = repeat[key];
    }
    form.querySelector('[data-field=repeatX]').value = repeat.position?.x ?? 1;
    form.querySelector('[data-field=repeatY]').value = repeat.position?.y ?? 1;
    form.querySelector('[data-field=repeatBackground]').checked = Boolean(repeat.fill);
    settingsPreviews.get(form)?.();
  });
}

function showCreate(layout) {
  if (viewingTrash || switching) return;
  $('create-title').value = '';
  setCreateFolder(currentFolder || '');
  $('create-layout').innerHTML = Object.entries(layouts).map(([key, item]) =>
    `<option value="${key}">${item.name}</option>`).join('');
  $('create-layout').value = layout || 'classic';
  $('create-page-size').innerHTML = pageSizeOptions();
  $('create-page-size').value = 'classic';
  $('create-chapter').value = '';
  updateCreateTemplate(layout === undefined);
  formMessage($('create-form'), '');
  $('create-dialog').showModal();
  $('create-title').focus();
  void loadEditorFonts().then(() => { if ($('create-dialog').open) paintCreatePreview(); });
}

function showFolder(renameId = null) {
  if (switching) return;
  const folder = folders.find(entry => entry.id === renameId);
  $('folder-form').dataset.rename = folder?.id || '';
  $('folder-name').value = folder?.name || '';
  $('folder-dialog-heading').textContent = folder ? t("Đổi tên thư mục") : t("Tạo thư mục");
  $('folder-submit').textContent = folder ? t("Lưu tên") : t("Tạo thư mục");
  formMessage($('folder-form'), '');
  $('folder-dialog').showModal();
  $('folder-name').focus();
  if (folder) $('folder-name').select();
}

async function dialogTask(dialog, task) {
  if (switching) return;
  switching = true;
  const controls = dialog.querySelectorAll('button, input, select');
  controls.forEach(control => { control.disabled = true; });
  try {
    await task();
    dialog.close();
  } catch (error) {
    formMessage(dialog.querySelector('form'), error.message);
  } finally {
    controls.forEach(control => { control.disabled = false; });
    switching = false;
  }
}

async function openFromHome(id, navigate = true) {
  if (switching) return;
  switching = true;
  try {
    const [next] = await Promise.all([api(`/api/projects/${id}`), loadEditorFonts()]);
    openProject(next, navigate);
  } catch (error) {
    toast(error.message);
  } finally {
    switching = false;
  }
}

async function returnHome() {
  if (switching || importing || exporting) return;
  switching = true;
  try {
    await flushSave();
    saveEditorView();
    currentFolder = project?.folderId || null;
    viewingTrash = false;
    await loadHome();
    $('editor').hidden = true;
    pauseVideos();
    pro?.paint();
    $('home').hidden = false;
    if (window.location.hash) window.history.pushState(null, '', window.location.pathname + window.location.search);
    $('home-projects-heading').scrollIntoView({ block: 'nearest' });
    rememberHomeView();
  } catch (error) {
    toast(error.message);
  } finally {
    switching = false;
  }
}

// Browser history is navigation too: never add a new entry while handling Back/Forward.
let navigationVersion = 0;
window.addEventListener('popstate', async () => {
  const version = ++navigationVersion;
  while (switching || importing || exporting || document.documentElement.classList.contains('booting')) {
    await new Promise(resolve => setTimeout(resolve, 30));
    if (version !== navigationVersion) return;
  }
  if (version !== navigationVersion) return;
  switching = true;
  try {
    await flushSave();
    if (version !== navigationVersion) return;
    const id = /^#truyen\/([^/]+)$/.exec(window.location.hash)?.[1];
    if (id) {
      const [next] = await Promise.all([api(`/api/projects/${id}`), loadEditorFonts()]);
      if (version !== navigationVersion) return;
      openProject(next, false);
    } else {
      saveEditorView();
      const top = restoreHomeView(project?.folderId || null);
      await loadHome();
      if (version !== navigationVersion) return;
      $('editor').hidden = true;
      pauseVideos();
      pro?.paint();
      $('home').hidden = false;
      window.scrollTo(0, top);
    }
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  } catch (error) {
    // Keep the visible document and its URL together if saving/loading fails.
    if (version === navigationVersion) window.history.replaceState(null, '',
      !$('editor').hidden && project ? `#truyen/${project.id}` : window.location.pathname + window.location.search);
    toast(error.message);
  } finally {
    switching = false;
  }
});

$('show-home').addEventListener('click', returnHome);
$('hero-create').addEventListener('click', () => showCreate());
$('new-folder').addEventListener('click', () => showFolder());
$('create-new-folder').addEventListener('click', () => showFolder());
$('create-folder').addEventListener('change', () => updateCreateTemplate(true));
for (const id of ['create-layout', 'create-page-size', 'use-folder-layout']) {
  $(id).addEventListener('change', paintCreatePreview);
}
$('all-projects').addEventListener('click', () => selectHomeFolder(null));
$('home-path').addEventListener('click', event => {
  const button = event.target.closest('[data-home-location]');
  if (button) selectHomeFolder(null);
});
$('folder-list').addEventListener('click', event => {
  const id = event.target.closest('[data-folder]')?.dataset.folder;
  if (id) selectHomeFolder(id);
});
$('home-projects').addEventListener('click', (event) => {
  const id = event.target.closest('[data-project]')?.dataset.project;
  if (id && viewingTrash) showProjectManagement(id, 'restore');
  else if (id) void openFromHome(id);
});
$('home-layouts').addEventListener('click', (event) => {
  const layout = event.target.closest('[data-home-layout]')?.dataset.homeLayout;
  if (layout) showCreate(layout);
});

$('create-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const title = $('create-title').value.trim().normalize('NFC');
  if (!title) return;
  const folderId = $('create-folder').value;
  if (!folderId) return;
  const layout = $('create-layout').value;
  const size = $('create-page-size').value;
  const useFolderLayout = !$('use-folder-layout-field').hidden && $('use-folder-layout').checked;
  const chapter = $('create-chapter').value.trim().normalize('NFC');
  void dialogTask($('create-dialog'), async () => {
    openProject(await api('/api/projects', { method: 'POST', json: { title, folderId, layout, size, chapter, useFolderLayout } }));
  });
});

$('folder-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('folder-name').value.trim().normalize('NFC');
  if (!name) return;
  let newFolderId;
  await dialogTask($('folder-dialog'), async () => {
    const renameId = $('folder-form').dataset.rename;
    if (renameId) {
      const renamed = await api(`/api/folders/${renameId}`, { method: 'PATCH', json: { name } });
      folders = folders.map(folder => folder.id === renamed.id ? renamed : folder).sort((a, b) => a.name.localeCompare(b.name));
      renderHome();
      toast(t("Đã đổi tên thư mục."));
      return;
    }
    const folder = await api('/api/folders', { method: 'POST', json: { name } });
    folders.push(folder);
    folders.sort((a, b) => a.name.localeCompare(b.name));
    if ($('create-dialog').open) {
      setCreateFolder(folder.id);
      updateCreateTemplate(true);
      renderHome();
    } else {
      selectHomeFolder(folder.id);
    }
    newFolderId = folder.id;
  });
  if (newFolderId) showFolderLayout(newFolderId, true);
});

$('delete-folder-form').addEventListener('submit', event => {
  event.preventDefault();
  const id = event.currentTarget.dataset.folder;
  void dialogTask($('delete-folder-dialog'), async () => {
    await api(`/api/folders/${id}`, { method: 'DELETE' });
    folders = folders.filter(folder => folder.id !== id);
    if (currentFolder === id) currentFolder = null;
    renderHome();
    toast(t("Đã xóa thư mục."));
  });
});

$('folder-finder').addEventListener('click', async () => {
  if (!currentFolder) return;
  try { await api(`/api/folders/${currentFolder}/finder`, { method: 'POST' }); }
  catch (error) { toast(error.message); }
});

function showFolderLayout(id, newFolder = false) {
  const folder = folders.find(entry => entry.id === id);
  if (!folder || switching) return;
  const form = $('folder-layout-form');
  const template = folder.template;
  form.dataset.folder = id;
  $('folder-layout-description').textContent = t("Truyện mới trong “{0}” có thể dùng viền khung và chữ lặp này.", folder.name);
  $('remove-folder-template').hidden = !template;
  $('skip-folder-template').hidden = !newFolder;
  renderProjectSettings(form, { meta: template, pages: [] });
  formMessage(form, '');
  $('folder-layout-dialog').showModal();
}

function saveFolderLayout(template) {
  const id = $('folder-layout-form').dataset.folder;
  void dialogTask($('folder-layout-dialog'), async () => {
    const updated = await api(`/api/folders/${id}/layout`, { method: 'PUT', json: template });
    folders = folders.map(folder => folder.id === id ? normalizeText(updated) : folder);
    if ($('create-dialog').open && $('create-folder').value === id) updateCreateTemplate(true);
    toast(template ? t("Đã lưu thiết lập thư mục.") : t("Đã bỏ thiết lập thư mục."));
  });
}

$('folder-layout').addEventListener('click', () => showFolderLayout(currentFolder));
$('folder-layout-form').addEventListener('submit', event => {
  event.preventDefault();
  saveFolderLayout(readProjectSettings(event.currentTarget));
});
$('remove-folder-template').addEventListener('click', () => saveFolderLayout(null));

let settingsTarget = null;

function showProjectSettings(model, fromDashboard = false) {
  settingsTarget = { model, fromDashboard };
  $('project-finder').hidden = !canOpenFolder;
  $('rename-title').value = model.title;
  renderProjectSettings($('rename-form'), model);
  formMessage($('rename-form'), '');
  $('projects-dialog').showModal();
  $('rename-title').focus();
}

$('projects-button').addEventListener('click', () => {
  if (project && !switching && !importing && !exporting) showProjectSettings(project);
});

$('project-finder').addEventListener('click', async () => {
  if (!settingsTarget) return;
  try { await api(`/api/projects/${settingsTarget.model.id}/finder`, { method: 'POST' }); }
  catch (error) { formMessage($('rename-form'), error.message); }
});

$('rename-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!settingsTarget || switching) return;
  const { model, fromDashboard } = settingsTarget;
  const title = $('rename-title').value.trim().normalize('NFC');
  if (!title) return;
  const { repeatedText, frameDefaults } = readProjectSettings(event.currentTarget);
  const update = target => {
    target.title = title;
    target.meta ??= {};
    if (repeatedText) target.meta.repeatedText = repeatedText;
    else delete target.meta.repeatedText;
    if (frameDefaults) {
      target.meta.frameDefaults = frameDefaults;
      target.pages.forEach(entry => applyFrameDefaults(entry, frameDefaults));
    }
  };
  const changed = title !== model.title || frameDefaults ||
    JSON.stringify(repeatedText) !== JSON.stringify(model.meta?.repeatedText ?? null);
  if (changed && fromDashboard) {
    void dialogTask($('projects-dialog'), async () => {
      const next = structuredClone(model);
      update(next);
      await api(`/api/projects/${next.id}`, { method: 'PUT', json: next });
      rememberRepeatStyle(repeatedText);
      await loadHome();
    });
    return;
  }
  if (changed) change(() => update(model));
  rememberRepeatStyle(repeatedText);
  $('projects-dialog').close();
});

let exportParent = '';

function setExportDestination(label, path) {
  $('export-destination').hidden = !path;
  $('export-destination-label').textContent = t(label);
  $('export-path').textContent = path;
}

function exportRangeHasVideo(indexes) {
  const videos = new Set(project.assets.filter(isVideoAsset).map(asset => asset.id));
  return videos.size > 0 && indexes.some(index => project.pages[index].items
    .some(item => !item.hidden && videos.has(item.asset)));
}

function updateVideoExportOption(available) {
  const format = $('export-format');
  for (const [value, label] of [['mp4', "MP4 từng trang"], ['mp4-joined', "Ghép thành một MP4"]]) {
    const option = format.querySelector(`[value="${value}"]`);
    if (available && !option) format.add(new Option(t(label), value));
    else if (available) option.textContent = t(label);
    else if (option) {
      if (format.value === value) format.value = 'png';
      option.remove();
    }
  }
}

const printPresets = { a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4] };
const printInputs = [...$('export-print').querySelectorAll('input, select')];

function updatePrintOptions() {
  const pdf = $('export-format').value === 'pdf';
  const paper = $('print-paper').value;
  const settings = pdf && paper !== 'screen';
  const fill = $('print-placement').value === 'fill';
  $('export-print').hidden = !pdf;
  $('print-settings').hidden = !settings;
  $('print-custom').hidden = paper !== 'custom';
  $('print-safe-field').hidden = fill;
  $('print-hint').textContent = t(fill
    ? "Trang phủ đến mép lề tràn. Nội dung ở mép có thể bị xén."
    : "Nội dung nằm trong vùng an toàn. Lề tràn để trắng.");
  for (const input of printInputs) input.disabled = exporting || Boolean(input.closest('[hidden]'));
}

function printSettings() {
  const paper = $('print-paper').value;
  if (paper === 'screen') return undefined;
  const [width, height] = printPresets[paper] || [$('print-width').valueAsNumber, $('print-height').valueAsNumber];
  const bleed = $('print-bleed').valueAsNumber;
  const fill = $('print-placement').value === 'fill';
  const safe = fill ? 0 : $('print-safe').valueAsNumber;
  if (![width, height, bleed, safe].every(Number.isFinite) || safe * 2 >= Math.min(width, height)
    || width < 30 || height < 30 || width > 1000 || height > 1000 || bleed < 0 || bleed > 20 || safe < 0 || safe > 40) {
    throw Error(t("Kiểm tra kích thước giấy và lề in."));
  }
  return { width, height, bleed, safe, fill, followOrientation: paper !== 'custom' };
}

function updateExportInfo() {
  if (!project || exporting) return;
  clearExportResult();
  $('export-video-hint').hidden = true;
  $('export-submit-label').textContent = t("Xuất ngay");
  try {
    const range = $('export-pages').value;
    const indexes = selectedPageIndexes(range, project.pages.length);
    const scale = Number($('export-scale').value);
    const hasVideo = exportRangeHasVideo(indexes);
    updateVideoExportOption(hasVideo);
    const format = $('export-format').value;
    const videoExport = format.startsWith('mp4');
    $('export-video-hint').hidden = !hasVideo;
    $('export-video-hint').textContent = t(format === 'mp4-joined'
      ? "Ghép theo thứ tự trang, dùng khổ của trang đầu. Cần FFmpeg. Giữ thẻ này mở khi xuất."
      : videoExport ? "Giữ tiếng gốc của các clip đang bật tiếng. Giữ thẻ này mở khi xuất."
        : "Bản xuất tĩnh dùng khung hình tại điểm bắt đầu của clip.");
    const dimensions = new Set((format === 'mp4-joined' ? indexes.slice(0, 1) : indexes).map(index => {
      const size = pageSize(project.pages[index]);
      return `${size.width * scale} × ${size.height * scale}`;
    }));
    const summary = dimensions.size === 1 ? `${[...dimensions][0]} px` : t("Mỗi trang giữ kích thước riêng");
    $('export-info').textContent = !range.trim() ? t("Tất cả trang ({0}) · {1}", indexes.length, summary)
      : indexes.length === 1 ? t("1 trang · {0}", summary) : t("{0} trang · {1}", indexes.length, summary);
  } catch (error) {
    updateVideoExportOption(false);
    $('export-info').textContent = error.message;
  }
  updatePrintOptions();
}
$('export-pages').addEventListener('input', updateExportInfo);
$('export-scale').addEventListener('change', updateExportInfo);
$('export-format').addEventListener('change', updateExportInfo);
$('export-print').addEventListener('change', updatePrintOptions);

function clearExportResult() {
  setExportDestination("Lưu trong", exportParent);
  for (const id of ['export-finder', 'export-toast']) $(id).hidden = true;
}

function showExport() {
  if (!project || exporting) return;
  exportParent = '';
  $('export-pages').value = '';
  updateExportInfo();
  $('export-progress').hidden = true;
  const dialog = $('export-dialog');
  dialog.showModal();
  const endpoint = projectApi();
  void api(endpoint + '/exports').then(result => {
    if (!dialog.open || projectApi() !== endpoint) return;
    exportParent = result.folder;
    if ($('export-destination').hidden) setExportDestination("Lưu trong", exportParent);
  }).catch(() => {});
}

function png(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error(t("Không thể tạo ảnh PNG.")));
    }, 'image/png');
  });
}

function videoExportType() {
  const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return types.find(type => globalThis.MediaRecorder?.isTypeSupported(type) && HTMLCanvasElement.prototype.captureStream);
}

async function recordPageVideo(canvas, drawFrame, clips, duration, mimeType, audio) {
  if (document.hidden) throw Error(t("Giữ thẻ Comic Studio mở để xuất MP4."));
  if (!Number.isFinite(duration) || duration <= 0) throw Error(t("Không đọc được thời lượng video."));
  const stream = canvas.captureStream(30);
  const destination = audio.createMediaStreamDestination();
  const mix = audio.createGain();
  const audible = clips.filter(clip => !clip.muted);
  mix.gain.value = 1 / Math.max(1, audible.length);
  mix.connect(destination);
  for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
  const sources = [];
  let recorder;
  let frame;
  let timeout;
  let visibilityChanged;
  const tracks = stream.getTracks();
  let bytes = 0;
  try {
    for (const { video } of audible) {
      sources.push(audio.createMediaElementSource(video));
      sources.at(-1).connect(mix);
      video.muted = false;
    }
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 160_000 });
    return await new Promise((resolve, reject) => {
      const chunks = [];
      recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        bytes += data.size;
        if (bytes > videoLimit) reject(Error(t("Video xuất vượt 100 MB. Hãy dùng đoạn video ngắn hơn.")));
        else chunks.push(data);
      };
      recorder.onerror = () => reject(Error(t("Không thể ghi video trang.")));
      recorder.onstop = () => chunks.length ? resolve(new Blob(chunks, { type: recorder.mimeType }))
        : reject(Error(t("Không thể ghi video trang.")));
      visibilityChanged = () => {
        if (document.hidden) reject(Error(t("Giữ thẻ Comic Studio mở để xuất MP4.")));
      };
      document.addEventListener('visibilitychange', visibilityChanged);
      timeout = setTimeout(() => reject(Error(t("Video xuất bị gián đoạn."))), (duration + 15) * 1000);
      drawFrame();
      recorder.start(1000);
      for (const { video } of clips) {
        video.loop = false;
        void video.play().catch(reject);
      }
      const start = performance.now();
      let paintedAt = start;
      const paint = now => {
        try {
          for (const { video, end } of clips) {
            if (!video.paused && video.currentTime >= end) video.pause();
          }
          if (now - paintedAt >= 32) {
            drawFrame();
            paintedAt = now;
          }
          const done = now - start >= duration * 1000;
          if (done) recorder.stop();
          else frame = requestAnimationFrame(paint);
        } catch (error) {
          reject(error);
        }
      };
      frame = requestAnimationFrame(paint);
    });
  } finally {
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
    document.removeEventListener('visibilitychange', visibilityChanged);
    if (recorder?.state === 'recording') recorder.stop();
    for (const track of tracks) track.stop();
    for (const source of sources) source.disconnect();
    mix.disconnect();
    for (const { video } of clips) video.pause();
  }
}

async function exportPages() {
  if (exporting || !project) return;
  exporting = true;
  const close = $('export-dialog').querySelector('[data-close]');
  const progress = $('export-progress');
  const controls = [close, $('export-confirm'), $('export-pages'), $('export-scale'), $('export-format')];
  const path = projectApi() + '/exports';
  let jobPath;
  let completed = false;
  let audio;
  controls.forEach(control => { control.disabled = true; });
  clearExportResult();
  updatePrintOptions();
  $('export-submit-label').textContent = t("Đang xuất…");
  try {
    const indexes=selectedPageIndexes($('export-pages').value,project.pages.length);
    updateVideoExportOption(exportRangeHasVideo(indexes));
    const scale=Number($('export-scale').value),format=$('export-format').value;
    const videoExport = format.startsWith('mp4');
    const joined = format === 'mp4-joined';
    const print = format === 'pdf' ? printSettings() : undefined;
    const mimeType = videoExport ? videoExportType() : null;
    if (videoExport) {
      if (!mimeType || !globalThis.AudioContext) throw Error(t("Trình duyệt này không hỗ trợ ghi video từ trang."));
      if (document.hidden) throw Error(t("Giữ thẻ Comic Studio mở để xuất MP4."));
      audio = new AudioContext();
      let timeout;
      try {
        const unavailable = new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error(t("Trình duyệt chưa cho phép ghi âm thanh. Bấm Xuất ngay để thử lại."))), 5000);
        });
        await Promise.race([audio.resume(), unavailable]);
      } finally {
        clearTimeout(timeout);
      }
    }
    await flushSave();
    const pages = structuredClone(indexes.map(i=>project.pages[i]));
    const repeatedText = structuredClone(project.meta?.repeatedText);
    const documents=[];let documentBytes=0;
    const count = pages.length;
    const sourceAssets = new Map(project.assets.map(asset => [asset.id, asset]));
    await document.fonts.ready;
    const { token } = await api(path, { method: 'POST', json: { count, format, transcode: mimeType?.startsWith('video/webm') } });
    jobPath = `${path}/${token}`;
    const output = document.createElement('canvas');
    const outputCtx = output.getContext('2d');
    const artwork = joined ? document.createElement('canvas') : output;
    const artworkCtx = joined ? artwork.getContext('2d') : outputCtx;
    if (joined) {
      const size = pageSize(pages[0]);
      output.width = size.width * scale;
      output.height = size.height * scale;
    }
    progress.max = count;
    progress.value = 0;
    progress.hidden = false;
    for (const [index, entry] of pages.entries()) {
      const size = pageSize(entry);
      const width = size.width * scale, height = size.height * scale;
      if (artwork.width !== width || artwork.height !== height) {
        artwork.width = width;
        artwork.height = height;
      }
      $('export-info').textContent = t("Đang xuất trang {0} / {1}…", index + 1, count);
      const originals = new Map();
      const clips = new Map();
      try {
        for (const item of entry.items) {
          if (item.type !== 'image' || item.hidden) continue;
          const asset = sourceAssets.get(item.asset);
          if (!asset) throw Error(t("Trang bị thiếu ảnh nguồn."));
          if (isVideoAsset(asset)) {
            const { image: video, ready } = loadAssetImage(asset);
            const clip = { video, muted: Boolean(item.videoMuted) };
            clips.set(item.id, clip);
            await ready;
            if (!Number.isFinite(video.duration) || video.duration <= 0) throw Error(t("Không đọc được thời lượng video."));
            Object.assign(clip, videoClipRange(item, video.duration));
            await seekVideo(video, clip.start);
          } else if (!originals.has(asset.id)) {
            const image = loadAssetImage(asset);
            originals.set(asset.id, image);
            await image.ready;
          }
        }
        const drawFrame = () => {
          drawPage(artworkCtx, entry, (id, item) => clips.get(item.id)?.video || originals.get(id)?.image, { repeatedText });
          if (!joined) return;
          const fit = Math.min(output.width / artwork.width, output.height / artwork.height);
          const w = artwork.width * fit, h = artwork.height * fit;
          outputCtx.fillStyle = '#ffffff';
          outputCtx.fillRect(0, 0, output.width, output.height);
          outputCtx.drawImage(artwork, (output.width - w) / 2, (output.height - h) / 2, w, h);
        };
        if (videoExport) {
          const segments = [...clips.values()];
          const duration = entry.videoDuration || (segments.length ? Math.max(...segments.map(clip => clip.end - clip.start)) : 2);
          const blob = await recordPageVideo(output, drawFrame, segments, duration, mimeType, audio);
          await api(`${jobPath}/${index + 1}`, { method: 'PUT', body: blob });
        } else {
          drawFrame();
        }
      } finally {
        for (const { image } of originals.values()) releaseMedia(image);
        for (const { video } of clips.values()) releaseMedia(video);
      }
      if (videoExport) {
        progress.value = index + 1;
        continue;
      }
      const blob=await png(output);
      await api(`${jobPath}/${index + 1}`, { method: 'PUT', body: blob });
      if(format!=='png'){const source=format==='pdf'?await new Promise(resolve=>output.toBlob(resolve,'image/jpeg',.94)):blob;if(!source)throw Error(t("Không tạo được ảnh xuất."));const data=new Uint8Array(await source.arrayBuffer());documentBytes+=data.length;if(documentBytes>200*1024*1024)throw Error(t("Tài liệu quá lớn. Chia nhỏ phạm vi trang hoặc giảm độ phân giải."));documents.push({name:`trang-${String(index+1).padStart(3,'0')}.png`,data,width:output.width,height:output.height});}
      progress.value = index + 1;
    }
    if(format==='pdf'||format==='cbz')await api(`${jobPath}/document/truyen.${format}`,{method:'PUT',body:format==='pdf'?rasterPdf(documents, print):zipStore(documents)});
    const result = await api(jobPath, { method: 'POST' });
    jobPath = null;
    completed = true;
    const documentSuffix = format === 'png' ? '' : t(" và tệp {0}", format.toUpperCase());
    const message = joined ? t("Đã ghép {0} trang thành một MP4.", result.count)
      : videoExport ? t("Đã xuất {0} tệp MP4.", result.count)
      : result.count === 1 ? t("Đã xuất 1 trang PNG{0}.", documentSuffix) : t("Đã xuất {0} trang PNG{1}.", result.count, documentSuffix);
    $('export-info').textContent = '';
    setExportDestination("Đã xuất vào", result.folder);
    $('export-finder').hidden = !canOpenFolder || !result.finder;
    toast(message, $('export-toast'));
  } catch (error) {
    if (jobPath) await api(jobPath, { method: 'DELETE' }).catch(() => {});
    $('export-info').textContent = error.message;
  } finally {
    if (audio) void audio.close().catch(() => {});
    progress.hidden = true;
    $('export-submit-label').textContent = t(completed ? "Xuất lại" : "Xuất ngay");
    controls.forEach(control => { control.disabled = false; });
    exporting = false;
    updatePrintOptions();
    trimImageCache();
  }
}

$('export').addEventListener('click', showExport);
$('export-form').addEventListener('submit', event => {
  event.preventDefault();
  void exportPages();
});
$('export-finder').addEventListener('click', async () => {
  try {
    await api(projectApi() + '/exports/finder', { method: 'POST' });
  } catch (error) {
    $('export-info').textContent = error.message;
  }
});

for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => $(button.dataset.close).close());
}

$('import-dialog').addEventListener('cancel', (event) => { if (importing) event.preventDefault(); });
$('export-dialog').addEventListener('cancel', (event) => { if (exporting) event.preventDefault(); });
for (const id of ['create-dialog', 'folder-dialog', 'delete-folder-dialog', 'folder-layout-dialog']) {
  $(id).addEventListener('cancel', event => { if (switching) event.preventDefault(); });
}

function normalizeText(value) {
  if(typeof value==='string')return value.normalize('NFC');
  if(Array.isArray(value))return value.map(normalizeText);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,normalizeText(v)]));
  return value;
}

function prepareForLiveReload() {
  const busy = () => importing || exporting || switching || Boolean(pointer) || Boolean(pageDrag) || Boolean(pendingFit) || pro?.busy() ||
    Boolean(document.querySelector('dialog[open]')) ||
    Boolean(document.activeElement?.matches('input[data-edited], textarea[data-edited], [contenteditable="true"]'));

  window.addEventListener('comic-dev-reload', ({ detail }) => {
    detail.busy = Boolean(busy());
    detail.prepare = async () => {
      await flushSave();
      return savedRevision === revision;
    };
  });
}

const uiFontReady = document.fonts.load('16px "Patrick Hand"').catch(() => {});
let editorFontsReady;
function loadEditorFonts() {
  return editorFontsReady ??= Promise.allSettled([
    uiFontReady,
    ...['Roboto', 'Be Vietnam Pro', 'Nunito', 'Patrick Hand SC'].map(name => document.fonts.load(`24px "${name}"`))
  ]);
}

async function init() {
  const runtimeReady = api('/api/runtime').then(runtime => {
    canOpenFolder = Boolean(runtime.canOpenFolder);
    if (runtime.liveReload) prepareForLiveReload();
  }).catch(() => {});
  const id = /^#truyen\/([^/]+)$/.exec(window.location.hash)?.[1];
  try {
    if (id) {
      const [next] = await Promise.all([api(`/api/projects/${id}`).catch(() => null), runtimeReady, loadEditorFonts()]);
      if (next) {
        initPresets();
        openProject(next, false);
        cancelAnimationFrame(drawFrame);
        draw();
        return;
      }
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    const top = restoreHomeView();
    await loadHome(Promise.all([runtimeReady, uiFontReady]));
    initPresets();
    if (top) await new Promise(resolve => requestAnimationFrame(resolve));
    window.scrollTo(0, top);
  } catch (error) {
    $('home-projects').innerHTML = `<p class="muted">${t("{0} Hãy kiểm tra Comic Studio đang chạy rồi tải lại trang.", escapeHtml(error.message))}</p>`;
  } finally {
    document.documentElement.classList.remove('booting');
    $('boot-screen').remove();
    requestAnimationFrame(() => { void loadEditorFonts(); });
  }
}

void init();

const contextMenu = $('context-menu');
let menuPoint = null;
let contextReturnFocus = null;

function closeContextMenu(restoreFocus = false) {
  contextMenu.hidden = true;
  if (restoreFocus && contextReturnFocus?.isConnected) contextReturnFocus.focus({ preventScroll: true });
}

const quickActions = {
  ...inspectorActions,
  editText: () => pro?.editText(),
  toggleGroupLock: () => pro?.command('lock-group'),
  ungroupSelection: () => pro?.command('ungroup'),
  copySelection: () => pro?.command('copy'),
  pasteSelection: () => pro?.command('paste'),
  frameManager: () => pro?.command('frames'),
  customSplit: () => pro?.command('split'),
  addSpeech: () => addBubble(selectedPanel ?? 0, 'oval', menuPoint),
  addText: () => addFreeText(menuPoint),
  freePlacement: () => change(() => { selected().free = !selected().free; if (selected().free) selected().background = false; }),
  addImage: () => { chooseView('assets'); $('import-comic-images').click(); },
  pageSettings: () => {
    selection = null;
    selectedPanel = null;
    setTool('select');
    renderInspector();
    setPanel('properties', true);
    inspector.querySelector('input')?.focus();
    scheduleDraw();
  },
  undo: () => restore(past, future),
  redo: () => restore(future, past)
};

function openContextMenu(clientX, clientY, point, item, frameIndex) {
  closeContextMenu();
  contextReturnFocus = document.activeElement;
  menuPoint = point;
  selection = item?.id ?? null;
  selectedPanel = item?.panel ?? (frameIndex < 0 ? null : frameIndex);
  setTool('select');
  renderInspector();
  scheduleDraw();
  const command = (id, symbol, label, shortcut = '', disabled = false) =>
    `<button type="button" role="menuitem" data-quick="${id}" ${disabled ? 'disabled' : ''} class="${id === 'deleteItem' ? 'danger' : ''}">${icon(symbol,16)}<span>${label}</span><kbd>${shortcut}</kbd></button>`;
  const divider = '<div class="menu-divider" role="separator"></div>';
  const addText = command('addText','type',t("Thêm chữ tại đây"));
  let contents;
  if (item) {
    contents = item.type === 'bubble' ? command('editText','type',t(item.style === 'text' ? "Sửa chữ tự do" : "Sửa lời thoại"),'↵')
      : command('cover','fit',t("Phủ kín khung")) + command('contain','image',t("Vừa toàn bộ ảnh"))
        + command('flip','flip',t("Lật ngang")) + command('flipVertical','flipVertical',t("Lật dọc"))
        + command('lock', item.locked ? 'unlock' : 'lock', item.locked ? t("Mở khóa vị trí") : t("Khóa vị trí"));
    if (item.group && page().items.filter(entry => entry.group === item.group).length > 1) {
      const locked = page().items.filter(entry => entry.group === item.group).every(entry => entry.locked);
      contents = command('toggleGroupLock', locked ? 'unlock' : 'lock', t(locked ? "Mở khóa nhóm" : "Khóa nhóm"))
        + command('ungroupSelection', 'layouts', t("Tách nhóm"));
    }
    contents += divider + command('copySelection','copy',t("Chép đối tượng"),'⌘ C') + command('pasteSelection','copy',t("Dán vào trang"),'⌘ V') + command('duplicateItem','copy',t(item.group ? "Nhân bản nhóm" : "Nhân bản"),'⌘ D') +
      command('front','up',t("Đưa lên trên cùng")) + command('back','down',t("Đưa xuống dưới cùng")) +
      command('freePlacement','panel',item.free ? t("Cắt theo khung") : t("Cho phép ra ngoài khung")) +
      divider + addText + command('deleteItem','trash',t("Xóa đối tượng"),'⌫');
  } else {
    contents = command('pasteSelection','copy',t("Dán vào trang"),'⌘ V') + divider + addText + command('addSpeech','bubble',t("Thêm lời thoại tại đây")) +
      (frameIndex >= 0 ? command('splitVertical','layouts',t("Chia khung dọc")) + command('splitHorizontal','layouts',t("Chia khung ngang")) + command('customSplit','layouts',t("Chia theo tỉ lệ…")) + command('frameManager','layouts',t("Gộp / sắp xếp khung…")) + divider + command('background','image',t("Đặt ảnh nền cho khung")) : command('addImage','image',t("Nhập ảnh"))) +
      divider + command('editLayout','layouts',t("Chỉnh bố cục")) + command('pageSettings','sliders',t("Thiết lập trang")) +
      divider + command('undo','undo',t("Hoàn tác"),'⌘ Z',!past.length) + command('redo','redo',t("Làm lại"),'⇧ ⌘ Z',!future.length);
  }
  contextMenu.innerHTML = `<div class="menu-heading">${item ? item.type === 'bubble' ? textLayerLabel(item) : t("Ảnh") : frameIndex >= 0 ? t("Khung {0}", frameIndex + 1) : t("Trang truyện")}</div>` + contents;
  contextMenu.hidden = false;
  contextMenu.style.left = Math.max(8, Math.min(clientX, window.innerWidth - contextMenu.offsetWidth - 8)) + 'px';
  contextMenu.style.top = Math.max(8, Math.min(clientY, window.innerHeight - contextMenu.offsetHeight - 8)) + 'px';
  contextMenu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
}

onCanvas('contextmenu', event => {
  if (!page() || pointer) return;
  event.preventDefault();
  const keyboard = event.clientX === 0 && event.clientY === 0;
  const item = keyboard ? selected() : null;
  const rect = canvas.getBoundingClientRect();
  const size = pageSize(page());
  const point = keyboard ? {x:item ? item.x + item.w / 2 : size.width / 2, y:item ? item.y + item.h / 2 : size.height / 2} : position(event);
  const index = panelAt(point.x, point.y);
  openContextMenu(keyboard ? rect.left + point.x * zoom : event.clientX,
    keyboard ? rect.top + point.y * zoom : event.clientY, point, item || findItem(point.x, point.y, index, true), index);
});
$('layer-list').addEventListener('contextmenu', event => {
  const id = event.target.closest('[data-layer]')?.dataset.layer;
  const item = page()?.items.find(item => item.id === id);
  if (!item) return;
  event.preventDefault();
  openContextMenu(event.clientX, event.clientY, {x:item.x,y:item.y}, item, item.panel);
});
contextMenu.addEventListener('click', event => {
  const button = event.target.closest('[data-quick]');
  if (!button || button.disabled) return;
  closeContextMenu();
  canvas.focus({preventScroll:true});
  quickActions[button.dataset.quick]?.();
});
contextMenu.addEventListener('keydown', event => {
  event.stopPropagation();
  const buttons = [...contextMenu.querySelectorAll('button:not(:disabled)')];
  const current = buttons.indexOf(document.activeElement);
  if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
    event.preventDefault();
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index]?.focus();
  } else if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    closeContextMenu(true);
  }
});
document.addEventListener('pointerdown', event => {
  if (!contextMenu.contains(event.target)) closeContextMenu();
}, true);
window.addEventListener('resize', () => closeContextMenu());
stage.addEventListener('scroll', () => closeContextMenu());
window.addEventListener('blur', () => closeContextMenu());
document.addEventListener('keydown', event => {
  if ($('editor').hidden || !page() || pointer || document.querySelector('dialog[open]') ||
    event.target.closest('input, textarea, select, [contenteditable]') || !contextMenu.hidden) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd' && selected()) {
    event.preventDefault();
    inspectorActions.duplicateItem();
  }
  if (event.key === 'Enter' && event.target === canvas && selected()?.type === 'bubble') {
    event.preventDefault();
    quickActions.editText();
  }
});

function updatePanelLabel(side) {
  const button = $(`toggle-${side}`);
  const open = button.getAttribute('aria-expanded') === 'true';
  button.title = side === 'library' ? t(open ? "Thu thư viện" : "Mở thư viện")
    : t(open ? "Thu bảng chỉnh sửa" : "Mở bảng chỉnh sửa");
  button.setAttribute('aria-label', button.title);
}

function setPanel(side, open) {
  const workbench = $('workbench');
  const panel = $(side === 'library' ? 'library-panel' : 'properties-panel');
  // Leave keyboard focus on a visible control when hiding a panel.
  if (!open && panel.contains(document.activeElement)) $(`toggle-${side}`).focus({ preventScroll: true });
  workbench.classList.toggle(`${side}-closed`, !open);
  const button = $(`toggle-${side}`);
  button.setAttribute('aria-expanded', open);
  panel.inert = !open;
  updatePanelLabel(side);
  try { localStorage.setItem(`comic-panel-${side}`, open ? 'open' : 'closed'); } catch {}
}
for (const side of ['library', 'properties']) {
  $(`toggle-${side}`).addEventListener('click', () => setPanel(side, $(`toggle-${side}`).getAttribute('aria-expanded') !== 'true'));
  $(`collapse-${side}`).addEventListener('click', () => {
    setPanel(side, false);
    $(`toggle-${side}`).focus();
  });
  try { setPanel(side, (localStorage.getItem(`comic-panel-${side}`) ?? (window.innerWidth <= 740 ? 'closed' : 'open')) !== 'closed'); } catch {}
}

const pageMenu = $('page-options');
function closePageMenu(returnFocus = false) {
  pageMenu.hidden = true;
  $('page-options-button').setAttribute('aria-expanded', 'false');
  if (returnFocus) $('page-options-button').focus();
}
$('page-options-button').addEventListener('click', () => {
  if (!pageMenu.hidden) { closePageMenu(); return; }
  closeContextMenu();
  $('edit-shared-page-text').hidden = !project?.meta?.repeatedText?.text || Boolean(page()?.hideRepeatedText);
  const rect = $('page-options-button').getBoundingClientRect();
  pageMenu.hidden = false;
  pageMenu.style.left = Math.max(8, Math.min(rect.right - pageMenu.offsetWidth, window.innerWidth - pageMenu.offsetWidth - 8)) + 'px';
  pageMenu.style.top = rect.bottom + 6 + 'px';
  $('page-options-button').setAttribute('aria-expanded','true');
  pageMenu.querySelector('button:not(:disabled)')?.focus();
});
pageMenu.addEventListener('click', event => {
  if (event.target.closest('button:not(:disabled)')) closePageMenu(true);
});
pageMenu.addEventListener('keydown', event => {
  event.stopPropagation();
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    closePageMenu(true);
  } else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
    event.preventDefault();
    const buttons = [...pageMenu.querySelectorAll('button:not(:disabled):not([hidden])')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
});
$('edit-shared-page-text').addEventListener('click', () => {
  const style = project?.meta?.repeatedText;
  const current = page();
  if (!current || current.hideRepeatedText || !style?.text) return;
  const { width, height } = pageSize(current);
  const { x, y, w, h, padding } = repeatedTextBounds(ctx, style, { w: width, h: height });
  setTool('select');
  change(() => {
    current.hideRepeatedText = true;
    place({
      id: uid(), type: 'bubble', style: 'text', free: true, panel: 0,
      x, y, w, h, text: style.text, font: style.font, fontSize: style.fontSize ?? 30,
      color: style.color, fill: style.fill, radius: 8, align: 'center', textPadding: padding,
      autoFit: false, stroke: 0, tail: 'none'
    });
  });
  queueMicrotask(focusTextField);
});
document.addEventListener('pointerdown', event => {
  if (!pageMenu.contains(event.target) && !event.target.closest('#page-options-button')) closePageMenu();
}, true);
stage.addEventListener('scroll', () => closePageMenu());
window.addEventListener('resize', () => closePageMenu());

const foldState = new Map();
inspector.addEventListener('toggle', event => {
  if (event.target.matches('[data-group]') && event.target.isConnected) {
    foldState.set(event.target.dataset.group, event.target.open);
  }
}, true);

for (const [id, background] of [['panel-video-file', false], ['background-file', true]]) {
  $(id).addEventListener('change', ({ target }) => {
    const request = background ? backgroundRequest : videoRequest;
    const file = target.files[0];
    target.value = '';
    if (background) backgroundRequest = null;
    else videoRequest = null;
    void importPanelMedia(file, request, background);
  });
}

async function importPanelMedia(file, request, background) {
  if (!file || !request || request.projectId !== project?.id || switching || exporting) return;
  if (importing) {
    toast(t("Đợi tệp đang nhập xong rồi thử lại."));
    return;
  }
  const videoExtension = /\.(mp4|webm)$/i.exec(file.name)?.[1].toLowerCase();
  const entry = !videoExtension && background ? fileEntry(file) : null;
  if (videoExtension ? file.size > videoLimit : !entry || file.size > 24 * 1024 * 1024) {
    toast(t(!videoExtension && background
      ? "Chọn ảnh PNG, JPG, WebP, GIF hoặc SVG hợp lệ, tối đa 24 MB."
      : "Chọn video MP4 hoặc WebM, tối đa 100 MB."));
    return;
  }

  const endpoint = projectApi();
  const id = uid();
  importing = true;
  try {
    let dimensions;
    let asset;
    if (videoExtension) {
      const url = URL.createObjectURL(file);
      try {
        const video = await loadVideo(url, file.name).ready;
        dimensions = mediaDimensions(video);
        releaseMedia(video);
      } finally {
        URL.revokeObjectURL(url);
      }
      const state = file.name.slice(0, -(videoExtension.length + 1)).normalize('NFC');
      const key = `${assetSlug(state) || 'video'}-${importTimestamp()}--${id}.${videoExtension}`;
      asset = { id, key, state, character: t("Video của comic"), kind: 'video' };
    } else {
      dimensions = await readLocalImage(file);
      if (!dimensions) throw Error(t("Chọn ảnh PNG, JPG, WebP, GIF hoặc SVG hợp lệ, tối đa 24 MB."));
      const state = imageTitle(friendlyName(entry.filename))
        || t("Ảnh nền {0}", project.assets.filter(asset => libraryAssetKind(asset) === 'background').length + 1);
      asset = { id, key: `${id}.${entry.extension}`, state, character: t("Ảnh nền"), kind: 'background' };
    }
    await api(`${endpoint}/assets/${asset.key}`, { method: 'PUT', body: file });
    if (request.projectId !== project?.id) return;
    const target = project.pages.find(entry => entry.id === request.pageId);
    const panel = target && geometry(target).panels[request.panel];
    if (panel && target.id === activePage) setTool('select');
    change(() => {
      project.assets.push(asset);
      if (!panel) return;
      const item = imagePlacement(id, dimensions, panel, request.panel, request.point, background);
      if (background) target.items = target.items.filter(other => !other.background || other.panel !== request.panel);
      if (target.id === activePage) place(item);
      else target.items.push(item);
    });
    renderAssets();
    await flushSave();
    if (panel && target.id === activePage) setPanel('properties', true);
    toast(t(videoExtension
      ? !panel ? "Đã lưu video vào thư viện comic." : background ? "Đã đặt video làm nền khung." : "Đã đặt video vào khung."
      : panel ? "Đã đặt ảnh nền." : "Đã lưu ảnh nền vào thư viện comic."));
  } catch (error) {
    toast(error.message);
  } finally {
    importing = false;
  }
}

$('cancel-background').addEventListener('click', () => {
  backgroundTarget = null;
  $('background-banner').hidden = true;
  renderAssets();
});

pro=installStudio({
 state:()=>({project,page:page(),selection,panel:selectedPanel,canvas,zoom,autoFit,pointer,tool}),stage,
 select:id=>{selection=id;if(selected())selectedPanel=selected().panel;},
 selectFrame: (x, y) => {
   const index = panelAt(x, y);
   selection = null;
   currentDivider = null;
   selectedPanel = index < 0 ? null : index;
 },
 render,draw:scheduleDraw,change,capture:captureGesture,record,
 previewPageDrop,finishPageDrop,scrollDuringPageDrag,
 groupImageOpacityField,
 panel:setPanel,view:chooseView,focus:focusPage,zoom:zoomTo,
 panelEdgeAt: selectedPanelEdgeAt,
 hit:(x,y,includeLockedGroups)=>findItem(x,y,panelAt(x,y),includeLockedGroups),handle:(x,y)=>onHandle(selected(),x,y)||onRotationHandle(selected(),x,y),panning:()=>space||tool==='hand',
 assets:renderAssets,toast,api,endpoint:projectApi,flush:flushSave,assetUrl,
 isVideoAsset: id => isVideoAsset(assetOf(id)), split:splitFrame,
 addChapterPage: chapter => addPage(false, chapter),
 drawPage: (target, model) => {
   const size = pageSize(model);
   const scale = Math.min(135 / size.width, 180 / size.height);
   target.width = Math.round(size.width * scale);
   target.height = Math.round(size.height * scale);
   drawPage(target.getContext('2d'), model, getImage, { repeatedText: project.meta?.repeatedText });
 }
});
$('show-chapters').addEventListener('click', () => {
  closePageMenu();
  pro.command('pages');
});
stage.addEventListener('scroll', () => {
  pro.paint();
  scheduleViewSave();
});
new ResizeObserver(()=>pro.paint()).observe(stage);
$('favorites-only').addEventListener('change',renderAssets);

$('import-package').onclick=()=>$('package-file').click();
$('package-file').addEventListener('change',async event=>{
 const file=event.target.files[0];event.target.value='';
 if (!file || viewingTrash) return;
 const folderId = currentFolder;
 try{
 if(file.size>200*1024*1024)throw Error(t("Gói dự án tối đa 200 MB."));
 const data=JSON.parse(await file.text());
 if(data.format!=='comic-studio-1'||!Array.isArray(data.project?.pages)||!data.project.pages.length||data.project.pages.length>200||!Array.isArray(data.files)||!Array.isArray(data.project.assets))throw Error(t("Gói dự án không hợp lệ."));
 const checked=[];
 for (const asset of data.project.assets) {
   const file = data.files.find(entry => entry.key === asset.key);
   const video = isVideoAsset(asset);
   const mime = video ? /^data:video\/(mp4|webm);base64,/ : /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/;
   if (!file || !mime.test(file.data) || !/^[-a-zA-Z0-9]+\.(png|jpg|jpeg|webp|gif|svg|mp4|webm)$/.test(asset.key)) {
     throw Error(t("Tệp trong gói không hợp lệ."));
   }
   const blob = await (await fetch(file.data)).blob();
   if (video) {
     if (blob.size > videoLimit) throw Error(t("Video tối đa 100 MB."));
     const url = URL.createObjectURL(blob);
     try { releaseMedia(await loadVideo(url, asset.state).ready); }
     finally { URL.revokeObjectURL(url); }
   } else if (blob.size > 24 * 1024 * 1024 || !(await checkImage(blob))) {
     throw Error(t("Ảnh hỏng hoặc quá lớn."));
   }
   checked.push({ key: asset.key, blob });
 }
 for(const p of data.project.pages){if(typeof p.id!=='string'||!/^[a-zA-Z0-9-]+$/.test(p.id)||!Array.isArray(p.items)||!layouts[p.layout])throw Error(t("Trang trong gói không hợp lệ."));}
 toast(t("Đang nhập gói thành truyện mới…"));const next=await api('/api/projects',{method:'POST',json:{title:(data.project.title||t("Truyện"))+t(" · bản nhập"),folderId,layout:'single'}});
 for(const a of checked)await api(`/api/projects/${next.id}/assets/${a.key}`,{method:'PUT',body:a.blob});
 next.pages=data.project.pages;next.assets=data.project.assets;next.meta=data.project.meta||{};
 const saved=await api(`/api/projects/${next.id}`,{method:'PUT',json:next});next.updatedAt=saved.updatedAt;openProject(next);toast(t("Đã nhập truyện và ảnh nguồn."));
 }catch(error){toast(error.message);}
});

$('resume-project').addEventListener('click',()=>{if($('resume-project').dataset.project)void openFromHome($('resume-project').dataset.project);});
$('save-now').addEventListener('click',()=>flushSave().then(()=>{status("Đã lưu");toast(t("Tất cả thay đổi đã được lưu trên máy."));}).catch(error=>toast(error.message)));
document.addEventListener('keydown',event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'&&!$('editor').hidden){event.preventDefault();void flushSave().then(()=>toast(t("Tất cả thay đổi đã được lưu trên máy."))).catch(error=>toast(error.message));}},true);

// Dashboard actions are available by right click, keyboard, or the visible ⋯ button.
let managedProject = null;
let manageAction = null;
let projectMenuOrigin = null;
const projectMenu = $('project-menu');
function closeProjectMenu(focus = false) {
  projectMenu.hidden = true;
  if (focus && projectMenuOrigin?.isConnected) projectMenuOrigin.focus();
}
function showDashboardMenu(actions, label, x, y, origin) {
  projectMenuOrigin = origin;
  projectMenu.setAttribute('aria-label', label);
  projectMenu.innerHTML = actions.map(([action, label]) => `<button type="button" role="menuitem" data-project-action="${action}" class="${['trash', 'delete'].includes(action) ? 'danger' : ''}">${label}</button>`).join('');
  projectMenu.hidden = false;
  projectMenu.style.left = `${Math.max(8, Math.min(x, innerWidth - projectMenu.offsetWidth - 8))}px`;
  projectMenu.style.top = `${Math.max(8, Math.min(y, innerHeight - projectMenu.offsetHeight - 8))}px`;
  projectMenu.querySelector('button').focus();
}
function showProjectMenu(id, x, y, origin) {
  const entry = libraryProjects.find(entry => entry.id === id);
  if (!entry) return;
  projectMenu.dataset.project = id;
  delete projectMenu.dataset.folder;
  const actions = entry.trashed ? [['restore',t("Khôi phục truyện")]] : [['open',t("Mở truyện")],['settings',t("Thiết lập truyện…")],['rename',t("Đổi tên…")],['move',t("Chuyển thư mục…")],...(canOpenFolder ? [['finder',t("Mở thư mục")]] : []),['trash',t("Xóa truyện…")]];
  showDashboardMenu(actions, t("Thao tác truyện"), x, y, origin);
}
function showFolderMenu(button, x, y) {
  projectMenu.dataset.folder = button.dataset.folder;
  const actions = [['layout', t("Thiết lập thư mục…")], ['rename', t("Đổi tên…")]];
  if (canOpenFolder) actions.push(['finder', t("Mở thư mục")]);
  actions.push(['delete', t("Xóa thư mục…")]);
  showDashboardMenu(actions, t("Thao tác thư mục"), x, y, button);
}
async function runFolderAction(id, action) {
  if (switching) return;
  const folder = folders.find(folder => folder.id === id);
  if (!folder) return;
  if (action === 'layout') return showFolderLayout(id);
  if (action === 'rename') return showFolder(id);
  if (action === 'finder') {
    try { await api(`/api/folders/${id}/finder`, { method: 'POST' }); }
    catch (error) { toast(error.message); }
    return;
  }
  const form = $('delete-folder-form');
  form.dataset.folder = id;
  const hasContents = libraryProjects.some(entry => entry.folderId === id);
  $('delete-folder-description').textContent = hasContents
    ? t("Chỉ xóa được thư mục trống. Hãy chuyển truyện ra trước.")
    : t("Xóa vĩnh viễn thư mục “{0}” cùng mọi ảnh nhân vật dùng chung trong đó?", folder.name);
  form.querySelector('[type="submit"]').hidden = hasContents;
  formMessage(form, '');
  $('delete-folder-dialog').showModal();
}
function showProjectManagement(id, action) {
  managedProject = libraryProjects.find(entry => entry.id === id);
  if (!managedProject) return;
  manageAction = action;
  $('manage-project-heading').textContent = {rename:t("Đổi tên truyện"),move:t("Chuyển thư mục"),trash:t("Xóa truyện?"),restore:t("Khôi phục truyện")}[action];
  $('manage-project-description').textContent = action==='trash' ? t("“{0}” sẽ vào Thùng rác. Bạn có thể khôi phục; ảnh nguồn và trang truyện vẫn được giữ.", managedProject.title) : t("Truyện: {0}", managedProject.title);
  $('manage-name-label').hidden = action!=='rename';
  $('manage-folder-label').hidden = action!=='move';
  $('manage-project-name').value = managedProject.title;
  $('manage-project-name').required = action==='rename';
  $('manage-project-folder').innerHTML = `<option value="">${t("Không có thư mục")}</option>` + folderOptions();
  $('manage-project-folder').value = managedProject.folderId || '';
  $('manage-project-submit').textContent = {rename:t("Lưu tên"),move:t("Chuyển thư mục"),trash:t("Chuyển vào Thùng rác"),restore:t("Khôi phục")}[action];
  formMessage($('manage-project-form'),'');
  $('manage-project-dialog').showModal();
  if(action==='rename')$('manage-project-name').focus();
}
$('trash-projects').addEventListener('click', () => {
  viewingTrash = true;
  currentFolder = null;
  renderHome();
  rememberHomeView();
});
$('folder-list').addEventListener('contextmenu', event => {
  const button = event.target.closest('[data-folder]');
  if (!button) return;
  event.preventDefault();
  showFolderMenu(button, event.clientX, event.clientY);
});
$('folder-list').addEventListener('keydown', event => {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
  const button = event.target.closest('[data-folder]');
  if (!button) return;
  event.preventDefault();
  const box = button.getBoundingClientRect();
  showFolderMenu(button, box.left + 16, box.bottom);
});
$('home-projects').addEventListener('contextmenu',event=>{
  const card=event.target.closest('.project-card');if(!card)return;
  event.preventDefault();showProjectMenu(card.querySelector('[data-project]').dataset.project,event.clientX,event.clientY,card.querySelector('[data-project]'));
});
$('home-projects').addEventListener('click',event=>{
  const button=event.target.closest('[data-project-menu]');if(!button)return;
  const box=button.getBoundingClientRect();showProjectMenu(button.dataset.projectMenu,box.right,box.bottom,button);
});
$('home-projects').addEventListener('keydown',event=>{
  if(event.key!=='ContextMenu'&&!(event.shiftKey&&event.key==='F10'))return;
  const card=event.target.closest('.project-card');if(!card)return;
  event.preventDefault();const box=card.getBoundingClientRect();showProjectMenu(card.querySelector('[data-project]').dataset.project,box.x+20,box.y+20,event.target);
});
projectMenu.addEventListener('click',async event=>{
  const action=event.target.closest('[data-project-action]')?.dataset.projectAction;
  if (action && projectMenu.dataset.folder) {
    const id = projectMenu.dataset.folder;
    closeProjectMenu(true);
    return void runFolderAction(id, action);
  }
  if(!action)return;const id=projectMenu.dataset.project;closeProjectMenu();
  if(action==='open')return void openFromHome(id);
  if (action === 'settings') {
    if (switching) return;
    switching = true;
    try { showProjectSettings(await api(`/api/projects/${id}`), true); }
    catch (error) { toast(error.message); }
    finally { switching = false; }
    return;
  }
  if(action==='finder'){try{await api(`/api/projects/${id}/finder`,{method:'POST'});}catch(error){toast(error.message);}return;}
  showProjectManagement(id,action);
});
projectMenu.addEventListener('keydown',event=>{
  const buttons=[...projectMenu.querySelectorAll('button')];let index=buttons.indexOf(document.activeElement);
  if(event.key==='Escape'){event.preventDefault();closeProjectMenu(true);}
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[index].focus();}
  if(event.key==='Tab')closeProjectMenu();
});
document.addEventListener('pointerdown',event=>{if(!projectMenu.contains(event.target))closeProjectMenu();});
window.addEventListener('resize',()=>closeProjectMenu());
document.addEventListener('scroll',()=>closeProjectMenu(),true);
$('manage-project-form').addEventListener('submit',event=>{
  event.preventDefault();void dialogTask($('manage-project-dialog'),async()=>{
    await flushSave();
    await api(`/api/projects/${managedProject.id}/manage`,{method:'POST',json:{action:manageAction,updatedAt:managedProject.updatedAt,title:$('manage-project-name').value.trim().normalize('NFC'),folderId:$('manage-project-folder').value||null}});
    if(project?.id===managedProject.id){project=null;clearMediaCache();}
    await loadHome();toast(manageAction==='trash'?t("Đã chuyển vào Thùng rác. Có thể khôi phục từ thanh bên."):t("Đã cập nhật truyện."));
  });
});

for (const control of languageControls) {
  const trigger = control.querySelector('summary');
  control.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !control.open) return;
    event.stopPropagation();
    control.open = false;
    trigger.focus();
  });
  control.addEventListener('focusout', event => {
    if (!control.contains(event.relatedTarget)) control.open = false;
  });
  control.addEventListener('click', event => {
    const option = event.target.closest('[data-locale]');
    if (!option) return;
    control.open = false;
    trigger.focus();
    if (!setLanguage(option.dataset.locale)) return;
    updateLanguageControls();
    closeContextMenu();
    closePageMenu();
    closeProjectMenu();
    $('toast').hidden = true;
    renderHome();
    initPresets();
    pro.translate();
    for (const side of ['library', 'properties']) updatePanelLabel(side);
    const notice = document.querySelector('.recovery-notice');
    if (notice) translateRecoveryNotice(notice);

    if (!project || $('editor').hidden) return;
    translatePageList();
    setTool(tool);
    render();
    renderAssets();
    if (backgroundTarget !== null) $('background-banner-text').textContent = t("Chọn ảnh nền cho khung {0}", backgroundTarget + 1);
    status(saveMessage, $('save-status').dataset.state);
  });
}
document.addEventListener('pointerdown', event => {
  for (const control of languageControls) {
    if (!control.contains(event.target)) control.open = false;
  }
});
