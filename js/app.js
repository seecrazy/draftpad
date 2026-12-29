/**
 * app.js
 * DraftPad 应用编排层：集中状态、工具栏、多页、指针手势、文字输入、
 * 撤销/重做、防抖持久化、缩放平移、快捷键与导出流程。
 */

import {
  COLORS,
  TOOL_DEFINITIONS,
  TOOL_ORDER,
  WIDTH_MIN,
  WIDTH_MAX,
  DEFAULT_LINE_WIDTH,
  TEXT_FONT_SIZE_FACTOR,
  MAX_TEXT_LENGTH,
  clamp,
  createViewport,
  getToolLabel,
  isShapeTool,
  isTool,
  normalizeColor,
  normalizeStroke,
} from './tools.js';
import {
  getCanvasDpr,
  pinchViewportAt,
  redrawAll,
  resizeCanvas,
  toCanvasCoords,
  toCssCoords,
  toLocalCssPoint,
  zoomViewportAt,
} from './canvas.js';
import {
  MAX_PAGE_NAME_LENGTH,
  SAVE_DEBOUNCE_MS,
  createPageId,
  loadState,
  saveState,
} from './storage.js';
import { exportPNG } from './export.js';

/* ==========================================================================
   1. 集中状态与运行时变量
   ========================================================================== */

/**
 * 唯一状态对象。
 * 顶层 strokes / historyIndex / viewport 始终是当前活动页的镜像，
 * pages[i] 保存各页完整的 { id, name, strokes, historyIndex, viewport }。
 */
const state = {
  tool: 'pen',
  color: COLORS[0].value,
  lineWidth: DEFAULT_LINE_WIDTH,
  strokes: [],
  historyIndex: 0,
  viewport: createViewport(),
  pages: [],
  currentPageId: null,
};

const dom = {};

/** 活跃指针：pointerId -> { id, clientX, clientY, pointerType } */
const pointers = new Map();

/**
 * 当前主手势：
 *  null
 *  { type: 'draw', pointerId, stroke }
 *  { type: 'pan', pointerId, startClientX, startClientY, startViewport }
 *  { type: 'pinch', pointerIds: [a, b], startMid, startDistance, startViewport }
 */
let gesture = null;
let touchLocked = false; // 捏合结束后仍有手指未抬起时，禁止把残留手指当作绘制
let spacePressed = false;

let textEditor = null; // { input, pageId, base: { x, y, color, fontSize } }
let renderFrame = null;
let resizeQueued = false;
let resizeObserver = null;

let exporting = false;
let toastTimer = null;

/* 键盘快捷键映射（同时参考 event.code 与 event.key，兼容中文输入法开启时的物理按键） */
const TOOL_SHORTCUT_CODES = Object.freeze({
  KeyB: 'pen',
  KeyE: 'eraser',
  KeyL: 'line',
  KeyR: 'rect',
  KeyC: 'circle',
  KeyT: 'text',
});

const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
const SPACE_BLOCKING_SELECTOR =
  'button, a[href], input, textarea, select, summary, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="button"], [role="slider"]';

/* ==========================================================================
   2. 页面与状态同步
   ========================================================================== */

function createEmptyPage(name) {
  return {
    id: createPageId(),
    name,
    strokes: [],
    historyIndex: 0,
    clearUndoIndex: null,
    viewport: createViewport(),
  };
}

/** 清空操作的撤销锚点（每页独立）：undo 可恢复的可见笔迹数量，或 null */
function getActiveClearUndoIndex() {
  const page = getActivePage();
  return page && Number.isInteger(page.clearUndoIndex) && page.clearUndoIndex > 0
    ? page.clearUndoIndex
    : null;
}

function setActiveClearUndoIndex(value) {
  const page = getActivePage();
  if (page) page.clearUndoIndex = value;
}

function isClearActive() {
  return state.historyIndex === 0 && getActiveClearUndoIndex() !== null;
}

function isClearUndone() {
  const clearIndex = getActiveClearUndoIndex();
  return clearIndex !== null && state.historyIndex === clearIndex;
}

function getActivePage() {
  return state.pages.find((page) => page.id === state.currentPageId) ?? null;
}

/** 活动页 -> 顶层镜像 */
function syncStateFromActivePage() {
  const page = getActivePage();
  if (!page) return;
  state.strokes = page.strokes;
  state.historyIndex = page.historyIndex;
  state.viewport = page.viewport;
}

/** 顶层镜像 -> 活动页 */
function syncActivePageFromState() {
  const page = getActivePage();
  if (!page) return;
  page.strokes = state.strokes;
  page.historyIndex = state.historyIndex;
  page.viewport = state.viewport;
}

/**
 * 取下一个默认页名：同时参考“已有 第 N 页 的最大 N + 1”和“当前页数 + 1”。
 * 这样自定义重命名后新增页仍贴合页序，也不会与已有默认名冲突。
 */
