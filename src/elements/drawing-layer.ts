/**
 * 分时图画线层（DOM/SVG 浮层）：工具绘制、选中编辑、吸附、撤销重做与布局跟随。
 *
 * 设计要点：
 *  - 与 range-selection 同为「主体 pointer-events:none」的浮层，未选工具时只有线条命中区
 *    与锚点手柄可点，十字线 / 平移 / 缩放照常；选中工具后整层接管指针用于落点。
 *  - 锚点以 tradeDate + time + price 为准（index 只是绘制缓存），数据重载后按稳定键重定位。
 *  - 仅分时单日启用；K 线 / 多日 / 通过 drawing="off" 关闭的实例自动停用，数据留在内存。
 *  - 状态只存内存，对外经 drawing-change 事件与 stock-chart 的公开 API 暴露。
 */
import type {
  Bar, ChartMode, Drawing, DrawingAnchor, DrawingDash, DrawingState, DrawingTool, IntradayPoint,
} from '../types';
import type { ChartContext } from '../core/chart-context';
import { CHART_EVENTS, emitEvent } from '../events';
import {
  DRAWING_TOOL_MAP, drawingGeometry, snapPrice, DrawingHistory,
  DRAWING_COLORS, DEFAULT_DRAWING_WIDTH,
} from '../algorithms/drawing';
import { findSupportResistance } from '../algorithms/drawing-support';
import { drawingStoreKey, createMemoryDrawingStorage } from '../algorithms/drawing-storage';
import { limitPrices, limitRateFor } from '../algorithms/price-limits';
import type { DrawPoint, DrawRect } from '../algorithms/drawing';
import type { DrawingStorage, DrawingStorageOptions } from '../algorithms/drawing-storage';

export interface DrawingDetail { state: DrawingState }

/** 与 PANE_BARS_CSS / RANGE_CSS 一起注入 stock-chart 的 <style> */
export const DRAWING_CSS = `
.sc-drawing{position:absolute;inset:0;pointer-events:none;z-index:6;overflow:hidden}
.sc-drawing .capture{position:absolute;display:none;pointer-events:none;cursor:crosshair}
.sc-drawing.active .capture{display:block;pointer-events:auto}
.sc-drawing svg{position:absolute;inset:0;width:100%;height:100%;overflow:hidden}
.sc-drawing path{fill:none;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
.sc-drawing .halo{pointer-events:none}
.sc-drawing path.hit{stroke:transparent;stroke-width:12;pointer-events:stroke}
.sc-drawing:not(.active) path.hit{cursor:move}
.sc-drawing.active path.hit{pointer-events:none}
.sc-drawing path.sel{stroke-width:2.6}
.sc-drawing text{font:10px/1 system-ui,-apple-system,"PingFang SC",sans-serif;pointer-events:none;user-select:none}
.sc-drawing circle.handle{fill:var(--sw-bg,#fff);stroke:var(--sw-link,#1B5FBF);stroke-width:2;pointer-events:auto;cursor:grab}
.sc-drawing circle.handle:hover{fill:var(--sw-link,#1B5FBF)}
.sc-drawing.muted svg{opacity:0;pointer-events:none}
.sc-drawing .tip{position:absolute;left:8px;bottom:6px;padding:3px 8px;border-radius:4px;background:color-mix(in srgb,var(--sw-panel,#F7F8FA) 92%,transparent);border:1px solid var(--sw-line,#ECEEF1);color:var(--sw-muted,#6B7280);font:11px/16px system-ui,sans-serif;pointer-events:none;white-space:nowrap}
`;

const COLORS = DRAWING_COLORS.map((c) => c.value);
const SVG_NS = 'http://www.w3.org/2000/svg';
/** 每个浮层实例一个滤镜 id，避免同页多个 stock-chart 的 defs 互相覆盖 */
let layerSeq = 0;

interface Metrics {
  ctx: ChartContext;
  r: { x: number; y: number; w: number; h: number };
  rect: DrawRect;
  pr: { x: number; y: number; w: number; h: number };
  lo: number;
  hi: number;
  /** 含留白后的价格跨度（K 线 pad=0.08），吸附容差按此换算 */
  span: number;
  mode: ChartMode;
  top: number;
  bottom: number;
  yFor: (price: number) => number;
  priceFor: (y: number) => number;
}

