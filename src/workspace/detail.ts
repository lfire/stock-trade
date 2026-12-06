/**
 * 详情画布的全部渲染逻辑（<stock-workspace> 内部模块，light DOM，视觉零变化）。
 *
 * 逐字搬自 index.html 的以下区间，DOM 结构 / 文案 / class / data-set 值 / LAYOUT.rowH 全部保留：
 *   1385-1396  覆盖视图状态 + coverRegion(id) 的 region()/querySelector 回退
 *   1401-1408  applySideExpanded(on)
 *   1419-1444  renderDetailWindow()
 *   1447-1460  updateDetailSpacer()
 *   1462-1506  buildDetailGroups()（动态 trade-tape / setViewConfig / setWindow / dataset.groups）
 *   1509-1612  renderPanorama()（getScenarioPano / .pano-* 全量 HTML / cover-panorama.innerHTML）
 *   1615-1634  applyDetailMode() / switchDetailSet()
 *   1636-1688  openTapeDetail() / closeTapeDetail()（tab / 返回 / scroll / ResizeObserver）
 *   1690-1718  placeTape() / tape-card click / book 的 view-panorama
 *   1246-1259  depth-scenario-change / depth-unit-change
 *   1261-1281  bindDataset 的详情部分（trend 派生 / orderMix / tape.setData / cover 刷新 / pendingScroll）
 *   1864-1890  tape-side / tape-zoom / tape-set / tape-scroll 的应用（改由 config 驱动）
 *
 * 与页面的结构性差异（统一契约）：
 *   - 状态不再用模块级 `let detailCover / coverRO / coverTapes ...`，全部收进
 *     WeakMap<HTMLElement, State>（key = ctx.root），多实例互不串扰。
 *   - 数据从 ctx.data() 现场派生，不再引用页面级全局 allTrades / allOrders。
 *   - 元素查询一律 ctx.root.querySelector，页面级 demo-bar（sel-*）做防御式可选绑定。
 *   - 配置输出只走 ctx.patchConfig；不解析 URL、不改全局 document/window、不 new CustomEvent。
 *   - 事件绑定统一用 AbortController（mount 级 + cover 级各一个），清理时 abort + 断 RO。
 *
 * config 驱动约定（由主元素从 URL/控件写入 config，本模块只读消费）：
 *   tapePlacement : 'side' = 明细卡片停在侧栏、覆盖视图关闭；'detail' = 打开占满图表区的覆盖视图（tape-zoom）
 *   tapeZoom      : >0 = 侧栏一级展开（tape-side；tape-zoom 打开覆盖视图时也隐含展开）
 *   tapeSet       : 覆盖视图当前数据集（trades / orders / panorama，对应 tape-set）
 *   tapeScroll    : 覆盖视图时间线滚动像素（tape-scroll，数据/覆盖视图就绪后应用）
 *   仅分时模式（mode === 'intraday'）允许展开侧栏与打开覆盖视图；K 线一律收起。
 */
import type { WorkspaceContext, DetailSet } from './types';
import { DEFAULT_WORKSPACE_CONFIG } from './types';
import { mountDetailRowSelection, syncDetailRowSelection } from './detail-row-selection';
import { TAPE_WINDOW_FROM_ATTR } from '../core/dom-contract';
import type {
  ChartMode, DepthUnit, OrderRecord, TradeTick, TradeTapeViewConfig, HeadChange,
  Bar, IntradayPoint, AuctionPoint, Manifest,
} from '../types';
import { LAYOUT } from '../types';
import { detailGroupCount } from '../architecture/detail-canvas-layout';
import { trim } from '../algorithms/format';
import { CHART_EVENTS } from '../events';
import { deriveHistoricalDayView, deriveHistoricalOrderFlow } from '../algorithms/historical-intraday';
import { withTradeTrend } from '../algorithms/trade-series';
import { assignTradeOrderNos, buildOrderRuns } from '../algorithms/trade-order-runs';
import { createDateNav } from './date-nav';
import { rememberHistoricalView, restoreHistoricalView, lastHistoricalDate, recordHistoricalViewport } from './historical-view-state';
import { el, moduleOn } from './context-utils';
import { historicalMap, historicalDates, hasHistoricalSeries, isCoverOpen, bigOrderViewDate } from './view-state';
import { notifyNoHistoricalData, clearNotice, showNotice } from './notice';
import { orderBookAt } from '../algorithms/order-book';
import { dataAvailability } from '../core/data-availability';
import { createIntradayReplay } from '../algorithms/intraday-replay';
import { createHistPlayback } from './hist-playback';
import type { HistPlayback, PlayableChart } from './hist-playback';
import { setHeadOverride } from './head';
import { historicalDayHead, renderHistQuote, intradayCloseHead, dayHeadAs } from './historical-summary';
import { renderBigOrder, disposeBigOrder, mountBigOrderEntry } from './big-order';
import type { DateNav } from './date-nav';

/** 一条连续时间线的数据行：逐笔行带 trend 派生字段 */
type TradeRow = TradeTick & { trend: number };
type DetailRow = TradeTick | OrderRecord;

/** 全景盘口档位（getScenarioPano / reduceOrderBook 的运行时形状） */
interface PanoLevel { price: number; volume: number; orderCount: number; }
interface PanoSnapshot {
  bids: PanoLevel[];
  asks: PanoLevel[];
  limitUp: number;
  limitDown: number;
  mid: number;
  time: string;
}

/** <stock-chart> 上详情逻辑用到的公开方法（ctx.chart 为通用 HTMLElement，按窄接口断言） */
interface ChartApi extends HTMLElement {
  getScenarioPano?(): PanoSnapshot | null;
  getState?(): { depthUnit: DepthUnit };
  attachCover?(el: HTMLElement): void;
  attachDetailCard?(card: HTMLElement): void;
  detachDetailCard?(card: HTMLElement, home: HTMLElement): void;
  setSideExpanded?(on: boolean): void;
}

/** <trade-tape> 用到的公开方法（含侧栏 #tape 与覆盖视图内动态创建的实例） */
interface TapeApi extends HTMLElement {
  setData(rows: DetailRow[]): void;
  setViewConfig(cfg: TradeTapeViewConfig): void;
  setWindow(rows: DetailRow[]): void;
  visibleRows(): number;
  readonly viewHeight: number;
  paint(): void;
  /** 高亮该分钟的行（跟随定位时同时滚动） */
  setActiveTime?(time: string | null): void;
  /** 把首个匹配分钟（'HH:MM'）的行滚到视口中央；首行时即滚到顶部 */
  scrollToTime?(time: string): void;
}

/** <depth-book> 用到的公开方法 */
interface BookApi extends HTMLElement {
  setData(rows: Array<Record<string, unknown>> | null): void;
  setUnit(unit: DepthUnit): void;
}

/**
 * <detail-canvas> 容器消费面：成员刻意声明为可选，与原页面里
 * `region?.()` / `setWindow?.()` / `groupCount ||` / `typeof spacerHeight === 'number'` 的
 * 「容器可能未升级」兜底写法一一对应。
 */
interface CoverApi extends HTMLElement {
  region?(id: string): HTMLElement | null;
  setDetailSet?(set: DetailSet): void;
  setWindow?(from: number, totalRows: number): void;
  groupCount?: number;
  spacerHeight?: number;
}

interface CoverTape { head: HTMLElement; tape: TapeApi; }

/** 覆盖视图内独立 <stock-chart> 实例的窄接口（setDataset 由组件提供，其余由 HTMLElement 继承） */
interface IntradayMini extends HTMLElement {
  getSubplotConfig?(): Array<{ indicator: string; hidden: boolean }>;
  /** 与分时主图同一套右侧栏机制：明细卡片挂入 tradeHost、一级展开 */
  attachDetailCard?(card: HTMLElement): void;
  setSideExpanded?(on: boolean): void;
  /** 历史分时盘口由委托流回放（dataset.depth 恒为空），显式声明右侧栏数据可用性 */
  setSideAvailability?(a: { hasTrades: boolean; hasDepth: boolean } | null): void;
  setTheme(theme: string | Record<string, string> | null): void;
  getTheme?(): { theme: string; palette: Record<string, string> } | null;
  setDataset(dataset: {
    manifest: Record<string, unknown>;
    bars: Bar[];
    intraday: IntradayPoint[];
    /** 前一交易日分时点：供「成交对比」副图在历史分时视图中使用 */
    prevIntraday?: IntradayPoint[];
    auction?: AuctionPoint[];
    trades?: TradeTick[];
    depth?: unknown[];
    orders?: unknown[];
  }): void;
}
/** 历史分时侧栏的逐笔明细（替代十档盘口，不挂 depth-book） */
type HistTape = TapeApi;

/** 每个 root 一份的闭包状态（替代原页面的全局 let 变量） */
interface State {
  controller: AbortController;        // mount 级事件（chart / tape-card / book）
  coverAbort: AbortController | null; // 覆盖视图内事件（tabs / 返回 / scroll）
  coverRO: ResizeObserver | null;
  detailCover: CoverApi | null;
  coverTapes: CoverTape[];
  sideExpanded: boolean;
  detailFrom: number;
  detailL: number;
  detailSet: DetailSet;
  intradayMini: IntradayMini | null;  // 覆盖视图内独立分时图实例（自持 WebGL context）
  renderedIntradayDate: string | null;
  histGroups: CoverTape[];            // 历史分时展开后的多栏连续时间线
  histRows: TradeRow[];              // 该历史日的逐笔（展开面板数据源）
  histFrom: number;                  // 多栏共享的全局起始行
  histL: number;                     // 每栏可见行数
  miniTheme: string | null;          // mini 已应用的主题签名，避免重复 setTheme
  sideRO: ResizeObserver | null;     // 观察 mini 侧栏 tape 尺寸，布局稳定后校准视口
  histRaf: number | null;            // 展开重算的 rAF 句柄（切离/关闭时取消）
  pendingScroll: number | null;
  appliedScroll: number | null;       // 已消费的 tapeScroll，避免重复应用
  allTrades: TradeRow[];
  allOrders: OrderRecord[];
  orderMix: string;
  histDateNav: DateNav | null;        // 历史分时工具栏的共享日期控件
  histPlayback: HistPlayback | null;  // 历史分时播放控制条（切离视图时销毁）
  /**
   * 历史分时副图的当前组合（个数与种类）：切换交易日重建迷你图时沿用，不回到默认。
   * base 记录生成时主图配置的副图数量 / 指标，主图配置改变后以新配置为准；关闭覆盖视图时清空。
   */
  histSubplots: { base: string; indicators: string[] } | null;
  /** 当前历史分时日的数据可用性：缺数据的按钮 / 页签一并隐藏 */
  histAvailability: { trades: boolean; orders: boolean; auction: boolean; dates: number } | null;
  renderedTradeView: string | null;   // 当日多栏已应用的逐笔展示模式
  histViewKey: string | null;         // 历史多栏已应用的逐笔展示模式
  histBase: number;                   // 历史日昨收（买卖单视图着色基准）
}

const states = new WeakMap<HTMLElement, State>();
const DETAIL_ROW_H = LAYOUT.rowH;

/**
 * 分段连续时间线的视图状态快照：当日 / 历史各持一份独立状态（数据与滚动互不干扰），
 * 只在调用共享算法时投影成这份快照，不合并成单一全局状态。
 */