function nextPageNumber() {
  let max = 0;
  for (const page of state.pages) {
    const match = /^第\s*(\d+)\s*页$/.exec(page.name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return Math.max(max + 1, state.pages.length + 1);
}

function updateViewport(nextViewport) {
  state.viewport = createViewport(nextViewport);
  syncActivePageFromState();
  updateStatus();
}

/* ==========================================================================
   3. 启动
   ========================================================================== */

async function init() {
  cacheDom();

  let loaded = null;
  try {
    loaded = await loadState();
  } catch (error) {
    console.warn('读取本地草稿失败，已使用空白草稿。', error);
  }

  if (loaded && Array.isArray(loaded.pages) && loaded.pages.length > 0) {
    state.pages = loaded.pages.map((page) => ({
      id: page.id,
      name: page.name,
      strokes: page.strokes,
      historyIndex: page.historyIndex,
      clearUndoIndex: page.clearUndoIndex ?? null,
      viewport: createViewport(page.viewport),
    }));
    state.currentPageId = state.pages.some((page) => page.id === loaded.currentPageId)
      ? loaded.currentPageId
      : state.pages[0].id;
  } else {
    const firstPage = createEmptyPage('第 1 页');
    state.pages = [firstPage];
    state.currentPageId = firstPage.id;
  }

  syncStateFromActivePage();
  resizeCanvas(dom.canvas);

  renderPageTabs();
  syncToolbarUi();
  updateHistoryButtons();
  updateStatus();

  bindToolbarEvents();
  bindPageEvents();
  bindCanvasEvents();
  bindKeyboardEvents();
  bindLifecycleEvents();
  setupResizeHandling();

  updateCursor();
  renderNow();
  setSaveStatus(loaded ? '已恢复' : '已就绪', 'idle');
}

function cacheDom() {
  dom.stage = document.getElementById('stage');
  dom.canvas = document.getElementById('draftCanvas');
  dom.emptyHint = document.getElementById('emptyHint');
  dom.pageTabs = document.getElementById('pageTabs');
  dom.addPageBtn = document.getElementById('addPageBtn');
  dom.lineWidth = document.getElementById('lineWidth');
  dom.lineWidthValue = document.getElementById('lineWidthValue');
  dom.undoBtn = document.getElementById('undoBtn');
  dom.redoBtn = document.getElementById('redoBtn');
  dom.clearBtn = document.getElementById('clearBtn');
  dom.exportBtn = document.getElementById('exportBtn');
  dom.exportBtnLabel = document.getElementById('exportBtnLabel');
  dom.resetViewBtn = document.getElementById('resetViewBtn');
  dom.statusTool = document.getElementById('statusTool');
  dom.statusColorSwatch = document.getElementById('statusColorSwatch');
  dom.statusColor = document.getElementById('statusColor');
  dom.statusWidth = document.getElementById('statusWidth');
  dom.statusStrokes = document.getElementById('statusStrokes');
  dom.statusZoom = document.getElementById('statusZoom');
  dom.saveStatus = document.getElementById('saveStatus');
  dom.toast = document.getElementById('toast');
  dom.toolButtons = Array.from(document.querySelectorAll('.tool-btn'));
  dom.colorButtons = Array.from(document.querySelectorAll('.swatch-btn'));
}

/* ==========================================================================
   4. 工具栏同步与操作
   ========================================================================== */

function syncToolbarUi() {
  updateToolButtons();
  updateColorButtons();
  updateLineWidthUi();
  updateStatus();
}

function updateToolButtons() {
  for (const button of dom.toolButtons) {
    const active = button.dataset.tool === state.tool;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function updateColorButtons() {
  for (const button of dom.colorButtons) {
    const active = button.dataset.color === state.color;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function updateLineWidthUi() {
  const width = clamp(Math.round(state.lineWidth), WIDTH_MIN, WIDTH_MAX);
  dom.lineWidth.value = String(width);
  dom.lineWidthValue.textContent = String(width);
  dom.lineWidth.setAttribute('aria-valuetext', String(width));
  const percent = ((width - WIDTH_MIN) / (WIDTH_MAX - WIDTH_MIN)) * 100;
  dom.lineWidth.style.setProperty('--fill', `${percent}%`);
}

function updateHistoryButtons() {
  const clearActive = isClearActive();
  const canUndo = state.historyIndex > 0 || clearActive;
  const canRedo = !clearActive && (isClearUndone() || state.historyIndex < state.strokes.length);
  const canClear = state.historyIndex > 0;
  dom.undoBtn.disabled = !canUndo;
  dom.redoBtn.disabled = !canRedo;
  dom.clearBtn.disabled = !canClear;
}

function updateStatus() {
  dom.statusTool.textContent = getToolLabel(state.tool);
  dom.statusColor.textContent = state.color;
  dom.statusColorSwatch.style.backgroundColor = state.color;
  dom.statusWidth.textContent = String(state.lineWidth);
  dom.statusStrokes.textContent = String(state.historyIndex);
  dom.statusZoom.textContent = `${Math.round(state.viewport.scale * 100)}%`;
}

function blurPointerActivation(event) {
  if (event.detail > 0 && event.currentTarget instanceof HTMLElement) {
    event.currentTarget.blur();
  }
}

function bindToolbarEvents() {
  for (const button of dom.toolButtons) {
    button.addEventListener('click', (event) => {
      setTool(button.dataset.tool);
      blurPointerActivation(event);
    });
  }

  for (const button of dom.colorButtons) {
    button.addEventListener('click', (event) => {
      setColor(button.dataset.color);
      blurPointerActivation(event);
    });
  }

  dom.lineWidth.addEventListener('input', () => {
    setLineWidth(dom.lineWidth.value);
  });
  // 鼠标/触屏拖动滑块后释放焦点，避免随后按空格平移时被滑块截获
  dom.lineWidth.addEventListener('pointerup', () => {
    dom.lineWidth.blur();
  });

  dom.undoBtn.addEventListener('click', (event) => {
    undo();
    blurPointerActivation(event);
  });
  dom.redoBtn.addEventListener('click', (event) => {
    redo();
    blurPointerActivation(event);
  });
  dom.clearBtn.addEventListener('click', (event) => {
    clearPage();
    blurPointerActivation(event);
  });
  dom.exportBtn.addEventListener('click', (event) => {
    blurPointerActivation(event);
    void handleExport();
  });
  dom.resetViewBtn.addEventListener('click', (event) => {
    resetView();
    blurPointerActivation(event);
  });
}

function setTool(tool) {
  if (!isTool(tool)) return;
  commitTextEditor();
  state.tool = tool;
  updateToolButtons();
  updateStatus();
  updateCursor();
  updateEmptyHint();
}

function setColor(color) {
  state.color = normalizeColor(color);
  updateColorButtons();
  updateStatus();
}

function setLineWidth(rawValue) {
  const value = Number(rawValue);
  if (!Number.isFinite(value)) return;
  state.lineWidth = clamp(Math.round(value), WIDTH_MIN, WIDTH_MAX);
  updateLineWidthUi();
  updateStatus();
}

/* ==========================================================================
   5. 多页页签
   ========================================================================== */

function renderPageTabs() {
  const fragment = document.createDocumentFragment();

  state.pages.forEach((page, index) => {
    const wrap = document.createElement('div');
    wrap.className = 'page-tab-wrap';
    wrap.dataset.pageId = page.id;

    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'page-tab';
    tab.dataset.pageId = page.id;
    tab.title = '点击切换，双击重命名';

    const indexEl = document.createElement('span');
    indexEl.className = 'page-index';

    const nameEl = document.createElement('span');
    nameEl.className = 'page-name';
    nameEl.textContent = page.name;

    tab.append(indexEl, nameEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'page-close';
    closeBtn.textContent = '×';

    tab.addEventListener('click', (event) => {
      if (event.detail > 0) tab.blur();
      if (page.id !== state.currentPageId) {
        switchPage(page.id);
      }
    });

    tab.addEventListener('dblclick', (event) => {
      event.preventDefault();
      startPageRename(page.id, wrap);
    });

    closeBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const viaKeyboard = event.detail === 0;
      deletePage(page.id, { focusTab: viaKeyboard });
    });

    wrap.append(tab, closeBtn);
    fragment.append(wrap);
  });

  dom.pageTabs.replaceChildren(fragment);
  updateTabsState({ scroll: true });
}

/** 原地更新页签，不替换 DOM 节点（保证双击重命名与正在进行的点击不丢失） */
function updateTabsState({ scroll = true } = {}) {
  const wraps = Array.from(dom.pageTabs.children);
  for (const wrap of wraps) {
    const match = state.pages.find((page) => page.id === wrap.dataset.pageId);
    if (!match) continue;

    const index = state.pages.indexOf(match);
    const active = match.id === state.currentPageId;
    const tab = wrap.querySelector('.page-tab');
    const indexEl = wrap.querySelector('.page-index');
    const nameEl = wrap.querySelector('.page-name');
    const closeBtn = wrap.querySelector('.page-close');
    if (!tab || !indexEl || !nameEl || !closeBtn) continue;

    wrap.classList.toggle('is-active', active);
    indexEl.textContent = String(index + 1);
    nameEl.textContent = match.name;
    tab.setAttribute(
      'aria-label',
      active
        ? `当前页面，第 ${index + 1} 页：${match.name}`
        : `切换到第 ${index + 1} 页：${match.name}`,
    );
    if (active) {
      tab.setAttribute('aria-current', 'page');
    } else {
      tab.removeAttribute('aria-current');
    }

    const onlyOne = state.pages.length <= 1;
    closeBtn.disabled = onlyOne;
    closeBtn.setAttribute(
      'aria-label',
      onlyOne ? '至少保留一页，无法删除' : `删除页面：${match.name}`,
    );
    closeBtn.title = onlyOne ? '至少保留一页' : `删除“${match.name}”`;
  }

  if (scroll) scrollActiveTabIntoView();
}

function scrollActiveTabIntoView() {
  const activeWrap = Array.from(dom.pageTabs.children).find((wrap) =>
    wrap.classList.contains('is-active'),
  );
  if (!activeWrap) return;
  const containerRect = dom.pageTabs.getBoundingClientRect();
  const rect = activeWrap.getBoundingClientRect();
  if (rect.left < containerRect.left) {
    dom.pageTabs.scrollLeft -= containerRect.left - rect.left + 6;
  } else if (rect.right > containerRect.right) {
    dom.pageTabs.scrollLeft += rect.right - containerRect.right + 6;
  }
}

function focusActivePageTab() {
  const activeWrap = Array.from(dom.pageTabs.children).find((wrap) =>
    wrap.classList.contains('is-active'),
  );
  activeWrap?.querySelector('.page-tab')?.focus({ preventScroll: true });
}

function bindPageEvents() {
  dom.addPageBtn.addEventListener('click', (event) => {
    const viaKeyboard = event.detail === 0;
    blurPointerActivation(event);
    addPage({ focusTab: viaKeyboard });
  });
}

function switchPage(pageId) {
  if (!pageId || pageId === state.currentPageId) return;
  const target = state.pages.find((page) => page.id === pageId);
  if (!target) return;

  commitTextEditor();
  cancelPointerInteractions();

  syncActivePageFromState();
  state.currentPageId = target.id;
  syncStateFromActivePage();

  updateTabsState({ scroll: true });
  updateHistoryButtons();
  updateStatus();
  updateCursor();
  renderNow();
  scheduleSave();
}

function addPage({ focusTab = false } = {}) {
  commitTextEditor();
  cancelPointerInteractions();
  syncActivePageFromState();

  const page = createEmptyPage(`第 ${nextPageNumber()} 页`);
  state.pages.push(page);
  state.currentPageId = page.id;
  syncStateFromActivePage();

  renderPageTabs();
  updateHistoryButtons();
  updateStatus();
  updateCursor();
  renderNow();
  scheduleSave();
  if (focusTab) focusActivePageTab();
}

function deletePage(pageId, { focusTab = false } = {}) {
  if (state.pages.length <= 1) return;
  const index = state.pages.findIndex((page) => page.id === pageId);
  if (index === -1) return;

  commitTextEditor();
  cancelPointerInteractions();

  const deletingCurrent = pageId === state.currentPageId;
  state.pages.splice(index, 1);

  if (deletingCurrent) {
    // 优先落到原位置右侧页；若删除的是最后一页，则落到新的最后一页
    const fallback = state.pages[Math.min(index, state.pages.length - 1)];
    state.currentPageId = fallback.id;
    syncStateFromActivePage();
  } else {
    syncActivePageFromState();
  }

  renderPageTabs();
  updateHistoryButtons();
  updateStatus();
  updateCursor();
  renderNow();
  scheduleSave();
  if (focusTab) focusActivePageTab();
}

function startPageRename(pageId, wrap) {
  if (!wrap.isConnected) return;
  if (wrap.querySelector('.page-rename-input')) return;
  const page = state.pages.find((item) => item.id === pageId);
  if (!page) return;

  const tab = wrap.querySelector('.page-tab');
  const closeBtn = wrap.querySelector('.page-close');
  if (!tab || !closeBtn) return;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'page-rename-input';
  input.value = page.name;
  input.maxLength = MAX_PAGE_NAME_LENGTH;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', `重命名页面：${page.name}`);

  tab.hidden = true;
  closeBtn.hidden = true;
  wrap.append(input);

  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;
    const rawName = input.value.replace(/\s+/g, ' ').trim();
    const nextName = Array.from(rawName).slice(0, MAX_PAGE_NAME_LENGTH).join('');
    if (save && nextName && nextName !== page.name) {
      page.name = nextName;
      scheduleSave();
    }
    input.remove();
    tab.hidden = false;
    closeBtn.hidden = false;
    updateTabsState({ scroll: false });
  };

  input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      finish(true);
      tab.focus({ preventScroll: true });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
      tab.focus({ preventScroll: true });
    }
  });
  input.addEventListener('blur', () => finish(true));

  input.focus({ preventScroll: true });
  input.select();
}

/* ==========================================================================
   6. 撤销 / 重做 / 清空
   ========================================================================== */

function afterHistoryChange() {
  syncActivePageFromState();
  updateHistoryButtons();
  updateStatus();
  renderNow();
  scheduleSave();
}

function commitStroke(rawStroke) {
  const stroke = normalizeStroke(rawStroke);
  if (!stroke) return false;

  // 新笔迹：截断 historyIndex 之后的重做分支，再追加；同时放弃未完成的重做清空分支
  setActiveClearUndoIndex(null);
  if (state.historyIndex < state.strokes.length) {
    state.strokes.splice(state.historyIndex);
  }
  state.strokes.push(stroke);
  state.historyIndex = state.strokes.length;
  afterHistoryChange();
  return true;
}

function undo() {
  commitTextEditor();
  discardActiveDraw();
  if (state.historyIndex <= 0) {
    // 清空后 historyIndex 为 0：撤销清空，恢复到清空前的可见笔迹数量
    if (isClearActive()) {
      state.historyIndex = Math.min(getActiveClearUndoIndex(), state.strokes.length);
      afterHistoryChange();
    }
    return;
  }
  // 普通撤销；若此前刚撤销过清空，则放弃“重做清空”分支，转为普通历史回退
  setActiveClearUndoIndex(null);
  state.historyIndex -= 1;
  afterHistoryChange();
}

function redo() {
  commitTextEditor();
  discardActiveDraw();
  if (isClearActive()) return;
  if (isClearUndone()) {
    // 重做清空
    state.historyIndex = 0;
    afterHistoryChange();
    return;
  }
  if (state.historyIndex >= state.strokes.length) return;
  state.historyIndex += 1;
  afterHistoryChange();
}

/**
 * 清空：保留完整笔迹数组，将 historyIndex 置 0，并记录清空前的可见数量。
 * 撤销可恢复到清空前的 historyIndex，重做可再次清空；新笔迹或更早的撤销会结束该分支。
 */
function clearPage() {
  commitTextEditor();
  discardActiveDraw();
  if (state.historyIndex === 0) return;
  setActiveClearUndoIndex(state.historyIndex);
  state.historyIndex = 0;
  afterHistoryChange();
}

/* ==========================================================================
   7. 渲染与空状态
   ========================================================================== */

function renderCanvas() {
  const visibleStrokes = state.strokes.slice(0, state.historyIndex);
  const preview = gesture?.type === 'draw' ? gesture.stroke : null;
  redrawAll(dom.canvas, visibleStrokes, state.viewport, { preview });
  updateEmptyHint();
}

function renderNow() {
  if (renderFrame !== null) {
    cancelAnimationFrame(renderFrame);
    renderFrame = null;
  }
  renderCanvas();
}

function requestRender() {
  if (renderFrame !== null) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = null;
    renderCanvas();
  });
}

