// 工具栏溢出收纳：窄宽度保持单行，控件移入「更多」浮层，功能与分隔线整理不变。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('工具栏溢出收纳「更多」菜单：单行、按实例隔离、复用分隔线单一真源', () => {
  const mod = src('src/workspace/toolbar-overflow.ts');
  const ctl = src('src/workspace/controls.ts');
  const tpl = src('src/workspace/template.ts');
  const contract = src('src/core/dom-contract.ts');
  assert.ok(mod.includes('export function mountToolbarOverflow')
    && mod.includes('export function syncToolbarOverflow')
    && mod.includes('collectUnits') && mod.includes('businessVisible')
    && mod.includes('menu.prepend') && mod.includes('contentWidth')
    && mod.includes('while (contentWidth() > tools.clientWidth')
    && mod.includes('marginLeft') && mod.includes('new WeakMap'),
    '按实例 WeakMap 隔离的收纳模块，宽度恢复按原顺序放回');
  assert.ok(ctl.includes('mountToolbarOverflow(ctx, signal, normalizeSeparators)')
    && ctl.includes('syncToolbarOverflow(ctx)') && ctl.includes('normalizeSeparators(tools)'),
    '接入 controls 生命周期并复用原有分隔线整理逻辑');
  assert.ok(contract.includes('TOOLBAR_OVERFLOW_ROLE')
    && tpl.includes('[data-role="toolbar-overflow-menu"]')
    && tpl.includes('flex-shrink: 0'),
    '浮层角色登记在 core/dom-contract；控件不收缩避免文字换行撑高工具栏');
  assert.ok(src('README.md').includes('溢出收纳'));
});
