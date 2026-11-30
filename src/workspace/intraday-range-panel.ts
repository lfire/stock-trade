/**
 * 分时区间统计面板（workspace 层）：把 intraday-range-change 携带的统计结果渲染为
 * 右侧栏卡片，并通过 stock-chart.setIntradayStats 占用盘口 / 交易明细所在的整列；
 * 事件 detail.range 为 null 时传 null，侧栏自动恢复。
 *
 * 数据口径见 algorithms/intraday-range-stats.ts；本模块只做展示格式化，无状态。
 */
import type { IntradayRangeStats } from '../algorithms/intraday-range-stats';
import { fmtWanCompact } from '../algorithms/format';
import { CHART_EVENTS } from '../events';
import { el } from './context-utils';
import type { WorkspaceContext } from './types';
import type { RangeSelectionDetail } from '../types';

const tone = (v: number): string => (v > 1e-9 ? 'up' : v < -1e-9 ? 'down' : 'flat');
const signed = (v: number): string => `${v > 0 ? '+' : v < 0 ? '-' : ''}${fmtWanCompact(Math.abs(v))}`;
/** 两张统计卡片共用的网格项与页脚 */
const irsItem = (label: string, value: string, cls = ''): string =>
  `<div><span>${label}</span><b class="${cls}">${value}</b></div>`;
const IRS_FOOT = '<div class="irs-foot">拖动手柄调整区间 · × / Esc 关闭</div>';

/** 渲染统计卡片 HTML（纯函数，可直接单测） */
export function renderIntradayStats(s: IntradayRangeStats): string {
  const maxAmt = Math.max(1, ...s.tiers.map((t) => Math.max(t.buy, t.sell)));
  const pct = (v: number): number => Math.max(0, Math.min(50, (v / maxAmt) * 50));
  const tiers = s.tiers.map((t) => `
      <div class="irs-tier">
        <span class="irs-tier-label">${t.label}</span>
        <div class="irs-bars"><i class="sell" style="width:${pct(t.sell).toFixed(1)}%"></i><i class="mid"></i><i class="buy" style="width:${pct(t.buy).toFixed(1)}%"></i></div>
        <b class="${tone(t.net)}">${signed(t.net)}</b>
      </div>`).join('');
  return `<div class="irs-card">
    <div class="irs-head">分时区间统计 <span>${s.startLabel} ~ ${s.endLabel} · ${s.periods} 分钟</span></div>
    <div class="irs-main"><span>主力净额</span><b class="${tone(s.mainNet)}">${signed(s.mainNet)}</b></div>
    <div class="irs-tiers">${tiers}</div>
    <div class="irs-grid">
      ${irsItem('区间涨幅', `${s.pct > 0 ? '+' : ''}${s.pct.toFixed(2)}%`, tone(s.pct))}
      ${irsItem('流通市值', s.floatCap > 0 ? fmtWanCompact(s.floatCap) : '—')}
      ${irsItem('主力买入', fmtWanCompact(s.mainBuy), 'up')}
      ${irsItem('主力卖出', s.mainSell > 0 ? `-${fmtWanCompact(s.mainSell)}` : '—', 'down')}
      ${irsItem('区间成交', fmtWanCompact(s.rangeAmount))}
      ${irsItem('总成交', fmtWanCompact(s.totalAmount))}
    </div>
    ${IRS_FOOT}
  </div>`;
}

interface RangeChartApi extends HTMLElement {
  setIntradayRange?(range?: { start: number; end: number } | null): void;
  getIntradayRange?(): { start: number; end: number } | null;
  setSideStats?(html: string | null): void;
}

