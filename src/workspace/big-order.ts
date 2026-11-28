/**
 * 大单透视视图（覆盖视图「大单透视」tab）：左侧大单列表 + 右侧统计条 / 分时大单图 / 区间滑块。
 *
 * 数据：当日取 dataset.trades / intraday；历史日取 historicalIntraday[date] 经
 * deriveHistoricalDayView 现场生成（授权注入数据原样使用）。大单聚合与统计全部来自算法层
 * big-orders.ts（aggregateOrders / selectBigOrders / summarizeBigOrders），本文件只做呈现与交互。
 *
 * 状态分两类：
 * - 可复现的视图配置（日期 / 门槛 / 方向 / 量额）走 WorkspaceConfig，经 patchConfig 单向写回；
 * - 瞬时交互（区间开关、区间起止、选中时刻）是本视图的局部状态，切换日期时复位。
 */
import type { WorkspaceContext } from './types';
import type { IntradayPoint, TradeTick } from '../types';
import { deriveHistoricalDayView } from '../algorithms/historical-intraday';
import {
  aggregateOrders, selectBigOrders, summarizeBigOrders, BIG_ORDER_LEVELS, autoBigOrderMin, orderInRange, bigOrderNetByMinute, proportionalRadius,
} from '../algorithms/big-orders';
import type { BigOrder, BigOrderSummary } from '../algorithms/big-orders';
import { assignTradeOrderNos } from '../algorithms/trade-order-runs';
import { createDateNav } from './date-nav';
import type { DateNav } from './date-nav';

interface DayData {
  date: string;
  points: IntradayPoint[];
  trades: TradeTick[];
  preClose: number;
  orders: BigOrder[];
  /** HH:MM → 分时点下标 */
  index: Map<string, number>;
}

interface BoState {
  abort: AbortController | null;
  ro: ResizeObserver | null;
  host: HTMLElement | null;
  shellOf: unknown;           // 已建壳对应的数据集引用（数据替换后重建）
  day: DayData | null;
  dayKey: string;
  rangeOn: boolean;
  range: [number, number];
  cursor: number | null;
  scopeKey: string;
  nav: DateNav | null;
  count: HTMLElement | null;
  raf: number | null;
  /** 鼠标悬停吸附到的分时下标（仅展示，不改变选中） */
  hover: number | null;
  hoverRaf: number | null;
  /** 最近一次绘制的几何（悬停层复用，避免整图重绘） */
  geo: ChartGeo | null;
  /** 可吸附 / 可选中的分时下标：该点大单净额不为 0（升序） */
  snap: number[];
}

interface ChartGeo {
  W: number; H: number; plotW: number; top: number; priceH: number;
  volTop: number; volH: number; n: number; pre: number; dev: number;
  avg: number[];
  /** 各可选中点的绘制半径（悬停圆环据此放大） */
  radius: Map<number, number>;
}

/** 大单点半径区间（px）：按当前单位下大单净额绝对值在当日的区间比例取值 */
const DOT_R_MIN = 2.5;
const DOT_R_MAX = 8;


const states = new WeakMap<HTMLElement, BoState>();
const stateOf = (ctx: WorkspaceContext): BoState => {
  let s = states.get(ctx.root);
  if (!s) {
    s = {
      abort: null, ro: null, host: null, shellOf: null, day: null, dayKey: '',
      rangeOn: false, range: [0, 0], cursor: null, scopeKey: '', nav: null, count: null, raf: null,
      hover: null, hoverRaf: null, geo: null, snap: [],
    };
    states.set(ctx.root, s);
  }
  return s;
};

/** 图表绘图区左右留白（价格 / 涨跌幅刻度），滑块轨道与之对齐 */
const PAD_L = 50;
const PAD_R = 54;

/** 金额：≥1 亿「x.xx亿」、≥1000 万取整「万」、≥1 万一位小数「万」 */
export function fmtWan(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= 1e8) return `${sign}${(a / 1e8).toFixed(2)}亿`;
  if (a >= 1e7) return `${sign}${Math.round(a / 1e4)}万`;
  if (a >= 1e4) return `${sign}${(a / 1e4).toFixed(1)}万`;
  return `${sign}${Math.round(a)}`;
}
const lots = (v: number): string => Math.round(v / 100).toLocaleString('zh-CN');
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** 可查看的交易日：当日 + 历史分时索引（升序、去重） */
export function bigOrderDates(ctx: WorkspaceContext): string[] {
  const ds = ctx.data();
  if (!ds) return [];
  const set = new Set<string>(Object.keys(ds.historicalIntraday ?? {}));
  set.add(ds.manifest.tradeDate);
  return [...set].sort();
}

/** 当前查看日期：配置日期在可选范围内则用之，否则回退当日 */
export function bigOrderDate(ctx: WorkspaceContext): string {
  const ds = ctx.data();
  const want = ctx.config().bigOrderDate;
  return want && bigOrderDates(ctx).includes(want) ? want : (ds?.manifest.tradeDate ?? '');
}

function loadDay(ctx: WorkspaceContext, date: string): DayData | null {
  const ds = ctx.data();
  if (!ds) return null;
  const regular = (pts: readonly IntradayPoint[]): IntradayPoint[] =>
    pts.filter((p) => p.time.slice(0, 5) <= '15:00');
  let points: IntradayPoint[];
  let trades: TradeTick[];
  let preClose: number;
  if (date === ds.manifest.tradeDate) {
    points = regular(ds.intraday ?? []);
    trades = assignTradeOrderNos(ds.trades ?? []);
    preClose = ds.manifest.preClose;
  } else {
    const series = ds.historicalIntraday?.[date];
    if (!series) return null;
    const view = deriveHistoricalDayView(series, ds.bars ?? [], ds.manifest);
    points = regular(series.points);
    trades = view.trades;
    preClose = series.preClose;
  }
  if (!points.length) return null;
  const index = new Map<string, number>();
  points.forEach((p, i) => index.set(p.time.slice(0, 5), i));
  return { date, points, trades, preClose, orders: aggregateOrders(trades), index };
}

