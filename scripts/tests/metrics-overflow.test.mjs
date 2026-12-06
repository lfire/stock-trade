// 页头第二行指标溢出收纳：窄宽度保持单行，尾部指标进「+N」浮层且数值随 renderHead 更新。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('页头指标溢出收纳「+N」浮层：稳定基准、动态重建兼容、数值同步', () => {
  const mod = src('src/workspace/metrics-overflow.ts');
  const head = src('src/workspace/head.ts');
  const tpl = src('src/workspace/template.ts');
  const contract = src('src/core/dom-contract.ts');
  assert.ok(mod.includes('export function mountMetricsOverflow')
    && mod.includes('export function syncMetricsOverflow')
    && mod.includes("box.querySelectorAll<HTMLElement>('.metric')") && mod.includes('gridTemplateColumns') && mod.includes('gridColumn')
    && mod.includes('head-line2') && mod.includes('box.append(menu)') && mod.includes('new WeakMap')
    && tpl.includes('id="head-limit-values"') && head.includes("m.label === '涨停'"),
    '浮层挂在 #head-metric-list 内，指标动态重建后重新收集，数值更新仍覆盖浮层项');
  assert.ok(head.includes('mountMetricsOverflow(ctx, controller.signal)')
    && head.includes('syncMetricsOverflow(ctx)'), '接入 mountHead 与 renderHead');
  assert.ok(contract.includes('METRICS_OVERFLOW_ROLE')
    && tpl.includes('[data-role="metrics-overflow-menu"]')
    && tpl.includes('flex: 1 1 auto;'), '浮层角色与稳定剩余宽度基准');
  assert.ok(/\.hdr-row \+ \.hdr-row \{[^}]*flex-wrap: wrap;/.test(tpl),
    '保留页头第二行极窄时整组换行的既有降级契约');
  assert.ok(tpl.includes('row-gap: 4px;')
    && src('src/workspace/metrics-overflow.ts').includes('ma.style.display')
    && src('src/workspace/metrics-overflow.ts').includes('totalW > available'),
    '左右行基线对齐；MA 值按实际剩余空间动态让位而非固定阈值隐藏');
  assert.ok(tpl.includes('.head-line2, .limit-values {')
    && tpl.includes('font: 11px/1.4 system-ui, -apple-system, sans-serif;')
    && tpl.includes('font-variant-numeric: tabular-nums;'),
    '左右两行信息区字体、颜色、等宽数字口径统一');
  assert.ok(tpl.includes('id="head-limit-metrics"')
    && tpl.includes('class="limit-metrics"') && tpl.includes('.limit-values > .legend')
    && src('src/workspace/head.ts').includes("fill(el(ctx, 'head-limit-metrics'), limits)"),
    'K 线图例与涨停跌停同列左侧两行，其余指标右侧两行');
  assert.ok(tpl.includes('.hdr-row.head-metrics-row { flex-wrap: nowrap; }')
    && tpl.includes('.limit-values > .legend span') && tpl.includes('font: 11px/1.4 system-ui, -apple-system, sans-serif')
    && tpl.includes('grid-area: 2 / 2') && tpl.includes('justify-content: end;') && tpl.includes('column-gap: 8px;')
    && tpl.includes('.limit-values'),
    '两行左右布局：行间无分隔线、图例与其它文字同口径、涨停跌停居左、其余指标两行右对齐');
  assert.ok(!tpl.includes('head-info-row') && tpl.includes('grid-area: 1 / 1')
    && tpl.includes('左右各占两行') && tpl.includes('container-type: inline-size')
    && src('README.md').includes('页头左右各两行'),
    '信息行与涨停跌停行合并为左侧两行，页头共两行且高度不随宽度跳变');
  assert.ok(tpl.includes('.limit-values > .legend { grid-area: 1 / 2')
    && tpl.includes('.limit-values > .ma-values { grid-area: 2 / 2'),
    '四色图例在第一行、MA 值在第二行，二者同列对齐');
  assert.ok(src('README.md').includes('指标溢出收纳'));
});
