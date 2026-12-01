/**
 * 大单透视（算法层纯函数）：把逐笔明细按委托号还原为「委托单」，按金额门槛筛出大单并统计。
 *
 * 市面口径（同花顺 / 东方财富「大单透视」）：
 * - 一个委托可能分多笔成交，大单以「委托」为单位：成交量 / 金额为该委托全部成交之和，
 *   均价 = 金额 ÷ 成交量，时间取最后一笔成交时间；
 * - 主动 / 被动：委托首笔成交时为主动方（逐笔 side 与委托方向一致）即「主动买 / 主动卖」，
 *   否则为「被动买 / 被动卖」；集合竞价成交无主动方向，一律记为被动；
 * - 时间归属：一个委托整体归到其最后一笔成交的时刻（成交完成时刻），区间 / 选中时刻只看这一时刻，
 *   列表命中、图上大单点、统计数字三者同一口径；
 * - 大单买 / 大单卖：区间内金额 ≥ 门槛的买 / 卖委托金额合计；净额 = 大单买 − 大单卖
 *   （只看买 / 只看卖时净额只计对应方向）；买入成本 = 大单买金额 ÷ 大单买量；
 * - 总成交：区间内全部逐笔成交额（不论大小单）。
 * 委托号来自 L2 逐笔明细（buyOrdId / sellOrdId），示例数据由 assignTradeOrderNos 生成示意号。
 * 均不修改入参、不依赖 DOM。
 */
import type { TradeTick } from '../types';

/**
 * 门槛档位（元）：市面常用 30 万 / 50 万 / 100 万 / 300 万 / 1000 万，
 * 另加 3000 万 / 5000 万 / 1 亿供高价大盘股使用（如 1 手即十余万元的个股）。
 */
export const BIG_ORDER_LEVELS: readonly number[] = Object.freeze([
  300_000, 500_000, 1_000_000, 3_000_000, 10_000_000,
]);

/** 大单透视默认筛选档位：100 万 */
export const DEFAULT_BIG_ORDER_MIN = 1_000_000;

/**
 * 自动门槛：取第一个能把大单筛到「委托总数一半以下」的档位，使大单是少数、净额有区分度；
 * 低价股通常落在 30 万，高价股自动上移。无委托时返回首档。
 * @param orders aggregateOrders 的结果
 * @param share 大单占比上限，缺省 0.5
 */
export function autoBigOrderMin(orders: readonly BigOrder[], share = 0.5): number {
  if (!orders.length) return BIG_ORDER_LEVELS[0];
  for (const lv of BIG_ORDER_LEVELS) {
    if (orders.filter((o) => o.amount >= lv).length <= orders.length * share) return lv;
  }
  return BIG_ORDER_LEVELS[BIG_ORDER_LEVELS.length - 1];
}

export type BigOrderSide = 'B' | 'S';
export type BigOrderFilter = 'all' | 'buy' | 'sell';

export interface BigOrder {
  ordId: string;
  side: BigOrderSide;
  /** 首笔成交时是否为主动方 */
  aggressive: boolean;
  /** 成交量（股） */
  volume: number;
  /** 成交额（元） */
  amount: number;
  /** 成交均价 */
  avgPrice: number;
  /** 最后一笔成交时间 HH:MM:SS */
  time: string;
  /** 所属分钟 HH:MM（最后一笔成交，对齐分时点） */
  minute: string;
  /** 首笔成交分钟 HH:MM（判断委托是否落在某区间） */
  firstMinute: string;
  /** 成交笔数 */
  fills: number;
}

export interface BigOrderQuery {
  /** 金额门槛（元），缺省 30 万 */
  min?: number;
  filter?: BigOrderFilter;
  /** 起止分钟 HH:MM（含），缺省全天 */
  from?: string;
  to?: string;
}

export interface BigOrderSummary {
  buyAmount: number;
  sellAmount: number;
  /** 净额：按 filter 只计对应方向 */
  net: number;
  buyCount: number;
  sellCount: number;
  activeBuyAmount: number;
  passiveBuyAmount: number;
  activeSellAmount: number;
  passiveSellAmount: number;
  /** 买入 / 卖出成本（大单成交均价），无大单时为 null */
  buyCost: number | null;
  sellCost: number | null;
  /** 区间全部逐笔成交额 */
  totalAmount: number;
}

type WithOrderNos = TradeTick & { buyOrdId?: string; sellOrdId?: string };

const clockOf = (t: string): string => (t.length === 5 ? `${t}:00` : t);

/**
 * 按委托号聚合逐笔成交为委托单（买卖两侧各自聚合），按最后成交时间升序。
 * @param trades 带 buyOrdId / sellOrdId 的逐笔明细（时间升序）
 */
