// 分钟级 K 线：交互（时间标签 / 逐笔联动 / 双击）契约，及与成交明细等数据源的闭合核验。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { deriveDataset } from '../../dist/core/derive-dataset.js';
import { buildBars } from '../../dist/core/bar-aggregator.js';
import { dayTrades } from '../../dist/core/day-trades.js';
import { buildMinuteBars } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const m = JSON.parse(src('src/data/manifest.json'));
const raw = { manifest: m };
for (const [k, f] of Object.entries(m.files)) raw[k] = JSON.parse(src(`src/data/${f}`));
const ds = deriveDataset(raw, { preset: 'full' });
const days = [...new Set(ds.intradayMulti.map((p) => p.tradeDate))];

/** 逐笔按分时点归属（与 algorithms/minute-bars.dayMinuteOHLC 同口径，排除盘后） */
function tradesByMinute(date) {
  const pts = ds.intradayMulti.filter((p) => p.tradeDate === date);
  const bucket = new Map(pts.map((p) => [p.time.slice(0, 5), { v: 0, a: 0, hi: -Infinity, lo: Infinity }]));
  const sorted = [...(dayTrades(ds, date) || [])].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  let pi = 0;
  for (const t of sorted) {
    if (t.phase === 'afterHours') continue;
    const mm = t.time.slice(0, 5);
    while (pi < pts.length - 1 && pts[pi].time.slice(0, 5) < mm) pi += 1;
    const c = bucket.get(pts[pi].time.slice(0, 5));
    c.v += t.volume; c.a += t.amount;
    c.hi = Math.max(c.hi, t.price); c.lo = Math.min(c.lo, t.price);
  }
  return { pts, bucket };
}

test('5 个交易日 × 6 个分钟周期：量额与分时 / 日 K 闭合，高低包含逐笔', () => {
  assert.equal(days.length, 5);
  for (const [period, size] of [['1m', 1], ['5m', 5], ['15m', 15], ['30m', 30], ['60m', 60], ['120m', 120]]) {
    const bars = buildBars(ds, period);
    assert.equal(bars.length, 5 * (240 / size), `${period} 根数`);
    for (const d of days) {
      const dayBars = bars.filter((b) => b.tradeDate === d);
      const daily = ds.bars.find((b) => b.tradeDate === d);
      const { pts, bucket } = tradesByMinute(d);
      assert.equal(dayBars.reduce((s, b) => s + b.volume, 0), daily.volume, `${period} ${d} 量与日 K 闭合`);
      assert.ok(Math.abs(dayBars.reduce((s, b) => s + b.amount, 0) - daily.amount) < Math.max(1, daily.amount * 1e-9),
        `${period} ${d} 额与日 K 闭合`);
      assert.equal(dayBars.at(-1).close, pts.at(-1).price, `${period} ${d} 末根收 = 收盘`);
      pts.forEach((p) => {
        const c = bucket.get(p.time.slice(0, 5));
        assert.ok(Math.abs(c.v - p.volume) <= 1, `${d} ${p.time} 分时量 = 逐笔分钟汇总`);
        assert.ok(Math.abs(c.a - p.amount) <= Math.max(1, p.amount * 1e-6), `${d} ${p.time} 分时额 = 逐笔分钟汇总`);
      });
      if (period === '1m') dayBars.forEach((b) => {
        const c = bucket.get(b.label);
        if (c.hi !== -Infinity) assert.ok(b.high + 1e-6 >= c.hi && b.low - 1e-6 <= c.lo, `${d} ${b.label} 高低包含逐笔`);
      });
    }
  }
});