/** K 线区间统计：与分时卡片同款视觉语言，四档条位改为「相对昨收的价格偏离」双向条 */
export function renderKlineRangeStats(r: RangeSelectionDetail): string {
  const s = r.stats;
  const dev = (v: number): number => (s.base > 0 ? ((v - s.base) / s.base) * 100 : 0);
  const rows = [
    { label: '区间最高', v: dev(s.high) },
    { label: '区间最低', v: dev(s.low) },
    { label: '区间收盘', v: s.pct },
    { label: '区间振幅', v: s.amplitude, unsigned: true },
  ];
  const maxAbs = Math.max(1, ...rows.map((x) => Math.abs(x.v)));
  const w = (v: number): string => Math.min(50, (Math.abs(v) / maxAbs) * 50).toFixed(1);
  const tiers = rows.map((x) => `
      <div class="irs-tier">
        <span class="irs-tier-label">${x.label}</span>
        <div class="irs-bars"><i class="sell" style="width:${x.v < 0 ? w(x.v) : 0}%"></i><i class="mid"></i><i class="buy" style="width:${x.v > 0 ? w(x.v) : 0}%"></i></div>
        <b class="${tone(x.v)}">${(x as { unsigned?: boolean }).unsigned ? '' : x.v > 0 ? '+' : x.v < 0 ? '-' : ''}${Math.abs(x.v).toFixed(2)}%</b>
      </div>`).join('');
  const net = s.bigNet;
  return `<div class="irs-card">
    <div class="irs-head">K 线区间统计 <span>${r.startLabel} ~ ${r.endLabel} · ${s.periods} 周期</span></div>
    <div class="irs-main"><span>区间涨幅</span><b class="${tone(s.pct)}">${s.pct > 0 ? '+' : ''}${s.pct.toFixed(2)}%</b></div>
    <div class="irs-tiers">${tiers}</div>
    <div class="irs-grid">
      ${irsItem('周期', `${s.periods}个`)}
      ${irsItem('换手', s.turnover == null ? '—' : `${s.turnover.toFixed(2)}%`)}
      ${irsItem('成交量', fmtWanCompact(s.volume))}
      ${irsItem('成交额', fmtWanCompact(s.amount))}
      ${irsItem('大单净额', net == null ? '—' : signed(net), net == null ? '' : tone(net))}
      ${irsItem('涨跌额', `${s.change > 0 ? '+' : ''}${s.change.toFixed(2)}`, tone(s.change))}
    </div>
    ${IRS_FOOT}
  </div>`;
}

/** 绑定工具栏按钮与两套区间统计事件；signal 统一在 workspace 断开时解绑 */
export function mountSideStats(ctx: WorkspaceContext, signal: AbortSignal): void {
  const chart = ctx.chart as RangeChartApi;
  const btn = el<HTMLButtonElement>(ctx, 'btn-intraday-range');
  let intraday: IntradayRangeStats | null = null;
  let kline: RangeSelectionDetail | null = null;
  const syncBtn = (on: boolean): void => {
    if (!btn) return;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  };
  // 两套选区互斥（切模式时各自自动关闭），仍按当前模式择一展示，避免状态残留串台
  const sync = (): void => {
    const isIntraday = ctx.config().mode === 'intraday';
    chart.setSideStats?.(isIntraday
      ? (intraday ? renderIntradayStats(intraday) : null)
      : (kline ? renderKlineRangeStats(kline) : null));
    syncBtn(isIntraday && !!intraday);
  };
  ctx.root.addEventListener(CHART_EVENTS.INTRADAY_RANGE_CHANGE, (e: Event) => {
    const d = (e as CustomEvent<{ range: unknown; stats: IntradayRangeStats | null }>).detail;
    intraday = d?.stats ?? null;
    sync();
  }, { signal });
  ctx.chart.addEventListener(CHART_EVENTS.RANGE_CHANGE, (e: Event) => {
    const d = (e as CustomEvent<{ range: RangeSelectionDetail | null }>).detail;
    kline = d?.range ?? null;
    sync();
  }, { signal });
  btn?.addEventListener('click', () => {
    chart.setIntradayRange?.(chart.getIntradayRange?.() ? null : undefined);
  }, { signal });
}

/** 兼容早期命名 */
export const mountIntradayRange = mountSideStats;

