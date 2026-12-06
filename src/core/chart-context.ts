// ChartContext：viewport / priceScale / crosshair / 色板 / 计算引擎的单一真源。
// 三列两行区域规划：
//   左列 = 开盘集合竞价 9:15–9:25（上价格 / 下挂单量+成交量），仅分时且开启时显示
//   中列 = 上主图（连续竞价 9:30–15:00 或 K 线）+ 右端尾盘竞价 14:57–15:00 放大列 + 下多个副图
//   右列 = 上筹码峰横条（K 线且开启）+ 下筹码统计；分时模式右列给十档盘口
import { minZoomCount, isCurveMode } from './zoom';
import { BUILTIN_SUBPLOT_INDICATORS, isSubplotIndicator, subplotVisibleIn } from './subplot-indicators';
import { PALETTE, AXIS_GUTTER_L, AXIS_GUTTER_R, withPalette } from '../types';
import { buildPhaseGeometry } from './auction-layer';
import { DEFAULT_MACD_PARAMS, resolveMACDParams } from './indicator-params';
import { HALF_HOUR_MARKS, TIME } from './market-constants';
import { emitEvent, CHART_EVENTS } from '../events';
import { createComputeEngine } from '../compute/engine';
import { WebGL2Renderer } from '../gl/renderer';
import { PERIODS, PERIOD_LABEL, DEFAULT_PERIOD, periodMeta, buildBars } from './bar-aggregator';
import { MainCanvasLayout } from '../architecture/main-canvas-layout';
import { buildBottomBatches, buildTopBatches } from '../architecture/canvas-decoration';
import type { DecorationContext } from '../architecture/canvas-decoration';
import type { ChartMode, ChipMode, IntradayPoint, AuctionPoint, Bar, Palette, MACDParams, MAConfig, SubplotConfig, SubplotLayout, SideRect, PriceScale, NumericInput, ChartDataset, Manifest, PaneElementLike, ChartContextFacade } from '../types';
import type { StockChart } from '../elements/stock-chart';
import type { JsComputeEngine, WasmComputeEngine } from '../compute/engine';
import type { LayoutInput, PaneSlot, LayoutSnapshot } from '../architecture/types';

type Rect = { x: number; y: number; w: number; h: number };
type SpanFn = (x: number, y: number, text: string, color?: string, bar?: unknown, align?: string) => string;
interface Tick { x: number; text: string; }
interface SegmentOverlayConfig {
  r: Rect;
  v: Rect | null;
  pts: AuctionPoint[];
  title: string;
  ticks: Tick[];
  hover: number | null;
  hoverTitle: string;
  floatLeft: boolean;
  basePrice: number;
  pctLabel: string;
  phaseOf: (p: AuctionPoint) => string;
  compact?: boolean;
}
interface GeometryBatch { rect: Rect | null; vertices: number[]; }
interface HalfHourMark { x: number; time: string; tradeDate: string; dayStart: boolean; }
interface PriceAxisValue { price: number; pct: number | null; }
interface PriceAxisPane extends PaneElementLike {
  axisValueAt?: (py: number, ctx: ChartContext) => PriceAxisValue | null;
}
interface ValueAxisPane extends PaneElementLike {
  axisValueAt?: (py: number) => string | null;
}

/** 副图可切换的指标（computeIndicator 支持的全部类型） */
/** 内置副图指标（向后兼容常量）；扩展指标经 registerSubplotIndicator 注册，用 subplotIndicatorIds() 枚举 */
export const SUBPLOT_INDICATORS = BUILTIN_SUBPLOT_INDICATORS;

/** 默认均线配置（用工厂函数避免共享引用） */
const defaultMA = (palette = PALETTE) => [
  { period: 5, color: palette.avg },
  { period: 20, color: palette.chipLoss },
];

/** 竞价段 overlay：标题 / 时间轴 / 成交量纵轴刻度 / hover 浮层与时间高亮 */
function segmentOverlay(ctx: ChartContext, parts: string[], span: SpanFn, cfg: SegmentOverlayConfig): string {
  const { r, pts, title, ticks, hover, hoverTitle, basePrice, pctLabel, phaseOf, floatLeft,
    compact } = cfg;
  // 竞价段不再显示「集合竞价」标题条；窄段（尾盘竞价）同样不显示，避免与右坐标栏挤压
  // 时间范围由下方刻度承担，不再重复标文字
  if (!compact && title) parts.push(span(r.x + 3, r.y + 2, title, PALETTE.textMuted, true));
  ticks.forEach((t: Tick) => parts.push(span(t.x, r.y + r.h - 16, t.text, PALETTE.textMuted)));   // 与主图时间轴同一基线

  // 竞价量柱与第一个成交量副图共用全局左坐标栏刻度，这里不再单独标数字刻度
  if (hover == null || !pts[hover]) return '';
  const popup: string[] = [];
  const p = pts[hover];
  const pct = ((p.virtualPrice - basePrice) / basePrice) * 100;
  // 固定宽度 + 分区卡片：标题/状态胶囊、主价格区、两列对齐的指标区；色点代替「（红）」文字
  const side = p.unmatchedSide === 1 ? { text: '买方堆积', color: 'var(--sw-up,#E24B4A)' }
    : p.unmatchedSide === 2 ? { text: '卖方堆积', color: 'var(--sw-down,#1D9E75)' }
      : { text: '无未匹配', color: 'var(--sw-muted,#9AA3AF)' };
  const phaseText = phaseOf(p), canCancel = phaseText === '可撤单时段';
  const phaseBg = canCancel ? 'var(--sw-panel,#EAF2FE)' : 'var(--sw-panel,#F1F2F4)';
  const phaseColor = canCancel ? 'var(--sw-link,#1B5FBF)' : 'var(--sw-muted,#6B7280)';
  const bx = Math.round(floatLeft ? r.x - 236 : r.x + r.w + 8), by = Math.round(r.y + 34);
  const pctColor = pct >= 0 ? 'var(--sw-up,#E24B4A)' : 'var(--sw-down,#1D9E75)';
  const num = 'font-variant-numeric:tabular-nums';
  popup.push(`<div style="position:absolute;left:${bx}px;top:${by}px;width:232px;box-sizing:border-box;background:var(--sw-bg,#fff);border:1px solid var(--sw-line,#DDE2E8);border-radius:8px;padding:10px 12px;pointer-events:none;box-shadow:0 6px 18px rgba(31,35,41,.10);font:11px/1.5 system-ui,-apple-system,sans-serif;color:var(--sw-text,#1F2329)">`
    + `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span style="font-size:12px;font-weight:500">${hoverTitle} <span style="color:var(--sw-muted,#6B7280);font-weight:400;${num}">${p.time}</span></span>`
    + `<span style="flex:0 0 auto;font-size:10px;padding:1px 6px;border-radius:4px;background:${phaseBg};color:${phaseColor}">${phaseText}</span></div>`
    + `<div style="font-size:10px;color:var(--sw-muted,#9AA3AF);margin-top:2px">示意撮合 · 9:15–9:24 虚拟量历史不留存</div>`
    + `<div style="margin:8px 0;padding:8px 0;border-top:1px solid var(--sw-line,#EEF0F3);border-bottom:1px solid var(--sw-line,#EEF0F3)">`
    + `<div style="display:flex;align-items:baseline;justify-content:space-between"><span style="color:var(--sw-muted,#6B7280)">虚拟撮合价</span><b style="font-size:16px;font-weight:500;${num}">${p.virtualPrice.toFixed(2)}</b></div>`
    + `<div style="display:flex;align-items:baseline;justify-content:flex-end;gap:6px;margin-top:2px"><span style="color:${pctColor};font-weight:500;${num}">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</span><span style="color:var(--sw-muted,#9AA3AF);font-size:10px">${pctLabel}</span></div></div>`
    + `<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px">`
    + `<span style="color:var(--sw-muted,#6B7280)">匹配量</span><b style="text-align:right;font-weight:500;${num}">${p.matchedQty.toLocaleString('zh-CN')} 手</b>`
    + `<span style="color:var(--sw-muted,#6B7280)">未匹配量</span><b style="text-align:right;font-weight:500;${num}">${p.unmatchedQty.toLocaleString('zh-CN')} 手</b>`
    + `<span style="color:var(--sw-muted,#6B7280)">挂单方向</span><span style="text-align:right"><i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${side.color};margin-right:5px"></i>${side.text}</span></div></div>`);
  const hx = r.x + ((hover + 0.5) / pts.length) * r.w;
  popup.push(`<span style="position:absolute;left:${Math.round(hx - 23)}px;top:${Math.round(r.y + r.h - 14)}px;background:var(--sw-text,#1F2329);color:var(--sw-bg,#fff);padding:1px 4px;border-radius:3px;font:10px/1.3 system-ui,-apple-system,sans-serif;pointer-events:none">${p.time}</span>`);
  return popup.join('');
}