test('盘后成交口径：afterHours 只出现在成交明细，不进入分钟 K 量额与开高低', () => {
  const d = days.at(-1);
  const trades = dayTrades(ds, d);
  const after = trades.filter((t) => t.phase === 'afterHours');
  assert.ok(after.length > 0, '当日逐笔含盘后成交');
  assert.ok(after.every((t) => t.time > '15:00'), '盘后成交时间晚于 15:00');
  const { pts, bucket } = tradesByMinute(d);
  const last = pts.at(-1), c = bucket.get(last.time.slice(0, 5));
  const bar = buildBars(ds, '5m').filter((b) => b.tradeDate === d).at(-1);
  assert.equal(c.v, last.volume, '15:00 逐笔（不含盘后）与分时末点一致');
  // 14:55 桶含 15:00 收盘竞价分时点（intradayBucket 把收盘点 clamp 到时段最后一根）
  const tail = pts.filter((p) => p.time.slice(0, 5) >= '14:55');
  assert.equal(bar.volume, tail.reduce((s, p) => s + p.volume, 0), '末根量不含盘后');
  // 合成数据：盘后逐笔的高价不得污染分钟 K 的 high
  const pt = (time, price, volume) => ({ time, price, volume, amount: price * volume, avgPrice: price,
    cumulativeVolume: 0, cumulativeAmount: 0, timestamp: 0, tradeDate: '2026-01-05' });
  const out = buildMinuteBars([pt('09:30', 10, 100), pt('09:31', 10.2, 50)], 1, {
    fallbackDate: '2026-01-05',
    tradesOf: () => [{ time: '09:31:05', price: 10.05 }, { time: '09:31:40', price: 10.4 },
      { time: '15:28:00', price: 999, phase: 'afterHours' }],
  });
  assert.equal(out[1].high, 10.4, '盘后极端价不计入分钟 K 最高');
  assert.equal(out[1].low, 10.05);
});

test('区间统计与成交明细同源：5 根 5m K 的量额 = 覆盖分钟内逐笔汇总', () => {
  const d = days.at(-1);
  const labels = ['14:35', '14:40', '14:45', '14:50', '14:55'];
  const sel = buildBars(ds, '5m').filter((b) => b.tradeDate === d && labels.includes(b.label));
  assert.equal(sel.length, 5);
  const kv = sel.reduce((s, b) => s + b.volume, 0), ka = sel.reduce((s, b) => s + b.amount, 0);
  // 14:55 桶覆盖到 15:00 收盘竞价；逐笔按分钟汇总（不含盘后）
  const { bucket } = tradesByMinute(d);
  const mins = [];
  for (let mm = 35; mm < 60; mm += 1) mins.push(`14:${String(mm).padStart(2, '0')}`);
  mins.push('15:00');
  let tv = 0, ta = 0;
  for (const k of mins) { const c = bucket.get(k); tv += c.v; ta += c.a; }
  assert.equal(tv, kv, '区间成交量 = 逐笔汇总');
  assert.ok(Math.abs(ta - ka) < 1, '区间成交额 = 逐笔汇总');
});

test('交互契约：十字线时间标签带时刻、逐笔按交易日联动、双击打开对应交易日历史分时', () => {
  const cc = src('src/core/chart-context.ts');
  const tape = src('src/elements/trade-tape.ts');
  const sc = src('src/elements/stock-chart.ts');
  const pane = src('src/elements/price-pane.ts');
  const rs = src('src/elements/range-selection.ts');
  const mb = src('src/algorithms/minute-bars.ts');
  assert.ok(cc.includes('minuteK ? 96 : 84') && cc.includes('${bar.tradeDate.slice(5)} ${bar.label ?? \'\'}'),
    '分钟 K 十字线时间标签细化到 MM-DD HH:MM 并加宽，日 K 仍显示完整日期');
  assert.ok(cc.includes('activeTime, follow: !!activeTime && minuteK')
    && cc.includes('bar.tradeDate === this.dataset?.manifest?.tradeDate'),
    '仅当日分钟 K 传桶起始时刻给逐笔明细，跨交易日 / 日 K 传空');
  assert.ok(tape.includes('d?.activeTime ?? d?.item?.time') && tape.includes('d?.follow && !this._windowMode')
    && tape.includes('this.scrollToTime(time)'), '逐笔明细按规范化时间高亮并滚动，未提供的场景回落 item.time');
  assert.ok(sc.includes("const minuteK = periodMeta(ctx.period)?.kind === 'minute'")
    && sc.includes("if (!minuteK && ctx.period !== '1d') return"),
    '双击分钟 K 按 bar.tradeDate 打开历史分时，周 / 月 / 季 / 年 K 不响应');
  assert.ok(pane.includes('${shown.tradeDate} ${shown.label ?? \'\'}') && pane.includes('${bar.tradeDate.slice(5)} ${bar.label ?? \'\'}')
    && rs.includes("b.label && b.label.includes(':')"), '页头 / x 轴刻度 / 区间起止均带交易日与时刻');
  assert.ok(mb.includes("if (t.phase === 'afterHours') continue"));
  assert.ok(src('README.md').includes('十字线时间标签'));
});
