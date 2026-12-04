/**
 * 纯函数子入口：不含任何 DOM / customElements 引用，可在 Node 或 Worker 中直接 import。
 * 供第三方只取计算与几何能力、不加载 Web Components 时使用。
 */
export * from './gl/geometry';
export * from './compute/indicators';
export * from './core/bar-aggregator';
export * from './core/indicator-params';
export * from './core/market-constants';
export * from './core/zoom';
export * from './architecture/index';
export * from './adapters/tushare';   // Tushare Pro → ChartDataset 适配层（纯函数、SSR 安全）
// 算法单元总入口：注册表与新增算法具名导出。
// elapsedMarketMinutes / intradayBucket 已收敛到 algorithms/market-time 的唯一实现，
// 下面显式从算法总入口导出，与 compute/indicators、core/bar-aggregator 的 re-export
// 指向同一个引用；其余同名键（sma/ema/…、aggregate*）由上方 re-export 提供，
// 显式列出不冲突的部分，避免 export * 的歧义。
export { ALGORITHMS } from './algorithms/index';
export type { AlgorithmMeta } from './algorithms/index';
export type { HistoricalIntradaySeries } from './types';
export type { DepthSideRatio } from './algorithms/depth-ratio';
export type { OrderRun, MatchedTrade, OrderNoSide } from './algorithms/trade-order-runs';
export type { RangeStats, RangeStatsOptions } from './algorithms/range-stats';
export type { DrawPoint, DrawRect, DrawSegment, DrawLabel, DrawGeometry, DrawingToolMeta,
  DrawingColor } from './algorithms/drawing';
export type { SupportResistance, SupportResistanceOptions } from './algorithms/drawing-support';
export type { DrawingStoreKey, DrawingStorage, DrawingStorageOptions, StorageLike,
  DrawingRemoteIO, MaybePromise } from './algorithms/drawing-storage';
export type { BigOrder, BigOrderSide, BigOrderFilter, BigOrderQuery, BigOrderSummary } from './algorithms/big-orders';
export {
  elapsedMarketMinutes, intradayBucket,
  r2, r6, roundToTick, mulberry32, clockMinutes, isoWeek,
  limitRateFor, limitPrices, limitPricesFor, limitStateOf, limitStateMatches,
  pctChg, change, amplitude, pctOf, quoteOf, returnToLatest,
  vwapOf, avgPriceOf, amountOf, turnoverRateOf, toIncremental, avgDailyVolume,
  WARMUP, trim, shortNum, pickUnit, fmtQty, fmtVol, fmtMoney, fmtAmt, toneOf, toneUpDown,
  buildChipDistribution, summarizeChipStats, buildIntradayMulti, buildHistoricalIntraday,
  matchAuction, makeOrderBook, buildAuctionSeries, buildTradeSeries,
  buildDepthSnapshot, buildOrderFlow, reduceOrderBook, orderBookAt, linkFillsToTrades,
  createIntradayReplay, REPLAY_STEPS_PER_MINUTE,
  buildMinuteBars, avg5DailyVolume, minuteBucketLabel,
  daySubplotSeries, DAY_SUBPLOTS, isDaySubplotId,
  findPriceGaps,
  buildDepthScenarios, LIMIT_UP_SEAL_VOLUME, LIMIT_DOWN_SEAL_VOLUME,
  buildVolumeCompare, pickPreviousDay, volumeComparePrevious, depthSideRatio,
  deriveHistoricalDayView, withTradeTrend, isoToDateBase,
  assignTradeOrderNos, buildOrderRuns, isBigOrder, BIG_ORDER_AMOUNT,
  aggregateOrders, selectBigOrders, summarizeBigOrders, BIG_ORDER_LEVELS, DEFAULT_BIG_ORDER_MIN, autoBigOrderMin, orderInRange, bigOrderNetByMinute, proportionalRadius,
  computeRangeStats,
  DRAWING_TOOLS, DRAWING_TOOL_MAP, toolsForMode, FIB_RATIOS, drawingGeometry, snapPrice, anchorKey, DrawingHistory,
  findSupportResistance, DRAWING_COLORS, DEFAULT_DRAWING_WIDTH,
  drawingStoreKey, createMemoryDrawingStorage, createProcessDrawingStorage,
  createLocalCacheDrawingStorage, createRemoteDrawingStorage,
  BIG_TRADE_AMOUNT, bigTradeContribution, pendingVolumeByMinute, deriveHistoricalOrderFlow, bigTradeNet, bigTradeNetByMinute, bigTradeNetByBucket, bigTradeNetByPeriod,
  fundTierByLots, fundTierByAmount, fundTierOf, fundGameByMinute, FUND_TIER_LABELS, FUND_TIER_COLOR_KEYS, FUND_LOT_THRESHOLDS, FUND_AMOUNT_THRESHOLDS,
  computeIntradayRangeStats, intradayFundTierOf, INTRADAY_FUND_TIERS,
} from './algorithms/index';

/** 输入数据契约与校验（无 DOM）：接入方注入前可先校验，Node 侧数据管道同样可用 */
export { INPUT_CONTRACT, INPUT_KEYS, validateDatasetInput, inputsForModules } from './core/input-contract';
/** L0 输入 → 完整派生数据集（纯函数，Node / Worker 可直接使用） */
export { deriveDataset } from './core/derive-dataset';
export type { DeriveOptions } from './core/derive-dataset';
export type { InputKey, InputSpec, InputFieldSpec, InputAvailability, InputIssue, InputReport } from './core/input-contract';
export { sideDataAvailability, hasDepthSnapshot } from './core/side-data';
export { dataAvailability, INDICATOR_DATA_GATE } from './core/data-availability';
