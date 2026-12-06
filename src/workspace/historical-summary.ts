/**
 * 历史交易日汇总（历史分时视图用）：页头数据（该日开 / 高 / 低 / 收 / 量 / 额 / 换）与工具栏行情条渲染。
 * 只读 ctx.data()，不持有状态；由 detail 的历史分时视图调用。
 */
import type { WorkspaceContext } from './types';
import type { HeadChange } from '../types';
import { historicalMap } from './view-state';
import { fmtHeadQty, fmtHeadMoney, toneOf, toneUpDown } from '../algorithms/format';
import { turnoverRateOf, vwapOf } from '../algorithms/vwap';
import { limitPricesFor } from '../algorithms/price-limits';

/**
 * 历史分时行情条：价格 / 涨跌 / 均价 / 幅 / 量 / 额 共 6 项，标签与值统一宽度，
 * 鼠标划过不会推动相邻项；价格与涨跌按昨收涨红跌绿，均价与分时均价线同色；
 * 空间不足时整体换到第二行（两行完整显示，不出现半截文字）；含涨停 / 跌停价。
 */
export function renderHistQuote(el: HTMLElement, d: HeadChange | undefined): void {
  if (!d?.quote) return;
  const metric = (label: string) => d.metrics?.find((m) => m.label === label)?.value ?? '—';
  const q = d.quote;
  const tone = toneOf(q.change, 0);
  const sign = q.change > 0 ? '+' : '';
  const item = (label: string, value: string, w: number, cls = '') =>
    `<span class="hq-item"><i>${label}</i><b class="${cls}" style="--hq-w:${w}ch">${value}</b></span>`;
  el.classList.toggle('active', !!d.active);
  el.title = d.active ? '' : '鼠标划过分时图查看各分钟数据';
  el.innerHTML = '<div class="hq-grid">'
    + item('价格', q.price, 8, tone)
    + item('涨跌', `${sign}${q.change.toFixed(2)}`, 8, tone)
    + item('均价', metric('均'), 8, 'avg')
    + item('幅', `${sign}${q.pct.toFixed(2)}%`, 8, tone)
    + item('量', metric('量'), 8)
    + item('额', metric('额'), 8)
    + '</div>';
}

/**
 * 历史交易日的页头汇总：报价 = 当日收盘与涨跌（相对昨收），指标 = 开 / 高 / 低 / 收 / 量 / 额 / 换。
 * 优先取该日日 K（含集合竞价与盘中瞬时极值，与行情软件一致）；无日 K（如注入的授权分时）时由分时点推算。
 */
export function historicalDayHead(ctx: WorkspaceContext, date: string): HeadChange | null {
  const series = historicalMap(ctx)?.[date];
  const ds = ctx.data();
  if (!series?.points?.length || !ds) return null;
  const pts = series.points.filter((p) => p.time.slice(0, 5) <= '15:00');
  const bar = (ds.bars ?? []).find((b) => b.tradeDate === date);
  const open = bar?.open ?? pts[0].price;
  const close = bar?.close ?? pts[pts.length - 1].price;
  const high = bar?.high ?? Math.max(...pts.map((p) => p.price));
  const low = bar?.low ?? Math.min(...pts.map((p) => p.price));
  const volume = bar?.volume ?? pts.reduce((a, p) => a + p.volume, 0);
  const amount = bar?.amount ?? pts.reduce((a, p) => a + p.amount, 0);
  const pre = series.preClose || bar?.preClose || open;
  const chg = close - pre;
  const shares = ds.manifest.floatShares;
  const turn = bar?.turnoverRate ?? (shares ? (volume / shares) * 100 : null);
  const lim = limitPricesFor(pre, ds.manifest.symbol, ds.manifest.name, ds.manifest.limitRate,
    ds.manifest.limitPricesByDate?.[date] ?? null);
  return {
    name: ds.manifest.name, symbol: ds.manifest.symbol,
    modeLabel: '历史分时', datetime: date,
    quote: { price: close.toFixed(2), change: chg, pct: pre ? (chg / pre) * 100 : 0, up: chg >= 0, base: pre.toFixed(2) },
    maValues: [], legend: [],
    // 与分时信息栏统一：顺序、内容与涨红跌绿口径（价格类相对该交易日昨收，量额随涨跌方向）
    metrics: [
      { label: '高', value: high.toFixed(2), tone: toneUpDown(high - pre) },
      { label: '低', value: low.toFixed(2), tone: toneUpDown(low - pre) },
      { label: '均', value: (pts[pts.length - 1].avgPrice ?? vwapOf(amount, volume, bar)).toFixed(2),
        tone: toneUpDown((pts[pts.length - 1].avgPrice ?? vwapOf(amount, volume, bar)) - pre) },
      { label: '开', value: open.toFixed(2), tone: toneUpDown(open - pre) },
      { label: '量', value: fmtHeadQty(volume), tone: toneUpDown(chg) },
      { label: '额', value: fmtHeadMoney(amount), tone: toneUpDown(chg) },
      { label: '换', value: turn == null ? '—' : `${turn.toFixed(2)}%` },
      { label: '收', value: close.toFixed(2), tone: toneUpDown(close - pre) },
      { label: '涨停', value: lim.up.toFixed(2), tone: 'up' },
      { label: '跌停', value: lim.down.toFixed(2), tone: 'down' },
    ],
    note: '', active: true,
  };
}

