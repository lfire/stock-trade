/**
 * 图表卡片头部（第二行模式/时间/MA 实时值、右侧图例与固定槽位指标）。
 *
 * 逻辑逐字搬自 index.html:1761-1827 的 `chart` 上 `head-change` 监听：
 * 只把 `document.getElementById` 换成 `ctx.root.querySelector`，其余 DOM 操作、
 * 文案、涨跌色 class（up / down）、结构复用（dataset.key）全部保持原样。
 * 数据来源改用 `<stock-chart>` 既有事件 `head-change`（不 new CustomEvent）。
 */
import type { WorkspaceContext } from './types';
import { CHART_EVENTS } from '../events';
import { el } from './context-utils';
import type { HeadChange } from '../types';
import type { RangeSelectionDetail } from '../elements/range-selection';
import { fmtHeadQty, fmtHeadMoney, toneOf } from '../algorithms/format';
import { mountMetricsOverflow, syncMetricsOverflow } from './metrics-overflow';

/** 每个 root 缓存最近一次 head-change detail，供 syncHead 在无新事件时兜底重绘 */
const lastHead = new WeakMap<HTMLElement, HeadChange>();

/**
 * 覆盖头部（分层，优先级 cover > range）：
 * - cover：覆盖视图（逐笔 / 挂单 / 全景 / 历史分时 / 大单透视）的页头，由 detail 设置；
 * - range：K 线区间统计，选区存在期间显示区间汇总。
 * 覆盖期间主图仍可能派发 head-change，只缓存不渲染。
 */
export type HeadLayer = 'cover' | 'range';
const LAYERS: readonly HeadLayer[] = ['cover', 'range'];
const overrideHead = new WeakMap<HTMLElement, Partial<Record<HeadLayer, HeadChange>>>();
const topOverride = (ctx: WorkspaceContext): HeadChange | undefined => {
  const o = overrideHead.get(ctx.root);
  for (const k of LAYERS) if (o?.[k]) return o[k];
  return undefined;
};

/** 设置 / 清除某一层头部覆盖；清除后回落到下一层或主图实时头部 */
export function setHeadOverride(ctx: WorkspaceContext, d: HeadChange | null, layer: HeadLayer = 'cover'): void {
  const o = overrideHead.get(ctx.root) ?? {};
  const had = !!o[layer];
  if (d) o[layer] = d; else delete o[layer];
  overrideHead.set(ctx.root, o);
  if (!d && !had) return;
  syncHead(ctx);
}

/**
 * 区间统计页头：报价 = 区间末收盘 + 区间涨跌额 / 涨跌幅（相对起点昨收），
 * 第二行「区间统计 · 起 ~ 止」+ 周期 / 最高 / 最低 / 振幅 / 换手 / 成交量 / 成交额 / 大单净额。
 */
export function rangeHead(ctx: WorkspaceContext, r: RangeSelectionDetail): HeadChange {
  const m = ctx.data()?.manifest;
  const s = r.stats;
  const net = s.bigNet;
  return {
    name: m?.name ?? '', symbol: m?.symbol ?? '',
    modeLabel: '区间统计', datetime: `${r.startLabel} ~ ${r.endLabel}`, wideDatetime: true,
    quote: {
      price: s.close.toFixed(2), change: s.change, pct: s.pct, up: s.change >= 0,
      base: s.base.toFixed(2), baseLabel: `区间涨跌相对起点（${r.startLabel}）昨收`,
    },
    maValues: [], legend: [],
    // 数值槽宽按内容定（区间页头不随悬停变化，按实际文本留余量即可），避免默认 58px 截断「9031.9万股」
    metrics: [
      { label: '周期', value: `${s.periods}个`, width: String(s.periods).length + 2.5 },
      { label: '最高', value: s.high.toFixed(2), width: s.high.toFixed(2).length + 0.5 },
      { label: '最低', value: s.low.toFixed(2), width: s.low.toFixed(2).length + 0.5 },
      { label: '振幅', value: `${s.amplitude.toFixed(2)}%`, width: 7 },
      { label: '换手', value: s.turnover == null ? '—' : `${s.turnover.toFixed(2)}%`, width: 7.5 },
      { label: '成交量', value: fmtHeadQty(s.volume), width: 10.5 },
      { label: '成交额', value: fmtHeadMoney(s.amount), width: 9 },
      {
        width: 9,
        label: '大单净额',
        value: net == null ? '—' : `${net > 0 ? '+' : net < 0 ? '-' : ''}${fmtHeadMoney(Math.abs(net))}`,
        tone: net == null ? undefined : toneOf(net),
      },
    ],
    note: '', active: true,
  };
}


