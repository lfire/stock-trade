// 分钟内回放（历史分时播放每 3 秒一帧）：分桶、末笔锚定、量额单调、与分时点逐字段一致。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createIntradayReplay, REPLAY_STEPS_PER_MINUTE, ALGORITHMS } from '../../dist/pure.js';
import { deriveDataset } from '../../dist/core/derive-dataset.js';
import { deriveHistoricalDayView } from '../../dist/algorithms/historical-intraday.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pt = (time, price, volume, cumVol, cumAmt) => ({
  time, price, avgPrice: cumAmt / cumVol, volume, amount: volume * price,
  cumulativeVolume: cumVol, cumulativeAmount: cumAmt,
});
const tk = (time, price, volume) => ({ time, price, volume, amount: price * volume });

test('每分钟 20 帧、快照秒 03…57,59、末笔锚定分钟收盘', () => {
  assert.equal(REPLAY_STEPS_PER_MINUTE, 20);
  const points = [pt('09:30', 10, 100, 100, 1000), pt('09:31', 10.2, 300, 400, 1000 + 3060)];
  const trades = [tk('09:25:00', 10, 100), tk('09:31:10', 10.1, 100), tk('09:31:40', 10.3, 200)];
  const r = createIntradayReplay(points, trades);
  assert.equal(r.timeOf(1, 1), '09:31:03');
  assert.equal(r.timeOf(1, 19), '09:31:57');
  assert.equal(r.timeOf(1, 20), '09:31:59');
  assert.equal(r.snapshot(0, 1).volume, 100, '首个点含集合竞价成交');
  const s3 = r.snapshot(1, 3);   // 09:31:09：尚无成交
  assert.equal(s3.price, 10); assert.equal(s3.volume, 0);
  const s4 = r.snapshot(1, 4);   // 09:31:12
  assert.equal(s4.price, 10.1); assert.equal(s4.volume, 100);
  const s14 = r.snapshot(1, 14); // 09:31:42：末笔锚定为分钟收盘 10.2（不是逐笔 10.3）
  assert.equal(s14.price, 10.2); assert.equal(s14.volume, 300);
  assert.deepEqual(r.snapshot(1, 20), points[1], '第 20 帧即分时点本身');
  const close = createIntradayReplay([pt('14:59', 10, 1, 1, 10), pt('15:00', 10, 1, 2, 20)], []);
  assert.equal(close.timeOf(1, 7), '15:00:00', '收盘竞价分钟不出现 15:00:xx 秒');
  const noon = createIntradayReplay([pt('11:29', 10, 1, 1, 10), pt('11:30', 10, 1, 2, 20)], []);
  assert.equal(noon.timeOf(1, 11), '11:30:00', '上午收盘分钟不出现 11:30:xx 秒');
});

test('真实数据：5 个交易日每分钟第 20 帧与分时点逐字段一致、量额单调', () => {
  const m = JSON.parse(readFileSync(join(root, 'src/data/manifest.json'), 'utf8'));
  const raw = { manifest: m };
  for (const [k, f] of Object.entries(m.files)) raw[k] = JSON.parse(readFileSync(join(root, 'src/data', f), 'utf8'));
  const d = deriveDataset(raw, { preset: 'full' });
  for (const day of Object.keys(d.historicalIntraday)) {
    const s = d.historicalIntraday[day];
    const v = deriveHistoricalDayView(s, d.bars, d.manifest);
    const r = createIntradayReplay(s.points, v.trades);
    s.points.forEach((p, i) => {
      let prev = -1;
      for (let k = 1; k <= 20; k += 1) {
        const q = r.snapshot(i, k);
        assert.ok(q.volume >= prev - 1e-9, `${day} ${p.time} 第 ${k} 帧量回退`);
        assert.ok(q.avgPrice > 0);
        prev = q.volume;
      }
      const e = r.snapshot(i, 20);
      assert.equal(e.price, p.price); assert.equal(e.volume, p.volume); assert.equal(e.avgPrice, p.avgPrice);
    });
  }
  assert.ok(ALGORITHMS['intraday-replay']?.pure === true);
});
