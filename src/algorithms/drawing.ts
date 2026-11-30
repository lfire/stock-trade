/**
 * 画线（算法层，纯函数，无 DOM）：工具元数据、几何生成、价格吸附与撤销重做。
 *
 * 本轮仅分时图（intraday 单日）；每个工具带 supportedModes，后续接 K 线只需追加 'candle'
 * 并在坐标层提供 OHLC 吸附入口，数据模型（锚点 = tradeDate + time + price）无需改动。
 * 所有几何输入都是像素坐标，由 elements/drawing-layer 负责 (序号, 价格) ↔ 像素的换算。
 */
import type { ChartMode, Drawing, DrawingAnchor, DrawingTool } from '../types';

export interface DrawPoint { x: number; y: number }
export interface DrawRect { x: number; y: number; w: number; h: number }

export interface DrawSegment {
  a: DrawPoint;
  b: DrawPoint;
  /** dashed = 辅助线（通道基准、黄金分割次要比例） */
  kind?: 'solid' | 'dashed';
  /** 箭头工具在主线末端画两条短线 */
  arrow?: boolean;
}

export interface DrawLabel {
  x: number;
  y: number;
  text: string;
  /** 黄金分割比例线用淡色标签 */
  muted?: boolean;
}

export interface DrawGeometry {
  segments: DrawSegment[];
  labels: DrawLabel[];
  /** 锚点手柄位置（编辑态） */
  handles: DrawPoint[];
  /** 编辑辅助线（如圆的半径虚线）：仅选中 / 预览态显示，不参与命中与光晕 */
  guides?: DrawSegment[];
  /** 原生圆弧（圆形工具）：渲染层画 <circle> 曲线，避免折线近似 */
  arc?: { c: DrawPoint; r: number };
}

export interface DrawingToolMeta {
  id: DrawingTool;
  label: string;
  group: 'trend' | 'smart' | 'geometry' | 'annotation';
  /** 完成一条线需要的点击次数 */
  points: number;
  supportedModes: readonly ChartMode[];
  hint: string;
}

/** 工具清单（顺序 = 面板展示顺序）。几何类 / 智能撑压 / 数字标注本轮不做。 */
const BOTH: readonly ChartMode[] = Object.freeze(['intraday', 'candle']);
export const DRAWING_TOOLS: readonly DrawingToolMeta[] = Object.freeze([
  { id: 'line', label: '直线', group: 'trend', points: 2, supportedModes: BOTH, hint: '两点确定直线，向两端延长' },
  { id: 'ray', label: '射线', group: 'trend', points: 2, supportedModes: BOTH, hint: '两点确定方向，从起点向右延长' },
  { id: 'segment', label: '线段', group: 'trend', points: 2, supportedModes: BOTH, hint: '两点之间的线段，不延长' },
  { id: 'arrow', label: '箭头', group: 'trend', points: 2, supportedModes: BOTH, hint: '两点方向 + 箭头' },
  { id: 'hline', label: '水平线', group: 'trend', points: 1, supportedModes: BOTH, hint: '一点画贯穿水平线，吸附昨收 / 当日高低（K 线吸附 OHLC）' },
  { id: 'vline', label: '垂直线', group: 'trend', points: 1, supportedModes: BOTH, hint: '一点画贯穿垂直线' },
  { id: 'parallel', label: '平行线', group: 'trend', points: 3, supportedModes: BOTH, hint: '两点定基准，第三点定平行位置' },
  { id: 'channel', label: '通道线', group: 'trend', points: 3, supportedModes: BOTH, hint: '两点定基准，第三点定通道另一边界' },
  { id: 'fib', label: '黄金分割', group: 'smart', points: 2, supportedModes: BOTH, hint: '两点定波段，画 7 条比例线' },
  // 智能撑压只在 K 线：点击后自动识别近期压力位 / 支撑位，生成可拖动的水平线
  { id: 'support', label: '智能撑压', group: 'smart', points: 1, supportedModes: ['candle'], hint: '自动识别近期压力位 / 支撑位，生成可拖动水平线' },
  // 几何：矩形 / 圆形，分时 / K 线共用
  { id: 'rect', label: '矩形', group: 'geometry', points: 2, supportedModes: BOTH, hint: '两点定外接矩形' },
  { id: 'circle', label: '圆形', group: 'geometry', points: 2, supportedModes: BOTH, hint: '第一点定圆心，第二点定半径（圆周），生成正圆' },
  // 标注：点击后内联输入文字，生成一个可拖动 / 改色 / 双击编辑的文本锚点
  { id: 'text', label: '文本', group: 'annotation', points: 1, supportedModes: BOTH, hint: '点击位置输入文字，可拖动 / 改色 / 双击编辑' },
]);

