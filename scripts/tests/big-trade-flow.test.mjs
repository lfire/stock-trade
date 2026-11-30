// 大单净额副图：算法口径（单笔 ≥ 30 万、主动买 − 主动卖）、分时累计 / K 线分桶与按周期汇总、注册式副图。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  BIG_TRADE_AMOUNT, bigTradeContribution, pendingVolumeByMinute, deriveHistoricalOrderFlow, bigTradeNet, bigTradeNetByMinute, bigTradeNetByBucket, bigTradeNetByPeriod,
  deriveHistoricalDayView,
} from '../../dist/pure.js';
import { deriveDataset } from '../../dist/core/derive-dataset.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const rd = (f) => JSON.parse(src(`src/data/${f}`));
const manifest = rd('manifest.json');
const raw = { manifest };
for (const [k, f] of Object.entries(manifest.files)) raw[k] = rd(f);
const d = deriveDataset(raw, { preset: 'full' });
const t = (time, side, amount) => ({ time, side, amount });

test('口径：单笔成交额 ≥ 30 万为大单，主动买计正、主动卖计负，无方向不计', () => {
  assert.equal(BIG_TRADE_AMOUNT, 300000);
  assert.equal(bigTradeContribution(t('10:00:00', 'B', 300000)), 300000);
  assert.equal(bigTradeContribution(t('10:00:00', 'S', 500000)), -500000);
  assert.equal(bigTradeContribution(t('10:00:00', 'B', 299999)), 0, '不足门槛');
  assert.equal(bigTradeContribution(t('09:25:00', 'N', 9e6)), 0, '竞价无主动方向');
  assert.equal(bigTradeContribution(t('10:00:00', 'B', 50), 10), 50, '门槛可调');
  assert.equal(bigTradeNet([t('1', 'B', 4e5), t('2', 'S', 1e6), t('3', 'B', 1e5)]), -6e5);
});

test('分时：按分钟对齐并当日累计；落在分时点外的成交归首 / 末点', () => {
  const minutes = ['09:30', '09:31', '09:32'];
  const r = bigTradeNetByMinute([
    t('09:30:12', 'B', 4e5), t('09:31:03', 'S', 1e6), t('09:31:40', 'B', 2e5), t('09:32:00', 'B', 7e5), t('15:00:00', 'B', 5e5),
  ], minutes);
  assert.deepEqual(r.net, [4e5, -1e6, 1.2e6]);
  assert.deepEqual(r.cumulative, [4e5, -6e5, 6e5]);
  // 真实数据：累计末值 = 当日净额
  const pts = d.intraday.filter((p) => p.time <= '15:00').map((p) => p.time.slice(0, 5));
  const cum = bigTradeNetByMinute(d.trades, pts).cumulative;
  assert.ok(Math.abs(cum.at(-1) - bigTradeNet(d.trades)) < 1e-3);
});

test('K 线：分钟 K 按聚合同一分桶；日 / 周 K 仅在覆盖交易日都有逐笔时给值，周 = 各日之和', () => {
  const r = bigTradeNetByBucket([t('09:31:00', 'B', 4e5), t('09:34:59', 'S', 1e6), t('09:35:10', 'B', 5e5)], ['09:30', '09:35'], 5);
  assert.deepEqual(r, [-6e5, 5e5]);
  const days = ['2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11'];
  const net = new Map([['2026-11-09', 10], ['2026-11-10', -4], ['2026-11-11', 1]]);
  assert.deepEqual(bigTradeNetByPeriod(['2026-11-06', '2026-11-09', '2026-11-10'], days, net), [null, 10, -4]);
  assert.deepEqual(bigTradeNetByPeriod(['2026-11-06', '2026-11-11'], days, net), [null, 7], '周：三日之和');
  assert.deepEqual(bigTradeNetByPeriod(['2026-11-11'], days, net), [null], '缺少任一交易日即不出柱');
});

test('示例数据：5 个有逐笔的交易日净额均非零（委托口径在 30 万门槛下恒为 0，故采用主动方向口径）', () => {
  for (const date of Object.keys(d.historicalIntraday)) {
    const trades = date === manifest.tradeDate ? d.trades : deriveHistoricalDayView(d.historicalIntraday[date], d.bars, manifest).trades;
    assert.notEqual(Math.round(bigTradeNet(trades)), 0, date);
  }
});

test('注册式副图 BIGNET：分时 zero-line、K 线 net-bar；核心文件不含专属代码；排第 4 个副图（默认显示 3 个）', async () => {
  const { getSubplotIndicator, subplotIndicatorIds, DEFAULT_WORKSPACE_CONFIG: D, parseWorkspaceConfig } = await import('@lfire/stock-chart');
  const def = getSubplotIndicator('BIGNET');
  assert.ok(def && def.label === '大单净额' && !def.modes, '分时与 K 线都可用');
  assert.ok(subplotIndicatorIds().includes('BIGNET'));
  for (const f of ['src/core/chart-context.ts', 'src/elements/stock-chart.ts', 'src/elements/indicator-pane.ts']) {
    assert.ok(!src(f).includes('BIGNET') && !src(f).includes('big-trade-flow'), `${f} 含大单净额专属代码`);
  }
  const pane = src('src/elements/indicator-pane.ts');
  assert.ok(pane.includes("res.type === 'zero-line' || res.type === 'net-bar'"), '通用 0 轴渲染器');
  assert.equal(D.subplotCount, 3, '分时 / K 线默认都显示 3 个副图');
  assert.equal(D.subplotIndicators[3], 'BIGNET');
  assert.equal(parseWorkspaceConfig(new URLSearchParams('panes=9')).subplotCount, 5, '上限 5');
  const tpl = src('src/workspace/template.ts');
  assert.ok(tpl.includes('id="pane-fourth" indicator="BIGNET" height="12" hidden') && tpl.includes('<option value="3" selected>3 个</option>'));
  assert.ok(src('src/workspace/detail.ts').includes('cfg.subplotIndicators ?? DEFAULT_WORKSPACE_CONFIG.subplotIndicators'),
    '历史分时与主图共用同一份默认副图列表（含大单净额）');
});

