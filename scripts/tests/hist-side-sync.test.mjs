// 历史分时播放：右侧五档盘口与逐笔明细随播放时刻同步。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { orderBookAt as depthAtTime } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const o = (ordId, time, side, price, volume, action = 'NEW', origOrdId = null) =>
  ({ ordId, time, side, price, volume, action, origOrdId });

test('按时刻回放委托簿：NEW / FILL / CANCEL 与五档聚合', () => {
  const orders = [
    o('b1', '09:30:01', 'B', 10.00, 100),
    o('b2', '09:30:05', 'B', 10.00, 50),
    o('s1', '09:30:02', 'S', 10.02, 60),
    o('b3', '09:31:00', 'B', 9.99, 80),
    o('f1', '09:31:20', 'B', 10.00, 30, 'FILL', 'b1'),
    o('c1', '09:32:30', 'S', 10.02, 0, 'CANCEL', 's1'),
    o('s2', '09:33:00', 'S', 10.03, 70),
  ];
  const at930 = depthAtTime(orders, '09:30');
  assert.equal(at930.bids[0].price, 10.00);
  assert.equal(at930.bids[0].volume, 150);   // 100 + 50，FILL 在下一分钟
  assert.equal(at930.asks[0].price, 10.02);
  const at931 = depthAtTime(orders, '09:31');
  assert.equal(at931.bids[0].volume, 120);   // FILL 扣 30
  assert.equal(at931.bids.length, 2);       // 新增 9.99 一档
  const at932 = depthAtTime(orders, '09:32');
  assert.equal(at932.asks.length, 0);       // s1 已撤销，s2 尚未挂出
  const at933 = depthAtTime(orders, '09:33');
  assert.equal(at933.asks[0].price, 10.03);
  assert.ok(at933.bids.length <= 5 && at933.asks.length <= 5);
  assert.equal(at933.bids[0].orderCount, 2, '输出 DepthLevel 结构（同价位多笔委托计数），可直接交给 depth-book');
  assert.equal(at933.time, '09:33');
});

test('侧栏同步契约：与主图同构的右侧栏、播放帧回调、退出恢复全量', () => {
  const det = src('src/workspace/detail.ts');
  const pb = src('src/workspace/hist-playback.ts');
  const sc = src('src/elements/stock-chart.ts');
  const tpl = src('src/workspace/template.ts');
  assert.ok(det.includes("createElement('depth-book')") && det.includes("depthBox.setAttribute('slot', 'side')")
    && det.includes("tapeCard.className = 'card tape-in-side hist-tape-card'")
    && det.includes('mini.attachDetailCard?.(tapeCard)'),
    '右侧栏与主图同构：depth-book 作 slot=side，明细卡片挂入 tradeHost');
  assert.ok(det.includes('syncSideAt(null)') && det.includes('onFrame: syncSideAt')
    && det.includes('const setTapeUntil = (time: string | null)') && det.includes('replay.timeOf(i, k)'),
    '逐笔按时刻裁剪、退出恢复全量');
  assert.ok(pb.includes('onFrame?: (index: number | null, step?: number) => void')
    && pb.includes('o.onFrame?.(index, step)') && pb.includes('o.onFrame?.(null)'));
  assert.ok(sc.includes("const tapeOnly = this.depthEl?.tagName.toLowerCase() === 'trade-tape';")
    && sc.includes('syncSideBars()'), '复用主图 syncSideBars 的整数行分配，不再有复合侧栏特例');
  assert.ok(!tpl.includes('hist-side-stack') && !tpl.includes('trade-tape[slot="side"]')
    && tpl.includes('.detail-cover .card.tape-in-side trade-tape { --sw-bar-h: inherit; }'),
    '样式完全复用主图规则，只放开覆盖视图对逐笔表头高度的锁定');
  assert.ok(det.includes("mini.setSideExpanded?.(sideOpen)") && det.includes("'点击收起' : '点击展开'"),
    '点击明细卡片一级展开，与主图交互一致');
  assert.ok(src('src/workspace/module-catalog.ts')
    .includes("cssKeys: ['historicalIntraday', 'dateNav', 'depthBook', 'tapeCard']"),
    '历史分时模块声明右侧栏依赖的样式段');
  const ob = src('src/algorithms/order-book.ts');
  assert.ok(ob.includes('export function orderBookAt(') && ob.includes('stepOrderBook(book, o)'),
    '挂单簿回放下沉算法层，复用 stepOrderBook 同语义');
  assert.ok(det.includes("import { orderBookAt } from '../algorithms/order-book'")
    && det.includes('orderBookAt(histOrders, time, lastPrice ?? closePrice, 10)')
    && src('src/algorithms/order-book.ts').includes('const cut = hhmm.length;')
    && det.includes('depthBox.setData([snap])') && !det.includes('renderHistDepth('),
    '按该分钟现价撮合，交给主图同款 depth-book 渲染');
  assert.ok(det.includes('CHART_EVENTS.CROSSHAIR_CHANGE') && det.includes('s.histPlayback?.isActive()')
    && det.includes('depthCache'), '鼠标划过盘口随时间点回放；播放中由播放帧驱动；按分钟缓存');
  assert.ok(det.includes('CHART_EVENTS.PINNED_CANDLE_CHANGE') && det.includes('showSideAt(pinTime())')
    && det.includes('tape.setActiveTime?.(t)') && det.includes('if (!t) showSideAt(pinTime());'),
    '单击定位时右侧栏走 hover 同款效果：盘口按分钟回放、逐笔高亮定位并滚动，移出回落到定位');
  assert.ok(det.includes('CHART_EVENTS.DEPTH_UNIT_REQUEST') && det.includes('depthBox.setUnit('),
    '盘口单位切换请求在隔离的 mini 内回写，量 / 额切换可用');
  assert.ok(src('README.md').includes('右侧栏'));
});

test('按现价撮合：盘中不出现交叉盘口（卖 1 > 买 1）', () => {
  const orders = [
    o('b1', '09:30:01', 'B', 10.05, 100),   // 买价高于后续现价：应视为已成交
    o('b2', '09:30:02', 'B', 9.98, 50),
    o('s1', '09:30:03', 'S', 9.97, 60),     // 卖价低于现价：应视为已成交
    o('s2', '09:30:04', 'S', 10.02, 70),
  ];
  const raw = depthAtTime(orders, '09:30');
  assert.ok(raw.asks[0].price < raw.bids[0].price, '未撮合时会交叉（示例委托流只保证收盘簿一致）');
  const book = depthAtTime(orders, '09:30', 10.00);
  assert.equal(book.bids[0].price, 9.98);
  assert.equal(book.asks[0].price, 10.02);
  assert.ok(book.asks[0].price > book.bids[0].price, '撮合后卖 1 > 买 1');
  assert.equal(book.mid, 10.00);
});