export const DRAWING_TOOL_MAP: Readonly<Record<DrawingTool, DrawingToolMeta>> = Object.freeze(
  Object.fromEntries(DRAWING_TOOLS.map((t) => [t.id, t])) as Record<DrawingTool, DrawingToolMeta>,
);

/** 可选线条颜色：面板色块、新建线默认循环色共用这一份（8 色） */
export interface DrawingColor { value: string; label: string }
export const DRAWING_COLORS: readonly DrawingColor[] = Object.freeze([
  { value: '#1B5FBF', label: '蓝色' },
  { value: '#E24B4A', label: '红色' },
  { value: '#1D9E75', label: '绿色' },
  { value: '#F0A020', label: '橙色' },
  { value: '#7C5CDB', label: '紫色' },
  { value: '#1F2329', label: '深色' },
  { value: '#00A8C6', label: '青色' },
  { value: '#D24B8F', label: '玫红' },
]);

/** 新建画线的默认线宽：细线（与属性浮动条「细」档一致） */
export const DEFAULT_DRAWING_WIDTH = 1.2;

/** 当前模式可用的工具（面板按模式过滤，后续 K 线只需放开 supportedModes） */
export function toolsForMode(mode: ChartMode): readonly DrawingToolMeta[] {
  return DRAWING_TOOLS.filter((t) => t.supportedModes.includes(mode));
}