test('总买总卖：每分钟盘口挂单快照（非成交量）；穿价挂单视为已成交离簿；收盘事件不计入；历史日各不相同', () => {
  const o = (ordId, time, side, action, volume, price = 10, extra = {}) => ({ ordId, time, side, action, volume, price, ...extra });
  const pt = (time, price) => ({ time, price });
  const r = pendingVolumeByMinute([
    o('A', '09:25:00', 'B', 'NEW', 500, 9.9),
    o('B', '09:30:10', 'S', 'NEW', 300, 10.1),
    o('F1', '09:31:05', 'B', 'FILL', 200, 9.9, { origOrdId: 'A' }),
    o('C1', '09:32:00', 'S', 'CANCEL', 300, 10.1, { origOrdId: 'B', cancelOf: 'B' }),
    o('D', '09:32:30', 'S', 'NEW', 400, 10.3),
    o('Z', '15:00:00', 'B', 'NEW', 9999, 9.5),
  ], [pt('09:30', 10), pt('09:31', 10), pt('09:32', 10), pt('09:33', 10.4), pt('15:00', 10.4)]);
  assert.deepEqual(r.buy, [500, 300, 300, 300, 300], '部分成交扣减；15:00:00 收盘事件不计入');
  assert.deepEqual(r.sell, [300, 300, 400, 0, 0], '撤单离簿；价格涨到 10.4 穿过 10.3 的卖单 → 视为成交');
  // 示例数据：曲线有涨有跌，不是单调累加；且全天任何时刻都不含穿价挂单
  const pts = d.intraday.filter((p) => p.time <= '15:00');
  const today = pendingVolumeByMinute(d.orders, pts);
  const rises = (a) => a.slice(1).filter((v, i) => v > a[i]).length;
  const falls = (a) => a.slice(1).filter((v, i) => v < a[i]).length;
  assert.ok(falls(today.buy) > 20 && falls(today.sell) > 20 && rises(today.buy) > 20, '盘口量应双向波动');
  assert.ok(Math.max(...today.sell) < 1e5 && Math.max(...today.buy) < 1e5, '不应累加到全天成交量级');
  assert.ok(today.buy.every((v) => v > 0) && today.sell.every((v) => v > 0));
  // 历史日：按日期派生种子，各日不同、可复现
  const seen = new Set();
  for (const date of Object.keys(d.historicalIntraday).filter((x) => x !== manifest.tradeDate)) {
    const s = d.historicalIntraday[date];
    const flow = deriveHistoricalOrderFlow(s, d.bars, manifest);
    assert.ok(flow.length > 0, date);
    assert.deepEqual(flow, deriveHistoricalOrderFlow(s, d.bars, manifest), `${date} 可复现`);
    seen.add(JSON.stringify(pendingVolumeByMinute(flow, s.points.filter((p) => p.time <= '15:00')).buy.slice(0, 30)));
  }
  assert.equal(seen.size, 4, '4 个历史日的总买曲线互不相同');
});

test('注册式副图 BUYSELL：仅分时，K 线下不参与布局（通用规则，不写专属分支）；默认第 5 副图；历史分时注入当日委托', async () => {
  const { getSubplotIndicator, DEFAULT_WORKSPACE_CONFIG: D } = await import('@lfire/stock-chart');
  const def = getSubplotIndicator('BUYSELL');
  assert.ok(def && def.label === '总买总卖');
  assert.deepEqual([...def.modes], ['intraday']);
  assert.equal(D.subplotIndicators[4], 'BUYSELL');
  for (const f of ['src/core/chart-context.ts', 'src/elements/stock-chart.ts', 'src/elements/indicator-pane.ts']) {
    assert.ok(!src(f).includes('BUYSELL'), `${f} 含总买总卖专属代码`);
  }
  const ctxSrc = src('src/core/chart-context.ts');
  assert.ok(ctxSrc.includes("hidden: p.hasAttribute('hidden') || offMode(p)") && ctxSrc.includes('subplotVisibleIn('),
    '模式不适用的副图须退出布局');
  assert.ok(src('src/elements/indicator-pane.ts').includes("res.type === 'pair-line'"), '通用双线渲染器');
  assert.ok(src('src/workspace/template.ts').includes('id="pane-fifth" indicator="BUYSELL"'));
  const det = src('src/workspace/detail.ts');
  assert.ok(det.includes('const histOrders = deriveHistoricalOrderFlow(series,') && det.includes('orders: histOrders'),
    '历史分时迷你图须带该日委托流');
});
