/**
 * 分钟内回放（历史分时播放用，纯函数、SSR 安全）：把每个分时点细分为 N 个快照
 * （默认 20 个 = 每 3 秒一帧，对应 Level-1 行情 3 秒快照节奏），按逐笔成交生成该时刻的
 * 「最新价 / 分钟内累计量额 / 均价」，让播放时当前分钟的价格线与量柱逐帧推进。
 *
 * 口径：
 * - 逐笔归属：每笔成交归入「分钟 ≥ 成交分钟」的第一个分时点（首个点含开盘集合竞价成交）；
 * - 最新价：截至快照秒的最后一笔成交价；该分钟的最后一笔成交价锚定为分时收盘价
 *   （分钟收盘价即最后一笔成交价），保证第 N 帧与分时数据逐字段一致、不出现末帧跳变；
 *   尚无成交时沿用上一分钟收盘价；
 * - 量额：分钟内截至快照秒的成交累计；第 N 帧等于该分时点的 volume / amount；
 * - 均价：(上一分钟累计额 + 分钟内累计额) / (上一分钟累计量 + 分钟内累计量)。
 */
import type { IntradayPoint, TradeTick } from '../types';

export const REPLAY_STEPS_PER_MINUTE = 20;

export interface IntradayReplay {
  readonly steps: number;
  /** 第 step 帧（1..steps）对应的快照秒（03, 06 … 57, 59） */
  secondOf(step: number): number;
  /** 'HH:MM:SS' */
  timeOf(index: number, step: number): string;
  /** 第 index 个分时点、第 step 帧的快照；step ≥ steps 时返回该分时点本身 */
  snapshot(index: number, step: number): IntradayPoint | null;
}

type Tick = Pick<TradeTick, 'time' | 'price' | 'volume' | 'amount'>;

export function createIntradayReplay(
  points: readonly IntradayPoint[], trades: readonly Tick[], steps = REPLAY_STEPS_PER_MINUTE,
): IntradayReplay {
  const n = Math.max(1, Math.floor(steps));
  // 逐笔按分时点分桶：归入「分钟 ≥ 成交分钟」的第一个点
  const buckets: Tick[][] = points.map(() => []);
  let pi = 0;
  for (const t of [...trades].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))) {
    const m = (t.time || '').slice(0, 5);
    while (pi < points.length - 1 && points[pi].time.slice(0, 5) < m) pi += 1;
    if (points[pi] && points[pi].time.slice(0, 5) >= m) buckets[pi].push(t);
  }
  const pad = (v: number): string => String(v).padStart(2, '0');
  const secondOf = (step: number): number => Math.min(59, Math.max(1, Math.floor(step)) * (60 / n));

  return {
    steps: n,
    secondOf,
    timeOf(index: number, step: number): string {
      const p = points[index];
      if (!p) return '';
      // 11:30 为上午收盘、15:00 为收盘集合竞价撮合时刻，其后不存在 11:30:03 / 15:00:03 之类的秒
      const hm = p.time.slice(0, 5);
      if (hm === '11:30' || hm >= '15:00') return `${hm}:00`;
      return `${p.time.slice(0, 5)}:${pad(Math.round(secondOf(step)))}`;
    },
    snapshot(index: number, step: number): IntradayPoint | null {
      const p = points[index];
      if (!p) return null;
      if (step >= n) return p;
      const minute = p.time.slice(0, 5);
      const cutoff = `${minute}:${pad(Math.round(secondOf(step)))}`;
      const prev = index > 0 ? points[index - 1] : null;
      const list = buckets[index];
      let vol = 0, amt = 0, last: number | null = null;
      for (let i = 0; i < list.length; i += 1) {
        const t = list[i];
        if (t.time > cutoff) break;
        vol += t.volume || 0;
        amt += t.amount || 0;
        last = i === list.length - 1 ? p.price : t.price;   // 末笔锚定分钟收盘
      }
      const price = last ?? prev?.price ?? p.price;
      const baseVol = prev?.cumulativeVolume ?? 0;
      const baseAmt = (prev as (IntradayPoint & { cumulativeAmount?: number }) | null)?.cumulativeAmount
        ?? (prev ? prev.avgPrice * baseVol : 0);
      const cumVol = baseVol + vol;
      const avgPrice = cumVol > 0 ? (baseAmt + amt) / cumVol : (prev?.avgPrice ?? p.avgPrice);
      return {
        ...p, time: cutoff, price, avgPrice, volume: vol, amount: amt,
        cumulativeVolume: cumVol,
        ...('cumulativeAmount' in p ? { cumulativeAmount: baseAmt + amt } : {}),
      } as IntradayPoint;
    },
  };
}
