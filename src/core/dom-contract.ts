/**
 * core 层跨模块共享的 DOM 契约常量（单一真源）。
 * 浮层标记、角色名与虚拟滚动选择器都在此登记，避免各模块硬编码字符串后不同步。
 */
/** 叠在 WebGL 画布之上的浮层（选区 / 画线），整体界面导出时按坐标贴回 */
export const CANVAS_OVERLAY_ATTR = 'data-canvas-overlay';
/** <stock-chart> 主浮层 / hover 弹层的角色标记，导出时用于去重 */
export const CHART_OVERLAY_ROLE = 'chart-overlay';
export const CHART_HOVER_ROLE = 'chart-hover';
/** 图片导出右键菜单 */
export const IMAGE_MENU_ROLE = 'image-export-menu';
/** 状态 JSON 粘贴弹窗 */
export const STATE_JSON_DIALOG_ROLE = 'state-json-dialog';
/** 工具栏溢出收纳浮层 */
export const TOOLBAR_OVERFLOW_ROLE = 'toolbar-overflow-menu';
/** 页头第二行指标溢出收纳浮层 */
export const METRICS_OVERFLOW_ROLE = 'metrics-overflow-menu';
/** 导出时需要冻结 scrollTop 的 light DOM 虚拟列表 */
export const COVER_SCROLL_SELECTOR = '.cover-scroll';
export const HIST_TAPE_SCROLL_SELECTOR = '.hist-tape-scroll';
export const SCROLL_FREEZE_SELECTORS: readonly string[] = [
  '.bo-list', COVER_SCROLL_SELECTOR, '.pano-list', HIST_TAPE_SCROLL_SELECTOR,
];
/** Shadow DOM 内联时需要冻结 scrollTop 的滚动容器 */
export const SHADOW_SCROLL_SELECTORS: readonly string[] = ['.view'];
/** 多栏 tape 当前窗口在全局时间线中的起点（由 workspace 窗口渲染函数写入） */
export const TAPE_WINDOW_FROM_ATTR = 'data-window-from';

/** workspace 状态模块采集 / 写回局部操作状态时用到的 DOM 契约 */
export const COVER_ACTIVE_TAB_SELECTOR = '[data-set].on';
export const DRAW_UI_SELECTOR = '.draw-ui';
export const SIDE_OPEN_SELECTOR = '.tape-card.side-open';
export const HIST_MINI_SELECTOR = '.cover-intraday stock-chart';
