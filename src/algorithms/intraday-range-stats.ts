/**
 * 分时区间统计（算法层纯函数，SSR 安全）：按分时点索引框出一段区间，用逐笔成交
 * 汇总「主力净额 + 四档资金 + 区间指标」，用于右侧栏的区间统计面板。
 *
 * 四档按单笔成交金额（元）划分，与行情软件「资金分布」口径一致：
 *   大于50万 ≥50万 / 30~50万 / 10~30万 / 小于10万
 * 「主力」= 大于50万档；主动买（B）计入买入、主动卖（S）计入卖出，
 * 无方向成交（N：集合竞价 / 盘后）只计入成交额，不参与净额。
 */
import type { IntradayPoint, Manifest, TradeTick } from '../types';

export const INTRADAY_FUND_TIERS = [
  { label: '大于50万', min: 500_000 },
  { label: '30~50万', min: 300_000 },
  { label: '10~30万', min: 100_000 },
  { label: '小于10万', min: 0 },
] as const;

/** 单笔成交金额所属档位下标：0 = 大于50万（主力）… 3 = 小于10万 */
export function intradayFundTierOf(amount: number): number {
  if (amount >= INTRADAY_FUND_TIERS[0].min) return 0;
  if (amount >= INTRADAY_FUND_TIERS[1].min) return 1;
  if (amount >= INTRADAY_FUND_TIERS[2].min) return 2;
  return 3;
}

export interface IntradayRangeTier {
  label: string;
  buy: number;
  sell: number;
  net: number;
}

export interface IntradayRangeStats {
  periods: number;
  startLabel: string;
  endLabel: string;
  /** 主力净额 = 大于50万档主动买 − 主动卖 */
  mainNet: number;
  mainBuy: number;
  mainSell: number;
  tiers: IntradayRangeTier[];
  /** 区间涨幅：区间终点价相对起点价 */
  pct: number;
  floatCap: number;
  rangeAmount: number;
  totalAmount: number;
}

export interface IntradayRangeOptions {
  manifest?: Pick<Manifest, 'floatShares' | 'preClose'> | null;
  /** 当日逐笔（只取落在区间内的） */
  trades?: readonly TradeTick[] | null;
}

/**
 * 统计 [start, end]（分时点下标，含两端）。
 * 时间范围取两端分时点的 HH:MM，逐笔按 HH:MM 落入该闭区间即计入。
 */
export function computeIntradayRangeStats(
  points: readonly IntradayPoint[], start: number, end: number,
  opts: IntradayRangeOptions = {},
): IntradayRangeStats | null {
  const n = points.length;
  if (!n) return null;
  const s = Math.max(0, Math.min(start, end, n - 1));
  const e = Math.max(s, Math.min(Math.max(start, end), n - 1));
  const first = points[s], last = points[e];
  const from = first.time.slice(0, 5), to = last.time.slice(0, 5);

  const tiers: IntradayRangeTier[] = INTRADAY_FUND_TIERS.map((t) => ({ label: t.label, buy: 0, sell: 0, net: 0 }));
  for (const t of opts.trades ?? []) {
    const m = t.time.slice(0, 5);
    if (m < from || m > to) continue;
    const tier = tiers[intradayFundTierOf(t.amount)];
    if (t.side === 'B') tier.buy += t.amount;
    else if (t.side === 'S') tier.sell += t.amount;
  }
  for (const tier of tiers) tier.net = tier.buy - tier.sell;

  let rangeAmount = 0, totalAmount = 0;
  for (let i = 0; i < n; i += 1) {
    const a = points[i].amount ?? 0;
    totalAmount += a;
    if (i >= s && i <= e) rangeAmount += a;
  }
  const shares = opts.manifest?.floatShares ?? 0;
  const base = first.price > 0 ? first.price : (opts.manifest?.preClose ?? 0);
  return {
    periods: e - s + 1,
    startLabel: first.time.slice(0, 5), endLabel: last.time.slice(0, 5),
    mainNet: tiers[0].net, mainBuy: tiers[0].buy, mainSell: tiers[0].sell,
    tiers,
    pct: base > 0 ? ((last.price - base) / base) * 100 : 0,
    floatCap: shares > 0 ? last.price * shares : 0,
    rangeAmount, totalAmount,
  };
}
