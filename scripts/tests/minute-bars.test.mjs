// 分钟级 K 线：多日推导、分钟内开高低、昨收 / 换手 / 量比口径，以及页头与副图取值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { buildMinuteBars, avg5DailyVolume, minuteBucketLabel, ALGORITHMS, computeIndicator } from '../../dist/pure.js';
import { deriveDataset } from '../../dist/core/derive-dataset.js';
import { buildBars } from '../../dist/core/bar-aggregator.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const m = JSON.parse(src('src/data/manifest.json'));
const raw = { manifest: m };
for (const [k, f] of Object.entries(m.files)) raw[k] = JSON.parse(src(`src/data/${f}`));
const ds = deriveDataset(raw, { preset: 'full' });

test('合成数据：分钟内开高低取逐笔，无成交时开 = 上一分钟收，label 为桶起始时刻', () => {
  const pt = (time, price, volume) => ({ time, price, volume, amount: price * volume, avgPrice: price,
    cumulativeVolume: 0, cumulativeAmount: 0, timestamp: 0, tradeDate: '2026-01-05' });
  const points = [pt('09:30', 10, 100), pt('09:31', 10.2, 50), pt('09:32', 10.1, 0), pt('13:00', 10.3, 10)];
  const trades = [{ time: '09:25:00', price: 10 }, { time: '09:31:05', price: 10.05 }, { time: '09:31:40', price: 10.4 }];
  const bars = buildMinuteBars(points, 1, { fallbackDate: '2026-01-05', tradesOf: () => trades,
    preCloseOf: () => 9.9, floatShares: 1e4, avg5VolumeOf: () => 240 * 100 });
  assert.deepEqual(bars.map((b) => b.label), ['09:30', '09:31', '09:32', '13:00']);
  assert.equal(bars[0].preClose, 9.9, '当日首根昨收取交易日昨收');
  assert.deepEqual([bars[1].open, bars[1].high, bars[1].low, bars[1].close], [10.05, 10.4, 10.05, 10.2]);
  assert.deepEqual([bars[2].open, bars[2].close], [10.2, 10.1], '无成交：开 = 上一分钟收');
  assert.equal(bars[1].preClose, 10, '其余根昨收 = 上一根收盘');
  assert.ok(Math.abs(bars[1].turnoverRate - 0.5) < 1e-9, '换手 = 量 / 流通股本');
  assert.ok(Math.abs(bars[1].volumeRatio - (150 / 1) / 100) < 1e-9, '量比 = 当日每分钟均量 ÷ 前 5 日每分钟均量');
  assert.equal(minuteBucketLabel('1:2', 30), '14:00');
  assert.equal(minuteBucketLabel('0:3', 30), '11:00');
});

test('真实数据：分钟 K 覆盖最近 5 个交易日，每日 240/size 根，OHLC 合法、与分时 / 日 K 闭合', () => {
  const days = [...new Set(ds.intradayMulti.map((p) => p.tradeDate))];
  assert.equal(days.length, 5);
  for (const [period, size] of [['1m', 1], ['5m', 5], ['15m', 15], ['30m', 30], ['60m', 60], ['120m', 120]]) {
    const bars = buildBars(ds, period);
    assert.equal(bars.length, 5 * (240 / size), `${period} 根数`);
    for (const b of bars) {
      assert.ok(b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close), `${period} ${b.tradeDate} ${b.label} 高低包含开收`);
      assert.ok(b.turnoverRate > 0 || b.volume === 0);
    }
    for (const d of days) {
      const dayBars = bars.filter((b) => b.tradeDate === d);
      const pts = ds.intradayMulti.filter((p) => p.tradeDate === d);
      const daily = ds.bars.find((b) => b.tradeDate === d);
      assert.equal(dayBars.reduce((s, b) => s + b.volume, 0), daily.volume, `${period} ${d} 量与日 K 闭合`);
      assert.equal(dayBars.at(-1).close, pts.at(-1).price, `${period} ${d} 末根收 = 收盘`);
      assert.equal(dayBars[0].open, pts[0].price, `${period} ${d} 首根开 = 开盘集合竞价价`);
      assert.equal(dayBars[0].preClose, ds.manifest.preCloseByDate[d], `${period} ${d} 首根昨收 = 交易日昨收`);
      assert.ok(Math.max(...dayBars.map((b) => b.high)) <= daily.high + 0.5, `${period} ${d} 最高不越出日 K 太多`);
    }
  }
  const one = buildBars(ds, '1m');
  const flat = one.filter((b) => b.open === b.high && b.high === b.low && b.low === b.close).length;
  assert.ok(flat / one.length < 0.05, `1 分钟 K 一字线占比应很低（实际 ${flat}/${one.length}）`);
  const d = days.at(-1);
  assert.ok(Math.abs(avg5DailyVolume(ds.bars, d)
    - ds.bars.filter((b) => b.tradeDate < d).slice(-5).reduce((s, b) => s + b.volume, 0) / 5) < 1e-6);
  const vr = computeIndicator('VOL_RATIO', one, {}).values;
  assert.ok(one.every((b, i) => vr[i].value === b.volumeRatio), '量比副图与页头同源');
  assert.ok(ALGORITHMS['minute-bars']?.pure === true);
});

test('页头 / 时间轴 / 区间统计 / 大单净额：分钟 K 口径', () => {
  const pane = src('src/elements/price-pane.ts');
  assert.ok(pane.includes("minuteK ? `${shown.tradeDate} ${shown.label ?? ''}`.trim()"), '页头时间带交易日');
  assert.ok(pane.includes('ctx!.mode === \'candle\' && !minuteK'), '分钟 K 涨跌停按交易日昨收');
  assert.ok(pane.includes("{ label: '量比'") && pane.includes('minuteK && Number.isFinite(turn) && turn < 0.1 ? 3 : 2'));
  assert.ok(pane.includes('`${bar.tradeDate.slice(5)} ${bar.label ?? \'\'}`.trim()'), '时间轴带日期');
  assert.ok(src('src/elements/range-selection.ts').includes("b.label && b.label.includes(':')"), '区间起止带日期');
  const sub = src('src/core/subplot-indicators.ts');
  assert.ok(sub.includes('按交易日分别用该日逐笔分桶') && sub.includes('return dayTrades(ds, date)'));
  assert.ok(src('src/core/bar-aggregator.ts').includes('dataset.intradayMulti?.length ? dataset.intradayMulti : dataset.intraday'));
  assert.ok(src('README.md').includes('分钟级 K 线'));
});