interface DragState {
  id: string;
  anchorIndex: number | null;   // null = 拖整条线
  x0: number;
  y0: number;
  anchors: DrawingAnchor[];
  before: Drawing[];
}

export class DrawingLayer {
  private readonly root: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly tip: HTMLDivElement;
  private readonly capture: HTMLDivElement;
  /** 画线按图表模式分别关联：分时与 K 线各自独立，切换模式互不出现 */
  private readonly store: Record<ChartMode, Drawing[]> = { intraday: [], candle: [] };
  private readonly histories: Record<ChartMode, DrawingHistory> = {
    intraday: new DrawingHistory(), candle: new DrawingHistory(),
  };
  private lastMode: ChartMode = 'intraday';
  private lastSymbol = '';
  /** 持久化扩展点：默认 memory 适配器 + 自动读写关闭，当前不产生任何外部存储副作用 */
  private storage: DrawingStorage = createMemoryDrawingStorage();
  private storageAutoSave = false;
  private storageAutoLoad = false;
  private storageScope = '';
  /** 所有读写经 getter / setter 自动落到当前模式的集合与撤销栈 */
  private get mode(): ChartMode { return this.getCtx()?.mode ?? 'intraday'; }
  private get drawings(): Drawing[] { return this.store[this.mode]; }
  private set drawings(list: Drawing[]) { this.store[this.mode] = list; }
  private get history(): DrawingHistory { return this.histories[this.mode]; }
  private tool: DrawingTool | null = null;
  private selectedId: string | null = null;
  private recent: DrawingTool[] = [];
  private pending: DrawPoint[] = [];
  private hover: DrawPoint | null = null;
  private drag: DragState | null = null;
  private snap = true;
  /** 隐藏状态也按模式独立：分时隐藏不影响 K 线的线 */
  private readonly hiddenByMode: Record<ChartMode, boolean> = { intraday: false, candle: false };
  private get hidden(): boolean { return this.hiddenByMode[this.mode]; }
  private set hidden(on: boolean) { this.hiddenByMode[this.mode] = on; }
  private editable = false;   // 画线面板打开时才允许选中 / 编辑已画好的线
  private continuous = false;
  private seq = 0;
  private readonly glowId = `sc-dglow-${++layerSeq}`;

  constructor(
    private readonly host: HTMLElement,
    private readonly getCtx: () => ChartContext | null,
    signal: AbortSignal,
  ) {
    const doc = host.ownerDocument;
    this.root = doc.createElement('div');
    this.root.className = 'sc-drawing';
    this.svg = doc.createElementNS(SVG_NS, 'svg');
    this.tip = doc.createElement('div');
    this.tip.className = 'tip';
    this.capture = doc.createElement('div');
    this.capture.className = 'capture';
    this.root.append(this.svg, this.tip, this.capture);
    host.appendChild(this.root);

    this.root.addEventListener('pointerdown', (e) => this.onPointerDown(e), { signal });
    this.root.addEventListener('pointermove', (e) => this.onPointerMove(e), { signal });
    this.root.addEventListener('pointerup', (e) => this.onPointerUp(e), { signal });
    this.root.addEventListener('contextmenu', (e) => {
      if (this.pending.length || this.tool) { e.preventDefault(); this.cancel(); }
    }, { signal });
    doc.defaultView?.addEventListener('keydown', (e) => this.onKeyDown(e), { signal });

    const relayout = (): void => { this.checkEnabled(); this.layout(); };
    host.addEventListener(CHART_EVENTS.VIEWPORT_CHANGE, relayout, { signal });
    host.addEventListener(CHART_EVENTS.LAYOUT_CHANGE, relayout, { signal });
    host.addEventListener(CHART_EVENTS.THEME_CHANGE, relayout, { signal });
    host.addEventListener(CHART_EVENTS.DATA_LOADED, relayout, { signal });
    host.addEventListener(CHART_EVENTS.INTRADAY_DAYS_CHANGE, relayout, { signal });
    host.addEventListener(CHART_EVENTS.PERIOD_CHANGE, relayout, { signal });
    this.layout();
  }

  destroy(): void { this.root.remove(); }

