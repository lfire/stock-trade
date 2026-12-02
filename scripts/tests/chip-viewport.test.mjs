// 筹码峰随 K 线横向平移联动：对齐可见区最右侧一根 K 线柱。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chipSnapshotAt } from '../../dist/elements/chip-pane.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const dates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'];
const stat = (date) => ({
  date, profitRatio: 0.5, avgCost: 10, weightedAvgCost: 10,
  cost90Low: 9, cost90High: 11, concentration90: 0.5,
  cost70Low: 9.5, cost70High: 10.5, concentration70: 0.5,
});
const hist = (date) => ({ date, ratios: [1, 2] });
const bars = dates.map((tradeDate) => ({
  timestamp: 0, tradeDate, open: 10, high: 11, low: 9, close: 10,
  preClose: 10, volume: 1, amount: 1, turnoverRate: 0,
}));
const chips = {
  symbol: 'X', adjust: 'qfq', algorithm: 'test', bins: 2, lookback: 5,
  priceGrid: [9, 10], dates,
  stats: dates.map(stat), histograms: dates.map(hist),
  current: stat(dates[dates.length - 1]), currentHistogram: hist(dates[dates.length - 1]),
};
const ctx = (over = {}) => ({
  dataset: { chips, manifest: { close: 10 } },
  getBars: () => bars,
  viewport: { start: 0, end: bars.length },
  mode: 'candle', crosshair: null, pinnedCandle: null,
  ...over,
});

test('筹码快照始终对齐可见区最右侧一根，不受 hover / 定住影响', () => {
  assert.equal(chipSnapshotAt(ctx()).stat.date, dates[4], '全量可见时取最后一根');
  assert.equal(chipSnapshotAt(ctx({ viewport: { start: 0, end: 3 } })).stat.date, dates[2],
    '视口平移到前三根时跟随最右一根，而不是数据集最后一根');
  assert.equal(chipSnapshotAt(ctx({ viewport: { start: 1, end: 4 }, crosshair: 2 })).stat.date,
    dates[3], 'hover 在视口内也不改变筹码峰');
  assert.equal(chipSnapshotAt(ctx({ viewport: { start: 1, end: 4 }, crosshair: 0 })).stat.date,
    dates[3], 'hover 在视口外仍对齐最右一根');
  assert.equal(chipSnapshotAt(ctx({ viewport: { start: 0, end: 3 }, pinnedCandle: 1, crosshair: 2 })).stat.date,
    dates[2], '单击定住也不改变筹码峰');
  assert.equal(chipSnapshotAt(ctx({ dataset: { manifest: { close: 10 }, chips: [] } })), null,
    '缺筹码数据返回 null，不抛错');
});

test('源码契约：平移清旧光标、统计面板随视口刷新', () => {
  const cc = src('src/core/chart-context.ts');
  const sc = src('src/elements/stock-chart.ts');
  const cp = src('src/elements/chip-pane.ts');
  assert.ok(cp.includes("const idx = Math.max(0, end - 1)") && cp.includes('viewport?.end'),
    '筹码快照恒按视口 end-1 取快照');
  assert.ok(!cp.includes('inView(ctx.crosshair)') && !cp.includes('inView(ctx.pinnedCandle)'),
    '不再因 hover / 定住改变筹码快照');
  assert.ok((cc.match(/this\.setCrosshair\(null\)/g) || []).length >= 2,
    'setViewport 与 zoomBy 都清掉失效的旧 hover 光标');
  assert.ok(sc.includes('VIEWPORT_CHANGE') && sc.includes('this.renderChipStats()'),
    '视口变化时同步刷新右侧筹码统计面板');
  assert.ok(src('README.md').includes('可见区最右侧一根 K 线柱'));
});
