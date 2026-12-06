// 交互可用性：模块 / 模式 / 视图状态决定控件显隐与可用态；均线设置与图表联动；均线周期自适应。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { adaptiveMAPeriods } from '../../dist/core/indicator-params.js';
import { resolveChartMode, resolveModules } from '../../dist/workspace/module-catalog.js';
import { buildWorkspaceTemplate } from '../../dist/workspace/template.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
/** 覆盖视图相关源码：detail 及从中拆出的共享模块（视图状态 / 提示 / 历史汇总） */
const detailSrc = () => ['detail', 'view-state', 'notice', 'historical-summary', 'context-utils']
  .map((f) => src(`src/workspace/${f}.ts`)).join('\n');

test('adaptiveMAPeriods：放得下的均线保持配置不变，只压缩放不下的长周期且下标一一对应', () => {
  assert.deepEqual(adaptiveMAPeriods([5, 20, 60], 935), [5, 20, 60]);
  assert.deepEqual(adaptiveMAPeriods([5, 20, 60], 48), [5, 20, 47], '5 分钟 48 根：MA5 / MA20 不得被改成 MA2 / MA17');
  assert.deepEqual(adaptiveMAPeriods([60, 5, 20], 48), [47, 5, 20], '按原下标对应，颜色不错位');
  assert.deepEqual(adaptiveMAPeriods([5, 20, 60], 30), [5, 20, 29]);
  for (const c of [3, 6, 8, 12, 30]) {
    const out = adaptiveMAPeriods([5, 20, 60], c);
    assert.ok(out.every((p) => p >= 1 && p <= c), `count=${c} 周期越界 ${out}`);
    assert.equal(new Set(out).size, out.length, `count=${c} 周期重复 ${out}`);
  }
  assert.deepEqual(adaptiveMAPeriods([], 10), []);
});

test('resolveChartMode：只有一种主图模块时模式随之确定（K 线预设不能停在分时）', () => {
  const m = (preset) => resolveModules({ preset });
  assert.equal(resolveChartMode(m('candle'), 'intraday'), 'candle');
  assert.equal(resolveChartMode(m('candle-full'), 'intraday'), 'candle');
  assert.equal(resolveChartMode(m('intraday'), 'candle'), 'intraday');
  assert.equal(resolveChartMode(m('minimal'), 'candle'), 'intraday');
  assert.equal(resolveChartMode(m('full'), 'candle'), 'candle', '两种都有时保留请求值');
  assert.equal(resolveChartMode(m('full'), 'intraday'), 'intraday');
  assert.equal(resolveChartMode(['core', 'indicator'], 'candle'), 'candle', '都没有时保留请求值');
});

test('模板挂钩：可按模块 / 视图隐藏的控件都有独立 id（标签不再孤立残留）', () => {
  const full = buildWorkspaceTemplate(resolveModules({ preset: 'full' }));
  for (const id of ['lbl-period', 'subplots-wrap', 'auction-toggle-wrap', 'btn-big-order', 'btn-historical-intraday']) {
    assert.ok(full.includes(`id="${id}"`), `缺少 #${id}`);
  }
  // 历史分时按钮属 historical-intraday 模块：K 线预设没有它
  assert.ok(!buildWorkspaceTemplate(resolveModules({ preset: 'candle' })).includes('btn-historical-intraday'));
  const css = src('src/workspace/template.ts');
  assert.ok(/\.chart-tools \[hidden\] \{\s*display: none !important;/.test(css), 'hidden 须压过作者样式的 display');
});

test('可用性规则（源码契约）：工具栏按模块 / 覆盖视图隐藏，分隔线归一，覆盖视图开合同源', () => {
  const ctl = src('src/workspace/controls.ts');
  const det = detailSrc();
  for (const id of ["'btn-intraday', both", "'btn-chips', moduleOn(ctx, 'chip') && !cover",
    "'subplots-wrap', moduleOn(ctx, 'indicator') && !cover"]) {
    assert.ok(ctl.includes(id), `syncAvailability 缺少 ${id}`);
  }
  assert.ok(ctl.includes('normalizeSeparators(tools)'));
  assert.ok(ctl.includes("intradayOnly.hidden = !intraday || cover"), '覆盖视图打开时须隐藏分时专属控件');
  assert.ok(ctl.includes("tapePlacement: 'side', tapeZoom: 0, historicalIntradayDate: null"), '模式按钮须能退出覆盖视图');
  assert.ok(det.includes('export function isCoverOpen') && det.includes('const open = isCoverOpen(ctx);')
    && det.includes("return cfg.tapePlacement === 'detail';"),
    '覆盖视图开合须与模式无关且与工具栏判断同源');
  assert.ok(det.includes('function syncCoverTabs') && det.includes('b.disabled = empty')
    && det.includes('b.title = empty') && det.includes('需 Level-2 逐笔委托数据')
    && det.includes('需 Level-2 十档全景数据'),
    '覆盖视图 tab：模块未启用隐藏、L2 缺数据置灰并说明原因');
  assert.ok(det.includes('dates.at(-1)') && det.includes('lastHistoricalDate(ctx)'),
    '未选日期进入历史分时优先回到上次查看的日期，否则默认最近一日');
  assert.ok(det.includes("setAttribute?.('panorama', moduleOn(ctx, 'panorama') ? 'on' : 'off')"));
  assert.ok(src('src/elements/depth-book.ts').includes("this.getAttribute('panorama') === 'off'"));
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes("' nosel' : ''") && bo.includes('else if (s.snap.includes(raw))'),
    '大单列表：净额为 0 的时刻不可选中，行须置灰而不是跳到别的时刻');
  assert.ok(src('src/elements/stock-chart.ts').includes("const dis = (off || noData) && n !== b.indicator")
    && src('src/elements/stock-chart.ts').includes("${dis ? ' disabled' : ''}"),
    '副图下拉须禁用当前模式不可用或缺数据的指标');
});

