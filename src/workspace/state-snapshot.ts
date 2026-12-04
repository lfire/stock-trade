/**
 * 工作台状态快照（独立 workspace 模块，纯数据契约 + 序列化 + 应用）。
 *
 * 状态 JSON **不携带详细行情数据**：只记录标的代码（identity）与界面操作留下的状态——
 * 配置快照、图表视口 / 十字线 / 定住 / 画线 / 两类区间统计选区、覆盖视图页签与滚动位置、
 * 多栏列表选中集合。详细数据由外部按股票代码关联：
 * - 当前标的与状态一致 → 直接用当前数据恢复界面；
 * - 不一致 → 调用可选的 `setStateDataResolver()` 回调按 identity 取数据并注入，
 *   未提供解析器 / 未匹配到数据时仅恢复界面状态并给出提示。
 * 右键菜单负责下载与选择文件，<stock-workspace> 暴露 exportState / importState 作为程序输入口子。
 */
import { emitEvent } from '../events';
import type { ChartDataset, Drawing, DrawingState, Viewport } from '../types';
import type { ModeStateMap } from '../core/mode-state';
import { COVER_SCROLL_SELECTOR, HIST_TAPE_SCROLL_SELECTOR, COVER_ACTIVE_TAB_SELECTOR } from '../core/dom-contract';
import { exportOperationState, applyOperationState } from './operation-state';
import type { OperationState } from './operation-state';
import type { WorkspaceConfig, WorkspaceContext } from './types';
import { WORKSPACE_EVENTS } from './types';
import { exportPickedRows, importPickedRows, syncDetailRowSelection } from './detail-row-selection';

/** 快照格式版本；v1 的旧文件可能含 dataset 段，解析时忽略该段（不再随状态注入数据） */
export const WORKSPACE_STATE_VERSION = 1;

/** 标的标识：详细数据按 symbol / tsCode 由外部关联，不写进状态文件 */
export interface StateIdentity {
  symbol: string;
  name: string;
  tsCode?: string;
  tradeDate: string;
}
export interface StateChart {
  state: Record<string, unknown>;
  viewport: Viewport | null;
  crosshair: number | null;
  pinned: number | null;
  drawings: DrawingState | null;
  rangeSelection: { start: number; end: number } | null;
  intradayRange: { start: number; end: number } | null;
}
export interface StateUi {
  pickedRows: string[];
  coverScrollTop: number;
  histScrollTop: number;
  /** 覆盖视图实际激活的页签（用真实视图而非 config.tapeSet 判断是否处于历史分时） */
  activeSet?: string;
}
/** 导出 / 导入共用的 JSON 数据形态：不含 dataset */
export interface WorkspaceStateSnapshot {
  version: 1;
  generatedAt: string;
  identity: StateIdentity;
  config: Partial<WorkspaceConfig>;
  chart: StateChart;
  ui: StateUi;
  /** 分时 / K 线各自常驻的运行时状态（切换模式后仍可重现） */
  modes?: ModeStateMap;
  /** 大单透视区间 / 画线面板 / 侧栏展开等局部操作状态 */
  ops?: OperationState;
}
/** 兼容既有调用签名的选项占位；详细数据不再随导出 / 导入迁移 */
export type StateExportOptions = Readonly<Record<string, never>>;
export type StateApplyOptions = Readonly<Record<string, never>>;
export interface StateApplyResult { ok: boolean; warnings: string[] }
/** 按股票代码关联详细数据（由宿主程序提供，组件本身不 fetch） */
export type StateDataResolver = (identity: StateIdentity) => ChartDataset | null;

interface StateChartApi {
  getState(): Record<string, unknown>;
  getDrawingState(): DrawingState | null;
  getRangeSelection(): { start: number; end: number } | null;
  getIntradayRange(): { start: number; end: number } | null;
  setViewport(v: Viewport): void;
  setCrosshair(i: number | null): void;
  setPinnedCandle(i: number | null): void;
  setDrawings(list: readonly Drawing[]): void;
  setDrawingEditable(on: boolean): void;
  setDrawingTool(tool: DrawingState['tool']): void;
  setRangeSelection(r: { start: number; end: number } | null): void;
  setIntradayRange(r: { start: number; end: number } | null): void;
  getModeStates?(): ModeStateMap;
  setModeStates?(map: ModeStateMap): void;
}
interface StateHost { setData(data: ChartDataset | null): void }
interface ChartContextLike { pinnedCandle: number | null }

