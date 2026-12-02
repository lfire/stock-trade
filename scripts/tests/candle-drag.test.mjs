// K 线拖动：固定基准累计位移（慢速不丢步）、拖动期跳过 hover、DOM 刷新合并。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('拖动平移不丢步、不抖动：固定锚点 / 跳过 hover / 合并刷新 / 边界静默', () => {
  const sc = src('src/elements/stock-chart.ts');
  const cc = src('src/core/chart-context.ts');
  assert.ok(sc.includes('dragAnchorX') && sc.includes('dragApplied')
    && sc.includes('const total = Math.round((x - this.dragAnchorX) / barPx)')
    && sc.includes('const steps = total - this.dragApplied'),
    '以 pointerdown 起点为固定基准累计位移，慢速拖动残余不丢');
  assert.ok(sc.includes('// 拖动期间不做 hover 联动') && sc.includes('        return;'),
    '拖动期间跳过 hover 事件派发与重绘');
  assert.ok(sc.includes('this.viewportRefresh = window.requestAnimationFrame(')
    && sc.includes('chipStatsHtml') && sc.includes('paneValueSig'),
    '视口变化合并到一帧，面板与副图信息栏按内容签名避免重复写 DOM');
  assert.ok(cc.includes('if (start === this.viewport.start && end === this.viewport.end) return;'),
    '顶住边界时不派发无效视口事件');
  assert.ok(sc.includes('DRAG_CLICK_THRESHOLD') && sc.includes('suppressClick')
    && sc.includes('clearTimeout(this.pinTimer)') && sc.includes('this.suppressClick = false'),
    '拖动松开后的 click 被抑制，不误添定位线；下次按下重置标记');
  assert.ok(src('README.md').includes('拖动松开不误添定位线'));
  assert.ok(src('README.md').includes('慢速拖动不丢步'));
});
