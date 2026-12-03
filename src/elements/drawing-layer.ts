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
import { CANVAS_OVERLAY_ATTR } from '../core/dom-contract';
import type {
  Bar, ChartMode, Drawing, DrawingAnchor, DrawingPatch, DrawingState, DrawingTool, IntradayPoint,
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
.sc-drawing{position:absolute;inset:0;pointer-events:none;z-index:6;overflow:visible}
.sc-drawing .capture{position:absolute;display:none;pointer-events:none;cursor:crosshair}
.sc-drawing.active .capture{display:block;pointer-events:auto}
.sc-drawing svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.sc-drawing path{fill:none;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
.sc-drawing .halo{pointer-events:none}
.sc-drawing path.hit{stroke:transparent;stroke-width:12;pointer-events:stroke}
.sc-drawing:not(.active) path.hit{cursor:move}
.sc-drawing.active path.hit{pointer-events:none}
.sc-drawing circle.draw-arc{fill:none;pointer-events:none}
.sc-drawing circle.hit{stroke:transparent;stroke-width:12;fill:none;pointer-events:stroke}
.sc-drawing:not(.active) circle.hit{cursor:move}
.sc-drawing.active circle.hit{pointer-events:none}
.sc-drawing path.sel{stroke-width:2.6}
.sc-drawing text{font:10px/1 system-ui,-apple-system,"PingFang SC",sans-serif;pointer-events:none;user-select:none}
.sc-drawing circle.handle{fill:var(--sw-bg,#fff);stroke:var(--sw-link,#1B5FBF);stroke-width:2;pointer-events:auto;cursor:grab}
.sc-drawing circle.handle:hover{fill:var(--sw-link,#1B5FBF)}
.sc-drawing.muted svg{opacity:0;pointer-events:none}
.sc-drawing .tip{position:absolute;left:8px;bottom:6px;padding:3px 8px;border-radius:4px;background:color-mix(in srgb,var(--sw-panel,#F7F8FA) 92%,transparent);border:1px solid var(--sw-line,#ECEEF1);color:var(--sw-muted,#6B7280);font:11px/16px system-ui,sans-serif;pointer-events:none;white-space:nowrap}
.sc-drawing .draw-text-input{position:absolute;z-index:3;box-sizing:border-box;height:24px;padding:2px 9px;line-height:18px;border:1px solid var(--sw-link,#1B5FBF);border-radius:6px;background:color-mix(in srgb,var(--sw-bg,#fff) 92%,var(--sw-link,#1B5FBF) 8%);color:var(--sw-text,#1F2329);font:600 13px/1.5 system-ui,-apple-system,"PingFang SC",sans-serif;letter-spacing:.3px;outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--sw-link,#1B5FBF) 16%,transparent)}
.sc-drawing .draw-text-input::placeholder{color:var(--sw-muted,#9AA3AF);font-weight:400}
.sc-drawing text.draw-label{font:600 13px/1.5 system-ui,-apple-system,"PingFang SC",sans-serif;letter-spacing:.3px;user-select:none;paint-order:stroke;stroke:var(--sw-bg,#fff);stroke-width:2.6px;stroke-linejoin:round}
.sc-drawing rect.draw-label-bg{pointer-events:none}
`;

const COLORS = DRAWING_COLORS.map((c) => c.value);
const SVG_NS = 'http://www.w3.org/2000/svg';
/** 几何图形按降级方案：线本身不加光晕，只保留操作句柄的光晕（折线段端点叠加会形成毛边） */
const NO_LINE_GLOW_TOOLS: ReadonlySet<DrawingTool> = new Set(['circle', 'rect']);
/** 每个浮层实例一个裁剪区 id，避免同页多个 stock-chart 的 defs 互相覆盖 */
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
  /** 上次重绘时的布局签名，用于帧渲染完成后判断是否需补绘 */
  private layoutSignature = '';
  private readonly clipId = `sc-dclip-${++layerSeq}`;
  /** 上次写入的 SVG 内容：内容未变时不重建 DOM */
  private svgHTML = '';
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
  /** 文本工具的内联输入框与待提交草稿（editId 非空表示编辑已有文本） */
  private readonly textInput: HTMLInputElement;
  /** 文本宽度测量：按实际字形算，避免「字数×估算宽度」造成两端边距不一致 */
  private readonly measureCtx: CanvasRenderingContext2D | null;
  private textDraft: { x: number; y: number; id: string | null } | null = null;
  /** 同一文本 id 的两次点击（SVG 重建后浏览器 dblclick 可能不派发，按 id 自行判定） */
  private lastTextTap: { id: string; t: number } = { id: '', t: 0 };

  constructor(
    private readonly host: HTMLElement,
    private readonly getCtx: () => ChartContext | null,
    signal: AbortSignal,
  ) {
    const doc = host.ownerDocument;
    this.root = doc.createElement('div');
    this.root.className = 'sc-drawing';
    this.root.setAttribute(CANVAS_OVERLAY_ATTR, 'drawing');
    this.svg = doc.createElementNS(SVG_NS, 'svg');
    this.tip = doc.createElement('div');
    this.tip.className = 'tip';
    this.capture = doc.createElement('div');
    this.capture.className = 'capture';
    this.textInput = doc.createElement('input');
    this.textInput.type = 'text';
    this.textInput.className = 'draw-text-input';
    this.textInput.placeholder = '输入文字，回车确认';
    this.textInput.hidden = true;
    const measure = doc.createElement('canvas').getContext('2d');
    if (measure) measure.font = '600 13px system-ui, -apple-system, "PingFang SC", sans-serif';
    this.measureCtx = measure;
    this.root.append(this.svg, this.tip, this.capture, this.textInput);
    host.appendChild(this.root);

    this.root.addEventListener('pointerdown', (e) => this.onPointerDown(e), { signal });
    this.root.addEventListener('pointermove', (e) => this.onPointerMove(e), { signal });
    this.root.addEventListener('pointerup', (e) => this.onPointerUp(e), { signal });
    this.root.addEventListener('contextmenu', (e) => {
      if (this.pending.length || this.tool) { e.preventDefault(); this.cancel(); }
    }, { signal });
    doc.defaultView?.addEventListener('keydown', (e) => this.onKeyDown(e), { signal });
    // 取消激活只认「点击事件」：且必须既不在画线浮层上、也不在编辑控件（画线面板 / 浮动条）上。
    // 鼠标移动 / hover 到面板按钮一律不取消，避免用户去改颜色时状态丢失。
    doc.addEventListener('pointerdown', (e) => {
      // composedPath 是事件派发时的路径快照：beginText 会重绘 SVG 使原 target 脱离 DOM，
      // 用 root.contains(target) 会误判成「点外部」。路径快照不受后续 DOM 变动影响。
      const inDrawing = e.composedPath().includes(this.root);
      // 编辑文本时点击「输入框 + 画线浮层」之外才提交；点线 / 手柄属于画线交互，不能误关编辑
      if (this.textDraft && e.target !== this.textInput && !inDrawing) this.commitText();
      if (!this.selectedId || !this.editable) return;
      const target = e.target as Element | null;
      if (!target || inDrawing || target === this.textInput) return;
      const ui = doc.getElementById('draw-ui');
      if (ui && ui.contains(target)) return;
      this.select(null);
    }, { signal });
    this.textInput.addEventListener('input', () => this.fitTextInput(), { signal });
    this.textInput.addEventListener('keydown', (e) => {
      // 输入框内的按键不要冒泡到全局快捷键（否则 Enter 提交后又重新打开、退格会误删画线）
      if (e.key === 'Enter' || e.key === 'Escape') e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.commitText(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.cancelText(); }
    }, { signal });
    this.textInput.addEventListener('blur', () => this.commitText(), { signal });
    // 双击已有文本重新编辑
    this.root.addEventListener('dblclick', (e) => {
      const id = (e.target as Element).getAttribute?.('data-id');
      if (!id || !this.editable) return;
      const d = this.drawings.find((x) => x.id === id);
      const m = this.metrics();
      if (!d || d.tool !== 'text' || d.locked || !m) return;
      const at = this.anchorPoint(d.anchors[0], m);
      if (at) this.beginText(at, d.id, d.text ?? '');
    }, { signal });

    const relayout = (): void => { this.checkEnabled(); this.layout(); };
    // 画布渲染完成后 priceScale / pane rect 才稳定：签名变化说明上次重绘用了过渡态，补一次
    host.addEventListener(CHART_EVENTS.FRAME_RENDERED, () => {
      if (this.currentSignature() !== this.layoutSignature) { this.checkEnabled(); this.layout(); }
    }, { signal });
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
    if (this.textDraft) this.cancelText();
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
    if (!next && this.textDraft) this.cancelText();
    if (!next) { this.selectedId = null; this.drag = null; this.pending = []; this.hover = null; }
    this.emit();
    this.layout();
  }

  /** 改当前编辑中画线的颜色 / 线型 / 线宽 / 锁定；进入撤销栈 */
  updateSelected(patch: DrawingPatch): void {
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
      if (this.textDraft) this.cancelText();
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
  private pointToAnchor(x: number, y: number, m: Metrics, snap = this.snap): DrawingAnchor {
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
    if (snap) {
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
    const hasId = !!(e.target as Element)?.getAttribute?.('data-id');
    const inRect = pt.x >= m.rect.x && pt.x <= m.rect.x + m.rect.w
      && pt.y >= m.rect.y && pt.y <= m.rect.y + m.rect.h;
    // 绘图区外只允许点中已有句柄（可能已被拖出边界，仍要能点回来编辑）；
    // 其余外部点击视为取消选中，避免光晕一直留着。
    if (!inRect && !hasId) {
      if (!this.tool && this.editable) this.select(null);
      return;
    }
    if (e.button === 2) { this.cancel(); return; }

    if (this.tool) {
      e.preventDefault();
      e.stopPropagation();
      // 文本：点击后打开内联输入框，输入确认才生成画线
      if (this.tool === 'text') { this.beginText(pt); return; }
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
    // 文本二次点击即进入编辑；不依赖浏览器 dblclick（选中时 SVG 会重建、节点被替换）
    const now = Date.now();
    const doubleTap = drawing.tool === 'text' && this.lastTextTap.id === id && now - this.lastTextTap.t < 420;
    this.lastTextTap = drawing.tool === 'text' && !doubleTap ? { id, t: now } : { id: '', t: 0 };
    if (doubleTap) { this.editSelectedText(); return; }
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
    // 文本输入期间屏蔽全局快捷键（删除 / 撤销 / Enter 编辑等）
    if (e.target === this.textInput || !this.textInput.hidden) return;
    if (e.key === 'Escape') { this.cancel(); return; }
    if (e.key === 'Enter' && !this.tool && !this.textDraft && this.selected?.tool === 'text') {
      e.preventDefault(); this.editSelectedText(); return;
    }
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
    this.addDrawing(tool, anchors);
  }

  /** 统一提交：分配 id / 颜色 / 默认线宽，进撤销栈、按模式存储并保持选中 */
  private addDrawing(tool: DrawingTool, anchors: DrawingAnchor[], extra: Partial<Drawing> = {}): void {
    const drawing: Drawing = {
      id: `d${++this.seq}`, tool, anchors,
      color: COLORS[(this.seq - 1) % COLORS.length], lineWidth: DEFAULT_DRAWING_WIDTH,
      ...extra,
    };
    this.history.push(this.drawings);
    this.drawings.push(drawing);
    this.pending = [];
    this.hover = null;
    if (!this.continuous) this.setTool(null);
    // 画完保持激活，可直接改属性；只有「点击到画线 / 编辑控件之外」才取消（见 document pointerdown）
    this.selectedId = drawing.id;
    this.emit();
    this.layout();
  }

  // ---------------------------------------------------------------- 文本工具
  /** 编辑当前选中的文本：浮动条按钮 / Enter / 二次点击共用 */
  editSelectedText(): void {
    const d = this.selected;
    if (!d || d.tool !== 'text' || d.locked) return;
    const m = this.metrics();
    if (!m) return;
    const at = this.anchorPoint(d.anchors[0], m);
    if (at) this.beginText(at, d.id, d.text ?? '');
  }

  /** 按实际字形测量文字宽度（与 .draw-label 字体一致），兜底按中英文估算 */
  private labelWidth(value: string): number {
    // canvas 不计算 CSS letter-spacing(.3px/字)，补上后两端边距才严格相等
    if (this.measureCtx) return Math.ceil(this.measureCtx.measureText(value).width + value.length * 0.3);
    let units = 0;
    for (const ch of value) units += /[\u4e00-\u9fff]/.test(ch) ? 13 : 7.8;
    return Math.ceil(units);
  }

  /** 输入框与标签底板同宽：左右内边距各 10px，就地编辑视觉连续 */
  private fitTextInput(): void {
    const value = this.textInput.value || this.textInput.placeholder;
    const w = this.labelWidth(value) + 20;
    this.textInput.style.width = `${Math.max(96, Math.min(320, w))}px`;
  }

  private beginText(pt: DrawPoint, editId: string | null = null, initial = ''): void {
    this.textDraft = { x: pt.x, y: pt.y, id: editId };
    this.pending = [];
    this.hover = null;
    // 与标签底板同一位置（x / y-17），编辑时像标签「就地变为输入框」
    Object.assign(this.textInput.style, { left: `${pt.x}px`, top: `${pt.y - 17}px` });
    this.textInput.value = initial;
    this.fitTextInput();
    this.textInput.hidden = false;
    this.textInput.focus();
    // 不再全选：编辑已有文字时光标落在末尾，避免一输入就覆盖原文
    this.textInput.setSelectionRange(initial.length, initial.length);
    this.layout();   // 隐藏原标签 / 光晕 / 手柄，避免编辑态重影
  }

  private cancelText(): void {
    this.textDraft = null;
    this.textInput.hidden = true;
    this.textInput.value = '';
    this.layout();
  }

  private commitText(): void {
    const draft = this.textDraft;
    if (!draft) return;
    const value = this.textInput.value.trim();
    // 先清草稿再隐藏，避免 blur / setTool 递归提交
    this.textDraft = null;
    this.textInput.hidden = true;
    this.textInput.value = '';
    if (!value) { this.layout(); return; }
    if (draft.id) {
      const d = this.drawings.find((x) => x.id === draft.id);
      if (d && !d.locked) {
        this.history.push(this.drawings);
        d.text = value;
        this.selectedId = d.id;
        this.emit();
        this.layout();
      }
      return;
    }
    const m = this.metrics();
    if (!m) return;
    // 文本落点不吸附价格，避免文字跳到某个 OHLC / 分时价位
    const anchor = this.pointToAnchor(draft.x, draft.y, m, false);
    this.addDrawing('text', [anchor], { text: value });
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
    // 拖圆心是整体平移（半径端点同量位移，半径不变）；拖圆周点才是改半径
    const circleCenter = d.tool === 'circle' && drag.anchorIndex === 0;
    d.anchors = drag.anchors.map((a, i) => {
      // 拖单个锚点：直接落到指针所在分钟 / K 线（仍走吸附），保留智能撑压标签
      if (!circleCenter && drag.anchorIndex === i) return { ...this.pointToAnchor(pt.x, pt.y, m), label: a.label };
      if (!circleCenter && drag.anchorIndex != null) return { ...a };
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
  /** 影响画线像素位置的全部状态，用于判断是否需要按稳定布局补绘 */
  private currentSignature(): string {
    const m = this.metrics();
    if (!m) return '';
    return [m.mode, m.r.x, m.r.y, m.r.w, m.r.h, m.lo, m.hi,
      m.ctx.viewport.start, m.ctx.viewport.end, m.ctx.visibleCount()].join('|');
  }

  private layout(): void {
    this.layoutSignature = this.currentSignature();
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
      this.svgHTML = '';   // 与内容签名同步，否则恢复时会漏绘
      this.capture.style.display = 'none';
      return;
    }
    // 指针捕获区只覆盖主图绘图区：右侧盘口、副图信息栏在画线时仍可交互
    this.capture.style.display = '';   // 清除早期无数据时的 inline display:none
    Object.assign(this.capture.style, {
      left: `${m.rect.x}px`, top: `${m.rect.y}px`,
      width: `${m.rect.w}px`, height: `${m.rect.h}px`,
    });

    // 光晕不用高斯模糊滤镜：纯描边不依赖元素包围盒，水平 / 垂直 / 黄金分割线同样有效
    const parts: string[] = [];       // 线层：统一裁剪到绘图区
    const handleParts: string[] = []; // 句柄层：不裁剪，越界后仍可见可拖动
    const esc = (v: string): string => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] || c);
    const priceAtY = (y: number): number => m.priceFor(y);

    const drawOne = (d: Drawing, pts: DrawPoint[], preview = false, levelLabels?: readonly (string | undefined)[]): void => {
      const geo = drawingGeometry(d.tool, pts, m.rect, priceAtY, levelLabels);
      const sel = !preview && this.editable && this.selected?.id === d.id;
      const color = preview ? 'var(--sw-link, #1B5FBF)' : d.color;
      // 圆的半径虚线：仅选中 / 预览态显示，不参与命中与光晕
      if ((sel || preview) && geo.guides) {
        for (const g of geo.guides) parts.push(
          `<path class="guide" d="M${g.a.x.toFixed(1)} ${g.a.y.toFixed(1)}L${g.b.x.toFixed(1)} ${g.b.y.toFixed(1)}" stroke="${color}" stroke-width="1" opacity="0.72" stroke-dasharray="3 3" pointer-events="none"/>`,
        );
      }
      // 圆形：几何层给出原生 arc（平滑曲线 + 已钳制在绘图区内），直接画 <circle>，
      // 不再用折线近似；圆形 / 矩形按降级方案不加线光晕，只保留操作句柄的光晕。
      if (geo.arc) {
        const { c, r } = geo.arc;
        const adash = d.dash === 'dashed' ? ' stroke-dasharray="7 4"'
          : d.dash === 'dotted' ? ' stroke-dasharray="2 3"' : '';
        parts.push(`<circle class="draw-arc" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${r.toFixed(1)}" stroke="${color}" stroke-width="${sel ? (d.lineWidth + 0.8).toFixed(1) : d.lineWidth}"${preview ? ' stroke-dasharray="4 3"' : adash}/>`);
        if (!preview && this.editable) parts.push(`<circle class="hit" data-id="${esc(d.id)}" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${r.toFixed(1)}" fill="none"/>`);
      }
      for (const seg of geo.segments) {
        // 单线线型优先；通道 / 黄金分割的辅助虚线仍保留默认样式
        const dash = d.dash === 'dashed' ? ' stroke-dasharray="7 4"'
          : d.dash === 'dotted' ? ' stroke-dasharray="2 3"'
            : seg.kind === 'dashed' ? ' stroke-dasharray="5 4"' : '';
        const path = `M${seg.a.x.toFixed(1)} ${seg.a.y.toFixed(1)}L${seg.b.x.toFixed(1)} ${seg.b.y.toFixed(1)}`;
        // 选中态高亮：只有当前编辑中的画线带光晕，用来区分别的线；
        // 取消选中 / 完成画线后 sel=false，恢复到普通线宽与无光晕状态。
        // 所有工具（含多段的箭头 / 通道 / 黄金分割 / 智能撑压）逐段应用，几何图形除外。
        if (sel && !NO_LINE_GLOW_TOOLS.has(d.tool)) parts.push(
          // 双层「更宽 + 带透明度」的同色背景描边，形成柔和外围光晕（非高斯模糊）
          `<path class="halo" d="${path}" stroke="${color}" stroke-width="${(d.lineWidth + 9).toFixed(1)}" opacity="0.10"${dash}/>`,
          `<path class="halo" d="${path}" stroke="${color}" stroke-width="${(d.lineWidth + 4.5).toFixed(1)}" opacity="0.24"${dash}/>`,
        );
        parts.push(`<path d="${path}" stroke="${color}" stroke-width="${sel ? (d.lineWidth + 0.8).toFixed(1) : d.lineWidth}"${preview ? ' stroke-dasharray="4 3"' : dash}/>`);
        // 完成画线（面板关闭）后不再渲染命中区，已画好的线不可选中 / 拖动
        if (!preview && this.editable) parts.push(`<path class="hit" data-id="${esc(d.id)}" d="${path}"/>`);
      }
      // 文本工具：无线段，按锚点渲染可点选的 <text>；选中时用两层半透明背景做光晕
      if (d.tool === 'text' && pts[0]) {
        const t = pts[0];
        const label = d.text ?? '';
        // 底板宽度 = 实测文字宽 + 左右各 10px，长文本两端边距始终相等
        const w = Math.max(36, this.labelWidth(label) + 20);
        // 常驻淡色圆角底板 + 细边框，文字压在 K 线 / 分时线上也清晰
        parts.push(`<rect class="draw-label-bg" x="${t.x.toFixed(1)}" y="${(t.y - 17).toFixed(1)}" width="${w.toFixed(1)}" height="24" rx="6" fill="${color}" opacity="${sel ? '0.20' : '0.12'}" stroke="${color}" stroke-opacity="0.38" stroke-width="1"/>`);
        // 选中光晕对称外扩，左缘为操作点留位
        if (sel) parts.push(
          `<rect class="halo" x="${(t.x - 4).toFixed(1)}" y="${(t.y - 21).toFixed(1)}" width="${(w + 8).toFixed(1)}" height="32" rx="9" fill="${color}" opacity="0.10" pointer-events="none"/>`,
          `<rect class="halo" x="${(t.x - 2).toFixed(1)}" y="${(t.y - 19).toFixed(1)}" width="${(w + 4).toFixed(1)}" height="28" rx="7" fill="${color}" opacity="0.24" pointer-events="none"/>`,
        );
        parts.push(`<text class="draw-label" data-id="${esc(d.id)}" x="${(t.x + 10).toFixed(1)}" y="${t.y.toFixed(1)}" fill="${color}" style="pointer-events:${this.editable ? 'auto' : 'none'};cursor:move">${esc(label)}</text>`);
      }
      let prevLabelY = -Infinity;
      for (const l of geo.labels) {
        // 智能撑压的相邻价位可能只差几个像素：标签按 12px 最小间距下移，避免叠字
        const ly = d.tool === 'support' ? Math.max(l.y, prevLabelY + 12) : l.y;
        prevLabelY = ly;
        parts.push(`<text x="${l.x.toFixed(1)}" y="${ly.toFixed(1)}"${l.muted ? ' opacity="0.65"' : ''} fill="var(--sw-text, #1F2329)" text-anchor="${d.tool === 'fib' ? 'end' : 'start'}">${esc(l.text)}</text>`);
      }
      if (sel && this.editable && !d.locked) {
        geo.handles.forEach((h, i) => {
          // 圆：半径被绘图区钳制后，圆周手柄跟到钳制后的圆周上（与半径虚线终点重合）
          const p = h;
          // 文本：操作点移到底板左侧外（x-10）并与底板垂直中心对齐，不遮挡文字
          const hx = d.tool === 'text' ? p.x - 10 : p.x;
          const hy = d.tool === 'text' ? p.y - 5 : p.y;
          handleParts.push(
            `<circle class="halo" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="12" fill="${d.color}" opacity="0.10" pointer-events="none"/>`,
            `<circle class="halo" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="8" fill="${d.color}" opacity="0.24" pointer-events="none"/>`,
            `<circle class="handle" data-id="${esc(d.id)}" data-idx="${i}" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="4.5"/>`,
          );
          // 圆心用实心点区分于圆周半径手柄
          if (d.tool === 'circle' && i === 0) handleParts.push(
            `<circle class="center" cx="${h.x.toFixed(1)}" cy="${h.y.toFixed(1)}" r="2.6" fill="${d.color}" pointer-events="none"/>`,
          );
        });
      }
    };

    for (const d of this.drawings) {
      if (d.hidden) continue;
      // 编辑中的文本由内联输入框承接，隐藏原标签 / 光晕 / 手柄，避免重影
      if (this.textDraft?.id === d.id) continue;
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
    // 所有画线（含圆弧 / 矩形 / 文本 / 光晕 / 命中区）统一裁剪到绘图区，超出部分不显示；
    // 句柄层放在裁剪组之外，锚点被拖出边界后仍能看到并点回来编辑。
    const clip = `<defs><clipPath id="${this.clipId}"><rect x="${m.rect.x.toFixed(1)}" y="${m.rect.y.toFixed(1)}" width="${m.rect.w.toFixed(1)}" height="${m.rect.h.toFixed(1)}"/></clipPath></defs>`;
    const html = `${clip}<g clip-path="url(#${this.clipId})">${parts.join('')}</g>${handleParts.join('')}`;
    if (html !== this.svgHTML) { this.svg.innerHTML = html; this.svgHTML = html; }
  }
}