type TimedRow = { time: string };
interface Timeline<T extends TimedRow = TimedRow> {
  rows: readonly T[];  // 当前数据源（当日 detailRows / 历史 histRows）
  from: number;        // 多栏共享的全局起始行
  L: number;           // 每栏可见行数
  n: number;           // 栏数
}

/** 把全局起始行钳制到 [0, max(0, total - n*L)]，与两个 render*Window 原公式逐字一致。 */
function clampFrom<T extends TimedRow>(tl: Timeline<T>): number {
  return Math.max(0, Math.min(tl.from, Math.max(0, tl.rows.length - tl.n * tl.L)));
}

/** 按当前窗口把整条时间线切成 n 段（rows + 标题字符串），顺序与栏对齐。 */
function sliceTimelineColumns<T extends TimedRow>(
  tl: Timeline<T>,
): Array<{ rows: T[]; title: string }> {
  return Array.from({ length: tl.n }, (_, g) => {
    const rows = tl.rows.slice(tl.from + g * tl.L, tl.from + (g + 1) * tl.L);
    const title = rows.length
      ? `${g + 1}/${tl.n} · ${rows[0].time}–${rows[rows.length - 1].time} · ${rows.length} 条`
      : `${g + 1}/${tl.n} · —`;
    return { rows, title };
  });
}

/** 透明滚动层 spacer 高度（px）：只映射整条时间线的起点/终点。 */
function timelineSpacerHeight<T extends TimedRow>(tl: Timeline<T>): number {
  return Math.max(0, tl.rows.length - tl.n * tl.L + tl.L) * DETAIL_ROW_H;
}

function createState(): State {
  return {
    controller: new AbortController(),
    coverAbort: null,
    coverRO: null,
    detailCover: null,
    coverTapes: [],
    sideExpanded: false,
    detailFrom: 0,
    detailL: 20,
    detailSet: 'trades',
    intradayMini: null,
    renderedIntradayDate: null,
    histGroups: [],
    histRows: [],
    histFrom: 0,
    histDateNav: null,
    histPlayback: null,
    histSubplots: null,
    histAvailability: null,
    renderedTradeView: null,
    histViewKey: null,
    histBase: 0,
    histL: 20,
    miniTheme: null,
    histRaf: null,
    sideRO: null,
    pendingScroll: null,
    appliedScroll: null,
    allTrades: [],
    allOrders: [],
    orderMix: '',
  };
}

function getState(ctx: WorkspaceContext): State {
  let s = states.get(ctx.root);
  if (!s) {
    s = createState();
    states.set(ctx.root, s);
  }
  return s;
}

function chartApi(ctx: WorkspaceContext): ChartApi {
  return ctx.chart as unknown as ChartApi;
}

/** book / tape 是 <stock-chart> 子组件实例；id 缺失时按标签名兜底，均防御式返回可空 */
function bookOf(ctx: WorkspaceContext): BookApi | null {
  const node = ctx.root.querySelector<HTMLElement>('#book')
    ?? ctx.chart.querySelector<HTMLElement>('#book')
    ?? ctx.root.querySelector<HTMLElement>('depth-book');
  return node as BookApi | null;
}

function tapeOf(ctx: WorkspaceContext): TapeApi | null {
  return ctx.root.querySelector<HTMLElement>('#tape') as TapeApi | null;
}

/**
 * index.html:1393-1396 — Region id → 容器内 DOM 节点：容器就绪走 region()，
 * 未升级 / 截图兜底回退到 light DOM querySelector（`.类` 选择器）。逐字保留回退链。
 */
function coverRegion(ctx: WorkspaceContext, id: string): HTMLElement | null {
  const cover = getState(ctx).detailCover;
  return cover?.region?.(id)
    || cover?.querySelector<HTMLElement>(`.${id}`)
    || null;
}

/** 主图副图配置指纹：变化后历史分时不再沿用旧组合 */
function histSubplotBase(ctx: WorkspaceContext): string {
  const c = ctx.config();
  return `${c.subplotCount}|${(c.subplotIndicators ?? []).join(',')}`;
}

/** 释放覆盖视图内独立分时图实例：remove 触发 disconnectedCallback → ctx.destroy() 回收 WebGL */
function disposeIntradayMini(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  // 用 mini 实际渲染的日期保存；模式按钮会先清空 config.historicalIntradayDate
  rememberHistoricalView(ctx, s.renderedIntradayDate);

  if (s.histRaf != null) {
    ctx.root.ownerDocument.defaultView?.cancelAnimationFrame?.(s.histRaf);
    s.histRaf = null;
  }
  s.histPlayback?.destroy();
  s.histPlayback = null;
  const mini = s.intradayMini;
  s.intradayMini = null;
  s.renderedIntradayDate = null;
  s.histGroups = [];
  s.histRows = [];
  s.histFrom = 0;
  s.miniTheme = null;
  s.histDateNav = null;
  s.sideRO?.disconnect();
  s.sideRO = null;
  mini?.remove();
}

/** 逐笔行补齐买卖委托号并合并连续成交（买单 / 卖单视图数据；列表视图忽略这些字段） */
function withOrderRuns(rows: TradeRow[]): TradeRow[] {
  return buildOrderRuns(assignTradeOrderNos(rows));
}

/** 逐笔表格列配置：list 普通明细；match 买单 / 卖单（basePrice 为涨跌着色基准） */
function tradeViewConfig(ctx: WorkspaceContext, basePrice: number): TradeTapeViewConfig {
  const cfg = ctx.config();
  return cfg.tradeView === 'match'
    ? {
        mode: 'match',
        heads: ['时间', '成交价', '成交', '买单', '卖单'],
        labelKey: 'side',
        cols: '52px 1fr 0.8fr 1.1fr 1.1fr',
        colCls: ['', 'side', 'side', 'side', 'side'],
        extraKey: null,
        basePrice,
        bigAmount: cfg.bigOrderAmount,
      }
    : {
        heads: ['时间', '价格', '成交量', '方向'],
        labelKey: 'side',
        cols: '62px 1fr 1fr 30px',
        colCls: ['', 'num', 'num', 'side'],
        extraKey: null,
      };
}

/** 展示模式切换只在「逐笔明细」tab 与历史分时展开态出现（其余视图无逐笔表） */
function syncTradeViewToggle(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  const box = coverRegion(ctx, 'cover-view');
  if (!box) return;
  const cfg = ctx.config();
  box.hidden = !(s.detailSet === 'trades' || (s.detailSet === 'intraday' && cfg.historicalTapeExpanded));
  box.querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => b.classList.toggle('on', b.dataset.view === cfg.tradeView));
}

/** tab 显隐与可用态：模块未启用 → 隐藏；模块启用但当前无数据 → 置灰并说明原因 */
function syncCoverTabs(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  coverRegion(ctx, 'cover-tabs')
    ?.querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => {
      const set = b.dataset.set || '';
      b.classList.toggle('on', set === s.detailSet);
      const owner = TAB_MODULE[set];
      b.hidden = !!owner && !moduleOn(ctx, owner);
      const avail = dataAvailability(ctx.data());
      const ha = s.detailSet === 'intraday' ? s.histAvailability : null;
      const empty = set === 'intraday' ? historicalDates(ctx).length === 0
        : set === 'orders' ? (ha ? !ha.orders : !avail.orders)
          : set === 'panorama' ? (ha ? !ha.orders : !avail.depthFull)
            : set === 'trades' ? (ha ? !ha.trades : !avail.trades)
              : set === 'bigorder' ? (ha ? !ha.trades : !(avail.trades && avail.historicalIntraday)) : false;
      // 缺数据的功能入口一并隐藏（同时保留禁用态，防止异步刷新时误点）
      b.hidden = (!!owner && !moduleOn(ctx, owner)) || empty;
      b.disabled = empty;
      b.title = empty
        ? (set === 'orders' ? '需 Level-2 逐笔委托数据'
          : set === 'panorama' ? '需 Level-2 十档全景数据' : '暂无数据')
        : '';
    });
}

/** 覆盖视图 tab 与功能模块对应：未启用的模块不显示其 tab */
const TAB_MODULE: Readonly<Record<string, string>> = {
  panorama: 'panorama', intraday: 'historical-intraday', bigorder: 'big-order',
};

function renderBigOrderView(ctx: WorkspaceContext): void {
  const host = coverRegion(ctx, 'cover-bigorder');
  if (host) renderBigOrder(ctx, host, coverRegion(ctx, 'cover-count'));
}

/** index.html:1411 — 分组/时间线取当前数据集；全景 / 历史分时不参与虚拟滚动 */
function detailRows(ctx: WorkspaceContext): DetailRow[] {
  const s = getState(ctx);
  if (s.detailSet === 'panorama' || s.detailSet === 'intraday' || s.detailSet === 'bigorder') return [];
  return s.detailSet === 'orders' ? s.allOrders : s.allTrades;
}

/** index.html:1412-1413 — 视角标签 */
function detailLabel(ctx: WorkspaceContext): string {
  const labels: Record<string, string> = {
    orders: '全部挂单', panorama: '全景盘口', intraday: '历史分时', bigorder: '大单透视',
  };
  return labels[getState(ctx).detailSet] || '逐笔明细';
}

/** index.html:1401-1408 — 一级展开：底部条可见性 + 组件重算 + 卡片状态 + 提示文案 */
function applySideExpanded(ctx: WorkspaceContext, on: boolean): void {
  const s = getState(ctx);
  s.sideExpanded = !!on;
  // 先改底部条可见性，再让组件按新 footerH 重算 4 条行与间隙的均分
  const btn = el(ctx, 'tape-detail');
  if (btn) btn.hidden = !s.sideExpanded;
  chartApi(ctx).setSideExpanded?.(s.sideExpanded);
  el(ctx, 'tape-card')?.classList.toggle('side-open', s.sideExpanded);
  const hint = el(ctx, 'tape-hint');
  if (hint) hint.textContent = s.sideExpanded ? '点击收起' : '点击展开';
}

/** index.html:1419-1444 — 一条连续时间线按栏顺排，栏 g 显示 [from+g*L, from+(g+1)*L) */
function renderDetailWindow(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (s.detailSet === 'panorama' || s.detailSet === 'intraday' || s.detailSet === 'bigorder'
    || !s.detailCover || !s.coverTapes.length) return;
  const rowsAll = detailRows(ctx);
  const total = rowsAll.length;
  const n = s.coverTapes.length, L = s.detailL;
  const tl: Timeline<DetailRow> = { rows: rowsAll, from: s.detailFrom, L, n };
  const from = clampFrom(tl);
  s.detailFrom = from;
  const columns = sliceTimelineColumns({ ...tl, from });
  for (const [g, item] of s.coverTapes.entries()) {
    item.tape.setWindow(columns[g].rows);
    item.tape.setAttribute(TAPE_WINDOW_FROM_ATTR, String(from + g * L));  // 选中态按全局记录索引定位
    item.head.textContent = columns[g].title;
  }
  const count = coverRegion(ctx, 'cover-count');
  if (count) {
    count.textContent = `${detailLabel(ctx)} · 共 ${total} 条${s.detailSet === 'orders' ? s.orderMix : ''} · ${n} 栏连续时间线 · 第 ${from + 1}–${Math.min(total, from + n * L)} 条`;
    count.title = count.textContent;   // 窄屏省略时悬停可见全文
  }
  const sc = coverRegion(ctx, 'cover-scroll');
  if (sc && Math.abs(sc.scrollTop - from * DETAIL_ROW_H) > 1)
    sc.scrollTop = from * DETAIL_ROW_H;
}

