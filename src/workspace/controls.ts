/**
 * 图表卡片工具栏控件（模式 / 多日分时 / 竞价 / 筹码峰 / 周期 / 副图数量 /
 * 场景 / 盘口单位 / K 线均线设置面板）。
 *
 * 逻辑逐字搬自 index.html 的以下区间：
 *   1221-1229  selPeriod 初始化与 change
 *   1231-1259  applyScenario / applyDepthUnit 的控件同步部分（下拉 value）
 *   1329-1341  pair() 模式按钮互斥
 *   1342-1381  syncAuctionButton / syncIntradayDays / applyIntradayDays / 多日下拉 change
 *   1720-1757  syncToggles / btnAuction / btnChips / 模式按钮 / sel-subplots /
 *              sel-scenario / sel-depth-unit change
 *   1925-1981  renderMAPanel() / ma-config-change / btn-ma / ma-close / ma-add /
 *              maList input|change|click
 *
 * 与原页面唯一的结构性差异：用户操作不再直接调 chart.setXxx，而是统一通过
 * ctx.patchConfig({...}) 输出配置变更（由主元素统一把 config 应用到 chart）；
 * 控件自身状态一律从 ctx.config() 读取后渲染。
 * `document.getElementById` 换成 `ctx.root.querySelector`，事件用 AbortController 解绑。
 */
import type { WorkspaceContext } from './types';
import { resolveWorkspaceTheme } from './theme';
import { PALETTE, type ChartMode, type DepthUnit, type MAConfig } from '../types';
import { PERIODS } from '../core/bar-aggregator';
import { CHART_EVENTS } from '../events';
import { DRAWING_TOOL_MAP, toolsForMode, DRAWING_COLORS } from '../algorithms/drawing';
import type { DrawingDash, DrawingPatch, DrawingState, DrawingTool } from '../types';
import { el, moduleOn } from './context-utils';
import { dataAvailability } from '../core/data-availability';
import { isCoverOpen, hasHistoricalSeries } from './view-state';
import { notifyNoHistoricalData, showNotice } from './notice';
import { mountSideStats } from './intraday-range-panel';
import { mountToolbarOverflow, syncToolbarOverflow } from './toolbar-overflow';


/** 拖动取色器时不重建 ma-list DOM，避免打断交互（对应原 maSkipRender） */
const maSkip = new WeakMap<HTMLElement, boolean>();
const isSkip = (ctx: WorkspaceContext): boolean => maSkip.get(ctx.root) === true;
const setSkip = (ctx: WorkspaceContext, on: boolean): void => { maSkip.set(ctx.root, on); };

/**
 * 与 chart-context.setMovingAverages 同口径：截断到 8 条、周期去重顺延、颜色校验。
 * 保证 config.movingAverages 与图表内部 maConfig 一致，均线面板渲染不会与图表错位。
 */
function normalizeMA(list: MAConfig[]): MAConfig[] {
  const seen = new Set<number>();
  return list.slice(0, 8).map((m) => {
    let period = Math.max(1, Math.round(Number(m.period) || 5));
    while (seen.has(period)) period += 1;
    seen.add(period);
    const color = /^#[0-9A-Fa-f]{6}$/.test(m.color || '') ? m.color : PALETTE.avg;
    return { period, color };
  });
}

/** 取当前配置的均线副本（避免改动只读快照） */
function currentMA(ctx: WorkspaceContext): MAConfig[] {
  return ctx.config().movingAverages.map((m) => ({ period: m.period, color: m.color }));
}

/** index.html:1928-1944 renderMAPanel：结构/文案逐字保留，数据源改为 config */
function renderMAPanel(ctx: WorkspaceContext): void {
  const maList = el(ctx, 'ma-list');
  if (!maList) return;
  const list = ctx.config().movingAverages;
  maList.innerHTML = list.length
    ? list
        .map(
          (m) => `
    <div class="ma-row">
      <input type="color" value="${m.color}" data-ma-color="${m.period}" title="颜色">
      <span>MA</span>
      <input type="number" min="1" max="250" value="${m.period}" data-ma-period="${m.period}" title="周期">
      <span style="flex:1"></span>
      <button type="button" data-ma-remove="${m.period}">删除</button>
    </div>`,
        )
        .join('')
    : '<div style="color:var(--muted);font-size:12px">暂无均线，可在下方添加</div>';
}

/** 竞价开关：单一真源；多日分时无竞价段，整组隐藏（不显示禁用文案） */
function syncAuctionButton(ctx: WorkspaceContext): void {
  const config = ctx.config();
  const btn = el<HTMLButtonElement>(ctx, 'btn-auction');
  if (!btn) return;
  const multi = config.intradayDays > 1;
  const wrap = el(ctx, 'auction-toggle-wrap');
  // 多日分时没有竞价段：整组隐藏，不再用禁用文案占据工具栏
  // 无竞价序列时入口一并隐藏（模块启用不代表数据集里有该分片）
  const avail = dataAvailability(ctx.data());
  if (wrap) wrap.hidden = multi || !moduleOn(ctx, 'auction') || !avail.auction;
  btn.disabled = multi || !avail.auction;
  btn.classList.toggle('active', !multi && config.auctionEnabled);
  btn.textContent = '竞价';   // 状态由 active 高亮表达，不再拼「开/关」文案
}

