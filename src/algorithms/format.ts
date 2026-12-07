/**
 * 数值 / 单位格式化（算法单元化收口）：收口 price-pane / indicator-pane /
 * depth-book / stock-chart / index.html 里散落的 1e4 / 1e8 换算。
 * 本模块只提供统一版本，组件层可直接复用本模块导出（trim / pickUnit / 单位换算等）。
 */

const WAN = 1e4;
const YI = 1e8;

import { turnoverRateOf } from './vwap';

/** 换手率显示（明确 %）：流通股本缺失 / 为 0 或数值无效时统一 '-'，不产生 Infinity / NaN */
export function fmtTurnover(volume: number, floatShares: number, dec = 2): string {
  const v = floatShares > 0 && Number.isFinite(volume) ? turnoverRateOf(volume, floatShares) : NaN;
  return Number.isFinite(v) ? `${v.toFixed(dec)}%` : '-';
}

interface Scaled { value: number; unit: string; }

const UNIT_STEPS: ReadonlyArray<{ d: number; u: string }> = [
  { d: 1, u: '' },
  { d: 1e3, u: '千' },
  { d: 1e4, u: '万' },
  { d: 1e8, u: '亿' },
];

/** 按 1e4（万）/ 1e8（亿）自适应缩放。 */
function scale(v: number): Scaled {
  const a = Math.abs(v);
  if (a >= YI) return { value: v / YI, unit: '亿' };
  if (a >= WAN) return { value: v / WAN, unit: '万' };
  return { value: v, unit: '' };
}

/**
 * 数值小数位收敛：≥100 → 0 位、≥10 → 1 位、其余 2 位，并去掉尾部多余的 0。
 * 统一采用 ≥100 → 0 位小数（depth-book 窄列口径）。
 */
export function trim(x: number): string {
  return (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2))
    .replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1');
}

/** 通用短数字：亿 / 万 两级换算，保留 2 位小数；非法值返回 '--'。 */
export function shortNum(v: unknown): string {
  if (v == null || !Number.isFinite(Number(v))) return '--';
  const { value, unit } = scale(Number(v));
  return unit ? `${value.toFixed(2)}${unit}` : value.toFixed(2);
}

/** 副图纵轴单位选择（千 / 万 / 亿），返回缩放系数、单位与刻度小数位。 */
export function pickUnit(hi: number, name = ''): { d: number; u: string; dec: number } {
  if (name !== 'VOL' && name !== 'AMOUNT') return { d: 1, u: '', dec: 2 };
  let pick = UNIT_STEPS[0];
  for (const c of UNIT_STEPS) {
    // 阈值放宽到 0.2：数值过长时尽量升级单位（如 9979万 → 1.00亿）
    if (hi / c.d >= 0.2) pick = c; else break;
  }
  const hiScaled = hi / pick.d;
  const dec = hiScaled >= 1000 ? 0 : hiScaled >= 100 ? 1 : 2;
  return { d: pick.d, u: pick.u || (name === 'VOL' ? '股' : '元'), dec };
}

/** 统一的量 / 额格式：万 / 亿 级保留 2 位小数，基础量级取整；suffix 追加单位后缀。 */
function formatUnit(v: number, suffix: string): string {
  const { value, unit } = scale(v);
  if (!unit) return `${Math.round(v)}${suffix}`;
  return `${value.toFixed(2)}${unit}${suffix}`;
}

/** 成交量（股）。 */
export function fmtQty(v: number): string { return formatUnit(v, '股'); }
/** 成交量（股），与 fmtQty 统一口径。 */
export function fmtVol(v: number): string { return formatUnit(v, '股'); }
/** 成交额（元）。 */
export function fmtMoney(a: number): string { return formatUnit(a, '元'); }
/** 成交额（元），与 fmtMoney 统一口径。 */
export function fmtAmt(a: number): string { return formatUnit(a, '元'); }

// ---- 场景化展示格式（各自的位数 / 分组口径是有意差异，按用途命名，避免组件内各写一份）----

/** 行情头部成交量：亿股 2 位 / 万股 1 位 / 不足 1 万按千分位分组（页头、历史分时页头共用） */
export function fmtHeadQty(v: number): string {
  if (v >= YI) return `${(v / YI).toFixed(2)}亿股`;
  if (v >= WAN) return `${(v / WAN).toFixed(1)}万股`;
  return `${v.toLocaleString('zh-CN')}股`;
}

/** 行情头部成交额：亿 2 位 / 万 1 位 / 不足 1 万取整 */
export function fmtHeadMoney(a: number): string {
  if (a >= YI) return `${(a / YI).toFixed(2)}亿`;
  if (a >= WAN) return `${(a / WAN).toFixed(1)}万`;
  return `${Math.round(a)}`;
}

/** 紧凑金额（大单透视等窄位）：带符号；亿 2 位 / ≥1000 万取整万 / ≥1 万 1 位 / 其余取整 */
export function fmtWanCompact(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= YI) return `${sign}${(a / YI).toFixed(2)}亿`;
  if (a >= 1e7) return `${sign}${Math.round(a / WAN)}万`;
  if (a >= WAN) return `${sign}${(a / WAN).toFixed(1)}万`;
  return `${sign}${Math.round(a)}`;
}

/** 逐笔金额（逐笔框内两行文字）：亿 / 万 均 2 位，不足 1 万取整 */
export function fmtAmountShort(v: number): string {
  if (v >= YI) return `${(v / YI).toFixed(2)}亿`;
  if (v >= WAN) return `${(v / WAN).toFixed(2)}万`;
  return `${Math.round(v)}`;
}

/** 股 → 手（A 股 1 手 = 100 股），千分位分组，非整手保留至多 2 位小数 */
export function fmtLots(volume: number): string {
  return (volume / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

/**
 * 涨跌语义色（A 股：涨红跌绿）单一真源：所有标题栏 / 信息栏 / 统计面板共用。
 * 只返回类名，不返回颜色值——主题着色仍由各模块自己的 CSS 规则负责，避免下层依赖主题变量。
 * @param diff 相对基准的差值；@param eps 持平容差，默认 1e-9，需严格 0 判定的调用方传 0
 */
export function toneOf(diff: number, eps = 1e-9): 'up' | 'down' | 'flat' {
  return diff > eps ? 'up' : diff < -eps ? 'down' : 'flat';
}
/** 平盘不加类（页头等把持平显示为常规文字色的容器） */
export function toneUpDown(diff: number, eps = 1e-9): 'up' | 'down' | undefined {
  const t = toneOf(diff, eps);
  return t === 'flat' ? undefined : t;
}