/** index.html:1447-1460 — 滚动条范围只对应整条时间线的起点/终点 */
function updateDetailSpacer(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (!s.detailCover) return;
  const spacer = coverRegion(ctx, 'cover-scroll-spacer');
  if (!spacer) return;
  // 布局真源在容器：直接消费 compute 写回的 spacerHeight；容器未升级则回退到原公式
  if (typeof s.detailCover.spacerHeight === 'number') {
    spacer.style.height = `${s.detailCover.spacerHeight}px`;
  } else {
    const tl: Timeline<DetailRow> = {
      rows: detailRows(ctx), from: s.detailFrom, L: s.detailL, n: s.coverTapes.length || 1,
    };
    spacer.style.height = `${timelineSpacerHeight(tl)}px`;
  }
}

/** index.html:1462-1506 — 按容器 groupCount 动态建多组 trade-tape，保留容器调用方式 */
function buildDetailGroups(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (!s.detailCover) return;
  const grid = coverRegion(ctx, 'cover-groups');
  if (!grid) return;
  // 先同步容器窗口（totalRows / 尺寸），再消费 compute 写回的 groupCount 作为分组数
  s.detailCover.setWindow?.(s.detailFrom, detailRows(ctx).length);
  const n = s.detailCover.groupCount
    || detailGroupCount(s.detailCover.clientWidth || chartApi(ctx).clientWidth || 900);
  grid.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
  grid.replaceChildren();
  s.coverTapes = [];
  const doc = ctx.root.ownerDocument;
  for (let g = 0; g < n; g += 1) {
    const col = doc.createElement('div');
    col.className = 'group';
    const head = doc.createElement('div');
    head.className = 'group-head';
    const t = doc.createElement('trade-tape') as unknown as TapeApi;
    col.append(head, t);
    grid.appendChild(col);
    t.setViewConfig(
      s.detailSet === 'orders'
        ? {
            heads: ['时间', '委托价', '数量', '剩余', '类型'],
            labelKey: 'tag',
            cols: '52px 1fr 1fr 1fr 34px',
            colCls: ['', 'num', 'num', 'num', 'side'],
            extraKey: 'remainVolume',
          }
        : tradeViewConfig(ctx, ctx.data()?.manifest.preClose ?? 0),
    );
    t.setWindow([]);
    s.coverTapes.push({ head, tape: t });
  }
  s.detailCover.dataset.groups = String(n);
  s.renderedTradeView = ctx.config().tradeView;
  s.detailL = Math.max(1, s.coverTapes[0].tape.visibleRows() || 20);
  updateDetailSpacer(ctx);
  renderDetailWindow(ctx);
}

/** 两套逐笔视图共用的固定层高：组标题 26px（CSS）+ 表头 24px（--sw-bar-h） */
const TAPE_CHROME_H = 26 + 24;

/**
 * 上方共享工具栏吸收视口余数：在 openDetail 阶段对所有 tab 统一计算一次，
 * 保证当日逐笔 / 历史逐笔 / 全部挂单的 .cover-bar 严格等高。
 * 行高 18px、组标题 26px、表头 24px 三者均不改，余数【对称】分到 cover-bar 上下 padding。
 */
/** 视口行对齐的单一真源：给定基准视口高与行高，返回可完整显示行数与待吸收余数 */
function rowFit(viewBase: number, rowH: number = DETAIL_ROW_H): { L: number; extra: number } {
  const L = Math.max(1, Math.floor(viewBase / rowH));
  return { L, extra: Math.max(0, Math.floor(viewBase - L * rowH)) };
}

/** 多栏与侧栏共用：用「当前视口 + 已扣减值」反推基准，扣余数后重绘（幂等、自校正） */
function fitTapeView(tape: TapeApi): void {
  const current = parseFloat(tape.style.getPropertyValue('--sw-view-extra')) || 0;
  const { extra } = rowFit(tape.viewHeight + current);
  tape.style.setProperty('--sw-view-extra', `${extra}px`);
  tape.paint(); // .view 由 CSS 变量动态改变，组件自身 RO 不触发，需显式重绘填满列表
}

/**
 * 把视口余数【对称】分配到元素上下 padding：总高恰好增加 extra，内容保持垂直居中。
 * 此前只加 padding-bottom 会让底部计数条 / 工具栏文字偏上。每次先清空 inline padding
 * 回 CSS 基准，因此幂等、多次调用不累加。
 */
function applyBalancedPadding(el: HTMLElement, extra: number): void {
  el.style.paddingTop = '';
  el.style.paddingBottom = '';
  const win = el.ownerDocument.defaultView;
  const top = parseFloat(win?.getComputedStyle(el).paddingTop || '') || 6;
  const bottom = parseFloat(win?.getComputedStyle(el).paddingBottom || '') || 6;
  const up = Math.ceil(extra / 2);
  el.style.paddingTop = `${top + up}px`;
  el.style.paddingBottom = `${bottom + extra - up}px`;
}

function fitCoverBar(ctx: WorkspaceContext): void {
  const bar = ctx.root.querySelector('.cover-bar') as HTMLElement | null;
  const body = ctx.root.querySelector('.cover-body') as HTMLElement | null;
  if (!bar || !body) return;
  applyBalancedPadding(bar, 0); // 回到 CSS 基准（8px），再量基准视口
  const viewBase = body.clientHeight - TAPE_CHROME_H;
  const { extra } = rowFit(viewBase);
  applyBalancedPadding(bar, extra);
}

/** index.html:1509-1612 — 全景盘口：左右两块列出当前时刻所有有效买/卖价格档位 */
function renderPanorama(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (!s.detailCover) return;
  const host = coverRegion(ctx, 'cover-panorama');
  if (!host) return;
  // 读组件暴露的「当前场景全景盘口」：切 limitUp 显示封单、切回 normal 恢复原始盘口；
  // 不再读 chart.getState().pano（后者恒为数据集原始全景，不随场景变化）。
  const p = chartApi(ctx).getScenarioPano?.() ?? null;
  if (!p) {
    host.innerHTML = '<div class="pano-empty">全景盘口数据未就绪</div>';
    return;
  }
  // 全部统计都由当前 bids/asks 实时计算，不写在数据文件里：
  // 吃光所有卖档 = 拉到涨停；吃光所有买档 = 砸到跌停。
  const sumOf = (rows: PanoLevel[]) =>
    rows.reduce(
      (a, d) => {
        a.volume += d.volume;
        a.amount += d.price * d.volume;
        a.orders += d.orderCount;
        return a;
      },
      { volume: 0, amount: 0, orders: 0 },
    );
  const fmtVol = (v: number) =>
    v >= 1e8
      ? `${(v / 1e8).toFixed(2)} 亿股`
      : v >= 1e4
        ? `${(v / 1e4).toFixed(2)} 万股`
        : `${v.toLocaleString('zh-CN')} 股`;
  const fmtAmt = (a: number) =>
    a >= 1e8
      ? `${(a / 1e8).toFixed(2)} 亿元`
      : a >= 1e4
        ? `${(a / 1e4).toFixed(2)} 万元`
        : `${a.toFixed(0)} 元`;
  const bidSum = sumOf(p.bids), askSum = sumOf(p.asks);
  const bidStat =
    `砸至跌停 ${p.limitDown.toFixed(2)}（${((p.limitDown / p.mid - 1) * 100).toFixed(2)}%）` +
    ` 需成交 <b>${fmtVol(bidSum.volume)}</b> · 消耗 <b>${fmtAmt(bidSum.amount)}</b> · <b>${bidSum.orders}</b> 笔委托 / ${p.bids.length} 档`;
  const askStat =
    `拉至涨停 ${p.limitUp.toFixed(2)}（+${((p.limitUp / p.mid - 1) * 100).toFixed(2)}%）` +
    ` 需成交 <b>${fmtVol(askSum.volume)}</b> · 消耗 <b>${fmtAmt(askSum.amount)}</b> · <b>${askSum.orders}</b> 笔委托 / ${p.asks.length} 档`;

  // 金额按「委托价 × 挂单量」实时计算；量柱也按当前口径归一化
  const state = chartApi(ctx).getState?.();
  const isAmt = state?.depthUnit === 'amount';
  const metric = (d: PanoLevel) => (isAmt ? d.price * d.volume : d.volume);
  // 数值按大小自适应换算 万 / 亿，小数位随量级收敛；精确值放 title 供 hover 查看。
  // trim 与 `format.ts` 的 `trim` 同源（`depth-book` 已复用）：≥100 → 0 位、≥10 → 1 位、其余 2 位。
  const fmtCell = (d: PanoLevel) => {
    const v = metric(d);
    return v >= 1e8
      ? `${trim(v / 1e8)}亿`
      : v >= 1e4
        ? `${trim(v / 1e4)}万`
        : `${Math.round(v)}`;
  };
  const unitTip = isAmt ? '元 / 万元 / 亿元' : '股 / 万股 / 亿股';
  const block = (
    ...[rows, side, label, limitName, limitPx, statText, emptyText]:
      [PanoLevel[], string, string, string, number, string, string]
  ): string => {
    const maxVal = Math.max(1, ...rows.map(metric));
    const first = rows.length ? rows[0].price.toFixed(2) : '—';
    return `
    <div class="pano-side ${side}">
      <div class="pano-cap"><b>${label} · ${rows.length} 档</b>
        <span>${first} → ${limitName} ${limitPx.toFixed(2)}</span></div>
      <div class="pano-stat">${statText}</div>
      <div class="pano-head"><span>档位</span><span class="num">委托价</span><span class="num" title="单位自适应（${unitTip}），hover 查看精确值">${isAmt ? '挂单额' : '挂单量'}</span><span class="num">笔数</span></div>
      <div class="pano-list">${
        rows.length
          ? rows
              .map((d, i) => {
                const cls = `pano-row${i < 10 ? ' near' : ''}${Math.abs(d.price - limitPx) < 1e-6 ? ' bound' : ''}`;
                const w = Math.max(3, Math.round((metric(d) / maxVal) * 100));
                return `<div class="${cls}"><div class="bar" style="width:${w}%"></div>
          <span class="lbl">${label[0]}${i + 1}</span>
          <span class="num">${d.price.toFixed(2)}</span>
          <span class="num" title="${d.volume.toLocaleString('zh-CN')} 股 · ${(d.price * d.volume).toFixed(2)} 元">${fmtCell(d)}</span>
          <span class="num">${d.orderCount}</span></div>`;
              })
              .join('')
          : `<div class="pano-empty">${emptyText}</div>`
      }</div>
    </div>`;
  };
  host.innerHTML =
    `
    <div class="pano-mid">现价 <b>${p.mid.toFixed(2)}</b> · 买一 ${p.bids[0]?.price.toFixed(2) ?? '—'}` +
    ` / 卖一 ${p.asks[0]?.price.toFixed(2) ?? '—'} · ${p.time} 快照</div>
    <div class="pano-cols">
      ${block(p.bids, 'bids', '买单', '跌停', p.limitDown, bidStat, '跌停封板 · 无买盘挂单')}
      ${block(p.asks, 'asks', '卖单', '涨停', p.limitUp, askStat, '涨停封板 · 无卖盘挂单')}
    </div>`;
  const count = coverRegion(ctx, 'cover-count');
  if (count)
    count.textContent = `全景盘口 · ${p.time} 现价 ${p.mid.toFixed(2)} · 买 ${p.bids.length} 档 / 卖 ${p.asks.length} 档 · 显示${isAmt ? '挂单金额' : '挂单量'}（单位自适应）`;
  // 与两套逐笔视图同构：列表视口严格等于整数行高，底部不留半行/空白
  fitPanoramaViewport(ctx);
}