/** 生效门槛：配置为 0（自动）时按当日委托规模选档 */
function effectiveMin(ctx: WorkspaceContext, day: DayData | null): number {
  const v = ctx.config().bigOrderMin;
  return v > 0 ? v : (day ? autoBigOrderMin(day.orders) : BIG_ORDER_LEVELS[0]);
}

/** 订单所属分时下标：09:25 集合竞价成交并入首个分钟点，其余按分钟对齐 */
const idxOf = (day: DayData, o: BigOrder): number =>
  day.index.get(o.minute) ?? (o.minute < day.points[0].time.slice(0, 5) ? 0 : day.points.length - 1);

/** 默认区间：连续竞价时段内大单最活跃的分钟前后各 7 分钟（排除开盘 / 收盘集合竞价点） */
function defaultRange(day: DayData, min: number): [number, number] {
  const n = day.points.length;
  const amt = new Array<number>(n).fill(0);
  for (const o of selectBigOrders(day.orders, { min })) amt[idxOf(day, o)] += o.amount;
  const last = day.index.get('15:00') ?? n;
  let best = Math.floor(n / 2);
  for (let i = 1; i < Math.min(n, last); i += 1) if (amt[i] > amt[best]) best = i;
  const a = Math.max(0, Math.min(n - 15, best - 7));
  return [a, Math.min(n - 1, a + 14)];
}

/** 释放视图的监听与观察器（切离 tab / 关闭覆盖视图时调用） */
export function disposeBigOrder(ctx: WorkspaceContext): void {
  const s = stateOf(ctx);
  s.abort?.abort();
  s.abort = null;
  s.ro?.disconnect();
  s.ro = null;
  if (s.raf != null) ctx.root.ownerDocument.defaultView?.cancelAnimationFrame?.(s.raf);
  s.raf = null;
  if (s.hoverRaf != null) ctx.root.ownerDocument.defaultView?.cancelAnimationFrame?.(s.hoverRaf);
  s.hoverRaf = null;
  s.hover = null;
  s.geo = null;
  s.host = null;
  s.shellOf = null;
  s.nav = null;
}

/** 工具栏入口：打开覆盖视图并切到大单透视（当日） */
export function mountBigOrderEntry(ctx: WorkspaceContext, signal: AbortSignal): void {
  ctx.root.querySelector<HTMLButtonElement>('#btn-big-order')?.addEventListener('click', () => {
    // 已在大单透视中再次点击 = 返回图表（按钮有选中态，行为与之对应）
    const open = !!ctx.root.querySelector('detail-canvas') && ctx.config().tapeSet === 'bigorder';
    if (open) ctx.patchConfig({ tapePlacement: 'side', tapeZoom: 0, historicalIntradayDate: null });
    else ctx.patchConfig({ tapeSet: 'bigorder', tapePlacement: 'detail' });
  }, { signal });
}

/**
 * 渲染大单透视。可重复调用：数据集不变时只刷新动态部分（列表 / 统计 / 图 / 滑块）。
 * @param host 覆盖视图的 .cover-bigorder 区域
 * @param count 覆盖视图顶部居中的计数文本元素（可空）
 */
export function renderBigOrder(ctx: WorkspaceContext, host: HTMLElement, count: HTMLElement | null): void {
  const s = stateOf(ctx);
  const ds = ctx.data();
  s.count = count;
  if (!ds) { host.replaceChildren(); return; }
  if (s.host !== host || s.shellOf !== ds || !host.querySelector('.bo-root')) buildShell(ctx, host);
  const cfg = ctx.config();
  const date = bigOrderDate(ctx);
  const key = `${date}|${ds.manifest.tradeDate}`;
  if (s.dayKey !== key || !s.day) {
    s.day = loadDay(ctx, date);
    s.dayKey = key;
    s.cursor = null;
    s.hover = null;
    s.scopeKey = '';
    if (s.day) s.range = defaultRange(s.day, effectiveMin(ctx, s.day));
  }
  s.nav?.sync();
  refresh(ctx);
}

