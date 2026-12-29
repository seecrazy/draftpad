/**
 * tools.js
 * 工具元数据、常量、几何/颜色归一化与笔迹绘制原语。
 * 本模块不依赖 DOM 事件，可同时被画布渲染、导出与持久化复用。
 */

export const PAPER_COLOR = '#fffef7';

export const WIDTH_MIN = 2;
export const WIDTH_MAX = 30;
export const DEFAULT_LINE_WIDTH = 6;
export const ERASER_WIDTH_FACTOR = 1.8;
export const TEXT_FONT_SIZE_FACTOR = 4;
export const MAX_TEXT_LENGTH = 200;

export const SCALE_MIN = 0.2;
export const SCALE_MAX = 5;

export const TEXT_FONT_FAMILY =
  '"Kaiti SC", "STKaiti", "KaiTi", "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive';

/** 工具栏顺序与可访问性文案 */
export const TOOL_DEFINITIONS = Object.freeze({
  pen: { id: 'pen', label: '画笔', shortcut: 'b' },
  eraser: { id: 'eraser', label: '橡皮', shortcut: 'e' },
  line: { id: 'line', label: '直线', shortcut: 'l' },
  rect: { id: 'rect', label: '矩形', shortcut: 'r' },
  circle: { id: 'circle', label: '圆形', shortcut: 'c' },
  text: { id: 'text', label: '文字', shortcut: 't' },
});

export const TOOL_ORDER = Object.freeze(['pen', 'eraser', 'line', 'rect', 'circle', 'text']);

export const COLORS = Object.freeze([
  { value: '#1e293b', name: '墨黑' },
  { value: '#e11d48', name: '朱红' },
  { value: '#2563eb', name: '靛蓝' },
  { value: '#16a34a', name: '松绿' },
  { value: '#d97706', name: '琥珀' },
]);

const COLOR_SET = new Set(COLORS.map((item) => item.value));
const TOOL_SET = new Set(TOOL_ORDER);
const SHAPE_TOOLS = new Set(['line', 'rect', 'circle']);

export function isTool(value) {
  return TOOL_SET.has(value);
}

export function isShapeTool(tool) {
  return SHAPE_TOOLS.has(tool);
}

export function getToolLabel(tool) {
  return TOOL_DEFINITIONS[tool]?.label ?? '画笔';
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeColor(value) {
  if (typeof value === 'string') {
    const lower = value.toLowerCase();
    if (COLOR_SET.has(lower)) return lower;
  }
  return COLORS[0].value;
}

export function clampScale(value) {
  if (!isFiniteNumber(value)) return 1;
  return clamp(value, SCALE_MIN, SCALE_MAX);
}

/** 生成一份新的默认视口，避免多个页面共享同一个对象引用 */
export function createViewport(source = {}) {
  const input = source && typeof source === 'object' ? source : {};
  const scale = isFiniteNumber(input.scale) ? clampScale(input.scale) : 1;
  const offsetX = isFiniteNumber(input.offsetX) ? input.offsetX : 0;
  const offsetY = isFiniteNumber(input.offsetY) ? input.offsetY : 0;
  return { scale, offsetX, offsetY };
}

/** 允许的画笔/橡皮最小结构校验，损坏的笔迹返回 null */
function normalizePoint(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) return null;
  return { x: raw.x, y: raw.y };
}

/**
 * 清洗单条笔迹，保证从 localStorage 读入的数据可以安全渲染。
 * 结构严格对齐需求：
 *  - 画笔/橡皮：{ tool, color, lineWidth, points }
 *  - 图形：{ tool, color, lineWidth, x1, y1, x2, y2 }
 *  - 文字：{ tool, color, fontSize, x, y, text }
 */
