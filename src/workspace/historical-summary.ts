/**
 * 历史交易日汇总（历史分时视图用）：页头数据（该日开 / 高 / 低 / 收 / 量 / 额 / 换）与工具栏行情条渲染。
 * 只读 ctx.data()，不持有状态；由 detail 的历史分时视图调用。
 */
import type { WorkspaceContext } from './types';
import type { HeadChange } from '../types';
import { historicalMap } from './view-state';
import { fmtHeadQty, fmtHeadMoney } from '../algorithms/format';

/**
 * 历史分时行情条：时间 / 价格 / 涨跌 / 涨跌幅 / 均价 / 量 / 额。每项定宽（数值 ch 宽 + 等宽数字），
 * 鼠标划过不会推动相邻项；价格与涨跌按昨收涨红跌绿，均价与分时均价线同色；
 * 空间不足时整项换到被裁掉的第二行（不出现半截文字）。
 */
export function renderHistQuote(el: HTMLElement, d: HeadChange | undefined): void {
  if (!d?.quote) return;
  const metric = (label: string) => d.metrics?.find((m) => m.label === label)?.value ?? '—';
  const q = d.quote;
  const tone = q.change > 0 ? 'up' : q.change < 0 ? 'down' : 'flat';
  const sign = q.change > 0 ? '+' : '';
  const time = (d.datetime || '').split(' ')[1] || '—';
  const item = (label: string, value: string, w: number, cls = '') =>
    `<span class="hq-item"><i>${label}</i><b class="${cls}" style="width:${w}ch">${value}</b></span>`;
  el.classList.toggle('active', !!d.active);
  el.title = d.active ? '' : '鼠标划过分时图查看各分钟数据';
  el.innerHTML = item(d.active ? '时间' : '收盘', time, 5)
    + item('价格', q.price, 7, tone)
    + item('涨跌', `${sign}${q.change.toFixed(2)}`, 6, tone)
    + item('幅', `${sign}${q.pct.toFixed(2)}%`, 6, tone)
    + item('均价', metric('均'), 7, 'avg')
    + item('量', metric('量'), 8)
    + item('额', metric('额'), 8);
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
  return {
    name: ds.manifest.name, symbol: ds.manifest.symbol,
    modeLabel: '历史分时', datetime: date,
    quote: { price: close.toFixed(2), change: chg, pct: pre ? (chg / pre) * 100 : 0, up: chg >= 0 },
    maValues: [], legend: [],
    metrics: [
      { label: '开', value: open.toFixed(2) },
      { label: '高', value: high.toFixed(2) },
      { label: '低', value: low.toFixed(2) },
      { label: '收', value: close.toFixed(2) },
      { label: '量', value: fmtHeadQty(volume) },
      { label: '额', value: fmtHeadMoney(amount) },
      { label: '换', value: turn == null ? '—' : `${turn.toFixed(2)}%` },
    ],
    note: '', active: true,
  };
}