export function aggregateOrders(trades: readonly WithOrderNos[]): BigOrder[] {
  const map = new Map<string, BigOrder>();
  for (const t of trades) {
    for (const side of ['B', 'S'] as const) {
      const id = side === 'B' ? t.buyOrdId : t.sellOrdId;
      if (!id) continue;
      const key = `${side}:${id}`;
      let o = map.get(key);
      if (!o) {
        o = {
          ordId: id, side, aggressive: t.side === side, volume: 0, amount: 0,
          avgPrice: 0, time: clockOf(t.time), minute: t.time.slice(0, 5), firstMinute: t.time.slice(0, 5), fills: 0,
        };
        map.set(key, o);
      }
      o.volume += t.volume;
      o.amount += t.amount;
      o.fills += 1;
      o.time = clockOf(t.time);
      o.minute = t.time.slice(0, 5);
    }
  }
  const out = [...map.values()];
  for (const o of out) o.avgPrice = o.volume > 0 ? o.amount / o.volume : 0;
  return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

/** 委托是否归属区间：按成交完成时刻（最后一笔成交分钟）判断，列表、图、统计共用 */
export function orderInRange(o: BigOrder, q: BigOrderQuery): boolean {
  return (!q.from || o.minute >= q.from) && (!q.to || o.minute <= q.to);
}

/** 按门槛、方向、区间筛选大单（不改顺序） */
export function selectBigOrders(orders: readonly BigOrder[], q: BigOrderQuery = {}): BigOrder[] {
  const min = q.min ?? BIG_ORDER_LEVELS[0];
  const filter = q.filter ?? 'all';
  return orders.filter((o) => o.amount >= min && orderInRange(o, q)
    && (filter === 'all' || (filter === 'buy' ? o.side === 'B' : o.side === 'S')));
}

/**
 * 区间大单统计：区间内（按成交完成时刻归属）的大单委托整体计入，与 selectBigOrders 列表一一对应。
 * 大单买 / 卖、单数、主被动拆分不受 filter 影响（与市面软件一致，始终同时展示），净额按 filter 只计对应方向。
 * 总成交 = 区间内全部逐笔成交额（不论大小单）。
 * @param orders aggregateOrders 的结果
 * @param trades 同一交易日逐笔
 * @param q 门槛 / 方向 / 区间
 */
export function summarizeBigOrders(
  orders: readonly BigOrder[], trades: readonly TradeTick[], q: BigOrderQuery = {},
): BigOrderSummary {
  const s = {
    buyAmount: 0, sellAmount: 0, buyCount: 0, sellCount: 0,
    activeBuyAmount: 0, passiveBuyAmount: 0, activeSellAmount: 0, passiveSellAmount: 0,
  };
  let buyVol = 0, sellVol = 0;
  for (const o of selectBigOrders(orders, { ...q, filter: 'all' })) {
    if (o.side === 'B') {
      s.buyAmount += o.amount; s.buyCount += 1; buyVol += o.volume;
      if (o.aggressive) s.activeBuyAmount += o.amount; else s.passiveBuyAmount += o.amount;
    } else {
      s.sellAmount += o.amount; s.sellCount += 1; sellVol += o.volume;
      if (o.aggressive) s.activeSellAmount += o.amount; else s.passiveSellAmount += o.amount;
    }
  }
  let totalAmount = 0;
  for (const t of trades) {
    const m = t.time.slice(0, 5);
    if ((!q.from || m >= q.from) && (!q.to || m <= q.to)) totalAmount += t.amount;
  }
  const filter = q.filter ?? 'all';
  return {
    ...s,
    net: (filter === 'sell' ? 0 : s.buyAmount) - (filter === 'buy' ? 0 : s.sellAmount),
    buyCost: buyVol > 0 ? s.buyAmount / buyVol : null,
    sellCost: sellVol > 0 ? s.sellAmount / sellVol : null,
    totalAmount,
  };
}

/**
 * 逐分钟大单主动净额（元）：门槛以上的大单中，主动买入 +成交额、主动卖出 −成交额，按成交完成分钟归属。
 * 与大单透视统计条「大单净额」（activeBuyAmount − activeSellAmount）同口径：全天累加即统计条净额。
 * 注意不能用委托口径 buyAmount − sellAmount：同一笔成交的买 / 卖委托金额相等，全天累计恒约为 0。
 */
export function bigOrderActiveNetByMinute(
  orders: readonly BigOrder[], q: Pick<BigOrderQuery, 'min'> = {},
): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of selectBigOrders(orders, { min: q.min, filter: 'all' })) {
    if (!o.aggressive) continue;
    const v = o.side === 'B' ? o.amount : -o.amount;
    out.set(o.minute, (out.get(o.minute) ?? 0) + v);
  }
  return out;
}

/**
 * 逐分钟大单净额：按成交完成分钟归属，与 summarizeBigOrders({ from: m, to: m }).net 同口径。
 * 只返回净额不为 0 的分钟（大单透视图上只有这些点可吸附 / 选中）。
 * @param orders aggregateOrders 的结果
 * @param q 门槛与方向（区间参数忽略）；metric = 'volume' 时返回净量（股），缺省为净额（元）
 */
export function bigOrderNetByMinute(
  orders: readonly BigOrder[], q: BigOrderQuery & { metric?: 'amount' | 'volume' } = {},
): Map<string, number> {
  const filter = q.filter ?? 'all';
  const key = q.metric === 'volume' ? 'volume' : 'amount';
  const out = new Map<string, number>();
  for (const o of selectBigOrders(orders, { min: q.min, filter: 'all' })) {
    const v = o.side === 'B' ? (filter === 'sell' ? 0 : o[key]) : (filter === 'buy' ? 0 : -o[key]);
    if (v !== 0) out.set(o.minute, (out.get(o.minute) ?? 0) + v);
  }
  for (const [m, v] of out) if (Math.abs(v) < 1e-6) out.delete(m);
  return out;
}

/**
 * 按区间比例把数值映射为点半径：|v| 在 [lo, hi] 内线性映射到 [rMin, rMax]，越界截断；
 * lo === hi（只有一个值或全部相等）时取区间中值。用于大单透视图上「点越大、净额绝对值越大」。
 */
export function proportionalRadius(v: number, lo: number, hi: number, rMin = 2.5, rMax = 8): number {
  const a = Math.abs(v);
  if (!(hi > lo)) return (rMin + rMax) / 2;
  const t = Math.max(0, Math.min(1, (a - lo) / (hi - lo)));
  return rMin + (rMax - rMin) * t;
}
