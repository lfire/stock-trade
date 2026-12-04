/**
 * K 线缩放级别的单一真源（core 层纯函数，无 DOM 依赖）。
 *
 * 缩小（滚轮下滚）到「最小级」时不再保持蜡烛形态，改绘一条收盘价曲线；
 * 到达该级后再缩小不继续改变视口，由 zoom-limit 事件提示「已无法再缩小」。
 * 数据不足以压缩（少于 MIN_CURVE_BARS）时始终保留蜡烛，但缩放边界一致。
 */
/** 最小级可见根数上限：达到后切换为收盘价曲线，也是缩小的终点 */
export const MAX_ZOOM_OUT_BARS = 600;
/** 少于该根数的数据不进入压缩曲线模式，蜡烛形态仍可辨 */
export const MIN_CURVE_BARS = 120;

/** 当前序列的最小级可见根数（不超过数据总量） */
export function minZoomCount(total: number): number {
  return Math.max(1, Math.min(Math.max(1, total), MAX_ZOOM_OUT_BARS));
}

/** 是否已到达最小级：K 线用一条收盘价曲线代替蜡烛 */
export function isCurveMode(total: number, visible: number): boolean {
  return total >= MIN_CURVE_BARS && visible >= minZoomCount(total);
}
