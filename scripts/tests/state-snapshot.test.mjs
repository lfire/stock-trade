// 工作台状态快照：JSON 契约、版本校验与模块化接入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { WORKSPACE_STATE_VERSION, serializeWorkspaceState, parseWorkspaceState } from '../../dist/workspace/state-snapshot.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

const sample = {
  version: 1,
  generatedAt: '2026-12-04T03:00:00.000Z',
  identity: { symbol: '600519', name: '贵州茅台', tradeDate: '2026-11-13' },
  config: { mode: 'candle', period: '1d' },
  chart: { state: {}, viewport: { start: 815, end: 935 }, crosshair: null, pinned: null,
    drawings: null, rangeSelection: null, intradayRange: null },
  ui: { pickedRows: [], coverScrollTop: 0, histScrollTop: 0 },
};

test('状态快照：JSON 契约、版本校验与模块化接入', () => {
  assert.equal(WORKSPACE_STATE_VERSION, 1);
  assert.deepEqual(parseWorkspaceState(serializeWorkspaceState(sample)).identity, sample.identity);
  assert.deepEqual(parseWorkspaceState(sample).chart.viewport, { start: 815, end: 935 });
  assert.throws(() => parseWorkspaceState('{bad'), /不完整或被截断/);
  assert.ok(parseWorkspaceState({ ...sample, dataset: { manifest: {}, bars: [] } }).identity.symbol,
    '旧版含 dataset 段的文件仍可解析，数据段被忽略');
  assert.throws(() => parseWorkspaceState({ ...sample, version: 99 }), /版本不兼容/);
  assert.throws(() => parseWorkspaceState({ ...sample, chart: undefined }), /chart 段/);
  const mod = src('src/workspace/state-snapshot.ts');
  const actions = src('src/workspace/image-actions.ts');
  const ws = src('src/elements/stock-workspace.ts');
  const readme = src('README.md');
  const events = src('src/workspace/types.ts');
  assert.ok(mod.includes('export function exportWorkspaceState') && mod.includes('export function applyWorkspaceState')
    && mod.includes('exportPickedRows') && mod.includes('importPickedRows'),
    '状态模块复用选中集合导出 / 导入接口');
  assert.ok(mod.includes('delete st.pano') && mod.includes('activeSet')
    && mod.includes('cfg.tapeSet = activeSet')
    && (mod.match(/historicalIntradayDate = null/g) || []).length === 1,
    '不导出详细盘口；历史日期按实际页签保留，仅旧文件做残留清理');
  assert.ok(!mod.includes('dataset:') && mod.includes('StateDataResolver')
    && mod.includes('dataResolvers') && mod.includes('dataResolved')
    && mod.includes('delete cfg.modules') && mod.includes('delete cfg.preset')
    && mod.includes('syncDetailRowSelection(ctx);\n    importPickedRows'),
    '状态不含详细数据、按股票代码关联、避免模块重建、选中集合在同步之后再导入');
  assert.ok(actions.includes('state-importing') && actions.includes('requestAnimationFrame'),
    '文件 / 粘贴导入异步化，避免大 JSON 阻塞界面');
  assert.ok(actions.includes('导出当前状态') && actions.includes('导入状态数据')
    && actions.includes('exportWorkspaceState') && actions.includes('parseWorkspaceState'),
    '右键菜单两项');
  assert.ok(!actions.includes('includeDataset') && !actions.includes('复制轻量 JSON'),
    '导出菜单不再区分完整 / 轻量，一律不含数据');
  assert.ok(actions.includes('下载 JSON 文件') && actions.includes('复制 JSON 字符串')
    && actions.includes('选择本地 JSON 文件') && actions.includes('粘贴状态 JSON 串')
    && actions.includes('showCopyDialog') && actions.includes("mode: 'clipboard'")
    && actions.includes("applyStateText(text, 'paste')") && actions.includes('STATE_JSON_DIALOG_ROLE'),
    '导出 / 导入各两条路径，复制失败降级弹窗');
  assert.ok(src('src/core/dom-contract.ts').includes('STATE_JSON_DIALOG_ROLE'));
  assert.ok(src('src/workspace/historical-view-state.ts').includes('lastHistoricalDate')
    && src('src/workspace/historical-view-state.ts').includes('s.last')
    && src('src/workspace/detail.ts').includes('lastHistoricalDate(ctx)')
    && src('src/workspace/historical-view-state.ts').includes('rememberHistoricalView')
    && src('src/workspace/historical-view-state.ts').includes('restoreHistoricalView')
    && src('src/workspace/detail.ts').includes('rememberHistoricalView(ctx, s.renderedIntradayDate)')
    && src('src/workspace/detail.ts').includes('recordHistoricalViewport')
    && src('src/workspace/historical-view-state.ts').includes('recordHistoricalViewport')
    && src('src/workspace/detail.ts').includes('queueMicrotask(() => restoreHistoricalView(ctx))'),
    '历史分时 mini 缩放 / 平移按交易日内存常驻，销毁前保存、重建后恢复');
  assert.ok(src('src/workspace/operation-state.ts').includes('HistoricalOpState')
    && src('src/workspace/operation-state.ts').includes('exportHistoricalView')
    && src('src/workspace/historical-view-state.ts').includes('rememberHistoricalView')
    && src('src/workspace/state-snapshot.ts').includes('activeSet')
    && src('README.md').includes('历史分时'),
    '历史分时日期 / 实际页签 / mini 缩放纳入快照');
  assert.ok(src('src/workspace/big-order.ts').includes('dayOrDataChanged')
    && !src('src/workspace/big-order.ts').includes("s.dayKey = ''")
    && src('src/elements/mode-state-store.ts').includes('canUndo: false'),
    '大单区间 / 时间点仅在日期或数据集变化时复位；历史栈瞬时标志不写入快照');
  assert.ok(src('src/workspace/operation-state.ts').includes('exportOperationState')
    && src('src/workspace/big-order.ts').includes('exportBigOrderState')
    && mod.includes('ops:') && mod.includes('applyOperationState')
    && !src('src/workspace/detail-row-selection.ts').includes('换数据集清空选中'),
    '大单透视 / 画线面板 / 侧栏等局部操作状态统一导出，选中集合跨页签常驻');
  assert.ok(src('src/core/mode-state.ts').includes('ModeRuntimeState')
    && src('src/elements/mode-state-store.ts').includes('WeakMap')
    && src('src/elements/stock-chart.ts').includes('rememberModeState')
    && src('src/elements/stock-chart.ts').includes('getModeStates')
    && mod.includes('modes:') && mod.includes('setModeStates'),
    '按模式分域的内存状态仓库接入快照导出 / 导入');
  assert.ok(mod.includes('export type StateExportOptions') && !mod.includes('interface StateExportOptions')
    && !src('src/workspace/detail-row-selection.ts').includes('void prev'),
    '兼容选项用类型别名而非空接口；状态模块无占位 hack');
  assert.ok(!mod.includes('dataAvailability') && mod.includes('if (!mini) return') === false
    && src('src/workspace/historical-view-state.ts').includes('if (!mini) return')
    && src('src/workspace/big-order.ts').includes('if (!ds) { host.replaceChildren(); return; }'),
    '状态快照不读取数据可用性；缺数据导致功能隐藏时，mini / 大单视图均安全空转');
  assert.ok(ws.includes('setStateDataResolver') && ws.includes('exportState(')
    && ws.includes('exportStateJson(') && ws.includes('importState('),
    '程序输入口子与按代码关联数据的解析器');
  assert.ok(src('src/workspace/module-io.ts').includes('stock-workspace.setStateDataResolver'));
  assert.ok(readme.includes('按股票代码关联详细数据'));
  assert.ok(events.includes("STATE_SNAPSHOT: 'state-snapshot'")
    && src('src/workspace/module-io.ts').includes('stock-workspace.importState')
    && readme.includes('## 状态快照（导出 / 导入）') && readme.includes('state-snapshot'));
});