/**
 * 全景盘口：把 .pano-list 视口的不足一行余数吸收到全景专属的 .pano-mid 信息行，
 * 行高（与逐笔同为 18px）与共享 .cover-bar 都不改，保证各视图相同位置仍等高。
 * 每次从 CSS 基准重算，幂等、切换场景不累积。
 */
function fitPanoramaViewport(ctx: WorkspaceContext): void {
  const host = coverRegion(ctx, 'cover-panorama');
  const mid = host?.querySelector('.pano-mid') as HTMLElement | null;
  const list = host?.querySelector('.pano-list') as HTMLElement | null;
  const firstRow = list?.querySelector('.pano-row') as HTMLElement | null;
  if (!mid || !list || !firstRow) return;
  applyBalancedPadding(mid, 0); // 回到 CSS 基准（6px），再量基准列表视口
  const pitch = firstRow.getBoundingClientRect().height || DETAIL_ROW_H;
  const listH = list.clientHeight;
  const { extra } = rowFit(listH, pitch);
  applyBalancedPadding(mid, extra);
}



/**
 * 历史分时覆盖视图：按 config.historicalIntradayDate 取索引里的单日序列。
 *  - 有数据：顶部仅一条功能按钮（竞价开关 / 逐笔展开），独立 <stock-chart> 注入该日实际数据。
 *  - 无数据：由 syncDetail 前置拦截，不进入本界面；这里只留「无数据」兜底。
 * 每次渲染前清理上一次 mini 实例，避免多个 WebGL context 泄漏；不切主图数据源、不复用 ctx.chart。
 */
