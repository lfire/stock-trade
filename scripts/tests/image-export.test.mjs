// 图片导出：WebGL 缓冲保留、画布 + 浮层合成、组件与 workspace API。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('导出契约：缓冲保留、浮层与整体界面合成、组件 / workspace API 与文档', () => {
  const renderer = src('src/gl/renderer.ts');
  const composer = src('src/elements/image-export.ts');
  const chart = src('src/elements/stock-chart.ts');
  const ws = src('src/elements/stock-workspace.ts');
  const io = src('src/workspace/module-io.ts');
  const readme = src('README.md');
  assert.ok(renderer.includes('preserveDrawingBuffer: true'),
    'WebGL 缓冲保留，导出时可读到已绘制画面');
  assert.ok(composer.includes('export function composeChartImage')
    && composer.includes("querySelectorAll<HTMLElement>('span')")
    && composer.includes('ctx.drawImage(glCanvas')
    && composer.includes('ctx.fillText(text'), '2D 画布合成 WebGL 画面与浮层文字');
  assert.ok(composer.includes('options.includeOverlay !== false')
    && composer.includes('scale = Math.max(1, Math.min(4'), '可关闭浮层、倍率钳制');
  assert.ok(chart.includes('async exportImage(') && chart.includes('async downloadImage(')
    && chart.includes('requestAnimationFrame') && chart.includes('composeChartImage('),
    '组件 API 导出前等待一帧渲染');
  assert.ok(ws.includes('exportImage(options: ImageExportOptions') && ws.includes('downloadImage(filename'),
    'workspace 委托内部 chart');
  assert.ok(io.includes('stock-chart.exportImage') && io.includes('stock-workspace.exportImage'));
  assert.ok(readme.includes('## 图片导出') && readme.includes('preserveDrawingBuffer')
    && readme.includes('workspace-export.png') && readme.includes('copyImage'));
  assert.ok(composer.includes('inlineShadowRoots') && composer.includes('scopeShadowCss')
    && composer.includes('任何结构改动之前') && composer.includes('target.style.height ='),
    'Shadow DOM 盘口 / 逐笔明细内联、样式隔离与宿主尺寸固定');
  assert.ok(composer.includes('freezeScroll') && composer.includes('SCROLL_FREEZE_SELECTORS')
    && composer.includes('scrollTop') && composer.includes('translateY'),
    '虚拟列表滚动位置冻结，区间命中的红色行不会滚出可见窗口');
  assert.ok(ws.includes('CANVAS_OVERLAY_ATTR') && ws.includes('transparentBg: trans')
    && composer.includes('overlayLayer') && composer.includes('transparentBg')
    && composer.includes('background-image:${') && composer.includes('isDark') && composer.includes('neutralDark')
    && src('src/elements/intraday-range.ts').includes("setAttribute(CANVAS_OVERLAY_ATTR, 'intraday-range')")
    && src('src/elements/range-selection.ts').includes("setAttribute(CANVAS_OVERLAY_ATTR, 'range')")
    && src('src/elements/drawing-layer.ts').includes("setAttribute(CANVAS_OVERLAY_ATTR, 'drawing')"),
    '分时 / K 线选区与画线层一起导出，浅色背景透明化后叠回图形');
  assert.ok(composer.includes('composeWorkspaceImage') && composer.includes('foreignObject')
    && composer.includes('data:image/svg+xml') && composer.includes('domOverlayRects')
    && composer.includes('CHART_OVERLAY_ROLE') && composer.includes('CHART_HOVER_ROLE'),
    '整体界面：data URL SVG + foreignObject、浮层去重、侧栏 DOM 区域复原');
  assert.ok(composer.includes("cv.closest('stock-chart')") && composer.includes('mini.exportImageResult'),
    '覆盖视图的历史分时 mini 也走自身浮层合成，导出图不丢坐标刻度');
  assert.ok(chart.includes('overlay.dataset.role = CHART_OVERLAY_ROLE')
    && chart.includes('async exportImageResult('), '浮层标记与图形位图结果');
  assert.ok(ws.includes('composeWorkspaceImage(') && ws.includes('scope === \'chart\'')
    && ws.includes('async copyImage(') && ws.includes('sideSlot'),
    'workspace 默认整体导出、chart 范围回退、剪贴板复制与侧栏复原');
});

test('整体界面导出：包含页头 / 工具栏 / 侧栏，且可复制与回退图形范围', () => {
  const ws = src('src/elements/stock-workspace.ts');
  const readme = src('README.md');
  assert.ok(ws.includes('chart.sideSlot')
    && ws.includes(".querySelector<HTMLElement>('.detail-cover')")
    && ws.includes('CANVAS_OVERLAY_ATTR'),
    '右侧栏、覆盖视图、选区与画线层都作为画布上方 DOM 区域复原');
  assert.ok(ws.includes('async exportImage(options: ImageExportOptions')
    && ws.includes('async downloadImage(') && ws.includes('async copyImage('));
  assert.ok(readme.includes('默认导出**整体界面**') && readme.includes('scope'));
});