function updateEmptyHint() {
  const show =
    state.historyIndex === 0 &&
    textEditor === null &&
    gesture === null &&
    pointers.size === 0;
  dom.emptyHint.classList.toggle('is-hidden', !show);
}

/* ==========================================================================
   8. 持久化：500ms 防抖 + 配额错误提示
   ========================================================================== */

function setSaveStatus(text, tone = 'idle') {
  dom.saveStatus.textContent = text;
  dom.saveStatus.classList.toggle('is-saving', tone === 'saving');
  dom.saveStatus.classList.toggle('is-error', tone === 'error');
}

let saveTimer = null;
let stateRevision = 0;
let lastSavedRevision = 0;

function scheduleSave() {
  stateRevision += 1;
  setSaveStatus('保存中…', 'saving');
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void persist(stateRevision);
  }, SAVE_DEBOUNCE_MS);
}

async function persist(targetRevision) {
  syncActivePageFromState();

  let result;
  try {
    result = await saveState({
      pages: state.pages,
      currentPageId: state.currentPageId,
    });
  } catch (error) {
    result = { ok: false, reason: 'error', error };
  }

  if (result.ok) {
    lastSavedRevision = Math.max(lastSavedRevision, targetRevision);
    if (targetRevision === stateRevision) {
      if (result.persistent === false) {
        setSaveStatus('仅本次会话', 'saving');
      } else {
        setSaveStatus('已保存', 'idle');
      }
    }
  } else if (targetRevision === stateRevision) {
    if (result.reason === 'quota') {
      setSaveStatus('存储已满', 'error');
    } else {
      setSaveStatus('保存失败', 'error');
    }
  }

  return result;
}

