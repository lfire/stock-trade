/**
 * Tushare Pro → ChartDataset 适配层（纯函数、SSR 安全、不发起网络请求）。
 *
 * 输入为 Tushare HTTP API 的 `data.fields` + `data.items`（也接受等价的对象数组），
 * 输出工程标准 `ChartDataset`。所有单位 / 代码 / 日期 / 时间 / 复权 / 涨跌停口径
 * 在此一处收口，接入方不需要改写组件。
 *
 * 官方接口与字段见 docs/08-Tushare 接口对齐分析.md：
 *  daily / stk_mins / daily_basic / stk_limit / adj_factor / cyq_perf /
 *  cyq_chips / stk_auction / stk_auction_c / realtime_quote / stock_basic / trade_cal。
 *
 * 注意：Tushare 公开接口不提供集合竞价逐 9 秒过程、Level-2 逐笔委托 /
 * 十档全景盘口 / 盘口场景，这些字段一律留空，由 deriveDataset() 的
 * 缺数据降级体系统一隐藏入口、不留半可用控件。
 */
import type {
  Adjust, Bar, ChartDataset, ChipDataset, ChipHistogram, ChipStat,
  DepthSnapshot, HistoricalIntradayMap, IntradayPoint, LimitState, Manifest,
} from '../types';
import { limitRateFor } from '../algorithms/price-limits';

// ---------------------------------------------------------------- 输入形状
/** Tushare HTTP 返回体中的 data 部分（fields 与 items 一一对应） */
export interface TushareTable {
  fields?: string[];
  items?: Array<Array<string | number | null>>;
}
export type TushareRows = Array<Record<string, string | number | null>>;

export interface TushareSource {
  /** stock_basic：ts_code / symbol / name / list_date … */
  stock_basic?: TushareTable | TushareRows;
  /** daily：未复权日线，vol 单位手、amount 单位千元 */
  daily?: TushareTable | TushareRows;
  /** daily_basic：turnover_rate / volume_ratio / float_share(万股) / limit_status … */
  daily_basic?: TushareTable | TushareRows;
  /** stk_limit：官方 up_limit / down_limit */
  stk_limit?: TushareTable | TushareRows;
  /** adj_factor：复权因子 */
  adj_factor?: TushareTable | TushareRows;
  /** stk_mins（freq=1min）：trade_time / open / close / high / low / vol(股) / amount(元) */
  stk_mins?: TushareTable | TushareRows;
  /** cyq_perf：分位成本 / 加权均成本 / 胜率 */
  cyq_perf?: TushareTable | TushareRows;
  /** cyq_chips：price / percent(%) 筹码分布 */
  cyq_chips?: TushareTable | TushareRows;
  /** stk_auction / stk_auction_c：仅当日竞价汇总，不生成竞价过程序列 */
  stk_auction?: TushareTable | TushareRows;
  stk_auction_c?: TushareTable | TushareRows;
  /** realtime_quote：实时五档快照（b1_p/b1_v … a5_p/a5_v，量单位手） */
  realtime_quote?: TushareTable | TushareRows;
  /** trade_cal：cal_date / is_open */
  trade_cal?: TushareTable | TushareRows;
}

export interface TushareAdapterOptions {
  /** 复权方式，默认 'none'（daily 本身未复权） */
  adjust?: Adjust;
  /** 市场本地时间与 UTC 的时差（小时），A 股默认 +8 */
  utcOffsetHours?: number;
  /** 指定当前交易日，默认取 daily 最后一个交易日 */
  tradeDate?: string;
}

// ---------------------------------------------------------------- 基础工具
const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const r2 = (v: number): number => Math.round(v * 100) / 100;

/** fields + items（或对象数组）→ 对象数组；空 / 缺字段返回 [] */
export function parseTushareTable(table: TushareTable | TushareRows | null | undefined): TushareRows {
  if (!table) return [];
  if (Array.isArray(table)) return table;
  const { fields, items } = table;
  if (!Array.isArray(fields) || !Array.isArray(items)) return [];
  return items.map((row) => {
    const out: Record<string, string | number | null> = {};
    fields.forEach((key, i) => { out[key] = row?.[i] ?? null; });
    return out;
  });
}

