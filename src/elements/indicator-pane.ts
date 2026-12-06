// 通用指标副图：一个组件通过 indicator 属性注册 VOL / AMOUNT / MACD / KDJ / VOL_RATIO。
// 分时模式下 VOL/AMOUNT 切换为分时增量口径，其余指标仍按日线口径显示（并在标题标注）。
import { PaneElement, paneBg, axisScaleText, subplotRows } from './pane-base';
import { rgba, rect, line, dashedH, polyline, makeScale } from '../gl/geometry';
import { PALETTE, AXIS_GUTTER_L } from '../types';
import { adaptiveMAPeriods } from '../core/indicator-params';
import { intradayVolumeRatioSeries } from '../compute/indicators';
import { pickUnit } from '../algorithms/format';
import { getSubplotIndicator, subplotAvailableIn } from '../core/subplot-indicators';
import type { ChartContext } from '../core/chart-context';
import { drawPaneCrosshair } from './pane-crosshair';
import type { Bar, IntradayPoint, OverlayTextItem } from '../types';

interface IndicatorPoint {
  value: number | null;
  up?: boolean;
  prev?: number;
  alt?: number | null;
  /** multi-line 渲染器：多条同轴曲线的同一时刻取值 */
  lines?: (number | null)[];
  macd?: number | null; dif?: number | null; dea?: number | null;
  k?: number; d?: number; j?: number;
  [key: string]: unknown;
}
interface IndicatorResult {
  type: string;
  values: IndicatorPoint[];
}
interface AxisState {
  lo: number; hi: number; name: string; top: number; bottom: number; pad: number;
  unit?: { d: number; u: string; dec: number };
}

export class IndicatorPane extends PaneElement {
  declare axis: AxisState | undefined;
  static get observedAttributes() { return ['indicator', 'height']; }