export class ChartContext {
  declare host: StockChart;
  declare canvas: HTMLCanvasElement;
  declare overlay: HTMLDivElement | null;
  declare renderer: WebGL2Renderer | null;
  declare compute: JsComputeEngine | WasmComputeEngine;
  declare palette: Palette;
  declare dataset: ChartDataset | null;
  declare size: { w: number; h: number } | null;
  declare mode: ChartMode;
  declare period: string;
  declare barsCache: Map<string, Bar[]>;
  declare panes: PaneElementLike[];
  declare viewport: { start: number; end: number };
  declare priceScale: { min: number; max: number; pre?: number; dev?: number; symmetrical?: boolean };
  declare crosshair: number | null;
  /** 单击定住的数据点索引（K 线 / 分时 / 历史分时通用）；hover 优先，划出后回落到它 */
  declare pinnedCandle: number | null;
  declare auctionHover: number | null;
  declare closingHover: number | null;
  declare chipMode: ChipMode;
  declare maConfig: MAConfig[];
  declare macdParams: MACDParams;
  declare firstSubPane: PaneElementLike | null;
  declare infoBars: SubplotLayout[];
  declare pointer: { x: number; y: number } | null;
  declare auctionEnabled: boolean;
  declare chipsEnabled: boolean;
  /** K 线跳空缺口标注开关 */
  declare gapsEnabled: boolean;
  declare sideStatsActive: boolean;
  /** 历史分时播放头（分时点下标；null = 未播放） */
  declare playhead: number | null;
  /** 播放头所在分钟的分钟内快照（每 3 秒一帧）；null 表示该分钟已完整 */
  declare playheadPartial: IntradayPoint | null;
  /** 播放头所在分钟是否仍在推进（未走完）：未走完时非量额副图只画已完成分钟 */
  declare playheadLive: boolean;
  declare intradayDays: number;
  declare isMultiDay: boolean;
  declare intradayBasePrice: number | null;
  declare openAuction: AuctionPoint[];
  declare closeAuction: AuctionPoint[];
  declare auctionPriceRect: Rect | null;
  declare auctionVolumeRect: Rect | null;
  declare closingPriceRect: Rect | null;
  declare closingVolumeRect: Rect | null;
  declare closingW: number;
  declare mainH: number;
  /** 副图区域占左列可用高度的比例（0.15–0.85，默认 0.5）；分隔条拖动编辑 */
  declare subplotRatio: number;
  declare sideRect: SideRect | null;
  declare frame: number;
  declare dirty: boolean;
  declare overlayHTML: string;
  declare popupHTML: string;
  declare layoutSnapshot: LayoutSnapshot | null;
  private readonly canvasLayout = new MainCanvasLayout();
  constructor(host: StockChart) {
    this.host = host;
    this.canvas = host.canvas!;
    this.overlay = host.overlay;
    this.renderer = new WebGL2Renderer(this.canvas);
    this.compute = createComputeEngine();
    this.palette = { ...PALETTE };   // 实例色板；渲染帧内临时生效，不污染全局
    this.dataset = null;
    this.size = null;
    this.mode = 'candle';
    this.period = DEFAULT_PERIOD;     // K 线默认日 K，见 PERIODS
    this.barsCache = new Map();       // 各周期聚合结果缓存
    this.panes = [];
    this.viewport = { start: 0, end: 0 };
    this.priceScale = { min: 0, max: 0 };
    this.crosshair = null;
    this.pinnedCandle = null;
    this.auctionHover = null;         // 开盘竞价列 hover 索引
    this.closingHover = null;         // 尾盘竞价段 hover 索引
    this.chipMode = 'histogram';
    this.maConfig = defaultMA(this.palette);      // K 线均线配置的单一真源（取实例色板）
    this.macdParams = { ...DEFAULT_MACD_PARAMS };   // MACD 参数单一真源，默认通达信 (12,26,9)
    this.firstSubPane = null;         // 当前第一个可见副图（类型可编辑，VOL 时与竞价列共用刻度）
    this.infoBars = [];               // 各副图上方信息栏的位置与指标
    this.pointer = null;              // 鼠标精确像素位置 {x,y}，坐标轴定位标签以它为中心
    this.auctionEnabled = true;       // 同时控制开盘 / 尾盘两段竞价
    this.chipsEnabled = true;
    this.gapsEnabled = true;
    this.sideStatsActive = false;
    this.playhead = null;
    this.playheadPartial = null;
    this.playheadLive = false;
    this.intradayDays = 1;            // 分时天数：1 = 单日（默认），>1 = 多日拼接
    this.isMultiDay = false;          // 多日场景：竞价段不展示
    this.intradayBasePrice = null;    // 分时价格轴基准：单日昨收 / 多日当前显示（末）交易日昨收
    this.openAuction = [];
    this.closeAuction = [];
    this.auctionPriceRect = null;
    this.auctionVolumeRect = null;
    this.closingPriceRect = null;
    this.closingVolumeRect = null;
    this.closingW = 0;
    this.mainH = 0;                   // 主图区 / 副图区分界的 y 坐标
    this.subplotRatio = 0.5;          // 主 / 副图默认各占一半
    this.sideRect = null;
    this.frame = 0;
    this.dirty = false;
    this.overlayHTML = '';
    this.popupHTML = '';
    this.layoutSnapshot = null;
  }