export function normalizeStroke(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const tool = raw.tool;
  if (!isTool(tool)) return null;

  const color = normalizeColor(raw.color);
  const lineWidth = clamp(
    isFiniteNumber(raw.lineWidth) ? raw.lineWidth : DEFAULT_LINE_WIDTH,
    WIDTH_MIN,
    WIDTH_MAX,
  );

  if (tool === 'pen' || tool === 'eraser') {
    if (!Array.isArray(raw.points)) return null;
    const points = [];
    for (const point of raw.points) {
      const clean = normalizePoint(point);
      if (clean) points.push(clean);
    }
    if (points.length === 0) return null;
    return { tool, color, lineWidth, points };
  }

  if (SHAPE_TOOLS.has(tool)) {
    const { x1, y1, x2, y2 } = raw;
    if (![x1, y1, x2, y2].every(isFiniteNumber)) return null;
    return { tool, color, lineWidth, x1, y1, x2, y2 };
  }

  if (tool === 'text') {
    if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) return null;
    if (typeof raw.text !== 'string') return null;
    const text = raw.text.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH);
    if (!text) return null;
    const fontSize = clamp(
      isFiniteNumber(raw.fontSize) && raw.fontSize > 0
        ? raw.fontSize
        : lineWidth * TEXT_FONT_SIZE_FACTOR,
      1,
      1000,
    );
    return { tool: 'text', color, fontSize, x: raw.x, y: raw.y, text };
  }

  return null;
}

/* ----------------------------- 绘制原语 ----------------------------- */

function paintDot(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(radius, 0.01), 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * 自由笔迹：二次贝塞尔 midpoint 平滑。
 * 单击（只有一个点）时画实心圆点；两个点直接连线。
 */
function drawFreehand(ctx, stroke, strokeWidth, color) {
  const { points } = stroke;
  if (!Array.isArray(points) || points.length === 0) return;

  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;

  if (points.length === 1) {
    paintDot(ctx, points[0].x, points[0].y, strokeWidth / 2, color);
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y);
  } else {
    // 以相邻采样点的中点为曲线终点，当前采样点为控制点，得到连续平滑曲线
    for (let i = 1; i < points.length - 1; i += 1) {
      const current = points[i];
      const next = points[i + 1];
      const midX = (current.x + next.x) / 2;
      const midY = (current.y + next.y) / 2;
      ctx.quadraticCurveTo(current.x, current.y, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
  }

  ctx.stroke();
}

/**
 * 绘制单条笔迹。所有样式修改都包在 save/restore 中。
 * 橡皮使用 destination-out 且线宽为保存粗细的 1.8 倍。
 */
export function drawStroke(ctx, stroke) {
  if (!ctx || !stroke) return;
  ctx.save();
  try {
    switch (stroke.tool) {
      case 'pen': {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        drawFreehand(ctx, stroke, stroke.lineWidth, stroke.color);
        break;
      }
      case 'eraser': {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = 1;
        drawFreehand(ctx, stroke, stroke.lineWidth * ERASER_WIDTH_FACTOR, '#000000');
        break;
      }
      case 'line': {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.lineWidth;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(stroke.x1, stroke.y1);
        ctx.lineTo(stroke.x2, stroke.y2);
        ctx.stroke();
        break;
      }
      case 'rect': {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.lineWidth;
        ctx.lineJoin = 'round';
        const x = Math.min(stroke.x1, stroke.x2);
        const y = Math.min(stroke.y1, stroke.y2);
        const width = Math.abs(stroke.x2 - stroke.x1);
        const height = Math.abs(stroke.y2 - stroke.y1);
        ctx.strokeRect(x, y, width, height);
        break;
      }
      case 'circle': {
        // 圆心为起点，半径为起点到当前点的距离
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.lineWidth;
        const radius = Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1);
        ctx.beginPath();
        ctx.arc(stroke.x1, stroke.y1, Math.max(radius, 0.01), 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'text': {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.fillStyle = stroke.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = `700 ${stroke.fontSize}px ${TEXT_FONT_FAMILY}`;
        ctx.fillText(stroke.text, stroke.x, stroke.y);
        break;
      }
      default:
        break;
    }
  } finally {
    ctx.restore();
  }
}
