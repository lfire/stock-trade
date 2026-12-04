/**
 * 详情覆盖层 / 历史明细多栏记录选中（独立 lifecycle 模块）。
 *
 * 与 mountControls / mountBigOrderEntry 同构：mount 挂持久事件并返回 cleanup，
 * sync 在数据 / 布局刷新后恢复样式；根组件只负责挂载与卸载，不内联交互细节。
 *
 * 设计要点：
 * - 覆盖视图「逐笔明细 / 全部挂单」、历史分时「历史明细」、逐笔「列表 / 买卖单」共用此模块；
 * - 相邻栏是同一条时间线的连续分段，滚动时 setWindow() 重新分配窗口，
 *   故选中集合按 workspace 实例**全局**保存（记录文本为 key），不绑定具体栏；
 * - 状态存 WeakMap（每实例隔离、不写 DOM 属性、不污染导出快照），
 *   MutationObserver 同样按实例分组，cleanup 只断自己的 observer；
 * - 多栏整列 pointer-events:none，真实点击按坐标反查可见行；
 * - 不改 <trade-tape> 组件，主图侧栏点击仍是原有的展开 / 收起明细。
 */
import { CHART_EVENTS } from '../events';
import { TAPE_WINDOW_FROM_ATTR } from '../core/dom-contract';
import type { WorkspaceContext } from './types';

const PICK_BG = 'color-mix(in srgb, var(--sw-link, #378ADD) 20%, transparent)';
const PICK_BAR = 'inset 3px 0 0 var(--sw-link, #378ADD)';

/** 按 workspace 根实例隔离：选中集合 / spacer 观察器 */
const pickedByRoot = new WeakMap<HTMLElement, Set<string>>();
const observersByRoot = new WeakMap<HTMLElement, Map<Element, MutationObserver>>();
/** 当前多栏数据集标识：列表 / 买卖单同为 trades，跨视图共享；切到挂单 / 历史数据时清空选中 */
const recordSetByRoot = new WeakMap<HTMLElement, string>();

function currentRecordSet(ctx: WorkspaceContext): string {
  const c = ctx.config();
  if (c.tapeSet === 'trades') return 'trades';
  if (c.tapeSet === 'orders') return 'orders';
  if (c.tapeSet === 'intraday') return `hist:${c.historicalIntradayDate ?? ''}`;
  return String(c.tapeSet);
}

function pickedRows(tape: Element): HTMLElement[] {
  return Array.from(tape.shadowRoot?.querySelectorAll<HTMLElement>('.row') ?? []);
}
function rowKey(row: HTMLElement, tape: HTMLElement, recordSet: string): string {
  // 列表 / 买卖单是同一份数据、列文本不同，不能用行文本；用「数据集 + 全局记录索引」标识，
  // 索引 = 该栏窗口的全局起点 + 栏内行序（style.top / 行高），跨视图 / 跨栏稳定一致。
  const from = Number(tape.getAttribute(TAPE_WINDOW_FROM_ATTR) ?? 0);
  const height = row.offsetHeight || 18;
  const local = Math.max(0, Math.round(parseFloat(row.style.top || '0') / height));
  return `${recordSet}:${from + local}`;
}
function readPicked(root: HTMLElement): Set<string> {
  return pickedByRoot.get(root) ?? new Set<string>();
}
function writePicked(root: HTMLElement, keys: Set<string>): void {
  pickedByRoot.set(root, keys);
}
function paintPickedRow(row: HTMLElement | null, on: boolean): void {
  if (!row) return;
  if (on) {
    row.style.background = PICK_BG;
    row.style.boxShadow = PICK_BAR;
  } else {
    row.style.removeProperty('background');
    row.style.removeProperty('box-shadow');
  }
}
function isMultiTape(tape: HTMLElement): boolean {
  return !!tape.closest('.detail-cover') && !!tape.parentElement?.classList.contains('group');
}
function findRowAt(root: HTMLElement, x: number, y: number): { row: HTMLElement; tape: HTMLElement } | null {
  // 多栏连续时间线整列 pointer-events:none，真实点击落在滚动容器上，
  // composedPath 里没有 shadow DOM 行；按坐标反查可见行。
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  for (const tape of root.querySelectorAll<HTMLElement>('trade-tape')) {
    if (!isMultiTape(tape)) continue;
    // 覆盖视图切换后旧多栏可能仍在 DOM 但被隐藏：不能把点开关 / 按钮误判为选中某行
    const tr = tape.getBoundingClientRect();
    if (!tr.width || !tr.height || !tape.offsetParent) continue;
    for (const row of pickedRows(tape)) {
      const r = row.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { row, tape };
    }
  }
  return null;
}
/** 对**所有栏**的可见行按全局集合重新应用样式：记录滚到哪一栏就在哪一栏高亮 */
function reapplyPickedRows(root: HTMLElement): void {
  const keys = readPicked(root);
  const recordSet = recordSetByRoot.get(root) ?? '';
  for (const tape of root.querySelectorAll<HTMLElement>('trade-tape')) {
    if (!isMultiTape(tape)) continue;
    for (const row of pickedRows(tape)) paintPickedRow(row, keys.has(rowKey(row, tape, recordSet)));
  }
}
/** 多栏行 DOM 由 setWindow() 重建：监听 .spacer childList，重建后立即复原选中态 */
function watchTapeSpacers(root: HTMLElement): void {
  let observers = observersByRoot.get(root);
  if (!observers) { observers = new Map(); observersByRoot.set(root, observers); }
  for (const tape of root.querySelectorAll<HTMLElement>('trade-tape')) {
    if (!isMultiTape(tape)) continue;
    const spacer = tape.shadowRoot?.querySelector('.spacer');
    if (!spacer || observers!.has(spacer)) continue;
    const mo = new MutationObserver(() => reapplyPickedRows(root));
    mo.observe(spacer, { childList: true });
    observers!.set(spacer, mo);
  }
}