function renderHistoricalIntraday(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  const host = coverRegion(ctx, 'cover-intraday');
  if (!host) return;
  const date = ctx.config().historicalIntradayDate;
  const map = historicalMap(ctx);
  const series = date ? map?.[date] ?? null : null;
  // 顶部信息条由各视角共用：切到历史分时必须改写，否则停留在上一个工具（如大单透视）的内容
  const count = coverRegion(ctx, 'cover-count');
  if (count) {
    count.textContent = `历史分时 · ${date ?? '未选择交易日'}${series ? '' : ' · 无数据'}`;
    count.title = count.textContent;
  }

  // 同一交易日且 mini 已渲染：只同步竞价开关 / 展开态，避免反复创建销毁 WebGL context
  if (s.intradayMini && s.renderedIntradayDate === date && series) {
    applyHistoricalViewState(ctx);
    return;
  }

  // 换交易日前记下当前副图组合（用户可能在迷你图里改过某个副图的指标），新日期按原样重建
  const subBase = histSubplotBase(ctx);
  const prevSubs = s.intradayMini?.getSubplotConfig?.().filter((c) => !c.hidden).map((c) => c.indicator);
  if (prevSubs?.length) s.histSubplots = { base: subBase, indicators: prevSubs };
  disposeIntradayMini(ctx);
  host.replaceChildren();
  const doc = ctx.root.ownerDocument;

  if (!series) {
    const msg = doc.createElement('div');
    msg.className = 'hist-empty';
    msg.textContent = '无数据';
    host.appendChild(msg);
    return;
  }

  // 只保留功能按钮，不展示任何来源 / 示意说明；数据以实际索引内容为准
  const bar = doc.createElement('div');
  bar.className = 'hist-toolbar';
  // 日期导航：共享日期控件（icon 前后切换 + 月历，无数据的日期置灰）
  const signal = s.coverAbort?.signal;
  s.histDateNav = createDateNav(doc, {
    dates: () => historicalDates(ctx),
    current: () => ctx.config().historicalIntradayDate ?? '',
    pick: (d) => ctx.patchConfig({ historicalIntradayDate: d }),
    idPrefix: 'hist',
  }, signal);
  const nav = s.histDateNav.el;
  const actions = doc.createElement('div');
  actions.className = 'hist-actions';
  const auctionBtn = doc.createElement('button');
  auctionBtn.type = 'button';
  auctionBtn.id = 'hist-auction-toggle';
  auctionBtn.title = '显示 / 隐藏该交易日集合竞价';
  auctionBtn.addEventListener('click', () => ctx.patchConfig({
    historicalAuctionEnabled: !ctx.config().historicalAuctionEnabled,
  }), { signal: s.coverAbort?.signal });
  const tapeBtn = doc.createElement('button');
  tapeBtn.type = 'button';
  tapeBtn.id = 'hist-tape-toggle';
  tapeBtn.addEventListener('click', () => ctx.patchConfig({
    historicalTapeExpanded: !ctx.config().historicalTapeExpanded,
  }), { signal: s.coverAbort?.signal });
  const playBtn = doc.createElement('button');
  playBtn.type = 'button';
  playBtn.id = 'hist-play-btn';
  playBtn.textContent = '播放';
  playBtn.title = '按时间回放该交易日分时';
  actions.append(auctionBtn, tapeBtn, playBtn);
  if (moduleOn(ctx, 'big-order')) {
    const boBtn = doc.createElement('button');
    boBtn.type = 'button';
    boBtn.id = 'hist-big-order';
    boBtn.textContent = '大单透视';
    boBtn.title = '查看该交易日的大单透视';
    boBtn.addEventListener('click', () => {
      const day = ctx.config().historicalIntradayDate;
      switchDetailSet(ctx, 'bigorder');
      ctx.patchConfig({
        tapeSet: 'bigorder',
        bigOrderDate: day && day !== ctx.data()?.manifest.tradeDate ? day : null,
      });
    }, { signal: s.coverAbort?.signal });
    actions.append(boBtn);
  }
  // 行情条：鼠标划过分时图时显示该分钟的价格 / 涨跌 / 均价 / 量额，移出后回到收盘
  const quote = doc.createElement('div');
  quote.className = 'hist-quote';
  quote.setAttribute('aria-live', 'off');
  bar.append(nav, quote, actions);
  host.appendChild(bar);

  // 内容区：左侧独立分时实例 + 右侧可展开的放大逐笔面板（不触碰 stock-chart 内部 sideSlot）
  const body = doc.createElement('div');
  body.className = 'hist-body';
  // 独立分时图实例：与主图完全隔离，不复用 ctx.chart、不切主图数据源
  const mini = doc.createElement('stock-chart') as unknown as IntradayMini;
  mini.setAttribute('mode', 'intraday');
  mini.setAttribute('auction', 'on');
  mini.setAttribute('chips', 'off');
  mini.setAttribute('drawing', 'off');   // 历史分时覆盖视图不启用画线（本轮仅当日分时主图）
  // 迷你图是主图的后代（attachCover）：阻断其冒泡事件，避免 dataset-ready 回环触发
  // bindDataset → applyDetailMode → 再次创建 mini，也避免 chart-error 污染页面诊断。
  const isolate = (e: Event): void => { e.stopPropagation(); };
  for (const name of Object.values(CHART_EVENTS)) mini.addEventListener(name, isolate);
  // 迷你图自身的 head-change（与主图页头同源数据）驱动工具栏行情条；须在 setDataset 前绑定
  // 竞价段悬停时迷你图的页头事件本身就不联动（保持收盘状态），行情条直接跟随即可
  mini.addEventListener(CHART_EVENTS.HEAD_CHANGE, (e: Event) => {
    const d = (e as CustomEvent<HeadChange>).detail;
    renderHistQuote(quote, d);
    // 标题日期带上时刻：hover / 定位取该分钟，收盘回落 15:00；与行情条同源
    if (count) {
      const t = (d.datetime || '').split(' ')[1] || (series ? '15:00' : '');
      count.textContent = `历史分时 · ${date ?? '未选择交易日'}${t ? ` ${t}` : ''}${series ? '' : ' · 无数据'}`;
      count.title = count.textContent;
    }
  }, { signal: s.coverAbort?.signal });
  const price = doc.createElement('price-pane');
  price.setAttribute('height', '50');
  mini.appendChild(price);
  // 副图：首次打开与主图配置一致；切换交易日沿用上一个交易日的副图组合（个数与种类不变）
  const cfg = ctx.config();
  const kept = s.histSubplots?.base === subBase ? s.histSubplots.indicators : null;
  const subCount = kept ? kept.length : Math.max(0, Math.min(5, cfg.subplotCount ?? 3));
  const indicators = kept ?? cfg.subplotIndicators ?? DEFAULT_WORKSPACE_CONFIG.subplotIndicators;
  for (let i = 0; i < subCount; i += 1) {
    const pane = doc.createElement('indicator-pane');
    pane.setAttribute('indicator', indicators[i] ?? 'VOL');
    pane.setAttribute('height', '12');
    mini.appendChild(pane);
  }
  // 右侧栏与分时主图完全同构：<depth-book> 作 slot=side，逐笔放进同款 .card.tape-in-side
  // 卡片经 attachDetailCard 挂入 mini 的 tradeHost；由 mini 自身 syncSideBars() 按主图同一算法
  // 把余数均分给 4 条标题 / 表头行（--sw-bar-h），保证底部明细恰为整数行、不露半行。
  // 盘口隐藏全景入口，避免历史视图里跳到不存在的全景盘口。
  const depthBox = doc.createElement('depth-book') as unknown as HTMLElement & {
    setData: (snapshots: unknown[] | null) => void;
    setUnit: (unit: string) => void;
  };
  depthBox.setAttribute('slot', 'side');
  depthBox.setAttribute('levels', '5');
  depthBox.setAttribute('panorama', 'off');
  mini.appendChild(depthBox);
  const tapeCard = doc.createElement('div');
  tapeCard.className = 'card tape-in-side hist-tape-card';
  const tapeTitle = doc.createElement('h2');
  tapeTitle.textContent = '交易明细';
  const tapeHint = doc.createElement('span');
  tapeHint.className = 'tape-hint';
  tapeHint.textContent = '点击展开';
  tapeTitle.appendChild(tapeHint);
  const tape = doc.createElement('trade-tape') as unknown as HistTape;
  tape.setAttribute('order', 'desc');
  tape.setAttribute('follow-crosshair', '');
  tapeCard.append(tapeTitle, tape);
  // 与主图一致：点击明细卡片切换一级展开（盘口收为卖1 / 买1，明细占满剩余高度）
  let sideOpen = false;
  tapeCard.addEventListener('click', () => {
    sideOpen = !sideOpen;
    mini.setSideExpanded?.(sideOpen);
    tapeCard.classList.toggle('side-open', sideOpen);
    tapeHint.textContent = sideOpen ? '点击收起' : '点击展开';
  }, { signal: s.coverAbort?.signal });
  // 盘口组件的「量 / 额」切换只发 request、由宿主回写；mini 的事件被 isolate 隔离，
  // 因此在这里直接回传给历史分时的盘口组件（不冒泡到主图）。
  mini.addEventListener(CHART_EVENTS.DEPTH_UNIT_REQUEST, (e: Event) => {
    const u = (e as CustomEvent<{ unit?: string }>).detail?.unit;
    depthBox.setUnit(u === 'amount' ? 'amount' : 'volume');
  }, { signal: s.coverAbort?.signal });
  body.appendChild(mini);
  // 多栏逐笔面板：与侧栏共享同一份该日逐笔，展开后全宽覆盖内容区
  const panel = doc.createElement('div');
  panel.className = 'hist-tape-panel';
  // 与当日逐笔一致：透明滚动层提供 scrollTop，多栏 grid 只展示、pointer-events:none 让滚轮穿透
  const view = doc.createElement('div');
  view.className = 'hist-tape-view';
  const scroller = doc.createElement('div');
  scroller.className = 'hist-tape-scroll';
  const spacer = doc.createElement('div');
  spacer.className = 'hist-tape-spacer';
  scroller.appendChild(spacer);
  const grid = doc.createElement('div');
  grid.className = 'hist-tape-grid';
  view.append(scroller, grid);
  scroller.addEventListener('scroll', () => {
    const f = Math.floor(scroller.scrollTop / DETAIL_ROW_H);
    if (f === s.histFrom) return;
    s.histFrom = f;
    renderHistoricalTapeWindow(ctx);
  }, { signal: s.coverAbort?.signal });
  const foot = doc.createElement('div');
  foot.className = 'hist-tape-foot';
  const pagerInfo = doc.createElement('span');
  pagerInfo.className = 'hist-tape-info';
  const hint = doc.createElement('span');
  hint.textContent = '滚轮切换';
  foot.append(pagerInfo, hint);
  panel.append(view, foot);
  body.appendChild(panel);
  host.appendChild(body);
  mini.attachDetailCard?.(tapeCard);   // mini 已连接、tradeHost 已创建后再挂入
  s.intradayMini = mini;
  s.renderedIntradayDate = date;
  // 视口一变化就记录（缩放 / 左右平移），避免销毁时 config 日期已被清空
  mini.addEventListener(CHART_EVENTS.VIEWPORT_CHANGE, (e: Event) => {
    const v = (e as CustomEvent<{ start: number; end: number }>).detail;
    if (v && Number.isFinite(v.start) && Number.isFinite(v.end)) {
      recordHistoricalViewport(ctx, s.renderedIntradayDate, { start: v.start, end: v.end });
    }
  });
  // 等本次渲染（含 setDataset 等同步重置）完成后恢复该交易日已保存的视口
  queueMicrotask(() => restoreHistoricalView(ctx));

  const base = ctx.data();
  // 算法层具名派生：一次性产出 dayBars / auction / trades / manifest，UI 只消费返回值
  const dayView = deriveHistoricalDayView(
    series, base?.bars ?? [], base?.manifest ?? ({} as Manifest),
  );
  const trades: TradeRow[] = withOrderRuns(withTradeTrend(dayView.trades, series.preClose));
  s.histBase = series.preClose;
  // 成交对比副图：同一索引里取前一个交易日的分时点注入 mini；
  // 最早一天没有前一日时注入空数组，算法层按 0 补齐而不报错。
  const dates = historicalDates(ctx);
  const di = dates.indexOf(date ?? '');
  const prevSeries = di > 0 ? historicalMap(ctx)?.[dates[di - 1]] : undefined;
  const histOrders = deriveHistoricalOrderFlow(series, base?.bars ?? [], base?.manifest ?? ({} as Manifest));
  s.histAvailability = {
    trades: trades.length > 0,
    orders: histOrders.length > 0,
    auction: (dayView.auction ?? []).some((p) => p.phase !== 'close'),
    dates: dates.length,
  };
  // 数据写入处直接定下日期控件显隐，不依赖后续 sync 的调用顺序
  const navEl = coverRegion(ctx, 'cover-intraday')?.querySelector<HTMLElement>('.hist-date-nav');
  if (navEl) navEl.hidden = dates.length <= 1;
  mini.setDataset({
    manifest: dayView.manifest, bars: dayView.dayBars, intraday: series.points,
    prevIntraday: prevSeries?.points ?? [],
    // 该日逐笔委托：供「总买总卖」副图与播放时的五档盘口回放
    auction: dayView.auction, trades, depth: [], orders: histOrders,
  });
  // 右侧栏数据可用性：逐笔来自 dayView.trades、挂单来自 histOrders（两者都可能注入为空）；
  // 缺一项对应功能区留白，两者都缺时 mini 的右列宽度归零、整列隐藏
  mini.setSideAvailability?.({ hasTrades: trades.length > 0, hasDepth: histOrders.length > 0 });
  // 分钟内回放（每 3 秒一帧）：播放时价格线 / 量柱 / 行情条 / 盘口 / 逐笔都按秒级时刻推进
  const replay = createIntradayReplay(series.points, trades);
  // 盘口按时刻回放并按该时刻现价撮合（algorithms/order-book.orderBookAt），播放与 hover 共用并缓存
  const priceAt = new Map((series?.points ?? []).map((p) => [p.time.slice(0, 5), p.price] as const));
  const closePrice = series?.points?.[series.points.length - 1]?.price;
  const depthCache = new Map<string, ReturnType<typeof orderBookAt>>();
  let shownDepthAt = '';
  /** time 为 'HH:MM'（hover 整分钟）或 'HH:MM:SS'（播放 3 秒帧） */
  const setDepthAt = (time: string, lastPrice?: number): void => {
    if (time === shownDepthAt) return;
    shownDepthAt = time;
    let snap = depthCache.get(time);
    if (!snap) {
      // 回放 10 档：depth-book 按当前「五档 / 十档」自行截取，切到十档时不出现空行
      snap = { ...orderBookAt(histOrders, time, lastPrice ?? closePrice, 10), preClose: series?.preClose };
      depthCache.set(time, snap);
    }
    depthBox.setData([snap]);
  };
  // 逐笔按时刻截断：trades 已按时间升序，条数不变时不重设（每秒最多 40 帧也不抖）
  let shownTapeCount = -1;
  const setTapeUntil = (time: string | null): void => {
    let n = trades.length;
    if (time) {
      n = 0;
      while (n < trades.length && (trades[n].time || '') <= time) n += 1;
    }
    if (n === shownTapeCount) return;
    shownTapeCount = n;
    tape.setData(n === trades.length ? trades : trades.slice(0, n));
  };
  const syncSideAt = (i: number | null, step?: number): void => {
    if (i == null) {
      setTapeUntil(null);
      setDepthAt('15:00', closePrice);
      return;
    }
    const k = step ?? replay.steps;
    const time = replay.timeOf(i, k);
    setTapeUntil(time);
    // 播放中逐笔倒序、最新一笔在最上：每帧回到最新一笔。否则往回拖进度时，
    // 十字线联动先按截断前的数据滚动定位，换成截断后的数据后会停在旧位置（如 10:30 时首行仍是 09:35）
    const newest = trades[shownTapeCount - 1]?.time;
    if (newest) tape.scrollToTime?.(newest.slice(0, 5));
    setDepthAt(time, replay.snapshot(i, k)?.price);
  };
  syncSideAt(null);   // 初始：收盘盘口 + 全量逐笔
  // 单击定住的数据点索引：右侧栏按 hover 同款效果回落（盘口回放 + 逐笔高亮定位）
  let pinIndex: number | null = null;
  const pinTime = (): string | null => {
    if (pinIndex == null) return null;
    const t = series?.points?.[pinIndex]?.time?.slice(0, 5) ?? replay.timeOf(pinIndex, replay.steps).slice(0, 5);
    return t && t <= '15:00' ? t : null;
  };
  const showSideAt = (t: string | null): void => {
    setDepthAt(t ?? '15:00', t ? (priceAt.get(t) ?? closePrice) : closePrice);
    tape.setActiveTime?.(t);   // 高亮该分钟并滚动到可见区（follow-crosshair）
  };
  mini.addEventListener(CHART_EVENTS.PINNED_CANDLE_CHANGE, (e: Event) => {
    if (s.histPlayback?.isActive()) return;
    pinIndex = (e as CustomEvent<{ index: number | null }>).detail?.index ?? null;
    showSideAt(pinTime());
  }, { signal: s.coverAbort?.signal });
  // 鼠标划过：盘口与逐笔明细随划过的时间点联动；移出回落到定位点，未定位则回到收盘。
  // 播放期间光标由播放头独占，这里跳过。
  mini.addEventListener(CHART_EVENTS.CROSSHAIR_CHANGE, (e: Event) => {
    if (s.histPlayback?.isActive()) return;
    const item = (e as CustomEvent<{ item?: { time?: string } | null }>).detail?.item;
    const hhmm = item?.time ? item.time.slice(0, 5) : '';
    const t = hhmm && hhmm <= '15:00' ? hhmm : '';
    // hover 时逐笔明细由 <trade-tape> 自身监听十字线高亮；移出后重新设回定位点
    if (!t) showSideAt(pinTime());
    else setDepthAt(t, priceAt.get(t) ?? closePrice);
  }, { signal: s.coverAbort?.signal });
  tape.setViewConfig({
    heads: ['时间', '价格', '成交量', '方向'],
    labelKey: 'side',
    cols: '62px 1fr 1fr 30px',
    colCls: ['', 'num', 'num', 'side'],
    extraKey: null,
  });
  // 侧栏逐笔保持 setData 的滚动模式（setWindow 会覆盖 rows，不能传空数组）
  s.histRows = trades;
  s.histFrom = 0;
  s.histGroups = [];
  applyHistoricalViewState(ctx);
  // 播放控制条：底部独立一条，驱动 mini 的播放头；切离历史分时由 disposeIntradayMini 销毁
  const playback = createHistPlayback({
    ctx,
    signal: s.coverAbort?.signal ?? new AbortController().signal,
    mini: () => s.intradayMini as unknown as PlayableChart | null,
    count: () => series?.points?.length ?? 0,
    steps: replay.steps,
    timeOf: (i: number, k: number) => replay.timeOf(i, k) || '15:00:00',
    snapshot: (i: number, k: number) => replay.snapshot(i, k),
    onFrame: syncSideAt,
    // 进度条两端对齐分时图时间轴（绘图区左右端），进度与图上竖线同位
    axis: () => (s.intradayMini as unknown as { getTimeAxisRect?: () => { left: number; width: number } | null } | null)
      ?.getTimeAxisRect?.() ?? null,
    // 控制条只占左侧主 / 副图列：图表在左列底部预留高度，右侧盘口 / 明细栏保持全高
    reserve: (px: number) => (s.intradayMini as unknown as { setBottomInset?: (v: number) => void } | null)
      ?.setBottomInset?.(px),
    area: () => (s.intradayMini as unknown as {
      getBottomInsetRect?: () => { left: number; top: number; width: number; height: number } | null;
    } | null)?.getBottomInsetRect?.() ?? null,
    // 播放不涉及竞价：开始时关闭竞价段并禁用竞价按钮，退出播放后恢复原状态
    onStart: () => {
      auctionBeforePlay = ctx.config().historicalAuctionEnabled !== false;
      if (auctionBeforePlay) ctx.patchConfig({ historicalAuctionEnabled: false });
      auctionBtn.disabled = true;
      auctionBtn.title = '播放时不涉及集合竞价';
    },
    onDestroy: () => restoreAuction(),
    onExit: () => {
      playback.stop();
      playBtn.disabled = false;
      auctionBtn.disabled = false;
      auctionBtn.title = '';
      if (auctionBeforePlay) ctx.patchConfig({ historicalAuctionEnabled: true });
      auctionBeforePlay = false;
    },
  });
  let auctionBeforePlay = false;
  // 播放中换交易日 / 关闭视图：销毁发生在同步渲染链路内，下一微任务再恢复竞价，避免重入
  const restoreAuction = (): void => {
    if (!auctionBeforePlay) return;
    auctionBeforePlay = false;
    queueMicrotask(() => ctx.patchConfig({ historicalAuctionEnabled: true }));
  };
  // 竞价开关 / 尺寸变化都会改变主图绘图区：随布局重新对齐进度条
  mini.addEventListener(CHART_EVENTS.LAYOUT_CHANGE, () => {
    if (playback.isActive()) playback.align();
  }, { signal: s.coverAbort?.signal });
  body.appendChild(playback.el);   // 放进 .hist-body（定位上下文），由 align() 定位到左列底部预留区
  s.histPlayback = playback;
  playBtn.addEventListener('click', () => {
    // 播放条在「历史明细」展开态被隐藏：先收起明细再进入播放界面，避免点了没反应
    if (ctx.config().historicalTapeExpanded) ctx.patchConfig({ historicalTapeExpanded: false });
    playback.start();
    playBtn.disabled = true;
  }, { signal: s.coverAbort?.signal });
  // 侧栏 tape 自身高度不受 --sw-view-extra 影响，观察它可在布局稳定后自动校准；
  // 配合 fitHistoricalSideTape 的自校正基准，重复触发会收敛到唯一稳定值。
  const sideTape = mini.querySelector('.hist-tape-card trade-tape');
  const win = ctx.root.ownerDocument.defaultView;
  if (sideTape && win) {
    s.sideRO?.disconnect();
    s.sideRO = new win.ResizeObserver(() => fitHistoricalSideTape(ctx));
    s.sideRO.observe(sideTape);
  }
}