test('均线设置（源码契约）：配置镜像图表实际均线，显式删光也下发，自定义后主题不覆盖用户颜色', () => {
  const ws = src('src/elements/stock-workspace.ts');
  assert.ok(ws.includes('private bindMovingAverages(') && ws.includes('chart.addEventListener(CHART_EVENTS.MA_CONFIG_CHANGE'));
  assert.ok(ws.includes('mirror(chart.getMovingAverages?.())'), '挂载时须把图表默认均线写回配置（面板可见默认均线）');
  assert.ok(ws.includes('cfg.movingAverages.length || this._maExplicit'), '显式设置空数组须下发到图表');
  assert.ok(src('src/elements/stock-chart.ts').includes('if (!same) this._defaultMA = [];'));
});

test('副图信息栏：定宽数值 + 与曲线同色（源码契约 + 扩展指标 fmt.item）', async () => {
  const sc = src('src/elements/stock-chart.ts');
  assert.ok(sc.includes('<b style="width:${width}ch">') && sc.includes('font-variant-numeric:tabular-nums'),
    '数值须定宽且等宽数字，悬停时后续指标不跳动');
  assert.ok(sc.includes('width:80px;flex:0 0 80px'), '指标下拉定宽，各副图数值起点对齐');
  for (const pair of ["item('DIFF', fx(v.dif, 3), 'avg'", "item('DEA', fx(v.dea, 3), 'chipLoss'",
    "item('K', fx(v.k, 1), 'avg'", "item('D', fx(v.d, 1), 'chipLoss'", "item('J', fx(v.j, 1), 'up'",
    "item('量比', fx(v.value, 2), 'chipLoss'"]) {
    assert.ok(sc.includes(pair), `着色须与 indicator-pane 曲线一致：${pair}`);
  }
  const ip = src('src/elements/indicator-pane.ts');
  assert.ok(ip.includes("key === 'dif' ? PALETTE.avg : PALETTE.chipLoss")
    && ip.includes("{ k: PALETTE.avg, d: PALETTE.chipLoss, j: PALETTE.up }"), '曲线配色变更须同步信息栏');
  const { getSubplotIndicator } = await import('@lfire/stock-chart');
  const pt = (time, volume) => ({ time, volume, amount: 0, price: 1 });
  const ctx = { getSeries: () => [pt('09:30', 10)], dataset: { prevIntraday: [pt('09:30', 3)] } };
  const out = getSubplotIndicator('VOLCMP').valueText(ctx, 0, {
    b: (v) => `[${v}]`, shortNum: String, item: (l, v, c, w) => `<${l}|${v}|${c}|${w}>`,
  });
  assert.equal(out, '累计 <今|10|avg|9><昨|3|chipLoss|9>');
});

