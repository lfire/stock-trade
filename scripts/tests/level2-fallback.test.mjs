// Level-2 数据缺失时的模块降级：受影响清单、提示 / 置灰 / 回退、不受影响模块。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('L2 边界：仅 depth / orders 为授权数据，派生字段可缺省', () => {
  const c = src('src/core/input-contract.ts');
  const d = src('src/core/derive-dataset.ts');
  const m = JSON.parse(readFileSync(join(root, 'src/data/manifest.json'), 'utf8'));
  const l2 = Object.entries(m.provenance || {}).filter(([, v]) => v.availability === 'level2-licensed').map(([k]) => k);
  assert.deepEqual(l2, ['depth', 'orders']);
  assert.ok(c.includes("key: 'depth', label: '盘口快照（十档）'") && c.includes('level2-licensed'));
  assert.ok(d.includes("has('orders')") && d.includes("has('depth')")
    && d.includes('depthFull = has(\'depthFull\') && orders && depth')
    && d.includes('orders ?? []'), '缺 L2 时派生字段为 undefined 且逐笔兜底不崩');
});

test('缺 L2 时的合理响应：盘口提示、tab 置灰、视图回退、副图说明', () => {
  const book = src('src/elements/depth-book.ts');
  const det = src('src/workspace/detail.ts');
  const sub = src('src/core/subplot-indicators.ts');
  assert.ok(book.includes('十档盘口需 Level-2 行情') && book.includes('当前数据源未提供 L2 盘口快照'),
    '盘口不留空白，给出原因');
  assert.ok(det.includes("(ha ? !ha.orders : !avail.depthFull)") && det.includes('l2Blocked')
    && det.includes('showNotice(ctx, `l2-${config.tapeSet}`') && det.includes("? 'trades' : config.tapeSet"),
    '依赖 L2 的覆盖视图回退到逐笔明细并轻提示');
  assert.ok(det.includes('需 Level-2 逐笔委托数据') && det.includes('需 Level-2 十档全景数据'));
  assert.ok(sub.includes('总买总卖（需 L2 委托数据）'), 'BUYSELL 副图信息栏说明原因');
  assert.ok(src('README.md').includes('Level-2 数据缺失'));
});
