/**
 * 分钟级 K 线（1 / 5 / 15 / 30 / 60 / 120 分钟）：由多日分时点 + 当日逐笔推导，纯函数、SSR 安全。
 *
 * 数据现状：分时点每分钟只有一个价格（分钟收盘价），没有分钟内的开 / 高 / 低。
 * 若直接拿分时点做 OHLC，1 分钟 K 全部是一字线、N 分钟 K 的开盘取的是首分钟收盘价。
 * 推导口径（与行情软件一致）：
 * - 1 分钟 K：收 = 该分钟分时价；开 = 本分钟第一笔成交价，无成交时取上一分钟收盘（当日首分钟取自身）；
 *   高 / 低 = 开、收与本分钟全部逐笔成交价的极值；量额 = 分时点增量。无逐笔时退化为「开 = 上一分钟收」。
 * - 逐笔归属：每笔归入「分钟 ≥ 成交分钟」的第一个分时点（集合竞价成交归入首点），与历史分时播放同口径。
 * - N 分钟 K：按交易时段分桶（intradayBucket，上午 / 下午各自独立、绝不跨午休，11:30 / 15:00 收盘点
 *   归入所在时段最后一根）；开 = 首个 1 分钟开、收 = 末个 1 分钟收、高低取极值、量额求和；
 *   label = 桶起始时刻（上午 09:30 + k·size，下午 13:00 + k·size）。
 * - 多日：按交易日分别分桶（每日 240 / size 根），数据不足一日时按现有分时点照常出根。
 * - 昨收：当日首根取该交易日昨收（preCloseOf，可正确处理除权），其余取上一根收盘；
 *   涨跌 / 涨跌幅 / 振幅均相对昨收。
 * - 换手率 = 量 / 流通股本 × 100；量比 = 当日截至本根的每分钟均量 ÷ 前 5 日每分钟均量（标准量比定义）。
 */
import type { Bar, IntradayPoint, TradeTick } from '../types';
import { intradayBucket, elapsedMarketMinutes } from './market-time';
import { DAY_MINUTES, AM_START, PM_START } from '../core/market-constants';

type Tick = Pick<TradeTick, 'time' | 'price'> & { phase?: string };

export interface MinuteBar extends Bar {
  /** 桶起始时刻 'HH:MM' */
  label: string;
  /** 量比（当日截至本根）；缺前 5 日日 K 时缺省 */
  volumeRatio?: number;
}

export interface MinuteBarOptions {
  /** 单日分时点无 tradeDate 时回退的交易日 */
  fallbackDate: string;
  /** 交易日昨收（当日首根 preClose 与涨跌基准） */
  preCloseOf?: (date: string) => number | undefined;
  /** 交易日逐笔（分钟内开 / 高 / 低）；缺省或 null 时按「开 = 上一分钟收」推导 */
  tradesOf?: (date: string) => readonly Tick[] | null | undefined;
  /** 流通股本（换手率）；缺省时换手率为 0 */
  floatShares?: number;
  /** 交易日之前 5 个交易日的日均成交量（量比）；缺省或 ≤0 时不给量比 */
  avg5VolumeOf?: (date: string) => number | undefined;
}

interface MinuteOHLC { p: IntradayPoint; open: number; high: number; low: number; close: number }

const pad = (v: number): string => String(v).padStart(2, '0');
const clock = (n: number): string => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;

/** 分桶键 's:k' → 桶起始时刻 */
export function minuteBucketLabel(key: string, size: number): string {
  const [s, k] = key.split(':').map(Number);
  return clock((s === 1 ? PM_START : AM_START) + k * size);
}