/** index.html:1761-1827 原样渲染逻辑 */
function renderHead(ctx: WorkspaceContext, d: HeadChange): void {
  const set = (id: string, v: string): void => {
    const node = el(ctx, id);
    if (node) node.textContent = v || '';
  };
  set('head-name', d.name);
  set('head-symbol', d.symbol);
  // 强调报价随光标联动，涨红跌绿
  const q = d.quote;
  if (q) {
    const qEl = el(ctx, 'head-quote');
    if (qEl) {
      qEl.classList.toggle('up', q.up);
      qEl.classList.toggle('down', !q.up);
      // 涨跌额 / 涨跌幅相对昨收（K 线为上一根收盘），不是相对开盘价：悬停给出基准，避免误读
      const baseLabel = q.baseLabel
        ?? `涨跌相对${d.modeLabel.startsWith('K线') && !d.modeLabel.includes('日 K') ? '上一根收盘' : '昨收'}`;
      qEl.title = q.base ? `${baseLabel} ${q.base}` : '';
    }
    const sign = q.up ? '+' : '';
    set('q-price', q.price);
    set('q-change', `${sign}${q.change.toFixed(2)}`);
    set('q-pct', `${sign}${q.pct.toFixed(2)}%`);
  }
  // 至今 / 周期：只在划过 K 线时显示（visibility 切换，保留占位不挤动工具栏）
  const sinceBox = el(ctx, 'q-since');
  if (sinceBox) {
    const sc = d.since;
    // 只有 K 线才有至今 / 周期：分时等模式不占位；K 线内划过 / 移出只切可见性，工具栏不跳动
    sinceBox.hidden = !d.modeLabel.startsWith('K线');
    sinceBox.classList.toggle('show', !!sc);
    sinceBox.setAttribute('aria-hidden', String(!sc));
    const pctEl = el(ctx, 'q-since-pct');
    if (pctEl) {
      pctEl.textContent = sc ? `${sc.pct > 0 ? '+' : ''}${sc.pct.toFixed(2)}%` : '—';
      pctEl.className = !sc || Math.abs(sc.pct) < 1e-9 ? '' : sc.pct > 0 ? 'up' : 'down';
    }
    set('q-since-n', sc ? `${sc.periods}个` : '—');
  }
  set('head-mode', d.modeLabel);
  const dt = el(ctx, 'head-datetime');
  if (dt) {
    // 固定槽位只放得下 YYYY-MM-DD；带时刻（分时 hover / 分钟 K）时自动放宽，避免省略
    dt.classList.toggle('wide', !!d.wideDatetime || (d.datetime || '').length > 10);
    dt.textContent = d.datetime || '';
    dt.title = d.datetime || ''; // 固定槽位省略时 hover 可看完整时间
  }
  // MA 实时值：标签与数值沿用均线颜色，结构按标签序列复用、hover 只更新数值
  const maBox = el(ctx, 'head-ma-values');
  if (maBox) {
    const maKey = (d.maValues || []).map((m) => m.label).join(',');
    if (maBox.dataset.key !== maKey) {
      maBox.innerHTML = (d.maValues || [])
        .map(
          (m) =>
            `<span class="ma-item"><i style="color:${m.color}">${m.label}</i><b style="color:${m.color}"></b></span>`,
        )
        .join('');
      maBox.dataset.key = maKey;
    }
    const maVals = maBox.querySelectorAll<HTMLElement>('.ma-item b');
    (d.maValues || []).forEach((m, i) => {
      if (maVals[i]) maVals[i].textContent = m.value;
    });
  }
  // 四色涨跌停图例移到头部，仅日 K 显示
  const lg = el(ctx, 'head-legend');
  if (lg) {
    const lgKey = (d.legend || []).map((x) => x.text).join(',');
    if (lg.dataset.key !== lgKey) {
      lg.innerHTML = (d.legend || [])
        .map(
          (x) =>
            `<span><i style="${x.hollow ? `border:1.5px solid ${x.color};background:transparent;box-sizing:border-box` : `background:${x.color}`}"></i>${x.text}</span>`,
        )
        .join('');
      lg.dataset.key = lgKey;
    }
    lg.style.display = lgKey ? 'flex' : 'none';
  }
  const fill = (box: HTMLElement | null, items: typeof d.metrics): void => {
    if (!box) return;
    const key = (items || []).map((m) => m.label).join(',');
    if (box.dataset.key !== key) {
      box.innerHTML = (items || [])
        .map((m) => `<span class="metric"><i>${m.label}</i><b></b></span>`)
        .join('');
      box.dataset.key = key;
    }
    const vals = box.querySelectorAll<HTMLElement>('.metric b');
    (items || []).forEach((m, i) => {
      if (!vals[i]) return;
      vals[i].textContent = m.value;
      vals[i].className = m.tone ?? '';
      vals[i].style.width = m.width ? `${m.width}ch` : '';
    });
    box.classList.toggle('muted', !d.active);
  };
  // 涨停 / 跌停固定放第二行左侧，其余指标由 metrics-overflow 按 2 行排布在右侧
  const all = d.metrics || [];
  const limits = all.filter((m) => m.label === '涨停' || m.label === '跌停');
  fill(el(ctx, 'head-limit-metrics'), limits);
  fill(el(ctx, 'head-metric-list'), all.filter((m) => m.label !== '涨停' && m.label !== '跌停'));
  const metrics = el(ctx, 'head-metrics');
  if (metrics) metrics.classList.toggle('muted', !d.active);
  syncMetricsOverflow(ctx);
}