  // ---------------------------------------------------------------- 对外状态
  get enabled(): boolean {
    const ctx = this.getCtx();
    if (!ctx || this.host.getAttribute('drawing') === 'off') return false;
    // K 线全周期可用；分时仅当日单日（多日与历史分时覆盖视图不启用）
    return ctx.mode === 'candle' || (ctx.mode === 'intraday' && ctx.intradayDays === 1);
  }

  getState(): DrawingState {
    return {
      drawings: this.drawings.map((d) => ({ ...d, anchors: d.anchors.map((a) => ({ ...a })) })),
      tool: this.tool, selectedId: this.selectedId, recent: [...this.recent],
      snap: this.snap, hidden: this.hidden,
      locked: !!this.selected?.locked,
      continuous: this.continuous, canUndo: this.history.canUndo, canRedo: this.history.canRedo,
      enabled: this.enabled, editable: this.editable, mode: this.mode,
      storageKind: this.storage.kind,
      selected: this.selected ? { ...this.selected, anchors: this.selected.anchors.map((a) => ({ ...a })) } : null,
    };
  }

  getDrawings(): Drawing[] { return this.getState().drawings; }
  getTool(): DrawingTool | null { return this.tool; }

  setTool(tool: DrawingTool | null): void {
    const mode = this.getCtx()?.mode ?? 'intraday';
    const next = tool && this.enabled && this.editable && DRAWING_TOOL_MAP[tool]?.supportedModes.includes(mode) ? tool : null;
    if (next === this.tool) return;
    this.tool = next;
    this.pending = [];
    this.hover = null;
    this.selectedId = null;
    emitEvent(this.host, CHART_EVENTS.DRAWING_TOOL_CHANGE, { tool: next });
    if (next) this.remember(next);
    this.emit();
    this.layout();
  }

  setDrawings(list: readonly Drawing[]): void {
    this.history.push(this.drawings);
    this.drawings = list.map((d) => ({ ...d, anchors: d.anchors.map((a) => ({ ...a })) }));
    this.selectedId = null;
    this.emit();
    this.layout();
  }

  clear(): void {
    if (!this.drawings.length) return;
    this.history.push(this.drawings);
    this.drawings = [];
    this.selectedId = null;
    this.history.clear();
    this.history.push([]);   // 允许一次性撤销「全部删除」
    this.emit();
    this.layout();
  }

  deleteSelected(): void {
    const d = this.selected;
    if (!d || d.locked) return;
    const next = this.drawings.filter((x) => x.id !== d.id);
    if (next.length === this.drawings.length) return;
    this.history.push(this.drawings);
    this.drawings = next;
    this.selectedId = null;
    this.emit();
    this.layout();
  }

  undo(): void {
    const prev = this.history.undo(this.drawings);
    if (!prev) return;
    this.drawings = prev;
    if (this.selectedId && !this.drawings.some((d) => d.id === this.selectedId)) this.selectedId = null;
    this.emit(); this.layout();
  }

  redo(): void {
    const next = this.history.redo(this.drawings);
    if (!next) return;
    this.drawings = next;
    if (this.selectedId && !this.drawings.some((d) => d.id === this.selectedId)) this.selectedId = null;
    this.emit(); this.layout();
  }

  private setFlag(key: 'snap' | 'hidden' | 'continuous', value?: boolean): void {
    this[key] = value === undefined ? !this[key] : value;
    this.emit(); this.layout();
  }
  toggleSnap(value?: boolean): void { this.setFlag('snap', value); }
  toggleHidden(value?: boolean): void { this.setFlag('hidden', value); }
  toggleContinuous(value?: boolean): void { this.setFlag('continuous', value); }

  /** 当前选中线的 getter（编辑态内有效） */
  private get selected(): Drawing | null {
    return this.editable ? this.drawings.find((d) => d.id === this.selectedId) ?? null : null;
  }

  /** 画线面板开关：关闭后所有已完成线只读，不能再选中 / 拖动 / 改属性 */
  setEditable(on: boolean): void {
    const next = !!on && this.enabled;
    if (next === this.editable) return;
    this.editable = next;
    if (!next) { this.selectedId = null; this.drag = null; this.pending = []; this.hover = null; }
    this.emit();
    this.layout();
  }

  /** 改当前编辑中画线的颜色 / 线型 / 线宽 / 锁定；进入撤销栈 */
  updateSelected(patch: { color?: string; dash?: DrawingDash; lineWidth?: number; locked?: boolean }): void {
    const d = this.selected;
    if (!d || d.locked && patch.locked !== false) return;
    this.history.push(this.drawings);
    Object.assign(d, patch);
    this.emit();
    this.layout();
  }