/** '20250218' / '2025-02-18' → '2025-02-18' */
export function toIsoDate(v: unknown): string {
  const s = String(v ?? '').trim().replace(/[\/\.]/g, '-');
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

/** '000001.SZ' → { symbol: '000001', exchange: 'SZSE' } */
export function splitTsCode(tsCode: unknown): { symbol: string; exchange: string } {
  const s = String(tsCode ?? '').trim();
  const [code, suffix] = s.split('.');
  const exchange = ({ SH: 'SSE', SZ: 'SZSE', BJ: 'BSE' } as Record<string, string>)[String(suffix || '').toUpperCase()] || '';
  return { symbol: /^\d{6}$/.test(code || '') ? code : (code || ''), exchange };
}

/** daily.vol：手 → 股 */
export const handsToShares = (v: unknown): number => num(v) * 100;
/** daily.amount：千元 → 元 */
export const thousandYuanToYuan = (v: unknown): number => num(v) * 1000;
/** daily_basic.float_share / stk_auction.float_share：万股 → 股 */
export const tenThousandSharesToShares = (v: unknown): number => num(v) * 10000;

/** 市场本地时间 → UTC 毫秒（工程 IntradayPoint.timestamp 口径） */
export function marketTimeToUtcMs(dateIso: string, time: unknown, utcOffsetHours = 8): number {
  const s = String(time ?? '').trim();
  const hhmm = /^\d{4}-\d{2}-\d{2}[ T]/.test(s) ? s.slice(11, 16) : s.slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(hhmm) || !dateIso) return 0;
  const sign = utcOffsetHours >= 0 ? '+' : '-';
  const off = String(Math.abs(utcOffsetHours)).padStart(2, '0');
  const ms = Date.parse(`${dateIso}T${hhmm}:00${sign}${off}:00`);
  return Number.isFinite(ms) ? ms : 0;
}

const sessionOf = (hhmm: string): IntradayPoint['session'] =>
  hhmm <= '11:30' ? 'morning' : hhmm <= '15:00' ? 'afternoon' : 'afterHours';

function minuteKey(tradeTime: unknown): { dateIso: string; hhmm: string } {
  const s = String(tradeTime ?? '').trim().replace('T', ' ');
  const m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})[ ](\d{2}):(\d{2})/);
  if (!m) return { dateIso: '', hhmm: '' };
  return {
    dateIso: `${m[1]}-${m[2]}-${m[3]}`,
    hhmm: `${m[4]}:${m[5]}`,
  };
}

function byDate(rows: TushareRows): Map<string, TushareRows[number]> {
  const out = new Map<string, TushareRows[number]>();
  for (const row of rows) {
    const d = toIsoDate(row.trade_date ?? row.tradeDate);
    if (d) out.set(d, row);
  }
  return out;
}

// ---------------------------------------------------------------- 复权
/**
 * 应用 Tushare 复权因子（adj_factor）。
 * 前复权 qfq = 价格 × 当日因子 / 最新因子；后复权 hfq = 价格 × 当日因子。
 * 成交量 / 成交额为真实成交口径，不随复权缩放。
 */
export function applyAdjustFactors(
  bars: Bar[], factorByDate: Map<string, number>, adjust: Adjust = 'none',
): Bar[] {
  if (adjust === 'none' || !factorByDate.size) return bars;
  const dated = bars.filter((b) => factorByDate.has(b.tradeDate));
  const latest = dated.length ? factorByDate.get(dated[dated.length - 1].tradeDate)! : 1;
  if (!latest) return bars;
  return bars.map((b) => {
    const f = factorByDate.get(b.tradeDate);
    if (!f) return b;
    const k = adjust === 'qfq' ? f / latest : f;
    const preClose = r2(b.preClose * k);
    const close = r2(b.close * k);
    const high = r2(b.high * k);
    const low = r2(b.low * k);
    return {
      ...b,
      open: r2(b.open * k), high, low, close, preClose,
      change: r2(close - preClose),
      pctChg: preClose ? r2(((close - preClose) / preClose) * 100) : b.pctChg,
      amplitude: preClose ? r2(((high - low) / preClose) * 100) : b.amplitude,
      // 复权价与官方（未复权）涨跌停价不可比，四态判定交回派生层
      limitState: '' as LimitState,
    };
  });
}

