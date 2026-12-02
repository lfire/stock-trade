// K 线方向键平移：一次一条 K 线柱、保持可见根数、边界钳制、仅 K 线模式。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('方向键平移契约：步长 1、视口等宽、边界钳制、焦点守卫', () => {
  const sc = src('src/elements/stock-chart.ts');
  assert.ok(sc.includes("e.key !== 'ArrowLeft' && e.key !== 'ArrowRight'")
    && sc.includes("e.key === 'ArrowRight' ? 1 : -1"), '左右方向键各平移一条 K 线柱');
  assert.ok(sc.includes('const count = end - start') && sc.includes('end: s + count'),
    '保持可见根数不变');
  assert.ok(sc.includes('Math.min(n - count, start + delta)') && sc.includes('Math.max(0,'),
    '视口钳制在序列范围内');
  assert.ok(sc.includes("this.ctx?.mode !== 'candle'") && sc.includes('INPUT|SELECT|TEXTAREA')
    && sc.includes('e.preventDefault()'), '仅 K 线、输入框聚焦不拦截、阻止页面默认滚动');
  assert.ok(sc.includes("if (s === start) return;"), '到达边界不重复派发视口事件');
  assert.ok(sc.includes('this.ctx.setViewport(') && src('README.md').includes('键鼠交互'));
});

test('单击定住为临时聚焦：点击 / 按钮操作取消，滑动鼠标不取消', () => {
  const sc = src('src/elements/stock-chart.ts');
  const ws = src('src/elements/stock-workspace.ts');
  const list = sc.match(/const PIN_CLEAR_EVENTS[\s\S]*?\] as const;/)?.[0] ?? '';
  assert.ok(list && list.includes('CHART_EVENTS.VIEWPORT_CHANGE')
    && list.includes('CHART_EVENTS.CHIPS_TOGGLE') && list.includes('CHART_EVENTS.RANGE_CHANGE'),
    '明确的按钮 / 配置操作白名单');
  assert.ok(!list.includes('CROSSHAIR_CHANGE') && !list.includes('AUCTION_HOVER')
    && !list.includes('CLOSING_HOVER') && !list.includes('HEAD_CHANGE')
    && !list.includes('FRAME_RENDERED') && !list.includes('PINNED_CANDLE_CHANGE'),
    'hover 滑动、每帧反馈与自身事件均不取消定位');
  assert.ok(sc.includes('this.ctx?.setPinnedCandle(null)') && sc.includes('clearTimeout(this.pinTimer)')
    && sc.includes("add(c, 'click'"), '点击画布先取消旧定位，并取消双击让位定时器');
  assert.ok(sc.includes('setPinnedCandle(index: number | null)')
    && ws.includes("'tapePlacement' in patch") && ws.includes('setPinnedCandle?.(null)'),
    '覆盖视图等配置变更也取消定位');
  assert.ok(src('README.md').includes('滑动鼠标'));
});
