// 大单透视副图切换：单交易日副图序列（成交量 / 成交额 / 大单净额 / 资金博弈 / 量比 / MACD）与配置。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  daySubplotSeries, DAY_SUBPLOTS, isDaySubplotId, ALGORITHMS, fundGameByMinute, avg5DailyVolume,
} from '../../dist/pure.js';
import { deriveDataset } from '../../dist/core/derive-dataset.js';
import { aggregateOrders, summarizeBigOrders, bigOrderActiveNetByMinute } from '../../dist/algorithms/big-orders.js';
import { assignTradeOrderNos } from '../../dist/algorithms/trade-order-runs.js';
import { parseWorkspaceConfig } from '../../dist/workspace/url-config.js';
import { DEFAULT_WORKSPACE_CONFIG } from '../../dist/workspace/types.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const m = JSON.parse(src('src/data/manifest.json'));
const raw = { manifest: m };
for (const [k, f] of Object.entries(m.files)) raw[k] = JSON.parse(src(`src/data/${f}`));
const ds = deriveDataset(raw, { preset: 'full' });
const day = ds.manifest.tradeDate;
const points = ds.intraday.filter((p) => p.time.slice(0, 5) <= '15:00');
const trades = assignTradeOrderNos(ds.trades);
const orders = aggregateOrders(trades);
const index = new Map(points.map((p, i) => [p.time.slice(0, 5), i]));
const byIndex = (net) => {
  const out = new Map();
  for (const [mm, v] of net) {
    const i = index.get(mm) ?? (mm < points[0].time.slice(0, 5) ? 0 : points.length - 1);
    out.set(i, (out.get(i) ?? 0) + v);
  }
  return out;
};

test('副图清单与配置：6 种副图、默认成交量、URL bo-sub 解析', () => {
  assert.deepEqual(DAY_SUBPLOTS.map((d) => d.id), ['VOL', 'AMOUNT', 'BIGNET', 'FUNDGAME', 'VOL_RATIO', 'MACD']);
  assert.equal(DEFAULT_WORKSPACE_CONFIG.bigOrderSubplot, 'VOL');
  assert.equal(parseWorkspaceConfig(new URLSearchParams('bo-sub=bignet')).bigOrderSubplot, 'BIGNET');
  assert.equal(parseWorkspaceConfig(new URLSearchParams('bo-sub=xxx')).bigOrderSubplot, 'VOL');
  assert.ok(isDaySubplotId('MACD') && !isDaySubplotId('KDJ'));
  assert.ok(ALGORITHMS['day-subplots']?.pure === true);
  assert.ok(src('src/workspace/module-io.ts').includes("'bigOrderMetric', 'bigOrderSubplot'"));
});

test('大单净额：主动方向口径，全天累计 = 统计条大单净额（各门槛）', () => {
  for (const min of [3e5, 1e6, 3e6, 1e7]) {
    const s = daySubplotSeries('BIGNET', { points, preClose: ds.manifest.preClose,
      bigNetByIndex: byIndex(bigOrderActiveNetByMinute(orders, { min })) });
    const sum = summarizeBigOrders(orders, trades, { min, filter: 'all' });
    assert.equal(s.type, 'zero-line');
    assert.ok(Math.abs(s.values.at(-1) - (sum.activeBuyAmount - sum.activeSellAmount)) < 1, `${min} 门槛末值`);
  }
});

test('成交量 / 成交额 / 资金博弈 / 量比 / MACD：与主图同口径', () => {
  const vol = daySubplotSeries('VOL', { points, preClose: ds.manifest.preClose });
  assert.equal(vol.values.reduce((a, v) => a + v.value, 0), points.reduce((a, p) => a + p.volume, 0));
  const amt = daySubplotSeries('AMOUNT', { points, preClose: ds.manifest.preClose });
  assert.equal(amt.values[10].value, points[10].amount);
  const fund = daySubplotSeries('FUNDGAME', { points, preClose: 0, trades, tradeDate: day });
  const ref = fundGameByMinute(trades, points, day);
  fund.lines.forEach((l, k) => assert.deepEqual(l.values, ref[k], `资金博弈第 ${k} 档与主图一致`));
  assert.ok(fund.lines.some((l) => l.values.some((v) => v > 0)), '分时点带 tradeDate 时须传交易日，否则全为 0');
  const vr = daySubplotSeries('VOL_RATIO', { points, preClose: 0, avg5Volume: avg5DailyVolume(ds.bars, day) });
  assert.equal(vr.baseline, 1);
  assert.ok(vr.values.every((v) => Number.isFinite(v) && v > 0));
  const macd = daySubplotSeries('MACD', { points, preClose: 0 });
  assert.equal(macd.dif.length, points.length);
  assert.ok(macd.hist.filter((v) => v != null).length > 200);
});

test('大单透视视图：下拉切换写入配置、绘制与读数随悬停联动', () => {
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes('class="bo-sub-select"') && bo.includes('ctx.patchConfig({ bigOrderSubplot:'));
  assert.ok(bo.includes('function drawSubplot(') && bo.includes('function renderSubValue(')
    && bo.includes('activeNetByIndex(day, effectiveMin(ctx, day))') && bo.includes('tradeDate: day.date'));
  assert.ok(bo.includes('renderSubValue(ctx);   // 移出后读数回到选中时刻 / 最新一分钟'));
  assert.ok(src('src/workspace/template.ts').includes('.detail-cover .bo-sub-head {'));
  assert.ok(src('README.md').includes('大单透视副图'));
});
