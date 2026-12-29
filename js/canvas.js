/**
 * canvas.js
 * 高清画布尺寸管理、坐标换算、视口变换与整幅重绘。
 * 所有坐标换算都同时考虑 devicePixelRatio、Canvas CSS 缩放与 viewport。
 */

import { PAPER_COLOR, clampScale, createViewport, drawStroke } from './tools.js';

export { PAPER_COLOR };

/** 记录每个 canvas 最近一次 resize 时的 dpr 等信息 */
const metricsByCanvas = new WeakMap();

function getDevicePixelRatio() {
  if (typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)) {
    return window.devicePixelRatio || 1;
  }
  return 1;
}

/**
 * 按 devicePixelRatio 调整 Canvas 后备缓冲区尺寸。
 * CSS 尺寸由样式表（100%）控制，这里只改 width/height 属性，不写内联 style。
 */
export function resizeCanvas(canvas, cssWidth, cssHeight) {
  const rect = canvas.getBoundingClientRect();
  let width = Number.isFinite(cssWidth) ? cssWidth : rect.width;
  let height = Number.isFinite(cssHeight) ? cssHeight : rect.height;

  if (!(width > 0)) width = canvas.parentElement?.clientWidth || 1;
  if (!(height > 0)) height = canvas.parentElement?.clientHeight || 1;

  const dpr = getDevicePixelRatio();
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));

  const metrics = { dpr, cssWidth: width, cssHeight: height };
  metricsByCanvas.set(canvas, metrics);
  return metrics;
}

/**
 * 取得当前画布对应的 dpr。
 * 优先使用 resizeCanvas 记录的值；对未经过 resizeCanvas 的画布，
 * 用 backing store / CSS 宽度推导，仍能覆盖浏览器缩放。
 */
export function getCanvasDpr(canvas) {
  const stored = metricsByCanvas.get(canvas);
  if (stored) return stored.dpr;
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 0 && canvas.width > 0) return canvas.width / rect.width;
  return getDevicePixelRatio();
}

/**
 * 客户端坐标 -> 画布逻辑坐标（世界坐标）。
 *
 * 正向：backingX = dpr * scale * worldX + dpr * offsetX
 * 反向：worldX = (backingX / dpr - offsetX) / scale
 *
 * backingX 通过 (clientX - rect.left) * (canvas.width / rect.width) 得到，
 * 因而同时兼容 dpr 与 CSS 缩放（例如父容器 transform: scale）。
 */
export function toCanvasCoords(clientX, clientY, canvas, viewport) {
  const rect = canvas.getBoundingClientRect();
  const dpr = getCanvasDpr(canvas);
  const scale = clampScale(viewport?.scale);
  const offsetX = Number.isFinite(viewport?.offsetX) ? viewport.offsetX : 0;
  const offsetY = Number.isFinite(viewport?.offsetY) ? viewport.offsetY : 0;

  const backingPerCssX = rect.width > 0 ? canvas.width / rect.width : dpr;
  const backingPerCssY = rect.height > 0 ? canvas.height / rect.height : dpr;
  const backingX = (clientX - rect.left) * backingPerCssX;
  const backingY = (clientY - rect.top) * backingPerCssY;

  return {
    x: (backingX / dpr - offsetX) / scale,
    y: (backingY / dpr - offsetY) / scale,
  };
}

/** 客户端坐标 -> 画布容器内的 CSS 像素坐标（用于文字输入框、缩放锚点） */
export function toLocalCssPoint(clientX, clientY, canvas) {
  const rect = canvas.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

/** 逻辑坐标 -> 画布容器内的 CSS 像素坐标（不含 dpr，直接用于绝对定位） */
export function toCssCoords(x, y, viewport) {
  const scale = clampScale(viewport?.scale);
  const offsetX = Number.isFinite(viewport?.offsetX) ? viewport.offsetX : 0;
  const offsetY = Number.isFinite(viewport?.offsetY) ? viewport.offsetY : 0;
  return { x: x * scale + offsetX, y: y * scale + offsetY };
}

/**
 * 整幅重绘：先以屏幕空间铺满纸张底色，再应用视口变换绘制全部笔迹。
 * preview 为正在输入中的临时笔迹（自由绘制或图形预览），不进入历史。
 */
export function redrawAll(canvas, strokes, viewport, options = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = options.dpr ?? getCanvasDpr(canvas);
  const scale = clampScale(viewport?.scale);
  const offsetX = Number.isFinite(viewport?.offsetX) ? viewport.offsetX : 0;
  const offsetY = Number.isFinite(viewport?.offsetY) ? viewport.offsetY : 0;

  // 1. 重置变换并铺满纸张底色，平移后露出的区域也是纸张色
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.fillStyle = PAPER_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 2. 按需求公式应用视口变换：所有笔迹坐标均为逻辑 CSS 像素
  ctx.setTransform(
    dpr * scale,
    0,
    0,
    dpr * scale,
    dpr * offsetX,
    dpr * offsetY,
  );
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 3. 绘制已确认笔迹与临时预览
  for (const stroke of strokes) {
    drawStroke(ctx, stroke);
  }
  if (options.preview) {
    drawStroke(ctx, options.preview);
  }
}

/**
 * 以 (localX, localY)（画布容器 CSS 坐标）为锚点缩放，返回新的 viewport。
 * 锚点下方的世界坐标在缩放前后保持不动。
 */
export function zoomViewportAt(viewport, factor, localX, localY) {
  const current = createViewport(viewport);
  if (!Number.isFinite(factor) || factor <= 0) {
    return { scale: current.scale, offsetX: current.offsetX, offsetY: current.offsetY };
  }
  const nextScale = clampScale(current.scale * factor);
  if (nextScale === current.scale) {
    return { scale: current.scale, offsetX: current.offsetX, offsetY: current.offsetY };
  }
  const worldX = (localX - current.offsetX) / current.scale;
  const worldY = (localY - current.offsetY) / current.scale;
  return {
    scale: nextScale,
    offsetX: localX - worldX * nextScale,
    offsetY: localY - worldY * nextScale,
  };
}

/**
 * 双指捏合：根据起始/当前双指中点与距离计算新的 viewport。
 * 同时处理缩放与平移：起始中点下方的世界点始终跟随当前中点。
 */
export function pinchViewportAt(startViewport, startMid, startDistance, currentMid, currentDistance) {
  const start = createViewport(startViewport);
  if (!(startDistance > 0) || !Number.isFinite(currentDistance)) {
    return { scale: start.scale, offsetX: start.offsetX, offsetY: start.offsetY };
  }
  const ratio = Math.max(currentDistance, 0.0001) / startDistance;
  const nextScale = clampScale(start.scale * ratio);
  const worldX = (startMid.x - start.offsetX) / start.scale;
  const worldY = (startMid.y - start.offsetY) / start.scale;
  return {
    scale: nextScale,
    offsetX: currentMid.x - worldX * nextScale,
    offsetY: currentMid.y - worldY * nextScale,
  };
}