/** 与当日逐笔明细一致：按容器宽度分 N 栏，每栏一个 trade-tape 用 setWindow 承接一段连续时间线 */
function buildHistoricalTapeGroups(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  const host = coverRegion(ctx, 'cover-intraday');
  const grid = host?.querySelector('.hist-tape-grid') as HTMLElement | null;
  if (!grid) return;
  const n = detailGroupCount(grid.clientWidth || ctx.root.clientWidth || 900);
  const viewKey = ctx.config().tradeView;
  if (s.histGroups.length !== n || s.histViewKey !== viewKey) {
    s.histViewKey = viewKey;
    grid.replaceChildren();
    s.histGroups = [];
    grid.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    const doc = ctx.root.ownerDocument;
    for (let g = 0; g < n; g += 1) {
      const col = doc.createElement('div');
      col.className = 'group';
      const head = doc.createElement('div');
      head.className = 'group-head';
      const t = doc.createElement('trade-tape') as unknown as TapeApi;
      col.append(head, t);
      grid.appendChild(col);
      t.setViewConfig(tradeViewConfig(ctx, s.histBase));
      t.setWindow([]);
      s.histGroups.push({ head, tape: t });
    }
  }
  // 行高（DETAIL_ROW_H = LAYOUT.rowH）与其它列表一致，不改列表项；
  // 由 fitTapeView 用 --sw-view-extra 校准视口为整数行：既不裁半行，也不在底部留白。
  fitHistoricalTapeColumns(ctx);
  s.histL = Math.max(1, s.histGroups[0]?.tape.visibleRows() || 20);
  updateHistoricalSpacer(ctx, n);
}

/** 展开态多栏：取第一栏 tape 交给 fitTapeView 校准（计数栏已固定高度，不在此调整） */
function fitHistoricalTapeColumns(ctx: WorkspaceContext): void {
  const tape = getState(ctx).histGroups[0]?.tape;
  if (tape) fitTapeView(tape);
}

/** spacer 高度只映射整条时间线的起点/终点，随每栏行数 L 同步更新 */
function updateHistoricalSpacer(ctx: WorkspaceContext, n: number): void {
  const s = getState(ctx);
  const host = coverRegion(ctx, 'cover-intraday');
  const spacer = host?.querySelector('.hist-tape-spacer') as HTMLElement | null;
  if (!spacer) return;
  const tl: Timeline<TradeRow> = { rows: s.histRows, from: s.histFrom, L: s.histL, n };
  spacer.style.height = `${timelineSpacerHeight(tl)}px`;
}

/** 多栏共享全局起始行：每栏截取一段连续时间线，标题标注时间范围与条数 */
function renderHistoricalTapeWindow(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  const n = s.histGroups.length;
  if (!n) return;
  // 每次渲染都按当前视口校准每栏行数：视口高度非 rowH 整数倍时只取可完整显示的行，
  // 否则最后一行下半会被 .view 的 overflow 裁掉（用户反馈的「半行被遮挡」）。
  const measured = Math.max(1, s.histGroups[0].tape.visibleRows() || s.histL);
  if (measured !== s.histL) {
    s.histL = measured;
    updateHistoricalSpacer(ctx, n);
  }
  const L = s.histL;
  const total = s.histRows.length;
  const tl: Timeline<TradeRow> = { rows: s.histRows, from: s.histFrom, L, n };
  const from = clampFrom(tl);
  s.histFrom = from;
  const columns = sliceTimelineColumns({ ...tl, from });
  for (const [g, item] of s.histGroups.entries()) {
    item.tape.setWindow(columns[g].rows);
    item.tape.setAttribute(TAPE_WINDOW_FROM_ATTR, String(from + g * L));  // 选中态按全局记录索引定位
    item.head.textContent = columns[g].title;
  }
  const sc = ctx.root.querySelector('.hist-tape-scroll') as HTMLElement | null;
  if (sc && Math.abs(sc.scrollTop - from * DETAIL_ROW_H) > 1) {
    sc.scrollTop = from * DETAIL_ROW_H;
  }
  const info = ctx.root.querySelector('.hist-tape-info');
  if (info) {
    info.textContent = `共 ${total} 条 · ${n} 栏连续时间线 · 第 ${from + 1}–${Math.min(total, from + n * L)} 条`;
  }
}

/** 收起态侧栏：取 mini 的 [slot=side] tape 交给 fitTapeView 校准 */
function fitHistoricalSideTape(ctx: WorkspaceContext): void {
  const tape = getState(ctx).intradayMini
    ?.querySelector('.hist-tape-card trade-tape') as HistTape | null;
  if (tape) fitTapeView(tape);
}

function applyHistoricalViewState(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  const host = coverRegion(ctx, 'cover-intraday');
  const mini = s.intradayMini;
  if (!host || !mini) return;
  fitHistoricalSideTape(ctx); // 竞价开关 / 展开切换 / 短路路径都保持侧栏严格对齐
  const cfg = ctx.config();
  // 主题切换同步：mini 是独立 <stock-chart>，不继承主图的 setTheme 调用；
  // 必须显式下沉，让 WebGL 色板（ctx.palette）与 mini host 的 --sw-* 与根组件同源。
  const theme = cfg.theme;
  const themeKey = typeof theme === 'string' ? theme : (theme ? 'custom' : 'light');
  if (s.miniTheme !== themeKey) {
    mini.setTheme(theme);
    s.miniTheme = themeKey;
  }
  const auctionOn = cfg.historicalAuctionEnabled !== false;
  mini.setAttribute('auction', auctionOn ? 'on' : 'off');
  const expanded = cfg.historicalTapeExpanded === true;
  host.classList.toggle('hist-tape-expanded', expanded);
  if (expanded) {
    const syncGroups = () => {
      buildHistoricalTapeGroups(ctx);
      renderHistoricalTapeWindow(ctx);
    };
    syncGroups();
    // 展开后布局尺寸才生效，下一帧按真实宽度重算栏数与每栏可见行数；句柄存 State 供释放时取消
    s.histRaf = ctx.root.ownerDocument.defaultView?.requestAnimationFrame?.(syncGroups) ?? null;
  }
  // 日期控件状态：显示值、icon 按钮边界、月历面板（打开时重渲染）
  s.histDateNav?.sync();
  const ha = s.histAvailability;
  const aBtn = host.querySelector<HTMLButtonElement>('#hist-auction-toggle');
  if (aBtn) {
    aBtn.hidden = !!ha && !ha.auction;
    aBtn.textContent = '竞价';   // 状态由 active 高亮表达
    aBtn.classList.toggle('active', auctionOn);
  }
  const tBtn = host.querySelector<HTMLButtonElement>('#hist-tape-toggle');
  if (tBtn) {
    tBtn.hidden = !!ha && !ha.trades;
    // 按钮名固定为「历史明细」，展开态用按下样式表示，悬停提示说明当前操作
    tBtn.textContent = '历史明细';
    tBtn.title = expanded ? '收起历史明细，返回分时图' : '展开该交易日的历史逐笔明细';
    tBtn.setAttribute('aria-pressed', String(expanded));
    tBtn.classList.toggle('active', expanded);
  }
  // 日期控件仅在多日可切换时有意义；「大单透视」入口需要该日逐笔 / 委托数据
  const dateNav = host.querySelector<HTMLElement>('.hist-date-nav');
  // 日期数用实时视图状态判定：注入单日索引时视图可能不重建，缓存的 ha.dates 仍是旧值
  if (dateNav) dateNav.hidden = historicalDates(ctx).length <= 1;
  const boBtn = host.querySelector<HTMLButtonElement>('#hist-big-order');
  // 大单透视由逐笔明细聚合（当日 ds.trades / 历史日 view.trades），不依赖 L2 委托流
  if (boBtn) boBtn.hidden = !!ha && !ha.trades;
}

/** index.html:1615-1626 — 切换视角：连续时间线 / 全景盘口 / 历史分时三态互斥显示 */
function applyDetailMode(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (!s.detailCover) return;
  const set = s.detailSet;
  const body = coverRegion(ctx, 'cover-body');
  body?.classList.toggle('pano-mode', set === 'panorama');
  body?.classList.toggle('intraday-mode', set === 'intraday');
  body?.classList.toggle('bigorder-mode', set === 'bigorder');
  coverRegion(ctx, 'cover-tabs')
    ?.querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => b.classList.toggle('on', b.dataset.set === set));
  syncTradeViewToggle(ctx);
  // 离开大单透视时统一释放 RO / 监听 / rAF；历史分时分支同样需要，
  // 否则旧视图仍持有状态并可能继续改写共用的顶部信息条。
  if (set !== 'bigorder') disposeBigOrder(ctx);
  if (set === 'intraday') renderHistoricalIntraday(ctx);
  else {
    // 切离历史分时：清空 cover-intraday 内残留 DOM（hist-tape-panel 的 scroll 监听已绑
    // coverAbort.signal，此处只清 DOM 节点，避免隐藏视图残留）
    coverRegion(ctx, 'cover-intraday')?.replaceChildren();
    disposeIntradayMini(ctx);
    if (set === 'panorama') renderPanorama(ctx);
    else if (set === 'bigorder') renderBigOrderView(ctx);
    else buildDetailGroups(ctx);
  }
}

