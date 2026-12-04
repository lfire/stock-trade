/**
 * 历史分时覆盖视图 mini 图表的运行时状态仓库（按 workspace 实例隔离）。
 *
 * 切页签 / 返回图表会销毁 mini（释放 WebGL context），重建时视口会被重置；
 * 本模块在销毁前记住缩放 / 平移 / 定位，重建后原样恢复，并供状态快照导出导入。
 * 状态既按交易日分域保存，也保留「最后一次查看的视图状态」作为回退：
 * 返回图表会清空 historicalIntradayDate、再次进入页签会落到最新交易日，
 * 此时仍能恢复上次查看的日期与视口。
 */
import type { WorkspaceContext } from './types';
import { HIST_MINI_SELECTOR } from '../core/dom-contract';

export interface HistoricalViewState {
  date: string | null;
  viewport: { start: number; end: number } | null;
  crosshair: number | null;
  pinned: number | null;
}
interface MiniCtx {
  viewport: { start: number; end: number };
  crosshair: number | null;
  pinnedCandle: number | null;
}
interface MiniHost extends HTMLElement {
  ctx?: MiniCtx;
  setViewport?(v: { start: number; end: number }): void;
  setCrosshair?(i: number | null): void;
  setPinnedCandle?(i: number | null): void;
}
interface Store {
  byDate: Map<string, HistoricalViewState>;
  last: HistoricalViewState | null;
}

const stores = new WeakMap<HTMLElement, Store>();
const storeOf = (ctx: WorkspaceContext): Store => {
  let s = stores.get(ctx.root);
  if (!s) { s = { byDate: new Map(), last: null }; stores.set(ctx.root, s); }
  return s;
};
const keyOf = (date: string | null): string => date ?? '__default__';
const miniOf = (ctx: WorkspaceContext): MiniHost | null =>
  ctx.root.querySelector<MiniHost>(HIST_MINI_SELECTOR);
const save = (ctx: WorkspaceContext, st: HistoricalViewState): void => {
  const s = storeOf(ctx);
  s.byDate.set(keyOf(st.date), st);
  s.last = st;
};

const readMini = (ctx: WorkspaceContext, date: string | null): HistoricalViewState => {
  const c = miniOf(ctx)?.ctx;
  return {
    date,
    viewport: c?.viewport ? { ...c.viewport } : null,
    crosshair: c?.crosshair ?? null,
    pinned: c?.pinnedCandle ?? null,
  };
};

/** 销毁 mini 前调用；date 必须传 mini 实际渲染的日期（config 可能已被模式按钮清空） */
export function rememberHistoricalView(ctx: WorkspaceContext, date = ctx.config().historicalIntradayDate): void {
  const mini = miniOf(ctx);
  if (!mini?.ctx) return;
  const st = readMini(ctx, date);
  if (st.viewport) save(ctx, st);
}

/** mini 视口变化（滚轮缩放 / 拖动平移）时实时写入仓库，不依赖销毁时机 */
export function recordHistoricalViewport(
  ctx: WorkspaceContext, date: string | null, viewport: { start: number; end: number } | null,
): void {
  if (!viewport || !date) return;
  const s = storeOf(ctx);
  const prev = s.byDate.get(keyOf(date)) ?? s.last;
  save(ctx, {
    date,
    viewport: { ...viewport },
    crosshair: prev?.crosshair ?? null,
    pinned: prev?.pinned ?? null,
  });
}

/** 最后一次查看的历史交易日（返回图表清空日期后再次进入时用于回到原日期） */
export function lastHistoricalDate(ctx: WorkspaceContext): string | null {
  return storeOf(ctx).last?.date ?? null;
}

/** 重建 mini 后调用：优先按当前日期恢复，缺失时回退最后一次视图状态 */
export function restoreHistoricalView(ctx: WorkspaceContext, date = ctx.config().historicalIntradayDate): void {
  const s = storeOf(ctx);
  const st = s.byDate.get(keyOf(date)) ?? s.last;
  if (!st?.viewport) return;
  const mini = miniOf(ctx);
  if (!mini) return;
  mini.setViewport?.(st.viewport);
  mini.setCrosshair?.(st.crosshair ?? null);
  mini.setPinnedCandle?.(st.pinned ?? null);
}

/** 快照导出：同步 mini 实时状态；mini 已销毁时回退按日期 / 最后状态 */
export function exportHistoricalView(ctx: WorkspaceContext): HistoricalViewState {
  const date = ctx.config().historicalIntradayDate;
  const live = readMini(ctx, date);
  if (live.viewport) { save(ctx, live); return live; }
  const s = storeOf(ctx);
  // 模式按钮会先清日期导致 byDate 里出现 date=null 的临时项；优先返回最后一次有效视图状态
  return s.last ?? s.byDate.get(keyOf(date)) ?? live;
}

/** 快照导入：写入仓库并立即恢复（mini 尚未创建时由重建流程自动恢复） */
export function importHistoricalView(ctx: WorkspaceContext, st: HistoricalViewState | null): void {
  if (!st) return;
  save(ctx, st);
  restoreHistoricalView(ctx, st.date ?? ctx.config().historicalIntradayDate);
}
