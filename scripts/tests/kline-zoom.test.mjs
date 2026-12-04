// K 线最小缩放级别：core 层单一真源、到界事件与收盘价曲线渲染。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { minZoomCount, isCurveMode, MAX_ZOOM_OUT_BARS, MIN_CURVE_BARS } from '../../dist/core/zoom.js';
import { ALGORITHMS } from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('K 线最小缩放：曲线模式、到界提示与事件登记', () => {
  assert.equal(minZoomCount(935), MAX_ZOOM_OUT_BARS);
  assert.equal(minZoomCount(300), 300);
  assert.equal(minZoomCount(20), 20);
  assert.equal(isCurveMode(935, MAX_ZOOM_OUT_BARS), true);
  assert.equal(isCurveMode(935, MAX_ZOOM_OUT_BARS - 1), false);
  assert.equal(isCurveMode(20, 20), false, '短序列保持蜡烛');
  assert.equal(ALGORITHMS['zoom-level']?.pure, true);
  const zoom = src('src/core/zoom.ts');
  const cc = src('src/core/chart-context.ts');
  const pane = src('src/elements/price-pane.ts');
  const controls = src('src/workspace/controls.ts');
  const events = src('src/events.ts');
  const readme = src('README.md');
  assert.ok(zoom.includes('MIN_CURVE_BARS') && zoom.includes('MAX_ZOOM_OUT_BARS'));
  assert.ok(cc.includes('ZOOM_LIMIT') && cc.includes('isCurveMode()') && cc.includes('isMinZoom()')
    && cc.includes('minZoomCount(n)'), '到界不改视口并派发事件');
  assert.ok(pane.includes('ctx.isCurveMode()') && pane.includes('polyline(out, curvePts')
    && pane.includes('PALETTE.link'), '最小级只画一条收盘价曲线');
  assert.ok(pane.includes('!ctx!.isCurveMode() && ctx!.gapsEnabled'), '曲线模式隐藏缺口标签');
  assert.ok(controls.includes("showNotice(ctx, 'zoom-limit', '已无法再缩小')"));
  assert.ok(events.includes("ZOOM_LIMIT: 'zoom-limit'") && readme.includes('zoom-limit')
    && readme.includes('已无法再缩小') && readme.includes('最小级'));
  assert.equal(MIN_CURVE_BARS, 120);
});
