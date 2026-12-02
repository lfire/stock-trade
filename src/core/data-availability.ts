/**
 * 全局功能数据可用性（纯函数、SSR 安全、单一真源）。
 * 工具入口 / 页签 / 副图指标 / 历史分时按钮都据此隐藏或关闭：
 * 模块「已启用」只说明模板存在，数据集里该分片可能仍为空（注入缺字段 / 派生关闭）。
 * 判定一律按实际内容（setDataset 会把缺省字段归一化为 [] / {}），不按字段是否存在。
 */
import type { ChartDataset, HistoricalIntradaySeries } from '../types';
import { hasDepthSnapshot } from './side-data';

export interface DataAvailability {
  /** 逐笔明细 */
  trades: boolean;
  /** 五 / 十档挂单快照 */
  depth: boolean;
  /** Level-2 逐笔委托流 */
  orders: boolean;
  /** 全景委托簿 */
  depthFull: boolean;
  /** 涨跌停等盘口场景 */
  depthScenarios: boolean;
  /** 集合竞价序列 */
  auction: boolean;
  /** 筹码分布 */
  chips: boolean;
  /** 历史分时索引（至少一日且带有效分钟点） */
  historicalIntraday: boolean;
  /** 多日分时（分钟级 K 线亦依赖） */
  intradayMulti: boolean;
  /** 基础数据 */
  bars: boolean;
  intraday: boolean;
}

const nonEmpty = (v: unknown): boolean => Array.isArray(v) && v.length > 0;

export function dataAvailability(
  ds: Partial<ChartDataset> | null | undefined,
): DataAvailability {
  // 竞价开关 / 竞价列以「盘前竞价节点」为前提：只有尾盘节点时开关点了也无列可加载。
  // phase 缺省（简化数据）视为有效节点；全部为 close 则视为无盘前竞价。
  const auctionNodes = (ds?.auction ?? []) as Array<{ phase?: string }>;
  const hist = ds?.historicalIntraday ?? {};
  const hasHistDay = Object.values(hist as Record<string, HistoricalIntradaySeries>)
    .some((s) => Array.isArray(s?.points) && s.points.length > 0);
  return {
    trades: nonEmpty(ds?.trades),
    depth: hasDepthSnapshot(ds?.depth),
    orders: nonEmpty(ds?.orders),
    depthFull: !!ds?.depthFull,
    depthScenarios: !!ds?.depthScenarios && Object.keys(ds.depthScenarios).length > 0,
    auction: auctionNodes.length > 0 && auctionNodes.some((p) => p.phase !== 'close'),
    chips: nonEmpty(ds?.chips) || (!!ds?.chips && !Array.isArray(ds.chips)),
    historicalIntraday: hasHistDay,
    intradayMulti: nonEmpty(ds?.intradayMulti),
    bars: nonEmpty(ds?.bars),
    intraday: nonEmpty(ds?.intraday),
  };
}

/** 副图指标 → 所需数据键（缺数据时该选项禁用，避免切过去只得到空曲线） */
export const INDICATOR_DATA_GATE: Readonly<Record<string, keyof DataAvailability>> = Object.freeze({
  BIGNET: 'orders',
  BUYSELL: 'orders',
  FUNDGAME: 'trades',
  VOLCMP: 'intradayMulti',
});