/** 分时多日下拉：与 K 线周期下拉同形态，选中值由 config 回填 */
function syncIntradayDays(ctx: WorkspaceContext, days: number): void {
  const sel = el<HTMLSelectElement>(ctx, 'sel-intraday-days');
  if (sel) sel.value = String(Math.max(1, Math.min(5, Math.round(Number(days) || 1))));
  // 多日分时数据缺失：下拉与标签一并隐藏，只保留单日分时
  const hasMulti = dataAvailability(ctx.data()).intradayMulti;
  const lbl = el(ctx, 'lbl-intraday-days');
  if (lbl) lbl.hidden = !hasMulti;
  if (sel) sel.hidden = !hasMulti;
}

/** index.html:1368-1376 applyIntradayDays：输出改走 patchConfig，视觉同步交给 syncControls */
function applyIntradayDays(ctx: WorkspaceContext, days: number): void {
  const n = Math.max(1, Math.min(5, Math.round(Number(days) || 1)));
  ctx.patchConfig({ intradayDays: n });
}

/**
 * 从 ctx.config() 重渲染所有控件状态：
 * active class / hidden / select value / 均线面板。
 * 对应原 syncToggles(1720-1729) + syncAuctionButton + syncIntradayDays + 各下拉初值。
 * 原 syncToggles 里的 placeTape(mode) 属明细停放布局，由主元素按 config 处理，不在控件职责内。
 */
export function syncControls(ctx: WorkspaceContext): void {
  const config = ctx.config();
  const intraday = config.mode === 'intraday';

  // 覆盖视图打开时，只作用于主图的控件与当前界面无关 → 隐藏（模式切换 / 历史分时 / 大单 / 主题保留）
  const cover = isCoverOpen(ctx);
  const intradayOnly = el(ctx, 'intraday-only');
  if (intradayOnly) intradayOnly.hidden = !intraday || cover;
  const candleOnly = el(ctx, 'candle-only');
  if (candleOnly) candleOnly.hidden = intraday;

  // 模式按钮互斥（原 pair() 的 active 切换，改由 config 驱动）
  const btnIntraday = el(ctx, 'btn-intraday');
  if (btnIntraday) btnIntraday.classList.toggle('active', intraday);
  const btnCandle = el(ctx, 'btn-candle');
  if (btnCandle) btnCandle.classList.toggle('active', !intraday);

  syncAuctionButton(ctx);

  const btnChips = el(ctx, 'btn-chips');
  if (btnChips) {
    btnChips.textContent = '筹码峰';   // 状态由 active 高亮表达，不再拼「开/关」文案
    btnChips.classList.toggle('active', config.chipsEnabled);
  }
  const btnGaps = el(ctx, 'btn-gaps');
  if (btnGaps) {
    btnGaps.textContent = '跳空缺口';
    btnGaps.classList.toggle('active', config.gapsEnabled);
  }

  syncIntradayDays(ctx, config.intradayDays);
  const selPeriod = el<HTMLSelectElement>(ctx, 'sel-period');
  if (selPeriod) selPeriod.value = config.period;
  const selSubplots = el<HTMLSelectElement>(ctx, 'sel-subplots');
  if (selSubplots) selSubplots.value = String(config.subplotCount);
  // 场景 / 盘口单位下拉属页面级 demo-bar（不在 root 内），若存在则同步（防御式）
  const selScenario = el<HTMLSelectElement>(ctx, 'sel-scenario');
  if (selScenario) selScenario.value = config.depthScenario;
  const selDepthUnit = el<HTMLSelectElement>(ctx, 'sel-depth-unit');
  if (selDepthUnit) selDepthUnit.value = config.depthUnit === 'amount' ? 'amount' : 'volume';

  // 分时画线：仅当日单日、覆盖视图关闭时可用；模式 / 天数 / 覆盖变化自动收起面板并退出工具
  const drawOk = !cover && (config.mode === 'candle' || (intraday && config.intradayDays === 1));
  renderDrawTools(ctx, config.mode);
  if (!drawOk) {
    // 视图临时不可用（多日分时 / 覆盖视图）时自动收起；记住是「被动关闭」，切回来再恢复
    const ui = el(ctx, 'draw-ui');
    if (ui && !ui.hidden) drawAutoClosed.set(ctx.root, true);
    setDrawUi(ctx, false);
  } else if (drawAutoClosed.get(ctx.root)) {
    drawAutoClosed.set(ctx.root, false);
    setDrawUi(ctx, true);
  }
  syncDrawButton(ctx);

  const maPanel = el(ctx, 'ma-panel');
  if (maPanel) maPanel.style.display = config.maPanelOpen && !intraday && !cover ? 'block' : 'none';
  if (!isSkip(ctx)) renderMAPanel(ctx);
  syncAvailability(ctx, cover);

  // 明暗主题切换按钮：文案/提示随当前有效主题变化，dark 时高亮（复用 button.active）
  const btnTheme = el<HTMLButtonElement>(ctx, 'btn-theme');
  if (btnTheme) {
    const dark = resolveWorkspaceTheme(config.theme).name === 'dark';
    const hint = dark ? '切换为浅色主题' : '切换为暗色主题';
    btnTheme.textContent = dark ? '浅色' : '暗色';
    btnTheme.title = hint;
    btnTheme.setAttribute('aria-label', hint);
    btnTheme.classList.toggle('active', dark);
  }
}


