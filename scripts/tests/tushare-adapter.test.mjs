// Tushare Pro 接口字段 → 工程 ChartDataset 的对齐：单位、代码、日期、复权、涨跌停、筹码。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTushareTable, toIsoDate, splitTsCode, handsToShares, thousandYuanToYuan,
  tenThousandSharesToShares, marketTimeToUtcMs, applyAdjustFactors, buildDatasetFromTushare,
} from '../../dist/adapters/tushare.js';
import { limitPricesFor, ALGORITHMS } from '../../dist/pure.js';

const table = (fields, items) => ({ fields, items });

test('工具层：HTTP fields/items、日期代码与单位换算', () => {
  const rows = parseTushareTable(table(['ts_code', 'trade_date', 'vol'], [['000001.SZ', '20250218', 100]]));
  assert.deepEqual(rows[0], { ts_code: '000001.SZ', trade_date: '20250218', vol: 100 });
  assert.deepEqual(parseTushareTable([{ a: 1 }]), [{ a: 1 }]);
  assert.equal(toIsoDate('20250218'), '2025-02-18');
  assert.equal(toIsoDate('2025-2-8'), '2025-02-08');
  assert.deepEqual(splitTsCode('600000.SH'), { symbol: '600000', exchange: 'SSE' });
  assert.deepEqual(splitTsCode('000001.SZ'), { symbol: '000001', exchange: 'SZSE' });
  assert.equal(handsToShares(1234), 123400);          // daily.vol 手 → 股
  assert.equal(thousandYuanToYuan(5678), 5678000);     // daily.amount 千元 → 元
  assert.equal(tenThousandSharesToShares(12.5), 125000); // daily_basic.float_share 万股 → 股
  assert.equal(marketTimeToUtcMs('2025-02-18', '09:30'), Date.parse('2025-02-18T09:30:00+08:00'));
  assert.equal(ALGORITHMS['tushare-adapter']?.pure, true);
});

test('日线 + 指标 + 涨跌停：单位、官方价、四态与复权', () => {
  const ds = buildDatasetFromTushare({
    stock_basic: [{ ts_code: '000001.SZ', symbol: '000001', name: '平安银行' }],
    daily: [
      { ts_code: '000001.SZ', trade_date: '20250217', open: 10, high: 10.8, low: 9.9, close: 10.5, pre_close: 10, change: 0.5, pct_chg: 5, vol: 1000, amount: 10500 },
      { ts_code: '000001.SZ', trade_date: '20250218', open: 10.5, high: 11.55, low: 10.4, close: 11.55, pre_close: 10.5, change: 1.05, pct_chg: 10, vol: 1234, amount: 5678 },
    ],
    daily_basic: [
      { trade_date: '20250217', turnover_rate: 1.1, float_share: 100000, volume_ratio: 1.2 },
      { trade_date: '20250218', turnover_rate: 1.23, float_share: 100000, volume_ratio: 1.5 },
    ],
    stk_limit: [
      { trade_date: '20250217', up_limit: 11, down_limit: 9 },
      { trade_date: '20250218', up_limit: 11.55, down_limit: 9.45 },
    ],
    adj_factor: [
      { trade_date: '20250217', adj_factor: 1 },
      { trade_date: '20250218', adj_factor: 2 },
    ],
  }, { adjust: 'none' });
  const b = ds.bars[1];
  assert.equal(b.tradeDate, '2025-02-18');
  assert.equal(b.volume, 123400);
  assert.equal(b.amount, 5678000);
  assert.equal(b.turnoverRate, 1.23);
  assert.equal(b.limitState, 'limitUp');
  assert.equal(ds.manifest.symbol, '000001');
  assert.equal(ds.manifest.tsCode, '000001.SZ');
  assert.equal(ds.manifest.floatShares, 1_000_000_000);
  assert.deepEqual(ds.manifest.limitPricesByDate['2025-02-18'], { up: 11.55, down: 9.45 });
  assert.deepEqual(limitPricesFor(10.5, '000001', '平安银行', undefined, { up: 11.55, down: 9.45 }), { up: 11.55, down: 9.45 });
  // 复权：qfq 价格按因子 / 最新因子缩放，成交量不变
  const qfq = applyAdjustFactors(ds.bars, new Map([['2025-02-17', 1], ['2025-02-18', 2]]), 'qfq');
  assert.equal(qfq[0].close, 5.25);
  assert.equal(qfq[1].close, 11.55);
  assert.equal(qfq[1].volume, 123400);
});

test('分钟 / 筹码 / 盘口：分时累计、口径映射与缺数据降级', () => {
  const ds = buildDatasetFromTushare({
    stock_basic: [{ ts_code: '600000.SH', name: '浦发银行' }],
    daily: [{ trade_date: '20250218', open: 7, high: 7.1, low: 6.9, close: 7.05, pre_close: 7, vol: 1000, amount: 7000 }],
    stk_mins: [
      { trade_time: '2025-02-18 09:30:00', open: 7, close: 7, high: 7, low: 7, vol: 100, amount: 700 },
      { trade_time: '2025-02-18 09:31:00', open: 7, close: 7.05, high: 7.05, low: 7, vol: 200, amount: 1410 },
    ],
    cyq_perf: [{ trade_date: '20250218', cost_5pct: 6.5, cost_15pct: 6.8, cost_50pct: 7, cost_85pct: 7.4, cost_95pct: 7.8, weight_avg: 7.1, winner_rate: 62.5 }],
    cyq_chips: [
      { trade_date: '20250218', price: 6.5, percent: 40 },
      { trade_date: '20250218', price: 7.8, percent: 60 },
    ],
    realtime_quote: [{ date: '20250218', time: '09:31:00', b1_p: 7.04, b1_v: 10, a1_p: 7.06, a1_v: 20 }],
  });
  assert.equal(ds.intraday.length, 2);
  assert.equal(ds.intraday[1].cumulativeVolume, 300);
  assert.equal(ds.intraday[1].avgPrice, 7.03);
  assert.equal(ds.intraday[1].session, 'morning');
  assert.equal(ds.historicalIntraday['2025-02-18'].preClose, 7);
  const chips = ds.chips;
  assert.equal(chips.current.profitRatio, 0.625);   // winner_rate(%) → 0–1
  assert.equal(chips.current.avgCost, 7);            // cost_50pct
  assert.deepEqual(chips.priceGrid, [6.5, 7.8]);
  assert.deepEqual(chips.currentHistogram.ratios, [0.4, 0.6]);
  const depth = ds.depth[0];
  assert.equal(depth.bids[0].volume, 1000);          // b1_v 手 → 股
  assert.equal(depth.asks[0].price, 7.06);
  // Tushare 无等价的竞价过程 / 逐笔 / 委托流 / 十档全景：留空交给缺数据降级
  for (const key of ['auction', 'trades', 'orders', 'depthFull', 'depthScenarios']) {
    assert.equal(ds[key], undefined, `${key} 不应伪造`);
  }
});
