/**
 * 分时区间选区（<stock-chart> 内部 DOM 浮层）：在分时图上框出一段分钟区间，
 * 两侧手柄拖动调整起止，派发 intraday-range-change 携带区间与统计结果。
 *
 * 与 K 线的 RangeSelectionLayer 完全独立（互不干扰）：本组件只在分时模式生效，
 * 切到 K 线 / 换数据 / 换周期自动关闭；关闭后由 workspace 恢复右侧栏的盘口与明细。
 */
import { CANVAS_OVERLAY_ATTR } from '../core/dom-contract';
import type { ChartContext } from '../core/chart-context';
import { CHART_EVENTS, emitEvent } from '../events';
import { computeIntradayRangeStats } from '../algorithms/intraday-range-stats';
import type { IntradayPoint } from '../types';
import { rangeVisualCSS } from './range-visual';

/** 分时选区：与 K 线选区完全同源的红色视觉规范 */
export const INTRADAY_RANGE_CSS = rangeVisualCSS('sc-irange');

type Range = { start: number; end: number };

/** 默认选区跨度：最新 1 小时 = 60 个交易分钟（单日分时每点 1 分钟，含末点共 61 点） */
export const INTRADAY_DEFAULT_RANGE_MINUTES = 60;

export class IntradayRangeLayer {
  private readonly root: HTMLDivElement;
  private readonly band: HTMLDivElement;
  private readonly handleL: HTMLDivElement;
  private readonly handleR: HTMLDivElement;
  private readonly pillL: HTMLDivElement;
  private readonly pillR: HTMLDivElement;
  private readonly count: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private range: Range | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly getCtx: () => ChartContext | null | undefined,
    signal: AbortSignal,
  ) {
    const doc = host.ownerDocument;
    const div = (cls: string): HTMLDivElement => {
      const d = doc.createElement('div'); d.className = cls; return d;
    };
    this.root = div('sc-irange'); this.root.hidden = true;
    this.root.setAttribute(CANVAS_OVERLAY_ATTR, 'intraday-range');   // 整体界面导出时按坐标贴回画布上层
    this.band = div('band');
    this.handleL = div('handle l'); this.handleR = div('handle r');
    this.handleL.title = '拖动调整区间起点'; this.handleR.title = '拖动调整区间终点';
    this.pillL = div('pill'); this.pillR = div('pill'); this.count = div('count');
    this.closeBtn = doc.createElement('button');
    this.closeBtn.type = 'button'; this.closeBtn.className = 'close';
    this.closeBtn.textContent = '×'; this.closeBtn.title = '关闭分时区间统计（Esc）';
    this.root.append(this.band, this.pillL, this.count, this.pillR, this.closeBtn, this.handleL, this.handleR);
    host.appendChild(this.root);

    this.closeBtn.addEventListener('click', () => this.set(null), { signal });
    this.bindHandle(this.handleL, 'start', signal);
    this.bindHandle(this.handleR, 'end', signal);
    const relayout = (): void => {
      const ctx = this.getCtx();
      if (this.range && ctx?.mode !== 'intraday') this.set(null);
      else this.layout();
    };
    host.addEventListener(CHART_EVENTS.VIEWPORT_CHANGE, relayout, { signal });
    host.addEventListener(CHART_EVENTS.LAYOUT_CHANGE, relayout, { signal });
    host.addEventListener(CHART_EVENTS.PERIOD_CHANGE, () => this.set(null), { signal });
    host.addEventListener(CHART_EVENTS.DATA_LOADED, () => this.set(null), { signal });
    doc.defaultView?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.range) this.set(null);
    }, { signal });
  }

  get(): Range | null { return this.range ? { ...this.range } : null; }

  /** 默认整段分时（开盘到最新一点），两侧仍可拖动收窄 */
  /** 默认统计最新 1 小时：末点向前 60 个交易分钟；数据不足时退化为全部可用点。
   * 单日分时按 session 收盘时刻裁剪（缺省 15:00），尾盘 1 小时天然不跨午休。 */
  startDefault(): void {
    const ctx = this.getCtx();
    if (!ctx || ctx.mode !== 'intraday') return;
    const n = ctx.getSeries().length;
    if (!n) return;
    // 右端锚定可视区最右侧的一个分时点位；左端优先取界面上可见的分时定位点，
    // 否则按默认 1 小时向左，且不越过可视区左边界
    const vp = ctx.viewport;
    const end = Math.max(vp.start, Math.min(n - 1, vp.end - 1));
    const pin = ctx.pinnedCandle;
    const visiblePin = pin != null && pin >= vp.start && pin < vp.end;
    const start = visiblePin
      ? Math.max(vp.start, Math.min(pin, end))
      : Math.max(vp.start, end - INTRADAY_DEFAULT_RANGE_MINUTES);
    this.set({ start, end });
  }

  set(range: Range | null): void {
    const ctx = this.getCtx();
    const n = ctx?.getSeries().length ?? 0;
    const next = range && n
      ? {
        start: Math.max(0, Math.min(n - 1, Math.round(Math.min(range.start, range.end)))),
        end: Math.max(0, Math.min(n - 1, Math.round(Math.max(range.start, range.end)))),
      }
      : null;
    const same = next && this.range
      ? next.start === this.range.start && next.end === this.range.end
      : next === this.range;
    if (same) { this.layout(); return; }
    this.range = next;
    emitEvent(this.host, CHART_EVENTS.INTRADAY_RANGE_CHANGE, {
      range: next, stats: next ? this.computeStats(next) : null,
    });
    this.layout();
  }

  private computeStats(r: Range) {
    const ctx = this.getCtx();
    if (!ctx) return null;
    const pts = ctx.getSeries() as IntradayPoint[];
    const ds = ctx.dataset;
    return computeIntradayRangeStats(pts, r.start, r.end, {
      manifest: ds?.manifest ?? null,
      trades: ds?.trades ?? null,
    });
  }

  private indexAtX(x: number): number | null {
    const ctx = this.getCtx();
    const r = ctx?.mainRect();
    if (!ctx || !r) return null;
    const pr = ctx.plotRect(r);
    if (x < pr.x || x > pr.x + pr.w) return null;
    const i = ctx.viewport.start + Math.floor(((x - pr.x) / pr.w) * ctx.visibleCount());
    return Math.max(ctx.viewport.start, Math.min(ctx.viewport.end - 1, i));
  }

  private bindHandle(handle: HTMLDivElement, edge: 'start' | 'end', signal: AbortSignal): void {
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.range) return;
      e.preventDefault(); e.stopPropagation();
      const doc = this.host.ownerDocument;
      const move = (ev: PointerEvent): void => {
        const x = ev.clientX - this.host.getBoundingClientRect().left;
        const i = this.indexAtX(x);
        if (i == null || !this.range) return;
        const next = edge === 'start'
          ? { start: Math.min(i, this.range.end), end: this.range.end }
          : { start: this.range.start, end: Math.max(i, this.range.start) };
        // 拖动中不派发完整统计（避免每帧重算），仅更新视觉；松手时统一提交
        this.range = next; this.layout();
      };
      const up = (): void => {
        doc.removeEventListener('pointermove', move);
        doc.removeEventListener('pointerup', up);
        if (this.range) emitEvent(this.host, CHART_EVENTS.INTRADAY_RANGE_CHANGE, {
          range: { ...this.range }, stats: this.computeStats(this.range),
        });
      };
      doc.addEventListener('pointermove', move, { signal });
      doc.addEventListener('pointerup', up, { signal });
    }, { signal });
  }

  private layout(): void {
    const ctx = this.getCtx();
    const r = ctx?.mainRect();
    if (!this.range || !ctx || !r || ctx.mode !== 'intraday') { this.root.hidden = true; return; }
    const pts = ctx.getSeries() as IntradayPoint[];
    const pr = ctx.plotRect(r);
    const barW = pr.w / Math.max(1, ctx.visibleCount());
    const rawL = ctx.xForIndex(this.range.start, r) - barW / 2;
    const rawR = ctx.xForIndex(this.range.end, r) + barW / 2;
    const left = Math.max(pr.x, rawL), right = Math.min(pr.x + pr.w, rawR);
    this.root.hidden = false;
    const visible = right > left;
    for (const node of [this.band, this.pillL, this.pillR, this.count, this.closeBtn]) node.hidden = !visible;
    this.handleL.hidden = !visible || rawL < pr.x;
    this.handleR.hidden = !visible || rawR > pr.x + pr.w;
    if (!visible) return;
    const top = r.y, height = r.h;
    Object.assign(this.band.style, { left: `${left}px`, width: `${right - left}px`, top: `${top}px`, height: `${height}px` });
    const midY = top + height / 2 - 15;
    this.handleL.style.left = `${rawL}px`; this.handleL.style.top = `${midY}px`;
    this.handleR.style.left = `${rawR}px`; this.handleR.style.top = `${midY}px`;
    this.pillL.textContent = pts[this.range.start]?.time ?? '';
    this.pillR.textContent = pts[this.range.end]?.time ?? '';
    this.count.textContent = `${this.range.end - this.range.start + 1} 分钟`;
    const wL = this.pillL.offsetWidth || 44, wR = this.pillR.offsetWidth || 44;
    const pillTop = top + 2;
    this.pillL.style.left = `${Math.max(pr.x, Math.min(left, pr.x + pr.w - wL - 8))}px`;
    this.pillL.style.top = `${pillTop}px`;
    this.pillR.style.left = `${Math.max(pr.x, Math.min(right - wR, pr.x + pr.w - wR))}px`;
    this.pillR.style.top = `${pillTop}px`;
    this.count.style.left = `${(left + right) / 2}px`;
    this.count.style.top = `${pillTop + 20}px`;
    this.closeBtn.style.left = `${Math.max(pr.x + 2, right - 20)}px`;
    this.closeBtn.style.top = `${pillTop + 20}px`;
  }

  destroy(): void { this.root.remove(); }
}