  /** 锁定 / 解锁当前选中线（不再有全局锁定开关） */
  toggleLock(value?: boolean): void {
    const d = this.selected;
    if (!d) return;
    this.updateSelected({ locked: value === undefined ? !d.locked : value });
  }

  select(id: string | null): void {
    if (id && !this.editable) return;   // 面板关闭后已画好的线只读，不能被选中
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.emit(); this.layout();
  }

  private remember(tool: DrawingTool): void {
    this.recent = [tool, ...this.recent.filter((t) => t !== tool)].slice(0, 5);
  }

  private emit(): void {
    emitEvent(this.host, CHART_EVENTS.DRAWING_CHANGE, { state: this.getState() });
    this.saveToStorage();
  }

  // ---------------------------------------------------------------- 持久化扩展点
  private get storageKey(): string {
    return drawingStoreKey({
      symbol: this.getCtx()?.dataset?.manifest?.symbol || 'unknown',
      mode: this.mode, scope: this.storageScope,
    });
  }

  /** 注入存储适配器；当前不调用即保持内存态。autoSave / autoLoad 默认 false。 */
  setStorage(storage: DrawingStorage | null, opts: DrawingStorageOptions = {}): void {
    this.storage = storage ?? createMemoryDrawingStorage();
    this.storageAutoSave = !!opts.autoSave && this.storage.kind !== 'memory';
    this.storageAutoLoad = !!opts.autoLoad && this.storage.kind !== 'memory';
    this.storageScope = opts.scope ?? '';
    if (this.storageAutoLoad) this.loadFromStorage();
    this.emit();
  }
  getStorageKind(): string { return this.storage.kind; }

  private saveToStorage(): void {
    if (!this.storageAutoSave) return;
    try {
      const r = this.storage.save(this.storageKey, this.drawings);
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
    } catch { /* 持久化失败不影响画线主流程 */ }
  }

  private loadFromStorage(): void {
    if (!this.storageAutoLoad) return;
    const key = this.storageKey;
    const apply = (list: Drawing[] | null): void => {
      // 异步返回时模式 / 标的可能已切换，丢弃过期结果
      if (!list || !Array.isArray(list) || this.storageKey !== key) return;
      this.drawings = list.map((d) => ({ ...d, anchors: (d.anchors ?? []).map((a) => ({ ...a })) }));
      this.selectedId = null;
      this.emit();
      this.layout();
    };
    try {
      const r = this.storage.load(key);
      if (r && typeof (r as Promise<Drawing[] | null>).then === 'function') {
        (r as Promise<Drawing[] | null>).then(apply).catch(() => {});
      } else apply(r as Drawing[] | null);
    } catch { /* 加载失败保持当前内存数据 */ }
  }

  /** 模式 / 数据变化后退出工具，但保留已画线数据，切回分时自动恢复 */
  private checkEnabled(): void {
    const mode = this.mode;
    // 模式切换：丢弃未完成的落点 / 选中 / 拖动，数据本身留在各自模式里不迁移
    if (mode !== this.lastMode) {
      this.lastMode = mode;
      this.selectedId = null;
      this.pending = [];
      this.hover = null;
      this.drag = null;
      if (this.tool && !DRAWING_TOOL_MAP[this.tool].supportedModes.includes(mode)) this.setTool(null);
      else { this.emit(); this.layout(); }
      if (this.storageAutoLoad) this.loadFromStorage();
    }
    const symbol = this.getCtx()?.dataset?.manifest?.symbol || '';
    if (symbol && symbol !== this.lastSymbol) {
      this.lastSymbol = symbol;
      if (this.storageAutoLoad) this.loadFromStorage();
    }
    if (!this.enabled && (this.tool || this.pending.length || this.selectedId)) {
      this.tool = null;
      this.pending = [];
      this.hover = null;
      this.selectedId = null;
      emitEvent(this.host, CHART_EVENTS.DRAWING_TOOL_CHANGE, { tool: null });
      this.emit();
    }
  }

