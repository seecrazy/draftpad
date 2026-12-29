/**
 * storage.js
 * v2 多页持久化（key: draftpad:v2）、v1 自动迁移、配额错误识别与可替换 adapter。
 *
 * 对外 API：
 *   saveState(strokesOrSnapshot, options?)  // 传入 strokes 数组或 { pages, currentPageId }
 *   loadState()                             // 返回 { version, currentPageId, pages } 或 null
 *   clearState()                            // 清除 v2 与 v1 数据
 *   setStorageAdapter(adapter)              // 注入自定义后端（如 IndexedDB）
 *
 * adapter 接口（方法可同步，也可返回 Promise）：
 *   { read(key), write(key, value), remove(key), persistent?: boolean }
 */

import { createViewport, normalizeStroke } from './tools.js';

export const STORAGE_KEY = 'draftpad:v2';
export const LEGACY_STORAGE_KEY = 'draftpad:v1';
export const STORAGE_VERSION = 2;
export const SAVE_DEBOUNCE_MS = 500;
export const MAX_PAGE_NAME_LENGTH = 24;

/* ----------------------------- Adapter ----------------------------- */

export function createLocalStorageAdapter(storage) {
  return {
    persistent: true,
    read(key) {
      return storage.getItem(key);
    },
    write(key, value) {
      storage.setItem(key, value);
    },
    remove(key) {
      storage.removeItem(key);
    },
  };
}

function createMemoryAdapter() {
  const memory = new Map();
  return {
    persistent: false,
    read(key) {
      return memory.has(key) ? memory.get(key) : null;
    },
    write(key, value) {
      memory.set(key, String(value));
    },
    remove(key) {
      memory.delete(key);
    },
  };
}

function detectDefaultAdapter() {
  if (typeof window === 'undefined') return createMemoryAdapter();
  try {
    const storage = window.localStorage;
    const probeKey = '__draftpad_probe__';
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return createLocalStorageAdapter(storage);
  } catch {
    // 隐私模式或沙箱 iframe 中 localStorage 不可用，降级为内存存储
    return createMemoryAdapter();
  }
}

let currentAdapter = detectDefaultAdapter();

function isValidAdapter(adapter) {
  return (
    adapter !== null &&
    typeof adapter === 'object' &&
    typeof adapter.read === 'function' &&
    typeof adapter.write === 'function' &&
    typeof adapter.remove === 'function'
  );
}

/** 替换存储后端，便于测试或未来切换 IndexedDB */
export function setStorageAdapter(adapter) {
  if (!isValidAdapter(adapter)) {
    throw new TypeError('storage adapter 必须实现 read / write / remove 方法');
  }
  currentAdapter = adapter;
}

export function getStorageAdapter() {
  return currentAdapter;
}

/* ----------------------------- 工具函数 ----------------------------- */

