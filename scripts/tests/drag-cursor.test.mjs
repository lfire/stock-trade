// 画布拖动指针：分时 / K 线共用同一画布，拖动时手型、松开恢复十字星。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('拖动画布时指针切换为手型，松开 / 离开 / 取消恢复', () => {
  const sc = src('src/elements/stock-chart.ts');
  assert.ok(sc.includes('cursor:crosshair') && sc.includes("on ? 'grabbing' : 'crosshair'"),
    '常态十字星、拖动中 grabbing');
  assert.ok(sc.includes('private setDragCursor(on: boolean)'));
  assert.ok(sc.includes('this.setDragCursor(true)') && sc.includes('this.setDragCursor(false)'),
    'pointerdown 变手型，pointerup / mouseleave 恢复');
  assert.ok(sc.includes("add(window, 'pointerup', this.onPointerUp!)")
    && sc.includes("add(window, 'pointercancel', this.onPointerUp!)"),
    'window 级松开 / 取消都能恢复，避免指针卡在手型');
  assert.ok(src('README.md').includes('键鼠交互') && src('README.md').includes('grabbing'));
});
