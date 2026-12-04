/**
 * 算法单元总入口。
 *
 * 分割原则：以「算法概念」而非「图表 / 文件职责」为单元，每个模块都是无 DOM、无 IO、
 * 无副作用的纯函数集合；构建期（scripts/）与运行时（src/）通过同一份实现复用，
 * 不再靠 JSON 结果或 dist 产物间接耦合。
 *
 * 每个单元在 ALGORITHMS 里登记 { id, concept, inputs, outputs, sharedBy } 元数据，
 * 同时保留具名导出，调用方可以按需 import 而无需走注册表。
 */
export * from './rounding';
export * from './random';
// market-time 为时间口径唯一真源；显式列出，避免与 aggregation 的 intradayBucket
// re-export 形成 export * 同名歧义，并与 pure 子入口暴露同一个引用。
export {
  clockMinutes, elapsedMarketMinutes, intradayBucket, isoWeek, isoToDateBase,
} from './market-time';
export * from './price-limits';
export * from './returns';
export * from './vwap';
export * from './volume-ratio';
export * from './indicators';
export { aggregateDaily, aggregateIntraday, buildBars, PERIODS } from './aggregation';
export * from './format';
export * from './chip-distribution';
export * from './intraday-multi';
export * from './volume-compare';
export * from './historical-intraday';
export type { HistoricalIntradaySeries } from '../types';
export * from './auction-match';
export * from './auction-series';
export * from './trade-series';
export * from './trade-order-runs';
export * from './big-orders';
export * from './big-trade-flow';
export * from './fund-game';
export * from './range-stats';
export * from './drawing';
export * from './drawing-support';
export * from './drawing-storage';
export * from './depth-snapshot';
export * from './order-book';
export * from './depth-scenarios';
export * from './depth-ratio';

/** 算法单元元数据 */
export interface AlgorithmMeta {
  /** 单元 id，与文件名一致 */
  id: string;
  /** 统一后的概念域 */
  concept: string;
  /** 输入契约（自然语言 + 主要类型） */
  inputs: string;
  /** 输出契约 */
  outputs: string;
  /** 被谁复用：runtime = 浏览器组件；build = scripts 数据生成/校验 */
  sharedBy: ReadonlyArray<'runtime' | 'build'>;
  pure: true;
}