function buildShell(ctx: WorkspaceContext, host: HTMLElement): void {
  disposeBigOrder(ctx);
  const s = stateOf(ctx);
  const doc = ctx.root.ownerDocument;
  s.abort = new AbortController();
  const signal = s.abort.signal;
  s.host = host;
  s.shellOf = ctx.data();
  s.dayKey = '';
  const levels = `<option value="0">自动</option>${BIG_ORDER_LEVELS.map((v) => `<option value="${v}">${fmtWan(v)}</option>`).join('')}`;
  host.innerHTML = `
    <div class="bo-root">
      <section class="bo-side">
        <div class="bo-side-head">
          <span class="bo-nav-slot"></span>
          <label class="bo-min"><span>筛选</span><select aria-label="大单金额门槛">${levels}</select></label>
        </div>
        <div class="bo-cols"><span>时间</span><span class="bo-metric-head">成交量</span><span>均价</span><span>买卖</span></div>
        <div class="bo-cursor" hidden><span></span><button type="button" aria-label="取消选中时刻">×</button></div>
        <div class="bo-list" role="list"></div>
        <div class="bo-seg bo-metric" role="group" aria-label="列表数值">
          <button type="button" data-metric="volume">按成交量</button><button type="button" data-metric="amount">按金额</button>
        </div>
      </section>
      <section class="bo-main">
        <div class="bo-stats"></div>
        <div class="bo-chart-wrap">
          <svg class="bo-chart" aria-label="分时大单分布"></svg>
          <svg class="bo-hover-layer" aria-hidden="true"></svg>
          <div class="bo-tip" hidden></div>
          <div class="bo-hover" hidden></div>
          <div class="bo-ctrl">
            <button type="button" class="bo-switch" role="switch" aria-checked="false"><i></i><span>区间</span></button>
            <div class="bo-seg bo-side-seg" role="group" aria-label="大单方向">
              <button type="button" data-side="all">全部</button><button type="button" data-side="buy">只看买</button><button type="button" data-side="sell">只看卖</button>
            </div>
          </div>
        </div>
        <div class="bo-slider" style="padding:0 ${PAD_R}px 0 ${PAD_L}px">
          <div class="bo-track"><div class="bo-fill"></div>
            <button type="button" class="bo-handle" data-h="0" aria-label="区间起点"><em></em></button>
            <button type="button" class="bo-handle" data-h="1" aria-label="区间终点 / 选中时刻"><em></em></button>
          </div>
        </div>
      </section>
    </div>`;
  const q = <T extends Element>(sel: string): T => host.querySelector(sel) as T;

  s.nav = createDateNav(doc, {
    dates: () => bigOrderDates(ctx),
    current: () => bigOrderDate(ctx),
    pick: (d) => ctx.patchConfig({ bigOrderDate: d === ctx.data()?.manifest.tradeDate ? null : d }),
    idPrefix: 'bo',
  }, signal);
  q<HTMLElement>('.bo-nav-slot').replaceWith(s.nav.el);

  q<HTMLSelectElement>('.bo-min select').addEventListener('change', (e) => {
    ctx.patchConfig({ bigOrderMin: Number((e.target as HTMLSelectElement).value) });
  }, { signal });
  host.querySelectorAll<HTMLButtonElement>('.bo-metric button').forEach((b) => b.addEventListener('click', () => {
    ctx.patchConfig({ bigOrderMetric: b.dataset.metric === 'amount' ? 'amount' : 'volume' });
  }, { signal }));
  host.querySelectorAll<HTMLButtonElement>('.bo-side-seg button').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.side;
    ctx.patchConfig({ bigOrderSide: v === 'buy' || v === 'sell' ? v : 'all' });
  }, { signal }));
  q<HTMLButtonElement>('.bo-switch').addEventListener('click', () => {
    s.rangeOn = !s.rangeOn;
    if (s.rangeOn && s.day) {
      if (s.cursor != null) {
        const a = Math.max(0, Math.min(s.day.points.length - 15, s.cursor - 7));
        s.range = [a, Math.min(s.day.points.length - 1, a + 14)];
      }
      s.cursor = null;
    }
    refresh(ctx);
  }, { signal });
  q<HTMLButtonElement>('.bo-cursor button').addEventListener('click', () => {
    s.cursor = null;
    refresh(ctx);
  }, { signal });
  // 列表点击：定位到该大单所在分钟
  q<HTMLElement>('.bo-list').addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (!row || !s.day) return;
    const raw = Number(row.dataset.i);
    // 区间模式：端点可落在任意时刻；单点模式：该时刻大单净额为 0 时不可选中（行已置灰）
    if (s.rangeOn) moveNearest(s, raw);
    else if (s.snap.includes(raw)) s.cursor = s.cursor === raw ? null : raw;
    else return;
    refresh(ctx);
  }, { signal });
  // 图表点击：区间模式移动最近端点，否则选中 / 取消时刻
  const svg = q<SVGSVGElement>('.bo-chart');
  svg.addEventListener('click', (e) => {
    const i = snapIndex(s, svg, (e as MouseEvent).clientX);
    if (i == null) return;
    if (s.rangeOn) moveNearest(s, i); else s.cursor = s.cursor === i ? null : i;
    refresh(ctx);
  }, { signal });
  // 悬停：吸附到最近的分时点（附近有大单点时磁吸到大单点），只做展示
  svg.addEventListener('pointermove', (e) => {
    const i = snapIndex(s, svg, (e as PointerEvent).clientX);
    if (i === s.hover) return;
    s.hover = i;
    scheduleHover(ctx);
  }, { signal });
  svg.addEventListener('pointerleave', () => {
    if (s.hover == null) return;
    s.hover = null;
    scheduleHover(ctx);
  }, { signal });
  // 滑块拖拽
  const track = q<HTMLElement>('.bo-track');
  let drag: number | null = null;
  const fromX = (x: number): number | null => {
    if (!s.day) return null;
    const r = track.getBoundingClientRect();
    if (r.width <= 0) return null;
    const n = s.day.points.length;
    const slots = s.rangeOn ? n : n + 1;          // 单游标多一个「末端 = 不选中」槽位
    return Math.max(0, Math.min(slots - 1, Math.floor(((x - r.left) / r.width) * slots)));
  };
  const apply = (h: number, i: number): void => {
    if (!s.day) return;
    if (s.rangeOn) {
      const r = [...s.range] as [number, number];
      r[h] = i;
      s.range = r[0] <= r[1] ? r : [r[1], r[0]];
      if (r[0] > r[1]) drag = h === 0 ? 1 : 0;
    } else {
      s.cursor = i >= s.day.points.length ? null : nearestSnap(s, i);
    }
    schedule(ctx);
  };
  track.addEventListener('pointerdown', (e) => {
    const pe = e as PointerEvent;
    const i = fromX(pe.clientX);
    if (i == null) return;
    const handle = (pe.target as HTMLElement).closest<HTMLElement>('.bo-handle');
    drag = handle ? Number(handle.dataset.h) : (s.rangeOn ? nearestHandle(s, i) : 1);
    // 捕获失败（如指针已释放）不影响拖拽：pointermove 仍在轨道上派发
    try { track.setPointerCapture?.(pe.pointerId); } catch { /* 忽略 */ }
    apply(drag, i);
  }, { signal });
  track.addEventListener('pointermove', (e) => {
    if (drag == null) return;
    const i = fromX((e as PointerEvent).clientX);
    if (i != null) apply(drag, i);
  }, { signal });
  const end = (): void => { drag = null; };
  track.addEventListener('pointerup', end, { signal });
  track.addEventListener('pointercancel', end, { signal });

  const win = doc.defaultView;
  if (win?.ResizeObserver) {
    s.ro = new win.ResizeObserver(() => drawChart(ctx));
    s.ro.observe(q<HTMLElement>('.bo-chart-wrap'));
  }
}

