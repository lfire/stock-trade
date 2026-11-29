// 分时画线：工具元数据 / 几何生成 / 吸附 / 撤销重做 / 模式限制与接入契约。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  DRAWING_TOOLS, DRAWING_TOOL_MAP, toolsForMode, FIB_RATIOS, drawingGeometry,
  snapPrice, anchorKey, DrawingHistory, findSupportResistance,
  DRAWING_COLORS, DEFAULT_DRAWING_WIDTH,
} from '../../dist/pure.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const rect = { x: 10, y: 20, w: 400, h: 200 };
const p = (x, y) => ({ x, y });

test('工具清单：9 项分时 / K 线共用，智能撑压仅 K 线，由 supportedModes 过滤', () => {
  assert.equal(DRAWING_TOOLS.length, 12);
  assert.deepEqual(DRAWING_TOOLS.slice(0, 9).map((t) => t.id), [
    'line', 'ray', 'segment', 'arrow', 'hline', 'vline', 'parallel', 'channel', 'fib',
  ]);
  assert.ok(DRAWING_TOOLS.slice(0, 9).every(
    (t) => t.supportedModes.includes('intraday') && t.supportedModes.includes('candle'),
  ), '9 种基础工具两种模式共用同一实现');
  assert.equal(toolsForMode('intraday').length, 11);
  assert.equal(toolsForMode('candle').length, 12);
  assert.deepEqual(DRAWING_TOOL_MAP.support.supportedModes, ['candle'], '智能撑压只在 K 线');
  assert.equal(DRAWING_TOOL_MAP.support.points, 1);
  assert.ok(!toolsForMode('intraday').some((t) => t.id === 'support'));
  assert.deepEqual(DRAWING_TOOL_MAP.line.points, 2);
  assert.equal(DRAWING_TOOL_MAP.hline.points, 1);
  assert.equal(DRAWING_TOOL_MAP.vline.points, 1);
  assert.equal(DRAWING_TOOL_MAP.parallel.points, 3);
  assert.equal(DRAWING_TOOL_MAP.channel.points, 3);
  assert.equal(DRAWING_TOOL_MAP.fib.group, 'smart');
  assert.deepEqual(DRAWING_TOOLS.filter((t) => t.group === 'other').map((t) => t.id), ['rect', 'circle'],
    '【其他】分组只含矩形 / 圆形');
  assert.ok(DRAWING_TOOLS.filter((t) => t.group === 'other').every(
    (t) => t.supportedModes.includes('intraday') && t.supportedModes.includes('candle'),
  ), '两种几何图形分时 / K 线都可用');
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
  assert.equal(fib.segments[0].kind, 'solid', '最上边界实线');
  assert.equal(fib.segments.at(-1).kind, 'solid', '最下边界实线');
  assert.ok(fib.segments.slice(1, -1).every((seg) => seg.kind === 'dashed'), '中间 5 条比例线全部虚线');
  assert.ok(fib.labels.slice(1, -1).every((l) => l.muted), '中间标签淡色');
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

test('接入契约：分时单日 / K 线全周期启用、历史分时关闭、数据内存态、面板与事件齐备', () => {
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(layer.includes("ctx.mode === 'candle' || (ctx.mode === 'intraday' && ctx.intradayDays === 1)"),
    'K 线全周期 + 分时单日');
  assert.ok(layer.includes("getAttribute('drawing') === 'off'"), '可由属性关闭');
  assert.ok(layer.includes('CHART_EVENTS.DRAWING_CHANGE') && layer.includes('CHART_EVENTS.DRAWING_TOOL_CHANGE'));
  assert.ok(!layer.includes('localStorage') && !layer.includes('sessionStorage'), '不落盘，仅内存');
  assert.ok(src('src/workspace/detail.ts').includes("mini.setAttribute('drawing', 'off')"), '历史分时 mini 关闭画线');
  const chart = src('src/elements/stock-chart.ts');
  for (const api of ['setDrawingTool', 'getDrawings', 'setDrawings', 'clearDrawings', 'undoDrawing', 'redoDrawing', 'getDrawingState']) {
    assert.ok(chart.includes(api), `缺少公开 API ${api}`);
  }
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes("show('btn-drawing', (config.mode === 'candle'") && ctl.includes('renderDrawTools(ctx, config.mode)'));
  const tpl = src('src/workspace/template.ts');
  for (const id of ['draw-recent', 'draw-smart', 'draw-trend', 'draw-other', 'draw-continuous', 'draw-clear', 'draw-snap', 'draw-hidden', 'draw-help', 'draw-done', 'draw-undo', 'draw-redo', 'draw-del', 'draw-lock']) {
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
  assert.ok(layer.includes('lineWidth: DEFAULT_DRAWING_WIDTH'), '默认线宽用单一常量');
  assert.ok(layer.includes('刚完成的线保持选中'), '完成后立即可改属性');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes('function setDrawUi(') && ctl.includes('setDrawingEditable?.(open)'));
  assert.ok(ctl.includes('updateSelectedDrawing?.') && ctl.includes("setGroup('[data-color]'")
    && ctl.includes("setGroup('[data-dash]'") && ctl.includes("setGroup('[data-width]'"));
  assert.equal((ctl.match(/setDrawUi\(ctx,/g) || []).length, 3, '打开 / 关闭 / 配置失效三条路径');
  const tpl = src('src/workspace/template.ts');
  for (const q of ['data-dash="solid"', 'data-width="1.2"', 'id="draw-current"', 'id="draw-colors"', 'id="draw-other"']) {
    assert.ok(tpl.includes(q), `浮动条缺少 ${q}`);
  }
  assert.ok(!tpl.includes('data-color="#1B5FBF"'), '色块须由 controls 动态渲染，不在模板写死');
  assert.ok(src('src/types.ts').includes('export type DrawingDash') && src('src/types.ts').includes('selected: Drawing | null'));
});

test('智能撑压：局部极值聚类出压力位 / 支撑位，几何生成带标注的水平线', () => {
  const bars = Array.from({ length: 40 }, (_, i) => {
    const wave = Math.sin(i / 3) * 4;
    return { high: 20 + wave, low: 10 + wave };
  });
  const r = findSupportResistance(bars, { lookback: 40, maxLevels: 2 });
  assert.ok(r.resistance.length > 0 && r.support.length > 0, '须识别出压力位与支撑位');
  // 默认一次只给一组：1 个压力位 + 1 个支撑位
  const one = findSupportResistance(bars, { lookback: 40 });
  assert.equal(one.resistance.length, 1);
  assert.equal(one.support.length, 1);
  assert.ok(one.resistance[0] > one.support[0], '压力位须高于支撑位');
  // 按当前价分侧：压力位在上方、支撑位在下方
  const mid = (one.resistance[0] + one.support[0]) / 2;
  const sided = findSupportResistance(bars, { lookback: 40, price: mid });
  assert.ok(sided.resistance.every((v) => v > mid), '压力位须在当前价上方');
  assert.ok(sided.support.every((v) => v < mid), '支撑位须在当前价下方');
  assert.ok(r.resistance.every((v) => Number.isFinite(v)) && r.support.every((v) => Number.isFinite(v)));
  assert.deepEqual(findSupportResistance(bars.slice(0, 3)), { resistance: [], support: [] }, '样本不足返回空');
  const geo = drawingGeometry('support', [{ x: 0, y: 30 }, { x: 0, y: 150 }], rect, undefined, ['压力位', '支撑位']);
  assert.equal(geo.segments.length, 2, '每个价位一条水平线');
  assert.equal(geo.labels.length, 2);
  assert.ok(geo.labels[0].text.includes('压力位') && geo.labels[1].text.includes('支撑位'));
  assert.equal(geo.segments.length, 2, '一组 = 1 压力 + 1 支撑，共 2 条水平线');
  assert.equal(geo.handles.length, 2, '两个价位都可拖动手柄');
});

test('K 线复用：同一浮层按模式切价格轴 / 吸附 / 锚点映射，面板按 supportedModes 过滤', () => {
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(layer.includes("const pad = ctx.mode === 'candle' ? 0.08 : 0"), 'K 线价格轴与 price-pane 同 pad');
  assert.ok(layer.includes('b.tradeDate === a.tradeDate'), 'K 线锚点按交易日映射');
  assert.ok(layer.includes('if (pts.some((p) => !p)) continue'), '切周期映射失败时隐藏而不错位');
  assert.ok(layer.includes("bar.high, label: '最高'") && layer.includes("label: '涨停'"), '吸附 OHLC / 涨跌停');
  assert.ok(layer.includes('findSupportResistance(seg') && layer.includes("label: '压力位'"));
  assert.ok(layer.includes('maxLevels: 1') && layer.includes('price: bars[at]?.close'),
    '一次只生成一组，并按当前价分侧');
  assert.ok(layer.includes('mode: this.mode'), '状态带当前模式');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes('function renderDrawTools(') && ctl.includes('toolsForMode(mode)'),
    '面板按模式过滤工具，复用同一份 DOM');
  assert.ok(src('src/types.ts').includes('mode: ChartMode'));
  assert.ok(!src('src/elements/stock-chart.ts').includes('drawingLayerCandle'), '不新增第二套 K 线浮层');
  const tpl = src('src/workspace/template.ts');
  assert.ok(tpl.includes("id: 'drawing-tools'") && tpl.includes('id="drawing-only"'),
    '画线按钮须独立于 #intraday-only，否则 K 线模式下会被整组隐藏');
});

test('默认样式：细线 + 线与触点光晕 + 8 色单一真源', () => {
  assert.equal(DEFAULT_DRAWING_WIDTH, 1.2, '新建线默认细线');
  assert.equal(DRAWING_COLORS.length, 8, '可选颜色扩到 8 个');
  assert.equal(new Set(DRAWING_COLORS.map((c) => c.value)).size, 8, '颜色不重复');
  const layer = src('src/elements/drawing-layer.ts');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(layer.includes('lineWidth: DEFAULT_DRAWING_WIDTH'), '默认线宽引用常量');
  assert.ok(layer.includes('feGaussianBlur') && layer.includes('filter="url(#${this.glowId})"'),
    '光晕用 SVG 滤镜（CSS blur 对 SVG 子元素不稳）');
  assert.ok(layer.includes('if (sel) parts.push(`<path class="halo"') && layer.includes('circle class="halo"'),
    '光晕只在选中态渲染，覆盖线段与操作触点');
  assert.ok(layer.includes('let layerSeq = 0'), '每个浮层实例一个滤镜 id，避免多实例冲突');
  assert.ok(ctl.includes('DRAWING_COLORS.map((c)'), '色块与默认循环色共用同一份清单');
  assert.ok(src('src/algorithms/drawing.ts').includes('export const DRAWING_COLORS'));
});

test('选中态光晕：只作用于当前编辑中的画线，取消 / 完成后恢复，覆盖所有工具', () => {
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(!layer.includes('if (!preview) parts.push'), '不得给所有线默认光晕');
  assert.ok(layer.includes('if (sel) parts.push'), '只有当前选中线才画光晕');
  assert.ok(layer.includes('filterUnits="userSpaceOnUse"'),
    '水平 / 垂直 / 黄金分割线包围盒宽或高为 0，滤镜须用用户坐标固定区域，否则光晕被裁空');
  assert.ok(layer.includes('if (sel && this.editable && !d.locked)'), '手柄光晕同属选中态');
  assert.ok(layer.includes('const sel = !preview && this.editable && this.selected?.id === d.id'),
    '选中判定与工具类型无关，所有画线类型共用');
  assert.ok(layer.includes('if (!this.tool && this.editable) this.select(null)'),
    '点在绘图区外也取消选中，光晕随之消失');
  assert.ok(src('src/workspace/controls.ts').includes('setDrawingTool?.(null)')
    && src('src/elements/drawing-layer.ts').includes('if (!next) { this.selectedId = null;'),
    '完成画线（编辑态关闭）清空选中');
});

test('黄金分割与水平 / 垂直线：选中光晕可见、边界实线中间虚线', () => {
  const layer = src('src/elements/drawing-layer.ts');
  const algo = src('src/algorithms/drawing.ts');
  assert.ok(layer.includes('width="${(m.rect.w + 40).toFixed(1)}"'), '滤镜区域覆盖整个绘图区');
  assert.ok(!layer.includes('x="-50%"'), '不再使用按包围盒计算的滤镜区域');
  assert.ok(algo.includes('FIB_BOUNDARY.has(ratio)') && algo.includes('new Set([0, 1])'),
    '只有 0% / 100% 两条边界为实线');
  assert.ok(!algo.includes('FIB_STRONG'), '旧的 0.382/0.618 实线规则已移除');
  const h = drawingGeometry('hline', [{ x: 0, y: 50 }], rect);
  const v = drawingGeometry('vline', [{ x: 50, y: 0 }], rect);
  assert.equal(h.segments.length, 1);
  assert.equal(v.segments.length, 1);
  // 零高度 / 零宽度几何同样能生成光晕层（渲染层由 userSpaceOnUse 保证不被裁掉）
  assert.equal(h.segments[0].a.y, h.segments[0].b.y);
  assert.equal(v.segments[0].a.x, v.segments[0].b.x);
});

test('画线按分时 / K 线分别关联：数据与撤销栈独立，切换模式互不出现', () => {
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(layer.includes('private readonly store: Record<ChartMode, Drawing[]> = { intraday: [], candle: [] }'));
  assert.ok(layer.includes('private readonly histories: Record<ChartMode, DrawingHistory>'));
  assert.ok(layer.includes('private get drawings(): Drawing[] { return this.store[this.mode]; }'));
  assert.ok(layer.includes('private set drawings(list: Drawing[]) { this.store[this.mode] = list; }'));
  assert.ok(layer.includes('private get history(): DrawingHistory { return this.histories[this.mode]; }'));
  assert.ok(layer.includes('if (mode !== this.lastMode)') && layer.includes('this.selectedId = null'),
    '切模式须清理未完成的落点 / 选中 / 拖动');
  assert.ok(src('src/types.ts').includes('mode: ChartMode'), '状态须带当前模式');
  assert.ok(layer.includes('hiddenByMode'), '隐藏开关也按模式独立，切模式不会让另一模式的线看起来消失');
});

test('矩形 / 圆形（【其他】分组）：两点定外接框，复用线段渲染', () => {
  assert.equal(DRAWING_TOOL_MAP.rect.group, 'other');
  assert.equal(DRAWING_TOOL_MAP.circle.group, 'other');
  assert.equal(DRAWING_TOOL_MAP.rect.points, 2);
  assert.equal(DRAWING_TOOL_MAP.circle.points, 2);
  const pts = [{ x: 10, y: 20 }, { x: 80, y: 90 }];
  const box = drawingGeometry('rect', pts, rect);
  assert.equal(box.segments.length, 4, '矩形 4 条边');
  assert.equal(box.segments[0].a.x, 10);
  assert.equal(box.segments[3].b.y, box.segments[0].a.y, '首尾闭合');
  assert.deepEqual(box.handles, pts, '两个锚点都可拖动');
  const circle = drawingGeometry('circle', pts, rect);
  assert.equal(circle.segments.length, 36, '圆形用 36 段折线近似闭合曲线');
  const first = circle.segments[0].a, last = circle.segments.at(-1).b;
  assert.ok(Math.abs(first.x - last.x) < 1 && Math.abs(first.y - last.y) < 1, '首尾闭合');
  assert.deepEqual(circle.handles, pts);
  assert.equal(drawingGeometry('rect', [pts[0]], rect).segments.length, 0, '点数不足不出图');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes("t.group === 'other'") && ctl.includes("el(ctx, 'draw-other')"),
    '面板按分组渲染【其他】');
});