export const ALGORITHMS: Readonly<Record<string, AlgorithmMeta>> = Object.freeze({
  rounding: {
    id: 'rounding', concept: '价格取整', inputs: 'number', outputs: 'number（分 / 6 位小数）',
    sharedBy: ['runtime', 'build'], pure: true,
  },
  random: {
    id: 'random', concept: '确定性伪随机', inputs: 'seed: number', outputs: '() => number',
    sharedBy: ['build'], pure: true,
  },
  'market-time': {
    id: 'market-time', concept: '交易时段 / 时间换算', inputs: 'HH:mm 时间字符串、周期',
    outputs: '分钟数、分钟 K 桶键、ISO 周键', sharedBy: ['runtime', 'build'], pure: true,
  },
  'price-limits': {
    id: 'price-limits', concept: '涨跌停比例 / 价格 / 四态', inputs: 'symbol、preClose、rate、Bar',
    outputs: '比例、涨跌停价、LimitState', sharedBy: ['runtime', 'build'], pure: true,
  },
  returns: {
    id: 'returns', concept: '涨跌幅 / 涨跌额 / 振幅', inputs: '价格、基准价', outputs: '百分比或金额',
    sharedBy: ['runtime', 'build'], pure: true,
  },
  vwap: {
    id: 'vwap', concept: 'VWAP / 均价 / 成交额 / 换手率', inputs: '额、量、价、流通股本',
    outputs: '均价、金额、换手率(%)、增量序列', sharedBy: ['runtime', 'build'], pure: true,
  },
  'volume-ratio': {
    id: 'volume-ratio', concept: '量比（日线 / 分时双口径）', inputs: 'bars、分时点、前 N 日均量',
    outputs: '比值或逐点曲线', sharedBy: ['runtime', 'build'], pure: true,
  },
  indicators: {
    id: 'indicators', concept: 'MA / EMA / MACD / KDJ / 副图分发', inputs: 'K 线序列、参数',
    outputs: '指标序列 + WARMUP 预热元数据', sharedBy: ['runtime', 'build'], pure: true,
  },
  aggregation: {
    id: 'aggregation', concept: 'K 线多周期聚合', inputs: 'bars / intraday / period',
    outputs: 'Bar[]', sharedBy: ['runtime', 'build'], pure: true,
  },
  format: {
    id: 'format', concept: '单位换算与数值格式化', inputs: 'number、单位偏好', outputs: 'string / 单位元数据',
    sharedBy: ['runtime', 'build'], pure: true,
  },
  'chip-distribution': {
    id: 'chip-distribution', concept: '筹码分布估算模型', inputs: 'bars（近 N 日）+ bins/lookback/decay/shape',
    outputs: 'ChipDataset（9 项统计 + 逐日直方图）', sharedBy: ['runtime', 'build'], pure: true,
  },
  'volume-compare': {
    id: 'volume-compare', concept: '成交对比（当天 / 前一日累计成交量曲线）',
    inputs: '当天分时点、前一交易日分时点或多日分时',
    outputs: 'VolumeComparePoint[]（等长累计曲线）',
    sharedBy: ['runtime'], pure: true,
  },
  'intraday-multi': {
    id: 'intraday-multi', concept: '多日分时（前 N 日由日 K 拟真）', inputs: 'bars、单日 intraday、天数',
    outputs: 'IntradayPoint[]（扁平多日序列）', sharedBy: ['runtime', 'build'], pure: true,
  },
  'historical-intraday': {
    id: 'historical-intraday', concept: '历史分时索引（按交易日分组）',
    inputs: 'intradayMulti、bars、manifest',
    outputs: 'Record<tradeDate, HistoricalIntradaySeries>（242 点/日 + preClose + source）',
    sharedBy: ['runtime', 'build'], pure: true,
  },
  'auction-match': {
    id: 'auction-match', concept: '集合竞价三原则撮合', inputs: '买/卖申报价量、参考价',
    outputs: '成交价、匹配量、未匹配量、方向', sharedBy: ['runtime', 'build'], pure: true,
  },
  'auction-series': {
    id: 'auction-series', concept: '竞价 9 秒节点序列', inputs: 'bars、intraday、交易日',
    outputs: 'AuctionPoint[]（open 69 + close 21）', sharedBy: ['runtime', 'build'], pure: true,
  },
  'trade-series': {
    id: 'trade-series', concept: '逐笔明细（分钟量额闭合）', inputs: 'intraday、交易日、anchorToIntraday',
    outputs: 'TradeTick[]（按分钟聚合严格等于分时）', sharedBy: ['runtime', 'build'], pure: true,
  },
  'depth-snapshot': {
    id: 'depth-snapshot', concept: '收盘十档快照（示意）', inputs: 'bars、交易日', outputs: 'DepthBookSnapshot',
    sharedBy: ['runtime', 'build'], pure: true,
  },
  'order-book': {
    id: 'order-book', concept: '委托流生成 / 回放聚合 / 成交关联',
    inputs: '委托事件、分时曲线、十档快照', outputs: 'OrderRecord[]、全景委托簿、盘中任意时刻挂单簿、TradeTick[]',
    sharedBy: ['runtime', 'build'], pure: true,
  },
  'trade-order-runs': {
    id: 'trade-order-runs', concept: '逐笔明细买卖委托号与连续成交合并（买单 / 卖单视图）',
    inputs: '逐笔明细（可带 L2 买卖委托号）', outputs: '带 buyOrdId / sellOrdId 与 buyRun / sellRun 的逐笔',
    sharedBy: ['runtime'], pure: true,
  },
  'big-orders': {
    id: 'big-orders', concept: '大单透视（委托单聚合 / 主动被动 / 门槛筛选 / 区间统计）',
    inputs: '带买卖委托号的逐笔明细、金额门槛、方向、起止分钟', outputs: 'BigOrder[]、BigOrderSummary',
    sharedBy: ['runtime'], pure: true,
  },
  'drawing': {
    id: 'drawing', concept: '画线（工具元数据 / 几何生成 / 价格吸附 / 撤销重做）',
    inputs: '锚点像素坐标、绘图区矩形、价格↔像素映射、吸附候选', outputs: 'DrawGeometry / 吸附结果 / 历史栈',
    sharedBy: ['runtime'], pure: true,
  },
  'drawing-support': {
    id: 'drawing-support', concept: '智能撑压（K 线局部极值聚类 / 压力位与支撑位识别）',
    inputs: '近期 K 线高低点', outputs: 'SupportResistance',
    sharedBy: ['runtime'], pure: true,
  },
  'range-stats': {
    id: 'range-stats', concept: '区间统计（区间涨跌 / 最高最低 / 振幅 / 换手 / 量额 / 大单净额）',
    inputs: 'K 线序列、起止下标、流通股本、每根大单净额', outputs: 'RangeStats',
    sharedBy: ['runtime'], pure: true,
  },
  'big-trade-flow': {
    id: 'big-trade-flow', concept: '大单资金流（单笔成交 ≥ 30 万，主动买 − 主动卖）',
    inputs: '逐笔明细、分时分钟 / K 线分桶 / 交易日', outputs: '每分钟与累计净额、每根 K 线净额',
    sharedBy: ['runtime'], pure: true,
  },
  'depth-ratio': {
    id: 'depth-ratio', concept: '盘口买卖占比（当前可视档位）',
    inputs: '可视买档、可视卖档、口径（量 / 额）', outputs: 'DepthSideRatio（合计与占比）',
    sharedBy: ['runtime'], pure: true,
  },
  'depth-scenarios': {
    id: 'depth-scenarios', concept: '普通 / 涨停 / 跌停盘口场景', inputs: '十档、全景、preClose、limitRate',
    outputs: '场景表（不写回输入）', sharedBy: ['runtime', 'build'], pure: true,
  },
  'fund-game': {
    id: 'fund-game', concept: '资金博弈分档与分钟聚合',
    inputs: '逐笔 volume（股）/ amount（元）、分时点',
    outputs: '小单 / 中单 / 大单 / 超大单四档每分钟成交额与档位判定',
    sharedBy: ['runtime'], pure: true,
  },
  'intraday-range-stats': {
    id: 'intraday-range-stats', concept: '分时区间资金统计',
    inputs: '分时点、当日逐笔、流通股本', outputs: '主力净额 / 四档资金 / 区间指标',
    sharedBy: ['runtime'], pure: true,
  },
  'intraday-replay': {
    id: 'intraday-replay', concept: '分钟内 3 秒快照回放（历史分时播放）',
    inputs: '分时点、当日逐笔', outputs: '每分钟 20 帧的最新价 / 累计量额 / 均价快照',
    sharedBy: ['runtime'], pure: true,
  },
  'minute-bars': {
    id: 'minute-bars', concept: '分钟级 K 线推导（多日分时 + 逐笔分钟内开高低、换手、量比）',
    inputs: '多日分时点、各交易日逐笔、昨收、流通股本、日 K', outputs: '1 / 5 / 15 / 30 / 60 / 120 分钟 K 线',
    sharedBy: ['runtime'], pure: true,
  },
  'day-subplots': {
    id: 'day-subplots', concept: '单交易日分时副图序列（成交量 / 成交额 / 大单净额 / 资金博弈 / 量比 / MACD）',
    inputs: '当日分时点、逐笔、前 5 日均量、每分钟大单净额', outputs: '副图序列（柱 / 0 轴折线 / 折线 / 多线 / MACD）',
    sharedBy: ['runtime'], pure: true,
  },
  'price-gaps': {
    id: 'price-gaps', concept: 'K 线跳空缺口检测（向上 / 向下、回补判定）',
    inputs: 'K 线数组（含开高低收与交易日）', outputs: '缺口列表（区间、方向、首次回补索引）',
    sharedBy: ['runtime'], pure: true,
  },
  'tushare-adapter': {
    id: 'tushare-adapter', concept: 'Tushare Pro 多接口 → ChartDataset 适配（单位 / 代码 / 日期 / 复权 / 涨跌停 / 筹码）',
    inputs: 'daily / stk_mins / daily_basic / stk_limit / adj_factor / cyq_* / realtime_quote / stock_basic / trade_cal',
    outputs: 'ChartDataset（bars / intraday / historicalIntraday / chips / depth / manifest）',
    sharedBy: ['runtime'], pure: true,
  },
  'zoom-level': {
    id: 'zoom-level', concept: 'K 线最小缩放级别与收盘价曲线判定',
    inputs: '序列总长度、当前可见根数', outputs: '最小级可见根数、是否进入曲线模式',
    sharedBy: ['runtime'], pure: true,
  },
});
export * from './intraday-range-stats';
export * from './intraday-replay';
export * from './minute-bars';
export * from './day-subplots';
export * from './price-gaps';