  registerPane(el: PaneElementLike) {
    if (!this.panes.includes(el)) this.panes.push(el);
    this.applyLayout();
  }
  unregisterPane(el: PaneElementLike) { this.panes = this.panes.filter((p) => p !== el); this.applyLayout(); }

  emit(name: string, detail?: unknown) {
    emitEvent(this.host, name, detail);
  }

  // ---------------------------------------------------------------- 受控状态写入
  // 所有外部（组件层 / 页面层）对 ctx 状态的修改都必须走这里；core 内部仍直接赋值。
  /** 初始化配置：仅 connectedCallback 使用，数据未就绪，不 emit / 不重绘 */
  configure({ mode, auctionEnabled, chipsEnabled, gapsEnabled }: { mode?: string; auctionEnabled?: boolean; chipsEnabled?: boolean; gapsEnabled?: boolean } = {}) {
    if (mode === 'intraday' || mode === 'candle') this.mode = mode;
    if (typeof auctionEnabled === 'boolean') this.auctionEnabled = auctionEnabled;
    if (typeof chipsEnabled === 'boolean') this.chipsEnabled = chipsEnabled;
    if (typeof gapsEnabled === 'boolean') this.gapsEnabled = gapsEnabled;
    return this;
  }

  /** 实例色板：只接受对象，浅拷贝防止外部改到内部 */
  setPalette(palette: Palette) {
    if (!palette || typeof palette !== 'object') return { ...this.palette };
    this.palette = { ...palette };
    return { ...this.palette };
  }

  /**
   * 每帧价格轴：由 price-pane 计算后写入，竞价段 / 筹码峰 / 副图复用。
   * 校验 min/max 为有限数且 max >= min，避免脏数据让后续 y 映射产生 NaN。
   */
  setPriceScale(scale: PriceScale) {
    const min = Number(scale?.min), max = Number(scale?.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return { ...this.priceScale };
    this.priceScale = { ...scale, min, max };
    return { ...this.priceScale };
  }

  /** 全景委托簿：唯一写入 dataset.depthFull 的入口 */
  setDepthFull(pano: Record<string, unknown> | null | undefined) {
    if (!this.dataset) return null;
    this.dataset.depthFull = pano ?? null;
    this.requestRender();
    return this.dataset.depthFull;
  }

  /** 视口：钳制到当前序列范围，避免负数 / start>end / 越界导致 xForIndex 产生 NaN */
  setViewport({ start = 0, end }: { start?: number; end?: number } = {}) {
    const n = this.getSeries().length;
    const beforeCount = Math.max(1, this.viewport.end - this.viewport.start);
    const clamp = (v: number | undefined, fallback: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(n, Number(v))) : fallback);
    const s = clamp(start, 0), e = Math.max(s, clamp(end, n));
    this.viewport = { start: s, end: e };
    // 横向平移后旧 hover 索引已失效：清掉光标，页头 / 筹码峰回落到可见区最右侧一根
    if (this.crosshair != null) this.setCrosshair(null);
    this.emit(CHART_EVENTS.VIEWPORT_CHANGE, { start: s, end: e, mode: this.mode });
    if (e - s !== beforeCount) this.applyLayout?.();   // 视口长度变化 → 竞价列按时间尺重算
    this.requestRender();
    return { ...this.viewport };
  }

  /**
   * 只读门面：getContext() 返回它，而不是可变的 ChartContext 本体。
   * 冻结对象 + getter 浅拷贝，外部既不能改状态字段，也拿不到内部数组的写引用；
   * 需要改状态请用 <stock-chart> 的公开方法（内部转调上面的受控 setter）。
   */
  readonlyFacade(): ChartContextFacade {
    const ctx = this;
    const denied = (prop: unknown) => {
      throw new TypeError(`[stock-chart] ChartContext.${String(prop)} 只读；请使用 <stock-chart> 的公开方法改状态`);
    };
    return new Proxy(Object.freeze({
      get mode() { return ctx.mode; },
      get period() { return ctx.period; },
      get viewport() { return { ...ctx.viewport }; },
      get priceScale() { return { ...ctx.priceScale }; },
      get palette() { return { ...ctx.palette }; },
      get isMultiDay() { return ctx.isMultiDay; },
      get intradayDays() { return ctx.intradayDays; },
      get auctionEnabled() { return ctx.auctionEnabled; },
      get chipsEnabled() { return ctx.chipsEnabled; },
      get gapsEnabled() { return ctx.gapsEnabled; },
      get dataset() { return ctx.dataset ? { ...ctx.dataset } : null; },
      getSeries: () => ctx.getSeries().slice(),
      getBars: () => ctx.getBars().slice(),
      getVisible: () => ctx.getVisible().slice(),
      getSubplotConfig: () => ctx.getSubplotConfig().map((c) => ({ ...c })),
      getSubplotLayout: () => ctx.getSubplotLayout().map((c) => ({ ...c })),
      getMACDParams: () => ctx.getMACDParams(),
      getIntradayDays: () => ctx.getIntradayDays(),
      halfHourMarks: (rect: Rect) => ctx.halfHourMarks(rect).map((m) => ({ ...m })),
    }), {
      set: (_t, prop) => { denied(prop); return true; },
      deleteProperty: (_t, prop) => { denied(prop); return true; },
      defineProperty: (_t, prop) => { denied(prop); return true; },
    });
  }

  setDataset(dataset: ChartDataset) {
    this.dataset = dataset;
    this.pinnedCandle = null;   // 换数据集后回到默认最新一根
    // 保留原始单日分时，切换回 1 日时无需重新 fetch
    this.dataset.intradaySingle = dataset.intraday || [];
    this.barsCache.clear();
    this.intradayBasePrice = dataset.manifest?.preClose ?? null;
    this.setIntradayDays(this.intradayDays);   // 内部完成序列切换 / 竞价隐藏 / 视口 / 布局 / 重绘
    this.emit(CHART_EVENTS.DATA_LOADED, { symbol: dataset.manifest.symbol, tradeDate: dataset.manifest.tradeDate });
    this.requestRender();
  }

