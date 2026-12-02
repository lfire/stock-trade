// K 线跳空缺口：纯算法检测、回补判定、主图标注样式与模块化登记。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { findPriceGaps, ALGORITHMS } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const bar = (date, h, l, o = (h + l) / 2, c = o) => ({
  timestamp: 0, tradeDate: date, high: h, low: l, open: o, close: c,
  preClose: l, volume: 1, amount: 1, turnoverRate: 0,
});

test('缺口检测：向上 / 向下 / 回补 / 未回补 / 同交易日过滤', () => {
  const bars = [
    bar('2026-11-09', 10, 8),      // 0
    bar('2026-11-10', 15, 12),     // 1 向上缺口 10–12
    bar('2026-11-11', 16, 9),      // 2 回补（low 9 <= 10）
    bar('2026-11-12', 14, 13),     // 3
    bar('2026-11-13', 11, 7),      // 4 向下缺口 11–13
    bar('2026-11-16', 10.5, 9),    // 5 未回补（high 10.5 < 13）
  ];
  const gaps = findPriceGaps(bars);
  assert.equal(gaps.length, 2);
  assert.deepEqual({ ...gaps[0], index: 1 }, {
    index: 1, direction: 'up', lower: 10, upper: 12, filledAt: 2,
  });
  assert.deepEqual({ ...gaps[1] }, {
    index: 4, direction: 'down', lower: 11, upper: 13, filledAt: null,
  });
  assert.deepEqual(findPriceGaps([bar('d', 10, 8), bar('d', 11, 9)]), [], '无跳空不产生缺口');
  assert.deepEqual(findPriceGaps([]), []);
  // 跨日只在同交易日内检测（分钟 K 隔夜不连续）
  const minute = [
    bar('2026-11-12', 10, 8), bar('2026-11-12', 15, 12), bar('2026-11-13', 11, 7),
  ];
  assert.equal(findPriceGaps(minute).length, 2, '默认跨交易日也检测');
  assert.equal(findPriceGaps(minute, { withinSameDay: true }).length, 1, '同日过滤掉隔夜假缺口');
});

test('算法登记与 pure 子入口：缺口检测为纯函数单元', () => {
  assert.equal(ALGORITHMS['price-gaps']?.pure, true);
  assert.equal(typeof findPriceGaps, 'function');
  assert.ok(src('src/algorithms/index.ts').includes("export * from './price-gaps'")
    && src('src/pure.ts').includes('findPriceGaps,'));
  assert.ok(src('src/algorithms/price-gaps.ts').includes('import type { Bar }'),
    '算法层只依赖类型，不引用 DOM / 组件');
});

test('主图标注契约：色带 / 虚线 / 标签 / 分钟 K 同日过滤', () => {
  const pane = src('src/elements/price-pane.ts');
  assert.ok(pane.includes("import { findPriceGaps } from '../algorithms/price-gaps'")
    && pane.includes('findPriceGaps(gapBars, { withinSameDay: minuteK })')
    && pane.includes('findPriceGaps(bars, { withinSameDay: gapMinute })'),
    '主图几何与标签共用同一纯函数');
  assert.ok(pane.includes('softColor(fg, 0.18)') && pane.includes("dashedH(out, x0, x1, yTop")
    && pane.includes('line(out, x0, yTop, x0, yBottom, 1, edge)')
    && pane.includes('bw * 3'), '低饱和色带 + 上下沿虚线 + 起点竖线 + 最小带宽');
  assert.ok(pane.includes('gapLabels') && pane.includes('已补')
    && pane.includes('kpr.w - 200') && pane.includes('this.priceY ?? makeScale')
    && pane.includes('placed.some(') && pane.includes('LABEL_W')
    && pane.includes('this.priceY = y;'),
    '方向 / 区间 / 回补标签与色带同源，缩放跟随、仅重叠时最小避让');
  assert.ok(src('README.md').includes('## 跳空缺口'));
});

test('跳空缺口开关：配置 / 模板 / 控件 / API / 绘制同源', async () => {
  const t = (f) => src(f);
  const { parseWorkspaceConfig } = await import('../../dist/workspace/url-config.js');
  assert.equal(parseWorkspaceConfig(new URLSearchParams('gaps=off')).gapsEnabled, false);
  assert.equal(parseWorkspaceConfig(new URLSearchParams('gaps=on')).gapsEnabled, true);
  assert.ok(t('src/workspace/types.ts').includes('gapsEnabled: boolean')
    && t('src/workspace/types.ts').includes('gapsEnabled: true,'));
  assert.ok(t('src/workspace/template.ts').includes('id="btn-gaps"'));
  assert.ok(t('src/workspace/controls.ts').includes("el(ctx, 'btn-gaps')")
    && t('src/workspace/controls.ts').includes('gapsEnabled: !ctx.config().gapsEnabled')
    && t('src/workspace/controls.ts').includes("show('btn-gaps'"));
  assert.ok(t('src/elements/stock-workspace.ts').includes('setGapsEnabled?.(cfg.gapsEnabled)')
    && t('src/elements/stock-chart.ts').includes('setGapsEnabled(on: boolean)')
    && t('src/elements/stock-chart.ts').includes("name === 'gaps'"));
  assert.ok(t('src/core/chart-context.ts').includes('setGapsEnabled(on: unknown)')
    && t('src/core/chart-context.ts').includes('GAPS_TOGGLE'));
  assert.ok(t('src/elements/price-pane.ts').includes('ctx.gapsEnabled ? findPriceGaps')
    && t('src/elements/price-pane.ts').includes('ctx!.gapsEnabled ? findPriceGaps'),
    '色带与标签都受同一开关控制');
  assert.ok(t('src/events.ts').includes("GAPS_TOGGLE: 'gaps-toggle'")
    && t('README.md').includes('gaps-toggle'));
});
