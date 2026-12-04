// 根容器：唯一 WebGL2 context / viewport / priceScale / crosshair 的持有者。
// 画布由单 canvas + scissor 分区绘制；pane 元素只作为配置节点，不产生可见 DOM。
import { CHART_OVERLAY_ROLE, CHART_HOVER_ROLE } from '../core/dom-contract';
import { BaseElement } from './ssr-base';
import { ChartContext, SUBPLOT_INDICATORS } from '../core/chart-context';
export { SUBPLOT_INDICATORS };
import { loadDataset } from '../core/data-store';
import { PALETTE, LAYOUT } from '../types';
import { WORKSPACE_CSS_VARS, WORKSPACE_SIZE_VARS, resolveWorkspaceTheme, applyScrollbarTheme } from '../workspace/theme';
import type {
  ChartDataset, ChartMode, ChipMode, DepthUnit, MACDParams, MAConfig, Viewport, IntradayPoint,
  SideRect, NumericInput, DetailData, Palette, PaletteKey, PaneElementLike, DepthBookSnapshot,
  SubplotLayout, SubplotConfig, ChartContextFacade, StockChartEventMap,
} from '../types';
import { getSubplotIndicator, subplotAvailableIn, subplotIndicatorIds, subplotIndicatorLabel } from '../core/subplot-indicators';
import type { SubplotColorKey } from '../core/subplot-indicators';
import { chipSnapshotAt } from './chip-pane';
import { adaptiveMAPeriods, parseMACDParams, resolveMACDParams, macdParamsText } from '../core/indicator-params';
import { emitEvent, CHART_EVENTS } from '../events';
import { composeChartImage } from './image-export';
import type { ImageExportOptions, ImageExportResult } from './image-export';
import { periodMeta } from '../core/bar-aggregator';
import { sideDataAvailability } from '../core/side-data';
import { dataAvailability, INDICATOR_DATA_GATE } from '../core/data-availability';
import type { SideDataAvailability } from '../core/side-data';
import { shortNum } from '../algorithms/format';
import { RangeSelectionLayer, RANGE_CSS } from './range-selection';
import { IntradayRangeLayer, INTRADAY_RANGE_CSS } from './intraday-range';
import { DrawingLayer, DRAWING_CSS } from './drawing-layer';
import type { Drawing, DrawingPatch, DrawingState, DrawingTool } from '../types';
import type { ModeStateMap } from '../core/mode-state';
import { captureModeState, restoreModeState, rememberModeState, savedModeState, exportModeStates, importModeStates } from './mode-state-store';
import type { ModeStateHost } from './mode-state-store';
import type { DrawingStorage, DrawingStorageOptions } from '../algorithms/drawing-storage';
import type { RangeSelectionDetail } from './range-selection';

/** 拖动位移超过该像素阈值即视为拖动，松手后的 click 不触发定住 */
const DRAG_CLICK_THRESHOLD = 4;

interface DefaultMAItem { idx: number; key: string; explicit: boolean; }
interface DepthSlotElement extends HTMLElement {
  levels?: number;
  setCompact?: (on: boolean | undefined) => void;
}
interface IndicatorPoint {
  value?: number | null;
  macd?: number | null; dif?: number | null; dea?: number | null;
  k?: number; d?: number; j?: number;
  [key: string]: unknown;
}
interface IndicatorResult { values: IndicatorPoint[]; }

const PANE_SELECTOR = 'price-pane, indicator-pane, chip-pane, auction-pane';
/** 声明式 <ma-line> 未给 color 时依次取色板中的这三项，换主题时按同一组键刷新 */
const MA_DEFAULT_KEYS = ['avg', 'chipLoss', 'maLong'];
// shortNum 收口到 algorithms/format（与算法单元单一实现一致，签名/口径完全相同，直接替换）。
// 副图信息栏样式随组件自带，脱离示例页也能正确渲染（选择器限定在 #pane-bars 内）
const PANE_BARS_CSS = `
#pane-bars{position:absolute;inset:0;pointer-events:none;z-index:5}
#pane-bars .pane-bar{position:absolute;display:flex;align-items:center;gap:10px;padding:0 10px;box-sizing:border-box;background:var(--sw-panel,#FAFBFC);box-shadow:inset 0 1px 0 var(--sw-line,#E3E6EB);font:11px/16px system-ui,-apple-system,"PingFang SC",sans-serif;color:var(--sw-muted,#6B7280);white-space:nowrap;overflow:hidden;pointer-events:auto}
#pane-bars .pane-bar select{-webkit-appearance:none;appearance:none;box-sizing:border-box;height:var(--sw-row-h,18px);margin:0;padding:0 24px 0 6px;font:500 11px/16px system-ui,-apple-system,"PingFang SC",sans-serif;color:var(--sw-text,#1F2329);background-color:transparent;background-image:linear-gradient(45deg,transparent 50%,var(--sw-muted,#8A93A0) 50%),linear-gradient(135deg,var(--sw-muted,#8A93A0) 50%,transparent 50%);background-position:calc(100% - 14px) center,calc(100% - 10px) center;background-size:4px 4px,4px 4px;background-repeat:no-repeat;border:0;border-radius:3px;width:80px;flex:0 0 80px;cursor:pointer;outline:none}
#pane-bars .pane-bar select:not(:disabled):hover,#pane-bars .pane-bar select:focus-visible,#pane-bars .pane-bar select:active{background-color:var(--sw-panel,#F7F8FA)}
#pane-bars .pane-bar select:disabled{color:var(--sw-muted,#6B7280);cursor:default;background-color:var(--sw-panel,#F2F4F7)}
#pane-bars .pane-bar .vals{color:var(--sw-muted,#6B7280);line-height:16px;overflow:hidden;text-overflow:ellipsis}
#pane-bars .pane-bar .vals b{font-weight:500;color:var(--sw-text,#1F2329)}
#pane-bars .pane-bar .vals{display:flex;align-items:center;gap:12px;font-variant-numeric:tabular-nums}
#pane-bars .pane-bar .vals .ip{color:var(--sw-muted,#6B7280)}
#pane-bars .pane-bar .vals .iv{display:inline-flex;align-items:baseline;gap:4px;flex:0 0 auto;color:var(--iv-c,var(--sw-text,#1F2329))}
#pane-bars .pane-bar .vals .iv i{font-style:normal;color:var(--sw-muted,#6B7280)}
#pane-bars .pane-bar .vals .iv b{display:inline-block;color:var(--iv-c);font-weight:500;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:clip}
/* 主 / 副图高度分隔条：贴在主图底部 6px，覆盖信息栏之外，0 个副图时隐藏 */
.sc-pane-resizer{position:absolute;z-index:6;height:6px;box-sizing:border-box;cursor:row-resize;touch-action:none;background:transparent}
.sc-pane-resizer[hidden]{display:none}
.sc-pane-resizer::after{content:'';position:absolute;left:50%;top:2px;transform:translateX(-50%);width:36px;height:2px;border-radius:2px;background:var(--sw-line,#ECEEF1)}
.sc-pane-resizer:hover::after,.sc-pane-resizer.dragging::after{height:3px;top:1px;background:var(--sw-up,#E24B4A)}
`;

/**
 * 强类型事件重载：与 class 同名 interface 合并，只影响类型、编译后不产出任何 JS。
 * 原先由手写 index.d.ts 提供，切换 TS 后必须显式声明，否则消费者只能拿到基类 Event。
 */