/** 页面隐藏/刷新前立即落盘（localStorage adapter 的 write 在调用栈内同步完成） */
function flushSave() {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (lastSavedRevision < stateRevision) {
    void persist(stateRevision);
  }
}

/* ==========================================================================
   9. 尺寸适配
   ========================================================================== */

function scheduleResize() {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    applyResize();
  });
}

function applyResize() {
  resizeCanvas(dom.canvas);
  renderNow();
  positionTextEditor();
}

function setupResizeHandling() {
  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleResize);
    resizeObserver.observe(dom.stage);
  }
}

/* ==========================================================================
   10. 内联文字输入框（只用 textContent / value，杜绝 innerHTML）
   ========================================================================== */

function positionTextEditor() {
  if (!textEditor) return;
  const { input, base } = textEditor;
  const point = toCssCoords(base.x, base.y, state.viewport);
  const stageWidth = dom.stage.clientWidth;
  const stageHeight = dom.stage.clientHeight;
  const visualFontSize = clamp(base.fontSize * state.viewport.scale, 14, 96);
  const estimatedHeight = visualFontSize * 1.25 + 12;

  input.style.fontSize = `${visualFontSize}px`;
  input.style.left = `${clamp(point.x, 6, Math.max(6, stageWidth - 168))}px`;
  input.style.top = `${clamp(point.y, 6, Math.max(6, stageHeight - estimatedHeight - 6))}px`;
}

