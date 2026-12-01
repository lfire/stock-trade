/**
 * 单个交易日分时的副图序列（大单透视等独立 SVG 视图用，纯函数、SSR 安全）。
 *
 * 与主图副图同口径：
 * - VOL / AMOUNT：每分钟成交量（股）/ 成交额（元），按与上一分钟价格比较着色（首分钟比昨收）；
 * - BIGNET：大单累计净额（元），由调用方传入每分钟净额（大单透视传当前筛选门槛下的主动方向净额，
 *   与统计条「大单净额」同口径，全天累加即统计条数值），按分钟累加；
 * - FUNDGAME：小单 / 中单 / 大单 / 超大单每分钟成交额（algorithms/fund-game）；
 * - VOL_RATIO：量比 = 当日截至该分钟的每分钟均量 ÷ 前 5 日每分钟均量（与主图分时量比同源）；
 * - MACD：以分钟收盘价计算 DIF / DEA / MACD 柱（参数默认 12 / 26 / 9）。
 */
import type { Bar, IntradayPoint, MACDParams, TradeTick } from '../types';
import { fundGameByMinute, FUND_TIER_LABELS, FUND_TIER_COLOR_KEYS } from './fund-game';
import { intradayVolumeRatioSeries } from './volume-ratio';
import { macd } from './indicators';

export const DAY_SUBPLOTS = [
  { id: 'VOL', label: '成交量' },
  { id: 'AMOUNT', label: '成交额' },
  { id: 'BIGNET', label: '大单净额' },
  { id: 'FUNDGAME', label: '资金博弈' },
  { id: 'VOL_RATIO', label: '量比' },
  { id: 'MACD', label: 'MACD' },
] as const;

export type DaySubplotId = typeof DAY_SUBPLOTS[number]['id'];

export const isDaySubplotId = (v: unknown): v is DaySubplotId =>
  DAY_SUBPLOTS.some((d) => d.id === v);

export interface DaySubplotInput {
  points: readonly IntradayPoint[];
  preClose: number;
  /** FUNDGAME 用 */
  trades?: readonly TradeTick[];
  /** FUNDGAME 用：分时点带 tradeDate 时须传入该交易日（与主图资金博弈调用一致），否则逐笔匹配不到分钟 */
  tradeDate?: string | null;
  /** VOL_RATIO 用：前 5 个交易日的日均成交量（股） */
  avg5Volume?: number;
  /** BIGNET 用：分时下标 → 该分钟大单净额（元） */
  bigNetByIndex?: ReadonlyMap<number, number>;
  /** MACD 参数 */
  macd?: Partial<MACDParams>;
}

export type Tone = 'up' | 'down' | 'flat';

export type DaySubplotSeries =
  | { type: 'bar'; values: Array<{ value: number; tone: Tone }> }
  | { type: 'zero-line'; values: number[] }
  | { type: 'line'; values: number[]; baseline?: number }
  | { type: 'lines'; lines: Array<{ label: string; colorKey: string; values: number[] }> }
  | { type: 'macd'; dif: Array<number | null>; dea: Array<number | null>; hist: Array<number | null> };

export function daySubplotSeries(id: DaySubplotId, input: DaySubplotInput): DaySubplotSeries {
  const pts = input.points;
  switch (id) {
    case 'VOL':
    case 'AMOUNT': {
      const key = id === 'VOL' ? 'volume' : 'amount';
      return {
        type: 'bar',
        values: pts.map((p, i) => {
          const prev = i > 0 ? pts[i - 1].price : input.preClose;
          return { value: p[key] || 0, tone: p.price > prev ? 'up' : p.price < prev ? 'down' : 'flat' };
        }),
      };
    }
    case 'BIGNET': {
      let acc = 0;
      return { type: 'zero-line', values: pts.map((_, i) => (acc += input.bigNetByIndex?.get(i) ?? 0)) };
    }
    case 'FUNDGAME': {
      const m = fundGameByMinute(input.trades ?? [], pts, input.tradeDate ?? null);
      return {
        type: 'lines',
        lines: FUND_TIER_LABELS.map((label, k) => ({ label, colorKey: FUND_TIER_COLOR_KEYS[k], values: m[k] })),
      };
    }
    case 'VOL_RATIO':
      return {
        type: 'line',
        baseline: 1,
        values: intradayVolumeRatioSeries([...pts], input.avg5Volume ?? 0).map((v) => v.value),
      };
    case 'MACD': {
      const bars = pts.map((p) => ({ close: p.price }) as Bar);
      const r = macd(bars, input.macd ?? {});
      return {
        type: 'macd',
        dif: r.map((v) => v.dif ?? null),
        dea: r.map((v) => v.dea ?? null),
        hist: r.map((v) => v.macd ?? null),
      };
    }
    default:
      return { type: 'bar', values: [] };
  }
}
