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
 * 至今涨跌幅（与主流行情软件一致）：以第 index 根 K 线的**前一根收盘价**（即该根的昨收）为基准，
 * 到序列最后一根收盘价的涨跌幅（%）。基准优先取该根的 preClose，其次取上一根 close，
 * 都没有（序列首根且无 preClose）时退回该根开盘价。
 * periods = 从第 index 根到最后一根（含两端）的 K 线根数（日 K 即交易日数，周 K 即周数）；
 * index 为最后一根时为 1，此时涨跌幅即该根自身的涨跌幅（与页头报价一致）。越界或基准无效时返回 null。
 */
export function returnToLatest(
  bars: ReadonlyArray<{ open: number; close: number; preClose?: number }>, index: number,
): { pct: number; periods: number } | null {
  const last = bars.length - 1;
  if (index < 0 || index > last) return null;
  const cur = bars[index];
  const base = cur.preClose ?? (index > 0 ? bars[index - 1].close : cur.open);
  const end = bars[last].close;
  if (!(base > 0) || !Number.isFinite(end)) return null;
  return { pct: pctChg(end, base), periods: last - index + 1 };
}
