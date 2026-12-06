// 组件宽度自适应范围：变化量全部落在中列绘图区，侧栏保持定宽。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('组件宽度自适应 [640,1600]；主图吸收变化、侧栏定宽', () => {
  const tpl = src('src/workspace/template.ts');
  const layout = src('src/architecture/main-canvas-layout.ts');
  const shell = src('src/workspace/shell-css.ts');
  assert.ok(tpl.includes('stock-workspace {\n        display: block;')
    && tpl.includes('width: 100%;') && tpl.includes('min-width: 640px;')
    && tpl.includes('max-width: 1600px;'),
    '根元素块级 + 100% 宽度 + 明确上下限');
  assert.ok(layout.includes('const depthW = hints.sideWidth || 210;')
    && layout.includes('Math.max(120, width - mainX - rightW)'),
    '布局算法按定宽侧栏扣除，剩余宽度给中列主图并保留最小绘图区');
  assert.ok(shell.includes('max-width: 1640px;'), '演示页上限可容纳组件最大宽度');
  assert.ok(src('README.md').includes('宽度自适应'));
});
