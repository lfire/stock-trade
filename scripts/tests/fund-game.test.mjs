// 资金博弈副图：分档算法、分钟聚合、注册式描述符与四曲线渲染器的行为契约。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  fundTierByLots, fundTierByAmount, fundTierOf, fundGameByMinute,
  FUND_TIER_LABELS, FUND_TIER_COLOR_KEYS, FUND_LOT_THRESHOLDS, FUND_AMOUNT_THRESHOLDS,
  ALGORITHMS,
} from '../../dist/pure.js';
import { subplotIndicatorIds, getSubplotIndicator } from '../../dist/core/subplot-indicators.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const trade = (time, volume, amount) => ({ time, volume, amount });

test('分档阈值：手数 / 金额四档边界与「或」合档策略', () => {
  assert.deepEqual([...FUND_LOT_THRESHOLDS], [100, 600, 2000]);
  assert.deepEqual([...FUND_AMOUNT_THRESHOLDS], [50_000, 300_000, 1_000_000]);
  assert.deepEqual([0, 99, 100, 599, 600, 1999, 2000].map(fundTierByLots), [0, 0, 1, 1, 2, 2, 3]);
  assert.deepEqual([0, 49_999, 50_000, 299_999, 300_000, 999_999, 1_000_000]
    .map(fundTierByAmount), [0, 0, 1, 1, 2, 2, 3]);
  // 高价股：小手数 + 大金额，默认「或」取较高档
  const t = trade('09:31:00', 6400, 9_100_000);   // 64 手 / 910 万
  assert.equal(fundTierOf(t), 3);
  assert.equal(fundTierOf(t, 'min'), 0);
  assert.equal(fundTierOf(t, 'lots'), 0);
  assert.equal(fundTierOf(t, 'amount'), 3);
  assert.equal(fundTierOf(trade('10:00:00', 70000, 500_000)), 2); // 700 手 / 50 万
});

test('分钟聚合：四档合计等于逐笔总额、竞价归首点、多日按交易日匹配', () => {
  const trades = [
    trade('09:25:00', 5000, 20_000),    // 竞价：<5万 且 <100手 → 档 0，归首点
    trade('09:30:20', 20000, 200_000),  // 200 手 / 20 万 → 档 1
    trade('09:31:10', 150000, 2_000_000), // 1500 手 / 200 万 → 档 3
    trade('15:00:00', 80000, 500_000),  // 盘后 → 档 2，归末点
  ];
  const points = [{ time: '09:30' }, { time: '09:31' }, { time: '15:00' }];
  const g = fundGameByMinute(trades, points, null);
  assert.equal(g.length, 4);
  assert.ok(g.every((row) => row.length === points.length));
  const total = trades.reduce((s, t) => s + t.amount, 0);
  assert.equal(g.flat().reduce((s, v) => s + v, 0), total);
  assert.equal(g[0][0], 20_000);   // 竞价并入首点
  assert.equal(g[1][0], 200_000);
  assert.equal(g[3][1], 2_000_000);
  assert.equal(g[2][2], 500_000);  // 盘后并入末点

  const multi = [{ time: '09:30', tradeDate: '2026-11-12' }, { time: '09:30', tradeDate: '2026-11-13' }];
  const gm = fundGameByMinute([trade('09:30:20', 20000, 200_000)], multi, '2026-11-13');
  assert.equal(gm[1][0], 0);
  assert.equal(gm[1][1], 200_000);
});

test('描述符注册：FUNDGAME 仅分时、multi-line 四曲线与四色信息栏', () => {
  assert.ok(subplotIndicatorIds().includes('FUNDGAME'));
  const def = getSubplotIndicator('FUNDGAME');
  assert.equal(def?.label, '资金博弈');
  assert.deepEqual(def?.modes, ['intraday']);
  assert.equal(def?.unavailableText, '资金博弈（仅分时）');
  assert.deepEqual([...FUND_TIER_LABELS], ['小单', '中单', '大单', '超大单']);
  assert.deepEqual([...FUND_TIER_COLOR_KEYS], ['down', 'chipLoss', 'avg', 'up']);
  const core = src('src/core/subplot-indicators.ts');
  assert.ok(core.includes("type: 'multi-series'") && core.includes('fundGameSeries(ctx)')
    && core.includes('FUND_TIER_COLOR_KEYS[k]'), '描述符输出 4 条曲线并给信息栏着色');
  assert.ok(ALGORITHMS['fund-game']?.pure === true, '算法单元已登记且为纯函数');
});

test('渲染器契约：multi-line 四色曲线、SSR 与 pure 子入口导出', () => {
  const pane = src('src/elements/indicator-pane.ts');
  const core = src('src/core/subplot-indicators.ts');
  assert.ok(pane.includes("res.type === 'multi-series'")
    && pane.includes('[PALETTE.down, PALETTE.chipLoss, PALETTE.avg, PALETTE.up]')
    && pane.includes('v.lines?.[k]'), '四曲线通用渲染器与色板顺序');
  assert.ok(core.includes("| 'multi-series'") && core.includes('lines?: (number | null)[]'));
  assert.ok(src('src/pure.ts').includes('fundGameByMinute')
    && src('src/algorithms/index.ts').includes("export * from './fund-game'"));
  assert.ok(src('README.md').includes('资金博弈'));
});