  buildGeometry(ctx: ChartContext) {
    const r = this.rect;
    if (!r || !ctx.dataset) return [];
    const out: number[] = [];
    // 副图加高后网格随之加密，避免只剩 1 个副图时刻度被拉得过稀
    const rows = subplotRows(r.h);
    paneBg(out, r, rows, ctx.leftInset());
    const name = (this.getAttribute('indicator') || 'VOL').toUpperCase();
    const isIntraday = ctx.mode === 'intraday';
    // 扩展副图（注册表）：当前模式不适用时只保留背景网格
    const ext = getSubplotIndicator(name);
    if (ext && !subplotAvailableIn(ext, ctx.mode)) { this.axis = undefined; return out; }
    // 半小时竖网格与主图共用同一组 x，保证主副图上下对齐
    if (isIntraday) {
      const gc = rgba(PALETTE.grid);
      for (const m of ctx.halfHourMarks(r)) line(out, m.x, r.y, m.x, r.y + r.h, 1, gc);
    }
    let res: IndicatorResult, vis: IndicatorPoint[];
    let liveExt = false;   // 扩展副图提供了当前分钟的实时值（见 SubplotIndicatorDef.livePoint）

    if (ext) {
      // 扩展指标：描述符给出与主图序列等长的 series，副图只做视口裁剪与通用绘制
      res = ext.series(ctx) as IndicatorResult;
      vis = res.values.slice(ctx.viewport.start, ctx.viewport.end);
      // 播放中当前分钟未走完：描述符提供分钟内实时值时用它替换该点，曲线随每 3 秒一帧推进
      const ph0 = ctx.playhead;
      if (isIntraday && ext.livePoint && ctx.playheadLive && ctx.playheadPartial && ph0 != null
        && ph0 >= ctx.viewport.start && ph0 < ctx.viewport.end) {
        const lp = ext.livePoint(ctx, ph0, ctx.playheadPartial);
        if (lp) {
          vis = vis.slice();
          vis[ph0 - ctx.viewport.start] = { ...vis[ph0 - ctx.viewport.start], ...lp } as IndicatorPoint;
          liveExt = true;
        }
      }
    } else if (isIntraday && name === 'VOL_RATIO') {
      // 分时量比曲线：逐点按当日累计开市分钟归一化，不再拿日线序列末 N 个凑数
      const pts = ctx.getSeries() as IntradayPoint[];
      const daily = ctx.dataset?.bars || [];
      const prev5 = daily.slice(-6, -1);
      const avg5Daily = prev5.length
        ? prev5.reduce((s: number, b: Bar) => s + (b.volume || 0), 0) / prev5.length : 0;
      res = { type: 'line', values: intradayVolumeRatioSeries(pts, avg5Daily) };
      vis = res.values.slice(ctx.viewport.start, ctx.viewport.end);
    } else if (isIntraday && (name === 'VOL' || name === 'AMOUNT')) {
      // 播放中当前分钟的量额柱用分钟内快照逐帧增长
      const pts = (ctx.playheadPartial
        ? ctx.getSeries().map((_, i) => ctx.pointAt(i)!)
        : ctx.getSeries()) as IntradayPoint[];
      const key = name === 'VOL' ? 'volume' : 'amount';
      const pre = ctx.intradayBasePrice ?? ctx.dataset.manifest.preClose;
      res = { type: 'bar', values: pts.map((p, i) => {
        // 多日日界处不与前一日 15:00 价比，改用首日昨收兜底
        const sameDay = i > 0 && (!p.tradeDate || !pts[i - 1].tradeDate
          || p.tradeDate === pts[i - 1].tradeDate);
        return { value: p[key], up: sameDay ? p.price >= pts[i - 1].price : p.price >= pre };
      }) };
      vis = res.values.slice(ctx.viewport.start, ctx.viewport.end);
    } else {
      const bars = ctx.getBars();
      const indParams = name === 'MACD' ? ctx.getMACDParams() : {};
      res = ctx.compute.indicator(name === 'VOL_RATIO' ? 'VOL_RATIO' : name, bars, indParams) as IndicatorResult;
      vis = isIntraday
        ? res.values.slice(Math.max(0, res.values.length - ctx.visibleCount()))
        : res.values.slice(ctx.viewport.start, ctx.viewport.end);
    }
    if (!vis.length) return out;
    // 历史分时播放：纵轴仍按完整 vis 计算（不随播放跳动），只跳过播放头之后的绘制。
    const ph = ctx.playhead;
    // 当前分钟尚未走完（有分钟内快照）时，只有量额柱能逐帧增长；
    // 其余指标按已完成分钟绘制，避免用整分钟数据提前「泄露」未来值。
    const liveBar = isIntraday && (name === 'VOL' || name === 'AMOUNT' || liveExt);
    const shown = (i: number): boolean => {
      if (ph == null || !isIntraday) return true;
      const gi = ctx.viewport.start + i;
      return gi < ph || (gi === ph && (!ctx.playheadLive || liveBar));
    };

    const top = r.y + 12, bottom = r.y + r.h - 8;
    const pr = ctx.plotRect(r);       // 数据只画在中间绘图区
    const bw = Math.min(24, Math.max(1, (pr.w / vis.length) * 0.68));
    const xAt = (i: number) => isIntraday
      ? pr.x + ((i + 0.5) / vis.length) * pr.w
      : ctx.xForIndex(ctx.viewport.start + i, r);

    if (res.type === 'bar') {
      // 量额副图叠加 MA5 / MA10 量均线（仅 K 线模式；分时增量口径不适用日线均线）
      const field = name === 'VOL' ? 'volume' : 'amount';
      const maBars = ctx.getBars();
      const maColors = [PALETTE.avg, PALETTE.chipLoss];
      const maLines = (!isIntraday && (name === 'VOL' || name === 'AMOUNT'))
        ? adaptiveMAPeriods([5, 10], maBars.length).map((n, i) => ({
          n, color: maColors[i % maColors.length],
          vals: (ctx.compute.indicator('MA', maBars, { n, field }) as IndicatorResult).values,
        }))
        : [];
      let hi = 0;
      for (const v of vis) hi = Math.max(hi, Math.abs(v.value!));
      for (const m of maLines) {
        for (const v of m.vals.slice(ctx.viewport.start, ctx.viewport.end)) {
          if (v.value != null) hi = Math.max(hi, v.value);
        }
      }
      // 分时模式：若第一个副图是成交量，与竞价列 / 尾盘段共用同一纵轴上限（类型可编辑）
      if (isIntraday && name === 'VOL' && ctx.firstSubPane === this) hi = ctx.volumeScaleHi();
      const y = makeScale(0, hi || 1, top, bottom, 0.02);
      this.axis = { lo: 0, hi: hi || 1, name, top, bottom, pad: 0.02 };
      line(out, pr.x, bottom, pr.x + pr.w, bottom, 1, rgba(PALETTE.grid));   // 0 值基线，与竞价量区底线同高
      vis.forEach((v, i) => {
        if (!shown(i)) return;
        const x = xAt(i);
        rect(out, x - bw / 2, y(v.value!), x + bw / 2, bottom, rgba(v.up ? PALETTE.up : PALETTE.down, 0.85));
      });
      for (const m of maLines) {
        const pts: number[][] = [];
        m.vals.slice(ctx.viewport.start, ctx.viewport.end).forEach((v: IndicatorPoint, i: number) => {
          if (v.value == null) return;
          pts.push([xAt(i), y(v.value)]);
        });
        polyline(out, pts, 1.3, rgba(m.color));
      }
    } else if (res.type === 'macd') {
      let lo = Infinity, hi = -Infinity;
      // 预热期为 null：不参与纵轴归一化，也不绘制（通达信在预热段留空）
      for (const v of vis) {
        for (const val of [v.dif, v.dea, v.macd]) {
          if (val == null || !Number.isFinite(val)) continue;
          lo = Math.min(lo, val); hi = Math.max(hi, val);
        }
      }
      if (!Number.isFinite(lo)) { lo = -1; hi = 1; }
      const y = makeScale(lo, hi, top, bottom);
      this.axis = { lo, hi, name: 'MACD', top, bottom, pad: 0.08 };
      const zero = y(0);
      line(out, pr.x, zero, pr.x + pr.w, zero, 1, rgba(PALETTE.grid));
      vis.forEach((v, i) => {
        if (!shown(i)) return;
        if (v.macd == null) return;
        const x = xAt(i);
        rect(out, x - bw / 2, Math.min(zero, y(v.macd)), x + bw / 2, Math.max(zero, y(v.macd)), rgba(v.macd >= 0 ? PALETTE.up : PALETTE.down));
      });
      for (const key of ['dif', 'dea']) {
        const pts: number[][] = [];
        vis.forEach((v, i) => {
        if (!shown(i)) return; if (v[key] != null) pts.push([xAt(i), y(v[key] as number)]); });
        polyline(out, pts, 1.3, rgba(key === 'dif' ? PALETTE.avg : PALETTE.chipLoss));
      }
    } else if (res.type === 'multi-line') {
      let lo = Infinity, hi = -Infinity;
      for (const v of vis) { lo = Math.min(lo, v.k!, v.d!, v.j!); hi = Math.max(hi, v.k!, v.d!, v.j!); }
      const y = makeScale(lo, hi, top, bottom);
      this.axis = { lo, hi, name: 'KDJ', top, bottom, pad: 0.08 };
      const colors: Record<string, string> = { k: PALETTE.avg, d: PALETTE.chipLoss, j: PALETTE.up };
      for (const key of ['k', 'd', 'j']) {
        const pts = vis.flatMap((v, i) => shown(i) ? [[xAt(i), y(v[key] as number)]] : []);
        polyline(out, pts, 1.3, rgba(colors[key]));
      }
    } else if (res.type === 'compare') {
      // 通用对照渲染器：当前实线 + 对照半透明曲线，共用同一纵轴上限
      let hi = 0;
      for (const v of vis) hi = Math.max(hi, v.value ?? 0, v.prev ?? 0);
      const y = makeScale(0, hi || 1, top, bottom, 0.02);
      this.axis = { lo: 0, hi: hi || 1, name: ext?.axisUnit ?? name, top, bottom, pad: 0.02 };
      line(out, pr.x, bottom, pr.x + pr.w, bottom, 1, rgba(PALETTE.grid));
      const curPts: number[][] = [], prevPts: number[][] = [];
      vis.forEach((v, i) => {
        if (!shown(i)) return;
        const x = xAt(i);
        if (v.value != null) curPts.push([x, y(v.value)]);
        prevPts.push([x, y(v.prev ?? 0)]);
      });
      polyline(out, prevPts, 1.3, rgba(PALETTE.chipLoss, 0.85));
      polyline(out, curPts, 1.5, rgba(PALETTE.avg));
    } else if (res.type === 'zero-line' || res.type === 'net-bar') {
      // 通用 0 轴渲染器：正值红、负值绿（A 股涨红跌绿）。
      // net-bar 纵轴关于 0 对称（0 轴在中线，红柱向上、绿柱向下）；zero-line 取「数据范围 ∪ 0」，
      // 曲线占满高度、0 轴按实际位置画出（累计曲线常长时间偏向一侧，对称会浪费一半高度）。
      let lo = 0, hi = 0;
      for (const v of vis) if (v.value != null) { lo = Math.min(lo, v.value); hi = Math.max(hi, v.value); }
      if (res.type === 'net-bar') { const m = Math.max(-lo, hi); lo = -m; hi = m; }
      if (hi - lo <= 0) { lo = -1; hi = 1; }
      const y = makeScale(lo, hi, top, bottom, 0.06);
      this.axis = { lo, hi, name: ext?.axisUnit ?? name, top, bottom, pad: 0.06 };
      const zero = y(0);
      line(out, pr.x, zero, pr.x + pr.w, zero, 1, rgba(PALETTE.grid));
      const up = rgba(PALETTE.up), down = rgba(PALETTE.down);
      if (res.type === 'net-bar') {
        vis.forEach((v, i) => {
        if (!shown(i)) return;
          if (v.value == null || v.value === 0) return;
          const x = xAt(i);
          rect(out, x - bw / 2, Math.min(zero, y(v.value)), x + bw / 2, Math.max(zero, y(v.value)),
            v.value > 0 ? up : down);
        });
      } else {
        // 折线按 0 轴分段着色：跨越 0 轴的线段在交点处拆成两段；缺值处断开
        for (let i = 1; i < vis.length; i += 1) {
          if (!shown(i)) break;   // 播放头之后不画（此前漏裁剪：大单净额播放时整天曲线一直显示）
          const a0 = vis[i - 1].value, a1 = vis[i].value;
          if (a0 == null || a1 == null) continue;
          const x0 = xAt(i - 1), x1 = xAt(i);
          if ((a0 >= 0) === (a1 >= 0)) {
            polyline(out, [[x0, y(a0)], [x1, y(a1)]], 1.5, a0 + a1 >= 0 ? up : down);
          } else {
            const xc = x0 + ((x1 - x0) * Math.abs(a0)) / (Math.abs(a0) + Math.abs(a1));
            polyline(out, [[x0, y(a0)], [xc, zero]], 1.5, a0 >= 0 ? up : down);
            polyline(out, [[xc, zero], [x1, y(a1)]], 1.5, a1 >= 0 ? up : down);
          }
        }
      }
    } else if (res.type === 'pair-line') {
      // 通用双线渲染器：value 红、alt 绿，共用纵轴（取两线合并范围）；缺值处断开
      let lo = Infinity, hi = -Infinity;
      for (const v of vis) {
        for (const x of [v.value, v.alt]) if (x != null) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      }
      if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
      if (hi - lo <= 0) { lo -= 1; hi += 1; }
      const y = makeScale(lo, hi, top, bottom);
      this.axis = { lo, hi, name: ext?.axisUnit ?? name, top, bottom, pad: 0.08 };
      const a: number[][] = [], b: number[][] = [];
      vis.forEach((v, i) => {
        if (!shown(i)) return;
        if (v.value != null) a.push([xAt(i), y(v.value)]);
        if (v.alt != null) b.push([xAt(i), y(v.alt)]);
      });
      polyline(out, b, 1.4, rgba(PALETTE.down));
      polyline(out, a, 1.4, rgba(PALETTE.up));
    } else if (ext && res.type === 'multi-series') {
      // 多条同轴曲线（资金博弈：小单绿 / 中单蓝 / 大单黄 / 超大单红），共用同一纵轴
      // 注：内置 KDJ 三线渲染器占用 'multi-line'，扩展类型必须用独立 id
      let lo = Infinity, hi = -Infinity;
      for (const v of vis) for (const x of v.lines ?? []) {
        if (x != null) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      }
      if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
      if (hi - lo <= 0) { lo = 0; hi = Math.max(1, hi * 1.2); }
      const y = makeScale(lo, hi, top, bottom);
      this.axis = { lo, hi, name: ext.axisUnit ?? name, top, bottom, pad: 0.08 };
      const colors = [PALETTE.down, PALETTE.chipLoss, PALETTE.avg, PALETTE.up];
      for (let k = 0; k < colors.length; k += 1) {
        const pts: number[][] = [];
        vis.forEach((v, i) => {
        if (!shown(i)) return;
          const x = v.lines?.[k];
          if (x != null) pts.push([xAt(i), y(x)]);
        });
        polyline(out, pts, 1.4, rgba(colors[k]));
      }
    } else if (ext && res.type === 'line') {
      // 通用折线渲染器（仅扩展指标；内置 VOL_RATIO 仍走下方带 1 基准线的分支）
      let lo = Infinity, hi = -Infinity;
      for (const v of vis) { if (v.value != null) { lo = Math.min(lo, v.value); hi = Math.max(hi, v.value); } }
      if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
      const y = makeScale(lo, hi, top, bottom);
      this.axis = { lo, hi, name: ext.axisUnit ?? name, top, bottom, pad: 0.08 };
      const pts: number[][] = [];
      vis.forEach((v, i) => {
        if (!shown(i)) return; if (v.value != null) pts.push([xAt(i), y(v.value)]); });
      polyline(out, pts, 1.5, rgba(PALETTE.avg));
    } else {
      let lo = Infinity, hi = -Infinity;
      for (const v of vis) { lo = Math.min(lo, v.value!); hi = Math.max(hi, v.value!); }
      lo = Math.min(lo, 1); hi = Math.max(hi, 1);
      const y = makeScale(lo, hi, top, bottom);
      this.axis = { lo, hi, name: 'VOL_RATIO', top, bottom, pad: 0.08 };
      const one = y(1);
      line(out, pr.x, one, pr.x + pr.w, one, 1, rgba(PALETTE.grid));
      polyline(out, vis.flatMap((v, i) => shown(i) ? [[xAt(i), y(v.value!)]] : []), 1.5, rgba(PALETTE.chipLoss));
    }

    // 与主图同源：hover 虚线 + 定住实线，延展到每个指标副图
    drawPaneCrosshair(out, ctx, r);
    // 鼠标所在副图的水平十字线以鼠标为中心
    if (ctx.pointer && ctx.pointer.y >= r.y && ctx.pointer.y <= r.y + r.h) {
      dashedH(out, pr.x, pr.x + pr.w, ctx.pointer.y, 1, rgba(PALETTE.crosshair), 8, 5);
    }
    return out;
  }

