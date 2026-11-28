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
  for (const id of ['lbl-period', 'lbl-historical-intraday', 'subplots-wrap', 'auction-toggle-wrap', 'btn-big-order']) {
    assert.ok(full.includes(`id="${id}"`), `缺少 #${id}`);
  }
  // 历史分时下拉属 historical-intraday 模块：K 线预设没有它，标签由 syncAvailability 隐藏
  assert.ok(!buildWorkspaceTemplate(resolveModules({ preset: 'candle' })).includes('sel-historical-intraday'));
  const css = src('src/workspace/template.ts');
  assert.ok(/\.chart-tools \[hidden\] \{\s*display: none !important;/.test(css), 'hidden 须压过作者样式的 display');
});

test('可用性规则（源码契约）：工具栏按模块 / 覆盖视图隐藏，分隔线归一，覆盖视图开合同源', () => {
  const ctl = src('src/workspace/controls.ts');
  const det = src('src/workspace/detail.ts');
  for (const id of ["'btn-intraday', both", "'auction-toggle-wrap', moduleOn(ctx, 'auction')", "'btn-chips', moduleOn(ctx, 'chip') && !cover",
    "'subplots-wrap', moduleOn(ctx, 'indicator') && !cover", "'lbl-historical-intraday'"]) {
    assert.ok(ctl.includes(id), `syncAvailability 缺少 ${id}`);
  }
  assert.ok(ctl.includes('normalizeSeparators(tools)'));
  assert.ok(ctl.includes("intradayOnly.hidden = !intraday || cover"), '覆盖视图打开时须隐藏分时专属控件');
  assert.ok(ctl.includes("tapePlacement: 'side', tapeZoom: 0, historicalIntradayDate: null"), '模式按钮须能退出覆盖视图');
  assert.ok(ctl.includes("'选择日期'") && ctl.includes("'暂无历史分时数据'"), '历史分时下拉须有占位与无数据说明');
  assert.ok(det.includes('export function isCoverOpen') && det.includes('const open = isCoverOpen(ctx);')
    && det.includes("return cfg.tapePlacement === 'detail';"),
    '覆盖视图开合须与模式无关且与工具栏判断同源');
  assert.ok(det.includes('function syncCoverTabs') && det.includes("b.title = empty ? '暂无数据' : ''"),
    '覆盖视图 tab：模块未启用隐藏、无数据置灰');
  assert.ok(det.includes('histDateList(ctx).at(-1)'), '未选日期进入历史分时须默认最近一日');
  assert.ok(det.includes("setAttribute?.('panorama', moduleOn(ctx, 'panorama') ? 'on' : 'off')"));
  assert.ok(src('src/elements/depth-book.ts').includes("this.getAttribute('panorama') === 'off'"));
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes("' nosel' : ''") && bo.includes('else if (s.snap.includes(raw))'),
    '大单列表：净额为 0 的时刻不可选中，行须置灰而不是跳到别的时刻');
  assert.ok(src('src/elements/stock-chart.ts').includes("off && n !== b.indicator ? ' disabled' : ''"),
    '副图下拉须禁用当前模式不可用的指标');
});

test('均线设置（源码契约）：配置镜像图表实际均线，显式删光也下发，自定义后主题不覆盖用户颜色', () => {
  const ws = src('src/elements/stock-workspace.ts');
  assert.ok(ws.includes('private bindMovingAverages(') && ws.includes("chart.addEventListener('ma-config-change'"));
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
  const { getSubplotIndicator } = await import('stock-chart');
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
  const det = src('src/workspace/detail.ts');
  const i = ctl.indexOf('const applyHistoricalIntraday');
  const body = ctl.slice(i, ctl.indexOf('};', i));
  assert.ok(body.indexOf('hasHistoricalData(ctx, tradeDate)') >= 0
    && body.indexOf('notifyNoHistoricalData') < body.indexOf('ctx.patchConfig'), '须在改配置前判断并提前返回');
  assert.ok(det.includes("if (cfg.tapeSet === 'intraday' && cfg.historicalIntradayDate) return false;"),
    '无数据的历史分时请求不得打开覆盖视图（含 URL 直达）');
  assert.ok(det.includes('const open = isCoverOpen(ctx);'), '覆盖视图开合与工具栏判断同源');
  assert.ok(det.includes('s.noDataHint = null; s.noDataDate = null;'), '提示消失后再次双击同一天须重新提示');
});

test('历史分时行情条：迷你图 head-change 驱动，定宽项、涨跌着色、均价同均价线色，窄屏整项隐藏', () => {
  const det = src('src/workspace/detail.ts');
  assert.ok(det.includes("quote.className = 'hist-quote'") && det.includes('bar.append(nav, quote, actions)'));
  assert.ok(det.includes('mini.addEventListener(CHART_EVENTS.HEAD_CHANGE') && det.includes('renderHistQuote(quote,'),
    '行情条须由迷你图自身的 head-change 驱动（与主图页头同源）');
  const at = det.indexOf('mini.addEventListener(CHART_EVENTS.HEAD_CHANGE');
  assert.ok(at > 0 && at < det.indexOf('mini.setDataset({'), '须在 setDataset 前绑定，初始即显示收盘数据');
  assert.ok(det.includes('style="width:${w}ch"') && det.includes("item('均价', metric('均'), 7, 'avg')"));
  const css = src('src/workspace/template.ts');
  assert.ok(/\.detail-cover \.hist-quote \{[^}]*height: 20px;[^}]*overflow: hidden;[^}]*flex-wrap: wrap;/.test(css),
    '窄屏时整项换到被裁掉的第二行，不出现半截文字');
  assert.ok(css.includes('.detail-cover .hist-quote b.avg { color: var(--sw-avg'));
});

test('历史分时：页头切换为所选交易日开 / 高 / 低 / 收，离开即恢复；竞价悬停不联动行情条', () => {
  const det = src('src/workspace/detail.ts');
  const head = src('src/workspace/head.ts');
  assert.ok(head.includes('export function setHeadOverride') && head.includes('renderHead(ctx, overrideHead.get(ctx.root) ?? d)'),
    '覆盖期间主图 head-change 只缓存不渲染');
  for (const k of ["label: '开'", "label: '高'", "label: '低'", "label: '收'", "label: '量'", "label: '额'", "label: '换'"]) {
    assert.ok(det.includes(k), `历史页头缺少 ${k}`);
  }
  assert.ok(det.includes("modeLabel: '历史分时'"));
  assert.ok(det.includes('setHeadOverride(ctx, date && series ? historicalDayHead(ctx, date) : null);'));
  assert.ok((det.match(/setHeadOverride\(ctx, null\)/g) || []).length >= 2, '切离 tab 与关闭覆盖视图都须恢复');
  assert.ok(det.includes("d.note === '集合竞价' || d.note === '尾盘竞价'") && det.includes('auction ? idleHead : d'));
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
