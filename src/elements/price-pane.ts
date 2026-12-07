// 主图：K 线 / 分时双模式。
// 价格轴以昨收为中心上下对称（±涨跌幅）；0 轴画虚线并明确标注。
// 鼠标划过时，通过 crosshair 在 head 区显示时间、OHLC/分时价、均价、成交量等数值。
import { PaneElement, paneBg, axisScaleText } from './pane-base';
import { CHART_EVENTS } from '../events';
import { rgba, rect, line, dashedH, polyline, candle, hollowCandle, limitMark, makeScale, hbar } from '../gl/geometry';
import { drawPaneCrosshair } from './pane-crosshair';
import { PALETTE, AXIS_GUTTER_L, AXIS_GUTTER_R } from '../types';
import type { HeadMetric, Bar, IntradayPoint, DepthLevel, MAConfig, OverlayTextItem, SubplotLayout, DepthBookSnapshot } from '../types';
import type { ChartContext } from '../core/chart-context';
import { fmtHeadQty, fmtHeadMoney, toneUpDown } from '../algorithms/format';
import { returnToLatest } from '../algorithms/returns';
import { TIME } from '../core/market-constants';
import { limitPricesFor } from '../algorithms/price-limits';

interface IndicatorPoint { value: number | null; }
interface IndicatorResult { type: string; values: IndicatorPoint[]; }

import { PERIOD_LABEL, periodMeta } from '../core/bar-aggregator';
import { adaptiveMAPeriods } from '../core/indicator-params';
import { turnoverRateOf } from '../algorithms/vwap';
import { findPriceGaps } from '../algorithms/price-gaps';

/** '11:30/13:00' 中 '/' 中心距文字左边界的偏移（11px system-ui 实测） */
const NOON_SLASH_OFFSET = 29.3;

/** 渲染器未启用 alpha 混合：按当前主题背景色预混出低饱和量能底色（帧内 PALETTE 已切到实例色板） */
const softColor = (fg: string, t = 0.28) => {
  const a = rgba(fg), b = rgba(PALETTE.background);
  return [a[0] * t + b[0] * (1 - t), a[1] * t + b[1] * (1 - t),
    a[2] * t + b[2] * (1 - t), 1];
};

const LIMIT_LABEL: Record<string, string> = {
  limitUp: '涨停', limitDown: '跌停',
  limitUpBroken: '涨停炸板', limitDownBroken: '跌停炸板',
};

export class PricePane extends PaneElement {
  declare rect: SubplotLayout | null;
  static get observedAttributes() { return ['mode', 'height']; }

  /** 当前帧价格→y 映射：buildGeometry 写入，overlayText 复用，保证标注与色带在同一价格轴上 */
  private priceY: ((v: number) => number) | null = null;