  /** 由鼠标 y 反算该副图的指标值，供坐标轴定位标签使用 */
  axisValueAt(py: number) {
    const a = this.axis;
    if (!a || !(a.bottom > a.top)) return null;
    const lo = a.lo - (a.hi - a.lo) * a.pad;
    const hi = a.hi + (a.hi - a.lo) * a.pad;
    const v = hi - ((py - a.top) / (a.bottom - a.top)) * (hi - lo);
    const u = a.unit || { d: 1, u: '', dec: 2 };
    return `${(v / u.d).toFixed(u.dec)}${u.u}`;
  }

  overlayText(ctx?: ChartContext): OverlayTextItem[] {
    const r = this.rect;
    if (!r || !ctx!.dataset) return [];
    // 指标名 / 参数 / MA5 / MA10 / 当前值统一由副图上方的信息栏展示，画布内只保留坐标刻度
    const name = (this.getAttribute('indicator') || 'VOL').toUpperCase();
    const isIntraday = ctx!.mode === 'intraday';
    const ax = this.axis;
    const axName = ax?.name || name;
    // 单位按绝对值最大的一端取（0 轴类指标可能整段为负）
    const { d, u, dec } = pickUnit(Math.max(Math.abs(ax?.lo ?? 0), Math.abs(ax?.hi ?? 0)), axName);
    if (ax) ax.unit = { d, u, dec };   // 供坐标轴定位标签复用同一缩放单位
    const tickFmt = (v: number) => (axName === 'KDJ' ? v.toFixed(0) : (v / d).toFixed(dec));
    // 网格行数与 paneBg 同源；数值按该副图的 makeScale（含 pad 与 top/bottom 留白）反算，
    // 文字中心精确落在对应水平网格线上。
    const rows = subplotRows(r.h);
    const span = (ax?.hi ?? 1) - (ax?.lo ?? 0) || 1;
    const paddedLo = (ax?.lo ?? 0) - span * (ax?.pad ?? 0);
    const paddedHi = (ax?.hi ?? 1) + span * (ax?.pad ?? 0);
    const valueAt = (y: number): number => paddedHi
      - ((y - (ax?.top ?? r.y)) / ((ax?.bottom ?? r.y + r.h) - (ax?.top ?? r.y) || 1)) * (paddedHi - paddedLo);
    return ax ? axisScaleText(r, ctx!.plotWidth(r), ax.lo, ax.hi, {
      gridRows: rows, valueAt,
      // 每条水平网格线都有对应刻度；行数与 paneBg 同源，间隔至少 r.h/8 且不超过 8 档
      count: rows,
      leftFmt: tickFmt, rightFmt: tickFmt, unit: u,
      leftX: isIntraday ? AXIS_GUTTER_L - 6 : undefined,   // 分时模式对齐全局左栏右边缘
    }) : [];
  }
}

// 标签注册统一由 src/index.ts 的 defineAll() 显式负责，本模块保持无副作用