const num = (v: unknown, fallback = 0): number => (Number.isFinite(v) ? Number(v) : fallback);
/** 数据解析器按 workspace 实例隔离，不引入模块级全局单例 */
const dataResolvers = new WeakMap<HTMLElement, StateDataResolver>();

/** 注册「按股票代码关联详细数据」的解析器；传 null 取消 */
export function setStateDataResolver(root: HTMLElement, resolver: StateDataResolver | null): void {
  if (resolver) dataResolvers.set(root, resolver);
  else dataResolvers.delete(root);
}

/** 采集当前工作台的界面状态（不修改任何状态、不含行情数据） */
export function exportWorkspaceState(
  ctx: WorkspaceContext, _options: StateExportOptions = {},
): WorkspaceStateSnapshot {
  const chart = ctx.chart as Partial<StateChartApi> & { ctx?: ChartContextLike };
  const cfg = { ...ctx.config() } as Partial<WorkspaceConfig>;
  // 指针 / 十字线是瞬时输入，不属于「操作后留下的状态」
  delete cfg.pointer;
  delete cfg.crosshair;
  // modules / preset 属于工程装载配置；随状态导入会触发 rebuildModules 并丢失界面状态
  delete cfg.modules;
  delete cfg.preset;
  // 实际激活页签单独记录（ui.activeSet）：导入端据此设定 tapeSet，
  // 因此 historicalIntradayDate 可以原样保留，历史分时选中的日期也常驻。
  const activeSet = ctx.root.querySelector<HTMLElement>(COVER_ACTIVE_TAB_SELECTOR)?.dataset.set
    ?? (cfg.tapePlacement === 'detail' ? String(cfg.tapeSet ?? '') : '');
  // getState().pano 是数据集派生的完整盘口明细，属于详细数据，不随状态导出
  const st = { ...(chart.getState?.() ?? {}) };
  delete st.pano;
  const ds = chart.getDrawingState?.() ?? null;
  // canUndo / canRedo 属于撤销历史栈的瞬时标志，不写入快照（与 modes 段口径一致）
  const drawings = ds ? { ...ds, canUndo: false, canRedo: false } : null;
  const range = chart.getRangeSelection?.() ?? null;
  const intraday = chart.getIntradayRange?.() ?? null;
  const m = ctx.data()?.manifest;
  return {
    version: WORKSPACE_STATE_VERSION,
    generatedAt: new Date().toISOString(),
    identity: {
      symbol: m?.symbol ?? '', name: m?.name ?? '',
      ...(m?.tsCode ? { tsCode: m.tsCode } : {}),
      tradeDate: m?.tradeDate ?? '',
    },
    config: cfg,
    chart: {
      state: st,
      viewport: (st.viewport as Viewport) ?? null,
      crosshair: (st.crosshair as number | null) ?? null,
      pinned: chart.ctx?.pinnedCandle ?? null,
      drawings,
      rangeSelection: range ? { start: range.start, end: range.end } : null,
      intradayRange: intraday ? { start: intraday.start, end: intraday.end } : null,
    },
    ui: {
      pickedRows: exportPickedRows(ctx.root),
      coverScrollTop: num(ctx.root.querySelector<HTMLElement>(COVER_SCROLL_SELECTOR)?.scrollTop),
      histScrollTop: num(ctx.root.querySelector<HTMLElement>(HIST_TAPE_SCROLL_SELECTOR)?.scrollTop),
      ...(activeSet ? { activeSet } : {}),
    },
    modes: chart.getModeStates?.() ?? {},
    ops: exportOperationState(ctx),
  };
}