  buildGeometry(ctx: ChartContext) {
    const r = this.rect;
    if (!r || !ctx.dataset) return [];
    const out: number[] = [];
    paneBg(out, r, 5, ctx.leftInset());
    const pr = ctx.plotRect(r);       // 数据只画在中间绘图区，左右留白放刻度
    const visible = ctx.getVisible();
    if (!visible.length) return out;
    const isIntraday = ctx.mode === 'intraday';
    // 分时模式主图底部留 18px 给统一时间轴带，数据绘图区上移（竞价列同步让出同样高度）
    const top = r.y + 10, bottom = r.y + r.h - 26;   // 两种模式都让出底部 18px 统一时间轴带
    let y: (v: number) => number;

    if (isIntraday) {
      // 半小时竖网格：分时图按 30 分钟一格划分
      const gc = rgba(PALETTE.grid);
      for (const m of ctx.halfHourMarks(r)) line(out, m.x, r.y, m.x, r.y + r.h, 1, gc);
      // 多日：日界用主色竖线区分（单日只有一根 dayStart，跳过避免重复画）
      if (ctx.isMultiDay) {
        for (const m of ctx.halfHourMarks(r)) {
          if (m.dayStart) line(out, m.x, r.y, m.x, r.y + r.h, 1.4, rgba(PALETTE.neutral));
        }
      }
      // 单日用当日昨收；多日用首日昨收作统一基准，各日价格轴/涨跌幅口径一致
      const pre = ctx.intradayBasePrice ?? ctx.dataset.manifest.preClose;
      let dev = 0;
      for (const p of visible as IntradayPoint[]) dev = Math.max(dev, Math.abs(p.price - pre) / pre, Math.abs(p.avgPrice - pre) / pre);
      for (const p of [...ctx.openAuction, ...ctx.closeAuction]) dev = Math.max(dev, Math.abs(p.virtualPrice - pre) / pre);
      dev = Math.max(dev * 1.05, 0.005);
      const lo = pre * (1 - dev), hi = pre * (1 + dev);
      ctx.setPriceScale({ min: lo, max: hi, pre, dev, symmetrical: true });
      y = makeScale(lo, hi, top, bottom, 0);
      this.priceY = y;

      const zeroY = y(pre);
      dashedH(out, pr.x, pr.x + pr.w, zeroY, 1.3, rgba(PALETTE.neutral));   // 0 轴（昨收）虚线

      // 右侧挂单量柱：把全景盘口各价位挂单量按主图 y 轴分桶聚合，
      // 从绘图区右边缘向左画半透明横柱，与价格刻度天然对齐（仅分时模式）。
      const pano = ctx.dataset.depthFull as DepthBookSnapshot | null;
      if (pano && hi > lo) {
        const BINS = 64, binH = (bottom - top) / BINS;
        const maxW = Math.min(120, pr.w * 0.2);
        const bins = Array.from({ length: BINS }, () => ({ bid: 0, ask: 0 }));
        const put = (price: number, volume: number, key: 'bid' | 'ask') => {
          const py = y(price);
          if (py < top || py > bottom) return;
          bins[Math.min(BINS - 1, Math.floor((py - top) / binH))][key] += volume;
        };
        pano.bids.forEach((d: DepthLevel) => put(d.price, d.volume, 'bid'));
        pano.asks.forEach((d: DepthLevel) => put(d.price, d.volume, 'ask'));
        let peak = 1;
        for (const b of bins) peak = Math.max(peak, b.bid, b.ask);
        const right = pr.x + pr.w;
        bins.forEach((b, i) => {
          const cy = top + (i + 0.5) * binH;
          const bh = Math.max(1, binH * 0.45);   // 细条：只占桶高约一半，条间留白
          // 未启用 alpha 混合，用主题涨跌色与背景预混的低饱和底色；sqrt 归一化让小档位也可见
          if (b.bid > 0) {
            const w = Math.sqrt(b.bid / peak) * maxW;
            hbar(out, right - w, cy, w, bh, softColor(PALETTE.up));
          }
          if (b.ask > 0) {
            const w = Math.sqrt(b.ask / peak) * maxW;
            hbar(out, right - w, cy, w, bh, softColor(PALETTE.down));
          }
        });
      }

      const pricePts: number[][] = [], avgPts: number[][] = [], dayKeys: string[] = [];
      // 历史分时播放：只绘制到播放头（右侧留白，x 轴仍覆盖全日）；
      // 纵轴 dev 仍按完整 visible 计算，播放推进时价格轴不跳动。
      const ph = ctx!.playhead;
      (visible as IntradayPoint[]).forEach((p0, i) => {
        const gi = ctx!.viewport.start + i;
        if (ph != null && gi > ph) return;
        // 播放头所在分钟用分钟内快照（每 3 秒一帧），价格线末端逐帧推进
        const p = gi === ph ? (ctx!.pointAt(gi) ?? p0) : p0;
        const x = ctx!.xForIndex(gi, r);
        pricePts.push([x, y(p.price)]);
        avgPts.push([x, y(p.avgPrice)]);
        dayKeys.push(p.tradeDate || ctx!.dataset!.manifest.tradeDate);
      });
      // 多日：日界处断开折线，避免把「前日收盘 → 次日开盘」画成一根垂直连线
      const drawSegments = (pts: number[][], width: number, color: readonly number[]) => {
        let seg: number[][] = [];
        for (let i = 0; i < pts.length; i += 1) {
          if (i > 0 && dayKeys[i] !== dayKeys[i - 1]) {
            if (seg.length > 1) polyline(out, seg, width, color);
            seg = [];
          }
          seg.push(pts[i]);
        }
        if (seg.length > 1) polyline(out, seg, width, color);
      };
      drawSegments(pricePts, 1.6, rgba(PALETTE.chipLoss));
      drawSegments(avgPts, 1.4, rgba(PALETTE.avg));
    } else {
      // K 线时间轴日期刻度标志：与 overlayText 的 6 等分标签同源，在底部轴带画短竖线，
      // 标出每个日期标签对应的精确刻度位置（标签因边界钳制可偏移，标志始终在真实 x）。
      const tickBars = ctx.getBars();
      const tickColor = rgba(PALETTE.textMuted);
      for (let i = 0; i <= 5; i += 1) {
        const bi = Math.min(tickBars.length - 1,
          ctx.viewport.start + Math.round((ctx.visibleCount() - 1) * i / 5));
        const tx = ctx.xForIndex(bi, r);
        line(out, tx, r.y + r.h - 22, tx, r.y + r.h - 17, 1.2, tickColor);
      }
      const curve = ctx.isCurveMode();
      let lo = Infinity, hi = -Infinity;
      for (const b of visible as Bar[]) {
        if (curve) { lo = Math.min(lo, b.close); hi = Math.max(hi, b.close); }
        else { lo = Math.min(lo, b.low); hi = Math.max(hi, b.high); }
      }
      if (curve && lo === hi) { lo -= 1; hi += 1; }
      // 均线由 ChartContext.maConfig 驱动，可任意添加 / 改周期 / 改颜色
      // 高周期根数少时缩短 MA 周期，保证均线不会全为 null（信息栏同步显示实际参数）
      const barsAll = ctx.getBars();
      const maPeriods = adaptiveMAPeriods(ctx.maConfig.map((m) => m.period), barsAll.length);
      const maSeries = maPeriods.map((n, i) => ({
        period: n,
        color: ctx.maConfig[i]?.color || ctx.maConfig[ctx.maConfig.length - 1]?.color || PALETTE.avg,
        data: (ctx.compute.indicator('MA', barsAll, { n }) as IndicatorResult).values,
      }));
      for (const s of maSeries) {
        if (curve) break;   // 压缩曲线只画一条收盘价线，不带均线
        for (const v of s.data.slice(ctx.viewport.start, ctx.viewport.end)) {
          if (v.value == null) continue;
          lo = Math.min(lo, v.value); hi = Math.max(hi, v.value);
        }
      }
      ctx.setPriceScale({ min: lo, max: hi });
      y = makeScale(lo, hi, top, bottom);
      this.priceY = y;
      // 分钟级高周期可能只剩 2~4 根，限制单根最大宽度避免蜡烛被拉满整屏
      const bw = Math.min(24, Math.max(1, (pr.w / ctx.visibleCount()) * 0.68));
      // 跳空缺口：低饱和预混色带 + 上下沿虚线，从缺口 K 线延伸到首次回补处或视口右端。
      // 先于蜡烛绘制避免遮挡；色板与背景预混（WebGL 未启用 alpha 混合），明暗主题自动适配。
      // 分钟级只在同一交易日内检测，排除隔夜不连续造成的假缺口；最多显示最近 6 条。
      const minuteK = periodMeta(ctx.period)?.kind === 'minute';
      const gapBars = ctx.getBars();
      // 工具栏「跳空缺口」开关关闭时不绘制任何缺口带
      const gapList = !curve && ctx.gapsEnabled ? findPriceGaps(gapBars, { withinSameDay: minuteK })
        .filter((g) => g.index < ctx.viewport.end
          && (g.filledAt == null || g.filledAt >= ctx.viewport.start))
        .slice(-6) : [];
      for (const g of gapList) {
        const yTop = Math.min(y(g.upper), y(g.lower));
        const yBottom = Math.max(y(g.upper), y(g.lower));
        if (yBottom - yTop < 1) continue;
        const x0 = Math.max(pr.x, ctx.xForIndex(g.index, r) - bw * 0.5);
        const endIdx = g.filledAt == null ? ctx.viewport.end - 1 : Math.min(g.filledAt, ctx.viewport.end - 1);
        // 已回补缺口的带至少 3 根 K 线宽，避免退化成看不清的小色块
        const x1 = Math.max(
          Math.min(pr.x + pr.w, ctx.xForIndex(endIdx, r) + bw * 0.5),
          Math.min(pr.x + pr.w, x0 + bw * 3),
        );
        if (x1 <= x0) continue;
        const fg = g.direction === 'up' ? PALETTE.up : PALETTE.down;
        rect(out, x0, yTop, x1, yBottom, softColor(fg, 0.18));
        const edge = softColor(fg, 0.7);
        dashedH(out, x0, x1, yTop, 1, edge, 8, 4);
        dashedH(out, x0, x1, yBottom, 1, edge, 8, 4);
        line(out, x0, yTop, x0, yBottom, 1, edge);   // 缺口起点竖线
      }
      (visible as Bar[]).forEach((b: Bar, i: number) => {
        if (curve) return;   // 最小级：蜡烛形态让位于收盘价曲线
        const gi = ctx.viewport.start + i;
        const x = ctx.xForIndex(gi, r);
        // 普通 K 线红涨绿跌；涨跌停四态各用独立颜色 + 形状：涨停 / 跌停实心，炸板空心，
        // 并在最高（涨停类）/ 最低（跌停类）外侧加触板短横，颜色相近时也能一眼区分
        const st = b.limitState;
        const color = rgba(st ? PALETTE[st] : (b.close >= b.open ? PALETTE.up : PALETTE.down));
        const w = st ? bw * 1.3 : bw;
        if (st === 'limitUpBroken' || st === 'limitDownBroken') {
          hollowCandle(out, x, y(b.open), y(b.close), y(b.high), y(b.low), w, color);
        } else {
          candle(out, x, y(b.open), y(b.close), y(b.high), y(b.low), w, color);
        }
        if (st) {
          const upSide = st === 'limitUp' || st === 'limitUpBroken';
          limitMark(out, x, upSide ? y(b.high) : y(b.low), w, upSide, color);
        }
      });
      if (curve) {
        // 最小级缩放：仅一条收盘价折线（不保持 K 线形态），颜色随主题深浅适配
        const curvePts: number[][] = [];
        (visible as Bar[]).forEach((b: Bar, i: number) => {
          curvePts.push([ctx.xForIndex(ctx.viewport.start + i, r), y(b.close)]);
        });
        if (curvePts.length > 1) polyline(out, curvePts, 1.6, rgba(PALETTE.link));
      }
      for (const s of maSeries) {
        if (curve) break;
        const pts: number[][] = [];
        s.data.slice(ctx.viewport.start, ctx.viewport.end).forEach((v: IndicatorPoint, i: number) => {
          if (v.value == null) return;
          pts.push([ctx.xForIndex(ctx.viewport.start + i, r), y(v.value)]);
        });
        polyline(out, pts, 1.4, rgba(s.color));
      }
    }

    // hover 虚线 + 定住实线（共用 helper，副图同样调用）
    drawPaneCrosshair(out, ctx, r);
    // 水平十字线以鼠标为中心，与坐标轴定位标签使用同一 y
    if (ctx.pointer && ctx.pointer.y >= r.y && ctx.pointer.y <= r.y + r.h) {
      dashedH(out, pr.x, pr.x + pr.w, ctx.pointer.y, 1, rgba(PALETTE.crosshair), 8, 5);
    }
    return out;
  }

