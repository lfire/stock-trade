// 画线持久化扩展点：分区键、三类预留适配器与默认内存态（当前不启用）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  drawingStoreKey, createMemoryDrawingStorage, createProcessDrawingStorage,
  createLocalCacheDrawingStorage, createRemoteDrawingStorage,
} from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const line = (id) => ({
  id, tool: 'line', color: '#1B5FBF', lineWidth: 1.2,
  anchors: [{ tradeDate: '2026-11-13', time: '10:00', index: 1, price: 10 }],
});

test('分区键：标的 / 模式 / scope 三个维度独立且稳定', () => {
  const k = drawingStoreKey({ symbol: '600519.SH', mode: 'intraday' });
  assert.equal(k, '600519.SH|intraday|');
  assert.notEqual(k, drawingStoreKey({ symbol: '600519.SH', mode: 'candle' }));
  assert.notEqual(k, drawingStoreKey({ symbol: '000001.SZ', mode: 'intraday' }));
  assert.notEqual(k, drawingStoreKey({ symbol: '600519.SH', mode: 'intraday', scope: 'account-a' }));
  assert.equal(drawingStoreKey({ symbol: '600519.SH', mode: 'intraday' }), k);
});

test('默认 memory 适配器：load 恒 null、save 无副作用（当前行为）', () => {
  const s = createMemoryDrawingStorage();
  assert.equal(s.kind, 'memory');
  assert.equal(s.load('any'), null);
  assert.equal(s.save('any', [line('d1')]), undefined);
  assert.equal(s.load('any'), null);
});

test('预留：当前进程内共享适配器，深拷贝隔离', () => {
  const map = new Map();
  const a = createProcessDrawingStorage(map);
  const b = createProcessDrawingStorage(map);
  assert.equal(a.kind, 'process');
  const list = [line('d1')];
  a.save('k', list);
  list[0].color = '#E24B4A';
  list[0].anchors[0].price = 999;
  const loaded = b.load('k');
  assert.equal(loaded[0].color, '#1B5FBF', '写入时深拷贝，外部改动不污染');
  assert.equal(loaded[0].anchors[0].price, 10);
  loaded[0].color = '#000';
  assert.equal(b.load('k')[0].color, '#1B5FBF', '读取时深拷贝');
  b.remove?.('k');
  assert.equal(a.load('k'), null);
});

test('预留：本地缓存适配器（StorageLike 注入、坏 JSON 兜底、remove）', () => {
  const data = new Map();
  const store = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
  const s = createLocalCacheDrawingStorage(store, 'probe');
  assert.equal(s.kind, 'local');
  s.save('k', [line('d1')]);
  assert.ok(data.has('probe:k'));
  assert.equal(s.load('k')[0].id, 'd1');
  data.set('probe:k', '{bad json');
  assert.equal(s.load('k'), null, '坏数据返回 null 而不抛错');
  s.remove?.('probe:k');
  assert.equal(s.load('probe:k'), null);
});

test('预留：接口逻辑适配器，支持同步与异步委托', async () => {
  const calls = [];
  const remote = createRemoteDrawingStorage({
    load: async (key) => { calls.push(`load:${key}`); return [line('d2')]; },
    save: (key, list) => { calls.push(`save:${key}:${list.length}`); },
    remove: (key) => { calls.push(`remove:${key}`); },
  });
  assert.equal(remote.kind, 'remote');
  const loaded = await remote.load('k');
  assert.equal(loaded[0].id, 'd2');
  remote.save('k', [line('d1'), line('d2')]);
  remote.remove?.('k');
  assert.deepEqual(calls, ['load:k', 'save:k:2', 'remove:k']);
  const sync = createRemoteDrawingStorage({ load: () => null, save: () => {} });
  assert.equal(sync.load('k'), null, '同步实现同样可用');
});

test('组件默认只使用内存态，但预留了完整注入与自动读写路径', () => {
  const layer = src('src/elements/drawing-layer.ts');
  const chart = src('src/elements/stock-chart.ts');
  const algo = src('src/algorithms/drawing.ts');
  const storage = src('src/algorithms/drawing-storage.ts');
  const support = src('src/algorithms/drawing-support.ts');
  const index = src('src/algorithms/index.ts');
  assert.ok(storage.includes('export interface DrawingStorage') && storage.includes('drawingStoreKey'));
  assert.ok(support.includes('export function findSupportResistance'));
  for (const fn of ['createMemoryDrawingStorage', 'createProcessDrawingStorage',
    'createLocalCacheDrawingStorage', 'createRemoteDrawingStorage']) {
    assert.ok(storage.includes(`export const ${fn}`), `缺少适配器 ${fn}`);
  }
  // 模块化：一概念一单元，注册表 / CSS 分段 / 模板切片按工程既有机制声明
  assert.ok(!algo.includes('export interface DrawingStorage') && !algo.includes('findSupportResistance('),
    '几何算法单元不得混入持久化适配器与智能撑压');
  assert.ok(index.includes("export * from './drawing-support'") && index.includes("export * from './drawing-storage'"));
  assert.ok(index.includes("'drawing-support': {") && index.includes('pure: true'), '智能撑压登记为纯算法单元');
  assert.ok(src('src/workspace/template.ts').includes('/* @module:drawingUi */')
    && src('src/workspace/module-catalog.ts').includes("cssKeys: ['toolbar', 'drawingUi']"),
    '画线 UI 的 CSS 按模块分段，由 toolbar 声明');
  assert.ok(src('src/workspace/template.ts').includes("id: 'drawing-tools'") && src('src/workspace/template.ts').includes("owners: ['toolbar']"),
    '画线按钮模板切片声明模块归属');
  assert.ok(layer.includes('private storage: DrawingStorage = createMemoryDrawingStorage()'));
  assert.ok(layer.includes('private storageAutoSave = false') && layer.includes('private storageAutoLoad = false'),
    '默认不启用自动读写');
  assert.ok(layer.includes('setStorage(storage: DrawingStorage | null') && layer.includes('this.saveToStorage()'));
  assert.ok(layer.includes('this.loadFromStorage()') && layer.includes('storageKey !== key'),
    '异步加载须校验分区键是否过期');
  assert.ok(layer.includes('storageKind: this.storage.kind'));
  assert.ok(chart.includes('setDrawingStorage(') && chart.includes('getDrawingStorage('));
  assert.ok(!layer.includes('localStorage') && !chart.includes('localStorage'),
    '组件不得直接触碰全局 localStorage');
  assert.ok(src('README.md').includes('持久化扩展（当前未启用）'));
});
