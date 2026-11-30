/**
 * 资金博弈（算法层纯函数，SSR 安全）：把逐笔成交按「单笔手数 / 金额」双口径分成
 * 小单 / 中单 / 大单 / 超大单四档，再按分钟聚合为 4 条资金曲线。
 *
 * 分档阈值（两套等价口径，默认取较高档 —— 满足「或」中任一高档条件即归该档）：
 *   小单   <100 手      或  <5 万
 *   中单   100~600 手   或  5 万~30 万
 *   大单   600~2000 手  或  30 万~100 万
 *   超大单 ≥2000 手     或  ≥100 万
 * 默认 max 贴合「资金」语义：高价股的小手数成交也可能是大资金；低价股由手数口径上移。
 * 可选 min / lots / amount 供不同数据口径切换。volume 单位为股，1 手 = 100 股。
 */
import type { TradeTick } from '../types';

export type FundTier = 0 | 1 | 2 | 3;

export const FUND_TIER_LABELS = ['小单', '中单', '大单', '超大单'] as const;
/** 与色板键一致：绿 / 蓝 / 黄 / 红 */
export const FUND_TIER_COLOR_KEYS = ['down', 'chipLoss', 'avg', 'up'] as const;

export const FUND_LOT_THRESHOLDS = [100, 600, 2000] as const;
export const FUND_AMOUNT_THRESHOLDS = [50_000, 300_000, 1_000_000] as const;

const tierOf = (v: number, steps: readonly number[]): FundTier =>
  (v >= steps[2] ? 3 : v >= steps[1] ? 2 : v >= steps[0] ? 1 : 0) as FundTier;

/** 按单笔成交手数分档 */
export function fundTierByLots(lots: number): FundTier {
  return tierOf(lots, FUND_LOT_THRESHOLDS);
}

/** 按单笔成交金额（元）分档 */
export function fundTierByAmount(amount: number): FundTier {
  return tierOf(amount, FUND_AMOUNT_THRESHOLDS);
}

export type FundTierMode = 'max' | 'min' | 'lots' | 'amount';

/** 双口径合档：默认取较高档（「或」中任一高档成立即归该档），可切换 min / 单口径 */
export function fundTierOf(
  t: Pick<TradeTick, 'volume' | 'amount'>, mode: FundTierMode = 'max',
): FundTier {
  const byLots = fundTierByLots(t.volume / 100);
  const byAmount = fundTierByAmount(t.amount);
  if (mode === 'lots') return byLots;
  if (mode === 'amount') return byAmount;
  return (mode === 'min' ? Math.min(byLots, byAmount) : Math.max(byLots, byAmount)) as FundTier;
}

export interface FundMinutePoint {
  time: string;
  /** 多日分时才有：逐笔只归属与 tradeDate 相同的分时点 */
  tradeDate?: string | null;
}

/**
 * 按分钟聚合四档成交额（元）。返回值 [档][分钟下标]，与分时点等长。
 * 单日模式下 09:25 竞价 / 盘后成交归入首 / 末个分时点；多日模式只精确匹配当日分钟点。
 */
export function fundGameByMinute(
  trades: readonly TradeTick[],
  points: readonly FundMinutePoint[],
  tradeDate: string | null = null,
  mode: FundTierMode = 'max',
): number[][] {
  const n = points.length;
  const out: number[][] = Array.from({ length: 4 }, () => new Array<number>(n).fill(0));
  if (!n) return out;
  const multi = points.some((p) => !!p.tradeDate);
  const prefix = multi ? (tradeDate ?? '') : '';
  const index = new Map<string, number>();
  points.forEach((p, i) => index.set(`${p.tradeDate ?? ''}|${p.time.slice(0, 5)}`, i));
  const first = points[0].time.slice(0, 5);
  for (const t of trades) {
    const m = t.time.slice(0, 5);
    const hit = index.get(`${prefix}|${m}`);
    const i = hit ?? (multi ? null : m < first ? 0 : n - 1);
    if (i == null || i < 0 || i >= n) continue;
    out[fundTierOf(t, mode)][i] += t.amount;
  }
  return out;
}