/** 黄金分割比例（含起止 0 / 1） */
export const FIB_RATIOS: readonly number[] = Object.freeze([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
/** 黄金分割：只有最上（0）与最下（1）两条边界为实线，中间比例线全部虚线 */
const FIB_BOUNDARY = new Set([0, 1]);

const EPS = 1e-6;

/** 无限直线与矩形求交：返回 [t0, t1] 参数区间，无交返回 null */
function lineParamRange(a: DrawPoint, b: DrawPoint, rect: DrawRect): [number, number] | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return null;
  let t0 = -Infinity, t1 = Infinity;
  if (Math.abs(dx) < EPS) {
    if (a.x < rect.x - EPS || a.x > rect.x + rect.w + EPS) return null;
  } else {
    const ta = (rect.x - a.x) / dx, tb = (rect.x + rect.w - a.x) / dx;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  }
  if (Math.abs(dy) < EPS) {
    if (a.y < rect.y - EPS || a.y > rect.y + rect.h + EPS) return null;
  } else {
    const ta = (rect.y - a.y) / dy, tb = (rect.y + rect.h - a.y) / dy;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  }
  return t0 <= t1 ? [t0, t1] : null;
}

const at = (a: DrawPoint, b: DrawPoint, t: number): DrawPoint => ({
  x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
});

/** 把无限直线裁到绘图区内 */
function infinite(a: DrawPoint, b: DrawPoint, rect: DrawRect): DrawSegment | null {
  const range = lineParamRange(a, b, rect);
  if (!range) return null;
  return { a: at(a, b, range[0]), b: at(a, b, range[1]) };
}

/** 从 a 出发、经 b 的射线（t ≥ 0） */
function rayFrom(a: DrawPoint, b: DrawPoint, rect: DrawRect): DrawSegment | null {
  const range = lineParamRange(a, b, rect);
  if (!range) return null;
  const t0 = Math.max(0, range[0]);
  return t0 <= range[1] ? { a: at(a, b, t0), b: at(a, b, range[1]) } : null;
}

/** 线段：裁到矩形内（两点都在区外且不相交时返回 null） */
function clipped(a: DrawPoint, b: DrawPoint, rect: DrawRect): DrawSegment | null {
  const range = lineParamRange(a, b, rect);
  if (!range) return null;
  const t0 = Math.max(0, range[0]), t1 = Math.min(1, range[1]);
  return t0 <= t1 ? { a: at(a, b, t0), b: at(a, b, t1) } : null;
}

/** 箭头头部：以 b 为顶点、指向 a→b 方向的两条短线 */
function arrowHead(a: DrawPoint, b: DrawPoint): DrawSegment[] {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const size = 11, spread = 0.42;
  const back = (s: number): DrawPoint => ({
    x: b.x - size * (ux - uy * s),
    y: b.y - size * (uy + ux * s),
  });
  return [{ a: b, b: back(spread) }, { a: b, b: back(-spread) }];
}

/**
 * 由锚点像素坐标生成画线几何。pts 长度不足时返回空几何（预览态只画已有锚点）。
 * priceAtY 用于黄金分割 / 水平线的价格标签；不传时不生成标签。
 */
export function drawingGeometry(
  tool: DrawingTool,
  pts: readonly DrawPoint[],
  rect: DrawRect,
  priceAtY?: (y: number) => number,
  levelLabels?: readonly (string | undefined)[],
): DrawGeometry {
  const empty: DrawGeometry = { segments: [], labels: [], handles: [...pts] };
  if (!pts.length) return empty;
  const need = DRAWING_TOOL_MAP[tool]?.points ?? 2;
  const p0 = pts[0];
  const fmt = (v: number): string => v.toFixed(2);

  // 预览：点数不足时只画锚点手柄（水平线除外，一点即可预览）
  if (pts.length < need && !(tool === 'hline' && pts.length === 1) && !(tool === 'vline' && pts.length === 1)) {
    return empty;
  }

  const segs: DrawSegment[] = [];
  const guides: DrawSegment[] = [];
  const labels: DrawLabel[] = [];
  let arc: { c: DrawPoint; r: number } | undefined;
  const push = (s: DrawSegment | null): void => { if (s) segs.push(s); };

  switch (tool) {
    case 'line': push(infinite(p0, pts[1], rect)); break;
    case 'segment': push(clipped(p0, pts[1], rect)); break;
    case 'ray': push(rayFrom(p0, pts[1], rect)); break;
    case 'arrow': {
      push(clipped(p0, pts[1], rect));
      segs.push(...arrowHead(p0, pts[1]));
      break;
    }
    case 'hline': {
      segs.push({ a: { x: rect.x, y: p0.y }, b: { x: rect.x + rect.w, y: p0.y } });
      if (priceAtY) labels.push({ x: rect.x + 4, y: p0.y - 4, text: fmt(priceAtY(p0.y)) });
      break;
    }
    case 'vline': {
      segs.push({ a: { x: p0.x, y: rect.y }, b: { x: p0.x, y: rect.y + rect.h } });
      break;
    }
    case 'parallel':
    case 'channel': {
      push(infinite(p0, pts[1], rect));
      const dx = pts[1].x - p0.x, dy = pts[1].y - p0.y;
      const p2 = pts[2];
      push(infinite(p2, { x: p2.x + dx, y: p2.y + dy }, rect));
      if (tool === 'channel') {
        // 通道：基准线淡色 + 两端短连接线，视觉上与平行线区分
        if (segs[0]) segs[0].kind = 'dashed';
        const q = (p: DrawPoint): DrawPoint => ({ x: p.x + (p2.x - p0.x), y: p.y + (p2.y - p0.y) });
        push(clipped(p0, q(p0), rect));
        push(clipped(pts[1], q(pts[1]), rect));
      }
      break;
    }
    case 'text': {
      // 文本没有线段：由浮层按锚点位置渲染 <text>，几何层只提供手柄位置
      break;
    }
    case 'rect': {
      const x1 = Math.min(p0.x, pts[1].x), x2 = Math.max(p0.x, pts[1].x);
      const y1 = Math.min(p0.y, pts[1].y), y2 = Math.max(p0.y, pts[1].y);
      const corners: DrawPoint[] = [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];
      for (let i = 0; i < 4; i += 1) segs.push({ a: corners[i], b: corners[(i + 1) % 4] });
      break;
    }
    case 'circle': {
      // 第一点定圆心、第二点定半径：原生 <circle> 平滑曲线（不再用折线近似）。
      // 半径按两点像素距离，不做钳制——超出绘图区的部分由浮层统一 clipPath 裁剪隐藏。
      const r = Math.hypot(pts[1].x - p0.x, pts[1].y - p0.y);
      if (r < EPS) break;
      arc = { c: p0, r };
      guides.push({ a: p0, b: pts[1], kind: 'dashed' });
      break;
    }
    case 'support': {
      // 每个锚点一条水平线；标签来自锚点的「压力位 / 支撑位」标记
      pts.forEach((q, i) => {
        segs.push({ a: { x: rect.x, y: q.y }, b: { x: rect.x + rect.w, y: q.y } });
        const price = priceAtY ? fmt(priceAtY(q.y)) : '';
        const prefix = levelLabels?.[i] ?? '';
        labels.push({ x: rect.x + 4, y: q.y - 4, text: prefix ? `${prefix} ${price}` : price });
      });
      break;
    }
    case 'fib': {
      const hiY = Math.min(p0.y, pts[1].y);
      const loY = Math.max(p0.y, pts[1].y);
      for (const ratio of FIB_RATIOS) {
        const y = hiY + (loY - hiY) * ratio;
        const boundary = FIB_BOUNDARY.has(ratio);
        segs.push({ a: { x: rect.x, y }, b: { x: rect.x + rect.w, y }, kind: boundary ? 'solid' : 'dashed' });
        if (priceAtY) labels.push({
          x: rect.x + rect.w - 4, y: y - 3, text: `${ratio.toFixed(3)} · ${fmt(priceAtY(y))}`,
          muted: !boundary,
        });
      }
      break;
    }
  }
  return {
    segments: segs, labels, handles: [...pts],
    ...(guides.length ? { guides } : {}), ...(arc ? { arc } : {}),
  };
}

/** 吸附候选：返回与 value 距离在 tol 内、最近的一个；无候选返回原值 */
export function snapPrice(
  value: number,
  candidates: ReadonlyArray<{ price: number; label: string }>,
  tol: number,
): { price: number; label: string | null } {
  let best: { price: number; label: string } | null = null;
  let dist = tol;
  for (const c of candidates) {
    const d = Math.abs(c.price - value);
    if (d <= dist) { best = c; dist = d; }
  }
  return best ? { price: best.price, label: best.label } : { price: value, label: null };
}

/** 稳定的锚点键：数据重载后按此重新定位下标 */
export const anchorKey = (a: DrawingAnchor): string => `${a.tradeDate}|${a.time}`;

const clone = (list: readonly Drawing[]): Drawing[] => list.map((d) => ({
  ...d, anchors: d.anchors.map((a) => ({ ...a })),
}));

/** 撤销 / 重做：纯状态栈，每次修改前提交「修改前快照」 */
export class DrawingHistory {
  private past: Drawing[][] = [];
  private future: Drawing[][] = [];
  constructor(private readonly limit = 60) {}

  push(prev: readonly Drawing[]): void {
    this.past.push(clone(prev));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: readonly Drawing[]): Drawing[] | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(clone(current));
    return prev;
  }
  redo(current: readonly Drawing[]): Drawing[] | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(clone(current));
    return next;
  }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  clear(): void { this.past = []; this.future = []; }
}
