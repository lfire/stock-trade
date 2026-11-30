/**
 * 各 pane 共用的十字线竖线（单一真源）：
 * - 鼠标 hover 的光标线：虚线
 * - K 线当前定位柱：实线且一直展示（hover 时两条并存）
 * 主图与所有指标副图都调用它，保证竖线从主图连贯延展到副图、线型完全一致。
 */
import { rgba, line, dashedV } from '../gl/geometry';
import { PALETTE } from '../types';
import type { Rect } from '../types';
import type { ChartContext } from '../core/chart-context';

export function drawPaneCrosshair(out: number[], ctx: ChartContext, r: Rect): void {
  if (ctx.crosshair != null) {
    const x = ctx.xForIndex(ctx.crosshair, r);
    dashedV(out, r.y, r.y + r.h, x, 1, rgba(PALETTE.crosshair), 8, 5);
  }
  if (ctx.mode === 'candle' && ctx.pinnedCandle != null) {
    const x = ctx.xForIndex(ctx.pinnedCandle, r);
    line(out, x, r.y, x, r.y + r.h, 1, rgba(PALETTE.crosshair));
  }
}
