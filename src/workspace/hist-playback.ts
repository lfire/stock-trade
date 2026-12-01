/**
 * 历史分时播放（workspace 层）：播放引擎 + 控制条。
 *
 * - 进度以「分钟」为单位：分时点 i 占 [i, i+1)，每分钟再细分 20 帧（每 3 秒一帧），
 *   倍速语义为「1 真实秒播放 N 秒行情」（1 / 3 / 10 / 30 / 60 / 120 倍）；
 * - 每帧经 stock-chart.setPlayhead(index, partial, live) 驱动曲线裁剪与行情条 / 盘口 / 逐笔联动，
 *   纵轴 / x 轴仍按全日计算，推进时图表不缩放、不跳动；
 * - 控制条只占左侧主 / 副图列：开始播放时经 reserve() 让图表在左列底部预留高度（右侧栏保持全高），
 *   控制条放进该预留区；内部进度条与控件再与分时图时间轴左右端对齐，进度圆点与图上竖线同位；
 * - 退出播放清除播放头与预留，恢复普通历史分时视图。
 */
import type { WorkspaceContext } from './types';
import type { IntradayPoint } from '../types';

export const HIST_PLAY_SPEEDS = [1, 3, 10, 30, 60, 120] as const;
/** 完整交易日 4 小时（09:30–11:30 + 13:00–15:00） */
export const HIST_PLAY_TOTAL_SECONDS = 4 * 3600;
/** 每分钟帧数：每 3 秒一帧（与 Level-1 行情 3 秒快照节奏一致） */
export const HIST_PLAY_STEPS_PER_MINUTE = 20;
/** 控制条高度：图表左列底部为其预留的像素数 */
export const HIST_PLAY_BAR_H = 64;
const DEFAULT_SPEED = 60;

export interface PlayableChart {
  setPlayhead(index: number | null, partial?: IntradayPoint | null, live?: boolean): void;
}

type ViewRect = { left: number; top: number; width: number; height: number };

export interface HistPlaybackOptions {
  ctx: WorkspaceContext;
  signal: AbortSignal;
  /** 当前历史分时图的实例（每次重建视图后由调用方返回最新实例） */
  mini: () => PlayableChart | null;
  /** 分时点数量，用于把播放进度映射到下标 */
  count: () => number;
  /** 每分钟帧数（默认 20 = 每 3 秒一帧） */
  steps?: number;
  /** 分时点 + 帧 → 'HH:MM:SS'（序列本身跳过午休，控制条与行情条因此严格同源） */
  timeOf: (index: number, step: number) => string;
  /** 分钟内快照（algorithms/intraday-replay）；缺省时按整分钟推进 */
  snapshot?: (index: number, step: number) => IntradayPoint | null;
  /** 播放帧（每 3 秒一帧变化时触发；index 为 null 表示退出播放、恢复全量） */
  onFrame?: (index: number | null, step?: number) => void;
  /** 分时图时间轴水平范围（视口坐标）：进度条与控件两端与之对齐 */
  axis?: () => { left: number; width: number } | null;
  /** 让图表在左侧主 / 副图列底部预留 px 高度（0 取消）；右侧栏不受影响 */
  reserve?: (px: number) => void;
  /** 预留区域（视口坐标）：控制条放置于此，宽度止于右侧栏左缘 */
  area?: () => ViewRect | null;
  /** 开始播放（如关闭竞价、禁用竞价按钮） */
  onStart?: () => void;
  /** 播放中视图被销毁（换交易日 / 关闭覆盖视图）：恢复开始播放前改动的状态 */
  onDestroy?: () => void;
  onExit: () => void;
}

export interface HistPlayback {
  el: HTMLElement;
  start(): void;
  stop(): void;
  destroy(): void;
  isActive(): boolean;
  /** 按预留区与分时图时间轴重新定位控制条（布局变化后调用） */
  align(): void;
}

const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.6 8z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3h2.6v10H4.5zM8.9 3h2.6v10H8.9z"/></svg>';
const ICON_REPLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3a5 5 0 1 1-4.6 3.1l1.5.6A3.4 3.4 0 1 0 8 4.6V7L4.6 3.8 8 .6z"/></svg>';
const ICON_EXIT = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 3.1 8 6.9l3.8-3.8 1.1 1.1L9.1 8l3.8 3.8-1.1 1.1L8 9.1l-3.8 3.8-1.1-1.1L6.9 8 3.1 4.2z"/></svg>';

