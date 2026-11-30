/**
 * 交易日逐笔的统一取数（带缓存）：当日取 dataset.trades，历史交易日由 historicalIntraday 按示例口径
 * 推导（或取授权注入的 trades）。分钟级 K 线与大单净额等副图共用，避免各自重复推导。
 */
import { deriveHistoricalDayView } from '../algorithms/historical-intraday';
import type { ChartDataset, TradeTick } from '../types';

const cache = new WeakMap<object, Map<string, TradeTick[] | null>>();

export function dayTrades(ds: ChartDataset, date: string): TradeTick[] | null {
  let byDate = cache.get(ds);
  if (!byDate) { byDate = new Map(); cache.set(ds, byDate); }
  if (byDate.has(date)) return byDate.get(date)!;
  let out: TradeTick[] | null = null;
  if (date === ds.manifest?.tradeDate && ds.trades?.length) out = ds.trades as TradeTick[];
  else {
    const series = ds.historicalIntraday?.[date];
    if (series?.points?.length) out = deriveHistoricalDayView(series, ds.bars ?? [], ds.manifest).trades;
  }
  byDate.set(date, out);
  return out;
}
