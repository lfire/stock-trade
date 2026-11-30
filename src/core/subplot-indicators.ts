/**
 * 副图指标注册表：新增副图只需注册一个描述符，不再修改 chart-context / stock-chart /
 * indicator-pane 三个核心文件。
 *
 * - 内置指标（VOL / AMOUNT / MACD / KDJ / VOL_RATIO）仍由 indicator-pane 原分支绘制，
 *   保持既有像素与口径不变；
 * - 扩展指标走注册表：描述符负责「数据（series）+ 信息栏文案（valueText）+ 适用模式」，
 *   绘制复用 indicator-pane 的通用渲染器（bar / line / compare）。
 * - 成交对比 VOLCMP 是第一个注册式实现，也是第三方扩展的参考样例。
 *
 * 本模块无 DOM 依赖：只 import 类型与算法层纯函数，SSR 安全。
 */
import { buildVolumeCompare, volumeComparePrevious } from '../algorithms/volume-compare';
import { bigTradeContribution,
  BIG_TRADE_AMOUNT, bigTradeNet, bigTradeNetByMinute, bigTradeNetByBucket, bigTradeNetByPeriod,
} from '../algorithms/big-trade-flow';
import { deriveHistoricalDayView, deriveHistoricalOrderFlow } from '../algorithms/historical-intraday';
import { pendingVolumeByMinute } from '../algorithms/order-book';
import { PERIODS } from './bar-aggregator';
import { fundGameByMinute, FUND_TIER_LABELS, FUND_TIER_COLOR_KEYS } from '../algorithms/fund-game';
import type { ChartContext } from './chart-context';
import type { Bar, ChartDataset, ChartMode, IntradayPoint, OrderRecord, TradeTick } from '../types';

/** 内置指标（顺序即下拉顺序）；对外常量 SUBPLOT_INDICATORS 保持这 5 项不变 */
export const BUILTIN_SUBPLOT_INDICATORS: readonly string[] = Object.freeze([
  'VOL', 'AMOUNT', 'MACD', 'KDJ', 'VOL_RATIO',
]);

const BUILTIN_LABELS: Readonly<Record<string, string>> = Object.freeze({
  VOL: '成交量', AMOUNT: '成交额', MACD: 'MACD', KDJ: 'KDJ', VOL_RATIO: '量比',
});

/**
 * 通用渲染器：bar = 涨跌着色柱；line = 单折线；compare = 当前实线 + 对照半透明线；
 * zero-line = 以 0 轴为中线的折线（纵轴对称、正负分段着色）；net-bar = 以 0 轴为中线的正负柱（正红上、负绿下）；
 * pair-line = 两条同轴折线（value 红 / alt 绿，如总买 / 总卖）。
 */
export type SubplotRenderType = 'bar' | 'line' | 'compare' | 'zero-line' | 'net-bar' | 'pair-line' | 'multi-series';

export interface SubplotPoint {
  value: number | null;
  /** bar 渲染器的涨跌着色 */
  up?: boolean;
  /** compare 渲染器的对照值 */
  prev?: number;
  /** pair-line 渲染器的第二条线（绿） */
  alt?: number | null;
  /** multi-line 渲染器：多条同轴曲线的同一时刻取值（顺序由描述符定义） */
  lines?: (number | null)[];
}

export interface SubplotSeries {
  type: SubplotRenderType;
  /** 与当前主图序列等长（分时 = getSeries()，K 线 = getBars()）；视口裁剪由副图完成 */
  values: SubplotPoint[];
}

/** 信息栏格式化工具（由组件注入，保证与内置指标同一套样式） */
export interface SubplotFormat {
  b(v: unknown): string;
  shortNum(v: unknown): string;
  /**
   * 带色、定宽的「标签 + 数值」：color 取色板键（与副图曲线同色），width 为数值区宽度（ch），
   * 鼠标划过时数值长短变化不会推动后续指标。组件内置实现一定提供；第三方 fmt 可缺省。
   */
  item?(label: string, value: string, color?: SubplotColorKey, width?: number): string;
}

/** 副图信息栏可用的着色键（与 indicator-pane 绘制曲线所用色板键一致） */
export type SubplotColorKey = 'avg' | 'chipLoss' | 'up' | 'down' | 'text' | 'textMuted';

