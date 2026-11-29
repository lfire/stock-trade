// 分时画线：工具元数据 / 几何生成 / 吸附 / 撤销重做 / 模式限制与接入契约。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  DRAWING_TOOLS, DRAWING_TOOL_MAP, toolsForMode, FIB_RATIOS, drawingGeometry,
  snapPrice, anchorKey, DrawingHistory,
} from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const rect = { x: 10, y: 20, w: 400, h: 200 };
const p = (x, y) => ({ x, y });

test('工具清单：本轮 9 项、仅分时可用，K 线延后由 supportedModes 预留', () => {
  assert.equal(DRAWING_TOOLS.length, 9);
  assert.deepEqual(DRAWING_TOOLS.map((t) => t.id), [
    'line', 'ray', 'segment', 'arrow', 'hline', 'vline', 'parallel', 'channel', 'fib',
  ]);
  assert.ok(DRAWING_TOOLS.every((t) => t.supportedModes.includes('intraday')));
  assert.deepEqual(toolsForMode('candle'), [], 'K 线整体延后，暂不开放任何工具');
  assert.equal(toolsForMode('intraday').length, 9);
  assert.deepEqual(DRAWING_TOOL_MAP.line.points, 2);
  assert.equal(DRAWING_TOOL_MAP.hline.points, 1);
  assert.equal(DRAWING_TOOL_MAP.vline.points, 1);
  assert.equal(DRAWING_TOOL_MAP.parallel.points, 3);
  assert.equal(DRAWING_TOOL_MAP.channel.points, 3);
  assert.equal(DRAWING_TOOL_MAP.fib.group, 'smart');
  assert.ok(!DRAWING_TOOLS.some((t) => /circle|rect|ellipse|triangle|support/i.test(t.id)), '几何 / 智能撑压不做');
});

test('几何：直线贯穿、线段不延长、射线从起点出发、箭头带头部', () => {
  const a = p(80, 60), b = p(200, 140);
  const line = drawingGeometry('line', [a, b], rect);
  assert.equal(line.segments.length, 1);
  const onBorder = (q) => [q.x - rect.x, rect.x + rect.w - q.x, q.y - rect.y, rect.y + rect.h - q.y]
    .some((v) => Math.abs(v) < 1e-6);
  assert.ok(onBorder(line.segments[0].a) && onBorder(line.segments[0].b), '直线两端须落在绘图区边界');
  const seg = drawingGeometry('segment', [a, b], rect);
  assert.deepEqual(seg.segments[0].a, a);
  assert.deepEqual(seg.segments[0].b, b);
  const ray = drawingGeometry('ray', [a, b], rect);
  assert.equal(ray.segments[0].a.x, a.x, '射线起点为第一点');
  assert.ok(ray.segments[0].b.x > b.x);
  const arrow = drawingGeometry('arrow', [a, b], rect);
  assert.equal(arrow.segments.length, 3, '主线 + 两条箭头短线');
  assert.equal(drawingGeometry('line', [a], rect).segments.length, 0, '点数不足只显示手柄');
});

test('几何：水平线 / 垂直线贯穿并带价格标签；平行线两条；通道线四条；黄金分割七条', () => {
  const priceAtY = (y) => 100 - (y - rect.y) / 10;
  const h = drawingGeometry('hline', [p(100, 80)], rect, priceAtY);
  assert.equal(h.segments.length, 1);
  assert.equal(h.segments[0].a.x, rect.x);
  assert.equal(h.segments[0].b.x, rect.x + rect.w);
  assert.equal(h.labels[0].text, '94.00');
  const v = drawingGeometry('vline', [p(100, 80)], rect);
  assert.equal(v.segments[0].a.y, rect.y);
  assert.equal(v.segments[0].b.y, rect.y + rect.h);
  const pts = [p(50, 60), p(200, 140), p(120, 180)];
  assert.equal(drawingGeometry('parallel', pts, rect).segments.length, 2);
  const ch = drawingGeometry('channel', pts, rect);
  assert.equal(ch.segments.length, 4);
  assert.equal(ch.segments[0].kind, 'dashed', '通道基准线与平行线区分');
  const fib = drawingGeometry('fib', [p(50, 50), p(300, 170)], rect, priceAtY);
  assert.equal(fib.segments.length, FIB_RATIOS.length);
  assert.equal(fib.labels.length, FIB_RATIOS.length);
  assert.ok(fib.labels[3].text.includes('0.500'), '标签含比例');
  assert.equal(fib.segments[0].a.y, 50, '0% 线在上方');
  assert.equal(fib.segments.at(-1).a.y, 170, '100% 线在下方');
});

test('吸附：取容差内最近候选，超容差返回原值；锚点稳定键', () => {
  const c = [{ price: 10, label: '昨收' }, { price: 12, label: '均价' }];
  assert.deepEqual(snapPrice(10.2, c, 0.5), { price: 10, label: '昨收' });
  assert.deepEqual(snapPrice(11.9, c, 0.5), { price: 12, label: '均价' });
  assert.deepEqual(snapPrice(15, c, 0.5), { price: 15, label: null });
  assert.equal(anchorKey({ tradeDate: '2026-11-13', time: '10:30', index: 60, price: 12 }), '2026-11-13|10:30');
});

