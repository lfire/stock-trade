// 缺数据时功能入口一并隐藏 / 交互关闭；筹码空快照不再抛错。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { dataAvailability, INDICATOR_DATA_GATE } from '../../dist/pure.js';
import { chipSnapshotAt } from '../../dist/elements/chip-pane.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const full = {
  trades: [{}], depth: [{ bids: [{ price: 1, volume: 1 }], asks: [] }], orders: [{}],
  depthFull: { bids: [], asks: [] }, depthScenarios: { limitUp: {} }, auction: [{}],
  chips: { current: {}, currentHistogram: { ratios: [] }, histograms: [], stats: [], priceGrid: [1, 2] },
  historicalIntraday: { '2026-11-12': { points: [{}] } }, intradayMulti: [{}],
  bars: [{}], intraday: [{}],
};

test('全局可用性：11 个数据域按实际内容判定', () => {
  const a = dataAvailability(full);
  for (const k of ['trades', 'depth', 'orders', 'depthFull', 'depthScenarios', 'auction', 'chips',
    'historicalIntraday', 'intradayMulti', 'bars', 'intraday']) assert.equal(a[k], true, k);
  const empty = dataAvailability({ trades: [], depth: [], orders: [], auction: [], chips: [],
    historicalIntraday: {}, intradayMulti: [] });
  for (const k of Object.keys(a)) assert.equal(empty[k], false, k);
  assert.equal(dataAvailability({ historicalIntraday: { d: { points: [] } } }).historicalIntraday, false,
    '索引里有日期但无分钟点也视为缺数据');
  assert.equal(dataAvailability(null).trades, false);
  assert.equal(chipSnapshotAt({ dataset: { chips: [] }, getBars: () => [] }), null,
    '空数组占位不返回半成品筹码快照');
});

test('源码契约：工具栏 / 页签 / 副图指标 / 历史分时按钮按可用性隐藏', () => {
  const ctl = src('src/workspace/controls.ts');
  const det = src('src/workspace/detail.ts');
  const sc = src('src/elements/stock-chart.ts');
  const chip = src('src/elements/chip-pane.ts');
  assert.ok(ctl.includes('dataAvailability(ctx.data())')
    && ctl.includes("!avail.auction") && ctl.includes("&& avail.chips")
    && ctl.includes('bo.hidden = !(avail.trades && avail.historicalIntraday)')
    && ctl.includes('histBtn.hidden = !avail.historicalIntraday')
    && ctl.includes('lbl.hidden = !hasMulti'), '工具栏入口按数据隐藏');
  assert.ok(det.includes('b.hidden = (!!owner && !moduleOn(ctx, owner)) || empty')
    && det.includes('histAvailability = {')
    && det.includes("aBtn.hidden = !!ha && !ha.auction")
    && det.includes("tBtn.hidden = !!ha && !ha.trades"),
    '覆盖页签与历史分时按钮按数据隐藏');
  assert.ok(sc.includes('INDICATOR_DATA_GATE') && sc.includes('（暂无数据）')
    && sc.includes('const gates = Object.entries(INDICATOR_DATA_GATE)'), '缺数据的副图指标选项禁用');
  assert.deepEqual({ ...INDICATOR_DATA_GATE }, { BIGNET: 'orders', BUYSELL: 'orders', FUNDGAME: 'trades', VOLCMP: 'intradayMulti' });
  assert.ok(chip.includes('hasChipData') && chip.includes('if (!hasChipData(chips)) return null')
    && sc.includes("this.statsEl.innerHTML = ''"), '筹码空快照守卫与统计面板清空');
  assert.ok(src('src/types.ts').includes('chipsHidden?: boolean')
    && src('src/architecture/main-canvas-layout.ts').includes('!hints.chipsHidden')
    && sc.includes("chipsHidden: this.ctx?.mode === 'candle'"), 'K 线缺筹码时右列不占位、主图占满');
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes('trades = assignTradeOrderNos(ds.trades ?? [])') && bo.includes('deriveHistoricalDayView(series')
    && det.includes('if (boBtn) boBtn.hidden = !!ha && !ha.trades;')
    && ctl.includes('bo.hidden = !(avail.trades && avail.historicalIntraday)')
    && det.includes('!(avail.trades && avail.historicalIntraday)'),
    '大单透视只依赖逐笔与历史分时索引；入口严格与判定，历史分时入口不再误判委托流');
  assert.ok(det.includes('historicalDates(ctx).length <= 1')
    && src('src/workspace/template.ts').includes('.hist-date-nav[hidden]'),
    '单交易日时日期控件按实时日期数隐藏，CSS 显式支持 [hidden]');
  assert.ok(src('src/pure.ts').includes("from './core/data-availability'")
    && src('README.md').includes('缺数据的功能入口'));
});

test('竞价 phase：开关按盘前节点判定，无尾盘节点时尾盘区块不渲染', () => {
  const mcl = src('src/architecture/main-canvas-layout.ts');
  const da = src('src/core/data-availability.ts');
  const det = src('src/workspace/detail.ts');
  assert.equal(dataAvailability({ auction: [{ phase: 'open' }] }).auction, true);
  assert.equal(dataAvailability({ auction: [{ phase: 'close' }] }).auction, false,
    '只有尾盘数据时竞价开关应隐藏');
  assert.equal(dataAvailability({ auction: [] }).auction, false);
  assert.equal(dataAvailability({ auction: [{}] }).auction, true, '简化数据未标注 phase 视为有效');
  assert.equal(full.auction && dataAvailability(full).auction, true);
  assert.ok(mcl.includes('openAuctionCount > 0') && mcl.includes('closeAuctionCount > 0')
    && mcl.includes('showClosing'), '竞价列与尾盘区块分别按 open / close 节点判定');
  assert.ok(mcl.includes('AUCTION_TIME_RATIO = 2 / 3')
    && mcl.includes('netW / (fullCount + auctionUnits)') && mcl.includes('const fullCount = seriesCount > 0 ? seriesCount : 1;')
    && src('src/core/chart-context.ts').includes('this.applyLayout?.()')
    && src('README.md').includes('竞价时间尺固定对标'),
    '竞价时间尺按固定 2:3 对标主图时间轴，缩放视口 / 宽度时按每格宽度一起缩放');
  assert.ok(da.includes("p.phase !== 'close'") && det.includes("some((p) => p.phase !== 'close')"),
    '主图与历史分时的竞价开关同源按盘前节点判定');
  assert.ok(src('README.md').includes('尾盘竞价区块') && src('docs/07-数据缺失场景与界面表现.md').includes('| A1 |'));
});