/**
 * 当日分时样式的页头（逐笔明细 / 全部挂单 / 全景盘口用）：与分时主图收盘时的页头同一组字段——
 * 日期 + 收盘时刻，高 / 低（当日日 K）、均（收盘均价）、量 / 额（收盘这一分钟）、换（全日累计换手），
 * 报价为收盘价相对昨收。标题由调用方给出（替换「分时」）。
 */
export function intradayCloseHead(ctx: WorkspaceContext, label: string): HeadChange | null {
  const ds = ctx.data();
  const pts = (ds?.intraday ?? []).filter((p) => p.time.slice(0, 5) <= '15:00');
  if (!ds || !pts.length) return null;
  const m = ds.manifest;
  const last = pts[pts.length - 1];
  const bar = (ds.bars ?? []).find((b) => b.tradeDate === m.tradeDate);
  const pre = m.preCloseByDate?.[m.tradeDate] ?? m.preClose;
  const close = last.price;
  const chg = close - pre;
  const lim = limitPricesFor(pre, m.symbol, m.name, m.limitRate,
    m.limitPricesByDate?.[m.tradeDate] ?? null);
  return {
    name: m.name, symbol: m.symbol, modeLabel: label,
    datetime: `${m.tradeDate} ${last.time.slice(0, 5)}`,
    quote: { price: close.toFixed(2), change: chg, pct: pre ? (chg / pre) * 100 : 0, up: chg >= 0, base: pre.toFixed(2) },
    maValues: [], legend: [],
    metrics: [
      { label: '高', value: (bar?.high ?? Math.max(...pts.map((p) => p.price))).toFixed(2) },
      { label: '低', value: (bar?.low ?? Math.min(...pts.map((p) => p.price))).toFixed(2) },
      { label: '均', value: (last.avgPrice ?? close).toFixed(2) },
      { label: '量', value: fmtHeadQty(last.volume ?? 0) },
      { label: '额', value: fmtHeadMoney(last.amount ?? 0) },
      { label: '换', value: `${turnoverRateOf(last.cumulativeVolume ?? 0, m.floatShares).toFixed(2)}%` },
      { label: '涨停', value: lim.up.toFixed(2), tone: 'up' },
      { label: '跌停', value: lim.down.toFixed(2), tone: 'down' },
    ],
    note: '', active: true,
  };
}

/** 历史交易日样式的页头，标题替换为 label（大单透视用；日期可为当日） */
export function dayHeadAs(ctx: WorkspaceContext, date: string, label: string): HeadChange | null {
  const h = historicalDayHead(ctx, date);
  return h ? { ...h, modeLabel: label } : null;
}