export interface SubplotIndicatorDef {
  /** 大写 id，写入 indicator 属性与下拉 value */
  id: string;
  /** 下拉中文名 */
  label: string;
  /** 适用模式，缺省两种模式都可用 */
  modes?: readonly ChartMode[];
  /** 当前模式不可用时信息栏的提示文案 */
  unavailableText?: string;
  /** 纵轴单位口径（传给 pickUnit），缺省用 id；量类指标可设为 'VOL' 得到 万 / 亿 单位 */
  axisUnit?: string;
  /** 计算整条序列（纯函数风格：只读 ctx，不改 ctx） */
  series(ctx: ChartContext): SubplotSeries;
  /** 十字光标所在下标（全序列下标）的信息栏文案，可含 <b> 标签 */
  valueText(ctx: ChartContext, index: number, fmt: SubplotFormat): string;
  /**
   * 历史分时播放时，播放头所在分钟「尚未走完」的实时值（可选）：partial 为分钟内快照（time 含秒）。
   * 提供后该副图在当前分钟随每 3 秒一帧推进；不提供则当前分钟走完才绘制，避免泄露整分钟数据。
   */
  livePoint?(ctx: ChartContext, index: number, partial: IntradayPoint): SubplotPoint | null;
}

/** 成交对比：当天与前一交易日累计成交量（市面常用口径），仅分时可用 */
const VOLUME_COMPARE: SubplotIndicatorDef = {
  id: 'VOLCMP',
  label: '成交对比',
  modes: ['intraday'],
  unavailableText: '成交对比（仅分时）',
  axisUnit: 'VOL',
  series(ctx) {
    const cmp = buildVolumeCompare(
      ctx.getSeries() as IntradayPoint[], volumeComparePrevious(ctx.dataset as ChartDataset),
    );
    return { type: 'compare', values: cmp.map((v) => ({ value: v.value, prev: v.prev })) };
  },
  valueText(ctx, index, fmt) {
    const cmp = buildVolumeCompare(
      ctx.getSeries() as IntradayPoint[], volumeComparePrevious(ctx.dataset as ChartDataset),
    );
    const at = cmp[Math.max(0, Math.min(cmp.length - 1, index))];
    const cur = fmt.shortNum(at?.value ?? 0);
    const prev = fmt.shortNum(at?.prev ?? 0);
    // 今 = 实线（avg 色）、昨 = 对照线（chipLoss 色），与 compare 渲染器同色
    if (fmt.item) return `累计 ${fmt.item('今', cur, 'avg', 9)}${fmt.item('昨', prev, 'chipLoss', 9)}`;
    return `累计 今 ${fmt.b(cur)}  昨 ${fmt.b(prev)}`;
  },
};