/**
 * 控件可用性：模块未启用 / 与当前界面无关 → 隐藏；最后整理分隔符，
 * 避免隐藏控件后出现连续、开头或结尾的分隔线。
 */
function syncAvailability(ctx: WorkspaceContext, cover: boolean): void {
  const config = ctx.config();
  const avail = dataAvailability(ctx.data());
  const show = (id: string, visible: boolean): void => {
    const node = el(ctx, id);
    if (node) node.hidden = !visible;
  };
  // 只有分时、K 线两个模块都启用时才需要模式切换
  const both = moduleOn(ctx, 'price-intraday') && moduleOn(ctx, 'price-candle');
  show('btn-intraday', both);
  show('btn-candle', both);
  // K 线组：周期 / 筹码 / 均线只作用于主图，覆盖视图打开时隐藏；历史分时入口保留
  show('lbl-period', !cover);
  show('sel-period', !cover);
  show('btn-chips', moduleOn(ctx, 'chip') && !cover && avail.chips);
  show('btn-gaps', moduleOn(ctx, 'price-candle') && !cover && avail.bars);
  show('btn-ma', !cover);
  show('btn-range', !cover);
  show('btn-drawing', (config.mode === 'candle' || (config.mode === 'intraday' && config.intradayDays === 1)) && !cover);
  show('btn-intraday-range', config.mode === 'intraday' && config.intradayDays === 1 && !cover && avail.trades);
  show('subplots-wrap', moduleOn(ctx, 'indicator') && !cover);
  const bo = el(ctx, 'btn-big-order');
  if (bo) {
    // 大单透视入口严格判定：逐笔明细与历史分时索引任一缺失即隐藏（不再留可点的半可用入口）
    bo.hidden = !(avail.trades && avail.historicalIntraday);
    const on = cover && config.tapeSet === 'bigorder';
    bo.classList.toggle('active', on);
    bo.setAttribute('aria-pressed', String(on));
  }
  const histBtn = el(ctx, 'btn-historical-intraday');
  if (histBtn) {
    histBtn.hidden = !avail.historicalIntraday;
    const on = cover && config.tapeSet === 'intraday';
    histBtn.classList.toggle('active', on);
    histBtn.setAttribute('aria-pressed', String(on));
  }
  const tools = ctx.root.querySelector<HTMLElement>('.chart-tools');
  if (tools) normalizeSeparators(tools);
  syncToolbarOverflow(ctx);
}

/** 分隔线只出现在两个可见控件之间：容器内递归按文档序处理 */
function normalizeSeparators(root: HTMLElement): void {
  const win = root.ownerDocument.defaultView;
  const visible = (n: Element): boolean => !(n as HTMLElement).hidden
    && (win ? win.getComputedStyle(n).display !== 'none' : true);
  let seenItem = false;
  let pending: HTMLElement | null = null;
  const walk = (node: Element): void => {
    for (const child of Array.from(node.children)) {
      const c = child as HTMLElement;
      if (c.classList.contains('sep')) {
        c.hidden = true;
        if (seenItem) pending = c;
        continue;
      }
      if (!visible(c)) continue;
      // 分组容器（tool-group / 包裹 span）递归处理，按其中的叶子计数
      if (c.classList.contains('tool-group') || c.id === 'auction-toggle-wrap') { walk(c); continue; }
      if (c.id === 'ma-panel') continue;
      if (pending) { pending.hidden = false; pending = null; }
      seenItem = true;
    }
  };
  walk(root);
  // 第二遍按布局：换行处（前后控件不在同一行）的分隔线隐藏，避免悬在行尾 / 行首
  const flat: HTMLElement[] = [];
  const collect = (node: Element): void => {
    for (const child of Array.from(node.children)) {
      const c = child as HTMLElement;
      if (c.hidden || (win && win.getComputedStyle(c).display === 'none')) continue;
      if (c.classList.contains('tool-group') || c.id === 'auction-toggle-wrap') { collect(c); continue; }
      if (c.id === 'ma-panel') continue;
      flat.push(c);
    }
  };
  collect(root);
  flat.forEach((c, k) => {
    if (!c.classList.contains('sep')) return;
    const prev = flat[k - 1], next = flat[k + 1];
    if (!prev || !next) return;
    const mid = (e: HTMLElement): number => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
    if (Math.abs(mid(prev) - mid(next)) > 4) c.hidden = true;
  });
}