function openTextEditor(event) {
  const world = toCanvasCoords(event.clientX, event.clientY, dom.canvas, state.viewport);
  const base = {
    tool: 'text',
    color: state.color,
    fontSize: state.lineWidth * TEXT_FONT_SIZE_FACTOR,
    x: world.x,
    y: world.y,
  };

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'text-editor';
  input.maxLength = MAX_TEXT_LENGTH;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = '输入文字，Enter 确认';
  input.setAttribute('aria-label', '输入文字，按 Enter 确认，按 Esc 取消');
  input.style.color = base.color;

  dom.stage.append(input);
  textEditor = { input, pageId: state.currentPageId, base };
  positionTextEditor();

  input.addEventListener('keydown', handleTextEditorKeyDown);
  input.addEventListener('blur', () => {
    if (textEditor && textEditor.input === input) {
      commitTextEditor();
    }
  });

  input.focus({ preventScroll: true });
  updateEmptyHint();
}

function handleTextEditorKeyDown(event) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    event.stopPropagation();
    commitTextEditor();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    cancelTextEditor();
  }
}

function finishTextEditor(save) {
  const editor = textEditor;
  if (!editor) return;
  textEditor = null;
  const rawValue = editor.input.value;
  editor.input.remove();

  if (!save) {
    renderNow();
    return;
  }

  const text = rawValue.replace(/[\r\n]+/g, ' ').trim();
  if (!text || state.currentPageId !== editor.pageId) {
    renderNow();
    return;
  }

  commitStroke({ ...editor.base, tool: 'text', text });
}

function commitTextEditor() {
  finishTextEditor(true);
}

function cancelTextEditor() {
  finishTextEditor(false);
}

