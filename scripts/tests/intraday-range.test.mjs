// 分时区间统计：分档口径、侧栏面板渲染、与 K 线区间统计互不干扰。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computeIntradayRangeStats, intradayFundTierOf, INTRADAY_FUND_TIERS, ALGORITHMS } from '../../dist/pure.js';
import { renderIntradayStats } from '../../dist/workspace/intraday-range-panel.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const pt = (time, price, amount) => ({ time, price, amount });
const trade = (time, amount, side) => ({ time, amount, side });

test('四档金额分档与区间统计口径', () => {
  assert.deepEqual(INTRADAY_FUND_TIERS.map((t) => t.label), ['大于50万', '30~50万', '10~30万', '小于10万']);
  assert.deepEqual([600_000, 500_000, 499_999, 300_000, 299_999, 100_000, 99_999]
    .map(intradayFundTierOf), [0, 0, 1, 1, 2, 2, 3]);
  const points = [pt('09:30', 10, 100), pt('09:31', 11, 200), pt('09:32', 12, 300)];
  const trades = [
    trade('09:30:10', 600_000, 'B'), trade('09:31:10', 800_000, 'S'),
    trade('09:31:20', 200_000, 'B'), trade('09:32:10', 50_000, 'N'),
    trade('10:00:00', 9_000_000, 'B'),   // 区间外不计入
  ];
  const s = computeIntradayRangeStats(points, 0, 2, { manifest: { floatShares: 1000, preClose: 10 }, trades });
  assert.equal(s.periods, 3);
  assert.equal(s.startLabel, '09:30'); assert.equal(s.endLabel, '09:32');
  assert.equal(s.mainBuy, 600_000); assert.equal(s.mainSell, 800_000);
  assert.equal(s.mainNet, -200_000);
  assert.equal(s.tiers[2].buy, 200_000);           // 10~30 万档
  assert.equal(s.tiers[3].buy + s.tiers[3].sell, 0); // N 不计入买卖
  assert.equal(s.rangeAmount, 600); assert.equal(s.totalAmount, 600);
  assert.equal(s.floatCap, 12_000);
  assert.equal(s.pct, 20);                        // (12-10)/10
  assert.equal(computeIntradayRangeStats([], 0, 1), null);
});

test('统计面板：主力净额 / 四档资金条 / 六项指标紧凑呈现', () => {
  const s = computeIntradayRangeStats(
    [pt('09:30', 10, 100), pt('15:00', 11, 200)], 0, 1,
    { manifest: { floatShares: 100, preClose: 10 }, trades: [trade('09:30:10', 600_000, 'B')] },
  );
  const html = renderIntradayStats(s);
  for (const text of ['分时区间统计', '主力净额', '大于50万', '30~50万', '10~30万', '小于10万',
    '区间涨幅', '主力买入', '主力卖出', '流通市值', '区间成交', '总成交']) {
    assert.ok(html.includes(text), `面板缺少 ${text}`);
  }
  assert.ok(html.includes('class="irs-bars"') && html.includes('class="sell"') && html.includes('class="buy"'));
  assert.ok(html.includes('class="up"') || html.includes('class="down"'), '数值带涨跌色');
});

test('组件与侧栏：分时专用、占用右列、关闭恢复，K 线区间统计互不干扰', () => {
  const layer = src('src/elements/intraday-range.ts');
  const chart = src('src/elements/stock-chart.ts');
  const panel = src('src/workspace/intraday-range-panel.ts');
  assert.ok(layer.includes("ctx?.mode !== 'intraday'") && layer.includes('startDefault()'),
    '分时区选只在分时模式生效');
  assert.ok(chart.includes('setIntradayStats(html: string | null)')
    && chart.includes('const irs = !!this.intradayStatsHtml;')
    && chart.includes("chips || irs || !avail.hasDepth ? 'none' : 'block'")
    && chart.includes('const avail = this.currentSideAvailability()'), '激活时盘口隐藏、面板占满右列；缺数据功能区留白');
  assert.ok(panel.includes('chart.setSideStats?.(') && panel.includes('renderIntradayStats(intraday)')
    && panel.includes('renderKlineRangeStats(kline)'),
    '分时 / K 线共用侧栏状态机，关闭任一侧都传 null 恢复');
  assert.ok(src('src/elements/range-selection.ts').includes("ctx.mode !== 'candle'"),
    'K 线区间统计仍保持原有页头汇总，互不干扰');
  assert.ok(src('src/events.ts').includes("INTRADAY_RANGE_CHANGE: 'intraday-range-change'")
    && src('src/types.ts').includes("'intraday-range-change': CustomEvent"));
  assert.ok(ALGORITHMS['intraday-range-stats']?.pure === true);
});

