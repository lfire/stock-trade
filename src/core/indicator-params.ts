// 指标参数自适应：K 线周期越高、可用根数越少，长周期参数越需要收缩，
// 否则季 / 年 / 2 小时等周期下 MA5/MA20 与 MACD(12,26,9) 会全为 null 或因预热不足失真。

/**
 * MA 周期：数据充足的均线保持用户配置不变；只有放不下的长周期（需要 period + 5 根以上）
 * 才压缩到「已保留的最长周期 + 1」到「count - 1」之间依次递增，与原配置下标一一对应。
 * 例：48 根 5 分钟 K、配置 [5, 20, 60] → [5, 20, 47]（MA5 / MA20 原样保留）。
 * 根数过少连 2 都放不下时退化为 [min(2, count)]。
 */
export function adaptiveMAPeriods(periods: Array<number | string>, count: number) {
  const orig = periods.map(Number).filter((p) => Number.isFinite(p) && p > 0);
  if (!orig.length) return [];
  const fits = (p: number): boolean => count >= p + 5;
  if (orig.every(fits)) return orig;
  const hi = Math.max(2, count - 1);
  const keptMax = Math.max(1, ...orig.filter(fits));
  const lo = Math.min(hi, keptMax + 1);
  const over = orig.map((p, i) => (fits(p) ? -1 : i)).filter((i) => i >= 0);
  // 放不下的按原周期大小排序后，在 [lo, hi] 内均匀铺开（保持长短相对顺序）
  const rank = [...over].sort((a, b) => orig[a] - orig[b]);
  const out = orig.slice();
  let prev = keptMax;
  rank.forEach((idx, k) => {
    // 严格递增：不与保留的周期或前一条压缩周期重复
    prev = Math.max(prev + 1, 2, Math.round(lo + ((hi - lo) * (k + 1)) / rank.length));
    out[idx] = prev;
  });
  const valid = out.filter((p) => p <= count);
  return valid.length ? valid : [Math.min(2, Math.max(1, count))];
}

/** MACD 固定默认参数：通达信 / 同花顺 (12,26,9)。不再随 K 线根数自动收缩。 */
export const DEFAULT_MACD_PARAMS = Object.freeze({ fast: 12, slow: 26, signal: 9 });

/** 合并并校验 MACD 配置：均为正整数、slow > fast；非法输入回退默认值（不抛错） */
export function resolveMACDParams(config: { fast?: number; slow?: number; signal?: number } = {}) {
  const merged = { ...DEFAULT_MACD_PARAMS, ...(config || {}) };
  const { fast, slow, signal } = merged;
  const valid = [fast, slow, signal].every((v) => Number.isInteger(v) && v >= 1)
    && slow > fast && signal >= 1;
  return valid ? { fast, slow, signal } : { ...DEFAULT_MACD_PARAMS };
}

/** 解析 '12,26,9' / '12 26 9' 或 {fast,slow,signal}；非法输入回退默认 */
export function parseMACDParams(input: string | { fast?: number; slow?: number; signal?: number } | null | undefined) {
  if (input && typeof input === 'object') return resolveMACDParams(input);
  if (typeof input !== 'string') return resolveMACDParams();
  const nums = input.split(/[\s,;]+/).filter(Boolean).map(Number);
  return nums.length === 3
    ? resolveMACDParams({ fast: nums[0], slow: nums[1], signal: nums[2] })
    : resolveMACDParams();
}

// 已移除 adaptiveMACDParams（MACD 固定默认 12,26,9，不再随根数自适应）；
// 需要部分配置请用 resolveMACDParams({ ...DEFAULT_MACD_PARAMS, ...patch })。

export const maParamsText = (periods: Array<number | string>) => periods.map((p) => `MA${p}`).join('/');
export const macdParamsText = (p: { fast: number; slow: number; signal: number }) => `(${p.fast},${p.slow},${p.signal})`;