/* ==========================================================================
   11. 指针手势：绘制、平移、双指捏合
   ========================================================================== */

function capturePointer(pointerId) {
  try {
    dom.canvas.setPointerCapture(pointerId);
  } catch {
    // 少数环境（如合成事件）不支持捕获，忽略即可
  }
}

function releasePointer(pointerId) {
  try {
    if (dom.canvas.hasPointerCapture(pointerId)) {
      dom.canvas.releasePointerCapture(pointerId);
    }
  } catch {
    // 指针已失效时忽略
  }
}

function getTouchPointerIds() {
  const ids = [];
  for (const pointer of pointers.values()) {
    if (pointer.pointerType === 'touch') ids.push(pointer.id);
  }
  return ids;
}

/** 两指中点的容器 CSS 坐标与两指距离 */
function getPairGeometry(ids) {
  const first = pointers.get(ids[0]);
  const second = pointers.get(ids[1]);
  if (!first || !second) return null;
  const a = toLocalCssPoint(first.clientX, first.clientY, dom.canvas);
  const b = toLocalCssPoint(second.clientX, second.clientY, dom.canvas);
  return {
    mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

function startPinch(ids) {
  const geometry = getPairGeometry(ids);
  if (!geometry) {
    gesture = null;
    return;
  }
  gesture = {
    type: 'pinch',
    pointerIds: [ids[0], ids[1]],
    startMid: geometry.mid,
    startDistance: Math.max(geometry.distance, 1),
    startViewport: createViewport(state.viewport),
  };
  updateCursor();
}

function beginPan(event) {
  gesture = {
    type: 'pan',
    pointerId: event.pointerId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startViewport: createViewport(state.viewport),
  };
  updateCursor();
}

function beginDraw(event) {
  const world = toCanvasCoords(event.clientX, event.clientY, dom.canvas, state.viewport);
  const tool = state.tool;

  let stroke;
  if (tool === 'pen' || tool === 'eraser') {
    stroke = {
      tool,
      color: state.color,
      lineWidth: state.lineWidth,
      points: [{ x: world.x, y: world.y }],
    };
  } else if (isShapeTool(tool)) {
    stroke = {
      tool,
      color: state.color,
      lineWidth: state.lineWidth,
      x1: world.x,
      y1: world.y,
      x2: world.x,
      y2: world.y,
    };
  } else {
    return;
  }

  gesture = { type: 'draw', pointerId: event.pointerId, stroke };
  updateEmptyHint();
  requestRender();
}

/** 将一次指针采样写入当前绘制中的笔迹 */
function appendStrokePoint(stroke, event) {
  const world = toCanvasCoords(event.clientX, event.clientY, dom.canvas, state.viewport);

  if (stroke.tool === 'pen' || stroke.tool === 'eraser') {
    const points = stroke.points;
    const last = points[points.length - 1];
    // 过滤完全重合的采样，减少无效贝塞尔段
    if (last && Math.hypot(world.x - last.x, world.y - last.y) < 0.01) return;
    points.push({ x: world.x, y: world.y });
    return;
  }

  if (isShapeTool(stroke.tool)) {
    stroke.x2 = world.x;
    stroke.y2 = world.y;
  }
}

/** 确认当前绘制手势并写入历史；返回是否提交了笔迹 */
function completeActiveDraw() {
  if (gesture?.type !== 'draw') return false;
  const stroke = gesture.stroke;
  gesture = null;
  const committed = commitStroke(stroke);
  if (!committed) {
    renderNow();
  }
  updateCursor();
  return committed;
}

/** 放弃当前绘制手势（不写入历史） */
function discardActiveDraw() {
  if (gesture?.type !== 'draw') return;
  gesture = null;
  updateCursor();
  requestRender();
}

/** 窗口失焦或切换页面时清理所有指针捕获与手势 */
function cancelPointerInteractions({ saveViewport = false } = {}) {
  const hadViewportGesture = gesture?.type === 'pan' || gesture?.type === 'pinch';
  for (const pointerId of Array.from(pointers.keys())) {
    releasePointer(pointerId);
  }
  pointers.clear();
  gesture = null;
  touchLocked = false;
  spacePressed = false;
  updateCursor();
  updateEmptyHint();
  if (saveViewport && hadViewportGesture) {
    syncActivePageFromState();
    scheduleSave();
  }
  requestRender();
}

function handlePointerDown(event) {
  // 右键保留浏览器菜单；其它键继续
  if (event.pointerType === 'mouse' && event.button === 2) return;

  // 让工具栏/输入框失焦（触发正在编辑的文字或页名提交），使后续空格平移不被按钮截获
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement && activeElement !== document.body) {
    activeElement.blur();
  }
  if (textEditor) commitTextEditor();

  const pointerId = event.pointerId;
  pointers.set(pointerId, {
    id: pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
    pointerType: event.pointerType,
  });
  capturePointer(pointerId);

  if (event.pointerType === 'touch') {
    const touchIds = getTouchPointerIds();

    // 已有双指捏合时，第三指只捕获不参与计算
    if (gesture?.type === 'pinch') {
      if (event.cancelable) event.preventDefault();
      return;
    }

    // 第二指落下：放弃进行中的绘制，进入捏合（缩放 + 平移）
    if (touchIds.length >= 2) {
      if (gesture?.type === 'draw' || gesture?.type === 'pan') {
        gesture = null;
      }
      touchLocked = false;
      startPinch(touchIds.slice(0, 2));
      updateEmptyHint();
      if (event.cancelable) event.preventDefault();
      return;
    }

    // 捏合后残留的单指：在抬起前不再触发绘制
    if (touchLocked || gesture) {
      return;
    }
  }

  if (gesture) return;

  const isMiddlePan = event.pointerType === 'mouse' && event.button === 1;
  const isSpacePan = event.pointerType !== 'touch' && spacePressed && event.button === 0;
  if (isMiddlePan || isSpacePan) {
    beginPan(event);
    if (event.cancelable) event.preventDefault();
    return;
  }

  if (event.button !== 0) return;

  if (state.tool === 'text') {
    openTextEditor(event);
    if (event.cancelable) event.preventDefault();
    return;
  }

  beginDraw(event);
  if (event.cancelable) event.preventDefault();
}

function handlePointerMove(event) {
  const pointerId = event.pointerId;
  const tracked = pointers.get(pointerId);
  if (tracked) {
    tracked.clientX = event.clientX;
    tracked.clientY = event.clientY;
  }

  if (!gesture) return;

  if (gesture.type === 'pinch') {
    if (!gesture.pointerIds.includes(pointerId)) return;
    const geometry = getPairGeometry(gesture.pointerIds);
    if (!geometry) return;
    const nextViewport = pinchViewportAt(
      gesture.startViewport,
      gesture.startMid,
      gesture.startDistance,
      geometry.mid,
      geometry.distance,
    );
    updateViewport(nextViewport);
    requestRender();
    if (event.cancelable) event.preventDefault();
    return;
  }

  if (gesture.pointerId !== pointerId) return;

  if (gesture.type === 'pan') {
    const nextViewport = {
      scale: gesture.startViewport.scale,
      offsetX: gesture.startViewport.offsetX + (event.clientX - gesture.startClientX),
      offsetY: gesture.startViewport.offsetY + (event.clientY - gesture.startClientY),
    };
    updateViewport(nextViewport);
    requestRender();
    if (event.cancelable) event.preventDefault();
    return;
  }

  if (gesture.type === 'draw') {
    const coalesced =
      typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : null;
    if (coalesced && coalesced.length > 0) {
      for (const sample of coalesced) {
        appendStrokePoint(gesture.stroke, sample);
      }
    } else {
      appendStrokePoint(gesture.stroke, event);
    }
    requestRender();
    if (event.cancelable) event.preventDefault();
  }
}

function cleanupTouchLock(pointerType) {
  if (pointerType === 'touch' && getTouchPointerIds().length === 0) {
    touchLocked = false;
  }
}

function handlePointerEnd(event) {
  const pointerId = event.pointerId;
  const info = pointers.get(pointerId);
  const pointerType = event.pointerType || info?.pointerType || 'mouse';
  const isCancel = event.type === 'pointercancel';

  // 1) 绘制结束
  if (gesture?.type === 'draw' && gesture.pointerId === pointerId) {
    if (!isCancel) {
      appendStrokePoint(gesture.stroke, event);
    }
    pointers.delete(pointerId);
    releasePointer(pointerId);

    if (isCancel) {
      gesture = null;
      updateCursor();
      renderNow();
    } else {
      completeActiveDraw();
    }
    cleanupTouchLock(pointerType);
    updateEmptyHint();
    return;
  }

  // 2) 平移结束
  if (gesture?.type === 'pan' && gesture.pointerId === pointerId) {
    pointers.delete(pointerId);
    releasePointer(pointerId);
    gesture = null;
    syncActivePageFromState();
    scheduleSave();
    cleanupTouchLock(pointerType);
    updateCursor();
    updateEmptyHint();
    return;
  }

  // 3) 捏合中抬起一根参与计算的手指
  if (gesture?.type === 'pinch' && gesture.pointerIds.includes(pointerId)) {
    pointers.delete(pointerId);
    releasePointer(pointerId);
    const remaining = getTouchPointerIds();
    if (remaining.length >= 2) {
      // 还有至少两指在屏幕上：用剩余两指重新锚定，继续捏合
      startPinch(remaining.slice(0, 2));
    } else {
      gesture = null;
      touchLocked = remaining.length > 0;
      syncActivePageFromState();
      scheduleSave();
      updateCursor();
      updateEmptyHint();
    }
    return;
  }

  // 4) 额外手指、残留锁定手指、文字工具点击，或已被取消/导出的手势留下的指针
  pointers.delete(pointerId);
  releasePointer(pointerId);
  cleanupTouchLock(pointerType);
  updateCursor();
  updateEmptyHint();
}

/* ==========================================================================
   12. 滚轮缩放、重置视图、导出 PNG
   ========================================================================== */

function handleWheel(event) {
  event.preventDefault();

  // 绘制/平移/捏合过程中忽略滚轮，避免同一笔迹混用不同视口坐标系
  if (gesture) return;

  if (textEditor) commitTextEditor();

  const unit =
    event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? dom.stage.clientHeight : 1;
  const delta = clamp(event.deltaY * unit, -240, 240);
  if (!Number.isFinite(delta) || delta === 0) return;

  const factor = Math.exp(-delta * 0.0016);
  const local = toLocalCssPoint(event.clientX, event.clientY, dom.canvas);
  const nextViewport = zoomViewportAt(state.viewport, factor, local.x, local.y);
  if (nextViewport.scale === state.viewport.scale) return;

  updateViewport(nextViewport);
  requestRender();
  scheduleSave();
}

function resetView() {
  if (textEditor) commitTextEditor();
  updateViewport(createViewport());
  renderNow();
  scheduleSave();
}

function showToast(message, duration = 1800) {
  dom.toast.textContent = message;
  dom.toast.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastTimer = null;
    dom.toast.hidden = true;
  }, duration);
}