function nearestHandle(s: BoState, i: number): number {
  return Math.abs(i - s.range[0]) <= Math.abs(i - s.range[1]) ? 0 : 1;
}
function moveNearest(s: BoState, i: number): void {
  const r = [...s.range] as [number, number];
  r[nearestHandle(s, i)] = i;
  s.range = r[0] <= r[1] ? r : [r[1], r[0]];
}
function indexAt(s: BoState, svg: SVGSVGElement, clientX: number): number | null {
  if (!s.day) return null;
  const r = svg.getBoundingClientRect();
  const w = r.width - PAD_L - PAD_R;
  if (w <= 0) return null;
  const n = s.day.points.length;
  const i = Math.floor(((clientX - r.left - PAD_L) / w) * n);
  return i < 0 || i >= n ? null : i;
}

/** 离下标 i 最近的可选中点（净额不为 0）；等距取左侧；没有可选点返回 null */
function nearestSnap(s: BoState, i: number): number | null {
  const a = s.snap;
  if (!a.length) return null;
  let lo = 0, hi = a.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < i) lo = mid + 1; else hi = mid; }
  const right = a[lo], left = a[lo - 1];
  if (left == null) return right;
  if (right == null) return left;
  return i - left <= right - i ? left : right;
}

/** 鼠标位置 → 吸附到最近的净额不为 0 的分时点（净额为 0 的点不可吸附、不可选中） */
function snapIndex(s: BoState, svg: SVGSVGElement, clientX: number): number | null {
  const i = indexAt(s, svg, clientX);
  return i == null ? null : nearestSnap(s, i);
}

/** 依当前门槛 / 方向计算可选中点；已选中或悬停的点失效时清除 */
/**
 * 分时下标 → 大单净值（metric = amount 净额 / volume 净量）。同一下标可能汇集多个分钟
 * （首点含 09:25、末点含盘后），按下标重新求和；只保留非零项。
 */
function netByIndex(
  ctx: WorkspaceContext, day: DayData, min: number, metric: 'amount' | 'volume',
): Map<number, number> {
  const net = bigOrderNetByMinute(day.orders, { min, filter: ctx.config().bigOrderSide, metric });
  const sum = new Map<number, number>();
  for (const [m, v] of net) {
    const i = day.index.get(m) ?? (m < day.points[0].time.slice(0, 5) ? 0 : day.points.length - 1);
    sum.set(i, (sum.get(i) ?? 0) + v);
  }
  for (const [i, v] of sum) if (Math.abs(v) < 1e-6) sum.delete(i);
  return sum;
}

function updateSnap(ctx: WorkspaceContext, s: BoState, day: DayData, min: number): void {
  // 可选中的依据始终是净额（元）不为 0
  s.snap = [...netByIndex(ctx, day, min, 'amount').keys()].sort((a, b) => a - b);
  const ok = new Set(s.snap);
  if (s.cursor != null && !ok.has(s.cursor)) s.cursor = null;
  if (s.hover != null && !ok.has(s.hover)) s.hover = null;
}

function scheduleHover(ctx: WorkspaceContext): void {
  const s = stateOf(ctx);
  const win = ctx.root.ownerDocument.defaultView;
  if (!win?.requestAnimationFrame) { drawHover(ctx); return; }
  if (s.hoverRaf != null) return;
  s.hoverRaf = win.requestAnimationFrame(() => { s.hoverRaf = null; drawHover(ctx); });
}

function schedule(ctx: WorkspaceContext): void {
  const s = stateOf(ctx);
  const win = ctx.root.ownerDocument.defaultView;
  if (s.raf != null || !win?.requestAnimationFrame) { if (!win?.requestAnimationFrame) refresh(ctx); return; }
  s.raf = win.requestAnimationFrame(() => { s.raf = null; refresh(ctx); });
}

/** 当前统计 / 高亮范围：区间模式 = 区间；否则选中时刻；都没有 = 全天（高亮为空） */
function scope(s: BoState): { from?: string; to?: string; hit: boolean } {
  const day = s.day!;
  if (s.rangeOn) return { ...span(day, s.range[0], s.range[1]), hit: true };
  if (s.cursor != null) return { ...span(day, s.cursor, s.cursor), hit: true };
  return { hit: false };
}

/**
 * 分时下标区间 → 统计用的起止分钟，与大单点的绘制位置（idxOf）一致：
 * 首个点同时涵盖 09:25 开盘集合竞价成交，末个点同时涵盖盘后成交。
 */
function span(day: DayData, i0: number, i1: number): { from: string; to: string } {
  const last = day.points.length - 1;
  return {
    from: i0 <= 0 ? '00:00' : day.points[i0].time.slice(0, 5),
    to: i1 >= last ? '23:59' : day.points[i1].time.slice(0, 5),
  };
}

