// 缺逐笔 / 挂单数据时：功能区留白、两者都缺时右侧栏隐藏，全流程不报错。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { sideDataAvailability, hasDepthSnapshot } from '../../dist/pure.js';
import { MainCanvasLayout } from '../../dist/architecture/main-canvas-layout.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const snap = { bids: [{ price: 10, volume: 1 }], asks: [] };
const panes = [
  { kind: 'price', height: 0, indicator: '', hidden: false, drawable: true, subIndex: -1 },
  ...[0, 1, 2].map((i) => ({ kind: 'indicator', height: 20, indicator: 'VOL', hidden: false, drawable: true, subIndex: i })),
];
const base = {
  size: { w: 1000, h: 600 },
  hints: { auctionWidth: 150, chipWidth: 170, sideWidth: 210 },
  state: {
    mode: 'intraday', auctionEnabled: false, chipsEnabled: false, isMultiDay: false,
    openAuctionCount: 0, closeAuctionCount: 0, panes,
  },
};
const compute = (extraHints = {}, extraState = {}) => new MainCanvasLayout().compute({
  ...base,
  hints: { ...base.hints, ...extraHints },
  state: { ...base.state, ...extraState },
});

test('数据可用性判定：按实际内容而非字段存在性', () => {
  assert.deepEqual(sideDataAvailability({ trades: [{}], depth: [snap] }), { hasTrades: true, hasDepth: true });
  assert.deepEqual(sideDataAvailability({ trades: [], depth: [snap] }), { hasTrades: false, hasDepth: true });
  assert.deepEqual(sideDataAvailability({ trades: [{}], depth: [] }), { hasTrades: true, hasDepth: false });
  assert.deepEqual(sideDataAvailability({}), { hasTrades: false, hasDepth: false });
  assert.deepEqual(sideDataAvailability(null), { hasTrades: false, hasDepth: false });
  assert.equal(hasDepthSnapshot(snap), true, '快照对象直接传入');
  assert.equal(hasDepthSnapshot([{ bids: [], asks: [] }]), false, '空档位视为无挂单数据');
  assert.equal(hasDepthSnapshot([{ bids: [], asks: [{ price: 11, volume: 2 }] }]), true);
});

test('布局层：两者都缺时右列宽 0 / sideRect=null，区间统计仍保留右列', () => {
  const normal = compute();
  const hidden = compute({ sideHidden: true });
  assert.equal(normal.metrics.sideRect?.w, 210);
  assert.equal(hidden.metrics.sideRect, null, '整列隐藏');
  assert.equal(hidden.paneRects[0].w - normal.paneRects[0].w, 210, '主图占满右列宽度');
  assert.equal(hidden.metrics.mainH, normal.metrics.mainH, '主 / 副图划分不变');
  const stats = compute({ sideHidden: true }, { sideStatsActive: true });
  assert.equal(stats.metrics.sideRect?.w, 210, '区间统计激活时统计面板不被隐藏');
});

test('源码契约：组件按可用性隐藏功能区，历史分时 mini 显式注入，pure 可导出', () => {
  const sc = src('src/elements/stock-chart.ts');
  const det = src('src/workspace/detail.ts');
  const tpl = src('src/types.ts');
  assert.ok(tpl.includes('sideHidden?: boolean') && src('src/architecture/main-canvas-layout.ts').includes('hints.sideHidden'));
  assert.ok(sc.includes('sideDataAvailability(this.detailData)') && sc.includes('setSideAvailability(a:')
    && sc.includes("!avail.hasDepth ? 'none' : 'block'") && sc.includes("!avail.hasTrades ? 'none' : 'flex'"),
    '缺数据的功能区留白，两者都缺时由布局隐藏整列');
  assert.ok(det.includes('mini.setSideAvailability?.({ hasTrades: trades.length > 0, hasDepth: histOrders.length > 0 })'),
    '历史分时盘口由委托流回放，显式声明可用性');
  assert.ok(src('src/core/side-data.ts').includes('export function sideDataAvailability')
    && src('src/pure.ts').includes("from './core/side-data'"));
  assert.ok(src('README.md').includes('缺数据降级'));
});