test('撤销重做：提交前快照、undo/redo 边界与 clear', () => {
  const h = new DrawingHistory(3);
  const d = (id) => [{ id, tool: 'line', anchors: [], color: '#000', lineWidth: 1 }];
  assert.equal(h.canUndo, false);
  assert.equal(h.undo([]), null);
  h.push([]); h.push(d('a')); h.push(d('a')); h.push(d('a'));
  assert.equal(h.canUndo, true);
  const cur = [d('a')[0], d('b')[0]];
  const prev = h.undo(cur);
  assert.ok(prev && prev.length === 1, 'undo 回到修改前');
  assert.equal(h.canRedo, true);
  assert.deepEqual(h.redo(prev), cur);
  h.clear();
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
});

test('接入契约：仅分时单日启用、历史分时关闭、数据内存态、面板与事件齐备', () => {
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(layer.includes("ctx.mode === 'intraday' && ctx.intradayDays === 1"), '仅分时单日');
  assert.ok(layer.includes("this.host.getAttribute('drawing') !== 'off'"), '可由属性关闭');
  assert.ok(layer.includes('CHART_EVENTS.DRAWING_CHANGE') && layer.includes('CHART_EVENTS.DRAWING_TOOL_CHANGE'));
  assert.ok(!layer.includes('localStorage') && !layer.includes('sessionStorage'), '不落盘，仅内存');
  assert.ok(src('src/workspace/detail.ts').includes("mini.setAttribute('drawing', 'off')"), '历史分时 mini 关闭画线');
  const chart = src('src/elements/stock-chart.ts');
  for (const api of ['setDrawingTool', 'getDrawings', 'setDrawings', 'clearDrawings', 'undoDrawing', 'redoDrawing', 'getDrawingState']) {
    assert.ok(chart.includes(api), `缺少公开 API ${api}`);
  }
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes("show('btn-drawing', config.mode === 'intraday' && config.intradayDays === 1 && !cover)"));
  const tpl = src('src/workspace/template.ts');
  for (const id of ['draw-recent', 'draw-smart', 'draw-trend', 'draw-continuous', 'draw-clear', 'draw-snap', 'draw-hidden', 'draw-help', 'draw-done', 'draw-undo', 'draw-redo', 'draw-del', 'draw-lock']) {
    assert.ok(tpl.includes(`id="${id}"`), `面板缺少 ${id}`);
  }
  assert.ok(src('src/types.ts').includes('export interface DrawingState'));
  assert.ok(src('src/events.ts').includes("DRAWING_CHANGE: 'drawing-change'"));
});

test('画线按钮态：关闭面板后必须取消激活（× / 完成 / 模式切换统一收口）', () => {
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes('function syncDrawButton('), '按钮态须有单一真源函数');
  assert.ok((ctl.match(/syncDrawButton\(ctx\)/g) || []).length >= 3,
    '画线状态同步、配置同步、统一开关都须调用');
  assert.ok(ctl.includes('function setDrawUi(') && (ctl.match(/setDrawUi\(ctx,/g) || []).length >= 3,
    '打开 / 关闭 / 模式失效都走统一开关');
  assert.ok(!ctl.includes("btn.classList.toggle('active', !ui.hidden)"), '不得再分散手写按钮态');
  const close = ctl.slice(ctl.indexOf('const closePanel'), ctl.indexOf("bind('draw-close'"));
  assert.ok(close.includes('setDrawUi(ctx, false)'), '× / 完成关闭面板时须同步按钮态');
  const sync = ctl.slice(ctl.indexOf('const sync = (): void =>'), ctl.indexOf('ctx.chart.addEventListener(CHART_EVENTS.DRAWING_CHANGE'));
  assert.ok(sync.includes('syncDrawButton(ctx)'), 'drawing-change / drawing-tool-change 时须兜底同步');
});

test('单线属性与完成后只读：颜色 / 线型 / 线宽 / 锁定作用于选中线，面板关闭后不可编辑', () => {
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(layer.includes('private editable = false') && layer.includes('setEditable(on: boolean)'));
  assert.ok(layer.includes('updateSelected(patch') && layer.includes('drawing.locked'), '锁定改为单线属性');
  assert.ok(!layer.includes('private locked'), '不得保留全局锁定开关');
  assert.ok(layer.includes('if (!preview && this.editable) parts.push'), '非编辑态不渲染命中区');
  assert.ok(layer.includes('if (!this.editable) return;') && layer.includes('if (id && !this.editable) return;'));
  assert.ok(layer.includes("d.dash === 'dashed'") && layer.includes("d.dash === 'dotted'"));
  assert.ok(layer.includes('lineWidth: 1.8'), '默认线宽须对齐属性按钮档位');
  assert.ok(layer.includes('刚完成的线保持选中'), '完成后立即可改属性');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes('function setDrawUi(') && ctl.includes('setDrawingEditable?.(open)'));
  assert.ok(ctl.includes('updateSelectedDrawing?.') && ctl.includes("setGroup('[data-color]'")
    && ctl.includes("setGroup('[data-dash]'") && ctl.includes("setGroup('[data-width]'"));
  assert.equal((ctl.match(/setDrawUi\(ctx,/g) || []).length, 3, '打开 / 关闭 / 配置失效三条路径');
  const tpl = src('src/workspace/template.ts');
  for (const q of ['data-color="#1B5FBF"', 'data-dash="solid"', 'data-width="1.8"', 'id="draw-current"']) {
    assert.ok(tpl.includes(q), `浮动条缺少 ${q}`);
  }
  assert.ok(src('src/types.ts').includes('export type DrawingDash') && src('src/types.ts').includes('selected: Drawing | null'));
});