test('按钮与模块挂载：单日分时可用、事件订阅、模板与 CSS', () => {
  const tpl = src('src/workspace/template.ts');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(tpl.includes('id="btn-intraday-range"') && tpl.includes('.sc-irange-stats .irs-card'));
  assert.ok(ctl.includes('mountSideStats(ctx, signal)')
    && ctl.includes("show('btn-intraday-range', config.mode === 'intraday' && config.intradayDays === 1 && !cover && avail.trades)"),
    '多日分时隐藏按钮，避免逐笔 HH:MM 跨日重复匹配');
  assert.ok(src('src/elements/stock-chart.ts').includes('INTRADAY_RANGE_CSS'), '选区 CSS 由组件层注入到图表 style');
  assert.ok(src('README.md').includes('分时区间统计'));
});

test('K 线区间统计侧栏同步：同款卡片、页头保留、筹码统计让位、关闭恢复', async () => {
  const { renderKlineRangeStats } = await import('../../dist/workspace/intraday-range-panel.js');
  const r = {
    start: 0, end: 4, startLabel: '2026/11/09', endLabel: '2026/11/13',
    stats: { start: 0, end: 4, periods: 5, base: 1452, close: 1435,
      change: -17, pct: -1.22, high: 1449, low: 1388, amplitude: 4.26,
      volume: 16_180_000, amount: 2.3e10, turnover: 1.29, bigNet: -3.28e8 },
  };
  const html = renderKlineRangeStats(r);
  for (const text of ['K 线区间统计', '区间涨幅', '区间最高', '区间最低', '区间收盘', '区间振幅',
    '周期', '换手', '成交量', '成交额', '大单净额', '涨跌额']) {
    assert.ok(html.includes(text), `K 线卡片缺少 ${text}`);
  }
  assert.ok(html.includes('class="irs-card"') && html.includes('class="irs-bars"'), '复用分时卡片同款样式');
  assert.ok(html.includes('4.26%') && !html.includes('-4.26%'), '振幅不带负号');

  const panel = src('src/workspace/intraday-range-panel.ts');
  const chart = src('src/elements/stock-chart.ts');
  const head = src('src/workspace/head.ts');
  assert.ok(panel.includes("CHART_EVENTS.RANGE_CHANGE") && panel.includes('renderKlineRangeStats(kline)')
    && panel.includes('chart.setSideStats?.('), 'K 线区间事件走同一套侧栏状态机');
  assert.ok(chart.includes('setSideStats(html: string | null)')
    && chart.includes('const irs = !!this.intradayStatsHtml;')
    && chart.includes("chips && !irs ? 'block' : 'none'"), 'irs 优先于筹码统计');
  assert.ok(!head.includes('CHART_EVENTS.RANGE_CHANGE') && head.includes('rangeHead'),
    '页头不响应区间统计，rangeHead 仅保留为可复用工具；汇总由侧栏展示');
  assert.ok(src('README.md').includes('K 线区间统计'));
});

test('全工程滚动条统一：细滑块单一真源，虚拟滚动容器保持隐藏', () => {
  const tpl = src('src/workspace/template.ts');
  assert.ok(tpl.includes('stock-workspace, :where(stock-workspace *) { scrollbar-width: thin; }'),
    ':where 低优先级全局规则统一 scrollbar-width，且不会覆盖刻意隐藏的容器');
  assert.ok(tpl.includes('stock-workspace ::-webkit-scrollbar { width: 8px; height: 8px; }')
    && tpl.includes('scrollbar-width: none;'), 'webkit 细滑块与虚拟滚动隐藏规则并存');
  assert.ok(tpl.includes('/* 滚动条宽度由 base 段全局单一真源统一提供 */'),
    '大单左侧栏不再单独声明宽度，由全局真源提供');
  assert.ok(src('src/workspace/theme.ts').includes('scrollbar-color'), '颜色由主题根元素统一');
  assert.ok(src('README.md').includes('滚动条样式统一'));
});