export function createPageId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `page-${crypto.randomUUID()}`;
  }
  return `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isQuotaError(error) {
  if (!error) return false;
  const name = String(error.name || '');
  const message = String(error.message || '');
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 ||
    error.code === 1014 ||
    /quota/i.test(message)
  );
}

function classifyFailure(error) {
  return {
    ok: false,
    reason: isQuotaError(error) ? 'quota' : 'error',
    error,
  };
}

function safeParse(raw) {
  if (typeof raw !== 'string') return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function cleanPageName(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return Array.from(cleaned).slice(0, MAX_PAGE_NAME_LENGTH).join('');
}

function uniquePageId(candidate, usedIds) {
  let id =
    typeof candidate === 'string' && candidate.trim()
      ? candidate.trim().slice(0, 80)
      : createPageId();
  while (usedIds.has(id)) {
    id = createPageId();
  }
  usedIds.add(id);
  return id;
}

/* ----------------------------- 归一化 ----------------------------- */

function normalizePage(raw, index, usedIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const rawStrokes = Array.isArray(raw.strokes) ? raw.strokes : [];
  const strokes = [];
  for (const item of rawStrokes) {
    const clean = normalizeStroke(item);
    if (clean) strokes.push(clean);
  }

  let historyIndex = strokes.length;
  if (Number.isInteger(raw.historyIndex)) {
    historyIndex = Math.min(strokes.length, Math.max(0, raw.historyIndex));
  }

  // 清空操作的可撤销锚点：
  //  - historyIndex === 0 且 clearUndoIndex = k>0：刚清空，撤销可恢复 k 条
  //  - historyIndex === k 且 clearUndoIndex = k：已撤销清空，重做可再次清空
  // 其它组合视为无效锚点，自动丢弃。
  let clearUndoIndex = null;
  if (
    Number.isInteger(raw.clearUndoIndex) &&
    raw.clearUndoIndex > 0 &&
    raw.clearUndoIndex <= strokes.length &&
    (historyIndex === 0 || historyIndex === raw.clearUndoIndex)
  ) {
    clearUndoIndex = raw.clearUndoIndex;
  }

  return {
    id: uniquePageId(raw.id, usedIds),
    name: cleanPageName(raw.name, `第 ${index + 1} 页`),
    strokes,
    historyIndex,
    clearUndoIndex,
    viewport: createViewport(raw.viewport),
  };
}

/**
 * 将任意反序列化结果归一化为完整 v2 文档。
 * 非法输入返回 null，绝不抛出，避免损坏的 localStorage 阻断启动。
 */
export function normalizeDocument(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.pages)) return null;

  const usedIds = new Set();
  const pages = [];
  raw.pages.forEach((item, index) => {
    const page = normalizePage(item, index, usedIds);
    if (page) pages.push(page);
  });
  if (pages.length === 0) return null;

  const requestedId = typeof raw.currentPageId === 'string' ? raw.currentPageId : '';
  const currentPageId = pages.some((page) => page.id === requestedId)
    ? requestedId
    : pages[0].id;

  return { version: STORAGE_VERSION, currentPageId, pages };
}

/**
 * 将 saveState 的入参转换为 v2 文档。
 * 1) 数组：兼容 saveState(strokes) 旧签名，生成单页文档；
 * 2) 快照：{ pages, currentPageId }，保存完整多页结构。
 */
export function buildDocument(strokesOrSnapshot, options = {}) {
  if (Array.isArray(strokesOrSnapshot)) {
    const rawPage = {
      id: options.id || 'page-1',
      name: options.name || '第 1 页',
      strokes: strokesOrSnapshot,
      historyIndex: Number.isInteger(options.historyIndex)
        ? options.historyIndex
        : strokesOrSnapshot.length,
      clearUndoIndex: options.clearUndoIndex ?? null,
      viewport: options.viewport,
    };
    const doc = normalizeDocument({
      version: STORAGE_VERSION,
      pages: [rawPage],
      currentPageId: rawPage.id,
    });
    if (!doc) throw new TypeError('无法序列化笔迹数据');
    return doc;
  }

  if (strokesOrSnapshot && typeof strokesOrSnapshot === 'object') {
    const doc = normalizeDocument(strokesOrSnapshot);
    if (!doc) throw new TypeError('无法序列化页面数据');
    return doc;
  }

  throw new TypeError('saveState 需要笔迹数组或 { pages, currentPageId } 快照');
}

/* ----------------------------- 写入 / 读取 ----------------------------- */

/**
 * 保存当前草稿到 localStorage。
 * 对同步 adapter 会在此调用栈内立即完成写入（利于 pagehide 时落盘）；
 * 对异步 adapter 则返回 Promise 结果。
 *
 * @returns {Promise<{ok: true, persistent: boolean} | {ok: false, reason: 'quota' | 'error' | 'invalid', error?: unknown}>}
 */
export function saveState(strokesOrSnapshot, options = {}) {
  let raw;
  try {
    raw = JSON.stringify(buildDocument(strokesOrSnapshot, options));
  } catch (error) {
    return Promise.resolve({
      ok: false,
      reason: error instanceof TypeError ? 'invalid' : 'error',
      error,
    });
  }

  let writeResult;
  try {
    writeResult = currentAdapter.write(STORAGE_KEY, raw);
  } catch (error) {
    return Promise.resolve(classifyFailure(error));
  }

  return Promise.resolve(writeResult).then(
    () => ({ ok: true, persistent: currentAdapter.persistent !== false }),
    (error) => classifyFailure(error),
  );
}

function migrateLegacy(rawV1) {
  const parsed = safeParse(rawV1);
  let rawStrokes = null;
  let rawViewport = null;

  if (Array.isArray(parsed)) {
    rawStrokes = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.strokes)) {
    rawStrokes = parsed.strokes;
    rawViewport = parsed.viewport ?? null;
  }
  if (!rawStrokes) return null;

  const page = {
    id: 'page-1',
    name: '第 1 页',
    strokes: rawStrokes,
    historyIndex: rawStrokes.length,
    clearUndoIndex: null,
    viewport: rawViewport,
  };
  return normalizeDocument({
    version: STORAGE_VERSION,
    pages: [page],
    currentPageId: page.id,
  });
}

/**
 * 读取草稿。优先读取 v2；v2 不存在或损坏时尝试迁移 v1（单页），
 * 迁移成功后写入 v2 并移除 v1。没有可用数据时返回 null。
 */
export async function loadState() {
  let rawV2 = null;
  try {
    rawV2 = await currentAdapter.read(STORAGE_KEY);
  } catch {
    rawV2 = null;
  }

  if (rawV2) {
    const doc = normalizeDocument(safeParse(rawV2));
    if (doc) return doc;
  }

  let rawV1 = null;
  try {
    rawV1 = await currentAdapter.read(LEGACY_STORAGE_KEY);
  } catch {
    rawV1 = null;
  }
  if (!rawV1) return null;

  const migrated = migrateLegacy(rawV1);
  if (!migrated) return null;

  // 迁移失败（例如配额已满）时仍返回迁移结果，保留旧 key，下次启动可重试
  const saved = await saveState(migrated);
  if (saved.ok) {
    try {
      await currentAdapter.remove(LEGACY_STORAGE_KEY);
    } catch {
      // 旧 key 清理失败不影响已迁移数据的读取
    }
  }
  return migrated;
}

/** 清除 v2 与 v1 存储（用于重置/测试；界面“清空”按钮保留历史，不走这里） */
export async function clearState() {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => currentAdapter.remove(STORAGE_KEY)),
    Promise.resolve().then(() => currentAdapter.remove(LEGACY_STORAGE_KEY)),
  ]);
  const rejected = results.find((item) => item.status === 'rejected');
  if (rejected) return classifyFailure(rejected.reason);
  return { ok: true };
}
