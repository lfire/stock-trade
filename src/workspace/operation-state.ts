/**
 * 非 config / 非 chart 的局部操作状态（独立 workspace 模块）。
 *
 * 覆盖大单透视的区间开关与游标、画线工具面板的当前激活项、侧栏展开等
 * 「组件内部局部状态」；统一由状态快照导出，导入后原样写回并按配置触发一次重绘。
 * 新增操作状态只需在此扩展 OperationState 字段，不散落到各个视图模块。
 */
import { exportBigOrderState, importBigOrderState } from './big-order';
import type { BigOrderOpState } from './big-order';
import type { WorkspaceContext } from './types';
import { DRAW_UI_SELECTOR, SIDE_OPEN_SELECTOR } from '../core/dom-contract';
import { exportHistoricalView, importHistoricalView, restoreHistoricalView } from './historical-view-state';
import type { HistoricalViewState } from './historical-view-state';

export interface DrawingUiState {
  color: string | null;
  lineWidth: number | null;
  dash: string | null;
  snap: boolean | null;
}
export type HistoricalOpState = HistoricalViewState;
export interface OperationState {
  bigOrder?: BigOrderOpState;
  /** 历史分时覆盖视图内独立 mini 图表的缩放 / 视口 / 定位 */
  historical?: HistoricalOpState;
  drawingUi?: DrawingUiState;
  sideExpanded?: boolean;
  /** 播放进度属于瞬时动画状态，不持久化；保留字段以便后续扩展 */
  playback?: null;
}
interface SideHost { setSideExpanded?(on: boolean): void }
const active = (root: HTMLElement, sel: string): HTMLElement | null =>
  root.querySelector<HTMLElement>(`${DRAW_UI_SELECTOR} ${sel}.active`);

export function exportOperationState(ctx: WorkspaceContext): OperationState {
  const root = ctx.root;
  const width = Number(active(root, '[data-width]')?.dataset.width);
  const dash = active(root, '[data-dash]')?.dataset.dash ?? null;
  const snapBtn = root.querySelector<HTMLElement>(`${DRAW_UI_SELECTOR} [data-snap]`);
  return {
    bigOrder: exportBigOrderState(ctx),
    historical: exportHistoricalView(ctx),
    drawingUi: {
      color: active(root, '[data-color]')?.dataset.color ?? null,
      lineWidth: Number.isFinite(width) ? width : null,
      dash,
      snap: snapBtn ? snapBtn.classList.contains('active') : null,
    },
    sideExpanded: !!root.querySelector(SIDE_OPEN_SELECTOR),
  };
}

function markActive(root: HTMLElement, sel: string, value: string | number | null): void {
  root.querySelectorAll<HTMLElement>(`${DRAW_UI_SELECTOR} ${sel}`).forEach((b) => {
    const key = sel === '[data-width]' ? 'width' : sel === '[data-color]' ? 'color' : 'dash';
    const own = b.dataset[key];
    b.classList.toggle('active', value != null && String(value) === String(own));
  });
}

export function applyOperationState(ctx: WorkspaceContext, ops: OperationState | null): void {
  if (!ops) return;
  const root = ctx.root;
  importBigOrderState(ctx, ops.bigOrder ?? null);
  if (ops.drawingUi) {
    markActive(root, '[data-color]', ops.drawingUi.color);
    markActive(root, '[data-width]', ops.drawingUi.lineWidth);
    markActive(root, '[data-dash]', ops.drawingUi.dash);
    const snapBtn = root.querySelector<HTMLElement>(`${DRAW_UI_SELECTOR} [data-snap]`);
    if (snapBtn && ops.drawingUi.snap != null) snapBtn.classList.toggle('active', ops.drawingUi.snap);
  }
  if (typeof ops.sideExpanded === 'boolean') {
    (ctx.chart as SideHost).setSideExpanded?.(ops.sideExpanded);
  }
  // 局部状态写回后触发一次同步重绘（大单透视区间 / 侧栏等）
  ctx.patchConfig({});
  // 写入按实例 / 日期分域的仓库：mini 若尚未重建，创建流程会自动恢复
  importHistoricalView(ctx, ops.historical ?? null);
  const view = ctx.root.ownerDocument.defaultView;
  if (view) view.requestAnimationFrame(() => restoreHistoricalView(ctx));
  else restoreHistoricalView(ctx);
}