function refresh(ctx: WorkspaceContext): void {
  const s = stateOf(ctx);
  const host = s.host;
  if (!host) return;
  const cfg = ctx.config();
  const day = s.day;
  const q = <T extends Element>(sel: string): T => host.querySelector(sel) as T;
  // 控件状态与配置同步
  const min = effectiveMin(ctx, day);
  const sel = q<HTMLSelectElement>('.bo-min select');
  if (![...sel.options].some((o) => o.value === String(cfg.bigOrderMin))) {
    sel.insertAdjacentHTML('beforeend', `<option value="${cfg.bigOrderMin}">${fmtWan(cfg.bigOrderMin)}</option>`);
  }
  sel.value = String(cfg.bigOrderMin);
  (sel.options[0] as HTMLOptionElement).textContent = cfg.bigOrderMin > 0 ? '自动' : `自动（${fmtWan(min)}）`;
  host.querySelectorAll<HTMLButtonElement>('.bo-metric button')
    .forEach((b) => b.classList.toggle('on', b.dataset.metric === cfg.bigOrderMetric));
  host.querySelectorAll<HTMLButtonElement>('.bo-side-seg button')
    .forEach((b) => b.classList.toggle('on', b.dataset.side === cfg.bigOrderSide));
  const sw = q<HTMLButtonElement>('.bo-switch');
  sw.setAttribute('aria-checked', s.rangeOn ? 'true' : 'false');
  sw.classList.toggle('on', s.rangeOn);
  q<HTMLElement>('.bo-metric-head').textContent = cfg.bigOrderMetric === 'amount' ? '金额' : '成交量';

  if (!day) {
    q<HTMLElement>('.bo-list').innerHTML = '<div class="bo-empty">该交易日无分时 / 逐笔数据</div>';
    q<HTMLElement>('.bo-stats').innerHTML = '';
    q<SVGSVGElement>('.bo-chart').innerHTML = '';
    if (s.count) s.count.textContent = '大单透视 · 无数据';
    return;
  }
  updateSnap(ctx, s, day, min);
  const sc = scope(s);
  const base = { min, filter: cfg.bigOrderSide };
  const list = selectBigOrders(day.orders, base);
  // 统计条：区间模式取区间，否则全天（选中时刻只影响提示框与高亮）
  const sum = summarizeBigOrders(day.orders, day.trades, s.rangeOn ? { ...base, from: sc.from, to: sc.to } : base);
  renderStats(q<HTMLElement>('.bo-stats'), sum, s.rangeOn);
  renderList(s, q<HTMLElement>('.bo-list'), list, cfg.bigOrderMetric, sc);
  const cur = q<HTMLElement>('.bo-cursor');
  cur.hidden = s.rangeOn || s.cursor == null;
  if (!cur.hidden) {
    const i = s.cursor!;
    const note = i === 0 ? '（含开盘集合竞价）' : i === day.points.length - 1 ? '（含收盘竞价 / 盘后）' : '';
    (cur.firstElementChild as HTMLElement).textContent = `选中时刻 ${day.points[i].time.slice(0, 5)}${note}`;
  }
  if (s.count) {
    s.count.textContent = `大单透视 · ${day.date}${day.date === ctx.data()?.manifest.tradeDate ? '（当日）' : ''}`
      + ` · ≥${fmtWan(min)}${cfg.bigOrderMin > 0 ? '' : '（自动）'} · 买 ${list.filter((o) => o.side === 'B').length} / 卖 ${list.filter((o) => o.side === 'S').length} 单`;
    s.count.title = s.count.textContent;
  }
  drawChart(ctx);
  renderSlider(s, host);
}

function renderStats(el: HTMLElement, m: BigOrderSummary, ranged: boolean): void {
  const tone = (v: number): string => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  const ratio = (a: number, b: number): number => (a + b > 0 ? (a / (a + b)) * 100 : 50);
  const cost = (v: number | null): string => (v == null ? '--' : v.toFixed(2));
  el.innerHTML = `
    <div class="bo-net">
      <div class="bo-net-label">${ranged ? '<em class="bo-badge">区间</em>' : ''}大单净额</div>
      <b class="${tone(m.net)}">${fmtWan(m.net)}</b>
    </div>
    <dl class="bo-kv">
      <dt>大单买</dt><dd class="up">${fmtWan(m.buyAmount)}</dd>
      <dt>大单卖</dt><dd class="down">${fmtWan(-m.sellAmount)}</dd>
      <dt>总成交</dt><dd>${fmtWan(m.totalAmount)}</dd>
    </dl>
    <div class="bo-ratio buy">
      <div class="bo-ratio-head"><span>主买</span><span>被买</span></div>
      <div class="bo-bar"><i style="flex:${ratio(m.activeBuyAmount, m.passiveBuyAmount)} 1 0"></i><i style="flex:${100 - ratio(m.activeBuyAmount, m.passiveBuyAmount)} 1 0"></i></div>
      <div class="bo-cost"><span>买入成本</span><b>${cost(m.buyCost)}</b></div>
    </div>
    <div class="bo-ratio sell">
      <div class="bo-ratio-head"><span>主卖</span><span>被卖</span></div>
      <div class="bo-bar"><i style="flex:${ratio(m.activeSellAmount, m.passiveSellAmount)} 1 0"></i><i style="flex:${100 - ratio(m.activeSellAmount, m.passiveSellAmount)} 1 0"></i></div>
      <div class="bo-cost"><span>卖出成本</span><b>${cost(m.sellCost)}</b></div>
    </div>`;
}

