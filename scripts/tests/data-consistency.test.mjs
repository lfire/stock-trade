// 数据合理性：页头报价 = 收盘 − 昨收；分时 / 逐笔与日 K 闭合；逐笔价格不越过当日高低；复权数据下筹码峰值不贴边。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { deriveDataset } from '../../dist/core/derive-dataset.js';
import { deriveHistoricalDayView, buildChipDistribution } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const rd = (f) => JSON.parse(readFileSync(join(root, 'src/data', f), 'utf8'));
const manifest = rd('manifest.json');
const raw = { manifest };
for (const [k, f] of Object.entries(manifest.files)) raw[k] = rd(f);
const d = deriveDataset(raw, { preset: 'full' });
const bars = d.bars;
const near = (a, b, tol = 0.011) => Math.abs(a - b) <= tol;

test('日 K：高低包住开收，昨收 = 前一根收盘，涨跌额 = 收 − 昨收', () => {
  bars.forEach((b, i) => {
    assert.ok(b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close), b.tradeDate);
    if (i > 0) assert.ok(near(b.preClose, bars[i - 1].close), `${b.tradeDate} 昨收`);
    assert.ok(near(b.change, b.close - b.preClose), `${b.tradeDate} 涨跌额`);
  });
  const last = bars.at(-1);
  assert.ok(near(manifest.preClose, bars.at(-2).close));
  assert.ok(near(last.close - manifest.preClose, last.change), '页头涨跌额相对昨收，不是相对开盘');
});

test('当日：分时末价 = 收盘，分时量 = 日 K 量（不含盘后），均价 = 累计额 / 累计量', () => {
  const last = bars.at(-1);
  const pts = d.intraday.filter((p) => p.time <= '15:00');
  assert.ok(near(pts.at(-1).price, last.close));
  assert.equal(pts.reduce((a, p) => a + p.volume, 0), last.volume);
  let cv = 0, ca = 0;
  for (const p of pts) { cv += p.volume; ca += p.amount; assert.ok(near(p.avgPrice, ca / cv), p.time); }
  // 逐笔 = 分时（含 15:00 后盘后固定价段）
  const after = d.intraday.filter((p) => p.time > '15:00').reduce((a, p) => a + p.volume, 0);
  assert.equal(d.trades.reduce((a, t) => a + t.volume, 0), last.volume + after);
});

test('逐笔价格不越过当日最高 / 最低（当日与 4 个历史交易日）', () => {
  for (const date of Object.keys(d.historicalIntraday)) {
    const bar = bars.find((b) => b.tradeDate === date);
    const trades = date === manifest.tradeDate ? d.trades
      : deriveHistoricalDayView(d.historicalIntraday[date], bars, manifest).trades;
    const out = trades.filter((t) => t.price > bar.high + 1e-9 || t.price < bar.low - 1e-9);
    assert.deepEqual(out.map((t) => `${t.time}@${t.price}`), [], `${date} [${bar.low}, ${bar.high}]`);
  }
});

test('历史交易日：昨收链、开 / 收锚定日 K、量额闭合', () => {
  for (const [date, s] of Object.entries(d.historicalIntraday)) {
    const i = bars.findIndex((b) => b.tradeDate === date);
    const bar = bars[i];
    const pts = s.points.filter((p) => p.time <= '15:00');
    assert.ok(near(s.preClose, bars[i - 1].close), `${date} 昨收`);
    assert.equal(pts.reduce((a, p) => a + p.volume, 0), bar.volume, `${date} 量`);
    if (date !== manifest.tradeDate) {
      assert.ok(near(pts[0].price, bar.open) && near(pts.at(-1).price, bar.close), `${date} 开收`);
    }
  }
});