/** 绑定所有控件事件并做初始渲染；返回清理函数 */
export function mountControls(ctx: WorkspaceContext): () => void {
  const controller = new AbortController();
  const signal = controller.signal;
  // 缩到最小级（收盘价曲线）后继续缩小：轻提示，3 秒内不重复弹出
  ctx.root.addEventListener(CHART_EVENTS.ZOOM_LIMIT,
    () => showNotice(ctx, 'zoom-limit', '已无法再缩小'), { signal });
  bindToolbarLayout(ctx, signal);
  bindHistoricalEntry(ctx, signal);
  mountSideStats(ctx, signal);
  bindPeriod(ctx, signal);
  bindModeButtons(ctx, signal);
  bindIntradayToggles(ctx, signal);
  bindSubplotCount(ctx, signal);
  bindDepthSelects(ctx, signal);
  bindMAPanel(ctx, signal);
  bindThemeToggle(ctx, signal);
  bindRangeToggle(ctx, signal);
  bindDrawingTools(ctx, signal);
  syncControls(ctx);
  return () => controller.abort();
}

/** 工具栏宽度变化后重新整理分隔线 */
function bindToolbarLayout(ctx: WorkspaceContext, signal: AbortSignal): void {
  // 工具栏宽度变化（窗口缩放 / 换行）后重新整理分隔线
  const toolsEl = ctx.root.querySelector<HTMLElement>('.chart-tools');
  const RO = ctx.root.ownerDocument.defaultView?.ResizeObserver;
  let lastW = -1;
  const overflowCleanup = mountToolbarOverflow(ctx, signal, normalizeSeparators);
  const toolsRO = toolsEl && RO ? new RO(() => {
    const w = Math.round(toolsEl.clientWidth);
    if (w === lastW) return;
    lastW = w;
    normalizeSeparators(toolsEl);
    syncToolbarOverflow(ctx);
  }) : null;
  if (toolsEl) toolsRO?.observe(toolsEl);
  signal.addEventListener('abort', () => { toolsRO?.disconnect(); overflowCleanup(); });
}

/** 历史分时入口：工具栏功能按钮 / 日 K 双击蜡烛 */
function bindHistoricalEntry(ctx: WorkspaceContext, signal: AbortSignal): void {
  // 按钮与双击共用同一配置变更：选中交易日 + 明细切到分时集 + 明细停放 detail。
  // 按钮默认取「当前定位的 K 线」对应交易日（未定住则最新一根）。
  const applyHistoricalIntraday = (tradeDate: string): void => {
    // 该日无历史分时数据：只给轻提示，不改配置、不打开覆盖视图，界面保持不动
    if (!hasHistoricalSeries(ctx, tradeDate)) {
      notifyNoHistoricalData(ctx, tradeDate, true);   // 用户主动触发：同一天再次双击也重新提示
      return;
    }
    ctx.patchConfig({
      historicalIntradayDate: tradeDate, tapeSet: 'intraday', tapePlacement: 'detail',
    });
  };
  // 事件桥接：stock-chart 双击蜡烛派发，bubbles + composed 冒泡到 workspace 根
  ctx.root.addEventListener(
    CHART_EVENTS.HISTORICAL_INTRADAY_REQUEST,
    (e: Event) => {
      const tradeDate = (e as CustomEvent<{ tradeDate: string }>).detail?.tradeDate;
      if (tradeDate) applyHistoricalIntraday(tradeDate);
    },
    { signal },
  );
  const histBtn = el<HTMLButtonElement>(ctx, 'btn-historical-intraday');
  histBtn?.addEventListener('click', () => {
    // 已在历史分时中再次点击 = 返回图表（与大单透视按钮一致）
    if (isCoverOpen(ctx) && ctx.config().tapeSet === 'intraday') {
      ctx.patchConfig({ tapePlacement: 'side', tapeZoom: 0, historicalIntradayDate: null });
      return;
    }
    const chart = ctx.chart as unknown as { getPinnedTradeDate?(): string | null };
    const date = chart.getPinnedTradeDate?.() ?? ctx.data()?.manifest?.tradeDate ?? null;
    // 该日无历史分时数据时 applyHistoricalIntraday 内部给出轻提示，界面保持不动
    if (date) applyHistoricalIntraday(date);
  }, { signal });
}