/** 导出本实例的选中集合（状态快照用） */
export function exportPickedRows(root: HTMLElement): string[] {
  return Array.from(pickedByRoot.get(root) ?? []);
}
/** 导入选中集合并立即重应用（状态快照恢复用） */
export function importPickedRows(root: HTMLElement, keys: readonly string[]): void {
  pickedByRoot.set(root, new Set(keys.filter((k): k is string => typeof k === 'string')));
  reapplyPickedRows(root);
}

/** 挂载选中交互；返回 cleanup（只清理本实例的观察器与状态，事件监听由 signal 统一解绑） */
export function mountDetailRowSelection(ctx: WorkspaceContext, signal: AbortSignal): () => void {
  const root = ctx.root;
  recordSetByRoot.set(root, currentRecordSet(ctx));
  // 覆盖视图 / 历史明细多栏记录：点击选中、再次点击取消、支持多选
  root.addEventListener('click', (e: Event) => {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    let row = path.find((n) => (n as HTMLElement).classList?.contains?.('row')) as HTMLElement | undefined;
    let tape = path.find((n) => String((n as Element).tagName || '').toUpperCase() === 'TRADE-TAPE') as HTMLElement | undefined;
    if (!row || !tape) {
      const found = findRowAt(root, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
      if (found) { row = found.row; tape = found.tape; }
    }
    if (!row || !tape?.shadowRoot) return;
    // 只在覆盖视图多栏（父 .group）内生效；主图侧栏 #tape 与 mini 侧栏不参与
    if (!isMultiTape(tape)) return;
    const key = rowKey(row, tape, recordSetByRoot.get(root) ?? '');
    if (!key) return;
    const keys = new Set(readPicked(root));
    const picked = keys.has(key);
    if (picked) keys.delete(key); else keys.add(key);
    writePicked(root, keys);
    paintPickedRow(row, !picked);
  }, { signal });

  root.addEventListener(CHART_EVENTS.TAPE_SCROLL, () => reapplyPickedRows(root), { signal });
  // 多栏由外部容器统一滚动（setWindow 重绘会丢行样式）：捕获后代 scroll，下一帧复原
  root.addEventListener('scroll', () => {
    const view = root.ownerDocument.defaultView;
    if (view) view.requestAnimationFrame(() => { watchTapeSpacers(root); reapplyPickedRows(root); });
    else { watchTapeSpacers(root); reapplyPickedRows(root); }
  }, { capture: true, signal });

  return () => {
    const observers = observersByRoot.get(root);
    observers?.forEach((mo) => mo.disconnect());
    observersByRoot.delete(root);
    pickedByRoot.delete(root);
    recordSetByRoot.delete(root);
  };
}

/** 数据 / 布局刷新后由 syncDetail 调用：挂新栏观察器并复原选中行 */
export function syncDetailRowSelection(ctx: WorkspaceContext): void {
  const root = ctx.root;
  // key 已带数据集前缀（trades:/orders:/hist:），切换页签时各自保留、互不串选
  recordSetByRoot.set(root, currentRecordSet(ctx));
  watchTapeSpacers(root);
  reapplyPickedRows(root);
}