/**
 * 导出当前页可见笔迹。
 * 若用户正按住指针绘制（例如触屏多点操作），先结束当前笔迹再导出。
 */
async function handleExport() {
  if (exporting) return;

  commitTextEditor();
  if (gesture?.type === 'draw') {
    completeActiveDraw();
  }

  exporting = true;
  dom.exportBtn.disabled = true;
  dom.exportBtn.setAttribute('aria-busy', 'true');
  dom.exportBtnLabel.textContent = '导出中…';

  try {
    // 让按钮文案先完成一次绘制，再开始同步离屏渲染
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const visibleStrokes = state.strokes.slice(0, state.historyIndex);
    const info = await exportPNG(dom.canvas, visibleStrokes, {
      dpr: getCanvasDpr(dom.canvas),
    });
    showToast(info.method === 'dataurl' ? 'PNG 已导出（兼容模式）' : 'PNG 已导出');
  } catch (error) {
    console.error('导出 PNG 失败', error);
    showToast('导出失败，请重试', 2400);
  } finally {
    exporting = false;
    dom.exportBtn.disabled = false;
    dom.exportBtn.removeAttribute('aria-busy');
    dom.exportBtnLabel.textContent = '导出 PNG';
  }
}

/* ==========================================================================
   13. 光标、键盘快捷键、生命周期
   ========================================================================== */