test('窄屏布局（源码契约）：页头 / 工具栏 / 覆盖栏不互相压叠，方向标按方向着色，无重复 CSS 块', () => {
  const css = src('src/workspace/template.ts');
  assert.ok(/\.chart-tools \{[^}]*flex: 1 1 0;[^}]*min-width: 0;/.test(css), '工具栏须只占剩余宽度');
  assert.ok(/\.hdr-row \+ \.hdr-row \{[^}]*flex-wrap: wrap;/.test(css), '页头第二行须可换行');
  assert.ok(css.includes('grid-template-columns: auto minmax(0, 1fr) auto;'), '覆盖栏计数须可省略');
  assert.ok(/\.detail-cover \.cover-tabs button \{\s*white-space: nowrap;/.test(css), 'tab 文案不折行');
  const blocks = [...css.matchAll(/\n(\s*[.#][^{}\n]+)\{([^{}]*)\}/g)].map((m) => `${m[1].trim()}{${m[2].replace(/\s+/g, ' ')}}`);
  const dup = blocks.filter((b, i) => blocks.indexOf(b) !== i);
  assert.deepEqual(dup, [], '存在完全相同的重复 CSS 块');
  assert.ok(src('src/workspace/controls.ts').includes('第二遍按布局'), '换行处分隔线须隐藏');
  assert.ok(src('src/elements/trade-tape.ts').includes("this.labelKey === 'side' ? sideTone(label) : trend"),
    '逐笔方向标须按 B / S / N 着色，而不是随价格涨跌');
});

test('滚动条与原生控件随主题：color-scheme + 继承的 scrollbar-color + webkit 兜底；自定义色板按背景亮度判断', async () => {
  const { themeScheme, resolveWorkspaceTheme } = await import('../../dist/workspace/theme.js');
  assert.equal(themeScheme(resolveWorkspaceTheme('dark')), 'dark');
  assert.equal(themeScheme(resolveWorkspaceTheme('light')), 'light');
  assert.equal(themeScheme(resolveWorkspaceTheme({ background: '#101418' })), 'dark', '深色自定义背景');
  assert.equal(themeScheme(resolveWorkspaceTheme({ background: '#FAFAFA' })), 'light');
  const th = src('src/workspace/theme.ts');
  assert.ok(th.includes('el.style.colorScheme = themeScheme(tokens)') && th.includes("setProperty('scrollbar-color'")
    && th.includes('applyScrollbarTheme(root, tokens)'));
  assert.ok(src('src/elements/stock-chart.ts').includes('applyScrollbarTheme(this, resolved)'), '独立 <stock-chart> 也须跟随');
  const css = src('src/workspace/template.ts');
  assert.ok(css.includes('stock-workspace ::-webkit-scrollbar-thumb') && css.includes('stock-workspace ::-webkit-scrollbar-track'));
  assert.ok(/#ma-panel input\[type="number"\] \{[^}]*background: var\(--sw-bg/.test(css), '数字输入框须取主题底色');
});

test('双击 K 线查看历史分时：该日无数据时只提示、不改配置不开覆盖视图（界面不跳动）', () => {
  const ctl = src('src/workspace/controls.ts');
  const det = detailSrc();
  const i = ctl.indexOf('const applyHistoricalIntraday');
  const body = ctl.slice(i, ctl.indexOf('};', i));
  assert.ok(body.indexOf('hasHistoricalSeries(ctx, tradeDate)') >= 0
    && body.indexOf('notifyNoHistoricalData') < body.indexOf('ctx.patchConfig'), '须在改配置前判断并提前返回');
  assert.ok(det.includes("if (cfg.tapeSet === 'intraday' && cfg.historicalIntradayDate) return false;"),
    '无数据的历史分时请求不得打开覆盖视图（含 URL 直达）');
  assert.ok(det.includes('const open = isCoverOpen(ctx);'), '覆盖视图开合与工具栏判断同源');
  assert.ok(det.includes('if (s.node === node) { s.node = null; s.key = null; }')
    && ctl.includes('notifyNoHistoricalData(ctx, tradeDate, true)'), '提示消失或再次双击同一天须重新提示');
});

test('历史分时行情条：迷你图 head-change 驱动，定宽项、涨跌着色、均价同均价线色，窄屏整项隐藏', () => {
  const det = detailSrc();
  assert.ok(det.includes("quote.className = 'hist-quote'") && det.includes('bar.append(nav, quote, actions)'));
  assert.ok(det.includes('mini.addEventListener(CHART_EVENTS.HEAD_CHANGE') && det.includes('renderHistQuote(quote,'),
    '行情条须由迷你图自身的 head-change 驱动（与主图页头同源）');
  const at = det.indexOf('mini.addEventListener(CHART_EVENTS.HEAD_CHANGE');
  assert.ok(at > 0 && at < det.indexOf('mini.setDataset({'), '须在 setDataset 前绑定，初始即显示收盘数据');
  assert.ok(det.includes('style="--hq-w:${w}ch"') && det.includes("item('均价', metric('均'), 8, 'avg')"));
  const css = src('src/workspace/template.ts');
  const hs = src('src/workspace/historical-summary.ts');
  assert.ok(/\.detail-cover \.hist-quote \{[^}]*overflow: hidden;[^}]*container-type: inline-size;/.test(css)
    && css.includes('.detail-cover .hq-grid {')
    && css.includes('grid-template-columns: repeat(6, max-content)')
    && css.includes('grid-template-columns: repeat(3, max-content)')
    && css.includes('@container (max-width: 620px)')
    && hs.includes("'<div class=\"hq-grid\">'"),
    '行情条以自身可用宽度为准，只允许 1 行 6 项 / 2 行各 3 项两种排列');
  assert.ok(css.includes('.detail-cover .hist-quote b.avg { color: var(--sw-avg'));
});

test('历史分时：页头切换为所选交易日开 / 高 / 低 / 收，离开即恢复；竞价悬停不联动行情条', () => {
  const det = detailSrc();
  const head = src('src/workspace/head.ts');
  assert.ok(head.includes('export function setHeadOverride') && head.includes('renderHead(ctx, topOverride(ctx) ?? d)'),
    '覆盖期间主图 head-change 只缓存不渲染');
  for (const k of ["label: '开'", "label: '高'", "label: '低'", "label: '均'", "label: '收'", "label: '量'", "label: '额'", "label: '换'"]) {
    assert.ok(det.includes(k), `历史页头缺少 ${k}`);
  }
  assert.ok(det.includes("{ label: '低', value: low.toFixed(2), tone: toneUpDown(low - pre) },\n      { label: '均',")
    && det.includes('vwapOf(amount, volume, bar)'),
    '均价紧跟「低」，取末点均价或成交额/成交量兜底，并与分时同款涨红跌绿');
  const order = ["label: '高'", "label: '低'", "label: '均'", "label: '开'", "label: '量'", "label: '额'", "label: '换'", "label: '收'"];
  const hist = src('src/workspace/historical-summary.ts');
  const pp2 = src('src/elements/price-pane.ts');
  assert.ok(order.every((k, i) => i === 0 || hist.indexOf(order[i - 1]) < hist.indexOf(k)),
    '历史分时页头顺序与分时统一');
  assert.ok(pp2.includes("label: '收', value: closed ? closePrice.toFixed(2) : '-'"),
    '分时未收盘时「收」显示 -');
  assert.ok(det.includes("modeLabel: '历史分时'"));
  assert.ok(det.includes("set === 'intraday' ? (date ? historicalDayHead(ctx, date) : null)"), '历史分时页头取所选交易日');
  assert.ok(det.includes('if (!s.detailCover) { setHeadOverride(ctx, null); return; }'), '关闭覆盖视图恢复');
  const pp = src('src/elements/price-pane.ts');
  assert.ok(!pp.includes('虚拟撮合价') && pp.includes('active: !!item, since'),
    '竞价段悬停不联动页头（主图与历史分时迷你图同一来源）');
});

test('拟真历史分时锚定日 K：09:30 = 开、15:00 = 收、盘中触及最高 / 最低，量合计 = 日量', async () => {
  const { readFileSync: rf } = await import('node:fs');
  const { deriveDataset } = await import('../../dist/core/derive-dataset.js');
  const rd = (f) => JSON.parse(rf(join(root, 'src/data', f), 'utf8'));
  const manifest = rd('manifest.json');
  const raw = { manifest };
  for (const [k, f] of Object.entries(manifest.files)) raw[k] = rd(f);
  const d = deriveDataset(raw, { preset: 'full' });
  for (const [date, s] of Object.entries(d.historicalIntraday)) {
    const pts = s.points.filter((p) => p.time <= '15:00');
    if (pts[0].source !== 'simulated-from-daily-ohlc') continue;
    const bar = d.bars.find((b) => b.tradeDate === date);
    const ps = pts.map((p) => p.price);
    assert.equal(ps[0], bar.open, `${date} 开`);
    assert.equal(ps.at(-1), bar.close, `${date} 收`);
    assert.equal(Math.max(...ps), bar.high, `${date} 高`);
    assert.equal(Math.min(...ps), bar.low, `${date} 低`);
    assert.equal(pts.reduce((a, p) => a + p.volume, 0), bar.volume, `${date} 量`);
  }
});

test('K 线至今涨跌幅：以光标所在根的前一根收盘为基准到最新收盘；周期含两端（最新一根记 1）；显示在当前价之后、未划过隐藏', async () => {
  const { returnToLatest } = await import('../../dist/pure.js');
  const bars = [
    { open: 10, close: 11, preClose: 9.6 }, { open: 11, close: 12 }, { open: 12.5, close: 9.9 }, { open: 10, close: 13.2 },
  ];
  const latest = returnToLatest(bars, 3);
  assert.equal(latest.periods, 1, '最新一根：周期记 1');
  assert.ok(Math.abs(latest.pct - (13.2 / 9.9 - 1) * 100) < 1e-9, '最新一根：前一根收 9.9 → 13.2，即当日涨跌幅');
  const r = returnToLatest(bars, 1);
  assert.equal(r.periods, 3, '含两端共 3 根');
  assert.ok(Math.abs(r.pct - 20) < 1e-9, '基准取前一根收盘 11，而不是本根开盘 11 / 收盘 12');
  assert.ok(Math.abs(returnToLatest(bars, 0).pct - (13.2 / 9.6 - 1) * 100) < 1e-9, '首根用其 preClose');
  assert.ok(Math.abs(returnToLatest([{ open: 10, close: 11 }], 0).pct - 10) < 1e-9, '无昨收时退回开盘');
  assert.equal(returnToLatest(bars, 4), null);
  assert.equal(returnToLatest(bars, -1), null);
  // 示例数据：停在最新日 K 时与页头涨跌幅（相对昨收）一致
  const { deriveDataset } = await import('../../dist/core/derive-dataset.js');
  const rd = (f) => JSON.parse(src(`src/data/${f}`));
  const manifest = rd('manifest.json');
  const raw = { manifest };
  for (const [k, f] of Object.entries(manifest.files)) raw[k] = rd(f);
  const d = deriveDataset(raw, { preset: 'full' });
  assert.ok(Math.abs(returnToLatest(d.bars, d.bars.length - 1).pct - d.bars.at(-1).pctChg) < 0.01, '最新一根 = 页头 +1.77%');
  const pp = src('src/elements/price-pane.ts');
  assert.ok(pp.includes('since = idx != null ? returnToLatest(maBars, idx) : null;') && !pp.includes("label: '至今'"),
    '须以当前周期序列与光标下标计算，并放在页头报价区而不是指标列表');
  const head = src('src/workspace/head.ts');
  assert.ok(head.includes("sinceBox.classList.toggle('show', !!sc);") && head.includes("sinceBox.hidden = !d.modeLabel.startsWith('K线');"),
    '未划过时隐藏；非 K 线不占位');
  const tpl = src('src/workspace/template.ts');
  assert.ok(tpl.includes('<b id="q-price">—</b>\n                <span class="q-stack">') && tpl.includes('id="q-since"'),
    '涨跌额 / 涨跌幅上下两行紧跟当前价，其后是至今 / 周期');
  assert.ok(/\.quote \.q-since \{[^}]*visibility: hidden;/.test(tpl) && tpl.includes('.quote .q-since.show { visibility: visible;'),
    '隐藏时保留占位，工具栏不跳动');
});

test('历史分时切换交易日：副图个数与种类沿用当前组合，关闭覆盖视图后才回到主图配置', () => {
  const det = src('src/workspace/detail.ts');
  const at = det.indexOf('function renderHistoricalIntraday');
  const body = det.slice(at, det.indexOf('\nfunction ', at + 10));
  const snap = body.indexOf('s.intradayMini?.getSubplotConfig?.()');
  assert.ok(snap > 0 && snap < body.indexOf('disposeIntradayMini(ctx);'), '须在销毁旧迷你图前记下副图组合');
  assert.ok(body.includes("const kept = s.histSubplots?.base === subBase ? s.histSubplots.indicators : null;")
    && body.includes('const subCount = kept ? kept.length'), '重建时沿用记下的个数与种类');
  assert.ok(det.includes('getState(ctx).histSubplots = null;'), '关闭覆盖视图后重置');
});

test('覆盖视图页头：逐笔 / 挂单 / 全景沿用分时收盘页头并换标题；大单透视同历史分时样式；单一入口', () => {
  const det = detailSrc();
  assert.ok(det.includes("trades: '逐笔明细', orders: '全部挂单', panorama: '全景盘口'"));
  assert.ok(det.includes("intradayCloseHead(ctx, COVER_HEAD_LABEL[set] ?? '分时')")
    && det.includes("dayHeadAs(ctx, bigOrderViewDate(ctx), '大单透视')"), '大单透视按其当前查看日');
  assert.equal((src('src/workspace/detail.ts').match(/setHeadOverride\(ctx, head\)/g) || []).length, 1, '页头覆盖只在 syncCoverHead 设置');
  const hs = src('src/workspace/historical-summary.ts');
  for (const k of ["label: '高'", "label: '低'", "label: '均'", "label: '换'"]) assert.ok(hs.includes(k), `分时样式缺 ${k}`);
  assert.ok(hs.includes('datetime: `${m.tradeDate} ${last.time.slice(0, 5)}`'), '分时样式带收盘时刻');
});

test('涨跌停四态：颜色与普通涨跌 / 均线拉开距离，炸板空心、四态带触板标记，图例空心对应', async () => {
  const { THEMES } = await import('../../dist/types.js');
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const dist = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
  for (const [name, p] of Object.entries(THEMES)) {
    // 均线默认色依次为 avg / chipLoss / maLong（MA5 / MA20 / MA60）：涨跌停四态须与三条均线都拉开
    const pairs = [['limitUp', 'up'], ['limitDown', 'down'], ['limitUp', 'limitUpBroken'], ['limitDown', 'limitDownBroken']];
    for (const st of ['limitUp', 'limitDown', 'limitUpBroken', 'limitDownBroken']) {
      for (const ma of ['avg', 'chipLoss', 'maLong']) pairs.push([st, ma]);
    }
    for (const [a, b] of pairs) assert.ok(dist(p[a], p[b]) > 60, `${name}: ${a} ${p[a]} 与 ${b} ${p[b]} 太接近`);
  }
  const pp = src('src/elements/price-pane.ts');
  assert.ok(pp.includes("if (st === 'limitUpBroken' || st === 'limitDownBroken') {") && pp.includes('hollowCandle(') && pp.includes('limitMark('));
  assert.equal((pp.match(/hollow: true/g) || []).length, 2, '两种炸板图例为空心');
  assert.ok(src('src/workspace/head.ts').includes('x.hollow ? `border:1.5px solid'));
});

test('均线默认色使用独立色板键 maLong，不借用涨跌停语义色；区间统计按钮在覆盖视图打开时隐藏', () => {
  const sc = src('src/elements/stock-chart.ts');
  assert.ok(sc.includes("const MA_DEFAULT_KEYS = ['avg', 'chipLoss', 'maLong'];"));
  const ctl = src('src/workspace/controls.ts');
  assert.ok(!ctl.includes('PALETTE.limitDownBroken') && ctl.includes('PALETTE.maLong'), '新增均线默认色不得借用跌停炸板色');
  assert.ok(src('src/workspace/theme.ts').includes("maLong: '--sw-ma-long'"));
  assert.ok(ctl.includes("show('btn-range', !cover);"), '区间统计只作用于主图');
});

test('集合竞价 hover 弹层位于最顶层：独立容器 z-index 12，不被画线层 / 面板遮挡', () => {
  const sc = src('src/elements/stock-chart.ts');
  const ctx = src('src/core/chart-context.ts');
  assert.ok(sc.includes('declare hoverTop: HTMLDivElement | null;'));
  assert.ok(sc.includes('z-index:12') && sc.includes('this.appendChild(hoverTop)'), '顶层容器须高于画线层 6 与画线面板 8');
  assert.ok(sc.includes('this.hoverTop]) el?.remove()') && sc.includes('this.hoverTop = null;'), '断开连接时清理');
  assert.ok(ctx.includes('function segmentOverlay(ctx: ChartContext, parts: string[], span: SpanFn, cfg: SegmentOverlayConfig): string'));
  assert.ok(ctx.includes("return popup.join('')") && ctx.includes("return '';"), '弹层 HTML 由 segmentOverlay 返回');
  assert.equal((ctx.match(/popups\.push\(segmentOverlay\(/g) || []).length, 2, '开盘 + 尾盘竞价两段都要分流');
  assert.ok(ctx.includes('const top = this.host.hoverTop;') && ctx.includes('top.innerHTML = popup')
    && ctx.includes('popupHTML'), '竞价弹层写入顶层容器且按内容签名避免重复重建');
  assert.ok(ctx.includes('popup.push(`<div style="position:absolute;left:${bx}px'), '弹层不再写进 overlay 的 parts');
});

test('宽度拖动不闪动：resize 尺寸去重，layout 在同一任务内同步补绘', () => {
  const renderer = src('src/gl/renderer.ts');
  const core = src('src/core/chart-context.ts');
  assert.ok(renderer.includes('if (this.canvas.width === pw && this.canvas.height === ph && this.dpr === dpr) return;'),
    '尺寸未变时不要清空 WebGL 缓冲');
  assert.ok(core.includes('this.renderNow();') && core.includes('renderNow(): void'),
    'resize 后须在同一 JS 任务内重绘，避免合成一帧空画布露出底层背景');
  assert.ok(core.includes('cancelAnimationFrame(this.frame)') && core.includes('this.dirty = false'),
    '撤销已排队的 rAF，避免重复绘制');
  assert.ok(!src('index.html').includes('addEventListener("resize"'), '页面壳不应因 resize 反复切换主题');
});

test('窗口尺寸变化不反复重建：resize 合并到帧、DOM 结构缓存、每帧内容完整', () => {
  const sc = src('src/elements/stock-chart.ts');
  const core = src('src/core/chart-context.ts');
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(sc.includes('new ResizeObserver(() => this.scheduleLayout())')
    && sc.includes('private scheduleLayout()') && sc.includes('cancelAnimationFrame(this.resizeFrame)'),
    'ResizeObserver 合并到同一帧，最多一次布局 + 一次补绘');
  assert.ok(sc.includes('paneBarsStructure') && sc.includes('el.style.left ='),
    '副图信息栏结构不变时只更新位置，不销毁 select 等 DOM');
  assert.ok(core.includes('overlayHTML') && core.includes('popupHTML'),
    'overlay / 竞价弹层按内容签名写入，避免全量替换');
  assert.ok(core.includes('const changed = !this.size') && core.includes('if (changed) this.renderNow()'),
    '尺寸未变时跳过同步补绘');
  assert.ok(sc.includes('invalidateOverlay()') && core.includes('invalidateOverlay()'),
    'showError 经受控方法使 overlay 内容签名失效，错误提示不会残留');
  assert.ok(sc.includes('this.paneBars.children.length !== layout.length'),
    '组件重连换容器后副图信息栏仍能重建');
  assert.ok(layer.includes('svgHTML') && layer.includes("this.svgHTML = ''"),
    '画线 SVG 按内容签名写入，提前清空时同步签名');
});

test('标题栏按决策链分组：模式 → 时间范围/叠加 → 分析 → 布局 → 外观', () => {
  const tpl = src('src/workspace/template.ts');
  const ids = [...tpl.matchAll(/\{ id: '([a-z-]+)', text:/g)].map((m) => m[1]);
  const chain = ['toolbar', 'intraday-tools', 'candle-tools', 'candle-tools-tail',
    'drawing-tools', 'big-order-tools', 'historical-intraday-tools', 'toolbar-tail'];
  const pos = chain.map((id) => ids.indexOf(id));
  assert.ok(pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1])),
    '模板切片按决策链顺序拼接，模式专属组连续、分析工具在其后');
  for (const g of ['mode', 'intraday', 'candle', 'analysis', 'layout', 'appearance']) {
    assert.ok(tpl.includes(`data-group="${g}"`), `缺少分组标记 ${g}`);
  }
  assert.ok(tpl.includes('标题栏编排依据'), '编排依据须写在模板注释里');
  assert.ok(!/\{ id: 'big-order-tools', text: `\s*<span class="sep"/.test(tpl),
    '大单透视与画线同属分析组，组前不再插分隔线');
  assert.ok(src('README.md').includes('### 标题栏编排依据'));
});

test('覆盖视图切换视角：共用信息条随视角更新，离开大单透视统一释放资源', () => {
  const d = src('src/workspace/detail.ts');
  const dispose = "if (set !== 'bigorder') disposeBigOrder(ctx);";
  const intraday = "if (set === 'intraday') renderHistoricalIntraday(ctx);";
  assert.ok(d.includes(dispose) && d.indexOf(dispose) < d.indexOf(intraday),
    '释放大单透视 RO / 监听须在分支外，切到历史分时时同样执行');
  assert.ok(d.includes("count.textContent = `历史分时 · ${date ?? '未选择交易日'}"),
    '历史分时必须改写各视角共用的 cover-count，否则停留在上一个工具的内容');
  assert.ok(d.includes("const t = (d.datetime || '').split(' ')[1] || (series ? '15:00' : '')")
    && d.includes("${t ? ` ${t}` : ''}"),
    '历史分时标题日期带时刻：hover / 定位取该分钟，收盘回落 15:00');
  assert.ok(d.includes('全景盘口 · ${p.time}') && d.includes('${detailLabel(ctx)} · 共 ${total} 条')
    && src('src/workspace/big-order.ts').includes('大单透视 · ${day.date}'),
    '逐笔 / 全景 / 大单三个视角各有自己的信息条内容');
});

test('K 线单击定住：hover 优先、划出回落、双击让位历史分时、默认最新', () => {
  const ctx = src('src/core/chart-context.ts');
  const price = src('src/elements/price-pane.ts');
  const chart = src('src/elements/stock-chart.ts');
  assert.ok(ctx.includes('setPinnedCandle(') && ctx.includes('PINNED_CANDLE_CHANGE')
    && ctx.includes('this.pinnedCandle = null'), '定住状态由 ChartContext 持有并在模式/周期/换数据时重置');
  assert.ok(price.includes('ctx!.crosshair ?? ctx!.pinnedCandle ?? null')
    && price.includes('ctx!.crosshair ?? ctx!.pinnedCandle ?? (maBars.length - 1)'),
    'hover 优先；划出后页头明细与均线值回落到定住的 K 线');
  assert.ok(chart.includes('this.ctx.crosshair ?? this.ctx.pinnedCandle ?? null'),
    '副图信息栏数值同步回落');
  assert.ok(chart.includes("add(c, 'click'") && chart.includes('e.detail > 1')
    && chart.includes('clearTimeout(this.pinTimer)'),
    '单击延迟定住，双击到达时取消；双击仍打开历史分时且不改变定住');
  assert.ok(src('src/events.ts').includes("PINNED_CANDLE_CHANGE: 'pinned-candle-change'")
    && src('src/types.ts').includes("'pinned-candle-change': CustomEvent"));
  assert.ok(src('README.md').includes('单击定住'));
  assert.ok(chart.includes("if (!this.ctx || e.detail > 1) return;")
    && price.includes('已定住 · 单击其他位置切换'),
    '单击定住扩展到分时与历史分时，分时明细给出定住提示');
});

test('历史分时改为功能按钮：无日期下拉，按定位 K 线日期打开、无数据提示', () => {
  const tpl = src('src/workspace/template.ts');
  const ctl = src('src/workspace/controls.ts');
  const chart = src('src/elements/stock-chart.ts');
  assert.ok(!tpl.includes('sel-historical-intraday') && !tpl.includes('lbl-historical-intraday'),
    '工具栏不再有日期下拉与孤立标签');
  assert.ok(tpl.includes('id="btn-historical-intraday"') && tpl.includes("owners: ['historical-intraday']"));
  assert.ok(chart.includes('getPinnedTradeDate()')
    && chart.includes('ctx.pinnedCandle ?? ctx.viewport.end - 1'), '默认取定位 K 线，未定住取最新一根');
  assert.ok(ctl.includes('getPinnedTradeDate?.()') && ctl.includes('hasHistoricalSeries')
    && ctl.includes('notifyNoHistoricalData'), '按钮取定位日期；无数据沿用轻提示');
  assert.ok(ctl.includes("tapeSet === 'intraday'") && ctl.includes("tapePlacement: 'side'"),
    '与大单透视一致：已打开时再次点击返回图表');
  assert.ok(!ctl.includes('syncHistoricalIntraday') && src('README.md').includes('**历史分时按钮**'));
});

test('hover 虚线 / 定住实线常驻；区间统计默认 5 周期且从定位 K 柱开始', () => {
  const geo = src('src/gl/geometry.ts');
  const price = src('src/elements/price-pane.ts');
  const range = src('src/elements/range-selection.ts');
  const helper = src('src/elements/pane-crosshair.ts');
  const indicator = src('src/elements/indicator-pane.ts');
  assert.ok(geo.includes('export function dashedV'), '竖向虚线工具与 dashedH 对称');
  assert.ok(helper.includes('dashedV(out, r.y, r.y + r.h, x')
    && helper.includes('line(out, x, r.y, x, r.y + r.h')
    && helper.includes('if (ctx.pinnedCandle != null)'),
    '单一真源：hover 虚线与定住实线各自独立绘制，定住线常驻');
  assert.ok(price.includes('drawPaneCrosshair(out, ctx, r)')
    && indicator.includes('drawPaneCrosshair(out, ctx, r)')
    && !indicator.includes('ctx.xForIndex(ctx.crosshair, r)'),
    '主图与所有指标副图共用同一绘制，两条竖线都延展到副图且线型一致');
  assert.ok(range.includes('DEFAULT_RANGE_BARS = 5')
    && range.includes('vp.end - 1')
    && range.includes('Math.max(vp.start, end - count + 1)')
    && range.includes('const pinned = ctx.pinnedCandle')
    && !range.includes('start + count - 1'),
    '右端锚定可视区最右侧点位；无定位前推 5 周期且不越过可视区左边界，有定位从定位柱到最右点');
  assert.ok(src('README.md').includes('可视区最右侧')
    && src('src/elements/intraday-range.ts').includes('vp.end - 1'));
});

test('分时多日改为周期同形态下拉：节约工具栏空间、切换仍走 patchConfig', () => {
  const tpl = src('src/workspace/template.ts');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(!tpl.includes('intraday-days-seg') && !tpl.includes('data-days=')
    && tpl.includes('id="sel-intraday-days"') && tpl.includes('<option value="5">5 日</option>'),
    '不再渲染 5 个分段按钮，改为 1 个下拉');
  assert.ok(!tpl.includes('.chart-tools .seg'), '分段控件 CSS 随之下线');
  assert.ok(ctl.includes('syncIntradayDays(ctx, config.intradayDays)')
    && ctl.includes("selDays?.addEventListener('change'")
    && ctl.includes('applyIntradayDays(ctx'), '选中值由 config 回填，change 仍走统一配置变更');
  assert.ok(src('README.md').includes('多日下拉'));
});

test('工具栏下拉不再常亮、两处冗余提示移除', () => {
  const tpl = src('src/workspace/template.ts');
  const ctl = src('src/workspace/controls.ts');
  // 旧口径（下拉与分时按钮同款常亮 + focus-visible 时去 focus ring）已下线：
  // 按钮选中态保留，下拉常态为普通样式、激活只在操作时出现；focus ring 在 base 无条件去掉
  assert.ok(tpl.includes('button.active {') && !tpl.includes('.chart-tools select {')
    && tpl.includes('select:focus { outline: none; box-shadow: none; }'),
    '按钮选中态与下拉激活态分离；所有预设的下拉聚焦均无系统 focus ring');
  assert.ok(!tpl.includes('intraday-provenance') && !ctl.includes('拟真数据')
    && !ctl.includes('多日不展示竞价'), '拟真数据说明与多日竞价禁用文案均移除');
  assert.ok(ctl.includes("wrap.hidden = multi || !moduleOn(ctx, 'auction')")
    && !ctl.includes("show('auction-toggle-wrap'"), '多日时整组隐藏竞价开关，且显隐不被别处覆盖');
  assert.ok(src('scripts/verify.mjs').includes('多日场景直接隐藏竞价开关'));
});

test('覆盖视图已打开时页签以配置为准：大单透视 ↔ 历史分时等工具栏切换不被忽略', () => {
  const det = readFileSync(join(root, 'src/workspace/detail.ts'), 'utf8');
  const i = det.indexOf('if (histActive) {');
  const block = det.slice(i, det.indexOf('} else {', i));
  assert.ok(block.includes('} else if (s.detailSet !== effectiveSet) {')
    && block.includes('switchDetailSet(ctx, effectiveSet);'),
    '历史分时有数据且覆盖视图已打开时，配置的 tapeSet 与当前页签不同须切换（否则在大单透视中点历史分时无效）');
  assert.ok(/switchDetailSet\(ctx, set\);\s*ctx\.patchConfig\(\{ tapeSet: set \}\)/.test(det),
    '页签点击先切页签再写配置，保证以配置为准时不会把用户手动切换的页签打回');
});

test('历史分时工具栏按钮命名为「历史明细」，展开态以按下样式表示', () => {
  const det = readFileSync(join(root, 'src/workspace/detail.ts'), 'utf8');
  assert.ok(det.includes("tBtn.textContent = '历史明细';") && det.includes("tBtn.setAttribute('aria-pressed', String(expanded))"));
  assert.ok(!det.includes('展开逐笔明细') && !det.includes('收起逐笔明细'));
});

test('历史分时与大单透视的日期选择器同款：大单侧栏不再覆盖共享日期控件尺寸', () => {
  const tpl = readFileSync(join(root, 'src/workspace/template.ts'), 'utf8');
  assert.ok(!/\.bo-side-head \.hist-date-(trigger|group)/.test(tpl), '大单侧栏不得单独改写日期触发器宽度 / 间距');
  assert.ok(tpl.includes('.detail-cover .hist-date-trigger { min-width: 104px; }'), '共享样式为唯一真源');
  assert.ok(tpl.includes('clamp(288px, 26%, 330px)'), '侧栏下限取头部控件最小需求，到达后不再压缩');
});

test('所有下拉组件：统一自绘箭头留白 10px，激活样式仅操作时出现', () => {
  const tpl = src('src/workspace/template.ts');
  const sc = src('src/elements/stock-chart.ts');
  assert.ok(tpl.includes('padding-right: 24px;') && tpl.includes('calc(100% - 14px) center')
    && tpl.includes('calc(100% - 10px) center') && tpl.includes('appearance: none;'),
    'base 段统一自绘箭头：箭头右缘距边框 10px，文字右侧留 24px');
  assert.ok(sc.includes('padding:0 24px 0 6px') && sc.includes('calc(100% - 14px) center')
    && sc.includes('select:not(:disabled):hover'),
    '组件内嵌副图信息栏样式同源，脱离 workspace 也一致');
  assert.ok(tpl.includes('select:not(:disabled):hover,\n      select:focus-visible,\n      select:active {')
    && tpl.includes('--sw-select-active-bg:')
    && tpl.includes('background-color: var(--sw-select-active-bg);'),
    '激活底色单一真源，仅 hover / 键盘聚焦 / 按下时出现，选完不常亮');
  assert.ok(tpl.includes('.detail-cover .bo-min select:not(:disabled):hover')
    && !tpl.includes('.detail-cover .bo-sub-select:focus-visible')
    && !tpl.includes('url("data:image/svg+xml'),
    '大单透视两处下拉不再单独定义箭头或激活样式');
  assert.ok(src('README.md').includes('### 下拉样式统一'));
  assert.ok(tpl.includes('@container (max-width: 320px)') && tpl.includes('--hq-w: 6.5ch !important'),
    '极窄时只压缩尺寸不改变排列，避免信息被遮挡');
});
