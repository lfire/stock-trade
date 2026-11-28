/**
 * 由配置 + 数据推导的视图状态选择器（纯读取，不持有状态、不操作 DOM）。
 * 工具栏（controls）、覆盖视图（detail）、大单透视等多个生命周期模块都要据此判断
 * 「覆盖视图是否打开」「某日是否有历史分时」，放在这里让它们互不 import。
 */
import type { WorkspaceContext } from './types';
import type { HistoricalIntradaySeries } from '../types';

/** 历史分时索引（按交易日） */
export function historicalMap(ctx: WorkspaceContext): Record<string, HistoricalIntradaySeries> | null {
  return ctx.data()?.historicalIntraday ?? null;
}

/** 有历史分时数据的交易日（升序，供前后切换与日期控件共用） */
export function historicalDates(ctx: WorkspaceContext): string[] {
  return Object.keys(historicalMap(ctx) ?? {}).sort();
}

/** 实际数据为准：索引里确有该日且带有效分钟点 */
export function hasHistoricalSeries(ctx: WorkspaceContext, date: string | null): boolean {
  if (!date) return false;
  const series = historicalMap(ctx)?.[date];
  return !!series && Array.isArray(series.points) && series.points.length > 0;
}

/**
 * 覆盖视图是否处于打开状态（syncDetail 的开合规则与工具栏判断共用）：
 * 选中了有数据的历史交易日，或明细停放在 detail；请求「历史分时」但该日无数据时不打开。
 */
export function isCoverOpen(ctx: WorkspaceContext): boolean {
  const cfg = ctx.config();
  if (hasHistoricalSeries(ctx, cfg.historicalIntradayDate)) return true;
  if (cfg.tapeSet === 'intraday' && cfg.historicalIntradayDate) return false;
  return cfg.tapePlacement === 'detail';
}

/** 大单透视可查看的交易日：当日 + 历史分时索引（升序、去重） */
export function bigOrderDates(ctx: WorkspaceContext): string[] {
  const ds = ctx.data();
  if (!ds) return [];
  return [...new Set([...historicalDates(ctx), ds.manifest.tradeDate])].sort();
}

/** 大单透视当前查看的交易日：配置日期在可选范围内则用之，否则回退当日 */
export function bigOrderViewDate(ctx: WorkspaceContext): string {
  const want = ctx.config().bigOrderDate;
  return want && bigOrderDates(ctx).includes(want) ? want : (ctx.data()?.manifest.tradeDate ?? '');
}