function renderList(
  s: BoState, el: HTMLElement, list: BigOrder[], metric: 'volume' | 'amount',
  sc: { from?: string; to?: string; hit: boolean },
): void {
  const day = s.day!;
  const rows = [...list].reverse();      // 最新在前
  if (!rows.length) {
    el.innerHTML = '<div class="bo-empty">当前门槛下没有大单</div>';
    return;
  }
  // 与提示框 / 统计同一口径：委托在范围内有成交即命中
  const hit = (o: BigOrder): boolean => sc.hit && orderInRange(o, sc);
  el.innerHTML = rows.map((o) => {
    const side = o.side === 'B' ? 'up' : 'down';
    const type = `${o.aggressive ? '主动' : '被动'}${o.side === 'B' ? '买' : '卖'}`;
    const i = idxOf(day, o);
    // 单点模式下净额为 0 的时刻不可选中：行置灰（文字保留买卖色）并在提示中说明
    const off = !s.rangeOn && !s.snap.includes(i);
    const tip = `${o.side === 'B' ? '买' : '卖'}单 ${o.ordId} · ${o.fills} 笔成交 · ${fmtWan(o.amount)}`
      + (off ? ' · 该时刻大单净额为 0，不可选中' : '');
    return `<div class="bo-row ${side}${hit(o) ? ' hit' : ''}${off ? ' nosel' : ''}" role="listitem" data-i="${i}"`
      + ` aria-disabled="${off}" title="${esc(tip)}">`
      + `<span class="t">${o.time}</span><span>${metric === 'amount' ? fmtWan(o.amount) : lots(o.volume)}</span>`
      + `<span>${o.avgPrice.toFixed(2)}</span><span>${type}</span></div>`;
  }).join('');
  // 范围变化时把最新一条命中行滚到顶部（拖动中同一范围不反复跳动）
  const key = `${day.date}|${sc.from ?? ''}|${sc.to ?? ''}|${rows.length}`;
  if (key !== s.scopeKey) {
    s.scopeKey = key;
    const first = el.querySelector<HTMLElement>('.bo-row.hit');
    el.scrollTop = first ? first.offsetTop : 0;
  }
}

function renderSlider(s: BoState, host: HTMLElement): void {
  const day = s.day!;
  const n = day.points.length;
  const handles = host.querySelectorAll<HTMLElement>('.bo-handle');
  const fill = host.querySelector<HTMLElement>('.bo-fill')!;
  const pos = (i: number): number => ((i + 0.5) / n) * 100;
  const label = (el: HTMLElement, i: number | null): void => {
    (el.firstElementChild as HTMLElement).textContent = i == null ? '' : day.points[i].time.slice(0, 5);
  };
  if (s.rangeOn) {
    handles[0].hidden = false;
    handles[0].style.left = `${pos(s.range[0])}%`;
    handles[1].style.left = `${pos(s.range[1])}%`;
    label(handles[0], s.range[0]);
    label(handles[1], s.range[1]);
    fill.style.left = `${pos(s.range[0])}%`;
    fill.style.width = `${pos(s.range[1]) - pos(s.range[0])}%`;
    fill.hidden = false;
  } else {
    handles[0].hidden = true;
    handles[1].style.left = s.cursor == null ? '100%' : `${pos(s.cursor)}%`;
    label(handles[1], s.cursor);
    fill.hidden = true;
  }
}

