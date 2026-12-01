// 架构守卫：分层门禁之外的「单一真源 / 低耦合」契约（涨跌语义、事件契约、CSS 分段与双真源同步）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { ALGORITHMS, toneOf, toneUpDown } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const tpl = src('src/workspace/template.ts');

/** 按 /* @module:key *\/ 切分 CSS_SOURCE，判断某选择器落在哪个段 */
const segmentOf = (needle) => {
  const parts = tpl.split(/\/\* @module:([A-Za-z][A-Za-z0-9]*) \*\/\n/);
  for (let i = 1; i < parts.length; i += 2) if (parts[i + 1].includes(needle)) return parts[i];
  return 'prefix';
};

test('单一真源与低耦合：涨跌语义收口、事件字段中性、组件不反向依赖生命周期', () => {
  const fmt = src('src/algorithms/format.ts');
  assert.ok(fmt.includes('export function toneOf(') && fmt.includes('export function toneUpDown('),
    '涨红跌绿判断只在 algorithms/format 实现（纯函数，不依赖主题变量）');
  const consumers = {
    'src/elements/price-pane.ts': 'toneUpDown',
    'src/workspace/head.ts': 'toneOf',
    'src/workspace/historical-summary.ts': 'toneOf',
    'src/workspace/intraday-range-panel.ts': 'toneOf',
    'src/workspace/big-order.ts': 'toneOf',
  };
  for (const [f, fn] of Object.entries(consumers)) {
    const s = src(f);
    assert.ok(s.includes(`${fn} } from '../algorithms/format'`) || s.includes(`${fn},`), `${f} 未复用 ${fn}`);
    assert.ok(!s.includes("? 'up' :") || !s.includes('const tone = ('), `${f} 仍本地重复实现涨跌判断`);
  }
  // 事件契约：core 不感知具体消费者（字段名中性），也不 import 组件 / 工作区模块
  const cc = src('src/core/chart-context.ts');
  assert.ok(cc.includes('activeTime, follow: !!activeTime && minuteK') && !cc.includes('tapeTime')
    && !cc.includes('trade-tape'), 'CROSSHAIR_CHANGE 用通用 activeTime / follow 字段，core 不引用逐笔组件');
  assert.ok(src('src/elements/trade-tape.ts').includes('d?.activeTime ?? d?.item?.time'),
    '消费者按通用字段读取，未提供时回落 item.time');
  for (const f of ['src/core/chart-context.ts', 'src/core/bar-aggregator.ts', 'src/algorithms/minute-bars.ts']) {
    // 只看运行时 import：import type 不产生依赖（layering.test 同口径）
    const runtime = src(f).split('\n').filter((l) => /^\s*import\s+(?!type\b)/.test(l)
      && /from '\.\.\/(elements|workspace)\//.test(l));
    assert.deepEqual(runtime, [], `${f} 不应在运行时反向依赖上层`);
  }
  // 新增算法仍登记在 ALGORITHMS 且可从 pure 子入口导出（SSR 安全）
  for (const id of ['minute-bars', 'day-subplots', 'intraday-replay', 'order-book']) {
    assert.ok(ALGORITHMS[id]?.pure === true, `${id} 未登记为纯算法单元`);
  }
  assert.equal(typeof toneOf, 'function'); assert.equal(typeof toneUpDown, 'function');
  assert.equal(toneOf(0.01), 'up'); assert.equal(toneOf(-0.01), 'down');
  assert.equal(toneOf(0), 'flat'); assert.equal(toneUpDown(0), undefined);
  assert.ok(src('README.md').includes('### 架构一致性'));
});

test('CSS 分段按模块归属、组件内嵌样式与工作区主题样式同步', () => {
  // base 无条件加载（共享滚动条 / 区间统计卡片）；模块私有样式只出现在自己的段
  assert.equal(segmentOf('.sc-irange-stats .irs-card'), 'base', '共享统计卡片在 base 段无条件加载');
  assert.equal(segmentOf('.detail-cover .bo-sub-val'), 'bigOrder', '大单透视读数样式在 bigOrder 段');
  assert.equal(segmentOf('.detail-cover .hist-quote'), 'historicalIntraday', '历史行情条样式在 historicalIntraday 段');
  assert.equal(segmentOf('.detail-cover .hist-play'), 'historicalIntraday', '播放控制条样式在 historicalIntraday 段');
  assert.equal(segmentOf('.metrics .metric b.up'), 'header', '页头数值着色在 header 段');
  // 组件自包含样式（脱离示例页可用）与工作区主题覆盖必须同步，避免两处真源漂移
  const sc = src('src/elements/stock-chart.ts');
  for (const token of ['padding:0 24px 0 6px', 'calc(100% - 14px) center', 'calc(100% - 10px) center']) {
    assert.ok(sc.includes(token) && tpl.includes(token.replace(/:(0|\d+px)/, ': $1')),
      `副图信息栏下拉样式两处不同步：${token}`);
  }
  assert.ok(tpl.includes('.head-line2.muted .metric b:not(.up):not(.down)'),
    '默认态只弱化中性项，着色仍由各容器自己的 up/down 规则负责');
});