export function createHistPlayback(o: HistPlaybackOptions): HistPlayback {
  const doc = o.ctx.root.ownerDocument;
  const win = doc.defaultView;
  const el = doc.createElement('div');
  el.className = 'hist-play';
  el.hidden = true;
  el.style.setProperty('--hp-h', `${HIST_PLAY_BAR_H}px`);
  // .hp-inner 与分时图时间轴左右端对齐：上行进度条、下行控件（左：播放 + 时间，右：倍速 + 退出）
  el.innerHTML = `
    <div class="hp-inner">
      <div class="hp-track">
        <input type="range" class="hp-range" min="0" max="1" step="any" value="0" aria-label="播放进度">
        <span class="hp-tip" hidden></span>
      </div>
      <div class="hp-controls">
        <div class="hp-left">
          <button type="button" class="hp-toggle" aria-label="暂停">${ICON_PAUSE}</button>
          <span class="hp-clock"><span class="hp-now">09:30:00</span><i>/</i><span class="hp-end">15:00:00</span></span>
        </div>
        <div class="hp-right">
          <div class="hp-speeds" role="group" aria-label="播放倍速">${HIST_PLAY_SPEEDS
            .map((v) => `<button type="button" data-speed="${v}"${v === DEFAULT_SPEED ? ' class="on"' : ''}>${v}×</button>`)
            .join('')}</div>
          <button type="button" class="hp-exit" title="退出播放，恢复完整分时">${ICON_EXIT}<span>退出播放</span></button>
        </div>
      </div>
    </div>`;
  const q = <T extends Element>(sel: string): T => el.querySelector(sel) as T;
  const inner = q<HTMLElement>('.hp-inner');
  const track = q<HTMLElement>('.hp-track');
  const range = q<HTMLInputElement>('.hp-range');
  const tip = q<HTMLElement>('.hp-tip');
  const toggle = q<HTMLButtonElement>('.hp-toggle');
  const now = q<HTMLElement>('.hp-now');
  const speeds = q<HTMLElement>('.hp-speeds');
  const exit = q<HTMLButtonElement>('.hp-exit');
  const speedTitle = (v: number): string =>
    `${v} 倍速 · 每真实秒推进 ${(v / 60).toFixed(2)} 分钟行情`;
  const markSpeed = (v: number): void => {
    speeds.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      const on = Number(b.dataset.speed) === v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.title = speedTitle(Number(b.dataset.speed));
    });
  };
  markSpeed(DEFAULT_SPEED);

  let active = false;
  let playing = false;
  let raf = 0;
  let last = 0;
  let sim = 0;
  let speed = DEFAULT_SPEED;
  let lastIndexValue = -1;
  let toggleState = '';   // 播放按钮当前图标状态（'play' | 'pause' | 'replay'）

  // 进度 sim 以「分钟」为单位：分时点 i 占 [i, i+1)，其中再均分为 steps 帧（每 3 秒一帧）
  const steps = Math.max(1, Math.floor(o.steps ?? HIST_PLAY_STEPS_PER_MINUTE));
  const total = (): number => Math.max(1, o.count());
  const finished = (): boolean => sim >= total() - 1e-9;
  const posAt = (v: number): { index: number; step: number } => {
    if (v >= total() - 1e-9) return { index: total() - 1, step: steps };
    const index = Math.max(0, Math.floor(v));
    return { index, step: Math.min(steps, Math.floor((v - index) * steps) + 1) };
  };
  const paint = (): void => {
    const { index, step } = posAt(sim);
    range.max = String(total());
    range.value = String(sim);
    range.style.setProperty('--hp-p', String(Math.min(1, sim / total())));
    now.textContent = o.timeOf(index, step) || '15:00:00';
    // 只在状态变化时换图标：播放中 paint() 每帧执行，若每帧重写 innerHTML，
    // 按下与抬起之间按钮内的 SVG 被替换，浏览器不会触发 click（表现为无法暂停）
    const state = playing ? 'pause' : (finished() ? 'replay' : 'play');
    if (state !== toggleState) {
      toggleState = state;
      toggle.innerHTML = state === 'pause' ? ICON_PAUSE : state === 'replay' ? ICON_REPLAY : ICON_PLAY;
      const label = state === 'pause' ? '暂停' : state === 'replay' ? '重新播放' : '播放';
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
      el.classList.toggle('is-playing', playing);
    }
  };
  const apply = (): void => {
    const { index, step } = posAt(sim);
    const key = index * steps + step;
    if (key !== lastIndexValue) {
      lastIndexValue = key;
      // 每帧都带快照（时间含秒，第 20 帧为整分钟数据 + HH:MM:59），行情条时间格式恒定；
      // live 表示该分钟仍在推进，走完的分钟其余指标照常绘制
      const snap = o.snapshot?.(index, step) ?? null;
      const partial = snap ? { ...snap, time: o.timeOf(index, step) } : null;
      o.mini()?.setPlayhead(index, partial, step < steps);
      o.onFrame?.(index, step);   // 右侧盘口 / 逐笔明细随每 3 秒一帧同步
    }
    paint();
  };
  const tick = (ts: number): void => {
    if (!playing) return;
    if (last) sim = Math.min(total(), sim + ((ts - last) / 1000) * (speed / 60));
    last = ts;
    apply();
    if (finished()) { playing = false; paint(); return; }
    raf = win?.requestAnimationFrame?.(tick) ?? 0;
  };
  const pause = (): void => {
    playing = false;
    if (raf) win?.cancelAnimationFrame?.(raf);
    raf = 0; last = 0;
    paint();
  };
  const resume = (): void => {
    if (finished()) { sim = 0; lastIndexValue = -1; }
    playing = true; last = 0;
    paint();
    raf = win?.requestAnimationFrame?.(tick) ?? 0;
  };

  // 进度条与时间轴对齐：thumb 固定 12px，range 在 .hp-inner 两侧各外扩半个 thumb（CSS），
  // 使 thumb 中心行程恰为时间轴宽度；进度第 i 分钟与 xForIndex 第 i 格（图上竖线）同位
  const THUMB = 12;
  const valueAt = (clientX: number): number => {
    const r = range.getBoundingClientRect();
    const t = (clientX - (r.left + THUMB / 2)) / Math.max(1, r.width - THUMB);
    return Math.max(0, Math.min(1, t)) * total();
  };

  toggle.addEventListener('click', () => (playing ? pause() : resume()), { signal: o.signal });
  range.addEventListener('input', () => {
    sim = Number(range.value); last = 0; apply();
  }, { signal: o.signal });
  range.addEventListener('pointerdown', pause, { signal: o.signal });
  // 悬停提示：显示指针位置对应的行情时间
  range.addEventListener('pointermove', (e: PointerEvent) => {
    const v = valueAt(e.clientX);
    const { index, step } = posAt(v);
    tip.textContent = o.timeOf(index, step) || '15:00:00';
    const tr = track.getBoundingClientRect();
    const r = range.getBoundingClientRect();
    tip.style.left = `${r.left - tr.left + THUMB / 2 + (v / total()) * (r.width - THUMB)}px`;
    tip.hidden = false;
  }, { signal: o.signal });
  range.addEventListener('pointerleave', () => { tip.hidden = true; }, { signal: o.signal });
  speeds.addEventListener('click', (e: Event) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-speed]');
    if (!b) return;
    speed = Number(b.dataset.speed);
    markSpeed(speed);
    // 暂停态（常见于拖动进度后）切换倍速立即恢复播放，便于直观看到速率变化；
    // 已播完则保持停止，由播放按钮重播。
    if (!playing && !finished()) resume();
  }, { signal: o.signal });
  exit.addEventListener('click', () => o.onExit(), { signal: o.signal });

  /** 控制条放进图表左列底部预留区，.hp-inner 与时间轴左右端对齐 */
  const align = (): void => {
    if (el.hidden) return;
    const host = (el.offsetParent as HTMLElement | null) ?? el.parentElement;
    const hb = host?.getBoundingClientRect();
    const area = o.area?.();
    if (hb && area && area.width > 0) {
      el.style.left = `${area.left - hb.left}px`;
      el.style.top = `${area.top - hb.top}px`;
      el.style.width = `${area.width}px`;
      el.style.height = `${area.height}px`;
    }
    const a = o.axis?.();
    const box = el.getBoundingClientRect();
    if (!a || !(a.width > 0) || !(box.width > 0)) {
      inner.style.left = '16px';
      inner.style.width = 'calc(100% - 32px)';
      return;
    }
    inner.style.left = `${a.left - box.left}px`;
    inner.style.width = `${a.width}px`;
  };
  const ro = win && 'ResizeObserver' in win ? new win.ResizeObserver(() => align()) : null;
  o.signal.addEventListener('abort', () => ro?.disconnect(), { once: true });

  const resetSpeed = (): void => { speed = DEFAULT_SPEED; markSpeed(DEFAULT_SPEED); };

  return {
    el,
    align,
    isActive: () => active,
    start(): void {
      o.onStart?.();
      active = true; el.hidden = false;
      if (el.parentElement) ro?.observe(el.parentElement);
      o.reserve?.(HIST_PLAY_BAR_H);   // 左列底部预留：控制条不覆盖右侧栏、也不遮挡主副图
      sim = 0; lastIndexValue = -1;
      resetSpeed();
      apply(); resume();
      // 预留高度 / 关闭竞价都会改变布局：同步对齐一次，下一帧布局稳定后再对齐一次
      align();
      win?.requestAnimationFrame?.(() => align());
    },
    stop(): void {
      pause(); active = false; el.hidden = true; tip.hidden = true;
      ro?.disconnect();
      o.mini()?.setPlayhead(null);
      o.onFrame?.(null);
      o.reserve?.(0);
      sim = 0; lastIndexValue = -1;
      resetSpeed();
      paint();
    },
    destroy(): void {
      if (active) o.onDestroy?.();
      active = false;
      pause();
      ro?.disconnect();
      o.mini()?.setPlayhead(null);
      o.onFrame?.(null);
      o.reserve?.(0);
      el.remove();
    },
  };
}