/**
 * index.html:1628-1634 — 切换数据集。
 * 与原页面唯一差异：cover 尚未创建时也把 set 记入状态（openDetail 无 set 参数，set 由状态/config 驱动）。
 */
function switchDetailSet(ctx: WorkspaceContext, set: DetailSet): void {
  const s = getState(ctx);
  if (set === s.detailSet) return;
  s.detailSet = set;
  if (set !== 'intraday') s.detailFrom = 0; // 历史分时不参与虚拟滚动，跳过窗口重置
  if (!s.detailCover) return;
  s.detailCover.setDetailSet?.(set); // 容器同步 set / pano-mode / intraday-mode / 布局快照
  applyDetailMode(ctx);
}

/**
 * index.html:1275-1279 + 1884-1889 — tape-scroll 应用：数据/覆盖视图就绪后把多组视图
 * 统一滚到指定像素；panorama 视角不应用（与原条件一致）。未就绪时保留 pendingScroll 等待下次。
 */
function applyPendingScroll(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (s.pendingScroll == null) return;
  if (!s.detailCover || !s.allTrades.length) return;
  // 全景 / 历史分时均为独立视图，不参与连续时间线虚拟滚动
  if (s.detailSet !== 'panorama' && s.detailSet !== 'intraday') {
    s.detailFrom = Math.max(0, Math.floor(s.pendingScroll / DETAIL_ROW_H));
    s.detailCover.setWindow?.(s.detailFrom, detailRows(ctx).length);
    renderDetailWindow(ctx);
  }
  s.pendingScroll = null;
}

/** index.html:1682-1688 — 关闭覆盖视图：断 RO、解绑 cover 内事件、remove 触发容器自清 */
export function closeDetail(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  disposeIntradayMini(ctx); // 释放覆盖视图内独立分时图的 WebGL context
  disposeBigOrder(ctx);
  setHeadOverride(ctx, null);   // 页头恢复主图实时数据
  getState(ctx).histSubplots = null;   // 下次打开历史分时按主图配置重新开始
  getState(ctx).histAvailability = null;
  s.coverRO?.disconnect();
  s.coverRO = null;
  s.coverAbort?.abort();
  s.coverAbort = null;
  s.detailCover?.remove(); // 容器 disconnectedCallback 自清 RO / 监听 / 状态
  s.detailCover = null;
  s.coverTapes = [];
}

/**
 * index.html:1261-1281 — 数据到达后刷新详情：trend 派生 / orderMix / tape.setData /
 * detailCover 的 setWindow + applyDetailMode + pendingScroll。数据一律从 ctx.data() 现场取。
 */
function bindDataset(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  const ds = ctx.data();
  // 逐笔涨跌口径：以上一笔成交价为基准，首行对昨收；涨 1 / 跌 -1 / 平 0
  const preClose = ds?.manifest.preClose ?? 0;
  const trades = (ds?.trades || []) as TradeTick[];
  s.allTrades = withOrderRuns(withTradeTrend(trades, preClose));
  s.allOrders = (ds?.orders || []) as unknown as OrderRecord[];
  const cnt = (a: string): number => s.allOrders.filter((o) => o.action === a).length;
  s.orderMix = ` · NEW ${cnt('NEW')} / FILL ${cnt('FILL')} / CANCEL ${cnt('CANCEL')}`;
  tapeOf(ctx)?.setData(s.allTrades);
  if (s.detailCover) {
    s.detailCover.setWindow?.(s.detailFrom, detailRows(ctx).length); // 数据到达后刷新容器 totalRows / spacerHeight
    applyDetailMode(ctx); // 数据到达后按当前视角重建（时间线或全景盘口）
    applyPendingScroll(ctx);
  }
}


/** index.html:1690-1706 — 明细卡片停放：分时挂进图表右列，K 线回 hidden 寄主并复位展开状态 */
function placeTape(ctx: WorkspaceContext, mode: ChartMode): void {
  const s = getState(ctx);
  const card = el(ctx, 'tape-card');
  const home = el(ctx, 'tape-home');
  if (!card || !home) return;
  const intraday = mode === 'intraday';
  // 历史分时「确有数据」时（含 K 线模式）才保留覆盖视图；读不到数据一律按常规逻辑收起
  const histActive = hasHistoricalSeries(ctx, ctx.config().historicalIntradayDate);
  // 底部条可见性在任何 setSideExpanded / syncSideBars 之前确定，避免 footerH 时序偏差
  const btn = el(ctx, 'tape-detail');
  if (btn) btn.hidden = !intraday || !s.sideExpanded;
  // K 线模式关闭覆盖视图、回到 hidden 寄主，并复位十档展开状态
  if (!intraday) {
    if (!histActive) closeDetail(ctx);
    applySideExpanded(ctx, false);
  }
  // 挂载点经组件公开 API 收口，页面不再接触内部节点
  const chart = chartApi(ctx);
  if (intraday) chart.attachDetailCard?.(card);
  else chart.detachDetailCard?.(card, home);
  card.classList.toggle('tape-in-side', intraday);
}

/**
 * index.html:1636-1680 — 打开覆盖视图：创建 <detail-canvas> → chart.attachCover(cover)，
 * 绑定三个 data-set 按钮 / 返回按钮 / 滚动联动，并起 ResizeObserver。
 * 已打开时保持幂等（set 由 syncDetail / switchDetailSet 维护，不重复绑定 cover 内事件）。
 */
export function openDetail(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (s.detailCover) return;
  s.detailFrom = 0;
  // 容器自身即 .detail-cover：connectedCallback 建骨架、起 RO、产出首份布局快照
  const cover = ctx.root.ownerDocument.createElement('detail-canvas') as unknown as CoverApi;
  s.detailCover = cover;
  chartApi(ctx).attachCover?.(cover);
  // 同步容器状态（数据可能稍后由 bindDataset 到达，届时再刷新 setWindow）
  cover.setDetailSet?.(s.detailSet);
  cover.setWindow?.(s.detailFrom, detailRows(ctx).length);

  // cover 内事件单独一个 AbortController，closeDetail 时统一解绑
  s.coverAbort = new AbortController();
  const signal = s.coverAbort.signal;
  // data-set 按钮 / 返回按钮 / 滚动联动；tab 的显隐与可用态由 syncCoverTabs 统一维护
  syncCoverTabs(ctx);
  coverRegion(ctx, 'cover-tabs')
    ?.querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => {
      b.addEventListener('click', () => {
        if (b.disabled) return;
        const set = (b.dataset.set || 'trades') as DetailSet;
        // 尚未选中交易日时进入「历史分时」：默认打开最近一个有数据的交易日（先写日期再切 tab）
        if (set === 'intraday' && !hasHistoricalSeries(ctx, ctx.config().historicalIntradayDate)) {
          const dates = historicalDates(ctx);
          const remembered = lastHistoricalDate(ctx);
          // 返回图表 / 切页签后再次进入：优先回到上次查看的交易日，保住该日的缩放与平移
          const latest = remembered && dates.includes(remembered) ? remembered : dates.at(-1);
          if (!latest) return;
          ctx.patchConfig({ historicalIntradayDate: latest, tapeSet: set });
          switchDetailSet(ctx, set);
          return;
        }
        switchDetailSet(ctx, set);
        ctx.patchConfig({ tapeSet: set }); // 输出配置变更（不直接改全局）
      }, { signal });
    });
  coverRegion(ctx, 'cover-view')
    ?.querySelectorAll<HTMLButtonElement>('button')
    .forEach((b) => b.addEventListener('click', () => {
      const view = b.dataset.view === 'match' ? 'match' : 'list';
      if (view !== ctx.config().tradeView) ctx.patchConfig({ tradeView: view });
    }, { signal }));
  coverRegion(ctx, 'cover-back')?.addEventListener('click', () => {
    closeDetail(ctx);
    // 返回图表即取消选中的历史交易日，避免 histActive 守卫重新打开覆盖视图
    ctx.patchConfig({ tapePlacement: 'side', historicalIntradayDate: null });
  }, { signal });
  const sc = coverRegion(ctx, 'cover-scroll');
  sc?.addEventListener('scroll', () => {
    const f = Math.floor(sc.scrollTop / DETAIL_ROW_H);
    if (f === s.detailFrom) return;
    s.detailFrom = f;
    cover.setWindow?.(s.detailFrom, detailRows(ctx).length);
    renderDetailWindow(ctx);
    // 滚动是连续瞬时视图状态，不 patchConfig（避免主元素全量 sync 造成回环/重建）。
    // tapeScroll 作为初始输入由 syncDetail 统一消费。
  }, { signal });

  // 宽度/高度变化导致栏数或每栏可见行数变化时重建，保留当前时间窗口起点
  s.coverRO = new ResizeObserver(() => {
    // 全景 / 历史分时均为独立视图，不参与连续时间线的栏数 / 可见行数重算
    if (!s.detailCover || s.detailSet === 'panorama' || s.detailSet === 'intraday') return;
    const n = detailGroupCount(s.detailCover.clientWidth);
    const L = Math.max(1, s.coverTapes[0]?.tape.visibleRows() || 20);
    if (n !== Number(s.detailCover.dataset.groups)) buildDetailGroups(ctx);
    else if (L !== s.detailL) {
      s.detailL = L;
      updateDetailSpacer(ctx);
      renderDetailWindow(ctx);
    }
  });
  s.coverRO.observe(cover);
  // 共享上方工具栏按统一几何补差：所有 tab 的 .cover-bar 严格等高，
  // 且列表视口恰好是整行高；展开态多栏再由 fitHistoricalTapeColumns → fitTapeView 校准。
  fitCoverBar(ctx);
  applyDetailMode(ctx);
}


/**
 * data / config 变化后的全量刷新：派生数据 → 停放布局 → 侧栏展开 → 覆盖视图开关/set →
 * 应用滚动。全部动作幂等，供主元素在每次 config-change 时调用。
 */