  /** 由鼠标 y 反算价格与涨跌幅，供坐标轴上的定位标签使用 */
  axisValueAt(py: number, ctx: ChartContext) {
    const r = this.rect;
    if (!r || !(ctx.priceScale?.max > ctx.priceScale?.min)) return null;
    const { min, max, pre } = ctx.priceScale as { min: number; max: number; pre?: number };
    const pad = ctx.mode === 'candle' ? 0.08 : 0;
    const top = r.y + 10, bottom = r.y + r.h - 26;
    const lo = min - (max - min) * pad, hi = max + (max - min) * pad;
    const v = hi - ((py - top) / (bottom - top)) * (hi - lo);
    // pre 为统一涨跌幅基准（单日昨收 / 多日末交易日昨收），与右侧百分比刻度同口径
    return { price: v, pct: pre ? ((v - pre) / pre) * 100 : null };
  }

  overlayText(ctx?: ChartContext): OverlayTextItem[] {
    const r = this.rect;
    if (!r || !ctx!.dataset) return [];
    const m = ctx!.dataset!.manifest;
    // 口径统一（P1）：分时涨跌幅按交易日各自昨收（manifest.preCloseByDate）计算，单日 / 多日一致。
    // - 右侧百分比刻度 / 价格轴：用「当前显示（末）交易日」昨收作统一 ref（见 ctx.intradayBasePrice）；
    // - 明细报价：按光标 / 末点所属交易日逐日取基准，末日 2026-11-13 → 1410.27 → +1.772%。
    const baseForDate = (date: string): number =>
      m.preCloseByDate?.[date] ?? ctx!.intradayBasePrice ?? m.preClose;
    // hover 优先；无 hover 时回落到「单击定住的 K 线」，都没有则由 last 显示最新一根
    const idx = ctx!.crosshair ?? ctx!.pinnedCandle ?? null;
    // 播放头处取分钟内快照（时间带秒），页头 / 行情条随每 3 秒一帧联动
    const item = idx != null ? ctx!.pointAt(idx) as unknown as Bar & IntradayPoint & { label?: string } : null;
    const last = ctx!.getSeries()[ctx!.viewport.end - 1] as Bar & IntradayPoint & { label?: string };
    const shown = item || last;
    // 竞价段（集合竞价 / 尾盘竞价）悬停时页头不联动：竞价数据已由竞价气泡展示，页头保持收盘状态
    const shownDate = shown?.tradeDate || m.tradeDate;   // 多日分时用光标所在交易日
    // 分钟级 K 线可跨多个交易日：时间带上交易日（如 2026-11-13 13:10）
    const minuteK = ctx!.mode === 'candle' && periodMeta(ctx!.period)?.kind === 'minute';
    const date = shown
      ? (ctx!.mode === 'candle'
        ? (minuteK ? `${shown.tradeDate} ${shown.label ?? ''}`.trim() : (shown.label || shown.tradeDate))
        : `${shownDate} ${shown.time}`)
      : m.tradeDate;

    // 结构化字段：日期时间只在标题行出现一次；指标拆成固定槽位 + 等宽数字，
    // hover 时只更新数值、不重建结构，避免整段文本重排造成跳动。
    // 复权方式取自 manifest.adjust，不再把「前复权」写死（换后复权/不复权数据集自动跟随）
    const adjustLabel = ({ qfq: '前复权', hfq: '后复权', none: '不复权' } as Record<string, string>)[ctx!.dataset?.manifest?.adjust!] || '';
    const modeLabel = ctx!.mode === 'candle'
      ? `K线${adjustLabel ? `(${adjustLabel})` : ''} · ${PERIOD_LABEL[ctx!.period]}`
      : (ctx!.isMultiDay ? `多日分时 · ${ctx!.getIntradayDays()} 日` : '分时');
    // K 线：每条均线在光标处（无光标取最后一根）的实时值，颜色沿用该均线配置
    const maBars = ctx!.getBars();
    const maAt = ctx!.crosshair ?? ctx!.pinnedCandle ?? (maBars.length - 1);
    const maValues = ctx!.mode === 'candle'
      ? adaptiveMAPeriods(ctx!.maConfig.map((x: MAConfig) => x.period), maBars.length).map((n, i) => {
        const cfg = ctx!.maConfig[i] || {};
        const v = (ctx!.compute.indicator('MA', maBars, { n }) as IndicatorResult).values[maAt];
        return {
          label: `MA${n}`, value: v?.value != null ? v.value.toFixed(2) : '—',
          color: cfg.color || PALETTE.text,
        };
      }) : [];
    // 涨跌停价：分时按当前显示交易日的昨收，K 线按当前 K 线的昨收（前一根收盘）；
    // 比例优先用注入的 limitRate，否则按标的判定。hover / 定住切换数据点时随之联动。
    // 分钟 K 的 preClose 是上一根收盘，涨跌停须按该交易日昨收计算
    const limitBase = ctx!.mode === 'candle' && !minuteK
      ? ((shown as Bar).preClose || baseForDate(shownDate) || m.preClose)
      : (baseForDate(shownDate) || m.preClose);
    const lim = limitPricesFor(limitBase, m.symbol, m.name, m.limitRate,
      m.limitPricesByDate?.[shownDate] ?? null);
    const limitMetrics: HeadMetric[] = [
      { label: '涨停', value: lim.up.toFixed(2), tone: 'up', width: lim.up.toFixed(2).length },
      { label: '跌停', value: lim.down.toFixed(2), tone: 'down', width: lim.down.toFixed(2).length },
    ];
    // 头部行情的展示口径（万级 1 位小数、千分位分组、单位后缀）收口在 algorithms/format，与历史分时页头共用
    let metrics: HeadMetric[] = [], note = '';
    let since: { pct: number; periods: number } | null = null;
    if (ctx!.mode === 'candle') {
      // K 线明细：开 / 高 / 低 / 量比 / 换手 / 成交量 / 成交额 / 涨停 / 跌停
      // 收盘价与涨跌幅已由第一行的强调报价承担，明细里不再重复
      const b = item || last;
      // 量比：日 K 及以上为「本根量 ÷ 前 5 根均量」，分钟 K 为标准量比；两种口径共用标签「量比」
      // （当日截至本根的每分钟均量 ÷ 前 5 日每分钟均量，algorithms/minute-bars）
      const vr = minuteK
        ? (b as Bar & { volumeRatio?: number }).volumeRatio
        : (ctx!.compute.indicator('VOL_RATIO', maBars, { n: 5 }) as IndicatorResult).values[maAt]?.value;
      // 分钟 K 单根换手常 < 0.01%，按量级保留 3 位小数，避免恒显示 0.00%
      const turn = turnoverRateOf(b.volume, m.floatShares);
      // 着色基准与第一行涨跌幅一致：K 线取该根前收（日 K 昨收、分钟 K 上一根收盘），
      // 开 / 高 / 低据此高开红色、低开绿色；量额随本根阴阳（收 ≥ 开红、否则绿）
      const base = (b as Bar).preClose || baseForDate(shownDate) || m.preClose;
      const side = b.close - b.open;
      // 至今：光标所在 K 线的昨收（前一根收盘）→ 最新一根收盘的涨跌幅，周期为含两端的 K 线根数；
      // 只在划过 K 线时给出，显示在页头当前价之后（未划过隐藏）
      since = idx != null ? returnToLatest(maBars, idx) : null;
      // 槽宽按本序列可能的最长内容定（价格位数取全序列最高价），同一数据集内固定，划过不跳动
      const priceW = Math.max(...maBars.map((x) => x.high)).toFixed(2).length;
      metrics = [
        { label: '开', value: b.open.toFixed(2), width: priceW, tone: toneUpDown(b.open - base) },
        { label: '高', value: b.high.toFixed(2), width: priceW, tone: toneUpDown(b.high - base) },
        { label: '低', value: b.low.toFixed(2), width: priceW, tone: toneUpDown(b.low - base) },
        { label: '收', value: b.close.toFixed(2), width: priceW, tone: toneUpDown(b.close - base) },
        { label: '量比', value: vr != null ? vr.toFixed(2) : '—', width: 5,
          tone: vr != null ? toneUpDown(vr - 1) : undefined },
        { label: '换', value: `${turn.toFixed(minuteK && turn < 0.1 ? 3 : 2)}%`, width: 6.5 },
        { label: '量', value: fmtHeadQty(b.volume), tone: toneUpDown(side) },
        { label: '额', value: fmtHeadMoney(b.amount ?? 0), tone: toneUpDown(side) },
        ...limitMetrics,
      ];
      const pinned = ctx!.pinnedCandle != null && ctx!.crosshair == null;
      note = pinned ? '已定住 · 单击其他 K 线切换'
        : !item ? '最新 · 划过图表查看明细' : (b.limitState ? LIMIT_LABEL[b.limitState] : '');
    } else {
      // 分时明细：今日最高 / 最低 / 均价 / 成交量 / 成交额 / 换手率 / 涨停 / 跌停
      const p = item || last;
      // 今日高/低取当日日 K 的 high/low：它含盘中瞬时极值与集合竞价，
      // 比按每分钟分时点取 max/min 更贴近行情软件显示的当日最高/最低价。
      const daily = ctx!.dataset?.bars || [];
      // 多日时「今日高/低」应对应光标所在交易日，而不是数据集最后一天
      const pointDate = p.tradeDate || m.tradeDate;
      const today = ctx!.isMultiDay && pointDate
        ? (daily.find((b: Bar) => b.tradeDate === pointDate) || daily[daily.length - 1] || {})
        : (daily[daily.length - 1] || {});
      // 分时同口径：价格类相对该交易日昨收；量额随现价涨跌方向；换手率保持中性
      const iBase = baseForDate(pointDate) || m.preClose;
      const dir = (p.price ?? m.close) - iBase;
      // 收盘时刻由 manifest.session 决定；序列尚未走到收盘时刻时「收」显示 -
      const end = ctx!.dataset?.manifest?.session?.at?.(-1)?.close || TIME.SESSION_END;
      const series = ctx!.getSeries();
      const lastPt = series[series.length - 1] as IntradayPoint | undefined;
      const closed = !!lastPt && (lastPt.time || '').slice(0, 5) >= end;
      const openPrice = (today as Bar).open ?? m.close;
      const closePrice = (today as Bar).close ?? p.price ?? m.close;
      metrics = [
        { label: '高', value: ((today as Bar).high ?? m.close).toFixed(2),
          tone: toneUpDown(((today as Bar).high ?? m.close) - iBase) },
        { label: '低', value: ((today as Bar).low ?? m.close).toFixed(2),
          tone: toneUpDown(((today as Bar).low ?? m.close) - iBase) },
        { label: '均', value: (p.avgPrice ?? m.close).toFixed(2), tone: 'avg' },
        { label: '开', value: openPrice.toFixed(2), tone: toneUpDown(openPrice - iBase) },
        { label: '量', value: fmtHeadQty(p.volume ?? 0), tone: toneUpDown(dir) },
        { label: '额', value: fmtHeadMoney(p.amount ?? 0), tone: toneUpDown(dir) },
        { label: '换', value: `${turnoverRateOf(p.cumulativeVolume ?? 0, m.floatShares).toFixed(2)}%` },
        { label: '收', value: closed ? closePrice.toFixed(2) : '-',
          tone: closed ? toneUpDown(closePrice - iBase) : undefined },
        ...limitMetrics,
      ];
      if (!item) note = '最新 · 划过图表查看明细';
      else if (ctx!.pinnedCandle != null && ctx!.crosshair == null) note = '已定住 · 单击其他位置切换';
    }
    // 强调报价：当前价 / 涨跌额 / 涨跌幅，随光标实时联动
    const qBase = item || last;
    const quote = ctx!.mode === 'candle'
      ? (() => {
        const chg = qBase.change ?? 0;
        const pre = qBase.preClose ?? qBase.close - chg;
        return { price: qBase.close.toFixed(2), change: chg, pct: qBase.pctChg ?? 0, up: chg >= 0, base: pre.toFixed(2) };
      })()
      : (() => {
        // 多日：按光标 / 末点所属交易日逐日取昨收（末日 2026-11-13 → +1.772%，与单日一致）；
        // 单日点无 tradeDate 时回退 m.tradeDate，等价原 intradayBasePrice 口径。
        const base = baseForDate(qBase.tradeDate || m.tradeDate);
        const px = qBase.price ?? m.close, chg = px - base;
        return { price: px.toFixed(2), change: chg, pct: chg / base * 100, up: chg >= 0, base: base.toFixed(2) };
      })();
    // 四色涨跌停图例改由头部 DOM 渲染，不再画在主图左上角
    const legend = ctx!.mode === 'candle' && ctx!.period === '1d' ? [
      { text: '涨停', color: PALETTE.limitUp },
      { text: '跌停', color: PALETTE.limitDown },
      { text: '涨停炸板', color: PALETTE.limitUpBroken, hollow: true },
      { text: '跌停炸板', color: PALETTE.limitDownBroken, hollow: true },
    ] : [];
    ctx!.emit(CHART_EVENTS.HEAD_CHANGE, {
      name: m.name, symbol: m.symbol, modeLabel, datetime: date,
      maValues, legend, metrics, quote, note, active: !!item, since,
    });
    const width = ctx!.plotWidth(r);   // 分时模式避开右端尾盘竞价段
    if (ctx!.mode === 'candle') {
      const { min, max } = ctx!.priceScale;
      // K 线时间轴：可见区间等分取 5 档，显示当前周期的 label（周/月/季/年/分钟）
      const bars = ctx!.getBars();
      const kpr = ctx!.plotRect(r);
      const ktimes: OverlayTextItem[] = [];
      for (let i = 0; i <= 5; i += 1) {
        const bi = Math.min(bars.length - 1,
          ctx!.viewport.start + Math.round((ctx!.visibleCount() - 1) * i / 5));
        const bar = bars[bi] as Bar & { label?: string };
        if (!bar) continue;
        const x = ctx!.xForIndex(bi, r);
        const minuteAxis = periodMeta(ctx!.period)?.kind === 'minute';
        const text = ctx!.period === '1d' ? bar.tradeDate.slice(5)
          : minuteAxis ? `${bar.tradeDate.slice(5)} ${bar.label ?? ''}`.trim()
            : (bar.label || bar.tradeDate.slice(5));
        // 标签严格以刻度 x 为中心：按实际文字半宽（日 K ≈15.5、分钟 ≈30）定位；
        // 绘图区两侧留白（AXIS_GUTTER_L/R）足够容纳，故不再做边界钳制避免中心偏移。
        const half = minuteAxis ? 30 : 15.5;
        ktimes.push({ x: x - half, y: r.y + r.h - 16, text, color: PALETTE.textMuted });
      }
      // 跳空缺口标签：方向 / 价格区间 / 是否回补，只标视口内最近 3 条并做纵向避让
      const gapLabels: OverlayTextItem[] = [];
      // 与 buildGeometry 的色带共用同一价格→y 映射；缩放后两者始终同步
      const gy = this.priceY ?? makeScale(min, max, r.y + 10, r.y + r.h - 26);
      const gapMinute = periodMeta(ctx!.period)?.kind === 'minute';
      const gapItems = !ctx!.isCurveMode() && ctx!.gapsEnabled ? findPriceGaps(bars, { withinSameDay: gapMinute })
        .filter((g) => g.index < ctx!.viewport.end
          && (g.filledAt == null || g.filledAt >= ctx!.viewport.start))
        .slice(-3) : [];
      const placed: Array<{ x: number; y: number }> = [];
      const LABEL_W = 190;   // 标签估算宽度，用于重叠判定
      for (const g of gapItems) {
        // 右边界预留 200px：标签含价格区间与回补后缀，避免压到右侧价格刻度 / 筹码峰
        const gx = Math.max(kpr.x + 4, Math.min(kpr.x + kpr.w - 200,
          ctx!.xForIndex(Math.max(g.index, ctx!.viewport.start), r) + 6));
        const gyTop = Math.min(gy(g.upper), gy(g.lower));
        let ty = Math.max(r.y + 4, Math.min(r.y + r.h - 30, gyTop - 14));
        // 仅当与已放置标签在 x / y 都重叠时才下移；不重叠的标签保持贴住自己的色带，
        // 避免全局 lastY 累加在缩放后把整组标签推离价格带
        for (let guard = 0; guard < 4; guard += 1) {
          const clash = placed.some((q) => Math.abs(q.y - ty) < 16 && Math.abs(q.x - gx) < LABEL_W);
          if (!clash) break;
          ty = Math.min(r.y + r.h - 30, ty + 18);
        }
        placed.push({ x: gx, y: ty });
        gapLabels.push({
          x: gx, y: ty,
          text: `跳空${g.direction === 'up' ? '↑' : '↓'} ${g.lower.toFixed(2)}–${g.upper.toFixed(2)}`
            + (g.filledAt != null ? '·已补' : ''),
          color: g.direction === 'up' ? PALETTE.up : PALETTE.down, bar: true,
        });
      }
      // K 线：左右都显示价格刻度
      return [...ktimes, ...gapLabels,
        ...axisScaleText(r, r.w, min, max,
          { count: 5, rightWidth: 58, skipLeftLast: true, skipRightLast: true })];
    }
    const { min, max, pre } = ctx!.priceScale as { min: number; max: number; pre?: number };
    // 时间轴统一基线 y=mainH-14：竞价段 9:15/9:20、连续竞价半小时刻度、收盘 15:00 同一行。
    // 所有标签一律以刻度线为中心（x = 刻度 x - 文本半宽）；11:30/13:00 取两刻度中点，
    // 15:00 用收盘数据点中心，不再做左 / 右贴边特例。
    const times: OverlayTextItem[] = [];
    const marks = ctx!.halfHourMarks(r);
    if (ctx!.isMultiDay) {
      // 多日：只在每个交易日起点标日期（MM/DD），避免 5 日重复半小时标签挤成一团
      for (const m of marks) {
        if (!m.dayStart) continue;
        const d = String(m.tradeDate || '');
        times.push({ x: m.x + 4, y: r.y + r.h - 16, text: d.slice(5), color: PALETTE.textMuted });
      }
    } else {
      for (const m of marks) {
        if (m.time === '13:00') continue;
        if (m.time === '11:30') {
          const pm = marks.find((k) => k.time === '13:00');
          const center = pm ? (m.x + pm.x) / 2 : m.x;   // 11:30 与 13:00 两刻度正中间（||）
          // 以「/」本身对齐中点：11:30 宽约 27.56 + '/' 半宽 1.71 @ 11px system-ui，
          // 比整串半宽更精确，保证 / 与中间的 || 垂直对齐。
          times.push({ x: center - NOON_SLASH_OFFSET, y: r.y + r.h - 16, text: '11:30/13:00', color: PALETTE.textMuted });
          continue;
        }
        times.push({ x: m.x - 14, y: r.y + r.h - 16, text: m.time, color: PALETTE.textMuted });
      }
      const last = ctx!.getSeries().length - 1;
      times.push({ x: ctx!.xForIndex(last, r) - 14, y: r.y + r.h - 16, text: '15:00', color: PALETTE.textMuted });
    }
    // 口径统一：分时 pre 由 ctx.intradayBasePrice（单日昨收 / 多日末交易日昨收）每帧写入，
    // 右侧百分比刻度以它为统一 ref，单日与多日一致；pre 缺失时回退到该基准，避免除零/NaN。
    const ref = pre ?? baseForDate(m.tradeDate);
    // 右侧百分比刻度：以统一 ref（末交易日昨收）换算，多日与单日口径一致
    const pctFmt = (v: number) => {
      const p = ((v - ref) / ref) * 100;
      return `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
    };
    // 分时：左边价格刻度、右边百分比刻度（0 轴居中单独标注）
    // 分时价格轴 top..bottom 与 pane 等分网格不同源：按网格线 y 反算数值，
    // 文字值与水平线严格对应；最下一档百分比上移到绘图区内侧底部，避开时间轴带的 15:00。
    const axisTop = r.y + 10, axisBottom = r.y + r.h - 26;
    const valueAt = (y: number): number => max - ((y - axisTop) / (axisBottom - axisTop)) * (max - min);
    return [...times,
      ...axisScaleText(r, width, min, max, {
        count: 5, leftX: AXIS_GUTTER_L - 6, rightFmt: pctFmt, skipLeftLast: true,   // 左刻度右对齐全局栏右边缘
        // 最下档文字中心正落在价格轴下端（对应 lo / 端点百分比），底边刚好在时间轴带上方
        valueAt, lastY: axisBottom - 7.7,
        rightColor: (v: number) => (v > ref + 1e-6 ? PALETTE.up : (v < ref - 1e-6 ? PALETTE.down : PALETTE.textMuted)),   // 红涨绿跌，基准为统一 ref
      }),
      // 0 轴虚线的 y 与价格映射同源，文字中心精确落在虚线上
      { x: r.x + r.w - AXIS_GUTTER_R + 6,
        y: axisTop + ((max - ref) / (max - min)) * (axisBottom - axisTop) - 7.7,
        text: '0.00%', color: PALETTE.textMuted },
    ];
  }
}

// 标签注册统一由 src/index.ts 的 defineAll() 显式负责，本模块保持无副作用
