/**
 * 智能撑压（算法单元）：K 线局部极值聚类，识别最显著的 1 个压力位 + 1 个支撑位。
 * 纯函数、无 DOM；K 线专属工具复用同一套画线浮层与面板。
 */
/**
 * 智能撑压：在近 lookback 根 K 线里找局部极值（前后 k 根都不及），把相近价位聚类，
 * 按触及次数取最显著的若干压力位 / 支撑位。纯函数，K 线专属工具复用同一套画线浮层。
 */
export interface SupportResistance {
  resistance: number[];
  support: number[];
}

export interface SupportResistanceOptions {
  lookback?: number;
  /** 每侧保留的位阶数，默认 1 —— 一次点击生成一组（1 压力位 + 1 支撑位） */
  maxLevels?: number;
  k?: number;
  /** 当前价：压力位取其上方、支撑位取其下方；一侧无候选时退化为全局最显著 */
  price?: number;
}

export function findSupportResistance(
  bars: ReadonlyArray<{ high: number; low: number }>,
  opts: SupportResistanceOptions = {},
): SupportResistance {
  const lookback = opts.lookback ?? 60;
  const maxLevels = Math.max(1, opts.maxLevels ?? 1);
  const k = opts.k ?? 2;
  const ref = typeof opts.price === 'number' && Number.isFinite(opts.price) ? opts.price : null;
  const seg = bars.slice(-Math.max(1, lookback));
  if (seg.length < 2 * k + 1) return { resistance: [], support: [] };
  const span = Math.max(...seg.map((b) => b.high)) - Math.min(...seg.map((b) => b.low));
  const tol = Math.max(0.01, span * 0.008);
  const highs: number[] = [], lows: number[] = [];
  for (let i = k; i < seg.length - k; i += 1) {
    const win = seg.slice(i - k, i + k + 1);
    if (win.every((b, j) => j === k || seg[i].high >= b.high)) highs.push(seg[i].high);
    if (win.every((b, j) => j === k || seg[i].low <= b.low)) lows.push(seg[i].low);
  }
  const cluster = (values: number[], side: 'resistance' | 'support'): number[] => {
    const groups: number[][] = [];
    for (const v of [...values].sort((a, b) => a - b)) {
      const g = groups.find((group) => Math.abs(group[group.length - 1] - v) <= tol);
      if (g) g.push(v); else groups.push([v]);
    }
    // 先按触及次数、再按「更贴近当前价」排序：压力位取较低的高点，支撑位取较高的低点
    let ranked = groups
      .map((g) => ({ price: g.reduce((a, b) => a + b, 0) / g.length, count: g.length }))
      .sort((x, y) => y.count - x.count
        || (side === 'resistance' ? x.price - y.price : y.price - x.price));
    if (ref !== null) {
      const inSide = side === 'resistance'
        ? ranked.filter((x) => x.price > ref)
        : ranked.filter((x) => x.price < ref);
      if (inSide.length) ranked = inSide;   // 一侧无极值时不强行造线，退化为全局最显著
    }
    return ranked.slice(0, maxLevels).map((x) => +x.price.toFixed(2));
  };
  return { resistance: cluster(highs, 'resistance'), support: cluster(lows, 'support') };
}