/** 各数据集按交易日缓存的逐笔（当日取 dataset.trades，历史日由 historicalIntraday 现场派生） */
const tradesCache = new WeakMap<object, Map<string, TradeTick[] | null>>();
function tradesOf(ds: ChartDataset, date: string): TradeTick[] | null {
  let byDate = tradesCache.get(ds);
  if (!byDate) { byDate = new Map(); tradesCache.set(ds, byDate); }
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

/** 大单净额序列缓存：按数据集 + 模式 + 周期 + 序列长度 / 首末时间（序列不变则复用） */
const bigNetCache = new WeakMap<object, Map<string, SubplotSeries>>();

function bigNetSeries(ctx: ChartContext): SubplotSeries {
  const ds = ctx.dataset as ChartDataset | null;
  const series = ctx.getSeries();
  if (!ds || !series.length) return { type: ctx.mode === 'intraday' ? 'zero-line' : 'net-bar', values: [] };
  const first = series[0] as { timestamp?: number }, last = series[series.length - 1] as { timestamp?: number };
  const key = `${ctx.mode}|${ctx.period}|${series.length}|${first.timestamp}|${last.timestamp}`;
  let cache = bigNetCache.get(ds);
  if (!cache) { cache = new Map(); bigNetCache.set(ds, cache); }
  const hit = cache.get(key);
  if (hit) return hit;
  let out: SubplotSeries;
  if (ctx.mode === 'intraday') {
    // 分时（含多日、历史分时）：按交易日分段，每段从 0 起累计当日大单净额
    const pts = series as IntradayPoint[];
    const values: SubplotPoint[] = new Array(pts.length);
    let i = 0;
    while (i < pts.length) {
      const date = pts[i].tradeDate || ds.manifest.tradeDate;
      let j = i;
      while (j < pts.length && (pts[j].tradeDate || ds.manifest.tradeDate) === date) j += 1;
      const trades = tradesOf(ds, date);
      const cum = trades
        ? bigTradeNetByMinute(trades, pts.slice(i, j).map((p) => p.time.slice(0, 5))).cumulative : null;
      for (let k = i; k < j; k += 1) values[k] = { value: cum ? cum[k - i] : null };
      i = j;
    }
    out = { type: 'zero-line', values };
  } else {
    const bars = series as Array<Bar & { label?: string }>;
    const meta = PERIODS.find((p) => p.key === ctx.period);
    let nets: Array<number | null>;
    if (meta?.kind === 'minute') {
      const trades = tradesOf(ds, ds.manifest.tradeDate);
      nets = trades ? bigTradeNetByBucket(trades, bars.map((b) => b.label ?? ''), meta.size ?? 1) : bars.map(() => null);
    } else {
      const days = (ds.bars ?? []).map((b) => b.tradeDate);
      const netByDate = new Map<string, number>();
      for (const d of days) {
        const t = tradesOf(ds, d);
        if (t) netByDate.set(d, bigTradeNet(t));
      }
      nets = bigTradeNetByPeriod(bars.map((b) => b.tradeDate), days, netByDate);
    }
    out = { type: 'net-bar', values: nets.map((v) => ({ value: v, up: v == null ? undefined : v >= 0 })) };
  }
  cache.set(key, out);
  return out;
}

/** 当前序列每个点的大单净额（K 线为每根净额、分时为当日累计；无逐笔数据处为 null），供区间统计等复用 */
export function bigNetPerBar(ctx: ChartContext): Array<number | null> {
  return bigNetSeries(ctx).values.map((v) => v.value);
}

/**
 * 大单净额：分时 / 历史分时为当日累计曲线（0 轴居中），K 线为每根的净额柱（正红向上、负绿向下）。
 * 大单 = 单笔成交额 ≥ 30 万元；净额 = 主动买入大单额 − 主动卖出大单额（见 algorithms/big-trade-flow）。
 * 没有逐笔数据的交易日不画（K 线上表现为无柱）。
 */
const BIG_TRADE_NET: SubplotIndicatorDef = {
  id: 'BIGNET',
  label: '大单净额',
  axisUnit: 'AMOUNT',
  series: bigNetSeries,
  livePoint: bigNetLivePoint,
  valueText(ctx, index, fmt) {
    const s = bigNetSeries(ctx);
    // 播放中当前分钟未走完：信息栏取分钟内实时累计值，与曲线末端一致
    const live = index === ctx.playhead && ctx.playheadLive && ctx.playheadPartial
      ? bigNetLivePoint(ctx, index, ctx.playheadPartial) : null;
    const v = live ? live.value ?? null
      : (s.values[Math.max(0, Math.min(s.values.length - 1, index))]?.value ?? null);
    const text = v == null ? '—' : `${v > 0 ? '+' : ''}${fmt.shortNum(v)}`;
    const color = v == null || v === 0 ? 'text' : v > 0 ? 'up' : 'down';
    const label = ctx.mode === 'intraday' ? '累计净额' : '净额';
    const note = `(≥${BIG_TRADE_AMOUNT / 1e4}万)`;
    if (fmt.item) return `<span class="ip">${note}</span>${fmt.item(label, text, color, 10)}`;
    return `${note} ${label} ${fmt.b(text)}`;
  },
};

/**
 * 大单净额的分钟内实时值（历史分时播放每 3 秒一帧）：上一分钟的当日累计 + 本分钟内
 * 截至快照秒的大单贡献。逐笔归属与 bigTradeNetByMinute 完全一致（按 HH:MM 归入同名分钟，
 * 早于当日首个分时点的成交（集合竞价）归入首点，晚于末点的归入末点），因此第 20 帧与整分钟值相同。
 */
function bigNetLivePoint(ctx: ChartContext, index: number, partial: IntradayPoint): SubplotPoint | null {
  const ds = ctx.dataset as ChartDataset | null;
  if (!ds || ctx.mode !== 'intraday') return null;
  const pts = ctx.getSeries() as IntradayPoint[];
  const p = pts[index];
  if (!p) return null;
  const date = p.tradeDate || ds.manifest.tradeDate;
  const trades = tradesOf(ds, date);
  if (!trades) return null;
  const dayOf = (q: IntradayPoint | undefined) => q?.tradeDate || ds.manifest.tradeDate;
  let first = index, last = index;
  while (first > 0 && dayOf(pts[first - 1]) === date) first -= 1;
  while (last < pts.length - 1 && dayOf(pts[last + 1]) === date) last += 1;
  const minute = p.time.slice(0, 5);
  const firstMin = pts[first].time.slice(0, 5), lastMin = pts[last].time.slice(0, 5);
  const cutoff = partial.time.length > 5 ? partial.time : `${partial.time}:59`;
  const prev = index > first ? (bigNetSeries(ctx).values[index - 1]?.value ?? 0) : 0;
  let add = 0;
  for (const t of trades) {
    const m = t.time.slice(0, 5);
    const inMinute = m === minute
      || (index === first && m < firstMin) || (index === last && m > lastMin);
    if (inMinute && t.time <= cutoff) add += bigTradeContribution(t);
  }
  return { value: prev + add };
}

/** 各数据集按交易日缓存的逐笔委托（当日取 dataset.orders，历史日按示例口径生成或取授权注入） */
const ordersCache = new WeakMap<object, Map<string, OrderRecord[] | null>>();
function ordersOf(ds: ChartDataset, date: string): OrderRecord[] | null {
  let byDate = ordersCache.get(ds);
  if (!byDate) { byDate = new Map(); ordersCache.set(ds, byDate); }
  if (byDate.has(date)) return byDate.get(date)!;
  let out: OrderRecord[] | null = null;
  if (date === ds.manifest?.tradeDate && ds.orders?.length) out = ds.orders as OrderRecord[];
  else {
    const series = ds.historicalIntraday?.[date];
    if (series?.points?.length) out = deriveHistoricalOrderFlow(series, ds.bars ?? [], ds.manifest);
  }
  byDate.set(date, out?.length ? out : null);
  return byDate.get(date)!;
}

const buySellCache = new WeakMap<object, Map<string, SubplotSeries>>();

/** 总买 / 总卖序列：按交易日分段，每分钟回放委托簿得到未成交挂单总量 */
function buySellSeries(ctx: ChartContext): SubplotSeries {
  const ds = ctx.dataset as ChartDataset | null;
  const pts = ctx.getSeries() as IntradayPoint[];
  if (!ds || !pts.length || ctx.mode !== 'intraday') return { type: 'pair-line', values: [] };
  const key = `${pts.length}|${pts[0].timestamp}|${pts[pts.length - 1].timestamp}`;
  let cache = buySellCache.get(ds);
  if (!cache) { cache = new Map(); buySellCache.set(ds, cache); }
  const hit = cache.get(key);
  if (hit) return hit;
  const values: SubplotPoint[] = new Array(pts.length);
  let i = 0;
  while (i < pts.length) {
    const date = pts[i].tradeDate || ds.manifest.tradeDate;
    let j = i;
    while (j < pts.length && (pts[j].tradeDate || ds.manifest.tradeDate) === date) j += 1;
    const orders = ordersOf(ds, date);
    const r = orders ? pendingVolumeByMinute(orders, pts.slice(i, j)) : null;
    for (let k = i; k < j; k += 1) values[k] = { value: r ? r.buy[k - i] : null, alt: r ? r.sell[k - i] : null };
    i = j;
  }
  const out: SubplotSeries = { type: 'pair-line', values };
  cache.set(key, out);
  return out;
}

/**
 * 总买总卖：每分钟盘口上全部未成交买单（总买，红）与卖单（总卖，绿）的挂单量（委托簿快照，非成交量），单位股。
 * 只在分时（含多日、历史分时）可用，K 线下该副图不参与布局。
 */
const BUY_SELL_TOTAL: SubplotIndicatorDef = {
  id: 'BUYSELL',
  label: '总买总卖',
  modes: ['intraday'],
  unavailableText: '总买总卖（仅分时）',
  axisUnit: 'VOL',
  series: buySellSeries,
  valueText(ctx, index, fmt) {
    // 委托流属于 Level-2：缺失时曲线留空，并在信息栏说明原因，避免误读为「无成交」
    if (!(ctx.dataset?.orders?.length)) return '总买总卖（需 L2 委托数据）';
    const s = buySellSeries(ctx);
    const at = s.values[Math.max(0, Math.min(s.values.length - 1, index))];
    const text = (v: number | null | undefined) => (v == null ? '—' : fmt.shortNum(v));
    if (fmt.item) return `${fmt.item('总买', text(at?.value), 'up', 9)}${fmt.item('总卖', text(at?.alt), 'down', 9)}`;
    return `总买 ${fmt.b(text(at?.value))}  总卖 ${fmt.b(text(at?.alt))}`;
  },
};

/** 资金博弈序列：按当日逐笔把四档资金聚合成与分时点等长的 4 条曲线 */
function fundGameSeries(ctx: ChartContext): SubplotSeries {
  const pts = ctx.getSeries() as IntradayPoint[];
  const ds = ctx.dataset as ChartDataset | null;
  const date = ds?.manifest?.tradeDate ?? null;
  const trades = ds && date ? tradesOf(ds, date) : null;
  const m = fundGameByMinute(trades ?? [], pts, date);
  return {
    type: 'multi-series',
    values: pts.map((_, i) => ({ value: null, lines: [m[0][i], m[1][i], m[2][i], m[3][i]] })),
  };
}

/**
 * 资金博弈：小单（绿）/ 中单（蓝）/ 大单（黄）/ 超大单（红）每分钟成交额，仅分时可用。
 * 分档阈值与「或」口径见 algorithms/fund-game.ts。
 */
const FUND_GAME: SubplotIndicatorDef = {
  id: 'FUNDGAME',
  label: '资金博弈',
  modes: ['intraday'],
  unavailableText: '资金博弈（仅分时）',
  axisUnit: 'AMOUNT',
  series: fundGameSeries,
  valueText(ctx, index, fmt) {
    const s = fundGameSeries(ctx);
    const at = s.values[Math.max(0, Math.min(s.values.length - 1, index))];
    const lines = at?.lines ?? [];
    const value = (k: number) => fmt.shortNum(lines[k] ?? 0);
    if (fmt.item) return FUND_TIER_LABELS
      .map((label, k) => fmt.item!(label, value(k), FUND_TIER_COLOR_KEYS[k], 8)).join('');
    return FUND_TIER_LABELS.map((label, k) => `${label} ${fmt.b(value(k))}`).join('  ');
  },
};

const REGISTRY: Map<string, SubplotIndicatorDef> = new Map([
  [VOLUME_COMPARE.id, VOLUME_COMPARE],
  [BIG_TRADE_NET.id, BIG_TRADE_NET],
  [BUY_SELL_TOTAL.id, BUY_SELL_TOTAL],
  [FUND_GAME.id, FUND_GAME],
]);

/** 副图在当前模式下是否参与布局：内置指标始终参与；扩展指标按其 modes 判断 */
export function subplotVisibleIn(id: string, mode: ChartMode): boolean {
  const def = REGISTRY.get(String(id || '').toUpperCase());
  return !def || subplotAvailableIn(def, mode);
}

/**
 * 注册（或覆盖）一个扩展副图指标；不可覆盖内置 5 项。
 * 注册后立即出现在副图下拉中，并可通过 setSubplotIndicator(index, id) 切换。
 * @returns 注册后的全部可选指标 id
 */
export function registerSubplotIndicator(def: SubplotIndicatorDef): string[] {
  const id = String(def?.id || '').toUpperCase();
  if (!id || BUILTIN_SUBPLOT_INDICATORS.includes(id)) {
    throw new Error(`registerSubplotIndicator: 非法或与内置冲突的 id「${def?.id}」`);
  }
  if (typeof def.series !== 'function' || typeof def.valueText !== 'function') {
    throw new Error(`registerSubplotIndicator: ${id} 缺少 series / valueText`);
  }
  REGISTRY.set(id, { ...def, id });
  return subplotIndicatorIds();
}

/** 扩展指标描述符（内置指标返回 undefined） */
export function getSubplotIndicator(id: string): SubplotIndicatorDef | undefined {
  return REGISTRY.get(String(id || '').toUpperCase());
}

/** 全部可选指标 id：内置在前，扩展按注册顺序在后 */
export function subplotIndicatorIds(): string[] {
  return [...BUILTIN_SUBPLOT_INDICATORS, ...REGISTRY.keys()];
}

export function isSubplotIndicator(id: string): boolean {
  const upper = String(id || '').toUpperCase();
  return BUILTIN_SUBPLOT_INDICATORS.includes(upper) || REGISTRY.has(upper);
}

export function subplotIndicatorLabel(id: string): string {
  const upper = String(id || '').toUpperCase();
  return BUILTIN_LABELS[upper] ?? REGISTRY.get(upper)?.label ?? upper;
}

/** 扩展指标在给定模式下是否可用（内置指标恒为 true） */
export function subplotAvailableIn(def: SubplotIndicatorDef, mode: ChartMode | null): boolean {
  return !def.modes || (mode != null && def.modes.includes(mode));
}