// ---------------------------------------------------------------- 涨跌停四态
function officialLimitState(bar: Bar, lim: { up: number; down: number }, eps = 0.001): LimitState {
  if (Math.abs(bar.close - lim.up) <= eps) return 'limitUp';
  if (Math.abs(bar.close - lim.down) <= eps) return 'limitDown';
  if (Math.abs(bar.high - lim.up) <= eps) return 'limitUpBroken';
  if (Math.abs(bar.low - lim.down) <= eps) return 'limitDownBroken';
  return '';
}

// ---------------------------------------------------------------- 分钟分时
function intradayPointsForDate(rows: TushareRows, dateIso: string, offset: number): IntradayPoint[] {
  const picked = rows
    .map((row) => ({ row, ...minuteKey(row.trade_time) }))
    .filter((x) => x.dateIso === dateIso && x.hhmm && x.hhmm <= '15:00')
    .sort((a, b) => a.hhmm.localeCompare(b.hhmm));
  let cv = 0, ca = 0;
  return picked.map(({ row, hhmm, dateIso: d }) => {
    const price = num(row.close) || num(row.price);
    const volume = num(row.vol);            // stk_mins.vol 已是「股」的分钟增量
    const amount = num(row.amount);         // 元
    cv += volume;
    ca += amount;
    return {
      timestamp: marketTimeToUtcMs(d, hhmm, offset),
      time: hhmm,
      tradeDate: d,
      source: 'real-intraday' as const,
      price, avgPrice: cv > 0 ? r2(ca / cv) : price,
      volume, amount,
      cumulativeVolume: cv, cumulativeAmount: r2(ca),
      session: sessionOf(hhmm),
    };
  });
}

function historicalIntradayFromMins(rows: TushareRows, bars: Bar[], offset: number): HistoricalIntradayMap {
  const dates = new Set<string>();
  for (const row of rows) {
    const k = minuteKey(row.trade_time);
    if (k.dateIso) dates.add(k.dateIso);
  }
  const out: HistoricalIntradayMap = {};
  for (const d of [...dates].sort()) {
    const pts = intradayPointsForDate(rows, d, offset);
    if (!pts.length) continue;
    const bar = bars.find((b) => b.tradeDate === d);
    out[d] = {
      tradeDate: d,
      points: pts,
      preClose: bar?.preClose ?? pts[0].price,
      source: 'custom',
    };
  }
  return out;
}

// ---------------------------------------------------------------- 筹码
function chipsFromTushare(
  perf: TushareRows, dist: TushareRows, adjust: Adjust,
): ChipDataset | undefined {
  const perfByDate = byDate(perf);
  const distByDate = new Map<string, Array<{ price: number; percent: number }>>();
  for (const row of dist) {
    const d = toIsoDate(row.trade_date);
    if (!d) continue;
    const list = distByDate.get(d) ?? [];
    list.push({ price: num(row.price), percent: num(row.percent) });
    distByDate.set(d, list);
  }
  const dates = [...perfByDate.keys()].sort();
  if (!dates.length) return undefined;
  const stats: ChipStat[] = [];
  const histograms: ChipHistogram[] = [];
  let priceGrid: number[] = [];
  for (const d of dates) {
    const p = perfByDate.get(d)!;
    const c5 = num(p.cost_5pct), c15 = num(p.cost_15pct), c50 = num(p.cost_50pct);
    const c85 = num(p.cost_85pct), c95 = num(p.cost_95pct);
    stats.push({
      date: d,
      // Tushare winner_rate 为百分数，工程 profitRatio 为 0–1
      profitRatio: num(p.winner_rate) / 100,
      avgCost: c50,
      weightedAvgCost: num(p.weight_avg),
      cost90Low: c5, cost90High: c95,
      concentration90: c95 + c5 ? (c95 - c5) / (c95 + c5) : 0,
      cost70Low: c15, cost70High: c85,
      concentration70: c85 + c15 ? (c85 - c15) / (c85 + c15) : 0,
    });
    const buckets = (distByDate.get(d) ?? []).sort((a, b) => a.price - b.price);
    priceGrid = buckets.map((b) => b.price);
    histograms.push({ date: d, ratios: buckets.map((b) => b.percent / 100) });
  }
  const last = dates[dates.length - 1];
  return {
    symbol: '', adjust, algorithm: 'tushare-cyq', source: 'Tushare cyq_perf / cyq_chips',
    estimated: true, concentrationBasis: '5/95 与 15/85 分位近似',
    bins: priceGrid.length, lookback: 120,
    priceGrid, dates, stats, histograms,
    current: stats[stats.length - 1],
    currentHistogram: histograms.find((h) => h.date === last) ?? { date: last, ratios: [] },
  };
}

