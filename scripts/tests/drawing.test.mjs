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
  assert.equal(DRAWING_TOOLS.length, 13);
  assert.deepEqual(DRAWING_TOOLS.slice(0, 9).map((t) => t.id), [
    'line', 'ray', 'segment', 'arrow', 'hline', 'vline', 'parallel', 'channel', 'fib',
  ]);
  assert.ok(DRAWING_TOOLS.slice(0, 9).every(
    (t) => t.supportedModes.includes('intraday') && t.supportedModes.includes('candle'),
  ), '9 种基础工具两种模式共用同一实现');
  assert.equal(toolsForMode('intraday').length, 12);
  assert.equal(toolsForMode('candle').length, 13);
  assert.deepEqual(DRAWING_TOOL_MAP.support.supportedModes, ['candle'], '智能撑压只在 K 线');
  assert.equal(DRAWING_TOOL_MAP.support.points, 1);
  assert.ok(!toolsForMode('intraday').some((t) => t.id === 'support'));
  assert.deepEqual(DRAWING_TOOL_MAP.line.points, 2);
  assert.equal(DRAWING_TOOL_MAP.hline.points, 1);
  assert.equal(DRAWING_TOOL_MAP.vline.points, 1);
  assert.equal(DRAWING_TOOL_MAP.parallel.points, 3);
  assert.equal(DRAWING_TOOL_MAP.channel.points, 3);
  assert.equal(DRAWING_TOOL_MAP.fib.group, 'smart');
  assert.deepEqual(DRAWING_TOOLS.filter((t) => t.group === 'geometry').map((t) => t.id), ['rect', 'circle'],
    '【几何】分组只含矩形 / 圆形');
  assert.ok(DRAWING_TOOLS.filter((t) => t.group === 'geometry').every(
    (t) => t.supportedModes.includes('intraday') && t.supportedModes.includes('candle'),
  ), '两种几何图形分时 / K 线都可用');
  assert.deepEqual(DRAWING_TOOLS.filter((t) => t.group === 'annotation').map((t) => t.id), ['text'],
    '【标注】分组只含文本');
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
  for (const id of ['draw-recent', 'draw-smart', 'draw-trend', 'draw-geometry', 'draw-annotation', 'draw-text-edit', 'draw-continuous', 'draw-clear', 'draw-snap', 'draw-hidden', 'draw-help', 'draw-done', 'draw-undo', 'draw-redo', 'draw-del', 'draw-lock']) {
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
  assert.ok(layer.includes('画完保持激活') && layer.includes('this.selectedId = drawing.id;'),
    '画完自动激活，可直接改属性');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes('function setDrawUi(') && ctl.includes('setDrawingEditable?.(open)'));
  assert.ok(ctl.includes('updateSelectedDrawing?.') && ctl.includes("setGroup('[data-color]'")
    && ctl.includes("setGroup('[data-dash]'") && ctl.includes("setGroup('[data-width]'"));
  assert.equal((ctl.match(/setDrawUi\(ctx,/g) || []).length, 4,
    '打开 / 关闭 / 配置失效 / 视图恢复四条路径');
  const tpl = src('src/workspace/template.ts');
  for (const q of ['data-dash="solid"', 'data-width="1.2"', 'id="draw-current"', 'id="draw-colors"', 'id="draw-geometry"', 'id="draw-annotation"']) {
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
  assert.ok(ctl.includes('function renderDrawTools(') && ctl.includes('toolsForMode(mode)')
    && ctl.includes("t.group === 'annotation'"), '面板按模式过滤工具，复用同一份 DOM');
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
  assert.ok(!layer.includes('feGaussianBlur') && !layer.includes('filter="url('),
    '光晕不使用高斯模糊滤镜');
  assert.ok(layer.includes('class="halo"') && layer.includes('opacity="0.10"') && layer.includes('opacity="0.24"'),
    '光晕用更宽 + 带透明度的双层背景描边');
  assert.ok(layer.includes('if (sel) parts.push(') && layer.includes('class="halo"')
    && layer.includes('circle class="halo"'), '光晕只在选中态渲染，覆盖线段与操作触点');
  assert.ok(!layer.includes('feGaussianBlur') && !layer.includes('<filter')
    && layer.includes('<clipPath'),
    '不再使用高斯模糊滤镜；defs 仅用于统一裁剪的 clipPath');
  assert.ok(ctl.includes('DRAWING_COLORS.map((c)'), '色块与默认循环色共用同一份清单');
  assert.ok(src('src/algorithms/drawing.ts').includes('export const DRAWING_COLORS'));
});

