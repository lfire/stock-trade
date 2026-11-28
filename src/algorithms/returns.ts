/**
 * 涨跌幅 / 变化类统一公式（算法单元化收口）：Δ / base × 100。
 * 核心关系逐字来自 src/core/bar-aggregator.ts 与 src/elements/price-pane.ts。
 * 本模块只返回原始数值；取整 / 展示格式化分别由 rounding.ts、format.ts 负责。
 */

/** 涨跌额：现值 − 基准。 */
export function change(value: number, base: number): number {
  return value - base;
}

/** 涨跌幅（%）：(value − base) / base × 100。 */
export function pctChg(value: number, base: number): number {
  return (change(value, base) / base) * 100;
}

/** 振幅（%）：(high − low) / preClose × 100。 */
export function amplitude(high: number, low: number, preClose: number): number {
  return ((high - low) / preClose) * 100;
}

/** 占比（%）：part / whole × 100。 */
export function pctOf(part: number, whole: number): number {
  return (part / whole) * 100;
}

/** 报价：给定现价与昨收，返回涨跌额与涨跌幅（%）。 */
export function quoteOf(price: number, preClose: number): { change: number; pct: number } {
  return { change: change(price, preClose), pct: pctChg(price, preClose) };
}

/**
 * 至今涨跌幅：以第 index 根的收盘价为基准，到序列最后一根收盘价的涨跌幅（%），
 * periods = 期间经过的 K 线根数（日 K 即交易日数，周 K 即周数；index 为最后一根时为 0）。
 * 越界或基准无效时返回 null。
 */
export function returnToLatest(
  closes: readonly number[], index: number,
): { pct: number; periods: number } | null {
  const last = closes.length - 1;
  if (index < 0 || index > last) return null;
  const base = closes[index];
  if (!(base > 0) || !Number.isFinite(closes[last])) return null;
  return { pct: pctChg(closes[last], base), periods: last - index };
}
