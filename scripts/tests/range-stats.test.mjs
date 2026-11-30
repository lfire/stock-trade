// K 线区间统计：算法口径（区间涨跌以起点昨收为基准、振幅、换手、量额、大单净额完整性）与组件 / 工作区接入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computeRangeStats } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const bar = (o, h, l, c, pre, extra = {}) => ({
  tradeDate: 'd', open: o, high: h, low: l, close: c, preClose: pre, volume: 1000, amount: 10000, turnoverRate: 0.5, ...extra,
});

test('口径：区间涨跌 = 终点收盘 / 起点昨收；最高最低取区间极值；振幅以起点昨收为分母；量额换手求和', () => {
  const bars = [bar(10, 11, 9, 10, 9.5), bar(10, 12, 9.8, 11.5, 10), bar(11.5, 11.8, 10.2, 10.8, 11.5), bar(10.8, 11, 10, 10.5, 10.8)];
  const s = computeRangeStats(bars, 1, 2);
  assert.equal(s.periods, 2);
  assert.equal(s.base, 10, '起点（第 2 根）的昨收');
  assert.ok(Math.abs(s.pct - 8) < 1e-9 && Math.abs(s.change - 0.8) < 1e-9);
  assert.equal(s.high, 12);
  assert.equal(s.low, 9.8);
  assert.ok(Math.abs(s.amplitude - 22) < 1e-9);
  assert.equal(s.volume, 2000);
  assert.equal(s.amount, 20000);
  assert.ok(Math.abs(s.turnover - 1) < 1e-9, '各根换手率之和');
  assert.deepEqual([computeRangeStats(bars, 2, 1).start, computeRangeStats(bars, 2, 1).end], [1, 2], '起止颠倒自动纠正');
  assert.equal(computeRangeStats(bars, 3, 3).periods, 1);
  assert.equal(computeRangeStats([], 0, 0), null);
});

test('换手：缺换手率（分钟 K）按成交量 / 流通股本；大单净额任一根无数据即为 null', () => {
  const bars = [bar(10, 11, 9, 10, 9.5, { turnoverRate: 0 }), bar(10, 11, 9, 10.5, 10, { turnoverRate: 0 })];
  assert.ok(Math.abs(computeRangeStats(bars, 0, 1, { floatShares: 100000 }).turnover - 2) < 1e-9);
  assert.equal(computeRangeStats(bars, 0, 1).turnover, null);
  assert.equal(computeRangeStats(bars, 0, 1, { bigNet: [5, null] }).bigNet, null);
  assert.equal(computeRangeStats(bars, 0, 1, { bigNet: [5, -2] }).bigNet, 3);
  assert.equal(computeRangeStats(bars, 0, 1).bigNet, null, '未提供净额');
});

test('接入：stock-chart 区间 API 与 range-change 事件；页头分层覆盖（覆盖视图优先）；工具栏按钮', async () => {
  const { CHART_EVENTS } = await import('../../dist/events.js');
  assert.equal(CHART_EVENTS.RANGE_CHANGE, 'range-change');
  const sc = src('src/elements/stock-chart.ts');
  assert.ok(sc.includes('setRangeSelection(range?: { start: number; end: number } | null)') && sc.includes('getRangeSelection(): RangeSelectionDetail | null'));
  assert.ok(!sc.includes('BIGNET'), '核心文件不含扩展副图专属代码');
  const layer = src('src/elements/range-selection.ts');
  assert.ok(layer.includes("CHART_EVENTS.PERIOD_CHANGE, () => this.set(null)") && layer.includes("e.key === 'Escape'"),
    '切周期 / Esc 退出');
  assert.ok(layer.includes("if (this.range && ctx?.mode !== 'candle') this.set(null);"), '切到分时退出');
  assert.ok(layer.includes("rangeVisualCSS('sc-range')") && src('src/elements/range-visual.ts').includes('.sc-range{') === false,
    '选区视觉规范抽到共享模块，K 线不再自带一套颜色');
  const head = src('src/workspace/head.ts');
  assert.ok(head.includes("const LAYERS: readonly HeadLayer[] = ['cover', 'range'];"), '覆盖视图页头优先于区间统计');
  assert.ok(!head.includes('CHART_EVENTS.RANGE_CHANGE') && !head.includes("'range')"),
    '页头不再监听区间统计、保持常规行情数据（汇总由侧栏承担）');
  assert.ok(head.includes('CHART_EVENTS.HEAD_CHANGE'), '页头仍由 HEAD_CHANGE 驱动');
  for (const k of ["label: '最高'", "label: '最低'", "label: '振幅'", "label: '换手'", "label: '成交量'", "label: '成交额'", "label: '大单净额'"]) {
    assert.ok(head.includes(k), `区间页头缺 ${k}`);
  }
  assert.ok(src('src/workspace/template.ts').includes('<button id="btn-range"'));
  assert.ok(src('src/workspace/controls.ts').includes('chart.setRangeSelection?.(chart.getRangeSelection?.() ? null : undefined)'));
});

test('K 线 / 分时选区样式同源：红色系，K 线只保留裁切与 hover 专属规则', () => {
  const v = src('src/elements/range-visual.ts');
  const k = src('src/elements/range-selection.ts');
  const i = src('src/elements/intraday-range.ts');
  assert.ok(v.includes('export function rangeVisualCSS(prefix: string)')
    && v.includes('var(--sw-up,#E24B4A)') && v.includes('border-left:2px solid var(--sw-up'),
    '共享规范为淡红底 + 2px 红色实线边框');
  assert.ok(k.includes("rangeVisualCSS('sc-range')") && k.includes('.band.cut-l')
    && k.includes('.handle.drag'), 'K 线复用共享规范并保留裁切虚线 / hover 反馈');
  assert.ok(i.includes("INTRADAY_RANGE_CSS = rangeVisualCSS('sc-irange')"));
  assert.ok(!k.includes('--sw-link') && !v.includes('--sw-link'), '不再残留蓝色（--sw-link）选区样式');
  assert.ok(src('src/elements/stock-chart.ts').includes('RANGE_CSS + DRAWING_CSS + INTRADAY_RANGE_CSS'));
});