/** SVG 分时大单图：价格线 / 均价线 / 大单点 / 区间阴影 / 选中时刻 / 量柱 / 刻度 */
function drawChart(ctx: WorkspaceContext): void {
  const s = stateOf(ctx);
  const host = s.host;
  const day = s.day;
  if (!host || !day) return;
  const svg = host.querySelector<SVGSVGElement>('.bo-chart');
  const wrap = host.querySelector<HTMLElement>('.bo-chart-wrap');
  const tip = host.querySelector<HTMLElement>('.bo-tip');
  if (!svg || !wrap || !tip) return;
  const W = wrap.clientWidth;
  const H = wrap.clientHeight;
  if (W < 120 || H < 120) return;
  const cfg = ctx.config();
  const pts = day.points;
  const n = pts.length;
  const plotW = W - PAD_L - PAD_R;
  const top = 40;              // 顶部留给「区间」开关与方向筛选，避免压住价格线
  const axisH = 18;
  const priceH = Math.round((H - top - axisH) * 0.74);
  const volTop = top + priceH + 14;
  const volH = H - axisH - volTop;
  const x = (i: number): number => PAD_L + ((i + 0.5) / n) * plotW;
  const pre = day.preClose;
  const avgOf = (p: IntradayPoint, i: number): number => {
    if (Number.isFinite(p.avgPrice) && p.avgPrice > 0) return p.avgPrice;
    let v = 0, a = 0;
    for (let k = 0; k <= i; k += 1) { v += pts[k].volume; a += pts[k].amount; }
    return v > 0 ? a / v : p.price;
  };
  const avg = pts.map(avgOf);
  let dev = 0;
  pts.forEach((p, i) => { dev = Math.max(dev, Math.abs(p.price - pre), Math.abs(avg[i] - pre)); });
  dev = Math.max(dev * 1.08, pre * 0.002);
  const y = (v: number): number => top + (1 - (v - (pre - dev)) / (2 * dev)) * priceH;
  const f2 = (v: number): string => v.toFixed(1);
  const parts: string[] = [];

  // 网格与刻度
  for (let k = -2; k <= 2; k += 1) {
    const v = pre + (dev * k) / 2;
    const yy = f2(y(v));
    const cls = k > 0 ? 'up' : k < 0 ? 'down' : '';
    parts.push(`<line class="bo-grid${k === 0 ? ' base' : ''}" x1="${PAD_L}" x2="${PAD_L + plotW}" y1="${yy}" y2="${yy}"/>`);
    parts.push(`<text class="bo-ax ${cls}" x="${PAD_L - 4}" y="${yy}" text-anchor="end">${v.toFixed(2)}</text>`);
    parts.push(`<text class="bo-ax ${cls}" x="${PAD_L + plotW + 4}" y="${yy}">${k > 0 ? '+' : ''}${((v / pre - 1) * 100).toFixed(2)}%</text>`);
  }
  const marks = ['09:30', '10:00', '10:30', '11:00', '11:30', '13:30', '14:00', '14:30', '15:00'];
  for (const t of marks) {
    const i = day.index.get(t);
    if (i == null) continue;
    const xx = f2(x(i));
    if (t !== '09:30' && t !== '15:00') {
      parts.push(`<line class="bo-grid" x1="${xx}" x2="${xx}" y1="${top}" y2="${volTop + volH}"/>`);
    }
    const anchor = t === '09:30' ? 'start' : t === '15:00' ? 'end' : 'middle';
    parts.push(`<text class="bo-ax" x="${xx}" y="${H - 5}" text-anchor="${anchor}">${t === '11:30' ? '11:30/13:00' : t}</text>`);
  }
  parts.push(`<line class="bo-grid" x1="${PAD_L}" x2="${PAD_L + plotW}" y1="${f2(volTop + volH)}" y2="${f2(volTop + volH)}"/>`);

  // 区间阴影（价格区 + 量区）
  const sc = scope(s);
  if (s.rangeOn) {
    const x0 = x(s.range[0]) - plotW / n / 2;
    const x1 = x(s.range[1]) + plotW / n / 2;
    parts.push(`<rect class="bo-range" x="${f2(x0)}" y="${top}" width="${f2(x1 - x0)}" height="${f2(volTop + volH - top)}"/>`);
  }

  // 量柱
  let vmax = 0;
  for (const p of pts) vmax = Math.max(vmax, p.volume);
  const bw = Math.max(1, (plotW / n) * 0.6);
  pts.forEach((p, i) => {
    const h = vmax > 0 ? (p.volume / vmax) * (volH - 2) : 0;
    const prev = i > 0 ? pts[i - 1].price : pre;
    const cls = p.price > prev ? 'up' : p.price < prev ? 'down' : 'flat';
    parts.push(`<rect class="bo-vol ${cls}" x="${f2(x(i) - bw / 2)}" y="${f2(volTop + volH - h)}" width="${f2(bw)}" height="${f2(h)}"/>`);
  });
  parts.push(`<text class="bo-ax" x="${PAD_L - 4}" y="${volTop + 6}" text-anchor="end">${lots(vmax)}</text>`);
  parts.push(`<text class="bo-ax" x="${PAD_L + 4}" y="${volTop + 8}">成交量（手）</text>`);

  // 价格线 / 均价线
  const line = (vals: number[]): string => vals.map((v, i) => `${i ? 'L' : 'M'}${f2(x(i))} ${f2(y(v))}`).join('');
  parts.push(`<path class="bo-avg" d="${line(avg)}"/>`);
  parts.push(`<path class="bo-price" d="${line(pts.map((p) => p.price))}"/>`);

  // 大单点：每个分时点一个，颜色 = 净值正负（红净买 / 绿净卖），大小 = 当前单位（金额 / 成交量）
  // 下净值绝对值在当日区间内的比例；大点先画、小点叠在上面，避免被遮住。
  // 净额为 0（买卖对称）的时刻画小号空心点：表示有大单成交但不可选中。
  const min = effectiveMin(ctx, day);
  const amountNet = netByIndex(ctx, day, min, 'amount');
  const shown = cfg.bigOrderMetric === 'volume' ? netByIndex(ctx, day, min, 'volume') : amountNet;
  const abs = [...amountNet.keys()].map((i) => Math.abs(shown.get(i) ?? 0));
  const lo = abs.length ? Math.min(...abs) : 0;
  const hi = abs.length ? Math.max(...abs) : 0;
  const radius = new Map<number, number>();
  for (const i of amountNet.keys()) radius.set(i, proportionalRadius(shown.get(i) ?? 0, lo, hi, DOT_R_MIN, DOT_R_MAX));
  const zeroAt = new Set<number>();
  for (const o of selectBigOrders(day.orders, { min, filter: cfg.bigOrderSide })) {
    const i = idxOf(day, o);
    if (!amountNet.has(i)) zeroAt.add(i);
  }
  for (const i of zeroAt) {
    parts.push(`<circle class="bo-dot zero" cx="${f2(x(i))}" cy="${f2(y(pts[i].price))}" r="${DOT_R_MIN}"/>`);
  }
  for (const i of [...amountNet.keys()].sort((a, b) => radius.get(b)! - radius.get(a)!)) {
    const v = shown.get(i) || amountNet.get(i)!;
    parts.push(`<circle class="bo-dot ${v > 0 ? 'up' : 'down'}" cx="${f2(x(i))}" cy="${f2(y(pts[i].price))}" r="${radius.get(i)!.toFixed(2)}"/>`);
  }
  parts.push(`<text class="bo-ax bo-legend" x="${PAD_L + 6}" y="${top - 12}">点越大 · 大单${cfg.bigOrderMetric === 'volume' ? '净量' : '净额'}绝对值越大（红净买 / 绿净卖）</text>`);

  // 选中时刻：十字线 + 圆点
  if (!s.rangeOn && s.cursor != null) {
    const cx = f2(x(s.cursor));
    const cy = f2(y(pts[s.cursor].price));
    parts.push(`<line class="bo-cross" x1="${cx}" x2="${cx}" y1="${top}" y2="${f2(volTop + volH)}"/>`);
    parts.push(`<line class="bo-cross" x1="${PAD_L}" x2="${PAD_L + plotW}" y1="${cy}" y2="${cy}"/>`);
    parts.push(`<circle class="bo-cross-dot" cx="${cx}" cy="${cy}" r="3.5"/>`);
  }
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(H));
  svg.innerHTML = parts.join('');
  s.geo = {
    W, H, plotW, top, priceH, volTop, volH, n, pre, dev, avg, radius,
  };
  drawHover(ctx);

  // 提示框：区间 / 选中时刻的净额与单数
  if (sc.hit) {
    const m = summarizeBigOrders(day.orders, day.trades, {
      min: effectiveMin(ctx, day), filter: cfg.bigOrderSide, from: sc.from, to: sc.to,
    });
    tip.hidden = false;
    tip.innerHTML = `<div>净额：<b class="${m.net > 0 ? 'up' : m.net < 0 ? 'down' : ''}">${fmtWan(m.net)}</b></div>`
      + `<div>${m.buyCount} 个买单，${m.sellCount} 个卖单</div>`;
    const anchorI = s.rangeOn ? (s.range[0] + s.range[1]) / 2 : s.cursor!;
    const tw = tip.offsetWidth || 140;
    const left = Math.max(PAD_L, Math.min(PAD_L + plotW - tw, x(anchorI) - tw / 2));
    tip.style.left = `${left}px`;
    tip.style.top = `${top + priceH - (tip.offsetHeight || 40) - 6}px`;
    tip.classList.toggle('boxed', !s.rangeOn);
  } else {
    tip.hidden = true;
  }
}

