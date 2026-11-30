/**
 * K 线区间统计选区（<stock-chart> 内部的 DOM 浮层）：在主图上框选连续若干根 K 线，
 * 两侧手柄拖动调整起止，顶部显示起止日期与「N 周期」，左上角关闭按钮退出；选区变化时派发
 * range-change（detail.range 为 null 表示退出），携带区间统计结果（algorithms/range-stats）。
 *
 * 选区主体不拦截指针（pointer-events: none），选区内仍可悬停十字线、拖动平移与滚轮缩放；
 * 只有手柄与关闭按钮可交互。视口 / 布局变化时按 K 线下标重新定位，移出可视区时隐藏但保留选区；
 * 切换周期、切到分时或重新加载数据时退出（下标不再对应同一组 K 线）。
 */
import type { ChartContext } from '../core/chart-context';
import type { Bar, RangeSelectionDetail } from '../types';
import { CHART_EVENTS, emitEvent } from '../events';
import { computeRangeStats } from '../algorithms/range-stats';
import { bigNetPerBar } from '../core/subplot-indicators';

export type { RangeSelectionDetail };

/** 无定位时，从当日最新 K 线向前推的周期数 */
export const DEFAULT_RANGE_BARS = 5;

export const RANGE_CSS = `
.sc-range{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden}
.sc-range[hidden]{display:none}
.sc-range .band{position:absolute;box-sizing:border-box;background:color-mix(in srgb,var(--sw-link,#1B5FBF) 10%,transparent);border-left:1px solid color-mix(in srgb,var(--sw-link,#1B5FBF) 65%,transparent);border-right:1px solid color-mix(in srgb,var(--sw-link,#1B5FBF) 65%,transparent)}
.sc-range .band.cut-l{border-left-style:dashed}.sc-range .band.cut-r{border-right-style:dashed}
.sc-range .handle{position:absolute;width:12px;height:30px;margin-left:-6px;box-sizing:border-box;border-radius:4px;background:var(--sw-link,#1B5FBF);box-shadow:0 1px 3px rgba(0,0,0,.25);cursor:ew-resize;pointer-events:auto;touch-action:none;display:flex;align-items:center;justify-content:center}
.sc-range .handle::before{content:"";width:0;height:0;border-top:4px solid transparent;border-bottom:4px solid transparent}
.sc-range .handle.l::before{border-right:5px solid #fff}.sc-range .handle.r::before{border-left:5px solid #fff}
.sc-range .handle:hover,.sc-range .handle.drag{filter:brightness(1.12)}
.sc-range .pill{position:absolute;height:16px;padding:0 6px;box-sizing:border-box;border:1px solid color-mix(in srgb,var(--sw-link,#1B5FBF) 55%,transparent);border-radius:3px;background:var(--sw-bg,#fff);color:var(--sw-link,#1B5FBF);font:500 10px/14px system-ui,-apple-system,"PingFang SC",sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap}
.sc-range .count{position:absolute;height:16px;font:10px/16px system-ui,-apple-system,"PingFang SC",sans-serif;color:var(--sw-muted,#6B7280);white-space:nowrap;transform:translateX(-50%)}
.sc-range .close{position:absolute;width:16px;height:16px;padding:0;border:0;border-radius:3px;background:color-mix(in srgb,var(--sw-up,#E24B4A) 16%,var(--sw-bg,#fff));color:var(--sw-up,#E24B4A);font:12px/16px system-ui,sans-serif;cursor:pointer;pointer-events:auto}
.sc-range .close:hover{background:var(--sw-up,#E24B4A);color:#fff}
`;

const barLabel = (b: Bar & { label?: string }): string => (b.label ?? b.tradeDate ?? '').replace(/-/g, '/');

