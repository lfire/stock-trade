// K 线多周期聚合：当日分时 → 1 / 5 / 15 / 30 / 60 / 120 分钟；日 K → 周 / 月 / 季 / 年。
// 输出与 bars_1d.json 相同的字段结构，额外带 label 供时间轴与 hover 明细显示。
import type { Bar, IntradayPoint, ChartDataset, Manifest } from '../types';
// isoWeek（周 K 分组）与 intradayBucket（分钟分桶）统一复用 algorithms/market-time 的唯一实现。
import { isoWeek, intradayBucket } from '../algorithms/market-time';
import { buildMinuteBars, avg5DailyVolume } from '../algorithms/minute-bars';
import type { MinuteBarOptions } from '../algorithms/minute-bars';
import { dayTrades } from './day-trades';
export { intradayBucket };

/** 聚合后的 K 线：与 Bar 同构，额外带时间轴 label */
interface AggregatedBar extends Bar { label?: string; }
/** 默认周期：日 K（周期列表按分钟→日→周月年排序，故不能用 PERIODS[0] 兜底） */
export const DEFAULT_PERIOD = '1d';

export const PERIODS = [
  { key: '1m', label: '1 分钟', kind: 'minute', size: 1 },
  { key: '5m', label: '5 分钟', kind: 'minute', size: 5 },
  { key: '15m', label: '15 分钟', kind: 'minute', size: 15 },
  { key: '30m', label: '30 分钟', kind: 'minute', size: 30 },
  { key: '60m', label: '60 分钟', kind: 'minute', size: 60 },
  { key: '120m', label: '120 分钟', kind: 'minute', size: 120 },
  { key: '1d', label: '日 K', kind: 'daily' },
  { key: '1w', label: '周 K', kind: 'daily' },
  { key: '1M', label: '月 K', kind: 'daily' },
  { key: '1Q', label: '季 K', kind: 'daily' },
  { key: '1Y', label: '年 K', kind: 'daily' },
];

export const PERIOD_LABEL = Object.fromEntries(PERIODS.map((p) => [p.key, p.label]));
export const periodMeta = (key: string) => PERIODS.find((p) => p.key === key)
  || PERIODS.find((p) => p.key === DEFAULT_PERIOD);

function groupOf(bar: Bar, period: string) {
  const d = bar.tradeDate;
  const y = d.slice(0, 4), m = Number(d.slice(5, 7));
  switch (period) {
    case '1w': return { key: isoWeek(d), label: `${d.slice(5, 7)}/${d.slice(8, 10)}` };
    case '1M': return { key: d.slice(0, 7), label: d.slice(0, 7) };
    case '1Q': return { key: `${y}-Q${Math.ceil(m / 3)}`, label: `${y}Q${Math.ceil(m / 3)}` };
    case '1Y': return { key: y, label: y };
    default: return { key: d, label: d };
  }
}

function mergeBars(group: Bar[], label: string): AggregatedBar {
  const first = group[0], last = group[group.length - 1];
  let high = -Infinity, low = Infinity, volume = 0, amount = 0, turnover = 0;
  for (const b of group) {
    high = Math.max(high, b.high);
    low = Math.min(low, b.low);
    volume += b.volume;
    amount += b.amount;
    turnover += b.turnoverRate || 0;
  }
  const preClose = first.preClose, close = last.close;
  return {
    timestamp: last.timestamp, tradeDate: last.tradeDate, label,
    open: first.open, high, low, close, preClose, volume, amount,
    turnoverRate: +turnover.toFixed(2),
    amplitude: +(((high - low) / preClose) * 100).toFixed(2),
    pctChg: +(((close - preClose) / preClose) * 100).toFixed(2),
    change: +(close - preClose).toFixed(2),
    limitState: '',   // 涨跌停 / 炸板是日线级别状态，聚合到周/月/季/年后不再继承
  };
}

/** 日 K → 周 / 月 / 季 / 年；period='1d' 原样返回 */
export function aggregateDaily(bars: Bar[], period: string): Bar[] {
  if (period === '1d' || !bars?.length) return bars || [];
  const groups = new Map<string, Bar[]>();
  for (const b of bars) {
    const g = groupOf(b, period);
    if (!groups.has(g.key)) groups.set(g.key, []);
    groups.get(g.key)!.push(b);
  }
  const out: AggregatedBar[] = [];
  for (const items of groups.values()) {
    const g = groupOf(items[items.length - 1], period);   // 用组内最后一根产生标签
    out.push(mergeBars(items, g.label));
  }
  return out;
}

/**
 * 分时点（可多日）→ 分钟 K：实现收口在 algorithms/minute-bars（buildMinuteBars）。
 * 本函数保留原签名，按 manifest 补齐昨收 / 流通股本，opts 可注入逐笔与前 5 日均量。
 */
export function aggregateIntraday(
  series: IntradayPoint[], size: number, manifest: Manifest,
  opts: Partial<MinuteBarOptions> = {},
): Bar[] {
  return buildMinuteBars(series || [], size, {
    fallbackDate: manifest.tradeDate,
    preCloseOf: (d) => manifest.preCloseByDate?.[d] ?? (d === manifest.tradeDate ? manifest.preClose : undefined),
    floatShares: manifest.floatShares,
    ...opts,
  });
}

/** 统一入口：按周期键生成当前 K 线序列 */
export function buildBars(dataset: ChartDataset, period: string): Bar[] {
  if (!dataset) return [];
  const meta = periodMeta(period)!;
  if (meta.kind === 'minute') {
    // 多日分时（最近 5 个交易日）优先：单日只够 2 根 120 分钟 K；无多日数据时退回当日分时
    const pts = dataset.intradayMulti?.length ? dataset.intradayMulti : dataset.intraday;
    const daily = dataset.bars ?? [];
    return aggregateIntraday(pts, meta.size!, dataset.manifest, {
      // 逐笔给出分钟内开 / 高 / 低；缺逐笔的交易日按「开 = 上一分钟收」推导
      tradesOf: (d) => dayTrades(dataset, d),
      avg5VolumeOf: (d) => avg5DailyVolume(daily, d),
      preCloseOf: (d) => dataset.manifest.preCloseByDate?.[d]
        ?? daily.find((b) => b.tradeDate === d)?.preClose
        ?? (d === dataset.manifest.tradeDate ? dataset.manifest.preClose : undefined),
    });
  }
  return aggregateDaily(dataset.bars, meta.key);
}