export function syncDetail(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  const config = ctx.config();

  // tape-scroll：仅当配置变化时置 pendingScroll，由 applyPendingScroll 在就绪后应用
  if (config.tapeScroll > 0 && config.tapeScroll !== s.appliedScroll) {
    s.pendingScroll = config.tapeScroll;
    s.appliedScroll = config.tapeScroll;
  }

  // 数据派生 + detailCover 刷新 + pendingScroll（bindDataset 内的详情部分）
  bindDataset(ctx);

  // placeTape：按 mode 停放明细卡片
  placeTape(ctx, config.mode);

  // tape-side / tape-zoom 的侧栏一级展开（仅分时）
  const intraday = config.mode === 'intraday';
  const expand = intraday && (config.tapeZoom > 0 || config.tapePlacement === 'detail');
  applySideExpanded(ctx, expand);

  // 覆盖视图开关：仅当该交易日确有历史分时数据才进入「历史分时」界面；
  // 读不到数据时组件内给一次「无数据」提示，不打开覆盖视图、不切到该 tab。
  const requestedDate = config.historicalIntradayDate;
  const histActive = hasHistoricalSeries(ctx, requestedDate);
  // Level-2 数据缺失：依赖委托流 / 十档全景的视图不可用，回退到逐笔明细并给轻提示，
  // 与「历史分时无数据」同一套前置拦截，避免出现「共 0 条」的空界面。
  const ds = ctx.data();
  const l2Blocked = config.tapeSet === 'orders' ? !(ds?.orders?.length)
    : config.tapeSet === 'panorama' ? !ds?.depthFull : false;
  if (requestedDate && !histActive) notifyNoHistoricalData(ctx, requestedDate);
  else if (l2Blocked) showNotice(ctx, `l2-${config.tapeSet}`,
    config.tapeSet === 'orders'
      ? '需 Level-2 逐笔委托数据 · 已返回逐笔明细'
      : '需 Level-2 十档全景数据 · 已返回逐笔明细');
  else clearNotice(ctx);
  const effectiveSet = (config.tapeSet === 'intraday' && !histActive) || l2Blocked
    ? 'trades' : config.tapeSet;
  if (histActive) {
    applyHistoricalViewState(ctx);
    // 首次打开落在「历史分时」tab。已打开时页签以配置为准：工具栏「历史分时 / 大单透视」按钮、
    // 双击 K 线都只写 tapeSet，若当前页签不同（如在大单透视中点历史分时，或反之）→ 切到配置指定的页签。
    // 页签点击是「先 switchDetailSet 再写配置」，到这里 s.detailSet 已与配置一致，不会被打回。
    if (!s.detailCover) {
      s.detailSet = 'intraday';
      openDetail(ctx);
    } else if (s.detailSet !== effectiveSet) {
      switchDetailSet(ctx, effectiveSet);
    }
  } else {
    // 覆盖视图承载的都是交易日级数据（逐笔 / 挂单 / 全景 / 大单），与主图模式无关：K 线下同样可用
    const open = isCoverOpen(ctx);
    if (open) {
      if (s.detailCover) switchDetailSet(ctx, effectiveSet);
      else {
        s.detailSet = effectiveSet;
        openDetail(ctx);
      }
    } else {
      closeDetail(ctx);
      s.detailSet = effectiveSet;
    }
  }

  if (s.detailCover) syncCoverTabs(ctx);
  // 逐笔展示模式切换：当日多栏按新列配置重建（历史多栏在 buildHistoricalTapeGroups 内按 histViewKey 重建）
  if (s.detailCover && s.detailSet === 'trades' && s.renderedTradeView !== config.tradeView) {
    buildDetailGroups(ctx);
  }
  syncTradeViewToggle(ctx);
  // 大单透视：日期 / 门槛 / 方向 / 量额等配置变化后刷新（同一数据集只刷新动态部分）
  if (s.detailCover && s.detailSet === 'bigorder') renderBigOrderView(ctx);

  // 覆盖视图刚创建、数据已就绪时立即应用 tape-scroll（对应原 1884-1889）
  applyPendingScroll(ctx);
  syncCoverHead(ctx);
  syncDetailRowSelection(ctx);   // 多栏重建 / 虚拟滚动后复原选中行（独立 lifecycle 模块）
}

/** 覆盖视图各 tab 的页头标题 */
const COVER_HEAD_LABEL: Readonly<Record<string, string>> = {
  trades: '逐笔明细', orders: '全部挂单', panorama: '全景盘口',
};

/**
 * 覆盖视图打开期间的页头（单一入口，每次 syncDetail 末尾调用）：
 * - 逐笔明细 / 全部挂单 / 全景盘口：属当日分时数据，沿用分时收盘页头，标题换为对应 tab 名；
 * - 历史分时：所选交易日的开 / 高 / 低 / 收；大单透视：与历史分时同样式，日期取大单透视当前查看日，
 *   标题为「大单透视」；
 * - 覆盖视图关闭：恢复主图实时页头。
 */
function syncCoverHead(ctx: WorkspaceContext): void {
  const s = getState(ctx);
  if (!s.detailCover) { setHeadOverride(ctx, null); return; }
  const set = s.detailSet;
  const date = ctx.config().historicalIntradayDate;
  const head = set === 'intraday' ? (date ? historicalDayHead(ctx, date) : null)
    : set === 'bigorder' ? dayHeadAs(ctx, bigOrderViewDate(ctx), '大单透视')
      : intradayCloseHead(ctx, COVER_HEAD_LABEL[set] ?? '分时');
  setHeadOverride(ctx, head);
}

/** 绑定持久事件（chart / tape-card / book），返回清理函数（解绑 + 断 RO） */
export function mountDetail(ctx: WorkspaceContext): () => void {
  const s = getState(ctx);
  s.controller = new AbortController();
  const signal = s.controller.signal;
  const book = bookOf(ctx);
  mountBigOrderEntry(ctx, signal);
  const cleanupRowSelection = mountDetailRowSelection(ctx, signal);

  // index.html:1246-1250 — depth-scenario-change → book.setData([depth]) + renderPanorama()
  ctx.chart.addEventListener(CHART_EVENTS.DEPTH_SCENARIO_CHANGE, (e: Event) => {
    const { depth } = (e as CustomEvent<{ depth: Record<string, unknown> | null }>).detail;
    if (depth) book?.setData?.([depth]);
    const st = getState(ctx);
    if (st.detailCover && st.detailSet === 'panorama') renderPanorama(ctx);
  }, { signal });

  // index.html:1253-1259 — 唯一的 depth-unit-change 消费点：同步十档盘口与全景视图；
  // 不再回调 chart.setDepthUnit（否则事件回环）。demo-bar 下拉不在 root 内，防御式可选同步。
  ctx.chart.addEventListener(CHART_EVENTS.DEPTH_UNIT_CHANGE, (e: Event) => {
    const unit = (e as CustomEvent<{ unit: DepthUnit }>).detail.unit === 'amount'
      ? 'amount'
      : 'volume';
    book?.setUnit?.(unit);
    const sel = el<HTMLSelectElement>(ctx, 'sel-depth-unit');
    if (sel) sel.value = unit;
    const st = getState(ctx);
    if (st.detailCover && st.detailSet === 'panorama') renderPanorama(ctx);
  }, { signal });

  // index.html:1324-1327 — 数据就绪刷新详情（数据源改为 ctx.data()）
  ctx.chart.addEventListener(CHART_EVENTS.DATASET_READY, () => bindDataset(ctx), { signal });

  // index.html:1708-1716 — 侧栏明细点击：底部条打开覆盖视图，其余区域切换一级展开
  const tapeCard = el(ctx, 'tape-card');
  if (tapeCard) {
    tapeCard.addEventListener('click', (e: Event) => {
      const card = e.currentTarget as HTMLElement;
      if (!card.classList.contains('tape-in-side')) return;
      const target = e.target as Element | null;
      if (target?.closest('#tape-detail')) {
        // 「返回图表」会清空选中的历史交易日；再次打开明细时回到上次查看的日期，
        // 历史分时 mini 随之重建并由状态仓库恢复缩放 / 平移。
        const remembered = lastHistoricalDate(ctx);
        if (!ctx.config().historicalIntradayDate && remembered
          && hasHistoricalSeries(ctx, remembered)) {
          ctx.patchConfig({ historicalIntradayDate: remembered, tapeSet: 'intraday' });
        }
        openDetail(ctx);
        ctx.patchConfig({ tapePlacement: 'detail' });
        return;
      }
      const st = getState(ctx);
      const next = !st.sideExpanded;
      applySideExpanded(ctx, next);
      ctx.patchConfig({ tapeZoom: next ? 1 : 0 });
    }, { signal });
  }

  // index.html:1718 — 十档盘口标题条的「全景盘口」入口：直接打开全景委托簿覆盖视图
  book?.addEventListener(CHART_EVENTS.VIEW_PANORAMA, () => {
    switchDetailSet(ctx, 'panorama');
    openDetail(ctx);
    ctx.patchConfig({ tapeSet: 'panorama', tapePlacement: 'detail' });
  }, { signal });

  // 初始渲染（对应页面启动时的同步）
  syncDetail(ctx);

  return () => {
    s.controller.abort(); // 解绑全部持久事件
    cleanupRowSelection();
    closeDetail(ctx);     // 断 RO、解绑 cover 内事件、remove 覆盖视图
  };
}

/* ------------------------------------------------------------------ 侧栏数据生命周期 */

/**
 * depth-book / trade-tape 单独启用时（不挂载 detail lifecycle）仍需的基础数据填充 + 数据事件。
 * 刻意与 mountDetail 的覆盖视图 / 多栏时间线 / 历史分时 / 全景盘口状态机解耦：
 * 只负责 #book.setData / #tape.setData 及它们的刷新事件，不重复 detail 生命周期的完整逻辑。
 * 每 root 一份 AbortController；depth 与 tape 两个 lifecycle 共用时幂等去重，full 不重复绑定。
 */
const sideDataControllers = new WeakMap<HTMLElement, AbortController>();

/** 现场从 ctx.data() / ctx.detailData() 取数，填充 #tape / #book（幂等，不改入参）。 */
export function syncSideData(ctx: WorkspaceContext): void {
  const ds = ctx.data();
  const preClose = ds?.manifest?.preClose ?? 0;
  tapeOf(ctx)?.setData(withTradeTrend((ds?.trades ?? []) as TradeTick[], preClose));
  const snap = ctx.detailData().depth ?? null;
  const book = bookOf(ctx);
  book?.setData?.(snap ? [snap] : null);
  // 「全景盘口 →」入口只在全景盘口模块启用时出现
  (book as unknown as HTMLElement | null)?.setAttribute?.('panorama', moduleOn(ctx, 'panorama') ? 'on' : 'off');
}

/** 绑定侧栏数据刷新事件并做一次初始填充；返回清理函数（abort + 注销幂等标记）。 */
export function mountSideData(ctx: WorkspaceContext): () => void {
  const root = ctx.root;
  // 同一 root 已挂载（depth + tape 两个 lifecycle 共用）：返回空清理，避免 full 重复绑定。
  if (sideDataControllers.has(root)) return () => {};
  const controller = new AbortController();
  sideDataControllers.set(root, controller);
  const signal = controller.signal;
  const book = bookOf(ctx);

  // index.html:1246-1281 — 数据到达 / 盘口场景 / 盘口单位：只同步侧栏两个组件的数据。
  ctx.chart.addEventListener(CHART_EVENTS.DATASET_READY, () => syncSideData(ctx), { signal });
  ctx.chart.addEventListener(CHART_EVENTS.DEPTH_SCENARIO_CHANGE, (e: Event) => {
    const { depth } = (e as CustomEvent<{ depth: Record<string, unknown> | null }>).detail;
    if (depth) book?.setData?.([depth]);
  }, { signal });
  ctx.chart.addEventListener(CHART_EVENTS.DEPTH_UNIT_CHANGE, (e: Event) => {
    const unit = (e as CustomEvent<{ unit: DepthUnit }>).detail.unit === 'amount' ? 'amount' : 'volume';
    book?.setUnit?.(unit);
  }, { signal });

  syncSideData(ctx); // 初始填充（数据可能已在 mount 之前就绪）

  return () => {
    controller.abort();
    sideDataControllers.delete(root);
  };
}