/** K 线周期下拉 */
function bindPeriod(ctx: WorkspaceContext, signal: AbortSignal): void {
  // ---- index.html:1221-1229 selPeriod ----
  const selPeriod = el<HTMLSelectElement>(ctx, 'sel-period');
  if (selPeriod) {
    selPeriod.innerHTML = PERIODS.map(
      (p) => `<option value="${p.key}">${p.label}</option>`,
    ).join('');
    selPeriod.addEventListener(
      'change',
      (e: Event) => {
        ctx.patchConfig({ period: (e.target as HTMLSelectElement).value });
      },
      { signal },
    );
  }
}

/** 分时 / K 线模式按钮 */
function bindModeButtons(ctx: WorkspaceContext, signal: AbortSignal): void {
  // ---- index.html:1329-1341 pair() 模式按钮互斥 ----
  const pair = (a: string, b: string, fn: (intraday?: boolean) => void): void => {
    const x = el(ctx, a);
    const y = el(ctx, b);
    if (!x || !y) return;
    x.addEventListener('click', () => fn(), { signal });
    y.addEventListener('click', () => fn(true), { signal });
  };
  pair('btn-candle', 'btn-intraday', (intraday) => {
    const mode: ChartMode = intraday ? 'intraday' : 'candle';
    // 覆盖视图（逐笔 / 历史分时 / 大单等）打开时点模式按钮 = 回到该模式的主图
    if (isCoverOpen(ctx)) {
      ctx.patchConfig({ mode, tapePlacement: 'side', tapeZoom: 0, historicalIntradayDate: null });
    } else {
      ctx.patchConfig({ mode });
    }
  });
}

/** 多日分时 / 竞价 / 筹码开关 */
function bindIntradayToggles(ctx: WorkspaceContext, signal: AbortSignal): void {
  // ---- index.html:1342-1381 多日分时 / 竞价 ----
  const selDays = el<HTMLSelectElement>(ctx, 'sel-intraday-days');
  selDays?.addEventListener('change', (e: Event) => {
    applyIntradayDays(ctx, Number((e.target as HTMLSelectElement).value));
  }, { signal });
  const btnAuction = el<HTMLButtonElement>(ctx, 'btn-auction');
  if (btnAuction) {
    btnAuction.addEventListener(
      'click',
      () => {
        if (btnAuction.disabled) return; // 多日场景竞价不可用
        ctx.patchConfig({ auctionEnabled: !ctx.config().auctionEnabled });
      },
      { signal },
    );
  }
  const btnChips = el(ctx, 'btn-chips');
  if (btnChips) {
    btnChips.addEventListener(
      'click',
      () => {
        ctx.patchConfig({ chipsEnabled: !ctx.config().chipsEnabled });
      },
      { signal },
    );
  }
  const btnGaps = el(ctx, 'btn-gaps');
  if (btnGaps) {
    btnGaps.addEventListener(
      'click',
      () => {
        ctx.patchConfig({ gapsEnabled: !ctx.config().gapsEnabled });
      },
      { signal },
    );
  }
}

/** 副图数量下拉 */
function bindSubplotCount(ctx: WorkspaceContext, signal: AbortSignal): void {
  // ---- index.html:1747-1751 副图数量 ----
  const selSubplots = el<HTMLSelectElement>(ctx, 'sel-subplots');
  if (selSubplots) {
    selSubplots.addEventListener(
      'change',
      (e: Event) => {
        ctx.patchConfig({ subplotCount: Number((e.target as HTMLSelectElement).value) });
      },
      { signal },
    );
  }
}

/** 页面级盘口场景 / 单位下拉（防御式） */
function bindDepthSelects(ctx: WorkspaceContext, signal: AbortSignal): void {
  // ---- index.html:1753-1757 场景 / 盘口单位下拉（页面级 demo-bar，防御式绑定）----
  const selScenario = el<HTMLSelectElement>(ctx, 'sel-scenario');
  if (selScenario) {
    selScenario.addEventListener(
      'change',
      (e: Event) => {
        ctx.patchConfig({ depthScenario: (e.target as HTMLSelectElement).value });
      },
      { signal },
    );
  }
  const selDepthUnit = el<HTMLSelectElement>(ctx, 'sel-depth-unit');
  if (selDepthUnit) {
    selDepthUnit.addEventListener(
      'change',
      (e: Event) => {
        const value = (e.target as HTMLSelectElement).value;
        ctx.patchConfig({ depthUnit: (value === 'amount' ? 'amount' : 'volume') as DepthUnit });
      },
      { signal },
    );
  }
  // applyDepthUnit / depth-unit-change 的控件同步部分：盘口子组件切换单位时也同步下拉
  ctx.chart.addEventListener(
    CHART_EVENTS.DEPTH_UNIT_CHANGE,
    (e: Event) => {
      const unit = (e as CustomEvent<{ unit: DepthUnit }>).detail.unit === 'amount'
        ? 'amount'
        : 'volume';
      const sel = el<HTMLSelectElement>(ctx, 'sel-depth-unit');
      if (sel) sel.value = unit;
    },
    { signal },
  );
}