  /**
   * 切换分时天数：从 dataset.intradayMulti（扁平多日点，每点带 tradeDate）取最后 N 个交易日。
   * 多日场景不展示集合竞价：清空 openAuction/closeAuction，并让 applyLayout() 不再分配竞价列。
   */
  setIntradayDays(days: NumericInput) {
    const n = Math.max(1, Math.min(5, Math.round(Number(days) || 1)));
    this.intradayDays = n;
    if (!this.dataset) return n;
    const multi: IntradayPoint[] = this.dataset.intradayMulti || [];
    const dates = [...new Set(multi.map((p) => p.tradeDate).filter(Boolean))];
    const chosen = n > 1 && dates.length > 1 ? dates.slice(-Math.min(n, dates.length)) : [];
    this.isMultiDay = chosen.length > 1;
    this.dataset.intraday = this.isMultiDay
      ? multi.filter((p) => chosen.includes(p.tradeDate))
      : (this.dataset.intradaySingle || this.dataset.intraday || []) as IntradayPoint[];
    const m = this.dataset.manifest || ({} as Manifest);
    const byDate = m.preCloseByDate || ({} as Record<string, number>);
    // 口径统一（P1）：单日 / 多日一律按「当前显示（末）交易日」昨收（manifest.preCloseByDate）取涨跌幅基准，
    // 不再误用首日昨收（1453），避免同一 close=1435.26 多日显示与单日（1410.27）符号相反。
    // 末日 2026-11-13 → 1410.27 → +1.772%（与单日一致）；明细报价按光标所在日逐日取基准见 price-pane。
    const baseDate = this.isMultiDay ? (chosen[chosen.length - 1] || m.tradeDate) : m.tradeDate;
    this.intradayBasePrice = byDate[baseDate] ?? m.preClose ?? null;
    // 多日时竞价数组清空：避免价格轴 dev 仍被 virtualPrice 撑大（视觉上等价于隐藏竞价）
    const all: AuctionPoint[] = this.isMultiDay ? [] : (this.dataset.auction || []);
    this.openAuction = all.filter((p) => p.phase === 'open');
    this.closeAuction = all.filter((p) => p.phase === 'close');
    this.crosshair = null;
    this.pointer = null;
    this.resetViewport();
    this.applyLayout();
    this.emit(CHART_EVENTS.INTRADAY_DAYS_CHANGE, {
      days: this.isMultiDay ? chosen.length : 1, multiDay: this.isMultiDay, dates: chosen,
      simulatedDays: this.isMultiDay ? chosen.length - 1 : 0,   // 末日真实，其余按日 K 拟真
    });
    this.requestRender();
    return this.isMultiDay ? chosen.length : 1;
  }
  getIntradayDays() { return this.intradayDays; }

  setMode(mode: string) {
    if (mode !== 'candle' && mode !== 'intraday') return;
    // 首个副图类型可编辑：切模式不再强制改回成交量（用户选择保持）
    this.mode = mode;
    this.crosshair = null;      // 多日/单日点数不同，旧索引可能越界
    this.pinnedCandle = null;   // 切模式回到「默认展示最新一根」
    this.pointer = null;
    this.resetViewport();
    this.applyLayout();
    this.emit(CHART_EVENTS.VIEWPORT_CHANGE, { ...this.viewport, mode });
    this.emit(CHART_EVENTS.SUBPLOT_CONFIG_CHANGE, { config: this.getSubplotConfig() });
    this.requestRender();
  }

  setChipMode(mode: string) {
    if (mode !== 'stat' && mode !== 'histogram') return;
    this.chipMode = mode;
    this.emit(CHART_EVENTS.CHIP_MODE_CHANGE, { mode });
    this.requestRender();
  }

  // ---- K 线均线配置：可添加、删除、改周期 / 颜色 ----
  /** 整体替换；period 规整为正整数并去重，最多 8 条，返回新配置 */
  /** 均线配置单一写入口（组件层 setMovingAverages / addMA / removeMA / updateMA 都转调这里） */
  setMovingAverages(list: unknown) {
    const seen = new Set<number>();
    this.maConfig = (Array.isArray(list) ? list : []).slice(0, 8).map((m) => {
      let period = Math.max(1, Math.round(Number(m.period) || 5));
      while (seen.has(period)) period += 1;
      seen.add(period);
      const color = /^#[0-9A-Fa-f]{6}$/.test(m.color || '') ? m.color : PALETTE.avg;
      return { period, color };
    });
    // 事件与返回值都给拷贝，避免消费者改到内部 maConfig（对齐 macd-params-change 的做法）
    const snapshot = this.maConfig.map((m) => ({ ...m }));
    this.emit(CHART_EVENTS.MA_CONFIG_CHANGE, { list: snapshot });
    this.requestRender();
    return snapshot;
  }
  addMA(cfg: Partial<MAConfig>) { return this.setMovingAverages([...this.maConfig, cfg || {}]); }
  removeMA(period: NumericInput) { return this.setMovingAverages(this.maConfig.filter((m) => m.period !== Number(period))); }
  updateMA(period: NumericInput, patch: Partial<MAConfig>) {
    return this.setMovingAverages(this.maConfig.map((m) => (m.period === Number(period) ? { ...m, ...patch } : m)));
  }

  /** 设置 MACD 参数（部分配置合并到当前值），非法值回退默认 (12,26,9) */
  setMACDParams(patch = {}) {
    this.macdParams = resolveMACDParams({ ...this.macdParams, ...(patch || {}) });
    this.emit(CHART_EVENTS.MACD_PARAMS_CHANGE, { params: { ...this.macdParams } });
    this.requestRender();
    return { ...this.macdParams };
  }
  getMACDParams() { return { ...this.macdParams }; }

  /** 竞价开关（同时控制开盘 9:15–9:25 与尾盘 14:57–15:00，仅分时模式生效） */
  setAuctionEnabled(on: unknown) {
    this.auctionEnabled = !!on;
    this.emit(CHART_EVENTS.AUCTION_TOGGLE, { enabled: this.auctionEnabled });
    this.applyLayout();
  }

  setChipsEnabled(on: unknown) {
    this.chipsEnabled = !!on;
    this.emit(CHART_EVENTS.CHIPS_TOGGLE, { enabled: this.chipsEnabled });
    this.applyLayout();
  }

  /** 跳空缺口标注开关：只影响主图几何与标签，不改变布局 */
  setGapsEnabled(on: unknown) {
    this.gapsEnabled = !!on;
    this.emit(CHART_EVENTS.GAPS_TOGGLE, { enabled: this.gapsEnabled });
    this.requestRender();
  }

  /** 历史分时播放头：推进光标联动（行情条 / 逐笔明细），绘制裁剪由各 pane 读取 playhead */
  setPlayhead(index: number | null, partial: IntradayPoint | null = null, live = partial != null): void {
    const n = this.getSeries().length;
    const next = index == null ? null : Math.max(0, Math.min(n - 1, Math.floor(index)));
    const part = next == null ? null : partial;
    const prev = this.playheadPartial;
    const samePart = part === prev
      || (!!part && !!prev && part.time === prev.time && part.price === prev.price && part.volume === prev.volume);
    if (next === this.playhead && samePart) return;
    this.playhead = next;
    this.playheadPartial = part;
    this.playheadLive = !!part && live;
    this.crosshair = next;
    // 光标 item 用分钟内快照：行情条 / 逐笔 / 页头随每 3 秒一帧联动
    const full = next == null ? null : (this.getSeries()[next] || null);
    this.emit(CHART_EVENTS.CROSSHAIR_CHANGE,
      { index: next, item: part ? { ...full, ...part } : full, mode: this.mode });
    // 播放本身在 rAF 中推进：同步渲染当前帧，让价格线 / 页头行情条与控制条时钟同帧更新
    this.renderNow();
  }
  /** 播放头处应显示的数据点：有分钟内快照时以快照覆盖（供各 pane 统一取值） */
  pointAt(index: number): IntradayPoint | undefined {
    const p = this.getSeries()[index] as IntradayPoint | undefined;
    return index === this.playhead && this.playheadPartial && p ? { ...p, ...this.playheadPartial } : p;
  }