export interface StockChart {
  addEventListener<K extends keyof StockChartEventMap>(
    type: K, listener: (this: StockChart, ev: StockChartEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof StockChartEventMap>(
    type: K, listener: (this: StockChart, ev: StockChartEventMap[K]) => void,
    options?: boolean | EventListenerOptions,
  ): void;
}

export class StockChart extends BaseElement {
  declare ctx: ChartContext | null;
  declare canvas: HTMLCanvasElement | null;
  declare overlay: HTMLDivElement | null;
  declare hoverTop: HTMLDivElement | null;
  declare ro: ResizeObserver | null;
  declare resizeFrame: number;
  declare _abort: AbortController | null;
  declare _sideMo: MutationObserver | null;
  declare _defaultMA: DefaultMAItem[];
  /** 单击定住延迟：与双击打开历史分时互斥，双击到达时取消 */
  private pinTimer = 0;
  /** 筹码统计面板内容签名：内容不变时不重写 DOM（hover / 拖动时显著减负） */
  private chipStatsHtml = '';
  /** 副图信息栏数值签名按 DOM 节点缓存，节点重建后自动失效 */
  private paneValueSig = new WeakMap<Element, string>();
  declare barsStyle: HTMLStyleElement | null;
  declare dragging: boolean;
  declare lastX: number | null;
  /** 拖动起点与已应用步数：固定基准累计位移，慢速拖动不丢步 */
  declare dragAnchorX: number;
  declare dragApplied: number;
  /** 视口变化时合并 DOM 刷新到一帧，避免拖动每个整数步都重建面板 */
  declare viewportRefresh: number;
  /** 拖动结束后的那次 click 不应触发「单击定住」 */
  declare suppressClick: boolean;
  declare onPointerUp: (() => void) | null;
  declare depthScenario: string;
  declare depthUnit: DepthUnit;
  declare detailData: DetailData | null;
  /** 右侧栏数据可用性；null = 按 detailData 自动判定（历史分时 mini 由视图显式注入） */
  declare sideAvailability: SideDataAvailability | null;
  /** 当前盘口场景的全景盘口：与 dataset.depthFull（原始 L1 派生全景）分离，场景切换不污染原始数据 */
  declare scenarioPano: DepthBookSnapshot | null;
  /** 左侧主副图列底部预留高度（setBottomInset） */
  _bottomInset = 0;
  declare paneBars: HTMLElement | null;
  declare paneResizer: HTMLDivElement | null;
  declare rangeLayer: RangeSelectionLayer | null;
  declare intradayRangeLayer: IntradayRangeLayer | null;
  declare intradayStatsEl: HTMLElement | null | undefined;
  declare intradayStatsHtml: string | null;
  declare drawingLayer: DrawingLayer | null;
  declare theme: string | null;
  /** 选中的历史分时交易日：仅作轻量状态记录，覆盖视图用独立实例承载，主图数据源不切换 */
  declare historicalIntradayDate: string | null;
  declare sideSlot: HTMLElement | null | undefined;
  declare statsEl: HTMLElement | null | undefined;
  declare sideTradeEl: HTMLElement | null | undefined;
  declare depthEl: DepthSlotElement | null | undefined;
  declare sideExpanded: boolean | undefined;
  // symbol/height 不在观察列表：展示用名称由 dataset.manifest 提供，尺寸由 CSS 控制
  static get observedAttributes() {
    return ['dataset', 'mode', 'auction', 'chips', 'gaps', 'theme', 'macd', 'intraday-days', 'period', 'chip-mode'];
  }

  constructor() {
    super();
    this.ctx = null;
    this.canvas = null;
    this.overlay = null;
    this.hoverTop = null;
    this.ro = null;
    this.resizeFrame = 0;
    this._abort = null;          // 每次连接一组 AbortController，断开时统一撤销所有监听
    this._sideMo = null;         // 侧栏底部条 hidden 变化时重算 4 条行均分
    this._defaultMA = [];        // maConfig 中由组件默认分配颜色的项（主题切换后需刷新）
    this.barsStyle = null;
    this.dragging = false;
    this.lastX = 0;
    this.dragAnchorX = 0;
    this.dragApplied = 0;
    this.viewportRefresh = 0;
    this.suppressClick = false;
    this.onPointerUp = () => {
      // 拖动松开后浏览器仍会派发一次 click：抑制它，避免在 K 线上误添定位线。
      // 判据用本次按下后的累计平移步数或实际位移，微小抖动（≤4px）仍算单击。
      const moved = this.lastX != null ? Math.abs(this.lastX - this.dragAnchorX) : 0;
      if (this.dragApplied !== 0 || moved > DRAG_CLICK_THRESHOLD) {
        this.suppressClick = true;
        clearTimeout(this.pinTimer);
        this.pinTimer = 0;
      }
      this.dragging = false;
      this.dragApplied = 0;
      this.setDragCursor(false);
      // 拖动结束立即把筹码峰同步到新的可见区最右一根（视口刷新已合并到 rAF）
      if (this.ctx?.mode === 'candle' && this.ctx?.chipsEnabled) this.renderChipStats();
    };   // 具名，断开时配平移除
    // 场景 / 单位 / L2 明细数据由组件自己持有，页面不再维护平行状态
    this.depthScenario = 'normal';
    this.depthUnit = 'volume';
    this.detailData = null;
    this.sideAvailability = null;
    this.scenarioPano = null;
    this.paneBars = null;
    this.paneResizer = null;
    this.rangeLayer = null;
    this.intradayRangeLayer = null;
    this.intradayStatsEl = null;
    this.intradayStatsHtml = null;
    this.theme = null;           // 当前主题名：'light' | 'dark' | 'custom'
    this.historicalIntradayDate = null;
  }

  connectedCallback() {
    if (this.ctx) return;
    // 每次连接的监听共用 signal；断开时 abort 一次即可全部解绑，重连不会叠加
    this._abort = new AbortController();
    const sig = { signal: this._abort!.signal };
    this.style.position = 'relative';
    this.style.display = 'block';
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;cursor:crosshair;z-index:1';
    const overlay = document.createElement('div');
    overlay.dataset.role = CHART_OVERLAY_ROLE;   // 整体界面导出时按此定位，避免浮层文字重复合成
    overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2';
    // 竞价 hover 弹层专用顶层容器：必须高于画线层（6）与画线面板（8），否则弹层会被画线穿过
    const hoverTop = document.createElement('div');
    hoverTop.dataset.role = CHART_HOVER_ROLE;
    hoverTop.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:12';
    this.canvas = canvas;
    this.overlay = overlay;
    this.hoverTop = hoverTop;
    this.prepend(overlay);
    this.prepend(canvas);
    this.appendChild(hoverTop);

    // 右侧 DOM 侧栏：内含模板提供的 <depth-book> 与挂入的明细卡片，重连时复用不销毁
    if (!this.sideSlot) {
      const sideSlot = document.createElement('div');
      sideSlot.style.cssText = 'position:absolute;z-index:3;background:var(--sw-bg,#fff);border-left:1px solid var(--sw-line,#E3E6EB);box-shadow:-2px 0 10px rgba(31,35,41,.05);overflow:hidden;box-sizing:border-box;display:none;flex-direction:column';
      this.appendChild(sideSlot);
      const statsEl = document.createElement('div');
      statsEl.style.cssText = 'height:100%;overflow:auto;padding:6px 8px;box-sizing:border-box;font:11px/1.6 system-ui,-apple-system,sans-serif;color:var(--sw-text,#1F2329)';
      sideSlot.appendChild(statsEl);
      // 分时模式右列下半部：交易明细，由 workspace 经公开 API 挂入
      const tradeHost = document.createElement('div');
      const tapeMin = LAYOUT.titleH + LAYOUT.headH + LAYOUT.rowH;
      tradeHost.style.cssText = `flex:1 1 32%;min-height:${tapeMin}px;overflow:hidden;display:none;flex-direction:column`;
      sideSlot.appendChild(tradeHost);
      // 分时区间统计面板：激活时占用整个右列，关闭后恢复盘口 / 交易明细
      const intradayStatsEl = document.createElement('div');
      intradayStatsEl.className = 'sc-irange-stats';
      intradayStatsEl.style.cssText = 'flex:1 1 auto;min-height:0;overflow:auto;padding:10px;box-sizing:border-box;display:none';
      sideSlot.appendChild(intradayStatsEl);
      this.sideSlot = sideSlot;
      this.statsEl = statsEl;
      this.sideTradeEl = tradeHost;
      this.intradayStatsEl = intradayStatsEl;
    }
    const sideEl = this.querySelector('[slot="side"]') as DepthSlotElement | null;
    // 盘口必须位于侧栏最上方（statsEl / tradeHost 之后）；prepend 对已在首位的元素是 no-op，
    // 首次连接把模板提供的节点搬进来，重连时也不会被挤到末尾。
    if (sideEl && sideEl !== this.sideSlot.firstElementChild) this.sideSlot.prepend(sideEl);
    this.depthEl = sideEl || null;
    // 底部条 hidden 变化（明细展开/收起）后自动重算：页面无论先改 hidden 还是先调
    // setSideExpanded 都能收敛到正确 footerH，不依赖调用顺序
    this._sideMo?.disconnect();
    this._sideMo = new MutationObserver(() => this.syncSideBars());
    this._sideMo.observe(this.sideTradeEl!, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    // 副图信息栏：组件内部创建并自渲染，页面不再持有或注入该 DOM
    const barsStyle = document.createElement('style');
    barsStyle.textContent = PANE_BARS_CSS + RANGE_CSS + DRAWING_CSS + INTRADAY_RANGE_CSS;
    this.appendChild(barsStyle);
    this.barsStyle = barsStyle;
    const paneBars = document.createElement('div');
    paneBars.id = 'pane-bars';
    this.appendChild(paneBars);
    this.paneBars = paneBars;
    // 主 / 副图高度分隔条：仅在存在可见副图时显示，拖动写入 ctx.subplotRatio 并重新布局
    const resizer = document.createElement('div');
    resizer.className = 'sc-pane-resizer';
    resizer.title = '拖动调整主图 / 副图高度';
    resizer.hidden = true;
    this.appendChild(resizer);
    this.paneResizer = resizer;
    this.bindPaneResizer(resizer, this._abort!.signal);
    // K 线方向键平移：← / → 每次移动一条 K 线柱，视口整体平移且可见根数不变；
    // 仅 K 线模式生效，输入 / 下拉 / 文本编辑区聚焦时不拦截，避免破坏原生键盘操作。
    this.ownerDocument.defaultView?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      if (this.ctx?.mode !== 'candle') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))) return;
      const { start, end } = this.ctx.viewport;
      const count = end - start;
      const n = this.ctx.getSeries().length;
      if (!n || count <= 0) return;
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      const s = Math.max(0, Math.min(n - count, start + delta));
      if (s === start) return;   // 到达序列边界，不重复派发视口事件
      e.preventDefault();
      this.ctx.setViewport({ start: s, end: s + count });
    }, sig);
    // 单击定住 K 线是临时聚焦：仅「点击画布 / 按钮与配置类操作」自动取消定位。
    // 滑动鼠标（crosshair / 竞价段 hover）不构成操作，不订阅这些事件；每帧渲染反馈与
    // 自身 pinned-candle-change 也不订阅，避免刚定住就被清掉。
    const PIN_CLEAR_EVENTS = [
      CHART_EVENTS.VIEWPORT_CHANGE,        // 方向键 / 滚轮 / 拖拽平移
      CHART_EVENTS.CHIPS_TOGGLE, CHART_EVENTS.GAPS_TOGGLE, CHART_EVENTS.AUCTION_TOGGLE,
      CHART_EVENTS.DEPTH_LEVELS_CHANGE, CHART_EVENTS.DEPTH_UNIT_CHANGE,
      CHART_EVENTS.DEPTH_SCENARIO_CHANGE, CHART_EVENTS.VIEW_PANORAMA,
      CHART_EVENTS.PERIOD_CHANGE, CHART_EVENTS.INTRADAY_DAYS_CHANGE,
      CHART_EVENTS.SUBPLOT_CONFIG_CHANGE, CHART_EVENTS.CHIP_MODE_CHANGE,
      CHART_EVENTS.MA_CONFIG_CHANGE, CHART_EVENTS.MACD_PARAMS_CHANGE,
      CHART_EVENTS.THEME_CHANGE, CHART_EVENTS.COMPUTE_MODE_CHANGE,
      CHART_EVENTS.RANGE_CHANGE, CHART_EVENTS.INTRADAY_RANGE_CHANGE,
      CHART_EVENTS.DRAWING_CHANGE, CHART_EVENTS.DRAWING_TOOL_CHANGE,
      CHART_EVENTS.HISTORICAL_INTRADAY_REQUEST,
    ] as const;
    for (const name of PIN_CLEAR_EVENTS) {
      this.addEventListener(name, () => {
        // 双击让位用的 210ms 待定住定时器也要一并取消，避免其它操作后定位又冒出来
        if (this.pinTimer) { clearTimeout(this.pinTimer); this.pinTimer = 0; }
        this.ctx?.setPinnedCandle(null);
      }, sig);
    }
    // K 线区间统计选区浮层（手柄 / 起止日期 / 关闭），选区变化派发 range-change
    this.rangeLayer = new RangeSelectionLayer(this, () => this.ctx, this._abort!.signal);
    // 分时区间统计选区（与 K 线区间统计互不干扰）
    this.intradayRangeLayer = new IntradayRangeLayer(this, () => this.ctx, this._abort!.signal);
    // 分时画线浮层（仅 mode=intraday 且单日、未声明 drawing="off" 时启用）
    this.drawingLayer = new DrawingLayer(this, () => this.ctx, this._abort!.signal);
    // 五档/十档切换后重新分配右列高度：五档时盘口按内容收缩，明细上移填补留白
    this.addEventListener(CHART_EVENTS.DEPTH_LEVELS_CHANGE, () => this.updateSide(this.ctx?.sideRect as SideRect | null), sig);
    // K 线光标跨日时同步刷新筹码统计面板（直方图由 render() 重绘时自行取快照）
    this.addEventListener(CHART_EVENTS.CROSSHAIR_CHANGE, () => {
      if (this.ctx?.mode === 'candle' && this.ctx?.chipsEnabled) this.renderChipStats();
    }, sig);
    // 副图信息栏的渲染与刷新完全由组件自己驱动
    this.addEventListener(CHART_EVENTS.SUBPLOT_CONFIG_CHANGE, () => this.renderPaneBars(), sig);
    this.addEventListener(CHART_EVENTS.LAYOUT_CHANGE, () => this.renderPaneBars(), sig);
    this.addEventListener(CHART_EVENTS.CROSSHAIR_CHANGE, () => this.updatePaneValues(), sig);
    // 单击定住 K 线后同步刷新副图数值；页头由下一帧 price-pane 的 HEAD_CHANGE 更新
    this.addEventListener(CHART_EVENTS.PINNED_CANDLE_CHANGE, () => {
      this.updatePaneValues();
      if (this.ctx?.mode === 'candle' && this.ctx?.chipsEnabled) this.renderChipStats();
    }, sig);
    // 拖动 / 方向键会连续派发 viewport-change：把 DOM 刷新合并到一帧，避免每个整数步重建面板
    this.addEventListener(CHART_EVENTS.VIEWPORT_CHANGE, () => {
      if (this.viewportRefresh) return;
      this.viewportRefresh = window.requestAnimationFrame(() => {
        this.viewportRefresh = 0;
        if (!this.ctx) return;
        this.updatePaneValues();
        if (this.ctx.mode === 'candle' && this.ctx.chipsEnabled) this.renderChipStats();
      });
    }, sig);
    this.addEventListener(CHART_EVENTS.DATA_LOADED, () => this.renderPaneBars(), sig);
    // WebGL 资源重建完成后重绘一帧，否则恢复的画布停留在空白
    this.addEventListener(CHART_EVENTS.WEBGL_CONTEXT_RESTORED, () => this.ctx?.requestRender(), sig);
    paneBars.addEventListener('change', (e: Event) => {
      const idx = Number((e.target as HTMLSelectElement).dataset.pane);
      if (!Number.isNaN(idx)) this.setSubplotIndicator(idx, (e.target as HTMLSelectElement).value);
    }, sig);

    try {
      this.ctx = new ChartContext(this);
    } catch (e: unknown) {
      this.showError(`WebGL2 初始化失败：${(e as Error).message}`);
      return;
    }

    // 初始状态一次性经 configure() 写入（受控），不再逐个直接赋值 ctx 字段
    this.ctx!.configure({
      auctionEnabled: this.getAttribute('auction') !== 'off',
      chipsEnabled: this.getAttribute('chips') !== 'off',
      gapsEnabled: this.getAttribute('gaps') !== 'off',
      mode: this.getAttribute('mode') === 'intraday' ? 'intraday' : 'candle',
    });
    // 声明式均线配置：<price-pane><ma-line period="5" color="#F0A020">…</price-pane>
    const maNodes = [...this.querySelectorAll('ma-line')];
    if (maNodes.length) {
      // 未显式给色时按实例色板依次取橙 / 蓝 / 紫，避免示例页写死 hex；
      // 记录这些「默认分配」项，setTheme 后要按新色板刷新
      const pal = this.ctx!.palette;
      const keys = MA_DEFAULT_KEYS;
      this._defaultMA = maNodes
        .map((n, i) => ({ idx: i, key: keys[i % keys.length], explicit: !!n.getAttribute('color') }))
        .filter((x) => !x.explicit);
      this.ctx!.setMovingAverages(maNodes.map((n, i) => ({
        period: Number(n.getAttribute('period')) || 5,
        color: n.getAttribute('color') || pal[keys[i % keys.length] as keyof Palette],
      })));
    }
    this.querySelectorAll(PANE_SELECTOR).forEach((p: Element) => (p as PaneElementLike).connect?.(this.ctx));
    this.ro = new ResizeObserver(() => this.scheduleLayout());
    this.ro.observe(this);
    this.bindEvents();
    this.layout();

    // 初始模式已在上方 configure() 中一并设置，不调用 setMode（数据尚未加载时它会读 dataset）
    this.ctx!.emit(CHART_EVENTS.COMPUTE_MODE_CHANGE, { mode: this.ctx!.compute.mode, threads: 1, reason: 'js-fallback' });
    const declaredTheme = this.getAttribute('theme');
    if (declaredTheme) this.setTheme(declaredTheme);
    // 声明式 MACD 参数，如 macd="12,26,9"；未声明保持固定默认 (12,26,9)
    const declaredMACD = this.getAttribute('macd');
    if (declaredMACD) this.ctx!.setMACDParams(parseMACDParams(declaredMACD));
    // 声明式分时天数：数据到达后由 setDataset() 应用（此时仅记录偏好）
    const declaredDays = this.getAttribute('intraday-days');
    if (declaredDays) this.ctx!.setIntradayDays(declaredDays);
    const declaredPeriod = this.getAttribute('period');
    if (declaredPeriod) this.ctx!.setPeriod(declaredPeriod);
    const declaredChipMode = this.getAttribute('chip-mode');
    if (declaredChipMode) this.ctx!.setChipMode(declaredChipMode);

    // 无 dataset 属性时不发起任何 fetch：作为 npm 包使用时由 setDataset() 注入内存数据，
    // 避免消费者目录下不存在 './src/data' 而报 404。示例页显式写了 dataset="./src/data"。
    const base = this.getAttribute('dataset');
    if (base) {
      emitEvent(this, CHART_EVENTS.LOAD_START, { base });
      loadDataset(base)
        .then((ds) => this.setDataset(ds))
        .catch((e) => this.showError(`数据加载失败：${e.message}（请通过 HTTP 访问，不要用 file:// 打开）`));
    }
  }

  /** ResizeObserver 可能一帧内触发多次：合并到同一帧，只做一次布局 + 一次补绘 */
  private scheduleLayout(): void {
    if (this.resizeFrame) return;
    this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = 0;
      this.layout();
    });
  }

  disconnectedCallback() {
    this.ro?.disconnect();
    this.ro = null;
    if (this.resizeFrame) { cancelAnimationFrame(this.resizeFrame); this.resizeFrame = 0; }
    if (this.pinTimer) { clearTimeout(this.pinTimer); this.pinTimer = 0; }
    this._sideMo?.disconnect();
    this._sideMo = null;
    this._abort?.abort();       // 一次撤销宿主/canvas/window 上的全部监听
    if (this.viewportRefresh) { cancelAnimationFrame(this.viewportRefresh); this.viewportRefresh = 0; }
    this._abort = null;
    this.ctx?.destroy();
    this.ctx = null;
    // 只移除每次连接都会重建的节点；sideSlot / statsEl / tradeHost / depthEl 保留，
    // 因为其中含模板提供的 <depth-book> 与挂入的明细卡片，销毁会丢内容。
    for (const el of [this.canvas, this.overlay, this.barsStyle, this.paneBars, this.paneResizer, this.hoverTop]) el?.remove();
    this.rangeLayer?.destroy();
    this.rangeLayer = null;
    this.intradayRangeLayer?.destroy();
    this.intradayRangeLayer = null;
    this.drawingLayer?.destroy();
    this.drawingLayer = null;
    this.canvas = this.overlay = this.barsStyle = this.paneBars = null;
    this.paneResizer = null;
    this.hoverTop = null;
  }

  attributeChangedCallback(name: string, oldV: string | null, newV: string | null) {
    if (oldV === newV) return;
    // 守卫必须在 theme 分支之前：元素升级时属性回调先于 connectedCallback，
    // 此时 ctx 尚未建立；连接阶段会统一应用声明式 theme，避免 setTheme 与 theme-change 双派发。
    if (!this.ctx) return;
    if (name === 'theme') { this.setTheme(newV || 'light'); return; }
    if (name === 'mode') this.ctx.setMode(newV || 'candle');
    if (name === 'auction') this.ctx.setAuctionEnabled(newV !== 'off');
    if (name === 'chips') this.ctx.setChipsEnabled(newV !== 'off');
    if (name === 'gaps') this.ctx.setGapsEnabled(newV !== 'off');
    if (name === 'macd') { this.setMACDParams(newV || ''); return; }
    if (name === 'intraday-days') { this.setIntradayDays(newV || 1); return; }
    if (name === 'period') { this.setPeriod(newV || ''); return; }
    if (name === 'chip-mode') { this.setChipMode((newV as ChipMode) || 'histogram'); return; }
    if (name === 'dataset' && newV) {
      emitEvent(this, CHART_EVENTS.LOAD_START, { base: newV });
      loadDataset(newV).then((ds) => this.setDataset(ds)).catch((e) => this.showError(e.message));
    }
  }

  showError(msg: string) {
    if (this.overlay) {
      this.overlay.innerHTML = `<div style="padding:12px;color:var(--sw-up,currentColor);font:13px system-ui">${msg}</div>`;
      // 内容签名与直接写入同步：否则后续 renderOverlay 命中缓存会跳过，错误提示残留
      this.ctx?.invalidateOverlay();
    }
    emitEvent(this, CHART_EVENTS.CHART_ERROR, { message: msg });
  }

  layout() {
    if (!this.ctx) return;
    this.ctx.layout(this.clientWidth || 800, this.clientHeight || 500);
  }

  /** 盘口按内容自适应（十档/五档一致），完整展示不允许滚动；明细占满剩余高度 */
  depthFlex() {
    if (!this.sideExpanded) return '0 0 auto';
    // compact 只显示卖1/买1：用当前下发的两条 bar 高度 + 分界线精确计算，避免裁切或留白
    const bar = parseFloat(this.style.getPropertyValue('--sw-bar-h')) || LAYOUT.barH;
    const split = parseFloat(this.style.getPropertyValue('--sw-split-h')) || LAYOUT.splitH;
    return `0 0 ${2 * bar + 2 * LAYOUT.rowH + split}px`;
  }
  tradeFlex() {
    return '1 1 0%';   // 占满盘口之外的全部剩余高度
  }

  /**
   * 4 条标题/表头行统一分配：以 barH 为基准，把侧栏无法被整数据行消化的余数
   * 均分给这 4 条行（each），除不尽的 left 给买卖分界间隙，从而：
   *   侧栏高 = 4*(barH+each) + 盘口 2*levels*rowH + (splitH+left) + 明细卡片 border 1 + M*rowH
   * 明细视口因此恰好是 M 个整行，既无半行也无底部留白。
   */
  syncSideBars() {
    const s = this.sideSlot;
    if (!s || s.style.display === 'none' || !this.depthEl || !this.sideTradeEl) return;
    const H = parseFloat(s.style.height) || 0;
    if (!H) return;
    const levels = this.sideExpanded ? 1 : (this.depthEl.levels || 10);
    // 用实测可见性而非 hidden 属性：页面可能先调 setSideExpanded 再改 hidden，
    // 配合下方的 MutationObserver，两种顺序都能得到正确 footerH
    const footer = this.sideTradeEl.querySelector('.tape-footer');
    const footerH = footer && footer.getClientRects().length
      ? Math.round(footer.getBoundingClientRect().height) : 0;
    const base = 4 * LAYOUT.barH + 2 * levels * LAYOUT.rowH + LAYOUT.splitH + 1 + footerH;
    const R = Math.max(0, H - base);
    const rows = Math.floor(R / LAYOUT.rowH);
    const rem = R - rows * LAYOUT.rowH;           // 0 ~ rowH-1
    const each = Math.floor(rem / 4);             // 均分给 4 条标题/表头行
    const left = rem - 4 * each;                  // 除不尽的余数给买1/卖1 间隙
    this.style.setProperty('--sw-bar-h', `${LAYOUT.barH + each}px`);
    this.style.setProperty('--sw-split-h', `${LAYOUT.splitH + left}px`);
    if (this.sideExpanded) this.depthEl.style.flex = this.depthFlex();
  }

  /** 侧栏内展开成交明细：十档收缩为 1 档，明细占满剩余高度 */
  setSideExpanded(on: boolean) {
    this.sideExpanded = !!on;
    this.depthEl?.setCompact?.(this.sideExpanded);
    this.syncSideBars();   // 档数变了，4 条行与间隙的均分要重算
    // 展开时盘口固定为「标题+列头+卖1+分隔线+买1」的精确高度，明细占满剩余
    if (this.depthEl) this.depthEl.style.flex = this.depthFlex();
    if (this.sideTradeEl) this.sideTradeEl.style.flex = this.tradeFlex();
  }

  updateSide(rect: SideRect | null) {
    const s = this.sideSlot;
    if (!s) return;
    if (!rect) { s.style.display = 'none'; return; }
    s.style.display = 'flex';
    s.style.left = `${rect.x}px`;
    s.style.top = `${rect.y}px`;
    s.style.width = `${rect.w}px`;
    s.style.height = `${rect.h}px`;
    const chips = rect.content === 'chips';
    // 区间统计（分时 / K 线共用）激活时整列让位给统计面板；K 线默认侧栏是筹码统计，
    // 因此 irs 优先级高于 chips，不能因 chips 而跳过。
    const irs = !!this.intradayStatsHtml;
    // 缺数据的功能区直接留白：隐藏对应区域，另一区域占满侧栏；两者都缺时 rect 为 null，整列隐藏
    const avail = this.currentSideAvailability();
    if (this.intradayStatsEl) this.intradayStatsEl.style.display = irs ? 'block' : 'none';
    if (this.depthEl) {
      this.depthEl.style.display = chips || irs || !avail.hasDepth ? 'none' : 'block';
      // 盘口按内容自适应，十档 20 行与五档 10 行都完整展示；明细上移占满剩余
      this.depthEl.style.flex = chips ? '' : this.depthFlex();
      // 任何档位都不允许盘口内部滚动（展开态固定 66px 刚好容纳卖1/买1）
      this.depthEl.style.overflow = chips ? '' : 'hidden';
      this.depthEl.setCompact?.(!chips && !!this.sideExpanded);
    }
    if (this.sideTradeEl) {
      // 当侧栏首元素是 <trade-tape> 时没有明细卡片寄主；
      // tradeHost 自带 min-height:66px，留着会在列表底部撑出空白。
      const tapeOnly = this.depthEl?.tagName.toLowerCase() === 'trade-tape';
      this.sideTradeEl.style.display = chips || tapeOnly || irs || !avail.hasTrades ? 'none' : 'flex';
      this.sideTradeEl.style.flex = chips || tapeOnly ? '' : this.tradeFlex();
    }
    if (this.statsEl) {
      this.statsEl.style.display = chips && !irs ? 'block' : 'none';
      if (chips) this.renderChipStats();
    }
    if (!chips) this.syncSideBars();
  }

  /** 筹码峰下半部：分区统计面板（主指标 + 居中成本 + 两组成本分布），随 K 线光标联动 */
  renderChipStats() {
    const c = chipSnapshotAt(this.ctx!)?.stat;
    // 缺筹码数据时清空统计面板，避免残留上一次数据集的旧数值
    if (!c || !this.statsEl) {
      if (this.statsEl && this.chipStatsHtml) { this.statsEl.innerHTML = ''; this.chipStatsHtml = ''; }
      return;
    }
    const num = 'font-variant-numeric:tabular-nums';
    const row = (k: string, v: unknown, strong?: boolean) =>
      `<div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:2px 0">`
      + `<span style="color:var(--sw-muted,#6B7280);font-size:11px">${k}</span>`
      + `<b style="font-weight:${strong ? 500 : 400};font-size:${strong ? 13 : 11}px;text-align:right;${num}">${v}</b></div>`;
    const group = (title: string, lo: unknown, hi: unknown, conc: unknown) =>
      `<div style="margin-top:8px;padding-top:6px;border-top:1px solid var(--sw-line,#EEF0F3)">`
      + `<div style="font-size:10px;color:var(--sw-muted,#9AA3AF);letter-spacing:.3px;margin-bottom:2px">${title}</div>`
      + row('区间', `${lo}–${hi}`) + row('集中度(面板口径)', conc) + `</div>`;
    const pct = c.profitRatio * 100;
    const head = `<div style="background:var(--sw-panel,#FAFBFC);border-bottom:1px solid var(--sw-line,#ECEEF1);padding:5px 8px;margin:-6px -8px 8px;display:flex;align-items:center;justify-content:space-between;gap:8px">`
      + `<b style="font:500 12px/1.4 system-ui,-apple-system,sans-serif;color:var(--sw-text,#1F2329)">筹码统计</b>`
      + `<span style="font:10px/1.4 system-ui,-apple-system,sans-serif;color:var(--sw-muted,#6B7280);${num}">${c.date}</span></div>`;
    const main = `<div style="margin-bottom:8px">`
      + `<div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px">`
      + `<span style="color:var(--sw-muted,#6B7280);font-size:11px">获利比例</span>`
      + `<b style="font:500 18px/1.2 system-ui,-apple-system,sans-serif;color:var(--sw-up,#E24B4A);${num}">${pct.toFixed(2)}%</b></div>`
      + `<div style="height:6px;border-radius:3px;background:var(--sw-line,#ECEEF1);overflow:hidden;margin-top:6px">`
      + `<div style="width:${Math.max(0, Math.min(100, pct))}%;height:100%;background:var(--sw-up,#E24B4A)"></div></div></div>`;
    // 软件面板口径：「平均成本」= COST(50)（分布中位/中心），加权平均成本另列
    const html = head + main + row('平均成本', c.avgCost.toFixed(2), true)
      + row('加权均成本', c.weightedAvgCost != null ? c.weightedAvgCost.toFixed(2) : '—')
      + group('90% 成本分布', c.cost90Low.toFixed(2), c.cost90High.toFixed(2), `${(c.concentration90 * 100).toFixed(2)}%`)
      + group('70% 成本分布', c.cost70Low.toFixed(2), c.cost70High.toFixed(2), `${(c.concentration70 * 100).toFixed(2)}%`);
    if (html === this.chipStatsHtml) return;
    this.statsEl.innerHTML = html;
    this.chipStatsHtml = html;
  }

  bindEvents() {
    const c = this.canvas!;
    // 统一注入本次连接的 signal，断开时 abort 即解绑全部交互监听
    const add = (target: EventTarget, type: string, fn: Function, opts?: AddEventListenerOptions) =>
      target.addEventListener(type, fn as EventListener, { ...(opts || {}), signal: this._abort!.signal });
    // 盘口单位：子组件发 request，这里统一转成唯一的 depth-unit-change
    add(this, CHART_EVENTS.DEPTH_UNIT_REQUEST, (e: CustomEvent<{ unit: DepthUnit }>) => {
      if (e.target !== this) this.setDepthUnit(e.detail?.unit);
    });
    add(c, 'mousemove', (e: MouseEvent) => {
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (this.dragging) {
        const main = this.ctx!.mainRect();
        const barPx = main ? main.w / this.ctx!.visibleCount() : 8;
        // 以 pointerdown 的起点为固定基准累计位移：不足一根的残余保留到后续 move，
        // 旧实现每次都把 lastX 重置为当前 x，慢速拖动时位移被反复丢弃 → 拖不动 / 卡顿。
        const total = Math.round((x - this.dragAnchorX) / barPx);
        const steps = total - this.dragApplied;
        if (steps !== 0) {
          this.ctx!.panBy(-steps);
          this.dragApplied = total;
        }
        this.lastX = x;
        // 拖动期间不做 hover 联动，避免每步派发光标事件与额外重绘
        return;
      }
      this.ctx!.setPointer(x, y);
      // 三段互斥：开盘竞价列 / 尾盘竞价段 / 连续竞价主图区
      const ai = this.ctx!.auctionIndexAtX(x);
      const ci = this.ctx!.closingIndexAtX(x);
      if (ai != null) {
        this.ctx!.setCrosshair(null);
        this.ctx!.setClosingHover(null);
        this.ctx!.setAuctionHover(ai);
      } else if (ci != null) {
        this.ctx!.setCrosshair(null);
        this.ctx!.setAuctionHover(null);
        this.ctx!.setClosingHover(ci);
      } else {
        this.ctx!.setAuctionHover(null);
        this.ctx!.setClosingHover(null);
        this.ctx!.setCrosshair(this.ctx!.indexAtX(x));
      }
    });
    add(c, 'mouseleave', () => {
      this.dragging = false;
      this.dragApplied = 0;
      this.setDragCursor(false);
      this.ctx!.setPointer(null);
      this.ctx!.setCrosshair(null);
      this.ctx!.setAuctionHover(null);
      this.ctx!.setClosingHover(null);
    });
    // 单击（非双击）定住某根 K 线：稍作延迟，若 dblclick 到达则让位给「打开历史分时」
    add(c, 'click', (e: MouseEvent) => {
      // 拖动产生的 click 只消费标记，不取消已有定位、也不启动定住定时器
      if (this.suppressClick) {
        this.suppressClick = false;
        clearTimeout(this.pinTimer);
        this.pinTimer = 0;
        return;
      }
      if (this.ctx?.mode !== 'candle' || e.detail > 1) return;
      // 任何点击都先取消上一次定位；点在 K 线上时再由 210ms 定时器定住这一根
      this.ctx?.setPinnedCandle(null);
      const x = e.clientX - c.getBoundingClientRect().left;
      const i = this.ctx.indexAtX(x);
      if (i == null) return;
      clearTimeout(this.pinTimer);
      this.pinTimer = window.setTimeout(() => {
        this.pinTimer = 0;
        this.ctx?.setPinnedCandle(i);
      }, 210);
    });
    add(c, 'pointerdown', (e: MouseEvent) => {
      // 每次按下重置抑制标记：即使上次拖动没有派发 click，也不会吞掉下一次正常单击
      this.suppressClick = false;
      this.dragging = true;
      this.dragAnchorX = e.clientX - c.getBoundingClientRect().left;
      this.dragApplied = 0;
      this.lastX = this.dragAnchorX;
      this.setDragCursor(true);
    });
    add(window, 'pointerup', this.onPointerUp!);
    add(window, 'pointercancel', this.onPointerUp!);
    add(c, 'wheel', (e: WheelEvent) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const main = this.ctx!.mainRect();
      const anchor = main ? (e.clientX - rect.left - main.x) / main.w : 0.5;
      this.ctx!.zoomBy(e.deltaY > 0 ? 1.12 : 0.89, Math.min(1, Math.max(0, anchor)));
    }, { passive: false });
    // 日 K / 分钟级 K 双击蜡烛：请求查看该根所属交易日的历史分时
    // （分钟 K 跨多个交易日，按 bar.tradeDate 定位；周 / 月 / 季 / 年 K 仍不响应，避免周期末日语义歧义）
    add(c, 'dblclick', (e: MouseEvent) => {
      clearTimeout(this.pinTimer);   // 双击不改变定住的 K 线
      this.pinTimer = 0;
      const ctx = this.ctx;
      if (!ctx || ctx.mode !== 'candle') return;
      const minuteK = periodMeta(ctx.period)?.kind === 'minute';
      if (!minuteK && ctx.period !== '1d') return;
      const x = e.clientX - c.getBoundingClientRect().left;
      const i = ctx.indexAtX(x);
      if (i == null) return;
      const bar = ctx.getBars()[i] as { tradeDate?: string; label?: string } | undefined;
      const tradeDate = bar?.tradeDate;
      if (!tradeDate) return;
      emitEvent(this, CHART_EVENTS.HISTORICAL_INTRADAY_REQUEST, {
        tradeDate, barIndex: i, source: 'candle-dblclick',
        ...(minuteK ? { time: bar?.label ?? '' } : {}),
      });
    });
  }

  // ---- 公共 API ----
  /** 主题：预设名（light / dark）、自定义色板对象，或 null 恢复默认 */
  setTheme(theme: string | Record<string, string> | null) {
    // 与 workspace 主题共用同一归一口径：自定义对象经 createPalette 过滤非法键/非字符串值，
    // 保证 WebGL 实例色板与 --sw-* CSS 变量同源；light/dark/null 仍是完整 19 键色板。
    const resolved = resolveWorkspaceTheme(theme);
    this.theme = typeof theme === 'string' ? (theme || 'light') : 'custom';
    // 实例级色板：不再就地覆盖全局 PALETTE，渲染帧内由 withPalette 临时生效
    const palette = { ...resolved.palette };
    if (this.ctx) this.ctx.setPalette(palette);
    // CSS 变量只写到本实例 host（含 shadow DOM 的后代可继承），不再污染 :root / 其它实例
    // 19 色由统一映射表生成（与 workspace 主题严格一致），避免手写遗漏或串名；
    // 5 个尺寸取 LAYOUT 基准，--sw-bar-h / --sw-split-h 会被 syncSideBars() 按侧栏余数覆盖。
    const vars: Record<string, string> = {};
    for (const key of Object.keys(WORKSPACE_CSS_VARS) as PaletteKey[]) {
      vars[WORKSPACE_CSS_VARS[key]] = palette[key];
    }
    for (const [name, value] of Object.entries(WORKSPACE_SIZE_VARS)) vars[name] = value;
    for (const [k, v] of Object.entries(vars)) this.style.setProperty(k, v);
    // 独立使用 <stock-chart> 时也让滚动条 / 原生控件随主题（筹码统计等可滚动区域）
    applyScrollbarTheme(this, resolved);
    // vars 里的 bar 基准值会覆盖 syncSideBars 的实际分配，必须立刻重算，
    // 否则运行时切主题后 4 条标题/表头行被打回 24px，明细视口出现半行/留白。
    this.syncSideBars();
    this.refreshDefaultMAColors(palette);
    this.ctx?.requestRender();
    emitEvent(this, CHART_EVENTS.THEME_CHANGE, { theme: this.theme, palette });
    return palette;
  }

  /** 主题切换后只刷新「组件默认分配」的均线颜色，保留用户显式给色与自定义配置 */
  refreshDefaultMAColors(palette: Palette) {
    if (!this.ctx || !this._defaultMA.length) return;
    const list = this.ctx.maConfig.map((m: MAConfig, i: number) => {
      const d = this._defaultMA.find((x: DefaultMAItem) => x.idx === i);
      return d ? { ...m, color: palette[d.key as keyof Palette] } : m;
    });
    this.ctx.setMovingAverages(list);
  }

  /** 当前主题名与实例色板快照 */
  getTheme() {
    const p = this.ctx?.palette || PALETTE;
    return { theme: this.theme, palette: { ...p } };
  }

  /** 只读状态快照：页面不再需要访问可变的 ChartContext */
  getState() {
    const c = this.ctx;
    return {
      mode: c?.mode ?? null, period: c?.period ?? null, chipMode: c?.chipMode ?? null,
      crosshair: c?.crosshair ?? null, viewport: c ? { ...c.viewport } : null,
      datasetReady: !!c?.dataset,
      // getState().pano 恒为数据集原始全景盘口（L1 派生），不再被场景切换覆盖
      pano: c?.dataset?.depthFull ? { ...c.dataset.depthFull } : null,
      depthScenario: this.depthScenario, depthUnit: this.depthUnit,
    };
  }

  /** 只读：当前盘口场景的全景盘口（normal=原始；limitUp/limitDown=封单盘口）。
   *  与 getState().pano 分离，供页面 renderPanorama() 读取，场景切换不污染 dataset.depthFull。 */
  getScenarioPano(): DepthBookSnapshot | null {
    return this.scenarioPano ? { ...this.scenarioPano } : null;
  }

  /** 已加载的数据集快照（顶层浅拷贝，防止替换内部引用的键；写入走 setDetailData / setDepthScenario） */
  getDataset(): ChartDataset | null {
    const ds = this.ctx?.dataset;
    return ds ? { ...ds } : null;
  }

  /** 当前右侧栏数据可用性：主图按 detailData 自动判定，历史分时 mini 由视图显式注入 */
  private currentSideAvailability(): SideDataAvailability {
    return this.sideAvailability ?? sideDataAvailability(this.detailData);
  }
  /** 显式设置右侧栏数据可用性（历史分时 mini 的盘口由委托流回放、dataset.depth 恒为空）；null = 恢复自动 */
  setSideAvailability(a: SideDataAvailability | null): void {
    this.sideAvailability = a;
    this.ctx?.applyLayout();
    this.updateSide(this.ctx?.sideRect ?? null);
  }
  getSideAvailability(): SideDataAvailability { return { ...this.currentSideAvailability() }; }

  /** 注入 L2 / 场景数据；setDataset 自动调用，也可单独更新 */
  setDetailData(data: Partial<DetailData> = {}) {
    this.detailData = { ...(this.detailData || {}), ...data };
    if (data.depthFull !== undefined) this.ctx?.setDepthFull(data.depthFull);
    emitEvent(this, CHART_EVENTS.DETAIL_DATA_CHANGE, { ...this.detailData });
    // 数据可用性可能改变右列宽度 / 功能区显隐：数据写入完成后再算一次布局
    this.ctx?.applyLayout();
  }

  /** 切换盘口场景：组件内部改数据并重绘，页面只消费结构化事件 */
  setDepthScenario(key: string) {
    this.depthScenario = key;   // 数据未就绪时先记录，setDataset 会重新应用
    const sc = this.detailData?.depthScenarios?.[key];
    // 无对应场景时回退到数据集默认盘口 / 全景，保证页面侧栏总有数据
    const depth = sc?.depth ?? this.detailData?.depth ?? null;
    const pano = sc?.pano ?? this.detailData?.depthFull ?? null;
    // 场景 pano 只保存在组件独立字段，绝不写回 dataset.depthFull（运行时派生层 L1 产物保持只读）。
    // 全景视图经 depth-scenario-change 事件 / getScenarioPano() 读取，切回 normal 自动恢复原始盘口。
    this.scenarioPano = (pano as DepthBookSnapshot | null) ?? null;
    emitEvent(this, CHART_EVENTS.DEPTH_SCENARIO_CHANGE, { key, depth, pano });
  }

  setDepthUnit(unit: DepthUnit) {
    this.depthUnit = unit === 'amount' ? 'amount' : 'volume';
    // 根容器是 depth-unit-change 的唯一派发源；子组件只发 request，避免同一操作双派发
    emitEvent(this, CHART_EVENTS.DEPTH_UNIT_CHANGE, { unit: this.depthUnit });
  }

  /** 编程式交互（URL 参数 / 外部自动化），不再暴露 ctx */
  setCrosshair(index: number | null) { this.ctx?.setCrosshair(index); }
  setPointer(x: number | null, y?: number) { this.ctx?.setPointer(x, y); }
  setAuctionHover(index: number | null) { this.ctx?.setAuctionHover(index); }
  setClosingHover(index: number | null) { this.ctx?.setClosingHover(index); }

  /** 明细卡片 / 覆盖层统一经公开 API 挂载，不接触内部节点 */
  attachDetailCard(card: HTMLElement) {
    if (card && this.sideTradeEl && card.parentElement !== this.sideTradeEl) this.sideTradeEl.appendChild(card);
  }
  detachDetailCard(card: HTMLElement, home: HTMLElement) {
    if (card && home && card.parentElement === this.sideTradeEl) home.appendChild(card);
  }
  attachCover(el: HTMLElement) { if (el && el.parentElement !== this) this.appendChild(el); }

  /** 布局所需的 DOM 属性由 element 层读取后交给 core，core 不再 querySelector */
  getLayoutHints() {
    const auctionEl = this.querySelector('auction-pane');
    const sideEl = this.querySelector('[slot="side"]');
    const chip = this.ctx?.panes.find((p: PaneElementLike) => p.tagName.toLowerCase() === 'chip-pane');
    return {
      auctionWidth: parseFloat(auctionEl?.getAttribute('width') || '') || 150,
      chipWidth: parseFloat(chip?.getAttribute('width') || '') || 170,
      sideWidth: parseFloat(sideEl?.getAttribute('width') || '') || 210,
      bottomInset: this._bottomInset,
      subplotRatio: this.ctx?.subplotRatio ?? 0.5,
      sideHidden: this.ctx?.mode === 'intraday' && !this.ctx?.sideStatsActive
        && (() => { const a = this.currentSideAvailability(); return !a.hasTrades && !a.hasDepth; })(),
      chipsHidden: this.ctx?.mode === 'candle' && !dataAvailability(this.ctx?.dataset).chips,
    };
  }

  // ---- 副图信息栏：组件内部自渲染（原先在 index.html 中） ----
  /**
   * 副图信息栏文本。每个指标渲染为「标签 + 定宽数值」，标签与数值着色与 indicator-pane
   * 绘制的曲线 / 柱一致（MA5、DIF、K = avg；MA10、DEA、D、量比 = chipLoss；J = up；
   * 量柱 / MACD 柱按当根涨跌 up / down）。数值区按指标给固定宽度（ch，等宽数字），
   * 鼠标划过时数值长短变化不会让后面的指标左右跳动。
   */
  paneValueText(name: string, idx: number | null) {
    const ctx = this.ctx!;
    const intraday = ctx.mode === 'intraday';
    const bars = ctx.getBars();
    const i = idx != null ? idx : (intraday ? ctx.getSeries().length - 1 : ctx.viewport.end - 1);
    const pal = ctx.palette;
    const colorOf = (key: SubplotColorKey) => `var(${WORKSPACE_CSS_VARS[key]},${pal[key]})`;
    const item = (label: string, value: string, color: SubplotColorKey = 'text', width = 8) =>
      `<span class="iv" style="--iv-c:${colorOf(color)}"><i>${label}</i><b style="width:${width}ch">${value}</b></span>`;
    const b = (v: unknown) => `<b>${v}</b>`;
    const num = (v: unknown) => Number(v ?? 0);
    const dash = '—';
    // 量额：≥1 万走万 / 亿两位小数，不足 1 万显示整数（避免「6000.00」这种假精度）
    const qty = (v: unknown) => (Math.abs(num(v)) >= 1e4 ? shortNum(v) : String(Math.round(num(v))));
    const ext = getSubplotIndicator(name);
    if (ext) {
      // 扩展副图：文案由描述符提供；当前模式不适用时给出提示而不是报错
      if (!subplotAvailableIn(ext, ctx.mode)) return ext.unavailableText ?? `${ext.label}（当前模式不可用）`;
      return ext.valueText(ctx, i, { b, shortNum, item });
    }
    if (name === 'VOL' || name === 'AMOUNT') {
      const field = name === 'VOL' ? 'volume' : 'amount';
      const label = name === 'VOL' ? '量' : '额';
      if (intraday) {
        // 分时副图只画量柱（不叠加日线均线），信息栏也只给当根量额，按该柱涨跌着色
        const pts = ctx.getSeries() as IntradayPoint[];
        const p = ctx.pointAt(i) ?? pts[i];   // 播放中当前分钟取分钟内快照
        const prev = i > 0 ? pts[i - 1] : null;
        const pre = ctx.intradayBasePrice ?? ctx.dataset?.manifest.preClose ?? 0;
        const sameDay = !!prev && (!p?.tradeDate || !prev.tradeDate || p.tradeDate === prev.tradeDate);
        const up = p ? (sameDay ? p.price >= prev!.price : p.price >= pre) : true;
        return item(label, p ? qty(p[field]) : dash, up ? 'up' : 'down', 9);
      }
      const res = ctx.compute.indicator(name, bars, {}) as IndicatorResult;
      const cur = res.values[i];
      const maKeys: SubplotColorKey[] = ['avg', 'chipLoss'];
      const ma = adaptiveMAPeriods([5, 10], bars.length).map((n, k) => {
        const v = (ctx.compute.indicator('MA', bars, { n, field }) as IndicatorResult).values[i]?.value;
        return item(`MA${n}`, v == null ? dash : qty(v), maKeys[k % maKeys.length], 9);
      }).join('');
      return `${ma}${item(label, cur ? qty(cur.value) : dash, cur?.up === false ? 'down' : 'up', 9)}`;
    }
    const macdP = name === 'MACD' ? ctx.getMACDParams() : null;
    const res = ctx.compute.indicator(name === 'VOL_RATIO' ? 'VOL_RATIO' : name, bars, macdP || {}) as IndicatorResult;
    const mapped = intraday
      ? Math.max(0, res.values.length - ctx.visibleCount()) + (i - ctx.viewport.start)
      : i;
    const v = res.values[mapped];
    if (!v) return '';
    const fx = (x: unknown, d: number) => (x == null ? dash : num(x).toFixed(d));
    const muted = (t: string) => `<span class="ip">${t}</span>`;
    if (name === 'MACD') {
      return `${muted(macdParamsText(macdP!))}${item('MACD', fx(v.macd, 3), num(v.macd) >= 0 ? 'up' : 'down', 8)}`
        + `${item('DIFF', fx(v.dif, 3), 'avg', 8)}${item('DEA', fx(v.dea, 3), 'chipLoss', 8)}`;
    }
    if (name === 'KDJ') {
      return `${muted('(9)')}${item('K', fx(v.k, 1), 'avg', 6)}${item('D', fx(v.d, 1), 'chipLoss', 6)}${item('J', fx(v.j, 1), 'up', 6)}`;
    }
    return `${muted('(5日)')}${item('量比', fx(v.value, 2), 'chipLoss', 6)}`;
  }

  updatePaneValues() {
    if (!this.ctx?.dataset || !this.paneBars) return;
    for (const b of this.getSubplotLayout()) {
      const el = this.paneBars.querySelector(`[data-vals="${b.index}"]`);
      if (!el) continue;
      const text = this.paneValueText(b.indicator, this.ctx.crosshair ?? this.ctx.pinnedCandle ?? null);
      if (this.paneValueSig.get(el) === text) continue;
      el.innerHTML = text;
      this.paneValueSig.set(el, text);
    }
  }

  /** 主 / 副图分隔条：分隔条 y = plotH × (1 − 副图占比)，
   * 因此向下拖要减小副图占比才能让分隔条与指针同向移动（主图变高） */
  private bindPaneResizer(el: HTMLDivElement, signal: AbortSignal): void {
    let startY = 0, startRatio = 0.5, plotH = 1, active = false;
    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if (el.hidden || !this.ctx?.size) return;
      active = true;
      startY = e.clientY;
      startRatio = this.ctx.subplotRatio;
      plotH = Math.max(1, this.ctx.size.h - (this._bottomInset || 0));
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
      e.preventDefault();
    }, { signal });
    el.addEventListener('pointermove', (e: PointerEvent) => {
      if (!active) return;
      const r = Math.max(0.15, Math.min(0.85, startRatio - (e.clientY - startY) / plotH));
      this.ctx?.setSubplotRatio(r);
    }, { signal });
    const end = (e: PointerEvent): void => {
      if (!active) return;
      active = false;
      el.classList.remove('dragging');
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    el.addEventListener('pointerup', end, { signal });
    el.addEventListener('pointercancel', end, { signal });
  }

  /** 画布拖动时指针切换为手型（grabbing），松开 / 离开恢复十字星；分时与 K 线共用同一画布 */
  private setDragCursor(on: boolean): void {
    if (this.canvas) this.canvas.style.cursor = on ? 'grabbing' : 'crosshair';
  }

  /** 副图信息栏结构签名：结构不变时只更新位置，不重建 DOM（避免宽度拖动时内容清空再生成） */
  private paneBarsStructure = '';

  renderPaneBars() {
    if (!this.ctx?.dataset || !this.paneBars) return;
    const layout = this.getSubplotLayout();
    const ds = this.ctx.dataset;
    const avail = dataAvailability(ds);
    // 数据可用性变化也要重建下拉（缺数据的指标选项需随之禁用）
    const gates = Object.entries(INDICATOR_DATA_GATE)
      .map(([id, key]) => `${id}:${key === 'intradayMulti'
        ? (avail.intradayMulti || (ds?.prevIntraday?.length ?? 0) > 0 ? 1 : 0)
        : (avail[key] ? 1 : 0)}`).join(',');
    const structure = `${this.ctx.mode}|${gates}|${layout.map((b: SubplotLayout) => `${b.index}:${b.indicator}`).join('|')}`;
    // 组件重连会换新容器（内容为空），仅比结构会漏重建
    if (structure !== this.paneBarsStructure || this.paneBars.children.length !== layout.length) {
      this.paneBarsStructure = structure;
      this.paneBars.innerHTML = layout.map((b: SubplotLayout) => {
        // 首个副图类型也可编辑（默认仍为成交量），与其余副图共用同一套下拉
        return `<div class="pane-bar">
        <select data-pane="${b.index}">
          ${subplotIndicatorIds().map((n) => {
            // 当前模式不可用的扩展指标（如成交对比仅分时）：选项置灰并标注；已选中的保留可见
            const ext = getSubplotIndicator(n);
            const off = !!ext && !subplotAvailableIn(ext, this.ctx!.mode);
            const gate = INDICATOR_DATA_GATE[n];
            const noData = !!gate && (gate === 'intradayMulti'
              ? !avail.intradayMulti && !(ds?.prevIntraday?.length)
              : !avail[gate]);
            const label = off ? (ext!.unavailableText ?? `${subplotIndicatorLabel(n)}（当前模式不可用）`)
              : noData ? `${subplotIndicatorLabel(n)}（暂无数据）` : subplotIndicatorLabel(n);
            const dis = (off || noData) && n !== b.indicator;
            return `<option value="${n}"${n === b.indicator ? ' selected' : ''}${dis ? ' disabled' : ''}>${label}</option>`;
          }).join('')}
        </select>
        <span class="vals" data-vals="${b.index}"></span>
        </div>`;
      }).join('');
    }
    // 位置单独更新：宽度 / 高度变化不销毁 select 等交互 DOM
    const bars = this.paneBars.querySelectorAll<HTMLElement>('.pane-bar');
    layout.forEach((b: SubplotLayout, i: number) => {
      const el = bars[i];
      if (!el) return;
      el.style.left = `${b.x}px`;
      el.style.top = `${b.y}px`;
      el.style.width = `${b.w}px`;
      el.style.height = `${b.h}px`;
    });
    const resizer = this.paneResizer;
    if (resizer) {
      if (!layout.length) resizer.hidden = true;
      else {
        const first = layout[0];
        resizer.hidden = false;
        resizer.style.left = `${first.x}px`;
        resizer.style.top = `${first.y - 6}px`;
        resizer.style.width = `${first.w}px`;
      }
    }
    this.updatePaneValues();
  }

  /** 导出当前图形（WebGL 画布 + 浮层文字）为 PNG/JPEG dataURL：先等一帧渲染完成，
   *  再在 2D 画布上合成，避免 WebGL 缓冲被清空导致空白图。 */
  async exportImageResult(options: ImageExportOptions = {}): Promise<ImageExportResult> {
    const empty = { dataUrl: '', width: 0, height: 0, canvas: null as unknown as HTMLCanvasElement };
    if (!this.canvas || !this.ctx) return empty;
    this.ctx.requestRender();
    const view = this.ownerDocument.defaultView;
    if (view) {
      await new Promise<void>((resolve) => {
        view.requestAnimationFrame(() => view.requestAnimationFrame(() => resolve()));
      });
    }
    // 只合成主浮层（价格 / 时间 / 竞价 / 缺口标签）；hover 弹层与右侧栏 DOM 不属于图形画布
    const roots = this.overlay ? [this.overlay] : [];
    return composeChartImage(this.canvas, roots, options);
  }

  async exportImage(options: ImageExportOptions = {}): Promise<string> {
    return (await this.exportImageResult(options)).dataUrl;
  }

  /** 触发浏览器下载导出的图片；返回同一 dataURL 便于调用方预览 */
  async downloadImage(filename = 'stock-chart.png', options: ImageExportOptions = {}): Promise<string> {
    // 未显式指定文件名时，JPEG 导出用 .jpg 后缀
    if (filename === 'stock-chart.png' && options.format === 'jpeg') filename = 'stock-chart.jpg';
    const dataUrl = await this.exportImage(options);
    if (!dataUrl) return '';
    const a = this.ownerDocument.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
    return dataUrl;
  }

  setDataset(dataset: Partial<ChartDataset>) {
    // 归一化：支持只注入部分分片（如 setDataset({ bars })），缺失字段给安全空值。
    // 逐字段 nullish 兜底（不用 {...默认值, ...dataset} 展开）：deriveDataset 按需派生时
    // 会给未启用字段返回「显式 undefined」键，展开会把安全默认值反噬成 undefined，
    // 下游 setDetailData / setDepthScenario / renderChipStats 随之读到 undefined。
    const d: Partial<ChartDataset> = dataset || {};
    const ds = {
      ...d,
      manifest: d.manifest ?? {},
      bars: d.bars ?? [],
      intraday: d.intraday ?? [],
      intradayMulti: d.intradayMulti ?? [],
      chips: d.chips ?? [],
      auction: d.auction ?? [],
      trades: d.trades ?? [],
      depth: d.depth ?? [],
      orders: d.orders ?? [],
      depthFull: d.depthFull ?? null,
      depthScenarios: d.depthScenarios ?? {},
    } as ChartDataset;
    this.ctx!.setDataset(ds);
    this.setDetailData({
      trades: ds.trades, orders: ds.orders, depth: ds.depth as Record<string, unknown>,
      depthFull: ds.depthFull || null, depthScenarios: ds.depthScenarios || null,
      manifest: ds.manifest,
    });
    this.setDepthScenario(this.depthScenario);   // 数据就绪后应用（含 URL 预设的场景）
    this.renderChipStats();
    this.updateSide(this.ctx!.sideRect);
    emitEvent(this, CHART_EVENTS.DATASET_READY, { dataset: ds });
  }
  /** 切换模式前保存离开模式的状态，切换后恢复目标模式状态（按实例内存常驻） */
  setMode(mode: ChartMode) {
    const ctx = this.ctx;
    if (!ctx || ctx.mode === mode) return;
    const host = this.modeStateHost();
    rememberModeState(host, ctx.mode as 'intraday' | 'candle', captureModeState(host));
    ctx.setMode(mode);
    const saved = savedModeState(host, ctx.mode as 'intraday' | 'candle');
    if (saved) restoreModeState(host, saved);
  }

  /** 状态快照：导出 / 导入两种模式的常驻状态 */
  getModeStates(): ModeStateMap { return exportModeStates(this.modeStateHost()); }
  setModeStates(map: ModeStateMap): void { importModeStates(this.modeStateHost(), map); }

  /** 把本组件包装成状态仓库所需的结构化 API 子集；缓存同一对象作为 WeakMap 键 */
  private _modeHostObj: ModeStateHost | null = null;
  private modeStateHost(): ModeStateHost {
    if (this._modeHostObj) return this._modeHostObj;
    const c = this;
    const ctx = () => c.ctx!;
    this._modeHostObj = {
      get mode() { return ctx().mode as 'intraday' | 'candle'; },
      get pinnedCandle() { return ctx().pinnedCandle ?? null; },
      getState: () => c.getState(),
      getDrawingState: () => c.getDrawingState(),
      getRangeSelection: () => c.getRangeSelection(),
      getIntradayRange: () => c.getIntradayRange(),
      setViewport: (v) => c.setViewport(v),
      setCrosshair: (i) => ctx().setCrosshair(i),
      setPinnedCandle: (i) => c.setPinnedCandle(i),
      setDrawings: (list) => c.setDrawings(list),
      setDrawingEditable: (on) => c.setDrawingEditable(on),
      setDrawingTool: (tool) => c.setDrawingTool(tool),
      setRangeSelection: (r) => c.setRangeSelection(r),
      setIntradayRange: (r) => c.setIntradayRange(r),
    };
    return this._modeHostObj;
  }
  setPeriod(period: string) { this.ctx!.setPeriod(period); }
  getPeriod() { return this.ctx!.period; }
  /** 选中的历史分时交易日：只记录状态并请求重绘，主图数据源不切换（覆盖视图独立实例承载）。 */
  setHistoricalIntradayDate(date: string | null) {
    this.historicalIntradayDate = date;
    this.ctx?.requestRender();
  }
  setChipMode(mode: ChipMode) { this.ctx!.setChipMode(mode); }
  setAuctionEnabled(on: boolean) { this.ctx!.setAuctionEnabled(on); }
  setChipsEnabled(on: boolean) { this.ctx!.setChipsEnabled(on); }
  /** 取消 / 设置单击定住的 K 线（workspace 配置变化时调用） */
  setPinnedCandle(index: number | null) { this.ctx?.setPinnedCandle(index); }
  /** 跳空缺口标注开关（与筹码峰同形态，默认开） */
  setGapsEnabled(on: boolean) { this.ctx!.setGapsEnabled(on); }
  getGapsEnabled(): boolean { return this.ctx!.gapsEnabled; }
  setSubplotCount(n: NumericInput) { this.ctx!.setSubplotCount(n as number); }
  /** 主 / 副图高度比例（0.15–0.85，默认 0.5）；分隔条拖动即调用此方法 */
  setSubplotRatio(r: number): number { return this.ctx!.setSubplotRatio(r); }
  getSubplotRatio(): number { return this.ctx!.getSubplotRatio(); }
  getSubplotConfig(): SubplotConfig[] { return this.ctx!.getSubplotConfig(); }
  getSubplotLayout(): SubplotLayout[] { return this.ctx!.getSubplotLayout(); }
  setSubplotIndicator(index: number, name: string): SubplotConfig[] { return this.ctx!.setSubplotIndicator(index, name); }
  /**
   * 设置 MACD 参数：支持 {fast,slow,signal} 对象或 '12,26,9' 字符串；
   * 非法输入回退固定默认 (12,26,9)。变更会触发 macd-params-change 并重绘。
   */
  /** 切换分时天数（1 单日 / 2–5 多日）；多日场景自动隐藏集合竞价段 */
  setIntradayDays(days: NumericInput) { return this.ctx!.setIntradayDays(days); }
  getIntradayDays() { return this.ctx!.getIntradayDays(); }
  setMACDParams(input: string | Partial<MACDParams> | null) {
    const patch = typeof input === 'string' ? parseMACDParams(input) : (input || {});
    const resolved = this.ctx ? this.ctx.setMACDParams(patch) : resolveMACDParams(patch);
    this.renderPaneBars();
    return resolved;
  }
  getMACDParams() {
    return this.ctx ? this.ctx.getMACDParams() : resolveMACDParams();
  }
  getMovingAverages() { return this.ctx!.maConfig.map((m: MAConfig) => ({ ...m })); }
  /**
   * 外部整体替换均线。与当前生效配置不同时视为用户自定义：清除「默认分配色」标记，
   * 之后切换主题不再覆盖这些均线的颜色（相同配置的重放不影响默认色刷新）。
   */
  setMovingAverages(list: MAConfig[]) {
    const cur = this.ctx!.maConfig;
    const same = Array.isArray(list) && list.length === cur.length
      && list.every((m, i) => Number(m.period) === cur[i].period && m.color === cur[i].color);
    if (!same) this._defaultMA = [];
    return this.ctx!.setMovingAverages(list);
  }
  addMovingAverage(cfg: Partial<MAConfig>) { return this.ctx!.addMA(cfg); }
  removeMovingAverage(period: NumericInput) { return this.ctx!.removeMA(period); }
  updateMovingAverage(period: NumericInput, patch: Partial<MAConfig>) { return this.ctx!.updateMA(period, patch); }
  /** 视口写入转调 ChartContext 的受控 setter（钳制 / emit / 重绘都在 core 内完成） */
  setViewport({ start, end }: Viewport) { this.ctx!.setViewport({ start, end }); }
  /**
   * K 线区间统计：设置选区（K 线下标，含两端）；传 null 退出。不传参数时以可视区最后 20 根为默认选区。
   * 选区变化派发 range-change，detail.range 含起止标签与区间统计（null 表示退出）。
   */
  setRangeSelection(range?: { start: number; end: number } | null) {
    if (range === undefined) this.rangeLayer?.startDefault();
    else this.rangeLayer?.set(range);
  }
  /** 当前区间统计（未选时为 null） */
  getRangeSelection(): RangeSelectionDetail | null { return this.rangeLayer?.get() ?? null; }

  /** 分时区间统计：不传参数 = 整段分时；传 null 关闭。变化派发 intraday-range-change。 */
  setIntradayRange(range?: { start: number; end: number } | null) {
    if (range === undefined) this.intradayRangeLayer?.startDefault();
    else this.intradayRangeLayer?.set(range);
  }
  getIntradayRange(): { start: number; end: number } | null { return this.intradayRangeLayer?.get() ?? null; }

  /** 右侧栏区间统计面板（分时 / K 线共用）：传 HTML 占用整列，传 null 恢复盘口 / 交易明细 */
  setSideStats(html: string | null): void {
    this.intradayStatsHtml = html;
    if (this.intradayStatsEl) this.intradayStatsEl.innerHTML = html ?? '';
    // 激活时让布局层给整列右栏、隐藏筹码峰，且与 chipsEnabled 开关解耦
    this.ctx?.setSideStatsActive(!!html);
    this.updateSide(this.ctx?.sideRect as SideRect | null);
  }
  /** 兼容分时统计早期命名 */
  setIntradayStats(html: string | null): void { this.setSideStats(html); }

  /** 历史分时播放头（分时点下标；null 退出播放） */
  setPlayhead(index: number | null, partial: IntradayPoint | null = null, live = partial != null): void {
    this.ctx?.setPlayhead(index, partial, live);
  }
  /**
   * 左侧主 / 副图列底部预留高度（px）：仅压缩左侧主副图，右侧栏保持全高。
   * 供外部控件（如历史分时播放条）占用左列底部而不覆盖右侧栏；0 取消预留。
   */
  setBottomInset(px: number): void {
    const v = Math.max(0, Math.round(Number(px) || 0));
    if (v === this._bottomInset) return;
    this._bottomInset = v;
    this.ctx?.applyLayout();
  }
  /** 预留区域（视口坐标）：左侧主副图列底部，宽度止于右侧栏左缘；未预留时返回 null */
  getBottomInsetRect(): { left: number; top: number; width: number; height: number } | null {
    const c = this.canvas?.getBoundingClientRect();
    if (!c || !this._bottomInset) return null;
    const side = this.ctx?.sideRect;
    return {
      left: c.left, top: c.top + c.height - this._bottomInset,
      width: side ? side.x : c.width, height: this._bottomInset,
    };
  }
  /** 主图时间轴（绘图区）水平范围，视口坐标；供外部控件（如播放进度条）与时间轴左右端对齐 */
  getTimeAxisRect(): { left: number; width: number } | null {
    const ctx = this.ctx;
    const r = ctx?.mainRect();
    const c = this.canvas?.getBoundingClientRect();
    if (!ctx || !r || !c) return null;
    const pr = ctx.plotRect(r);
    return { left: c.left + pr.x, width: pr.w };
  }
  getPlayhead(): number | null { return this.ctx?.playhead ?? null; }

  // ---- 分时画线（公开 API；数据只存内存，变化派发 drawing-change）----
  setDrawingTool(tool: DrawingTool | null) { this.drawingLayer?.setTool(tool); }
  getDrawingTool(): DrawingTool | null { return this.drawingLayer?.getTool() ?? null; }
  getDrawings(): Drawing[] { return this.drawingLayer?.getDrawings() ?? []; }
  /** 由接入方注入 / 恢复画线（例如自行持久化后回填） */
  setDrawings(list: readonly Drawing[]) { this.drawingLayer?.setDrawings(list); }
  clearDrawings() { this.drawingLayer?.clear(); }
  deleteDrawing() { this.drawingLayer?.deleteSelected(); }
  undoDrawing() { this.drawingLayer?.undo(); }
  redoDrawing() { this.drawingLayer?.redo(); }
  toggleDrawings(value?: boolean) { this.drawingLayer?.toggleHidden(value); }
  toggleDrawSnap(value?: boolean) { this.drawingLayer?.toggleSnap(value); }
  toggleDrawLock(value?: boolean) { this.drawingLayer?.toggleLock(value); }
  toggleDrawContinuous(value?: boolean) { this.drawingLayer?.toggleContinuous(value); }
  /** 画线面板开关：关闭后已画好的线只读，不能选中 / 编辑 */
  setDrawingEditable(on: boolean) { this.drawingLayer?.setEditable(on); }
  /** 编辑当前选中的文本标注（等价于双击文本 / Enter） */
  editSelectedText() { this.drawingLayer?.editSelectedText(); }
  /** 当前定位 K 线的交易日：单击定住优先，未定住取最新一根（供历史分时按钮取默认日期） */
  getPinnedTradeDate(): string | null {
    const ctx = this.ctx;
    if (!ctx || ctx.mode !== 'candle') return null;
    const bars = ctx.getBars();
    const i = ctx.pinnedCandle ?? ctx.viewport.end - 1;
    return (bars[i] as { tradeDate?: string } | undefined)?.tradeDate ?? null;
  }
  /** 改当前编辑中画线的颜色 / 线型 / 线宽 / 锁定（进入撤销栈） */
  updateSelectedDrawing(patch: DrawingPatch) { this.drawingLayer?.updateSelected(patch); }
  /**
   * 持久化扩展点：注入存储适配器（进程内 / 本地缓存 / 接口逻辑）。
   * 默认不注入，autoSave / autoLoad 默认 false —— 当前只使用内存态、不写任何外部存储。
   */
  setDrawingStorage(storage: DrawingStorage | null, opts?: DrawingStorageOptions) {
    this.drawingLayer?.setStorage(storage, opts);
  }
  getDrawingStorage(): string { return this.drawingLayer?.getStorageKind() ?? 'memory'; }
  /** 画线层完整状态（工具 / 最近使用 / 各开关 / 撤销可用性 / 当前视图是否可用） */
  getDrawingState(): DrawingState | null { return this.drawingLayer?.getState() ?? null; }
  getComputeMode() { return this.ctx?.compute.mode || 'none'; }
  /**
   * @deprecated 仅返回只读门面，不暴露可变的 ChartContext；需要改状态请用公开方法。
   * 下个主版本可能移除，请改用 <stock-chart> 的公开 API 与事件。
   */
  getContext(): ChartContextFacade | null { return this.ctx ? this.ctx.readonlyFacade() : null; }
  destroy() { this.disconnectedCallback(); }
}

// 标签注册统一由 src/index.ts 的 defineAll() 显式负责，本模块保持无副作用
