/**
 * A 股涨跌停规则（算法单元化收口），公式逐字来自 scripts/limit-rules.mjs。
 * 与数值回归测试 / 数据生成共用同一份口径。
 */
import { PRICE_EPS } from '../core/market-constants';
import type { Bar, LimitState } from '../types';
import { r2 } from './rounding';

/**
 * 涨跌幅比例：主板 10%（ST/*ST 5%）、创业板 300/301 与科创板 688/689 20%
 * （风险警示股同为 20%）、北交所 8/4/92 开头 30%。
 */
export function limitRateFor(symbol: string, name = ''): number {
  const code = String(symbol).replace(/\D/g, '').slice(0, 6);
  const st = /\*?ST/i.test(String(name));
  if (/^(30[01]|68[89])/.test(code)) return 0.20;
  if (/^(8|4|92)/.test(code)) return 0.30;
  return st ? 0.05 : 0.10;
}

/** 涨跌停价：前收盘价 ×(1±比例)，按四舍五入取至 0.01 元 */
export function limitPrices(preClose: number, rate: number): { up: number; down: number } {
  return { up: r2(preClose * (1 + rate)), down: r2(preClose * (1 - rate)) };
}

/**
 * 页头 / 历史分时共用的涨跌停价：比例取 manifest.limitRate（若注入），
 * 否则按标的代码与名称判定（主板 10% / 创业科创 20% / 北交 30% / ST 5%）。
 */
export function limitPricesFor(
  preClose: number, symbol: string, name = '', rate?: number,
  official?: { up: number; down: number } | null,
): { up: number; down: number } {
  // 官方涨跌停价（Tushare stk_limit）优先：ST / 新股 / 科创板等规则由交易所给定，
  // 用固定比例反推会产生 1 分钱级别的偏差。未提供时保持原有比例推导。
  if (official && Number.isFinite(official.up) && Number.isFinite(official.down)
    && official.up > official.down) return { up: official.up, down: official.down };
  return limitPrices(preClose, rate ?? limitRateFor(symbol, name));
}

/**
 * 涨跌停 / 炸板判定：容差固定 0.001 元（远小于 1 个最小变动单位），不再用 preClose×0.5% 的相对容差
 * （后者会把接近涨跌停但并未封板的 K 线误标）。
 */
export function limitStateOf(bar: Bar, rate: number = limitRateFor('')): LimitState {
  const { up, down } = limitPrices(bar.preClose, rate);
  if (Math.abs(bar.close - up) <= PRICE_EPS) return 'limitUp';
  if (Math.abs(bar.close - down) <= PRICE_EPS) return 'limitDown';
  if (Math.abs(bar.high - up) <= PRICE_EPS) return 'limitUpBroken';
  if (Math.abs(bar.low - down) <= PRICE_EPS) return 'limitDownBroken';
  return '';
}

/**
 * 声明的涨跌停状态是否与该 K 线的价格相符（用于校验外部声明 / 演示形态，避免把「涨停」标到下跌的 K 线上）。
 * 按相对昨收的百分比判断，tolPct 为容差（百分点）：复权价会使涨跌幅略有偏差，默认放宽 1 个百分点，
 * 但收盘 −1.3% 被标成涨停这类明显矛盾一定会被拒绝。
 * - 涨停：收盘涨幅 ≥ 涨停幅度 − 容差，且收盘 = 最高；涨停炸板：最高涨幅达到涨停附近，且收盘 < 最高；
 * - 跌停 / 跌停炸板对称。
 */
export function limitStateMatches(bar: Bar, state: LimitState, rate: number, tolPct = 1): boolean {
  if (!state) return true;
  const pre = bar.preClose;
  if (!(pre > 0)) return false;
  const pct = (v: number): number => (v / pre - 1) * 100;
  const lim = rate * 100;
  switch (state) {
    case 'limitUp': return pct(bar.close) >= lim - tolPct && bar.close >= bar.high - PRICE_EPS;
    case 'limitUpBroken': return pct(bar.high) >= lim - tolPct && bar.close < bar.high - PRICE_EPS;
    case 'limitDown': return pct(bar.close) <= -lim + tolPct && bar.close <= bar.low + PRICE_EPS;
    case 'limitDownBroken': return pct(bar.low) <= -lim + tolPct && bar.close > bar.low + PRICE_EPS;
    default: return false;
  }
}