/** 判断兜底来源是否携带完整头部结构（仅当 chart.getState 暴露头部状态时可用） */
function isHeadLike(v: unknown): v is HeadChange {
  return typeof v === 'object' && v !== null
    && 'quote' in v && 'metrics' in v && 'maValues' in v && 'name' in v;
}

/** 绑定事件，返回清理函数 */
export function mountHead(ctx: WorkspaceContext): () => void {
  const controller = new AbortController();
  ctx.chart.addEventListener(
    CHART_EVENTS.HEAD_CHANGE,
    (event: Event) => {
      const d = (event as CustomEvent<HeadChange>).detail;
      lastHead.set(ctx.root, d);
      renderHead(ctx, topOverride(ctx) ?? d);
    },
    { signal: controller.signal },
  );
  // K 线区间统计的汇总已由右侧栏统计面板承担：页头不响应 range-change，
  // 始终按 HEAD_CHANGE 显示常规行情（随 hover / 定住联动），不再叠加区间 override。
  const overflowCleanup = mountMetricsOverflow(ctx, controller.signal);
  return () => { controller.abort(); overflowCleanup(); };
}

/** data / config 变化后的兜底重渲染：无新事件时复用最近一次 detail，否则尝试 chart.getState?.() */
export function syncHead(ctx: WorkspaceContext): void {
  const over = topOverride(ctx);
  if (over) { renderHead(ctx, over); return; }
  const cached = lastHead.get(ctx.root);
  if (cached) {
    renderHead(ctx, cached);
    return;
  }
  // 兜底：无缓存事件时，若 chart 暴露 getState（可选），借其状态刷新一次
  const getState = ctx.chart.getState as (() => unknown) | undefined;
  if (typeof getState === 'function') {
    const state: unknown = getState.call(ctx.chart);
    if (isHeadLike(state)) renderHead(ctx, state);
  }
}