  /** 区间统计侧栏占用状态：独立于筹码峰开关，变更后重算布局并派发 LAYOUT_CHANGE */
  setSideStatsActive(on: boolean): void {
    const next = !!on;
    if (this.sideStatsActive === next) return;
    this.sideStatsActive = next;
    this.applyLayout();
  }

  setSubplotCount(n: number) {
    const subs = this.panes.filter((p) => p.tagName.toLowerCase() === 'indicator-pane');
    subs.forEach((p, i) => { if (i < n) p.removeAttribute('hidden'); else p.setAttribute('hidden', ''); });
    this.applyLayout();
    this.emit(CHART_EVENTS.SUBPLOT_CONFIG_CHANGE, { config: this.getSubplotConfig() });
  }

  /** 主 / 副图高度比例（副图占左列可用高度，0.15–0.85，默认 0.5）；拖动分隔条编辑 */
  setSubplotRatio(ratio: number): number {
    const r = Math.max(0.15, Math.min(0.85, Number(ratio) || 0.5));
    if (r === this.subplotRatio) return r;
    this.subplotRatio = r;
    this.applyLayout();
    return r;
  }
  getSubplotRatio(): number { return this.subplotRatio; }

  /** 所有副图的当前配置（含隐藏的），按 DOM 顺序返回，index 可用于 setSubplotIndicator */
  getSubplotConfig(): SubplotConfig[] {
    return this.panes
      .filter((p) => p.tagName.toLowerCase() === 'indicator-pane')
      .map((p, index) => ({
        index,
        indicator: (p.getAttribute('indicator') || 'VOL').toUpperCase(),
        height: p.getAttribute('height') || '',
        hidden: p.hasAttribute('hidden'),
      }));
  }

  /** 各可见副图上方信息栏的位置（供页面渲染切换下拉与数值），不随每帧重绘 */
  getSubplotLayout(): SubplotLayout[] {
    return (this.infoBars || []).map((b) => ({ ...b }));
  }

  /** 单独切换某一个副图的指标；非法名称忽略 */
  setSubplotIndicator(index: number, name: string) {
    const upper = String(name || '').toUpperCase();
    const subs = this.panes.filter((p) => p.tagName.toLowerCase() === 'indicator-pane');
    if (!subs[index] || !isSubplotIndicator(upper)) return this.getSubplotConfig();
    subs[index].setAttribute('indicator', upper);   // 触发 attributeChangedCallback → 重绘
    this.applyLayout();                             // 指标的适用模式可能不同，重新参与 / 退出布局
    this.emit(CHART_EVENTS.SUBPLOT_CONFIG_CHANGE, { config: this.getSubplotConfig() });
    this.requestRender();
    return this.getSubplotConfig();
  }

  resetViewport() {
    const n = this.getSeries().length;
    const span = Math.min(120, n);   // 分钟级周期总根数可能远小于 120
    this.viewport = this.mode === 'intraday'
      ? { start: 0, end: n }
      : { start: Math.max(0, n - span), end: n };
  }

  /** 当前周期的 K 线序列（带缓存）；所有指标计算都以它为准 */
  getBars() {
    if (!this.dataset) return [];
    if (!this.barsCache.has(this.period)) this.barsCache.set(this.period, buildBars(this.dataset, this.period) as Bar[]);
    return this.barsCache.get(this.period)!;
  }

  /** 切换 K 线周期：重算序列、重置视口、清空光标 */
  setPeriod(period: string) {
    const p = PERIODS.some((x) => x.key === period) ? period : DEFAULT_PERIOD;
    if (p === this.period) return;
    this.period = p;
    this.crosshair = null;
    this.pinnedCandle = null;   // 周期变化后 K 线序列改变，定住索引失效
    this.pointer = null;
    this.resetViewport();
    this.applyLayout();
    this.emit(CHART_EVENTS.PERIOD_CHANGE, { period: p, label: PERIOD_LABEL[p], count: this.getSeries().length });
    this.emit(CHART_EVENTS.VIEWPORT_CHANGE, { ...this.viewport, mode: this.mode });
    this.requestRender();
  }

  /** 分时主图画到 15:00 收盘；15:01–15:30 盘后固定价段不画。
   *  多日序列是扁平拼接数组（每点带 tradeDate），必须逐点过滤盘后点，
   *  不能用 findIndex 截断（否则第一天盘后点会丢掉后续所有交易日）。 */
  getSeries(): (Bar | IntradayPoint)[] {
    if (!this.dataset) return [];
    if (this.mode !== 'intraday') return this.getBars();
    // 收盘时刻由 manifest.session 决定（缺省回退 15:00），不再把交易时段写死在代码里
    const end = this.dataset.manifest?.session?.at?.(-1)?.close || TIME.SESSION_END;
    return (this.dataset.intraday || []).filter((p: IntradayPoint) => p.time <= end);
  }
  getVisible() { return this.getSeries().slice(this.viewport.start, this.viewport.end); }
  visibleCount() { return Math.max(1, this.viewport.end - this.viewport.start); }
  /** 最小缩放级别的可见根数上限 */
  minZoomCount() { return minZoomCount(this.getSeries().length); }
  /** 缩到最小级：K 线改绘一条收盘价曲线（不保持蜡烛形态） */
  isCurveMode() {
    return this.mode === 'candle' && isCurveMode(this.getSeries().length, this.visibleCount());
  }
  /** 是否已到达缩放终点（再缩小只提示） */
  isMinZoom() {
    return this.mode === 'candle' && this.visibleCount() >= this.minZoomCount();
  }

  mainRect() { return this.panes.find((p) => p.tagName.toLowerCase() === 'price-pane')?.rect || null; }

  /** 中列 pane 内是否还要预留左坐标栏；分时模式左栏移到画布最左侧，故为 0 */
  leftInset() {
    return this.mode === 'intraday' ? 0 : AXIS_GUTTER_L;
  }

  /** 中间绘图区宽度：扣掉左右坐标留白，分时再扣尾盘竞价段 */
  plotWidth(r: Rect) {
    const closing = this.mode === 'intraday' && this.closingW > 0 ? this.closingW : 0;
    return Math.max(60, r.w - this.leftInset() - AXIS_GUTTER_R - closing);
  }

  /** 中间绘图区矩形：所有数据（K 线 / 分时线 / 量柱 / 均线 / 网格）只画在这里 */
  plotRect(r: Rect) {
    return { x: r.x + this.leftInset(), y: r.y, w: this.plotWidth(r), h: r.h };
  }

  xForIndex(i: number, rect: Rect) {
    const pr = this.plotRect(rect);
    return pr.x + ((i - this.viewport.start) + 0.5) * (pr.w / this.visibleCount());
  }

  /** 分时图半小时刻度：按 tradeDate 分日生成（多日时每个交易日都有自己的一套刻度），
   *  返回 { x, time, tradeDate, dayStart }，dayStart 用于画日界竖线与日期标签。 */
  halfHourMarks(rect: Rect): HalfHourMark[] {
    if (this.mode !== 'intraday' || !this.dataset) return [];
    const s = this.getSeries();
    const fallbackDate = this.dataset.manifest?.tradeDate || '';
    const marks = HALF_HOUR_MARKS;
    const groups = new Map<string, number[]>();
    s.forEach((p, i) => {
      const key = p.tradeDate || fallbackDate;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(i);
    });
    const out: HalfHourMark[] = [];
    for (const [date, idxs] of groups) {
      for (const t of marks) {
        const i = idxs.find((idx: number) => (s[idx] as IntradayPoint).time === t);
        if (i == null || i < this.viewport.start || i >= this.viewport.end) continue;
        out.push({ x: this.xForIndex(i, rect), time: t, tradeDate: date, dayStart: i === idxs[0] });
      }
    }
    return out;
  }