function updateCursor() {
  let cursor = 'draw';
  if (gesture?.type === 'pan' || gesture?.type === 'pinch') {
    cursor = 'panning';
  } else if (gesture?.type === 'draw') {
    cursor = 'draw';
  } else if (spacePressed) {
    cursor = 'pan';
  } else if (state.tool === 'text') {
    cursor = 'text';
  }
  dom.stage.dataset.cursor = cursor;
}

function matchesSelector(target, selector) {
  return target instanceof Element && target.closest(selector) !== null;
}

function handleKeyDown(event) {
  const editable = matchesSelector(event.target, EDITABLE_SELECTOR);
  const code = event.code;
  const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';

  // 空格：仅当焦点不在可编辑控件/按钮上时进入“空格 + 拖拽平移”
  if (code === 'Space' || key === ' ') {
    if (
      editable ||
      matchesSelector(event.target, SPACE_BLOCKING_SELECTOR) ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    if (!spacePressed) {
      spacePressed = true;
      updateCursor();
    }
    return;
  }

  const hasPrimaryModifier = event.ctrlKey || event.metaKey;

  // Ctrl/Cmd+Z 撤销；Ctrl/Cmd+Shift+Z 重做
  if (hasPrimaryModifier && !event.altKey && (code === 'KeyZ' || key === 'z')) {
    if (editable) return;
    event.preventDefault();
    if (event.shiftKey) {
      redo();
    } else {
      undo();
    }
    return;
  }

  // 额外兼容 Ctrl+Y 重做
  if (
    hasPrimaryModifier &&
    !event.altKey &&
    !event.shiftKey &&
    (code === 'KeyY' || key === 'y')
  ) {
    if (editable) return;
    event.preventDefault();
    redo();
    return;
  }

  if (editable || hasPrimaryModifier || event.altKey) return;

  // 单键工具切换：B / E / L / R / C / T
  const tool =
    TOOL_SHORTCUT_CODES[code] ||
    TOOL_ORDER.find((id) => TOOL_DEFINITIONS[id].shortcut === key);
  if (tool) {
    event.preventDefault();
    setTool(tool);
  }
}

function handleKeyUp(event) {
  if (event.code !== 'Space' && event.key !== ' ') return;
  if (!spacePressed) return;

  const targetBlocksSpace =
    matchesSelector(event.target, EDITABLE_SELECTOR) ||
    matchesSelector(event.target, SPACE_BLOCKING_SELECTOR);
  spacePressed = false;
  if (!targetBlocksSpace) {
    event.preventDefault();
  }
  updateCursor();
}

function handleWindowBlur() {
  cancelPointerInteractions({ saveViewport: true });
  requestRender();
}

function bindCanvasEvents() {
  dom.canvas.addEventListener('pointerdown', handlePointerDown);
  dom.canvas.addEventListener('pointermove', handlePointerMove);
  dom.canvas.addEventListener('pointerup', handlePointerEnd);
  dom.canvas.addEventListener('pointercancel', handlePointerEnd);
  dom.canvas.addEventListener('wheel', handleWheel, { passive: false });
  // 阻止中键点击触发浏览器自动滚动/新标签行为
  dom.canvas.addEventListener('auxclick', (event) => {
    if (event.button === 1) event.preventDefault();
  });
}

function bindKeyboardEvents() {
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
}

function bindLifecycleEvents() {
  window.addEventListener('blur', handleWindowBlur);
  window.addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
}

/* 启动应用 */
void init();
