/**
 * K 线跳空缺口检测（纯函数、SSR 安全）。
 * 向上跳空：当日 low > 前一日 high；向下跳空：当日 high < 前一日 low。
 * 回补：之后第一根触及缺口下沿（向上）/ 上沿（向下）的 K 线；未回补则为 null。
 * 分钟级 K 线跨交易日天然不连续，可由 withinSameDay 只在同一交易日内检测。
 */
import type { Bar } from '../types';

export interface PriceGap {
  /** 缺口发生那根 K 线在传入数组中的索引 */
  index: number;
  direction: 'up' | 'down';
  /** 缺口区间下沿 / 上沿价格 */
  lower: number;
  upper: number;
  /** 首次回补的 K 线索引；null = 至今未回补 */
  filledAt: number | null;
}

export function findPriceGaps(
  bars: readonly Bar[],
  opts: { withinSameDay?: boolean } = {},
): PriceGap[] {
  const out: PriceGap[] = [];
  if (!Array.isArray(bars)) return out;
  for (let i = 1; i < bars.length; i += 1) {
    const prev = bars[i - 1], cur = bars[i];
    if (!prev || !cur) continue;
    if (opts.withinSameDay && prev.tradeDate !== cur.tradeDate) continue;
    let lower = 0, upper = 0, direction: PriceGap['direction'] | null = null;
    if (cur.low > prev.high) {
      direction = 'up'; lower = prev.high; upper = cur.low;
    } else if (cur.high < prev.low) {
      direction = 'down'; lower = cur.high; upper = prev.low;
    }
    if (!direction || !(upper > lower) || !Number.isFinite(lower) || !Number.isFinite(upper)) continue;

    let filledAt: number | null = null;
    for (let j = i + 1; j < bars.length; j += 1) {
      const b = bars[j];
      if (!b) continue;
      if (direction === 'up' ? b.low <= lower : b.high >= upper) { filledAt = j; break; }
    }
    out.push({ index: i, direction, lower, upper, filledAt });
  }
  return out;
}