/** 单个交易日的 1 分钟 OHLC（points 已按时间升序、同一交易日） */
function dayMinuteOHLC(points: readonly IntradayPoint[], trades: readonly Tick[] | null | undefined): MinuteOHLC[] {
  const first: Array<number | undefined> = new Array(points.length);
  const hi: number[] = points.map(() => -Infinity);
  const lo: number[] = points.map(() => Infinity);
  if (trades?.length) {
    const sorted = [...trades].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    let pi = 0;
    for (const t of sorted) {
      // 盘后（afterHours）成交按行情惯例不计入分时 / 日 K 量额，也不参与分钟 K 开高低；
      // 逐笔明细仍完整展示这些成交，二者口径差异由此产生（如 11-13 的 8 笔 / 1400 手）
      if (t.phase === 'afterHours') continue;
      const m = (t.time || '').slice(0, 5);
      while (pi < points.length - 1 && points[pi].time.slice(0, 5) < m) pi += 1;
      if (!(t.price > 0)) continue;
      if (first[pi] === undefined) first[pi] = t.price;
      if (t.price > hi[pi]) hi[pi] = t.price;
      if (t.price < lo[pi]) lo[pi] = t.price;
    }
  }
  const out: MinuteOHLC[] = [];
  points.forEach((p, i) => {
    const close = p.price;
    const open = first[i] ?? (i > 0 ? points[i - 1].price : close);
    out.push({
      p, open, close,
      high: Math.max(open, close, hi[i]),
      low: Math.min(open, close, lo[i]),
    });
  });
  return out;
}

/**
 * 分时点（可多日）→ 分钟 K。
 * @param points 分时点（单日或多日，按时间升序；> 15:00 的点忽略）
 * @param size   每根分钟数（1 / 5 / 15 / 30 / 60 / 120）
 */
export function buildMinuteBars(
  points: readonly IntradayPoint[], size: number, opts: MinuteBarOptions,
): MinuteBar[] {
  const n = Math.max(1, Math.floor(size));
  const byDay = new Map<string, IntradayPoint[]>();
  for (const p of points || []) {
    if (!p || p.time > '15:00') continue;
    const d = p.tradeDate || opts.fallbackDate;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d)!.push(p);
  }
  const out: MinuteBar[] = [];
  const shares = opts.floatShares && opts.floatShares > 0 ? opts.floatShares : 0;
  for (const [date, dayPts] of byDay) {
    const minutes = dayMinuteOHLC(dayPts, opts.tradesOf?.(date));
    const avg5 = opts.avg5VolumeOf?.(date) ?? 0;
    const perMinute5 = avg5 > 0 ? avg5 / DAY_MINUTES : 0;
    const dayPre = opts.preCloseOf?.(date);
    const groups = new Map<string, MinuteOHLC[]>();
    for (const m of minutes) {
      const key = intradayBucket(m.p.time, n);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(m);
    }
    let cumVol = 0;
    let firstOfDay = true;
    for (const [key, g] of groups) {
      const last = g[g.length - 1];
      let high = -Infinity, low = Infinity, volume = 0, amount = 0;
      for (const m of g) {
        if (m.high > high) high = m.high;
        if (m.low < low) low = m.low;
        volume += m.p.volume || 0;
        amount += m.p.amount || 0;
      }
      cumVol += volume;
      const prevClose = out.length ? out[out.length - 1].close : undefined;
      const preClose = (firstOfDay && dayPre && dayPre > 0 ? dayPre : undefined)
        ?? prevClose ?? dayPre ?? g[0].open;
      firstOfDay = false;
      const open = g[0].open, close = last.close;
      const bar: MinuteBar = {
        timestamp: last.p.timestamp, tradeDate: date, label: minuteBucketLabel(key, n),
        open, high, low, close, preClose, volume, amount,
        turnoverRate: shares ? (volume / shares) * 100 : 0,
        amplitude: preClose ? +(((high - low) / preClose) * 100).toFixed(2) : 0,
        pctChg: preClose ? +(((close - preClose) / preClose) * 100).toFixed(2) : 0,
        change: +(close - preClose).toFixed(2),
        limitState: '',
      };
      if (perMinute5 > 0) bar.volumeRatio = (cumVol / elapsedMarketMinutes(last.p.time)) / perMinute5;
      out.push(bar);
    }
  }
  return out;
}

/** 前 5 个交易日的日均成交量（不含该日）；不足 5 日按现有天数平均，无数据为 0 */
export function avg5DailyVolume(bars: readonly Bar[], date: string): number {
  const prev = bars.filter((b) => b.tradeDate < date).slice(-5);
  return prev.length ? prev.reduce((s, b) => s + (b.volume || 0), 0) / prev.length : 0;
}