/** K 线均线设置面板 */
function bindMAPanel(ctx: WorkspaceContext, signal: AbortSignal): void {
  // ---- index.html:1925-1981 K 线均线设置面板 ----
  const maPanel = el(ctx, 'ma-panel');
  const maList = el(ctx, 'ma-list');
  const maColor = el<HTMLInputElement>(ctx, 'ma-color');
  if (maColor) maColor.value = PALETTE.maLong; // 新增均线默认色与第三条默认均线一致（不借用涨跌停语义色）

  // ma-config-change：图表均线配置变化时重建面板（既有事件，不 new CustomEvent）
  ctx.chart.addEventListener(
    CHART_EVENTS.MA_CONFIG_CHANGE,
    () => {
      if (!isSkip(ctx)) renderMAPanel(ctx);
    },
    { signal },
  );

  const btnMa = el(ctx, 'btn-ma');
  if (btnMa && maPanel) {
    btnMa.addEventListener(
      'click',
      () => {
        const open = maPanel.style.display === 'none';
        maPanel.style.display = open ? 'block' : 'none';
        ctx.patchConfig({ maPanelOpen: open });
        if (open) renderMAPanel(ctx);
      },
      { signal },
    );
  }
  const maClose = el(ctx, 'ma-close');
  if (maClose && maPanel) {
    maClose.addEventListener(
      'click',
      () => {
        maPanel.style.display = 'none';
        ctx.patchConfig({ maPanelOpen: false });
      },
      { signal },
    );
  }
  const maAdd = el(ctx, 'ma-add');
  if (maAdd) {
    maAdd.addEventListener(
      'click',
      () => {
        const periodInput = el<HTMLInputElement>(ctx, 'ma-period');
        const colorInput = el<HTMLInputElement>(ctx, 'ma-color');
        const next = normalizeMA([
          ...currentMA(ctx),
          {
            period: Number(periodInput?.value ?? '') || 60,
            color: colorInput?.value ?? PALETTE.maLong,
          },
        ]);
        ctx.patchConfig({ movingAverages: next });
      },
      { signal },
    );
  }
  if (maList) {
    maList.addEventListener(
      'input',
      (e: Event) => {
        const target = e.target as HTMLInputElement;
        const p = target.dataset.maColor;
        if (p != null) {
          setSkip(ctx, true);
          const next = normalizeMA(
            currentMA(ctx).map((m) => (m.period === Number(p) ? { ...m, color: target.value } : m)),
          );
          ctx.patchConfig({ movingAverages: next });
          setSkip(ctx, false);
        }
      },
      { signal },
    );
    maList.addEventListener(
      'change',
      (e: Event) => {
        const target = e.target as HTMLInputElement;
        const p = target.dataset.maPeriod;
        if (p != null) {
          const next = normalizeMA(
            currentMA(ctx).map((m) => (m.period === Number(p) ? { ...m, period: Number(target.value) } : m)),
          );
          ctx.patchConfig({ movingAverages: next });
        }
      },
      { signal },
    );
    maList.addEventListener(
      'click',
      (e: Event) => {
        const target = e.target as HTMLElement;
        const p = target.dataset.maRemove;
        if (p != null) {
          const next = normalizeMA(currentMA(ctx).filter((m) => m.period !== Number(p)));
          ctx.patchConfig({ movingAverages: next });
        }
      },
      { signal },
    );
  }
}

/** 明暗主题切换 */
function bindThemeToggle(ctx: WorkspaceContext, signal: AbortSignal): void {
  // ---- 明暗主题切换：点击只输出配置变更，不直接操作 DOM 颜色 / chart.setTheme / :root ----
  const btnTheme = el<HTMLButtonElement>(ctx, 'btn-theme');
  if (btnTheme) {
    const onThemeToggle = (): void => {
      const name = resolveWorkspaceTheme(ctx.config().theme).name;
      const next = name === 'dark' ? 'light' : 'dark';
      ctx.patchConfig({ theme: next });
    };
    btnTheme.addEventListener('click', onThemeToggle, { signal });
  }

  // 初始渲染（对应原 selPeriod.value / syncIntradayDays / syncToggles 的启动时同步）
}

/** K 线区间统计：按钮开 / 关选区（以当日最新 K 线为终点，无定位前推 5 个周期，有定位从定位柱到当日） */
function bindRangeToggle(ctx: WorkspaceContext, signal: AbortSignal): void {
  const btn = el<HTMLButtonElement>(ctx, 'btn-range');
  if (!btn) return;
  const chart = ctx.chart as unknown as {
    setRangeSelection?(r?: { start: number; end: number } | null): void;
    getRangeSelection?(): unknown;
  };
  btn.addEventListener('click', () => {
    chart.setRangeSelection?.(chart.getRangeSelection?.() ? null : undefined);
  }, { signal });
  ctx.chart.addEventListener(CHART_EVENTS.RANGE_CHANGE, (e: Event) => {
    btn.classList.toggle('active', !!(e as CustomEvent<{ range: unknown }>).detail?.range);
  }, { signal });
}