export class RangeSelectionLayer {
  private readonly root: HTMLDivElement;
  private readonly band: HTMLDivElement;
  private readonly handleL: HTMLDivElement;
  private readonly handleR: HTMLDivElement;
  private readonly pillL: HTMLDivElement;
  private readonly pillR: HTMLDivElement;
  private readonly count: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private range: { start: number; end: number } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly getCtx: () => ChartContext | null | undefined,
    signal: AbortSignal,
  ) {
    const doc = host.ownerDocument;
    const div = (cls: string): HTMLDivElement => {
      const d = doc.createElement('div');
      d.className = cls;
      return d;
    };
    this.root = div('sc-range');
    this.root.hidden = true;
    this.band = div('band');
    this.handleL = div('handle l');
    this.handleR = div('handle r');
    this.handleL.title = '拖动调整区间起点';
    this.handleR.title = '拖动调整区间终点';
    this.pillL = div('pill');
    this.pillR = div('pill');
    this.count = div('count');
    this.closeBtn = doc.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'close';
    this.closeBtn.textContent = '×';
    this.closeBtn.title = '关闭区间统计（Esc）';
    this.root.append(this.band, this.pillL, this.count, this.pillR, this.closeBtn, this.handleL, this.handleR);
    host.appendChild(this.root);

    this.closeBtn.addEventListener('click', () => this.set(null), { signal });
    this.bindHandle(this.handleL, 'start', signal);
    this.bindHandle(this.handleR, 'end', signal);
    const relayout = (): void => {
      const ctx = this.getCtx();
      if (this.range && ctx?.mode !== 'candle') this.set(null);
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

  /** 当前选区与统计；未选时为 null */
  get(): RangeSelectionDetail | null {
    const ctx = this.getCtx();
    if (!this.range || !ctx) return null;
    const bars = ctx.getBars() as Array<Bar & { label?: string }>;
    // 大单净额与副图「大单净额」同一口径、同一缓存（每根 K 线的净额，没有逐笔的交易日为 null）
    const net = bigNetPerBar(ctx);
    const stats = computeRangeStats(bars, this.range.start, this.range.end, {
      floatShares: ctx.dataset?.manifest?.floatShares, bigNet: net,
    });
    if (!stats) return null;
    return {
      start: stats.start, end: stats.end,
      startLabel: barLabel(bars[stats.start]), endLabel: barLabel(bars[stats.end]), stats,
    };
  }

  /** 设置选区（K 线下标，含两端）；传 null 退出。仅 K 线模式可用 */
  set(range: { start: number; end: number } | null): void {
    const ctx = this.getCtx();
    const n = ctx?.getBars().length ?? 0;
    const next = range && ctx?.mode === 'candle' && n
      ? {
        start: Math.max(0, Math.min(n - 1, Math.round(Math.min(range.start, range.end)))),
        end: Math.max(0, Math.min(n - 1, Math.round(Math.max(range.start, range.end)))),
      }
      : null;
    const same = (!next && !this.range)
      || (next && this.range && next.start === this.range.start && next.end === this.range.end);
    this.range = next;
    this.layout();
    if (!same) emitEvent(this.host, CHART_EVENTS.RANGE_CHANGE, { range: this.get() });
  }

  /** 默认选区：终点恒为当日最新 K 线；无定位向前推 count 个周期，有定位则从定位柱统计到当日 */
  startDefault(count = DEFAULT_RANGE_BARS): void {
    const ctx = this.getCtx();
    if (!ctx || ctx.mode !== 'candle') return;
    const end = ctx.getSeries().length - 1;
    const pinned = ctx.pinnedCandle;
    const start = pinned != null
      ? Math.min(Math.max(0, pinned), end)
      : Math.max(0, end - count + 1);
    this.set({ start, end });
  }

  destroy(): void {
    this.root.remove();
  }

  /** 按当前视口把下标换算成像素并摆放选区、手柄与标签 */
  private layout(): void {
    const ctx = this.getCtx();
    const r = ctx?.mainRect();
    if (!this.range || !ctx || !r || ctx.mode !== 'candle') { this.root.hidden = true; return; }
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
    this.band.classList.toggle('cut-l', rawL < pr.x);
    this.band.classList.toggle('cut-r', rawR > pr.x + pr.w);
    const midY = top + height / 2 - 15;
    this.handleL.style.left = `${rawL}px`;
    this.handleL.style.top = `${midY}px`;
    this.handleR.style.left = `${rawR}px`;
    this.handleR.style.top = `${midY}px`;
    // 顶部标签：起止日期贴两侧边缘，周期居中；放不下时周期隐藏，日期标签夹在绘图区内
    const d = this.get();
    this.pillL.textContent = d?.startLabel ?? '';
    this.pillR.textContent = d?.endLabel ?? '';
    this.count.textContent = d ? `${d.stats.periods}周期` : '';
    const wL = this.pillL.offsetWidth || 72, wR = this.pillR.offsetWidth || 72;
    const pillTop = top + 2;
    const xL = Math.max(pr.x, Math.min(left, pr.x + pr.w - wL - wR - 4));
    const xR = Math.min(pr.x + pr.w - wR, Math.max(right - wR, xL + wL + 4));
    Object.assign(this.pillL.style, { left: `${xL}px`, top: `${pillTop}px` });
    Object.assign(this.pillR.style, { left: `${xR}px`, top: `${pillTop}px` });
    // 周期标签：两日期之间放得下就与日期同一行，否则放到第二行居中（选区过窄时隐藏，页头仍有「周期」）
    const inline = xR - (xL + wL) >= 44;
    this.count.hidden = !inline && right - left < 72;
    Object.assign(this.count.style, inline
      ? { left: `${(xL + wL + xR) / 2}px`, top: `${pillTop}px` }
      : { left: `${(left + right) / 2 + 8}px`, top: `${pillTop + 20}px` });
    Object.assign(this.closeBtn.style, { left: `${left + 4}px`, top: `${pillTop + 20}px` });
  }

  /** 手柄拖动：按指针位置换算 K 线下标（可视区内钳制），起点不越过终点、终点不越过起点 */
  private bindHandle(handle: HTMLDivElement, edge: 'start' | 'end', signal: AbortSignal): void {
    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      try { handle.setPointerCapture?.(e.pointerId); } catch { /* 合成事件 / 指针已释放：无捕获也能拖动 */ }
      handle.classList.add('drag');
      const move = (ev: PointerEvent): void => {
        const ctx = this.getCtx();
        const r = ctx?.mainRect();
        if (!ctx || !r || !this.range) return;
        const pr = ctx.plotRect(r);
        const x = ev.clientX - this.host.getBoundingClientRect().left;
        const i = ctx.viewport.start + Math.floor(((x - pr.x) / pr.w) * ctx.visibleCount());
        const idx = Math.max(ctx.viewport.start, Math.min(ctx.viewport.end - 1, i));
        if (edge === 'start') this.set({ start: Math.min(idx, this.range.end), end: this.range.end });
        else this.set({ start: this.range.start, end: Math.max(idx, this.range.start) });
      };
      const up = (): void => {
        handle.classList.remove('drag');
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    }, { signal });
  }
}