  indexAtX(x: number) {
    const r = this.mainRect();
    if (!r) return null;
    const pr = this.plotRect(r);   // 坐标留白区不触发 crosshair
    if (x < pr.x || x > pr.x + pr.w) return null;
    const i = this.viewport.start + Math.floor(((x - pr.x) / pr.w) * this.visibleCount());
    return Math.min(this.viewport.end - 1, Math.max(this.viewport.start, i));
  }

  /**
   * 分时模式：第一个成交量副图与「开盘竞价列」共用的纵轴上限（统一为「股」）。
   * 9:25 竞价量恰好等于分时 09:30 首点成交量，共用刻度后两者等高。
   * 尾盘 15:00 一次性撮合量级远大于分钟量，不纳入此上限，由尾盘段按自身相对量绘制。
   */
  volumeScaleHi() {
    if (this.mode !== 'intraday' || !this.dataset) return 0;
    let hi = 0;
    for (const p of this.getVisible()) hi = Math.max(hi, p.volume);
    for (const p of this.openAuction) hi = Math.max(hi, p.matchedQty * 100);
    return Math.max(1, hi * 1.02);
  }

  /** 开盘竞价左列 x 命中的节点索引 */
  auctionIndexAtX(x: number) {
    const r = this.auctionPriceRect;
    if (!r || !this.openAuction.length || x < r.x || x > r.x + r.w) return null;
    const n = this.openAuction.length;
    return Math.min(n - 1, Math.max(0, Math.floor(((x - r.x) / r.w) * n)));
  }

  /** 尾盘竞价段 x 命中的节点索引 */
  closingIndexAtX(x: number) {
    const r = this.closingPriceRect;
    if (!r || !this.closeAuction.length || x < r.x || x > r.x + r.w) return null;
    const n = this.closeAuction.length;
    return Math.min(n - 1, Math.max(0, Math.floor(((x - r.x) / r.w) * n)));
  }

  setAuctionHover(index: number | null) {
    if (index === this.auctionHover) return;
    this.auctionHover = index;
    this.emit(CHART_EVENTS.AUCTION_HOVER, { index, point: index != null ? this.openAuction[index] || null : null });
    this.requestRender();
  }

  setClosingHover(index: number | null) {
    if (index === this.closingHover) return;
    this.closingHover = index;
    this.emit(CHART_EVENTS.CLOSING_HOVER, { index, point: index != null ? this.closeAuction[index] || null : null });
    this.requestRender();
  }

  setCrosshair(index: number | null) {
    // 播放期间由播放头独占光标，鼠标 hover 不覆盖回放时刻
    if (this.playhead != null && index !== this.playhead) return;
    if (index === this.crosshair) return;
    this.crosshair = index;
    const item = this.getSeries()[index!] || null;
    // 光标联动时间（通用事件契约）：仅当该根所属交易日 = 数据集交易日时，
    // 才把桶起始时刻作为 activeTime；跨交易日 / 日 K 传 null，避免同名 HH:MM 错配到别的交易日
    const minuteK = this.mode === 'candle' && periodMeta(this.period)?.kind === 'minute';
    const bar = item as (Bar & { label?: string }) | null;
    const activeTime = this.mode === 'intraday'
      ? ((item as IntradayPoint | null)?.time ?? null)
      : (minuteK && bar && bar.tradeDate === this.dataset?.manifest?.tradeDate ? (bar.label ?? null) : null);
    this.emit(CHART_EVENTS.CROSSHAIR_CHANGE,
      { index, item, mode: this.mode, activeTime, follow: !!activeTime && minuteK });
    this.requestRender();
  }

  /** 单击定住某个数据点：hover 时仍显示光标处，划出图表后页头 / 副图数值回落到它 */
  setPinnedCandle(index: number | null): void {
    const s = this.getSeries();
    if (index != null && (index < 0 || index >= s.length)) index = null;
    if (index === this.pinnedCandle) return;
    this.pinnedCandle = index;
    this.emit(CHART_EVENTS.PINNED_CANDLE_CHANGE, { index });
    this.requestRender();
  }

  /** 记录鼠标精确像素位置；坐标轴定位标签与水平十字线以它为中心 */
  setPointer(x: number | null, y?: number) {
    const p = x == null ? null : { x, y };
    if (this.pointer?.x === p?.x && this.pointer?.y === p?.y) return;
    this.pointer = p as { x: number; y: number } | null;
    this.requestRender();
  }

  panBy(delta: number) {
    const s = this.getSeries(), n = s.length;
    let { start, end } = this.viewport;
    start += delta; end += delta;
    if (start < 0) { end -= start; start = 0; }
    if (end > n) { start -= end - n; end = n; }
    start = Math.max(0, start);
    // 已到序列边界时不再派发视口事件 / 重绘：拖动顶住边界不会持续触发无效刷新
    if (start === this.viewport.start && end === this.viewport.end) return;
    this.viewport = { start, end };
    this.emit(CHART_EVENTS.VIEWPORT_CHANGE, { ...this.viewport });
    this.requestRender();
  }

  zoomBy(factor: number, anchor = 0.5) {
    const s = this.getSeries(), n = s.length;
    const minCount = minZoomCount(n);
    // 最小级（收盘价曲线）后再缩小：不改视口，派发到界事件交给 workspace 轻提示
    if (this.mode === 'candle' && factor > 1 && this.visibleCount() >= minCount) {
      this.emit(CHART_EVENTS.ZOOM_LIMIT, { atMin: true, mode: this.mode });
      return;
    }
    let count = Math.round(this.visibleCount() * factor);
    count = Math.min(minCount, Math.max(20, count));
    const center = this.viewport.start + this.visibleCount() * anchor;
    let start = Math.round(center - count * anchor);
    start = Math.min(Math.max(0, start), n - count);
    this.viewport = { start, end: start + count };
    if (this.crosshair != null) this.setCrosshair(null);
    this.emit(CHART_EVENTS.VIEWPORT_CHANGE, { ...this.viewport });
    this.applyLayout?.();   // 竞价区间随时间尺比例一起缩放
    this.requestRender();
  }

  layout(width: number, height: number) {
    const changed = !this.size || this.size.w !== width || this.size.h !== height;
    this.size = { w: width, h: height };
    this.renderer!.resize(width, height);
    this.applyLayout();
    // resize 已清空 WebGL 缓冲：必须在同一个 JS 任务内同步补绘一帧，
    // 否则浏览器会先合成一帧空画布（宽度连续拖动时表现为持续的明暗闪动）。
    // 尺寸未变时跳过，避免重复绘制。
    if (changed) this.renderNow();
  }