/**
 * 画线按钮的激活态 = 面板是否打开。关闭面板（× / 完成 / 模式切换）、工具变化、
 * 画线状态变化都经此收口，避免面板已隐藏而按钮仍高亮。
 */
function syncDrawButton(ctx: WorkspaceContext): void {
  const ui = el(ctx, 'draw-ui');
  const btn = el(ctx, 'btn-drawing');
  if (btn) btn.classList.toggle('active', !!ui && !ui.hidden);
}

/** 工具按钮 HTML：分时 / K 线共用同一面板，只按 supportedModes 过滤 */
const drawToolButton = (tool: DrawingTool): string =>
  `<button type="button" data-tool="${tool}" title="${DRAWING_TOOL_MAP[tool].hint}">${DRAWING_TOOL_MAP[tool].label}</button>`;
const drawToolsMode = new WeakMap<HTMLElement, string>();
/** 画线面板是否因视图临时不可用而被自动关闭（主动点「完成」不算） */
const drawAutoClosed = new WeakMap<HTMLElement, boolean>();

function renderDrawTools(ctx: WorkspaceContext, mode: 'candle' | 'intraday'): void {
  if (drawToolsMode.get(ctx.root) === mode) return;
  drawToolsMode.set(ctx.root, mode);
  const tools = toolsForMode(mode);
  const trend = el(ctx, 'draw-trend');
  const smart = el(ctx, 'draw-smart');
  if (trend) trend.innerHTML = tools.filter((t) => t.group === 'trend').map((t) => drawToolButton(t.id)).join('');
  if (smart) smart.innerHTML = tools.filter((t) => t.group === 'smart').map((t) => drawToolButton(t.id)).join('');
  const geometry = el(ctx, 'draw-geometry');
  if (geometry) geometry.innerHTML = tools.filter((t) => t.group === 'geometry').map((t) => drawToolButton(t.id)).join('');
  const annotation = el(ctx, 'draw-annotation');
  if (annotation) annotation.innerHTML = tools.filter((t) => t.group === 'annotation').map((t) => drawToolButton(t.id)).join('');
}

/** 画线面板开关：同时切换编辑态（关闭后已画好的线只读）与工具栏按钮态 */
function setDrawUi(ctx: WorkspaceContext, open: boolean): void {
  const ui = el(ctx, 'draw-ui');
  if (!ui) return;
  const chart = ctx.chart as unknown as DrawChartApi;
  ui.hidden = !open;
  if (!open) {
    const help = el(ctx, 'draw-help-box');
    if (help) help.hidden = true;
    const panel = el(ctx, 'draw-panel');
    if (panel) panel.hidden = false;
    chart.setDrawingTool?.(null);
  }
  chart.setDrawingEditable?.(open);
  syncDrawButton(ctx);
}

/** 画线组件的公开 API（与 stock-chart.setDrawingTool 等方法同形，避免宽松 any） */
interface DrawChartApi {
  setDrawingTool?(tool: DrawingTool | null): void;
  getDrawingTool?(): DrawingTool | null;
  getDrawingState?(): DrawingState | null;
  clearDrawings?(): void;
  deleteDrawing?(): void;
  undoDrawing?(): void;
  redoDrawing?(): void;
  toggleDrawings?(value?: boolean): void;
  toggleDrawSnap?(value?: boolean): void;
  toggleDrawLock?(value?: boolean): void;
  toggleDrawContinuous?(value?: boolean): void;
  setDrawingEditable?(on: boolean): void;
  updateSelectedDrawing?(patch: DrawingPatch): void;
  editSelectedText?(): void;
}

