/**
 * 按模式分域的内存状态仓库（elements 层，无全局单例）。
 *
 * 仓库按 <stock-chart> 实例用 WeakMap 隔离；capture / restore 只经结构化 API 子集，
 * 不直接依赖 ChartContext 或具体 DOM 组件，方便状态快照模块复用。
 */
import type { DrawingState, Viewport, DrawingTool, Drawing } from '../types';
import type { ModeRuntimeState, ModeStateMap } from '../core/mode-state';

export interface ModeStateHost {
  readonly mode: 'intraday' | 'candle';
  readonly pinnedCandle: number | null;
  getState(): Record<string, unknown>;
  getDrawingState(): DrawingState | null;
  getRangeSelection(): { start: number; end: number } | null;
  getIntradayRange(): { start: number; end: number } | null;
  setViewport(v: Viewport): void;
  setCrosshair(i: number | null): void;
  setPinnedCandle(i: number | null): void;
  setDrawings(list: readonly Drawing[]): void;
  setDrawingEditable(on: boolean): void;
  setDrawingTool(tool: DrawingTool | null): void;
  setRangeSelection(r: { start: number; end: number } | null): void;
  setIntradayRange(r: { start: number; end: number } | null): void;
}

const stores = new WeakMap<object, ModeStateMap>();
const storeOf = (host: object): ModeStateMap => {
  let s = stores.get(host);
  if (!s) { s = {}; stores.set(host, s); }
  return s;
};

/** 采集某个模式的当前状态（不修改状态） */
export function captureModeState(host: ModeStateHost): ModeRuntimeState {
  const st = host.getState();
  const ds = host.getDrawingState();
  // canUndo / canRedo 是历史栈瞬时标志，不属于需要持久化的操作状态
  const drawings = ds ? { ...ds, canUndo: false, canRedo: false } : null;
  const range = host.getRangeSelection();
  const intraday = host.getIntradayRange();
  return {
    viewport: (st.viewport as Viewport) ?? null,
    crosshair: (st.crosshair as number | null) ?? null,
    pinned: host.pinnedCandle ?? null,
    drawings,
    rangeSelection: range ? { start: range.start, end: range.end } : null,
    intradayRange: intraday ? { start: intraday.start, end: intraday.end } : null,
  };
}

/** 把某模式的状态写回组件（须在 ctx.setMode 之后调用，选区层才接受对应模式） */
export function restoreModeState(host: ModeStateHost, state: ModeRuntimeState | null): void {
  if (!state) return;
  if (state.viewport) host.setViewport(state.viewport);
  host.setCrosshair(state.crosshair ?? null);
  host.setPinnedCandle(state.pinned ?? null);
  if (state.drawings) {
    host.setDrawings(state.drawings.drawings ?? []);
    host.setDrawingEditable(!!state.drawings.editable);
    host.setDrawingTool(state.drawings.tool ?? null);
  }
  host.setRangeSelection(state.rangeSelection ?? null);
  host.setIntradayRange(state.intradayRange ?? null);
}

/** 记住离开模式的状态 */
export function rememberModeState(host: object, mode: 'intraday' | 'candle', state: ModeRuntimeState): void {
  storeOf(host)[mode] = state;
}

/** 读取目标模式已保存的状态（不覆盖仓库） */
export function savedModeState(host: object, mode: 'intraday' | 'candle'): ModeRuntimeState | null {
  return storeOf(host)[mode] ?? null;
}

/** 导出：仓库 + 当前模式的最新状态 */
export function exportModeStates(host: ModeStateHost): ModeStateMap {
  return { ...storeOf(host), [host.mode]: captureModeState(host) };
}

/** 导入：替换仓库并恢复当前模式；返回当前模式是否有历史状态 */
export function importModeStates(host: ModeStateHost, map: ModeStateMap): boolean {
  const store = storeOf(host);
  for (const key of Object.keys(store)) delete store[key as 'intraday' | 'candle'];
  for (const [k, v] of Object.entries(map)) {
    if ((k === 'intraday' || k === 'candle') && v) store[k] = v;
  }
  const current = store[host.mode];
  if (current) restoreModeState(host, current);
  return !!current;
}