/** 序列化为人类可读 JSON（下载文件 / 程序传递），约十几 KB */
export function serializeWorkspaceState(snapshot: WorkspaceStateSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

/** 解析并校验外部状态数据；失败抛带明确原因的 Error */
export function parseWorkspaceState(input: string | WorkspaceStateSnapshot): WorkspaceStateSnapshot {
  let v: unknown;
  try { v = typeof input === 'string' ? JSON.parse(input) : input; }
  catch { throw new Error('状态 JSON 解析失败：文本不完整或被截断（需包含 config / chart / ui 段）'); }
  if (!v || typeof v !== 'object') throw new Error('状态数据不是对象');
  const snap = v as Partial<WorkspaceStateSnapshot>;
  if (snap.version !== WORKSPACE_STATE_VERSION) {
    throw new Error(`状态版本不兼容：${String(snap.version)}（当前 ${WORKSPACE_STATE_VERSION}）`);
  }
  if (!snap.identity || typeof snap.identity.symbol !== 'string') throw new Error('缺少标的标识 identity');
  if (!snap.config || typeof snap.config !== 'object') throw new Error('缺少 config 段');
  if (!snap.chart || typeof snap.chart !== 'object') throw new Error('缺少 chart 段');
  if (!snap.ui || typeof snap.ui !== 'object') throw new Error('缺少 ui 段');
  return snap as WorkspaceStateSnapshot;
}

/** 依状态切换工作台；详细数据按股票代码由解析器关联，不写入状态文件 */
export function applyWorkspaceState(
  ctx: WorkspaceContext, snapshot: WorkspaceStateSnapshot, _options: StateApplyOptions = {},
): StateApplyResult {
  const warnings: string[] = [];
  let dataResolved = false;
  try {
    const host = ctx.root as HTMLElement & Partial<StateHost>;
    const cfg = { ...snapshot.config } as Partial<WorkspaceConfig>;
    delete cfg.modules;
    delete cfg.preset;
    // 新文件：页签以 ui.activeSet（实际视图）为准，历史日期原样保留；
    // 旧文件（无 activeSet）：非历史分时页签时清掉残留日期，避免空白历史分时视图。
    const activeSet = snapshot.ui?.activeSet;
    if (activeSet) cfg.tapeSet = activeSet as WorkspaceConfig['tapeSet'];
    else if (cfg.tapeSet && cfg.tapeSet !== 'intraday') cfg.historicalIntradayDate = null;
    const currentSymbol = ctx.data()?.manifest?.symbol;
    const target = snapshot.identity.symbol;
    if (target && currentSymbol && target !== currentSymbol) {
      const resolved = dataResolvers.get(ctx.root)?.(snapshot.identity) ?? null;
      if (resolved) { host.setData?.(resolved); dataResolved = true; }
      else {
        warnings.push(`当前标的 ${currentSymbol} 与状态标的 ${target} 不一致；未找到按代码关联的数据，仅恢复界面状态`);
      }
    }
    const chart = ctx.chart as Partial<StateChartApi>;
    // 先装入两种模式的常驻状态：随后 patchConfig 若切换模式，setMode 会直接从仓库恢复目标模式
    chart.setModeStates?.(snapshot.modes ?? {});
    ctx.patchConfig(cfg);
    applyOperationState(ctx, snapshot.ops ?? null);
    const c = snapshot.chart;
    if (c.viewport) chart.setViewport?.(c.viewport);
    chart.setCrosshair?.(c.crosshair ?? null);
    chart.setPinnedCandle?.(c.pinned ?? null);
    if (c.drawings) {
      chart.setDrawings?.(c.drawings.drawings ?? []);
      chart.setDrawingEditable?.(!!c.drawings.editable);
      chart.setDrawingTool?.(c.drawings.tool ?? null);
    }
    chart.setRangeSelection?.(c.rangeSelection ?? null);
    chart.setIntradayRange?.(c.intradayRange ?? null);
    // patchConfig 的 syncAll 会按新数据集清空旧选中；必须在它之后再导入集合
    syncDetailRowSelection(ctx);
    importPickedRows(ctx.root, snapshot.ui?.pickedRows ?? []);
    const view = ctx.root.ownerDocument.defaultView;
    const restoreScroll = (): void => {
      syncDetailRowSelection(ctx);
      const cover = ctx.root.querySelector<HTMLElement>(COVER_SCROLL_SELECTOR);
      if (cover) cover.scrollTop = num(snapshot.ui?.coverScrollTop);
      const hist = ctx.root.querySelector<HTMLElement>(HIST_TAPE_SCROLL_SELECTOR);
      if (hist) hist.scrollTop = num(snapshot.ui?.histScrollTop);
    };
    if (view) view.requestAnimationFrame(restoreScroll); else restoreScroll();
    emitEvent(ctx.root, WORKSPACE_EVENTS.STATE_SNAPSHOT, {
      action: 'import', ok: true, symbol: target, dataResolved, warnings,
    });
    return { ok: true, warnings };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    emitEvent(ctx.root, WORKSPACE_EVENTS.STATE_SNAPSHOT, { action: 'import', ok: false, error: message });
    return { ok: false, warnings: [message] };
  }
}