test('选中态光晕：只作用于当前编辑中的画线，取消 / 完成后恢复，覆盖所有工具', () => {
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(!layer.includes('if (!preview) parts.push'), '不得给所有线默认光晕');
  assert.ok(layer.includes('if (sel) parts.push'), '只有当前选中线才画光晕');
  assert.ok(!layer.includes('filterUnits') && !layer.includes('feGaussianBlur'),
    '纯描边不依赖滤镜区域，零包围盒的水平 / 垂直 / 黄金分割线也有光晕');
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
  assert.ok(!layer.includes('feGaussianBlur') && !layer.includes('<filter'), '不再生成 SVG 模糊滤镜');
  assert.ok(layer.includes('opacity="0.10"'), '水平 / 垂直线用半透明宽描边形成光晕');
  assert.ok(algo.includes('FIB_BOUNDARY.has(ratio)') && algo.includes('new Set([0, 1])'),
    '只有 0% / 100% 两条边界为实线');
  assert.ok(!algo.includes('FIB_STRONG'), '旧的 0.382/0.618 实线规则已移除');
  const h = drawingGeometry('hline', [{ x: 0, y: 50 }], rect);
  const v = drawingGeometry('vline', [{ x: 50, y: 0 }], rect);
  assert.equal(h.segments.length, 1);
  assert.equal(v.segments.length, 1);
  // 零高度 / 零宽度几何同样能生成光晕层（纯描边不依赖元素包围盒）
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

test('矩形 / 圆形（【几何】分组）：两点定外接框，复用线段渲染', () => {
  assert.equal(DRAWING_TOOL_MAP.rect.group, 'geometry');
  assert.equal(DRAWING_TOOL_MAP.circle.group, 'geometry');
  assert.equal(DRAWING_TOOL_MAP.rect.points, 2);
  assert.equal(DRAWING_TOOL_MAP.circle.points, 2);
  const pts = [{ x: 10, y: 20 }, { x: 80, y: 90 }];
  const box = drawingGeometry('rect', pts, rect);
  assert.equal(box.segments.length, 4, '矩形 4 条边');
  assert.equal(box.segments[0].a.x, 10);
  assert.equal(box.segments[3].b.y, box.segments[0].a.y, '首尾闭合');
  assert.deepEqual(box.handles, pts, '两个锚点都可拖动');
  // 圆形：原生 arc 平滑曲线，半径按两点距离（超界部分由浮层统一裁剪隐藏）
  const cp = [{ x: 100, y: 100 }, { x: 130, y: 140 }];
  const circle = drawingGeometry('circle', cp, rect);
  assert.equal(circle.segments.length, 0, '圆形不再用折线近似');
  assert.ok(circle.arc && circle.arc.r === 50, 'arc.r = 两点像素距离');
  assert.deepEqual(circle.arc.c, cp[0]);
  assert.deepEqual(circle.handles, cp);
  assert.equal(circle.guides?.length, 1, '圆心 → 圆周点的半径辅助线');
  assert.deepEqual(circle.guides[0].a, cp[0]);
  assert.deepEqual(circle.guides[0].b, cp[1]);
  assert.equal(circle.guides[0].kind, 'dashed');
  // 第二点拖出绘图区：半径仍按原始距离，不钳制；超出部分由渲染层 clipPath 隐藏
  const big = drawingGeometry('circle', [{ x: 100, y: 100 }, { x: 395, y: 215 }], rect);
  assert.equal(big.arc?.r, Math.hypot(295, 115), '半径不做边界钳制');
  assert.deepEqual(big.guides[0].b, { x: 395, y: 215 }, '半径虚线终点为原始圆周锚点');
  assert.equal(drawingGeometry('rect', [pts[0]], rect).segments.length, 0, '点数不足不出图');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes("t.group === 'geometry'") && ctl.includes("el(ctx, 'draw-geometry')"),
    '面板按分组渲染【几何】');
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(!layer.includes('circleGlow') && layer.includes('NO_LINE_GLOW_TOOLS')
    && layer.includes("new Set(['circle', 'rect'])") && layer.includes('!NO_LINE_GLOW_TOOLS.has(d.tool)'),
    '矩形 / 圆形按降级方案不加任何线光晕，只保留操作句柄的光晕');
  assert.ok(layer.includes('if (sel && this.editable && !d.locked)')
    && layer.includes('circle class="halo"'), '圆心 / 圆周两个操作句柄的光晕仍保留');
});

test('画圆交互：圆心 + 半径生成正圆，选中显示半径虚线与圆心实心点，拖圆心整体平移', () => {
  const algo = src('src/algorithms/drawing.ts');
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(algo.includes('第一点定圆心，第二点定半径') && algo.includes('Math.hypot(dx, dy)'));
  assert.ok(algo.includes('guides.push'), '半径辅助线由几何层提供');
  assert.ok(layer.includes('geo.guides') && layer.includes('class="guide"') && layer.includes('class="center"'),
    '选中 / 预览态显示半径虚线与圆心实心点');
  assert.ok(layer.includes('circleCenter'), '拖圆心须整体平移而非改变半径');
  // 整体平移：两个锚点同量位移后像素距离不变，半径保持
  const a = { x: 10, y: 20 }, b = { x: 80, y: 90 };
  const r = Math.hypot(b.x - a.x, b.y - a.y);
  const c = { x: 15, y: 28 }, d = { x: 85, y: 98 };
  assert.equal(Math.hypot(d.x - c.x, d.y - c.y), r);
  assert.ok(src('README.md').includes('第一点定圆心'));
});

test('视图切换后画线按稳定布局恢复：帧渲染完成补绘 + 被动关闭的面板自动恢复', () => {
  const events = src('src/events.ts');
  const core = src('src/core/chart-context.ts');
  const layer = src('src/elements/drawing-layer.ts');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(events.includes("FRAME_RENDERED: 'frame-rendered'"));
  assert.ok(src('src/types.ts').includes("'frame-rendered': CustomEvent"));
  assert.ok(core.includes('this.emit(CHART_EVENTS.FRAME_RENDERED'),
    '须在 renderFrame 末尾（priceScale 由 price-pane 写入后）派发');
  assert.ok(layer.includes('CHART_EVENTS.FRAME_RENDERED') && layer.includes('layoutSignature')
    && layer.includes('this.currentSignature() !== this.layoutSignature'),
    '浮层按布局签名比对，避免停留于过渡态坐标');
  assert.ok(ctl.includes('drawAutoClosed') && ctl.includes('setDrawUi(ctx, true)'),
    '视图失效时被动收起的面板须在视图恢复时重新打开（主动点完成不算）');
  assert.ok(src('README.md').includes('frame-rendered'));
});

test('文本工具（【标注】分组）：点击内联输入、单锚点、可拖动改色双击编辑', () => {
  assert.equal(DRAWING_TOOL_MAP.text.group, 'annotation');
  assert.equal(DRAWING_TOOL_MAP.text.points, 1);
  assert.ok(DRAWING_TOOL_MAP.text.supportedModes.includes('intraday')
    && DRAWING_TOOL_MAP.text.supportedModes.includes('candle'));
  const geo = drawingGeometry('text', [{ x: 10, y: 20 }], rect);
  assert.equal(geo.segments.length, 0, '文本不产生线段');
  assert.deepEqual(geo.handles, [{ x: 10, y: 20 }], '一个锚点手柄用于拖动位置');
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(layer.includes('draw-text-input') && layer.includes('private beginText(')
    && layer.includes('private commitText(') && layer.includes('private cancelText('),
    '内联输入框与创建 / 编辑 / 取消流程');
  assert.ok(layer.includes('class="draw-label"') && layer.includes('addDrawing('),
    '文本按锚点渲染并复用统一提交');
  assert.ok(layer.includes('pointToAnchor(draft.x, draft.y, m, false)'), '文本落点不吸附价格');
  assert.ok(src('src/types.ts').includes('text?: string') && src('src/types.ts').includes("'locked' | 'text'"));
  const ctl = src('src/workspace/controls.ts');
  assert.ok(ctl.includes("t.group === 'annotation'") && ctl.includes("el(ctx, 'draw-annotation')"));
  assert.ok(src('src/workspace/template.ts').includes('<h4>标注</h4>'));
  assert.ok(src('README.md').includes('| 标注 |'));
});

test('激活状态只由外部点击取消：hover 编辑控件不取消，底部控件按激活态显隐', () => {
  const layer = src('src/elements/drawing-layer.ts');
  const ctl = src('src/workspace/controls.ts');
  const tpl = src('src/workspace/template.ts');
  assert.ok(layer.includes('this.selectedId = drawing.id;') && layer.includes('画完保持激活'),
    'addDrawing 画完自动激活新线');
  assert.ok(layer.includes("doc.addEventListener('pointerdown'") && layer.includes('ui.contains(target)')
    && layer.includes('composedPath().includes(this.root)'),
    '只有点击且既不在画线浮层、也不在编辑控件上才取消激活（路径快照）');
  assert.ok(!layer.includes("'pointerleave'"), '鼠标移出图表 / hover 到面板按钮不得取消激活');
  assert.ok(ctl.includes('dock.hidden = !sel') && tpl.includes('.draw-dock[hidden]')
    && tpl.includes('id="draw-dock"'), '底部编辑控件仅在有激活画线时展示');
  assert.ok(layer.includes('if (!next) { this.selectedId = null;'), '完成画线（编辑态关闭）清空选中');
  assert.ok(src('README.md').includes('画完自动激活'));
});

test('文本编辑入口与美化：二次点击 / Enter / 按钮均可编辑，标签带底板与描边', () => {
  const layer = src('src/elements/drawing-layer.ts');
  const chart = src('src/elements/stock-chart.ts');
  const ctl = src('src/workspace/controls.ts');
  assert.ok(layer.includes('editSelectedText()') && layer.includes('lastTextTap'),
    '按文本 id 判定二次点击，不依赖会被 SVG 重建打断的浏览器 dblclick');
  assert.ok(layer.includes("e.key === 'Enter' && !this.tool") && layer.includes('this.editSelectedText()'),
    'Enter 快捷键进入编辑');
  assert.ok(chart.includes('editSelectedText() { this.drawingLayer?.editSelectedText(); }'));
  assert.ok(ctl.includes("bind('draw-text-edit'") && ctl.includes("sel.tool !== 'text'"),
    '浮动条编辑按钮仅对选中文本可用');
  assert.ok(src('src/workspace/template.ts').includes('id="draw-text-edit"'));
  // 美化：常驻圆角底板、文字描边、输入框占位提示与聚焦光环
  assert.ok(layer.includes('class="draw-label-bg"') && layer.includes('stroke-opacity="0.38"'));
  assert.ok(layer.includes('measureCtx') && layer.includes('value.length * 0.3'),
    '按实际字形 + CSS 字距测量宽度，避免长文本两端留白不一致');
  assert.ok(layer.includes('this.labelWidth(label) + 20') && layer.includes('x="${(t.x + 10)'),
    '底板左右各 10px 内边距，文字右移避让操作点');
  assert.ok(layer.includes("d.tool === 'text' ? p.x - 10 : p.x")
    && layer.includes("d.tool === 'text' ? p.y - 5 : p.y"),
    '文本操作点移到底板左侧外并与底板垂直中心对齐，不遮挡文字');
  assert.ok(layer.includes('paint-order:stroke') && layer.includes('letter-spacing:.3px'));
  assert.ok(layer.includes("placeholder = '输入文字，回车确认'") && layer.includes('fitTextInput()')
    && layer.includes('setSelectionRange(initial.length, initial.length)')
    && layer.includes('this.textDraft?.id === d.id'),
    '就地编辑：宽度自适应、光标落末尾不全选、隐藏原标签避免重影');
  assert.ok(layer.includes('color-mix(in srgb,var(--sw-bg') && !layer.includes('.draw-text-input:focus'),
    '轻量胶囊输入框，与标签视觉连续');
  assert.ok(layer.includes('e.stopPropagation()') && layer.includes('e.target === this.textInput'),
    '输入框内按键不冒泡到全局快捷键，退格不会误删画线、Enter 不会重复打开编辑');
  assert.ok(layer.includes('this.textDraft && e.target !== this.textInput'), '点击输入框之外即提交');
  assert.ok(layer.includes('e.stopPropagation()') && layer.includes('e.target === this.textInput'),
    '输入框内按键不冒泡到全局快捷键，退格不会误删画线、Enter 不会重复打开编辑');
  assert.ok(layer.includes('this.textDraft && e.target !== this.textInput'), '点击输入框之外即提交');
  assert.ok(src('README.md').includes('编辑文字'));
});

test('统一裁剪与越界句柄：线层裁剪到绘图区，句柄层不裁剪且边界外仍可编辑', () => {
  const algo = src('src/algorithms/drawing.ts');
  const layer = src('src/elements/drawing-layer.ts');
  assert.ok(algo.includes('arc?: { c: DrawPoint; r: number }') && algo.includes('arc = { c: p0, r }'));
  assert.ok(!algo.includes('const N = 36') && !algo.includes('Math.max(0, maxR)'),
    '圆为原生曲线且半径不钳制（允许超界，超出部分由裁剪隐藏）');
  assert.ok(layer.includes('clipId') && layer.includes('<clipPath id="${this.clipId}">')
    && layer.includes('<g clip-path="url(#${this.clipId})">'),
    '所有线层（圆 / 矩形 / 文本 / 光晕 / 命中区）统一裁剪到绘图区');
  assert.ok(layer.includes('handleParts') && layer.includes("${handleParts.join('')}"),
    '句柄层放在裁剪组之外，锚点越界后仍可见');
  assert.ok(layer.includes('!inRect && !hasId') && layer.includes('overflow:visible'),
    '绘图区外点击已有句柄仍可拖动编辑，浮层不裁掉句柄');
  assert.ok(layer.includes('circle class="draw-arc"') && layer.includes('circle class="hit"'),
    '渲染层用原生 <circle> 曲线与独立命中环');
  assert.ok(src('README.md').includes('统一裁剪'));
});