test('复权日 K：成交额 / 成交量落在高低之外时，筹码峰值取四价均价而不贴最高价', () => {
  const old = bars.filter((b) => b.amount / b.volume > b.high + 0.02);
  assert.ok(old.length > 100, '示例为前复权数据，除权前的 K 线均价在区间外');
  const peakOf = (b) => {
    const c = buildChipDistribution([b], { lookback: 1 });
    const r = c.currentHistogram.ratios;
    return c.priceGrid[r.indexOf(Math.max(...r))];
  };
  const step = (b) => (b.high - b.low) / 10;
  for (const b of old.slice(-5)) {
    const ohlc4 = (b.open + b.close + b.high + b.low) / 4;
    const peak = peakOf(b);
    assert.ok(Math.abs(peak - ohlc4) <= step(b) + 3, `${b.tradeDate} 峰值 ${peak} 应在四价均价 ${ohlc4.toFixed(2)} 附近（最高 ${b.high}）`);
    assert.ok(b.high - peak > step(b), `${b.tradeDate} 峰值不应贴最高价`);
  }
  // 均价在区间内的 K 线仍以成交均价为峰值
  const cur = bars.at(-1);
  const vw = cur.amount / cur.volume;
  assert.ok(Math.abs(peakOf(cur) - vw) <= step(cur) + 3, `当日峰值应在成交均价 ${vw.toFixed(2)} 附近`);
});

test('涨跌停四态：与价格矛盾的声明被忽略并告警，相符的声明照常生效；不复权数据自动判定', async () => {
  const { limitStateMatches, validateDatasetInput } = await import('../../dist/pure.js');
  const b = (o, h, l, c, pre) => ({ tradeDate: 'x', open: o, high: h, low: l, close: c, preClose: pre });
  assert.ok(limitStateMatches(b(100, 110, 100, 110, 100), 'limitUp', 0.1));
  assert.ok(limitStateMatches(b(100, 110, 100, 105, 100), 'limitUpBroken', 0.1));
  assert.ok(limitStateMatches(b(100, 100, 90, 90, 100), 'limitDown', 0.1));
  assert.ok(limitStateMatches(b(100, 100, 90, 95, 100), 'limitDownBroken', 0.1));
  // 截图问题：2026-08-21 收 −1.45%、最高 = 昨收，却被标成涨停炸板
  const wrong = { '2026-06-26': 'limitUp', '2026-07-24': 'limitDown', '2026-08-21': 'limitUpBroken', '2026-09-18': 'limitDownBroken' };
  for (const [date, state] of Object.entries(wrong)) {
    assert.ok(!limitStateMatches(bars.find((x) => x.tradeDate === date), state, 0.1), `${date} 不应符合 ${state}`);
  }
  const demoPatterns = Object.entries(wrong).map(([tradeDate, state]) => ({ tradeDate, state }));
  const d2 = deriveDataset({ ...raw, manifest: { ...manifest, demoPatterns } }, { preset: 'full' });
  assert.equal(d2.bars.filter((x) => x.limitState).length, 0, '矛盾声明一律不叠加');
  const rep = validateDatasetInput({ ...raw, manifest: { ...manifest, demoPatterns } });
  assert.equal(rep.warnings.filter((w) => w.code === 'DEMO_PATTERN_MISMATCH').length, 4);
  // 相符的声明：构造一根真实涨停 K 线
  const fake = bars.map((x) => ({ ...x }));
  const k = fake.length - 3;
  const pre = fake[k].preClose;
  Object.assign(fake[k], { close: +(pre * 1.1).toFixed(2), high: +(pre * 1.1).toFixed(2) });
  const d3 = deriveDataset({ ...raw, bars: fake, manifest: { ...manifest, demoPatterns: [{ tradeDate: fake[k].tradeDate, state: 'limitUp' }] } }, { preset: 'full' });
  assert.equal(d3.bars.find((x) => x.tradeDate === fake[k].tradeDate).limitState, 'limitUp');
  // 不复权：按价格自动判定
  const d4 = deriveDataset({ ...raw, bars: fake, manifest: { ...manifest, adjust: 'none', demoPatterns: [] } }, { preset: 'full' });
  assert.equal(d4.bars.find((x) => x.tradeDate === fake[k].tradeDate).limitState, 'limitUp');
});