test('右键复制：独立 lifecycle 模块接管菜单与 copy 事件', () => {
  const actions = src('src/workspace/image-actions.ts');
  const ws = src('src/elements/stock-workspace.ts');
  const readme = src('README.md');
  assert.ok(actions.includes("addEventListener('contextmenu'") && actions.includes('preventDefault()')
    && actions.includes('showMenu(') && actions.includes('hideMenu('),
    '图表区域右键被接管，显示完整界面菜单');
  assert.ok(actions.includes('menu.dataset.role = IMAGE_MENU_ROLE')
    && actions.includes('复制完整界面图片') && actions.includes('下载完整界面图片')
    && actions.includes('下载图形画布'), '菜单三项与常量角色');
  assert.ok(actions.includes("addEventListener('copy'") && actions.includes('if (sel) return;')
    && actions.includes('host.copyImage()'), '无文本选区时复制整体界面，选区非空放行文本');
  assert.ok(ws.includes('_imageActionsCleanup') && ws.includes('this._imageActionsCleanup?.()')
    && !ws.includes('showImageMenu'), '根组件只挂载 / 卸载，cleanup 由模块返回');
  assert.ok(readme.includes('右键复制') && readme.includes('裸 WebGL 位图'));
});

test('多栏明细行选中：独立 lifecycle 模块、多选、跨栏迁移与滚动恢复', () => {
  const detail = src('src/workspace/detail.ts');
  const rowSel = src('src/workspace/detail-row-selection.ts');
  const tape = src('src/elements/trade-tape.ts');
  const readme = src('README.md');
  assert.ok(!tape.includes('selectedIndex') && !tape.includes('selectedTape'),
    '组件内点击选中已回退，主图侧栏点击语义不受影响');
  assert.ok(detail.includes('mountDetailRowSelection(ctx, signal)')
    && detail.includes('syncDetailRowSelection(ctx)') && detail.includes('cleanupRowSelection()'),
    'detail.ts 只挂载 / 同步 / 卸载模块');
  assert.ok(rowSel.includes('WeakMap') && rowSel.includes('readPicked') && rowSel.includes('writePicked')
    && rowSel.includes('rowKey') && rowSel.includes('MutationObserver') && rowSel.includes('isMultiTape')
    && rowSel.includes('findRowAt') && rowSel.includes('keys.add(key)') && rowSel.includes('keys.delete(key)')
    && rowSel.includes("addEventListener('scroll'") && rowSel.includes('capture: true')
    && rowSel.includes('CHART_EVENTS.TAPE_SCROLL'),
    '模块内全局集合（按实例隔离）、多选、坐标反查与滚动恢复');
  assert.ok(readme.includes('多栏明细行选中') && readme.includes('支持**多选**')
    && readme.includes('迁移到相邻栏') && readme.includes('展开 / 收起'));
});

test('新增能力符合模块化模式：生命周期模块、常量单一真源、按实例状态', () => {
  const detail = src('src/workspace/detail.ts');
  const ws = src('src/elements/stock-workspace.ts');
  const rowSel = src('src/workspace/detail-row-selection.ts');
  const actions = src('src/workspace/image-actions.ts');
  const constants = src('src/core/dom-contract.ts');
  const ie = src('src/elements/image-export.ts');
  assert.ok(rowSel.includes('export function mountDetailRowSelection')
    && rowSel.includes('export function syncDetailRowSelection')
    && rowSel.includes('WeakMap') && rowSel.includes('MutationObserver'),
    '多栏行选中是独立 lifecycle 模块，状态与观察器按实例隔离');
  assert.ok(actions.includes('export function mountImageActions') && actions.includes('WeakMap')
    && !ws.includes('showImageMenu') && ws.includes('_imageActionsCleanup'),
    '右键菜单抽为独立模块，根组件只挂载 / 卸载');
  assert.ok(constants.includes('CANVAS_OVERLAY_ATTR') && constants.includes('SCROLL_FREEZE_SELECTORS')
    && ie.includes('SCROLL_FREEZE_SELECTORS') && ie.includes('CHART_OVERLAY_ROLE'),
    'DOM 标记与选择器集中在 workspace/constants 单一真源');
  assert.ok(!detail.includes('PICK_BG') && !detail.includes('tapeObservers')
    && detail.includes('mountDetailRowSelection(ctx, signal)')
    && detail.includes('syncDetailRowSelection(ctx)')
    && detail.includes('cleanupRowSelection()'),
    'detail.ts 不再内联交互细节，只调模块 mount / sync / cleanup');
  assert.ok(src('README.md').includes('架构归属'));
});

test('列表 / 买卖单共享选中态：数据集 + 全局记录索引，符合模块化', () => {
  const rowSel = src('src/workspace/detail-row-selection.ts');
  const detail = src('src/workspace/detail.ts');
  const dom = src('src/core/dom-contract.ts');
  assert.ok(rowSel.includes('currentRecordSet') && rowSel.includes("c.tapeSet === 'trades'")
    && rowSel.includes('TAPE_WINDOW_FROM_ATTR') && rowSel.includes('from + local')
    && rowSel.includes('recordSetByRoot'),
    '选中标识按数据集 + 全局索引，跨视图共享、换数据集清空，逻辑仍在独立模块');
  assert.ok(dom.includes('TAPE_WINDOW_FROM_ATTR')
    && (detail.match(/setAttribute\(TAPE_WINDOW_FROM_ATTR/g) || []).length === 2,
    '窗口起点由 core 层常量登记，两个窗口渲染函数各写一行');
  assert.ok(src('README.md').includes('两个视图**共享**'));
});
