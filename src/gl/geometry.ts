// 顶点生成：全部输出 6 floats/顶点 [x, y, r, g, b, a]，统一用 TRIANGLES。
// WebGL 的 gl.lineWidth 多数实现只有 1px，所以粗线一律在 CPU 侧三角形化。
import { PALETTE } from '../types';

const colorCache = new Map<string, readonly number[]>();
/** 返回只读元组：冻结缓存值，避免外部改到共享数组造成全局串色（对齐 pure.d.ts 的 readonly Color） */
export function rgba(hex: string, alpha: number = 1): readonly number[] {
  const key = `${hex}:${alpha}`;
  if (colorCache.has(key)) return colorCache.get(key)!;
  const h = String(hex || '').replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(h)) return Object.freeze([0, 0, 0, alpha]);   // 非法色值兜底，不写入缓存
  const c = Object.freeze([
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
    alpha,
  ]);
  colorCache.set(key, c);
  return c;
}

function vertex(out: number[], x: number, y: number, c: readonly number[]) { out.push(x, y, c[0], c[1], c[2], c[3]); }

/** 填充矩形 → 2 个三角形 */
export function rect(out: number[], x0: number, y0: number, x1: number, y1: number, c: readonly number[]) {
  const ax = Math.min(x0, x1), ay = Math.min(y0, y1);
  const bx = Math.max(x0, x1), by = Math.max(y0, y1);
  vertex(out, ax, ay, c); vertex(out, bx, ay, c); vertex(out, ax, by, c);
  vertex(out, ax, by, c); vertex(out, bx, ay, c); vertex(out, bx, by, c);
}

/** 粗线段 → 沿法线扩展成窄四边形 → 2 个三角形 */
export function line(out: number[], x0: number, y0: number, x1: number, y1: number, width: number, c: readonly number[]) {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (width / 2), ny = (dx / len) * (width / 2);
  const p = [
    [x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny],
    [x0 + nx, y0 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny],
  ];
  for (const [x, y] of p) vertex(out, x, y, c);
}

export function polyline(out: number[], pts: number[][], width: number, c: readonly number[]) {
  for (let i = 1; i < pts.length; i += 1) {
    line(out, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], width, c);
  }
}

/** 一根蜡烛：实体 + 上下影线 */
export function candle(out: number[], x: number, yOpen: number, yClose: number, yHigh: number, yLow: number, barWidth: number, c: readonly number[]) {
  const half = Math.max(1, barWidth * 0.35);
  line(out, x, yHigh, x, yLow, 1, c);
  if (Math.abs(yOpen - yClose) < 1) rect(out, x - half, yOpen - 0.5, x + half, yOpen + 0.5, c);
  else rect(out, x - half, Math.min(yOpen, yClose), x + half, Math.max(yOpen, yClose), c);
}

/**
 * 空心蜡烛：实体只描边（线宽 stroke），上下影线画到实体边缘为止。用于炸板等需要用形状区分的 K 线。
 */
export function hollowCandle(out: number[], x: number, yOpen: number, yClose: number, yHigh: number, yLow: number, barWidth: number, c: readonly number[], stroke = 1.5) {
  const half = Math.max(1.5, barWidth * 0.35);
  const top = Math.min(yOpen, yClose), bot = Math.max(yOpen, yClose);
  if (bot - top < 2 * stroke) { candle(out, x, yOpen, yClose, yHigh, yLow, barWidth, c); return; }
  line(out, x, yHigh, x, top, 1, c);
  line(out, x, bot, x, yLow, 1, c);
  rect(out, x - half, top, x + half, top + stroke, c);
  rect(out, x - half, bot - stroke, x + half, bot, c);
  rect(out, x - half, top, x - half + stroke, bot, c);
  rect(out, x + half - stroke, top, x + half, bot, c);
}

/** 触板标记：最高价上方（up）/ 最低价下方（down）一条短横，表示该 K 线触及涨停 / 跌停价 */
export function limitMark(out: number[], x: number, yEdge: number, barWidth: number, up: boolean, c: readonly number[]) {
  const half = Math.max(2, barWidth * 0.5);
  const y = up ? yEdge - 4 : yEdge + 4;
  rect(out, x - half, y - 1, x + half, y + 1, c);
}

/** 横向柱（筹码峰用） */
export function hbar(out: number[], x0: number, y: number, width: number, height: number, c: readonly number[]) {
  rect(out, x0, y - height / 2, x0 + width, y + height / 2, c);
}

/** 水平虚线（WebGL 无 dash，逐段短横线模拟） */
export function dashedH(out: number[], x0: number, x1: number, y: number, width: number, color: readonly number[], seg = 9, gap = 4) {
  for (let x = x0; x < x1; x += seg + gap) {
    line(out, x, y, Math.min(x + seg, x1), y, width, color);
  }
}

/** 竖向虚线（与 dashedH 对称）：hover 十字线用虚线，与定住 K 线的常驻实线区分 */
export function dashedV(out: number[], y0: number, y1: number, x: number, width: number, color: readonly number[], seg = 9, gap = 4) {
  for (let y = y0; y < y1; y += seg + gap) {
    line(out, x, y, x, Math.min(y + seg, y1), width, color);
  }
}

/** 背景与水平网格线 */
export function background(out: number[], w: number, h: number, rows = 4) {
  rect(out, 0, 0, w, h, rgba(PALETTE.background));
  const c = rgba(PALETTE.grid);
  for (let i = 1; i < rows; i += 1) line(out, 0, (h / rows) * i, w, (h / rows) * i, 1, c);
}

/** 线性映射，带上下留白 */
export function makeScale(min: number, max: number, top: number, bottom: number, pad = 0.08): (v: number) => number {
  const span = max - min || 1;
  const lo = min - span * pad, hi = max + span * pad;
  return (v) => top + ((hi - v) / (hi - lo)) * (bottom - top);
}