/** 分时画线：面板工具、竖排快捷栏、底部浮动条与状态同步（数据只在内存） */
function bindDrawingTools(ctx: WorkspaceContext, signal: AbortSignal): void {
  const chart = ctx.chart as unknown as DrawChartApi;
  const ui = el(ctx, 'draw-ui');
  if (!ui || !chart.setDrawingTool) return;
  // 面板对齐图表本体：避免盖住卡片页头 / 工具栏（窄屏页头更高时也能跟随）
  const position = (): void => {
    const host = ctx.chart as HTMLElement;
    ui.style.top = `${host.offsetTop}px`;
  };
  position();
  ctx.chart.addEventListener(CHART_EVENTS.LAYOUT_CHANGE, position, { signal });
  const recent = el(ctx, 'draw-recent');
  renderDrawTools(ctx, ctx.config().mode);
  // 色块与新建线默认颜色共用 DRAWING_COLORS，避免两处清单不同步
  const colors = el(ctx, 'draw-colors');
  if (colors) colors.innerHTML = DRAWING_COLORS.map((c) =>
    `<button type="button" data-color="${c.value}" style="--c:${c.value}" title="${c.label}"></button>`).join('');

  const bind = (id: string, fn: () => void): void => {
    const node = el<HTMLButtonElement>(ctx, id);
    if (node) node.addEventListener('click', fn, { signal });
  };
  const closePanel = (): void => setDrawUi(ctx, false);

  bind('btn-drawing', () => setDrawUi(ctx, ui.hidden));
  bind('draw-close', closePanel);
  bind('draw-done', closePanel);
  bind('draw-continuous', () => chart.toggleDrawContinuous?.());
  bind('draw-clear', () => chart.clearDrawings?.());
  bind('draw-snap', () => chart.toggleDrawSnap?.());
  bind('draw-hidden', () => chart.toggleDrawings?.());
  bind('draw-undo', () => chart.undoDrawing?.());
  bind('draw-redo', () => chart.redoDrawing?.());
  bind('draw-text-edit', () => chart.editSelectedText?.());
  bind('draw-del', () => chart.deleteDrawing?.());
  bind('draw-lock', () => chart.toggleDrawLock?.());
  bind('draw-help', () => {
    const help = el(ctx, 'draw-help-box');
    const panel = el(ctx, 'draw-panel');
    if (!help || !panel) return;
    help.hidden = !help.hidden;
    panel.hidden = !help.hidden;
  });

  ui.addEventListener('click', (e: Event) => {
    const target = e.target as HTMLElement;
    const toolBtn = target.closest<HTMLButtonElement>('[data-tool]');
    if (toolBtn) {
      const tool = toolBtn.dataset.tool as DrawingTool;
      if (DRAWING_TOOL_MAP[tool]) chart.setDrawingTool?.(chart.getDrawingTool?.() === tool ? null : tool);
      return;
    }
    // 颜色 / 线型 / 线宽只作用于当前编辑中的那条线
    const colorBtn = target.closest<HTMLButtonElement>('[data-color]');
    if (colorBtn) { chart.updateSelectedDrawing?.({ color: colorBtn.dataset.color }); return; }
    const dashBtn = target.closest<HTMLButtonElement>('[data-dash]');
    if (dashBtn) { chart.updateSelectedDrawing?.({ dash: dashBtn.dataset.dash as DrawingDash }); return; }
    const widthBtn = target.closest<HTMLButtonElement>('[data-width]');
    if (widthBtn) { chart.updateSelectedDrawing?.({ lineWidth: Number(widthBtn.dataset.width) }); return; }
  }, { signal });

  /** 由 drawing-change / drawing-tool-change 驱动：工具高亮、最近使用、开关与按钮可用性 */
  const sync = (): void => {
    syncDrawButton(ctx);
    const st = chart.getDrawingState?.();
    if (!st) return;
    ui.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === st.tool);
    });
    renderDrawTools(ctx, st.mode);
    if (recent) recent.innerHTML = st.recent
      .filter((t) => DRAWING_TOOL_MAP[t]?.supportedModes.includes(st.mode))
      .map(drawToolButton).join('');
    const flag = (id: string, on: boolean): void => {
      const b = el(ctx, id);
      if (b) b.classList.toggle('active', on);
    };
    flag('draw-snap', st.snap);
    flag('draw-hidden', st.hidden);
    flag('draw-continuous', st.continuous);
    flag('draw-lock', st.locked);
    const sel = st.selected;
    const cur = el(ctx, 'draw-current');
    if (cur) cur.textContent = sel ? `当前：${DRAWING_TOOL_MAP[sel.tool].label}` : '未选中画线';
    const setGroup = (selector: string, isActive: (b: HTMLButtonElement) => boolean): void => {
      ui.querySelectorAll<HTMLButtonElement>(selector).forEach((b) => {
        b.classList.toggle('active', !!sel && isActive(b));
        b.disabled = !sel || !!sel.locked;
      });
    };
    setGroup('[data-color]', (b) => b.dataset.color === sel?.color);
    setGroup('[data-dash]', (b) => b.dataset.dash === (sel?.dash || 'solid'));
    setGroup('[data-width]', (b) => Math.abs(Number(b.dataset.width) - (sel?.lineWidth ?? 0)) < 0.01);
    for (const [id, ok] of [
      ['draw-undo', st.canUndo], ['draw-redo', st.canRedo],
      ['draw-lock', !!sel], ['draw-del', !!sel && !sel.locked],
    ] as const) {
      const b = el<HTMLButtonElement>(ctx, id);
      if (b) b.disabled = !ok;
    }
    const editBtn = el<HTMLButtonElement>(ctx, 'draw-text-edit');
    if (editBtn) editBtn.disabled = !sel || sel.tool !== 'text' || !!sel.locked;
    // 底部编辑控件只在有激活中的画线时展示
    const dock = el(ctx, 'draw-dock');
    if (dock) dock.hidden = !sel;
  };
  ctx.chart.addEventListener(CHART_EVENTS.DRAWING_CHANGE, sync, { signal });
  ctx.chart.addEventListener(CHART_EVENTS.DRAWING_TOOL_CHANGE, sync, { signal });
  sync();
}
