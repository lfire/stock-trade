/**
 * 多日分时（算法单元化收口）：源自 scripts/build-sample-data.mjs 的 buildIntradayMulti(:178-219)。
 * 末日取真实分时（截到 15:00），前几日按当日日 K 的 OHLC 以固定种子确定性拟真生成，
 * 并锚定日 K：09:30 = 开盘、15:00 = 收盘、盘中恰有一分钟触及最高 / 最低（原脚本未锚定，
 * 历史分时与页头开高低收会对不上）。复用 ./rounding 的 r2 与 ./random 的 mulberry32。
 */
import type { Bar, IntradayPoint } from '../types';
import { r2 } from './rounding';
import { mulberry32 } from './random';
import { avgPriceOf } from './vwap';

/** 最近 days 个交易日拼成扁平数组，每点带 tradeDate。 */
export function buildIntradayMulti(
  bars: Bar[], intraday: IntradayPoint[], days = 5,
): IntradayPoint[] {
  const win = bars.slice(-days);
  const times: string[] = [];
  for (let m = 9 * 60 + 30; m <= 11 * 60 + 30; m += 1) {
    times.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  for (let m = 13 * 60; m <= 15 * 60; m += 1) {
    times.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  const out: IntradayPoint[] = [];
  win.forEach((b, dayIdx) => {
    if (dayIdx === win.length - 1) {
      for (const p of intraday) {
        if (p.time <= '15:00') out.push({ ...p, tradeDate: b.tradeDate, source: 'real-intraday' });
      }
      return;
    }
    const rndDay = mulberry32(20261113 + dayIdx);
    let cumVol = 0, cumAmt = 0;
    const range = Math.max(0.01, b.high - b.low);
    // 先生成价格路径，再锚定日 K：首点 = 开盘、末点 = 收盘，盘中最高 / 最低各有一分钟恰好触及，
    // 其余点限制在 [low, high] 内。这样历史分时与该日日 K 的开 / 高 / 低 / 收严格一致。
    const vols: number[] = [];
    const raw = times.map((_, i) => {
      const k = i / (times.length - 1);
      const wave = Math.sin(k * Math.PI * 2.4 + dayIdx) * range * 0.16
        + (rndDay() - 0.5) * range * 0.06;
      vols.push(Math.max(100, Math.round((12000 + rndDay() * 60000) / 100) * 100));
      return b.open + (b.close - b.open) * k + wave;
    });
    const last = raw.length - 1;
    const prices = raw.map((v) => r2(Math.max(b.low, Math.min(b.high, v))));
    prices[0] = r2(b.open);
    prices[last] = r2(b.close);
    // 盘中极值：取内部最高 / 最低的分钟（若首末已是极值则无需再设）
    const inner = (pick: (x: number, y: number) => boolean): number => {
      let at = 1;
      for (let i = 1; i < last; i += 1) if (pick(raw[i], raw[at])) at = i;
      return at;
    };
    if (Math.max(prices[0], prices[last]) < r2(b.high)) prices[inner((x, y) => x > y)] = r2(b.high);
    if (Math.min(prices[0], prices[last]) > r2(b.low)) {
      const lo = inner((x, y) => x < y);
      if (prices[lo] !== r2(b.high)) prices[lo] = r2(b.low);
    }
    times.forEach((t, i) => {
      const price = prices[i];
      const vol = vols[i];
      const amt = r2(price * vol);
      cumVol += vol; cumAmt += amt;
      out.push({
        timestamp: Date.parse(`${b.tradeDate}T${t}:00+08:00`),
        time: t, tradeDate: b.tradeDate,
        source: 'simulated-from-daily-ohlc',   // 历史分钟分时无免费公开源，按当日日 K OHLC 拟真
        price, avgPrice: cumVol > 0 ? r2(avgPriceOf(cumAmt, cumVol)) : price,
        volume: vol, amount: amt,
        cumulativeVolume: cumVol, cumulativeAmount: r2(cumAmt),
        session: t <= '11:30' ? 'morning' : 'afternoon',
      });
    });
  });
  return out;
}