test('K 线区间统计整列占用：筹码峰让位且与开关解耦（布局层）', async () => {
  const { MainCanvasLayout } = await import('../../dist/architecture/main-canvas-layout.js');
  const panes = [
    { kind: 'price', height: 0, indicator: '', hidden: false, drawable: true, subIndex: -1 },
    { kind: 'indicator', height: 12, indicator: 'VOL', hidden: false, drawable: true, subIndex: 0 },
    { kind: 'chip', height: 0, indicator: '', hidden: false, drawable: true, subIndex: -1 },
  ];
  const compute = (chipsEnabled, sideStatsActive) => new MainCanvasLayout().compute({
    size: { w: 1200, h: 600 },
    hints: { auctionWidth: 150, chipWidth: 170, sideWidth: 210 },
    state: { mode: 'candle', auctionEnabled: false, chipsEnabled, sideStatsActive,
      isMultiDay: false, openAuctionCount: 0, closeAuctionCount: 0, panes },
  });
  for (const chips of [true, false]) {
    const snap = compute(chips, true);
    const side = snap.metrics.sideRect;
    assert.equal(side?.y, 0, `筹码${chips ? '开' : '关'}时统计栏应从顶部开始`);
    assert.equal(side?.h, 600, `筹码${chips ? '开' : '关'}时统计栏应占满整列`);
    assert.equal(side?.w, 210);
    assert.equal(side?.content, 'depth');
    assert.ok(!snap.regions.chip, `筹码${chips ? '开' : '关'}时筹码峰不应参与布局`);
    assert.equal(snap.paneRects[2], null);
  }
  const off = compute(true, false);
  assert.equal(off.metrics.sideRect?.content, 'chips');
  assert.equal(off.metrics.sideRect?.y, 300, '未激活时仍维持筹码峰占上半、侧栏占下半');
  assert.ok(off.regions.chip?.visible);
  assert.equal(compute(false, false).metrics.sideRect, null, '未激活且筹码关闭时无右列');
});

test('侧栏占用状态单一真源：ChartContext 受控 setter 与容器联动', () => {
  const ctx = src('src/core/chart-context.ts');
  const sc = src('src/elements/stock-chart.ts');
  const lay = src('src/architecture/main-canvas-layout.ts');
  assert.ok(ctx.includes('declare sideStatsActive') && ctx.includes('setSideStatsActive(on: boolean)')
    && ctx.includes('sideStatsActive: this.sideStatsActive')
    && ctx.includes("(kind === 'chip' && this.sideStatsActive)"));
  assert.ok(lay.includes('sideStatsActive = false')
    && lay.includes('chipsEnabled && !isIntraday && !sideStatsActive')
    && lay.includes('isIntraday || sideStatsActive ? depthW')
    && lay.includes('isIntraday || sideStatsActive'));
  assert.ok(sc.includes('this.ctx?.setSideStatsActive(!!html)'));
  assert.ok(src('src/architecture/types.ts').includes('sideStatsActive?: boolean'));
});

test('分时区间统计默认选区：可视区最右点向前 1 小时（60 个交易分钟）', () => {
  const layer = src('src/elements/intraday-range.ts');
  assert.ok(layer.includes('INTRADAY_DEFAULT_RANGE_MINUTES = 60')
    && layer.includes('vp.end - 1')
    && layer.includes('end - INTRADAY_DEFAULT_RANGE_MINUTES')
    && layer.includes('this.set({ start, end })'),
    '右端锚定可视区最右点，默认回退 60 个交易分钟，而不是全日');
  assert.ok(!layer.includes('this.set({ start: 0, end: n - 1 })'), '不再默认全日区间');
  assert.ok(layer.includes('const visiblePin = pin != null && pin >= vp.start && pin < vp.end')
    && layer.includes('ctx.pinnedCandle') && layer.includes('Math.min(pin, end)'),
    '有可见分时定位点时左端取该点，否则保持默认 1 小时区间');
  assert.ok(layer.includes('const visiblePin = pin != null && pin >= vp.start && pin < vp.end')
    && layer.includes('ctx.pinnedCandle') && layer.includes('Math.min(pin, end)'),
    '有可见分时定位点时左端取该点，否则保持默认 1 小时区间');
  assert.ok(src('README.md').includes('可视区最右侧点位向前 1 小时'));
});
