/**
 * 区间统计（算法层纯函数）：K 线上框选 [start, end] 若干根后的汇总指标，口径与主流行情软件一致。
 *
 * - 区间涨跌 / 涨跌幅：以起点 K 线的**昨收**（前一根收盘）为基准，到终点 K 线收盘（与「至今」同口径）；
 * - 最高 / 最低：区间内最高价 / 最低价；振幅 = (最高 − 最低) / 起点昨收；
 * - 成交量 / 成交额：区间合计；
 * - 换手率：各根换手率之和（日 K 取数据源原生换手率）；任一根缺换手率（如分钟 K）时按 成交量 / 流通股本 计算；
 * - 大单净额：各根大单净额之和；任一根无数据（该日没有逐笔）时为 null，避免只统计了部分区间的误导性数值。
 */
import type { Bar, RangeStats } from '../types';
import { pctChg } from './returns';

export type { RangeStats };

export interface RangeStatsOptions {
  /** 流通股本（股），用于缺换手率时按成交量计算 */
  floatShares?: number;
  /** 与 bars 等长的每根大单净额（null 表示该根无数据） */
  bigNet?: ReadonlyArray<number | null | undefined>;
}

export function computeRangeStats(
  bars: ReadonlyArray<Bar>, start: number, end: number, opts: RangeStatsOptions = {},
): RangeStats | null {
  if (!bars.length) return null;
  const s = Math.max(0, Math.min(start, end));
  const e = Math.min(bars.length - 1, Math.max(start, end));
  if (s > e) return null;
  const first = bars[s], last = bars[e];
  const base = first.preClose ?? (s > 0 ? bars[s - 1].close : first.open);
  if (!(base > 0)) return null;
  let high = -Infinity, low = Infinity, volume = 0, amount = 0, rate = 0;
  let rateComplete = true, net = 0, netComplete = !!opts.bigNet;
  for (let i = s; i <= e; i += 1) {
    const b = bars[i];
    high = Math.max(high, b.high);
    low = Math.min(low, b.low);
    volume += b.volume || 0;
    amount += b.amount || 0;
    if (b.turnoverRate > 0) rate += b.turnoverRate; else rateComplete = false;
    const n = opts.bigNet?.[i];
    if (n == null || !Number.isFinite(n)) netComplete = false; else net += n;
  }
  const shares = opts.floatShares ?? 0;
  const turnover = rateComplete ? rate : shares > 0 ? (volume / shares) * 100 : null;
  return {
    start: s, end: e, periods: e - s + 1, base, close: last.close,
    change: last.close - base, pct: pctChg(last.close, base),
    high, low, amplitude: ((high - low) / base) * 100,
    volume, amount, turnover, bigNet: netComplete ? net : null,
  };
}