// ---------------------------------------------------------------- 实时盘口
function depthFromRealtime(rows: TushareRows): DepthSnapshot | undefined {
  const r = rows[0];
  if (!r) return undefined;
  const levels = (prefix: 'b' | 'a') => [1, 2, 3, 4, 5].map((i) => ({
    price: num(r[`${prefix}${i}_p`]),
    volume: handsToShares(r[`${prefix}${i}_v`]),   // 手 → 股
    orderCount: 0,
  })).filter((l) => l.price > 0);
  const dateIso = toIsoDate(r.date);
  return {
    timestamp: marketTimeToUtcMs(dateIso, r.time),
    bids: levels('b'),
    asks: levels('a'),
    phaseCode: 'continuous',
    source: 'Tushare realtime_quote',
    requiresAuthorization: false,
  };
}

// ---------------------------------------------------------------- 主入口
/**
 * 把 Tushare Pro 的多个接口响应合并为工程标准 ChartDataset。
 * 只做确定性转换，不请求网络、不依赖 DOM，可在 SSR / Worker 中使用。
 */
export function buildDatasetFromTushare(
  source: TushareSource, options: TushareAdapterOptions = {},
): ChartDataset {
  const adjust: Adjust = options.adjust ?? 'none';
  const offset = options.utcOffsetHours ?? 8;
  const basicRows = parseTushareTable(source.stock_basic);
  const dailyRows = parseTushareTable(source.daily);
  const basicDaily = byDate(parseTushareTable(source.daily_basic));
  const limits = byDate(parseTushareTable(source.stk_limit));
  const factors = new Map<string, number>();
  for (const row of parseTushareTable(source.adj_factor)) {
    const d = toIsoDate(row.trade_date);
    if (d && num(row.adj_factor) > 0) factors.set(d, num(row.adj_factor));
  }
  const mins = parseTushareTable(source.stk_mins);

  const info = basicRows[0] ?? {};
  const tsCode = String(info.ts_code ?? dailyRows[0]?.ts_code ?? '');
  const { symbol, exchange } = splitTsCode(tsCode);
  const name = String(info.name ?? symbol ?? '未知标的');
  const tradeDate = options.tradeDate
    ? toIsoDate(options.tradeDate)
    : toIsoDate(dailyRows[dailyRows.length - 1]?.trade_date);

  // 日 K：单位与字段统一换算；换手率优先用 daily_basic 官方值
  let bars: Bar[] = dailyRows.map((row) => {
    const d = toIsoDate(row.trade_date);
    const open = num(row.open), high = num(row.high), low = num(row.low), close = num(row.close);
    const preClose = num(row.pre_close);
    const volume = handsToShares(row.vol);
    const amount = thousandYuanToYuan(row.amount);
    const b = basicDaily.get(d);
    const lim = limits.get(d);
    const bar: Bar = {
      timestamp: marketTimeToUtcMs(d, '15:00', offset),
      tradeDate: d, open, high, low, close, preClose,
      volume, amount,
      turnoverRate: b ? num(b.turnover_rate) : 0,
      pctChg: num(row.pct_chg), change: num(row.change),
      amplitude: preClose ? r2(((high - low) / preClose) * 100) : 0,
      limitState: '',
    };
    if (lim && adjust === 'none') {
      const official = { up: num(lim.up_limit), down: num(lim.down_limit) };
      if (official.up > official.down) bar.limitState = officialLimitState(bar, official);
    }
    return bar;
  }).filter((b) => b.tradeDate).sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  if (adjust !== 'none') bars = applyAdjustFactors(bars, factors, adjust);

  const dayBar = bars.find((b) => b.tradeDate === tradeDate) ?? bars[bars.length - 1];
  const dayBasic = basicDaily.get(tradeDate);
  const floatShares = dayBasic ? tenThousandSharesToShares(dayBasic.float_share) : 0;
  const limitPricesByDate: NonNullable<Manifest['limitPricesByDate']> = {};
  for (const [d, row] of limits) {
    const up = num(row.up_limit), down = num(row.down_limit);
    if (up > down) limitPricesByDate[d] = { up, down };
  }
  const officialToday = limitPricesByDate[tradeDate];
  const limitRate = officialToday && dayBar?.preClose
    ? r2((officialToday.up - dayBar.preClose) / dayBar.preClose * 100) / 100
    : limitRateFor(symbol, name);
  const tradeDates = bars.map((b) => b.tradeDate);
  const preCloseByDate: Record<string, number> = {};
  for (const b of bars) preCloseByDate[b.tradeDate] = b.preClose;
  const calDates = parseTushareTable(source.trade_cal)
    .filter((r) => num(r.is_open) === 1)
    .map((r) => toIsoDate(r.cal_date)).filter(Boolean);

  const manifest: Manifest = {
    name, symbol: symbol || String(info.symbol ?? ''), tsCode,
    tradeDate, close: dayBar?.close ?? 0, preClose: dayBar?.preClose ?? 0,
    floatShares, limitRate, limitPricesByDate,
    adjust, tradeDates: calDates.length ? [...new Set(calDates)].sort() : tradeDates,
    preCloseByDate,
    session: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
    source: 'Tushare Pro',
    units: {
      bars: { volume: 'share', amount: 'CNY', price: 'CNY', turnoverRate: 'percent', timestamp: 'UTC ms' },
      intraday: { volume: 'share', amount: 'CNY', price: 'CNY', timestamp: 'UTC ms' },
      depth: { volume: 'share', price: 'CNY' },
      chips: { profitRatio: 'ratio', winnerRate: 'percent' },
    },
    provenance: {
      bars: { availability: 'public-eod', source: 'daily + adj_factor + daily_basic', licensed: false },
      intraday: { availability: 'vendor-minute', source: 'stk_mins(1min)', licensed: true },
      chips: { availability: 'estimated-model', source: 'cyq_perf + cyq_chips', licensed: true },
      auction: { availability: 'partly-unavailable', source: 'stk_auction 汇总，无逐 9 秒过程', licensed: true },
      trades: { availability: 'level2-licensed', source: 'Tushare 公开 HTTP 无等价接口', licensed: true },
      orders: { availability: 'level2-licensed', source: 'Tushare 公开 HTTP 无等价接口', licensed: true },
      depthFull: { availability: 'level2-licensed', source: 'realtime_quote 仅实时五档', licensed: true },
    },
    files: {},
    ...(exchange ? { exchange } : {}),
  };

  // 分时：优先用 1min 数据；缺失时用日 K 末点占位，避免分时图空白
  let intraday = mins.length && tradeDate ? intradayPointsForDate(mins, tradeDate, offset) : [];
  if (!intraday.length && dayBar) {
    const ts = marketTimeToUtcMs(tradeDate, '15:00', offset);
    intraday = [{
      timestamp: ts, time: '15:00', tradeDate, source: 'real-intraday',
      price: dayBar.close, avgPrice: dayBar.volume ? r2(dayBar.amount / dayBar.volume) : dayBar.close,
      volume: dayBar.volume, amount: dayBar.amount,
      cumulativeVolume: dayBar.volume, cumulativeAmount: dayBar.amount,
      session: 'afternoon',
    }];
  }

  const dataset: ChartDataset = { manifest, bars, intraday };
  const hist = historicalIntradayFromMins(mins, bars, offset);
  if (Object.keys(hist).length) dataset.historicalIntraday = hist;
  const chips = chipsFromTushare(parseTushareTable(source.cyq_perf), parseTushareTable(source.cyq_chips), adjust);
  if (chips) dataset.chips = chips;
  const depth = depthFromRealtime(parseTushareTable(source.realtime_quote));
  if (depth) dataset.depth = [depth];
  // auction / trades / orders / depthFull / depthScenarios 留空：交给缺数据降级体系
  return dataset;
}
