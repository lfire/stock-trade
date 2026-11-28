/**
 * 大单资金流（算法层纯函数）：按逐笔成交统计大单净额，供分时 / 历史分时的累计曲线与 K 线的净额柱使用。
 *
 * 口径（资金流向的通行算法）：
 * - 大单：单笔成交额 ≥ 门槛（默认 30 万元）；
 * - 大单净额 = 主动买入（side = 'B'）的大单成交额 − 主动卖出（side = 'S'）的大单成交额；
 *   无主动方向的成交（集合竞价、盘后固定价，side = 'N'）不计入。
 *
 * 与「大单透视」的区别：大单透视按委托还原、一个委托计入一次买或卖；这里按成交计、只看主动方。
 * 后者不依赖委托号，任何逐笔数据都可算。且按委托口径时，若买卖双方都是大单，同一笔成交会在两侧
 * 相互抵消（示例数据中每日恰好为 0），按主动方向则能反映资金的进出。
 */
import type { TradeTick } from '../types';
import { intradayBucket } from './market-time';

/** 默认大单门槛（元）：单笔成交额 ≥ 30 万元 */
export const BIG_TRADE_AMOUNT = 300_000;

/** 单笔成交对大单净额的贡献：主动买 +成交额、主动卖 −成交额，非大单或无方向为 0 */
export function bigTradeContribution(t: Pick<TradeTick, 'amount' | 'side'>, min = BIG_TRADE_AMOUNT): number {
  if (!(t.amount >= min)) return 0;
  return t.side === 'B' ? t.amount : t.side === 'S' ? -t.amount : 0;
}

/** 一组逐笔的大单净额合计 */
export function bigTradeNet(trades: readonly TradeTick[], min = BIG_TRADE_AMOUNT): number {
  let s = 0;
  for (const t of trades) s += bigTradeContribution(t, min);
  return s;
}

/**
 * 按分钟对齐到分时点的大单净额：返回与 minutes 等长的「当分钟净额」与「当日累计净额」。
 * 落在分时点之外的成交（如 09:25 竞价、盘后）归到最近的首 / 末点；它们无主动方向，实际贡献为 0。
 * @param trades 同一交易日的逐笔
 * @param minutes 该日分时点的 HH:MM（升序）
 */
export function bigTradeNetByMinute(
  trades: readonly TradeTick[], minutes: readonly string[], min = BIG_TRADE_AMOUNT,
): { net: number[]; cumulative: number[] } {
  const n = minutes.length;
  const net = new Array<number>(n).fill(0);
  if (!n) return { net, cumulative: [] };
  const index = new Map<string, number>();
  minutes.forEach((m, i) => index.set(m, i));
  for (const t of trades) {
    const v = bigTradeContribution(t, min);
    if (!v) continue;
    const m = t.time.slice(0, 5);
    const i = index.get(m) ?? (m < minutes[0] ? 0 : n - 1);
    net[i] += v;
  }
  const cumulative: number[] = [];
  let acc = 0;
  for (const v of net) { acc += v; cumulative.push(acc); }
  return { net, cumulative };
}

/**
 * 分钟 K 线每根的大单净额：按与 K 线聚合相同的分桶规则（intradayBucket）归桶。
 * @param bucketLabels 各根 K 线的起始分钟（aggregateIntraday 的 label）
 * @param size 每根分钟数
 */
export function bigTradeNetByBucket(
  trades: readonly TradeTick[], bucketLabels: readonly string[], size: number, min = BIG_TRADE_AMOUNT,
): number[] {
  const index = new Map<string, number>();
  bucketLabels.forEach((label, i) => index.set(intradayBucket(label, size), i));
  const out = new Array<number>(bucketLabels.length).fill(0);
  for (const t of trades) {
    const v = bigTradeContribution(t, min);
    if (!v) continue;
    const i = index.get(intradayBucket(t.time.slice(0, 5), size));
    if (i != null) out[i] += v;
  }
  return out;
}

/**
 * 日 / 周 / 月等 K 线每根的大单净额：每根覆盖的交易日为（上一根交易日, 本根交易日]；
 * 只有覆盖的交易日都有逐笔数据时才给出数值，否则为 null（避免只统计了部分交易日的误导性柱子）。
 * @param barDates 各根 K 线的末交易日（升序）
 * @param tradingDays 全部交易日（升序，取自日 K）
 * @param netByDate 有逐笔数据的交易日 → 当日大单净额
 */
export function bigTradeNetByPeriod(
  barDates: readonly string[], tradingDays: readonly string[], netByDate: ReadonlyMap<string, number>,
): Array<number | null> {
  let k = 0;
  return barDates.map((end) => {
    let sum = 0;
    let complete = true;
    let any = false;
    while (k < tradingDays.length && tradingDays[k] <= end) {
      const v = netByDate.get(tradingDays[k]);
      if (v == null) complete = false; else { sum += v; any = true; }
      k += 1;
    }
    return complete && any ? sum : null;
  });
}
