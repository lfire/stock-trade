/**
 * 分时 / K 线两种模式各自的运行时状态契约（core 层纯类型，无 DOM / 无依赖）。
 *
 * 组件生命周期内按模式常驻：切换模式时保存离开模式的状态、恢复目标模式的状态，
 * 状态快照导出时一并带走，导入后可在两种模式间重现。
 */
import type { DrawingState, Viewport } from '../types';

export interface ModeRuntimeState {
  viewport: Viewport | null;
  crosshair: number | null;
  pinned: number | null;
  drawings: DrawingState | null;
  rangeSelection: { start: number; end: number } | null;
  intradayRange: { start: number; end: number } | null;
}

/** 键为 'intraday' | 'candle'；缺省表示该模式尚未留下状态 */
export type ModeStateMap = Partial<Record<'intraday' | 'candle', ModeRuntimeState>>;