  // ---------------------------------------------------------------- 坐标
  private metrics(): Metrics | null {
    const ctx = this.getCtx();
    if (!ctx || !this.enabled) return null;
    const r = ctx.mainRect();
    if (!r) return null;
    const pr = ctx.plotRect(r);
    const ps = ctx.priceScale;
    const lo = ps.min, hi = ps.max;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
    const top = r.y + 10, bottom = r.y + r.h - 26;
    if (bottom <= top) return null;
    const rect: DrawRect = { x: pr.x, y: top, w: pr.w, h: bottom - top };
    // 与 price-pane 的 makeScale 同口径：分时 pad=0，K 线 pad=0.08
    const pad = ctx.mode === 'candle' ? 0.08 : 0;
    const baseSpan = hi - lo;
    const lo2 = lo - baseSpan * pad, hi2 = hi + baseSpan * pad;
    const span = hi2 - lo2;
    const yFor = (price: number): number => top + ((hi2 - price) / span) * (bottom - top);
    const priceFor = (y: number): number => hi2 - ((y - top) / (bottom - top)) * span;
    return { ctx, r, pr, rect, lo, hi, span, mode: ctx.mode, top, bottom, yFor, priceFor };
  }

  /**
   * 锚点稳定键 → 当前序列下标。分时按 tradeDate + 分钟；K 线按 tradeDate（周期切换后
   * 找不到该交易日返回 -1，调用方隐藏这条线而不是用旧下标错位绘制）。
   */
  private indexOf(a: DrawingAnchor, m: Metrics): number {
    const s = m.ctx.getSeries();
    if (m.mode === 'candle') {
      const bars = s as Array<Bar & { label?: string }>;
      return bars.findIndex((b) => b.tradeDate === a.tradeDate
        && (!a.time || !b.label || b.label === a.time));
    }
    const pts = s as IntradayPoint[];
    const fallback = m.ctx.dataset?.manifest?.tradeDate ?? '';
    const i = pts.findIndex((p) => (p.tradeDate || fallback) === a.tradeDate && p.time.slice(0, 5) === a.time);
    return i >= 0 ? i : a.index;
  }

  private anchorPoint(a: DrawingAnchor, m: Metrics): DrawPoint | null {
    const i = this.indexOf(a, m);
    return i < 0 ? null : { x: m.ctx.xForIndex(i, m.r), y: m.yFor(a.price) };
  }

  /** 像素落点 → 锚点。分时吸附分钟价 / 均价 / 昨收 / 当日高低；K 线吸附 OHLC / 昨收 / 涨跌停价 */
  private pointToAnchor(x: number, y: number, m: Metrics): DrawingAnchor {
    const ctx = m.ctx;
    const s = ctx.getSeries();
    const i = ctx.indexAtX(x) ?? ctx.viewport.start;
    const candle = m.mode === 'candle';
    const bar = candle ? s[i] as Bar : null;
    const p = candle ? null : s[i] as IntradayPoint;
    const manifest = ctx.dataset?.manifest;
    const tradeDate = candle ? (bar?.tradeDate || manifest?.tradeDate || '')
      : (p?.tradeDate || manifest?.tradeDate || '');
    // 分钟 K 同一交易日有多根：用聚合 label 作为细粒度稳定键；日/周/月 K 无 label 时留空
    const time = candle ? ((bar as Bar & { label?: string })?.label ?? '')
      : (p?.time || '09:30').slice(0, 5);
    let price = m.priceFor(y);
    if (this.snap) {
      const candidates: Array<{ price: number; label: string }> = [];
      if (candle && bar) {
        const pre = bar.preClose;
        const rate = manifest?.limitRate
          ?? limitRateFor(manifest?.symbol ?? '', manifest?.name ?? '');
        const { up, down } = pre ? limitPrices(pre, rate) : { up: 0, down: 0 };
        candidates.push(
          { price: bar.open, label: '开盘' }, { price: bar.high, label: '最高' },
          { price: bar.low, label: '最低' }, { price: bar.close, label: '收盘' },
        );
        if (pre) candidates.push({ price: pre, label: '昨收' }, { price: up, label: '涨停' }, { price: down, label: '跌停' });
      } else if (p) {
        const visible = ctx.getVisible() as IntradayPoint[];
        const prices = visible.map((v) => v.price);
        const pre = ctx.intradayBasePrice ?? manifest?.preClose;
        candidates.push({ price: p.price, label: '分时价' }, { price: p.avgPrice, label: '均价' });
        if (pre) candidates.push({ price: pre, label: '昨收' });
        if (prices.length) candidates.push(
          { price: Math.max(...prices), label: '当日高' }, { price: Math.min(...prices), label: '当日低' },
        );
      }
      const tol = (m.span * 7) / (m.bottom - m.top);
      price = snapPrice(price, candidates, tol).price;
    }
    return { tradeDate, time, index: i, price };
  }

