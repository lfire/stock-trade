// 工程分层门禁：解析 src 的真实 import 图（只看运行时 import，import type 不产生运行时依赖），
// 守护依赖方向、无循环依赖、生命周期模块互不耦合、SSR 入口不含 DOM / WebGL 代码、事件名走常量。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname, relative, resolve } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(root, 'src');

function listTs(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listTs(p));
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const files = listTs(SRC);
const rel = (p) => relative(SRC, p).replace(/\\/g, '/');
const IMPORT = /^(?:import|export)\s+(type\s+)?(?:[^;]*?\sfrom\s+)?'(\.[^']+)'/gms;

/** 运行时依赖图：key / value 均为相对 src 的路径 */
const graph = new Map();
for (const f of files) {
  const deps = new Set();
  for (const m of readFileSync(f, 'utf8').matchAll(IMPORT)) {
    if (m[1]) continue;                              // import type / export type
    const base = resolve(dirname(f), m[2]);
    const hit = [`${base}.ts`, join(base, 'index.ts')].find(existsSync);
    assert.ok(hit, `${rel(f)} 无法解析的 import：${m[2]}`);
    deps.add(rel(hit));
  }
  graph.set(rel(f), deps);
}
const layerOf = (p) => (p.includes('/') ? p.split('/')[0] : p.replace(/\.ts$/, ''));

test('无运行时循环依赖', () => {
  const state = new Map();   // 1 = 访问中，2 = 完成
  const stack = [];
  const visit = (v) => {
    state.set(v, 1);
    stack.push(v);
    for (const w of graph.get(v) ?? []) {
      if (state.get(w) === 1) assert.fail(`循环依赖：${[...stack.slice(stack.indexOf(w)), w].join(' → ')}`);
      if (!state.has(w)) visit(w);
    }
    stack.pop();
    state.set(v, 2);
  };
  for (const v of graph.keys()) if (!state.has(v)) visit(v);
});

test('依赖方向：纯计算层不依赖组件 / 工作区 / 框架层', () => {
  // 下层：算法、计算引擎、布局数据、几何、核心上下文、类型与事件常量
  const LOWER = new Set(['algorithms', 'compute', 'architecture', 'gl', 'core', 'types', 'events']);
  const UPPER = new Set(['elements', 'workspace', 'frameworks', 'modules', 'index', 'pure']);
  // 唯一允许的下→上：零依赖的模块目录（纯数据，派生层按启用模块裁剪数据）
  const ALLOWED = new Set(['workspace/module-catalog.ts']);
  const bad = [];
  for (const [f, deps] of graph) {
    if (!LOWER.has(layerOf(f))) continue;
    for (const d of deps) if (UPPER.has(layerOf(d)) && !ALLOWED.has(d)) bad.push(`${f} → ${d}`);
  }
  assert.deepEqual(bad, []);
});

test('被下层引用的工作区文件保持叶子形态（不再 import 其它工作区 / 组件模块）', () => {
  assert.deepEqual([...graph.get('workspace/module-catalog.ts')], [], 'module-catalog 须零依赖');
  assert.deepEqual([...graph.get('workspace/theme.ts')].filter((d) => d !== 'types.ts'), [],
    'theme 只依赖 types（stock-chart 也引用它）');
});

test('组件层：除工作区宿主 <stock-workspace> 外，元素只可引用工作区的主题', () => {
  const bad = [];
  for (const [f, deps] of graph) {
    if (layerOf(f) !== 'elements' || f === 'elements/stock-workspace.ts') continue;
    for (const d of deps) if (layerOf(d) === 'workspace' && d !== 'workspace/theme.ts') bad.push(`${f} → ${d}`);
  }
  assert.deepEqual(bad, []);
});

test('工作区生命周期模块互不依赖（共享逻辑放在无状态的共享模块里）', () => {
  const LIFECYCLE = ['workspace/controls.ts', 'workspace/head.ts', 'workspace/detail.ts',
    'workspace/big-order.ts', 'workspace/detail-row-selection.ts', 'workspace/image-actions.ts'];
  // 覆盖视图宿主组合其中的视图：detail 承载大单透视、历史分时页头覆盖与多栏行选中模块
  const ALLOWED = new Set([
    'workspace/detail.ts → workspace/big-order.ts',
    'workspace/detail.ts → workspace/head.ts',
    'workspace/detail.ts → workspace/detail-row-selection.ts',
  ]);
  const bad = [];
  for (const f of LIFECYCLE) {
    for (const d of graph.get(f)) {
      if (LIFECYCLE.includes(d) && !ALLOWED.has(`${f} → ${d}`)) bad.push(`${f} → ${d}`);
    }
  }
  assert.deepEqual(bad, []);
  // 共享模块本身不得反向依赖生命周期模块
  for (const f of ['context-utils', 'view-state', 'notice', 'date-nav', 'historical-summary']) {
    const deps = [...graph.get(`workspace/${f}.ts`)].filter((d) => LIFECYCLE.includes(d));
    assert.deepEqual(deps, [], `workspace/${f}.ts 不得依赖生命周期模块`);
  }
});

test('SSR 纯入口（pure.ts）的传递闭包不含组件、工作区、框架与 WebGL 渲染器', () => {
  const seen = new Set();
  const walk = (v) => { if (seen.has(v)) return; seen.add(v); for (const w of graph.get(v) ?? []) walk(w); };
  walk('pure.ts');
  const bad = [...seen].filter((p) => ['elements', 'workspace', 'frameworks'].includes(layerOf(p)) || p === 'gl/renderer.ts')
    .filter((p) => p !== 'workspace/module-catalog.ts');
  assert.deepEqual(bad, []);
});

test('自定义事件名统一走 CHART_EVENTS 常量（不写字符串字面量）', async () => {
  const { CHART_EVENTS } = await import('../../dist/events.js');
  const names = new Set(Object.values(CHART_EVENTS));
  const bad = [];
  for (const f of files) {
    if (f.endsWith('/events.ts')) continue;
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:\.emit|addEventListener|removeEventListener)\(\s*'([a-z]+(?:-[a-z]+)+)'/g)) {
      if (names.has(m[1])) bad.push(`${rel(f)}: '${m[1]}'`);
    }
  }
  assert.deepEqual(bad, []);
});
