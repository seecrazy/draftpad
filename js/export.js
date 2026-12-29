/**
 * export.js
 * 将当前草稿渲染到离屏 Canvas 并下载 PNG。
 * 导出忽略 viewport，始终输出逻辑坐标 1:1 的原始内容。
 */

import { PAPER_COLOR, drawStroke } from './tools.js';
import { getCanvasDpr } from './canvas.js';

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** 生成形如 draftpad-20261229-073501.png 的本地时间文件名 */
export function formatExportFilename(date = new Date()) {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hour = pad2(date.getHours());
  const minute = pad2(date.getMinutes());
  const second = pad2(date.getSeconds());
  return `draftpad-${year}${month}${day}-${hour}${minute}${second}.png`;
}

/**
 * 在离屏 Canvas 上重绘导出内容。
 * 步骤：纸张底色 -> dpr 缩放的源内容（含 destination-out 橡皮）-> destination-over 补回底色。
 * 最后一步保证橡皮擦出的透明区域在 PNG 中仍呈现 #fffef7 纸张色，而不是透明洞。
 */
function renderExportCanvas(sourceCanvas, strokes, dpr) {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('无法创建导出画布上下文');

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = PAPER_COLOR;
  ctx.fillRect(0, 0, out.width, out.height);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of strokes) {
    drawStroke(ctx, stroke);
  }

  // 橡皮使用 destination-out 后，透明处用 destination-over 在底层补回纸张色
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = PAPER_COLOR;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.globalCompositeOperation = 'source-over';

  return out;
}

/** 优先 toBlob；返回 null 或抛错时由调用方降级到 toDataURL */
function canvasToBlob(canvas) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    try {
      canvas.toBlob((blob) => resolve(blob || null), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

function triggerDownload(href, filename) {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

/**
 * 导出全部传入笔迹为 PNG 并触发浏览器下载。
 *
 * @param {HTMLCanvasElement} canvas 当前主画布（用于取得像素尺寸与 dpr）
 * @param {Array} strokes 需要导出的笔迹（调用方传入当前可见部分）
 * @param {{ dpr?: number, date?: Date }} [options]
 * @returns {Promise<{ ok: true, method: 'blob' | 'dataurl', filename: string, blob: Blob | null }>}
 */
export async function exportPNG(canvas, strokes, options = {}) {
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new TypeError('exportPNG 需要传入 HTMLCanvasElement');
  }
  const visibleStrokes = Array.isArray(strokes) ? strokes : [];
  const dpr = Number.isFinite(options.dpr) && options.dpr > 0 ? options.dpr : getCanvasDpr(canvas);
  const date = options.date instanceof Date ? options.date : new Date();
  const filename = formatExportFilename(date);
  const out = renderExportCanvas(canvas, visibleStrokes, dpr);

  const blob = await canvasToBlob(out);
  let href = '';
  let objectUrl = '';
  let method = 'blob';

  if (blob) {
    objectUrl = URL.createObjectURL(blob);
    href = objectUrl;
  } else {
    // 降级：toBlob 返回 null 时直接使用 data URL 下载
    method = 'dataurl';
    href = out.toDataURL('image/png');
    if (!href || href === 'data:,') {
      throw new Error('无法生成 PNG 数据');
    }
  }

  triggerDownload(href, filename);

  if (objectUrl) {
    // 稍后释放，避免部分浏览器在下载启动前 URL 已失效
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  return { ok: true, method, filename, blob };
}