  private local(e: PointerEvent | MouseEvent): DrawPoint {
    const rect = this.host.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  // ---------------------------------------------------------------- 交互
  private onPointerDown(e: PointerEvent): void {
    const m = this.metrics();
    if (!m) return;
    const pt = this.local(e);
    if (pt.x < m.rect.x || pt.x > m.rect.x + m.rect.w || pt.y < m.rect.y || pt.y > m.rect.y + m.rect.h) {
      // 点在价格轴 / 绘图区外也视为取消选中，避免光晕一直留着
      if (!this.tool && this.editable) this.select(null);
      return;
    }
    if (e.button === 2) { this.cancel(); return; }

    if (this.tool) {
      e.preventDefault();
      e.stopPropagation();
      this.pending.push(pt);
      const need = DRAWING_TOOL_MAP[this.tool].points;
      if (this.pending.length >= need) this.commit(m);
      else { this.hover = pt; this.layout(); }
      return;
    }

    // 未选工具且处于编辑态：命中线 / 手柄进入编辑；锁定线只能选中不能拖
    if (!this.editable) return;
    const target = e.target as Element;
    const id = target.getAttribute('data-id');
    if (!id) { this.select(null); return; }
    const drawing = this.drawings.find((d) => d.id === id);
    if (!drawing) return;
    this.select(id);
    if (drawing.locked) return;
    const idxAttr = target.getAttribute('data-idx');
    this.drag = {
      id, anchorIndex: idxAttr == null ? null : Number(idxAttr),
      x0: pt.x, y0: pt.y, anchors: drawing.anchors.map((a) => ({ ...a })),
      before: this.getDrawings(),
    };
    try { this.root.setPointerCapture?.(e.pointerId); } catch { /* 合成事件无捕获也能拖动 */ }
    e.preventDefault();
    e.stopPropagation();
  }

  private onPointerMove(e: PointerEvent): void {
    const m = this.metrics();
    if (!m) return;
    const pt = this.local(e);
    // 画线模式下转发 mousemove，保持十字线与页头联动（canvas 仍是原监听器）
    if (this.tool) {
      const canvas = this.host.querySelector('canvas');
      if (canvas) canvas.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, clientX: e.clientX, clientY: e.clientY,
      }));
    }
    if (this.drag) { this.moveDrag(pt, m); return; }
    if (this.tool && this.pending.length) { this.hover = pt; this.layout(); }
  }

  private onPointerUp(e: PointerEvent): void {
    if (!this.drag) return;
    const before = this.drag.before;
    const changed = JSON.stringify(this.drawings) !== JSON.stringify(before);
    if (changed) this.history.push(before);
    this.drag = null;
    try { this.root.releasePointerCapture?.(e.pointerId); } catch { /* 忽略 */ }
    this.emit();
    this.layout();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.enabled || !this.editable) return;
    if (e.key === 'Escape') { this.cancel(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSelected(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo(); else this.undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault(); this.redo();
    }
  }

  private cancel(): void {
    if (this.pending.length || this.hover) {
      this.pending = []; this.hover = null; this.layout(); return;
    }
    if (this.tool) this.setTool(null);
    else this.select(null);
  }

  private commit(m: Metrics): void {
    const tool = this.tool!;
    let anchors: DrawingAnchor[];
    if (tool === 'support') {
      // K 线专属：从光标所在 K 线往前取 60 根，自动识别压力位 / 支撑位，生成可拖动水平线
      const bars = m.ctx.getSeries() as Bar[];
      const at = m.ctx.indexAtX(this.pending[0].x) ?? m.ctx.viewport.start;
      const seg = bars.slice(Math.max(0, at - 59), at + 1);
      // 一次只生成一组：1 个压力位 + 1 个支撑位；按光标所在 K 线收盘价分侧
      const { resistance, support } = findSupportResistance(seg, {
        lookback: seg.length, maxLevels: 1, price: bars[at]?.close,
      });
      const date = bars[at]?.tradeDate || m.ctx.dataset?.manifest?.tradeDate || '';
      const key = (bars[at] as Bar & { label?: string })?.label ?? '';
      anchors = [
        ...resistance.map((price) => ({ tradeDate: date, time: key, index: at, price, label: '压力位' })),
        ...support.map((price) => ({ tradeDate: date, time: key, index: at, price, label: '支撑位' })),
      ];
      if (!anchors.length) {
        this.pending = []; this.hover = null; this.layout(); return;   // 无可识别极值时不生成
      }
    } else {
      anchors = this.pending.map((p) => this.pointToAnchor(p.x, p.y, m));
    }
    const drawing: Drawing = {
      id: `d${++this.seq}`, tool, anchors,
      color: COLORS[(this.seq - 1) % COLORS.length], lineWidth: DEFAULT_DRAWING_WIDTH,
    };
    this.history.push(this.drawings);
    this.drawings.push(drawing);
    this.pending = [];
    this.hover = null;
    if (!this.continuous) this.setTool(null);
    // 刚完成的线保持选中：颜色 / 线型 / 锁定 / 删除等针对这条当前编辑中的画线
    this.selectedId = drawing.id;
    this.emit();
    this.layout();
  }

  private moveDrag(pt: DrawPoint, m: Metrics): void {
    const drag = this.drag!;
    const d = this.drawings.find((x) => x.id === drag.id);
    if (!d) return;
    const ctx = m.ctx;
    const s = ctx.getSeries() as IntradayPoint[];
    const fallback = ctx.dataset?.manifest?.tradeDate ?? '';
    const stepX = m.pr.w / Math.max(1, ctx.visibleCount());
    const dIndex = Math.round((pt.x - drag.x0) / stepX);
    const dPrice = m.priceFor(pt.y) - m.priceFor(drag.y0);
    d.anchors = drag.anchors.map((a, i) => {
      // 拖单个锚点：直接落到指针所在分钟 / K 线（仍走吸附），保留智能撑压标签
      if (drag.anchorIndex === i) return { ...this.pointToAnchor(pt.x, pt.y, m), label: a.label };
      if (drag.anchorIndex != null) return { ...a };
      // 拖整条线：所有锚点同量位移，时间键随新下标重建
      const base = this.indexOf(a, m);
      const idx = Math.min(s.length - 1, Math.max(0, (base < 0 ? a.index : base) + dIndex));
      const p = s[idx] as Bar | IntradayPoint;
      return {
        tradeDate: (p as Bar)?.tradeDate || fallback,
        time: m.mode === 'candle' ? ((p as Bar & { label?: string })?.label ?? '')
          : ((p as IntradayPoint)?.time || a.time).slice(0, 5),
        index: idx,
        price: a.price + dPrice,
        label: a.label,
      };
    });
    this.layout();
  }

  // ---------------------------------------------------------------- 渲染
  private layout(): void {
    const m = this.metrics();
    const active = !!this.tool && this.enabled;
    this.root.classList.toggle('active', active);
    this.root.classList.toggle('muted', this.hidden || !this.enabled);
    this.tip.hidden = !active;
    if (active && this.tool) {
      const meta = DRAWING_TOOL_MAP[this.tool];
      this.tip.textContent = `${meta.label}：${meta.hint} · 已点 ${this.pending.length}/${meta.points}（Esc 取消）`;
    }
    if (!m || this.hidden || !this.enabled) {
      this.svg.replaceChildren();
      this.capture.style.display = 'none';
      return;
    }
    // 指针捕获区只覆盖主图绘图区：右侧盘口、副图信息栏在画线时仍可交互
    this.capture.style.display = '';   // 清除早期无数据时的 inline display:none
    Object.assign(this.capture.style, {
      left: `${m.rect.x}px`, top: `${m.rect.y}px`,
      width: `${m.rect.w}px`, height: `${m.rect.h}px`,
    });

    const parts: string[] = [
      // 水平 / 垂直线的几何包围盒宽或高为 0：按 objectBoundingBox 计算滤镜区域会被裁空，
      // 因此改用 userSpaceOnUse 固定覆盖整个绘图区，保证所有方向的选中线都有光晕。
      `<defs><filter id="${this.glowId}" filterUnits="userSpaceOnUse" x="${(m.rect.x - 20).toFixed(1)}" y="${(m.rect.y - 20).toFixed(1)}" width="${(m.rect.w + 40).toFixed(1)}" height="${(m.rect.h + 40).toFixed(1)}"><feGaussianBlur stdDeviation="2.4"/></filter></defs>`,
    ];
    const esc = (v: string): string => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] || c);
    const priceAtY = (y: number): number => m.priceFor(y);

    const drawOne = (d: Drawing, pts: DrawPoint[], preview = false, levelLabels?: readonly (string | undefined)[]): void => {
      const geo = drawingGeometry(d.tool, pts, m.rect, priceAtY, levelLabels);
      const sel = !preview && this.editable && this.selected?.id === d.id;
      const color = preview ? 'var(--sw-link, #1B5FBF)' : d.color;
      for (const seg of geo.segments) {
        // 单线线型优先；通道 / 黄金分割的辅助虚线仍保留默认样式
        const dash = d.dash === 'dashed' ? ' stroke-dasharray="7 4"'
          : d.dash === 'dotted' ? ' stroke-dasharray="2 3"'
            : seg.kind === 'dashed' ? ' stroke-dasharray="5 4"' : '';
        const path = `M${seg.a.x.toFixed(1)} ${seg.a.y.toFixed(1)}L${seg.b.x.toFixed(1)} ${seg.b.y.toFixed(1)}`;
        // 选中态高亮：只有当前编辑中的画线带光晕，用来区分别的线；
        // 取消选中 / 完成画线后 sel=false，恢复到普通线宽与无光晕状态。
        // 所有工具（含多段的箭头 / 通道 / 黄金分割 / 智能撑压）逐段应用。
        if (sel) parts.push(`<path class="halo" d="${path}" stroke="${color}" stroke-width="${(d.lineWidth + 4.5).toFixed(1)}" opacity="0.38" filter="url(#${this.glowId})"${dash}/>`);
        parts.push(`<path d="${path}" stroke="${color}" stroke-width="${sel ? (d.lineWidth + 0.8).toFixed(1) : d.lineWidth}"${preview ? ' stroke-dasharray="4 3"' : dash}/>`);
        // 完成画线（面板关闭）后不再渲染命中区，已画好的线不可选中 / 拖动
        if (!preview && this.editable) parts.push(`<path class="hit" data-id="${esc(d.id)}" d="${path}"/>`);
      }
      let prevLabelY = -Infinity;
      for (const l of geo.labels) {
        // 智能撑压的相邻价位可能只差几个像素：标签按 12px 最小间距下移，避免叠字
        const ly = d.tool === 'support' ? Math.max(l.y, prevLabelY + 12) : l.y;
        prevLabelY = ly;
        parts.push(`<text x="${l.x.toFixed(1)}" y="${ly.toFixed(1)}"${l.muted ? ' opacity="0.65"' : ''} fill="var(--sw-text, #1F2329)" text-anchor="${d.tool === 'fib' ? 'end' : 'start'}">${esc(l.text)}</text>`);
      }
      if (sel && this.editable && !d.locked) {
        geo.handles.forEach((h, i) => parts.push(
          `<circle class="halo" cx="${h.x.toFixed(1)}" cy="${h.y.toFixed(1)}" r="10" fill="${d.color}" opacity="0.38" filter="url(#${this.glowId})" pointer-events="none"/>`,
          `<circle class="handle" data-id="${esc(d.id)}" data-idx="${i}" cx="${h.x.toFixed(1)}" cy="${h.y.toFixed(1)}" r="4.5"/>`,
        ));
      }
    };

    for (const d of this.drawings) {
      if (d.hidden) continue;
      const pts = d.anchors.map((a) => this.anchorPoint(a, m));
      // K 线切周期后按 tradeDate 找不到锚点时隐藏整条线，避免用旧下标错位绘制
      if (pts.some((p) => !p)) continue;
      drawOne(d, pts as DrawPoint[], false, d.anchors.map((a) => a.label));
    }
    if (this.tool && this.pending.length) {
      const pts = [...this.pending];
      if (this.hover) pts.push(this.hover);
      drawOne({ id: '__preview', tool: this.tool, anchors: [], color: '#1B5FBF', lineWidth: 1.4 }, pts, true);
    }
    this.svg.innerHTML = parts.join('');
  }
}
