// 页头涨跌停价：算法口径与分时 / K 线 / 历史分时三条展示链路。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { limitPrices, limitPricesFor, limitRateFor } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('涨跌停价：比例判定与昨收基准，注入比例优先', () => {
  assert.equal(limitRateFor('600519.SH', '贵州茅台'), 0.10);
  assert.equal(limitRateFor('300750.SZ', '宁德时代'), 0.20);
  assert.equal(limitRateFor('600519.SH', '*ST 测试'), 0.05);
  assert.deepEqual(limitPrices(1410.27, 0.10), { up: 1551.30, down: 1269.24 });
  assert.deepEqual(limitPricesFor(1410.27, '600519.SH', '贵州茅台'), { up: 1551.30, down: 1269.24 });
  assert.deepEqual(limitPricesFor(100, '600519.SH', '贵州茅台', 0.20), { up: 120, down: 80 });
});

test('分时 / K 线 / 历史分时页头都追加涨停价与跌停价', () => {
  const pane = src('src/elements/price-pane.ts');
  const hist = src('src/workspace/historical-summary.ts');
  const tpl = src('src/workspace/template.ts');
  assert.ok(pane.includes("import { limitPricesFor }") && pane.includes('const limitMetrics: HeadMetric[]')
    && (pane.match(/\.\.\.limitMetrics/g) || []).length === 2,
    'K 线与分时两个分支各追加一组');
  assert.ok(pane.includes("label: '涨停', value: lim.up.toFixed(2), tone: 'up'")
    && pane.includes("label: '跌停', value: lim.down.toFixed(2), tone: 'down'"), '涨红跌绿着色');
  assert.ok(pane.includes('(shown as Bar).preClose || baseForDate(shownDate)'),
    'K 线以当前 K 线昨收为基准，随 hover / 定住联动');
  assert.ok((hist.match(/limitPricesFor\(/g) || []).length === 2
    && (hist.match(/label: '涨停'/g) || []).length === 2
    && !hist.includes("item('涨停'") && !hist.includes("item('跌停'"),
    '历史分时汇总页头仍算涨停跌停，工具栏行情条不再展示这两项');
  assert.ok(tpl.includes('min-height: 20px') && tpl.includes('max-height: 40px'),
    '行情条两行时完整显示，不出现半截文字');
  assert.ok(src('README.md').includes('涨停价'));
});