  /** 同步渲染当前帧并撤销已排队的 rAF，保证 resize 后不留空帧 */
  renderNow(): void {
    if (this.dirty) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.dirty = false;
    }
    this.render();
  }

  applyLayout() {
    if (!this.size) return;
    const size = this.size;

    // 全隐藏时强制保留第一个 indicator-pane：DOM 副作用留在 Container 侧先做，
    // 保证传给 Layout 的 panes 已是修正后的纯数据快照（Layout 不碰 DOM）。
    // DOM 里没有任何 indicator-pane 时直接跳过（如 minimal 预设无副图），避免对不存在节点操作抛错。
    // 副图数量允许为 0：无可见副图（数量设为 0 或指标不适用于当前模式）时保持 DOM hidden，
    // 由布局层让主图占满可用高度；不再强制显示第一个副图，否则 0 个副图的配置会被改写。
    // 副图不参与布局的两种情况：被副图数量隐藏（hidden 属性），或其指标不适用于当前模式（如总买总卖仅分时）
    const offMode = (p: { getAttribute(n: string): string | null; tagName: string }) =>
      p.tagName.toLowerCase() === 'indicator-pane' && !subplotVisibleIn(p.getAttribute('indicator') || 'VOL', this.mode);

    // Custom Element panes → Layout 所需的纯数据 PaneSlot[]。
    const hints = this.host.getLayoutHints?.() || { auctionWidth: 0, chipWidth: 0, sideWidth: 0 };
    const allSubs = this.panes.filter((p) => p.tagName.toLowerCase() === 'indicator-pane');
    const slots: PaneSlot[] = this.panes.map((p): PaneSlot => {
      const tag = p.tagName.toLowerCase();
      const kind: PaneSlot['kind'] = tag === 'price-pane' ? 'price'
        : tag === 'indicator-pane' ? 'indicator'
          : tag === 'chip-pane' ? 'chip' : 'other';
      return {
        kind,
        height: parseFloat(p.getAttribute('height') || '') || 0,
        indicator: p.getAttribute('indicator') || 'VOL',
        hidden: p.hasAttribute('hidden') || offMode(p) || (kind === 'chip' && this.sideStatsActive),
        drawable: typeof p.buildGeometry === 'function',
        subIndex: allSubs.indexOf(p),
      };
    });
    const input: LayoutInput = {
      size,
      hints,
      state: {
        mode: this.mode,
        auctionEnabled: this.auctionEnabled,
        chipsEnabled: this.chipsEnabled,
        sideStatsActive: this.sideStatsActive,
        isMultiDay: this.isMultiDay,
        openAuctionCount: this.openAuction.length,
        closeAuctionCount: this.closeAuction.length,
        visibleCount: this.visibleCount(),
        seriesCount: this.getSeries().length,
        panes: slots,
      },
    };

    const snap = this.canvasLayout.compute(input);
    this.layoutSnapshot = snap;

    // 应用纯数据结果：pane 矩形（null 也写）与各派生量。
    snap.paneRects.forEach((r, i) => { this.panes[i].rect = r as SubplotLayout | null; });
    const m = snap.metrics;
    this.mainH = m.mainH;
    this.closingW = m.closingW;
    this.infoBars = m.infoBars;
    this.auctionPriceRect = m.auctionPriceRect;
    this.auctionVolumeRect = m.auctionVolumeRect;
    this.closingPriceRect = m.closingPriceRect;
    this.closingVolumeRect = m.closingVolumeRect;
    this.sideRect = m.sideRect;
    this.firstSubPane = m.firstSubPaneIndex >= 0 ? this.panes[m.firstSubPaneIndex] : null;

    this.host.updateSide?.(this.sideRect);
    this.emit(CHART_EVENTS.LAYOUT_CHANGE, { bars: this.getSubplotLayout() });
    this.requestRender();
  }

  /** 容器侧直接写入 overlay（如错误提示）后调用：使内容签名失效，保证下一帧必定重绘 */
  invalidateOverlay(): void {
    this.overlayHTML = '';
    this.popupHTML = '';
  }

  requestRender() {
    if (this.dirty) return;
    this.dirty = true;
    this.frame = requestAnimationFrame(() => { this.dirty = false; this.render(); });
  }

  /** 每帧在自己的色板作用域内渲染，帧后还原全局色板，保证多实例不串色 */
  render() {
    withPalette(this.palette, () => this.renderFrame());
  }

  renderFrame() {
    // this.panes 为空时 active / ordered / geometries 均为空数组，后续 renderer.render([])
    // 与 renderOverlay([]) 都安全，不会访问 this.panes[0]，故空数组不抛错。
    const active = this.dataset
      ? this.panes.filter((p) => p.isConnected && p.rect && typeof p.buildGeometry === 'function')
      : [];
    // price-pane 先执行：它计算 priceScale，两段竞价与筹码峰都复用同一价格轴
    const pricePane = active.find((p) => p.tagName.toLowerCase() === 'price-pane');
    const ordered = pricePane ? [pricePane, ...active.filter((p) => p !== pricePane)] : active;
    const geometries: GeometryBatch[] = ordered.map((p) => ({ rect: p.rect, vertices: p.buildGeometry!(this) || [] }));

    if (this.priceScale.max > this.priceScale.min) {
      if (this.auctionPriceRect && this.openAuction.length) {
        const { priceVerts, volVerts } = buildPhaseGeometry(this, this.auctionPriceRect, this.auctionVolumeRect,
          this.openAuction, { dividerRatio: 0.5, hover: this.auctionHover });
        geometries.push({ rect: this.auctionPriceRect, vertices: priceVerts });
        geometries.push({ rect: this.auctionVolumeRect, vertices: volVerts });
      }
      if (this.closingPriceRect && this.closeAuction.length) {
        const { priceVerts, volVerts } = buildPhaseGeometry(this, this.closingPriceRect, this.closingVolumeRect,
          this.closeAuction, { leftEdge: true, hover: this.closingHover, gutter: 0 });
        geometries.push({ rect: this.closingPriceRect, vertices: priceVerts });
        geometries.push({ rect: this.closingVolumeRect, vertices: volVerts });
      }
    }
    if (this.layoutSnapshot) {
      const decoCtx: DecorationContext = {
        size: this.size!, mainH: this.mainH, sideRect: this.sideRect,
        auctionPriceRect: this.auctionPriceRect, auctionVolumeRect: this.auctionVolumeRect,
        closingPriceRect: this.closingPriceRect, palette: this.palette, mode: this.mode,
        hasSubplots: this.getSubplotLayout().length > 0,
      };
      // 段 1 原为 unshift 到底层，段 2/3/4 原为 push 到末尾；分两组调用以保持原插入顺序
      geometries.unshift(...buildBottomBatches(decoCtx));
      geometries.push(...buildTopBatches(decoCtx));
    }
    this.renderer!.render(geometries as Array<{ rect: Rect; vertices: number[] }>);
    this.renderOverlay(active);
    // price-pane 已在上面写入 priceScale；通知浮层按稳定布局补重绘，避免切视图后坐标停留在过渡态
    this.emit(CHART_EVENTS.FRAME_RENDERED, { mode: this.mode });
  }

  renderOverlay(panes: PaneElementLike[]) {
    if (!this.overlay) return;
    // 字体统一 11px；bar=true 的标题项用与副图信息栏一致的浅灰轻量条；align=right 让左栏刻度贴边
    const span: SpanFn = (x, y, text, color, bar, align) =>
      `<span style="position:absolute;left:${Math.round(x)}px;top:${Math.round(y)}px;color:${color};font:11px/1.4 system-ui,-apple-system,sans-serif;white-space:nowrap;pointer-events:none;${align === 'right' ? 'transform:translateX(-100%);' : ''}${bar ? 'background:var(--sw-panel,#FAFBFC);border-bottom:1px solid var(--sw-line,#ECEEF1);padding:1px 6px;border-radius:2px;' : ''}">${text}</span>`;
    const parts: string[] = [];
    const popups: string[] = [];
    for (const p of panes) {
      if (typeof p.overlayText !== 'function') continue;
      for (const t of p.overlayText!(this) || []) parts.push(span(t.x, t.y, t.text, t.color, t.bg, t.align));
    }

    if (this.auctionPriceRect && this.auctionVolumeRect && this.openAuction.length) {
      const r = this.auctionPriceRect, v = this.auctionVolumeRect;
      popups.push(segmentOverlay(this, parts, span, {
        r, v, pts: this.openAuction, title: '',   // 竞价段顶部不再显示「集合竞价」标题
        // 9:25 去掉：与主图 9:30 起点标签相邻会重叠，时间轴在 9:30 处接续
        ticks: [
          // 9:15 与 9:20 一样居中于各自刻度（首节点中心 / 竞价列中点），不再左贴边
          { x: r.x + r.w / (2 * this.openAuction.length) - 14, text: '9:15' },
          { x: r.x + r.w * 0.5 - 14, text: '9:20' },
        ],
        hover: this.auctionHover, hoverTitle: '竞价', floatLeft: false,
        basePrice: this.dataset!.manifest.preClose, pctLabel: '较昨收',
        phaseOf: (p: AuctionPoint) => (Number(p.time.slice(3, 5)) <= 19 ? '可撤单时段' : '不可撤单时段'),
      }));
    }
    if (this.closingPriceRect && this.closingVolumeRect && this.closeAuction.length) {
      const r = this.closingPriceRect, v = this.closingVolumeRect;
      popups.push(segmentOverlay(this, parts, span, {
        r, v, pts: this.closeAuction, title: '尾盘竞价',
        compact: true,   // 窄段不显示标题 / 数字刻度，避免与坐标栏挤压
        ticks: [],   // 收盘 15:00 由主图时间轴右端统一标注，避免与右侧百分比刻度挤压
        hover: this.closingHover, hoverTitle: '尾盘竞价', floatLeft: true,
        basePrice: this.closeAuction[0].virtualPrice, pctLabel: '较14:57',
        phaseOf: () => '不可撤单时段',
      }));
    }
    // ---- 十字光标坐标轴定位标签：以鼠标精确位置为中心，主图与副图都覆盖 ----
    const pt = this.pointer;
    if (pt && this.dataset && this.size) {
      const tag = (left: number, top: number, w: number, text: string, bg?: string | null) =>
        `<span style="position:absolute;left:${Math.round(left)}px;top:${Math.round(top)}px;width:${Math.round(w)}px;box-sizing:border-box;background:${bg || 'var(--sw-text,#3B424D)'};color:var(--sw-bg,#fff);font:11px/16px system-ui,-apple-system,sans-serif;text-align:center;border-radius:2px;padding:0 3px;white-space:nowrap;pointer-events:none">${text}</span>`;
      const clampY = (y: number, r: Rect) => Math.max(r.y + 1, Math.min(r.y + r.h - 17, y - 8));
      const pricePane = panes.find((p) => p.tagName.toLowerCase() === 'price-pane');
      const gutterX = this.mode === 'intraday' ? 0 : (pricePane?.rect?.x ?? 0);
      // 主图：左栏价格标签；分时额外在右栏显示涨跌幅（红涨绿跌）
      // 只有鼠标落在主图区内才显示价格标签，避免在副图时被 clamp 到轴底反算出超范围数值
      if (pricePane?.rect && pt.y >= pricePane.rect.y && pt.y <= pricePane.rect.y + pricePane.rect.h) {
        const pv = (pricePane as PriceAxisPane).axisValueAt?.(pt.y, this);
        if (pv) {
          parts.push(tag(gutterX, clampY(pt.y, pricePane.rect), AXIS_GUTTER_L, pv.price.toFixed(2)));
          if (pv.pct != null) {
            const r = pricePane.rect;
            const c = pv.pct > 0.001 ? PALETTE.up : (pv.pct < -0.001 ? PALETTE.down : null);
            parts.push(tag(r.x + r.w - AXIS_GUTTER_R, clampY(pt.y, r), AXIS_GUTTER_R,
              `${pv.pct >= 0 ? '+' : ''}${pv.pct.toFixed(2)}%`, c));
          }
        }
      }
      // 副图：鼠标所在副图的左栏显示该指标在鼠标 y 处的数值（复用刻度缩放单位）
      if (pt.y > this.mainH) {
        for (const p of panes) {
          if (p.tagName.toLowerCase() !== 'indicator-pane' || !p.rect) continue;
          const r = p.rect;
          if (pt.y < r.y || pt.y > r.y + r.h) continue;
          const v = (p as ValueAxisPane).axisValueAt?.(pt.y);
          if (v != null) parts.push(tag(gutterX, clampY(pt.y, r), AXIS_GUTTER_L, v));
          break;
        }
      }
      // 时间轴：标签水平位置跟随鼠标 x，内容取当前数据点的时间 / 日期
      if (this.crosshair != null) {
        const item = this.getSeries()[this.crosshair];
        if (item) {
          // 分钟级 K 线：十字线时间标签细化到交易日 + 桶起始时刻（与页头、x 轴刻度同款），
          // 不能沿用日 K 的纯日期，否则看不到时间；宽度相应加宽避免截断
          const minuteK = this.mode === 'candle' && periodMeta(this.period)?.kind === 'minute';
          const w = this.mode === 'intraday' ? 52 : minuteK ? 96 : 84;
          const bar = item as Bar & { label?: string };
          const text = this.mode === 'intraday' ? (item as IntradayPoint).time
            : minuteK ? `${bar.tradeDate.slice(5)} ${bar.label ?? ''}`.trim()
              : bar.tradeDate;
          const left = Math.max(2, Math.min(this.size.w - w - 2, pt.x - w / 2));
          parts.push(tag(left, this.mainH - 18, w, text));
        }
      }
    }
    const html = parts.join('');
    if (html !== this.overlayHTML) { this.overlay.innerHTML = html; this.overlayHTML = html; }
    // 竞价 hover 卡片单独写入顶层容器，层级高于画线层与画线面板，不会被画线穿过
    const top = this.host.hoverTop;
    const popup = popups.join('');
    if (top && popup !== this.popupHTML) { top.innerHTML = popup; this.popupHTML = popup; }
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.renderer!.destroy();
  }
}