/**
 * 悬停层：吸附点的虚线十字、价格 / 时间刻度标签、圆点，以及数据卡片
 * （时间 / 价格 / 涨跌幅 / 均价 / 成交量 + 该分钟的大单净额与买卖单数）。
 * 与选中时刻相互独立：悬停只展示，点击才选中。
 */
function drawHover(ctx: WorkspaceContext): void {
  const s = stateOf(ctx);
  const host = s.host;
  const g = s.geo;
  const day = s.day;
  if (!host) return;
  const layer = host.querySelector<SVGSVGElement>('.bo-hover-layer');
  const card = host.querySelector<HTMLElement>('.bo-hover');
  if (!layer || !card) return;
  const i = s.hover;
  if (i == null || !g || !day || i >= day.points.length) {
    layer.innerHTML = '';
    card.hidden = true;
    return;
  }
  const p = day.points[i];
  const f2 = (v: number): string => v.toFixed(1);
  const x = PAD_L + ((i + 0.5) / g.n) * g.plotW;
  const y = g.top + (1 - (p.price - (g.pre - g.dev)) / (2 * g.dev)) * g.priceH;
  const snapped = s.snap.includes(i);
  const pct = (p.price / g.pre - 1) * 100;
  const tone = pct > 0 ? 'up' : pct < 0 ? 'down' : '';
  const minute = p.time.slice(0, 5);
  const bottom = g.volTop + g.volH;
  layer.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`);
  layer.setAttribute('width', String(g.W));
  layer.setAttribute('height', String(g.H));
  layer.innerHTML = [
    `<line class="bo-hv" x1="${f2(x)}" x2="${f2(x)}" y1="${g.top}" y2="${f2(bottom)}"/>`,
    `<line class="bo-hv" x1="${PAD_L}" x2="${PAD_L + g.plotW}" y1="${f2(y)}" y2="${f2(y)}"/>`,
    `<circle class="bo-hv-dot${snapped ? ' snap' : ''}" cx="${f2(x)}" cy="${f2(y)}" r="${snapped ? ((g.radius.get(i) ?? 3) + 2.5).toFixed(2) : 3.5}"/>`,
    `<rect class="bo-hv-tag" x="1" y="${f2(y - 8)}" width="${PAD_L - 3}" height="16" rx="2"/>`,
    `<text class="bo-hv-txt" x="${PAD_L / 2}" y="${f2(y)}" text-anchor="middle">${p.price.toFixed(2)}</text>`,
    `<rect class="bo-hv-tag" x="${f2(x - 20)}" y="${f2(bottom + 1)}" width="40" height="16" rx="2"/>`,
    `<text class="bo-hv-txt" x="${f2(x)}" y="${f2(bottom + 9)}" text-anchor="middle">${minute}</text>`,
  ].join('');
  const cfg = ctx.config();
  const m = summarizeBigOrders(day.orders, day.trades, {
    min: effectiveMin(ctx, day), filter: cfg.bigOrderSide, ...span(day, i, i),
  });
  const big = m.buyCount + m.sellCount > 0
    ? `<div class="bo-hv-sep"></div><div><span>大单净额</span><b class="${m.net > 0 ? 'up' : m.net < 0 ? 'down' : ''}">${fmtWan(m.net)}</b></div>`
      + (cfg.bigOrderMetric === 'volume'
        ? (() => {
          const v = netByIndex(ctx, day, effectiveMin(ctx, day), 'volume').get(i) ?? 0;
          return `<div><span>大单净量</span><b class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${v > 0 ? '+' : ''}${lots(v)} 手</b></div>`;
        })()
        : '')
      + `<div><span>大单</span><b>${m.buyCount} 买 / ${m.sellCount} 卖</b></div>`
    : '';
  card.innerHTML = `<div class="bo-hv-time">${minute}</div>`
    + `<div><span>价格</span><b class="${tone}">${p.price.toFixed(2)}</b></div>`
    + `<div><span>涨跌幅</span><b class="${tone}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</b></div>`
    + `<div><span>均价</span><b>${g.avg[i].toFixed(2)}</b></div>`
    + `<div><span>成交量</span><b>${lots(p.volume)} 手</b></div>${big}`;
  card.hidden = false;
  // 卡片放在吸附点的另一侧，避免遮挡曲线；上下限制在价格区内
  const cw = card.offsetWidth || 120;
  const ch = card.offsetHeight || 90;
  const left = x + 14 + cw <= PAD_L + g.plotW ? x + 14 : x - 14 - cw;
  const topY = Math.max(g.top, Math.min(g.top + g.priceH - ch, y - ch / 2));
  card.style.left = `${Math.max(PAD_L, left)}px`;
  card.style.top = `${topY}px`;
}
