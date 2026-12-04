// 文档与代码契约一致性：分层白名单、速查数字、选中标识口径、复核提示。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('文档与模块化契约一致：分层、速查、选中口径与调研复核', () => {
  const readme = src('README.md');
  const d00 = src('docs/00-概念总览与术语词典.md');
  const d06 = src('docs/06-数据获取途径与接入方案.md');
  const layering = src('scripts/tests/layering.test.mjs');
  assert.ok(readme.includes('## 多栏明细行选中') && readme.includes('[多栏明细行选中](#多栏明细行选中)'),
    '选中态是独立章节且目录可达');
  assert.ok(readme.includes('按「数据集 + 全局记录索引」标识') && !readme.includes('按记录文本标识'),
    '选中标识口径与代码一致');
  assert.ok(d00.includes('19 模板切片') && d00.includes('12 个唯一 key') && d00.includes('当前 **35** 个'),
    'docs/00 速查与算法注册表数量同步');
  assert.ok(d00.includes('detail-row-selection / image-actions') && d00.includes('core/dom-contract'),
    'docs/00 分层说明覆盖新增 lifecycle 与 core 真源');
  assert.ok(layering.includes("'workspace/detail-row-selection.ts'")
    && layering.includes("'workspace/image-actions.ts'")
    && layering.includes('workspace/detail.ts → workspace/detail-row-selection.ts'),
    'layering 门禁把新模块纳入生命周期约束');
  assert.ok(d06.includes('2026-12-03 复核提示') && d06.includes('08-Tushare接口对齐分析.md'));
});
