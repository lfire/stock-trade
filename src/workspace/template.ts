/**
 * <stock-workspace> 根组件的静态资源（light DOM，视觉零变化）。
 * 组件 CSS 分段源在 CSS_SOURCE，页面壳 CSS 在 shell-css.ts，二者由
 * <stock-workspace> 的 ensureStyles() 合并注入实例内 <style>（index.html 不含 <style>）。
 * WORKSPACE_CSS / WORKSPACE_TEMPLATE 是 full 预设的全量输出常量，纯常量、无副作用，
 * 不含任何运行时逻辑；数据由 workspace.data 注入。
 *
 * 阶段二（DOM/CSS 按需）：CSS 分段源 CSS_SOURCE 用顶格的 @module:key 标记注释
 * 切成连续片段，buildWorkspaceCSS() 按启用模块的 cssKeys 拼接片段并过滤标记行；
 * 模板拆成有序切片 TEMPLATE_SLICES，每片声明 id + owners（拥有它的模块 id）+ 可选 always，
 * templateSliceEnabled() 用「owners 命中」或「启用模块 templateSlices 显式声明该 id」决定是否输出；
 * registerTemplateSlice() 让新模块登记独占 DOM 切片，无需改内置白名单。
 * 装载依据全部来自 MODULE_CATALOG 的 templateSlices / cssKeys / lifecycle（templateKeys 兼容保留）。
 * full 预设下两者的输出与 WORKSPACE_CSS / WORKSPACE_TEMPLATE 常量逐字符一致（向后兼容）。
 */
import { MODULE_CATALOG, resolveModules } from './module-catalog';

/** full 预设的启用模块清单（依赖拓扑序），作为全量常量与默认行为的唯一真源。 */
const fullModules: string[] = resolveModules({ preset: 'full' });

/* ------------------------------------------------------------------ CSS 分段 */

/**
 * 带标记注释的 CSS 分段源：内容 = 原 WORKSPACE_CSS 逐字 + 顶格标记行
 * （key ∈ base/header/toolbar/paneBars/tapeCard/detailCover/panorama/depthBook）。
 * 标记行本身不输出，仅作分段边界；base 片段无条件保留。
 */
const CSS_SOURCE: string = `
/* @module:base */
      /* 组件宽度自适应范围：根元素随容器在 [640, 1600] 内伸缩；宽度增量由
         main-canvas-layout 全部分配给中列主图 / 副图，右侧栏保持定宽（210 / 170）。 */
      stock-workspace {
        display: block;
        box-sizing: border-box;
        width: 100%;
        min-width: 640px;
        max-width: 1600px;
      }
      /* 滚动条全工程单一真源（与大单透视左侧栏一致）：细滑块 + 透明轨道。
         scrollbar-color 由 applyScrollbarTheme 写在主题根元素、可继承；
         scrollbar-width 用 :where() 降低优先级统一为 thin —— 刻意隐藏滚动条的
         虚拟列表（.cover-scroll / .pano-list / .hist-tape-scroll / depth-book / trade-tape .view）
         有更高优先级的 none，保持隐藏、不产生滚动条，故不参与样式差异。
         Safari 等只认 ::-webkit-scrollbar 的浏览器由下方同色细滑块规则兜底。 */
      stock-workspace, :where(stock-workspace *) { scrollbar-width: thin; }
      stock-workspace ::-webkit-scrollbar { width: 8px; height: 8px; }
      stock-workspace ::-webkit-scrollbar-track,
      stock-workspace ::-webkit-scrollbar-corner { background: transparent; }
      stock-workspace ::-webkit-scrollbar-thumb {
        border: 2px solid transparent;
        border-radius: 4px;
        background: color-mix(in srgb, var(--sw-muted, #6B7280) 45%, transparent) padding-box;
      }
      stock-workspace ::-webkit-scrollbar-thumb:hover {
        background: color-mix(in srgb, var(--sw-muted, #6B7280) 70%, transparent) padding-box;
      }
      /* 侧栏区间统计卡片（分时 / K 线共用，窄栏 210px 适配）：属全局组件样式，
         放 base 段无条件加载；统计面板在 stock-chart 内部，与工具栏模块是否启用无关 */
      .sc-irange-stats .irs-card { font: 11px/1.5 system-ui, -apple-system, "PingFang SC", sans-serif; color: var(--sw-text, #1F2329); }
      .sc-irange-stats .irs-head { display: flex; flex-direction: column; gap: 2px; padding-bottom: 8px; border-bottom: 1px solid var(--sw-line, #ECEEF1); font-weight: 600; }
      .sc-irange-stats .irs-head span { font-weight: 400; color: var(--sw-muted, #6B7280); font-size: 10px; }
      .sc-irange-stats .irs-main { display: flex; flex-direction: column; gap: 2px; padding: 10px 0 8px; }
      .sc-irange-stats .irs-main span { color: var(--sw-muted, #6B7280); font-size: 10px; }
      .sc-irange-stats .irs-main b { font-size: 24px; line-height: 1.1; font-weight: 600; font-variant-numeric: tabular-nums; }
      .sc-irange-stats .up { color: var(--sw-up, #E24B4A); }
      .sc-irange-stats .down { color: var(--sw-down, #1D9E75); }
      .sc-irange-stats .flat { color: var(--sw-muted, #6B7280); }
      .sc-irange-stats .irs-tiers { display: flex; flex-direction: column; gap: 6px; padding: 6px 0 10px; border-bottom: 1px solid var(--sw-line, #ECEEF1); }
      .sc-irange-stats .irs-tier { display: grid; grid-template-columns: 52px 1fr 54px; align-items: center; gap: 4px; }
      .sc-irange-stats .irs-tier-label { color: var(--sw-muted, #6B7280); font-size: 10px; white-space: nowrap; }
      .sc-irange-stats .irs-tier b { text-align: right; font-size: 10px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .sc-irange-stats .irs-bars { display: flex; align-items: center; height: 8px; gap: 1px; }
      .sc-irange-stats .irs-bars i { height: 8px; display: block; }
      .sc-irange-stats .irs-bars .sell { margin-left: auto; background: var(--sw-down, #1D9E75); border-radius: 2px 0 0 2px; }
      .sc-irange-stats .irs-bars .mid { width: 1px; height: 10px; background: var(--sw-line, #ECEEF1); }
      .sc-irange-stats .irs-bars .buy { background: var(--sw-up, #E24B4A); border-radius: 0 2px 2px 0; }
      .sc-irange-stats .irs-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 8px; padding: 10px 0; }
      .sc-irange-stats .irs-grid div { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
      .sc-irange-stats .irs-grid span { color: var(--sw-muted, #6B7280); font-size: 10px; }
      .sc-irange-stats .irs-grid b { font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .sc-irange-stats .irs-foot { color: var(--sw-muted, #6B7280); font-size: 10px; border-top: 1px solid var(--sw-line, #ECEEF1); padding-top: 8px; }
      .bar {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        padding: 10px 20px;
        background: var(--sw-panel, #F7F8FA);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        position: relative;
      }
      #ma-panel {
        position: absolute;
        top: 100%;
        right: 12px;
        z-index: 30;
        width: 290px;
        background: var(--sw-bg, #FFFFFF);
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 8px;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.1);
        padding: 10px 12px;
      }
      #ma-panel h3 {
        margin: 0 0 8px;
        font-size: 12px;
        font-weight: 500;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      #ma-panel .ma-row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin: 5px 0;
        font-size: 12px;
      }
      #ma-panel input[type="number"] {
        width: 60px;
        font: 12px system-ui;
        padding: 3px 5px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 5px;
        /* 显式取主题色：不依赖浏览器原生默认（暗色下原生是中灰底，与面板不协调） */
        background: var(--sw-bg, #FFFFFF);
        color: var(--sw-text, #1F2329);
        outline: none;
      }
      #ma-panel input[type="number"]:focus { border-color: var(--sw-link, #1b5fbf); }
      #ma-panel input[type="color"] {
        width: 28px;
        height: 24px;
        padding: 0;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 5px;
        background: var(--sw-bg, #FFFFFF);
        cursor: pointer;
      }
      #ma-panel button {
        padding: 3px 8px;
        font-size: 11px;
      }
      button,
      select {
        font: 12px system-ui;
        padding: 5px 10px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 6px;
        background: var(--sw-panel, #F7F8FA);
        color: var(--sw-text, #1F2329);
        cursor: pointer;
      }
      .bar select {
        line-height: 16px;
      }
      /* 所有下拉统一自绘箭头：箭头右缘距边框 10px、文字右侧留 24px；
         颜色随 --sw-muted 自动适配明暗主题，不再用贴边的系统原生箭头 */
      select {
        -webkit-appearance: none;
        appearance: none;
        padding-right: 24px;
        /* 激活底色单一真源：各视图的特例规则也引用它 */
        --sw-select-active-bg: color-mix(in srgb, var(--sw-link, #1b5fbf) 12%, var(--sw-panel, #F7F8FA));
        background-image:
          linear-gradient(45deg, transparent 50%, var(--sw-muted, #6B7280) 50%),
          linear-gradient(135deg, var(--sw-muted, #6B7280) 50%, transparent 50%);
        background-position:
          calc(100% - 14px) center,
          calc(100% - 10px) center;
        background-size: 4px 4px, 4px 4px;
        background-repeat: no-repeat;
      }
      /* 下拉激活样式只在操作时出现（hover / 键盘聚焦 / 按下），选完不常亮 */
      select:not(:disabled):hover,
      select:focus-visible,
      select:active {
        background-color: var(--sw-select-active-bg);
        border-color: var(--sw-link, #85b7eb);
        color: var(--sw-link, #0c447c);
      }
      /* 聚焦不出现系统 focus ring；放在 base 保证所有预设一致 */
      select:focus { outline: none; box-shadow: none; }
/* @module:toolbar */
      /* 分时 / K 线按钮选中态：淡底 + 细边。下拉不再常亮，
         激活样式由 base 段的 hover / focus-visible / active 统一提供 */
      button.active {
        background: color-mix(in srgb, var(--sw-link, #1b5fbf) 14%, var(--sw-panel, #F7F8FA));
        border-color: var(--sw-link, #85b7eb);
        color: var(--sw-link, #0c447c);
      }
/* @module:base */
      .tag {
        padding: 4px 8px;
        border-radius: 5px;
        background: color-mix(in srgb, var(--sw-down, #1D9E75) 12%, var(--sw-panel, #F7F8FA));
        color: var(--sw-down, #1D9E75);
        font-size: 11px;
      }
      /* 主题变量来源：applyWorkspaceTheme() 把 19 色板 + 5 尺寸的 --sw-* 变量
         写到 <stock-workspace> 根元素的 inline style（不在 :root / html[data-theme] 定义）；
         下面每个 var() 的浅色值是静态兜底，运行时由组件内部主题覆盖。 */
      .chart-card {
        position: relative;   /* 为 .hist-no-data 浮层提供定位上下文，不改变文档流 */
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 10px;
        overflow: hidden;
        background: var(--sw-bg, #FFFFFF);
      }
/* @module:header */
      .chart-header {
        background: var(--sw-panel, #F7F8FA);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        position: relative;
              container-type: inline-size;
}
      .hdr-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 8px 12px;
        min-width: 0;
      }
      .hdr-row + .hdr-row {
        border-top: 1px solid var(--sw-line, #ECEEF1);
        /* 窄屏时「模式 / 日期 / 均线值」与「图例 / 指标」放不下一行：整组换行，不互相压叠 */
        flex-wrap: wrap;
        row-gap: 4px;
      }
      .hdr-row + .hdr-row .head-line2 {
        flex-wrap: wrap;
        row-gap: 4px;
        margin-left: auto;
        /* 占满左侧 context 之外的剩余宽度：指标溢出收纳的稳定基准 */
        flex: 1 1 auto;
        min-width: 0;
      }
      .hdr-row + .hdr-row .metrics { flex-wrap: nowrap; row-gap: 4px; }
      .hdr-left {
        display: flex;
        align-items: center;
        gap: 20px;
        min-width: 0;
        flex: 0 0 auto;
      }
      .brand {
        display: flex;
        align-items: baseline;
        gap: 10px;
        white-space: nowrap;
      }
      .brand b {
        font:
          500 16px/1.2 system-ui,
          -apple-system,
          sans-serif;
        color: var(--sw-text, #1F2329);
      }
      .brand span {
        font:
          12px/1.2 system-ui,
          -apple-system,
          sans-serif;
        color: var(--sw-muted, #6B7280);
      }
      /* 强调报价：当前价 / 涨跌额 / 涨跌幅，固定槽位 + 等宽数字避免 hover 跳动 */
      .quote {
        display: flex;
        align-items: center;
        gap: 10px;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .quote b {
        font:
          500 20px/1.2 system-ui,
          -apple-system,
          sans-serif;
        width: 84px;
        text-align: right;
      }
      /* 涨跌额 / 涨跌幅：小号字上下两行，紧贴当前价 */
      .quote .q-stack {
        display: inline-flex;
        flex-direction: column;
        justify-content: center;
        gap: 1px;
        min-width: 56px;
        font: 500 11px/13px system-ui, -apple-system, sans-serif;
        text-align: left;
      }
      /* 至今 / 周期：K 线划过时出现在当前价之后，标签灰、数值按涨跌着色；隐藏时保留占位，工具栏不跳动 */
      .quote .q-since {
        display: inline-flex;
        flex-direction: column;
        justify-content: center;
        gap: 1px;
        padding: 1px 0 1px 10px;
        border-left: 1px solid var(--sw-line, #ECEEF1);
        font: 11px/13px system-ui, -apple-system, sans-serif;
        visibility: hidden;
        opacity: 0;
        transition: opacity 0.12s ease;
      }
      .quote .q-since.show { visibility: visible; opacity: 1; }
      .quote .q-since[hidden] { display: none; }
      .quote .q-row { display: inline-flex; align-items: baseline; gap: 6px; }
      .quote .q-row i { font-style: normal; color: var(--sw-muted, #6B7280); }
      .quote .q-row em {
        font-style: normal;
        font-weight: 500;
        min-width: 7ch;
        color: var(--sw-text, #1F2329);
      }
      .quote .q-row em.up { color: var(--sw-up, #E24B4A); }
      .quote .q-row em.down { color: var(--sw-down, #1D9E75); }
      .quote.up {
        color: var(--sw-up, #E24B4A);
      }
      .quote.down {
        color: var(--sw-down, #1D9E75);
      }
      .context {
        display: flex;
        align-items: center;
        gap: 8px;
        white-space: nowrap;
        font:
          11px/1.4 system-ui,
          -apple-system,
          sans-serif;
        color: var(--sw-muted, #6B7280);
        font-variant-numeric: tabular-nums;
      }
      .context i {
        font-style: normal;
        color: var(--sw-muted, #6B7280);
      }
      /* 日期时间固定槽位 + 等宽数字：hover 时字符宽度变化不会推动后面的 MA 参数 */
      .context #head-datetime {
        flex: 0 0 76px;
        text-align: left;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .context #head-datetime.wide { flex-basis: auto; }
      /* MA 实时值：标签与数值都用对应均线颜色，数值固定槽位 + 等宽数字 */
      .ma-values {
        display: flex;
        align-items: center;
        gap: 8px;
        white-space: nowrap;
      }
      .ma-item {
        display: inline-flex;
        align-items: baseline;
        gap: 3px;
        white-space: nowrap;
      }
      .ma-item i {
        font-style: normal;
        font-weight: 500;
      }
      .ma-item b {
        font-weight: 500;
        width: 52px;
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
/* @module:toolbar */
      .chart-tools {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        position: relative;
        /* 占据名称 / 价格之外的剩余宽度并在其中换行，窄屏不压住左侧行情 */
        flex: 1 1 0;
        min-width: 0;
        justify-content: flex-end;
      }
      .chart-tools .sep {
        width: 1px;
        height: 16px;
        /* 组间分隔比普通线条略深，让「决策链分组」在浅色 / 暗色下都看得出来 */
        background: color-mix(in srgb, var(--sw-text, #1F2329) 22%, transparent);
        margin: 0 5px;
      }
      /* 分组靠统一间距 + 组间分隔线表达层级，hover title 说明该组的编排依据 */
      .chart-tools .tool-group[data-group] { gap: 6px; }
      /* 分时 / K 线各自的功能组：按当前模式整组显示，不再置灰 */
      .chart-tools .tool-group {
        display: inline-flex;
        align-items: center;
        gap: 8px;
      }
      .chart-tools .tool-group[hidden] {
        display: none;
      }
      /* 显隐由 hidden 属性控制：作者样式里的 display 不得盖过它 */
      .chart-tools [hidden] {
        display: none !important;
      }
      .chart-tools button:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
      /* 明暗主题切换：文案「暗色 / 浅色」等宽，固定最小宽度避免切换时抖动 */
      .chart-tools .theme-toggle {
        min-width: 44px;
      }
      /* 收纳模式下控件不收缩，避免按钮被压窄后文字换行把工具栏撑高 */
      .chart-tools > *, .chart-tools .tool-group > * { flex-shrink: 0; }
      /* 溢出收纳：「更多」浮层脱离工具栏文档流，窄宽度时保持单行 */
      .chart-tools [data-role="toolbar-overflow-menu"] {
        position: absolute;
        top: 100%;
        right: 0;
        z-index: 30;
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 150px;
        padding: 6px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 6px;
        background: var(--sw-panel, #FAFBFC);
        color: var(--sw-text, #1F2329);
        box-shadow: 0 6px 20px rgba(0, 0, 0, .16);
      }
      .chart-tools [data-role="toolbar-overflow-menu"][hidden] { display: none !important; }
      .chart-tools [data-role="toolbar-overflow-menu"] .sep { display: none; }
      .chart-tools [data-role="toolbar-overflow-menu"] > * {
        width: 100%;
        text-align: left;
        white-space: nowrap;
      }
/* @module:header */
      /* 左右两行信息区共用同一套文字口径：11px、muted 色、等宽数字、不折行 */
      .head-line2, .limit-values {
        white-space: nowrap;
        min-width: 0;
        font: 11px/1.4 system-ui, -apple-system, sans-serif;
        color: var(--sw-muted, #6B7280);
        font-variant-numeric: tabular-nums;
      }
      .head-line2 {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        gap: 8px;
      }
      /* 固定两行是一整块信息区：行间不再画横线，仅工具栏与信息行之间保留分界 */
      .hdr-row.head-metrics-row { flex-wrap: nowrap; }

      .limit-values > .legend {
        display: flex;
        align-items: center;
        gap: 6px;
        white-space: nowrap;
        margin-left: auto;
      }
      /* 颜色说明与信息行 / 指标行文字同口径：11px、muted 色、等距色块 */
      .limit-values > .legend span {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font: 11px/1.4 system-ui, -apple-system, sans-serif;
        color: var(--sw-muted, #6B7280);
        font-variant-numeric: tabular-nums;
      }
      .limit-values > .legend i {
        display: inline-block;
        width: 8px;
        height: 8px;
        border-radius: 2px;
        flex: 0 0 8px;
      }
      /* 第二行左侧固定放涨停 / 跌停；右侧其余指标按 2 行右对齐 */
      /* 左侧两行：四色图例在上、涨停 / 跌停在下，与右侧两行指标对齐 */
      /* 左侧两行共用一个两列网格：第一列放信息 / 涨停跌停，第二列 MA 值 / 图例同起点对齐 */
      .limit-values {
        display: grid;
        grid-template-columns: max-content 1fr;
        align-items: center;
        justify-items: start;
        column-gap: 6px;
        row-gap: 4px;
        min-height: 34px;
        flex: 0 0 auto;
      }
      /* 显式格位：MA 值 / 图例隐藏时不会打乱两行的列归属 */
      .limit-values > .context { grid-area: 1 / 1; }
      .limit-values > .ma-values { grid-area: 2 / 2; }
      .limit-values > .limit-metrics { grid-area: 2 / 1; }
      .limit-values > .legend { grid-area: 1 / 2; margin-left: 0; }
      .limit-metrics { display: flex; align-items: center; gap: 8px; white-space: nowrap; }
      .metrics {
        display: grid;
        align-content: start;
        justify-content: end;
        column-gap: 8px;
        row-gap: 4px;
        min-height: 34px;
        white-space: nowrap;
        flex: 1 1 auto;
        min-width: 0;
      }
      .metrics .metric, .limit-values .metric {
        display: inline-flex;
        align-items: baseline;
        gap: 4px;
        white-space: nowrap;
      }
      .metrics .metric i, .limit-values .metric i {
        font-style: normal;
        color: var(--sw-muted, #6B7280);
      }
      .metrics .metric b.up, .limit-values .metric b.up { color: var(--sw-up, #E24B4A); }
      .metrics .metric b.down, .limit-values .metric b.down { color: var(--sw-down, #1D9E75); }
      .metrics .metric b.flat, .limit-values .metric b.flat { color: var(--sw-muted, #6B7280); }
      /* 均价恒与图中均线同色（--sw-avg），与历史行情条的 b.avg 同一色板变量 */
      .metrics .metric b.avg, .limit-values .metric b.avg { color: var(--sw-avg, #F0A020); }
      /* 溢出收纳：指标不收缩、放不下的尾部指标进「+N」浮层，保持第二行单行 */
      .metrics .metric, .limit-values .metric { flex-shrink: 0; }
      #btn-metrics-more {
        flex-shrink: 0;
        box-sizing: border-box;
        height: 15px;
        font: 10px/13px system-ui, -apple-system, sans-serif;
        padding: 0 6px;
        min-width: 30px;
      }
      .metrics [data-role="metrics-overflow-menu"] {
        position: absolute;
        top: 100%;
        right: 0;
        z-index: 25;
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 6px 8px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 6px;
        background: var(--sw-panel, #F7F8FA);
        color: var(--sw-muted, #6B7280);
        box-shadow: 0 6px 20px rgba(0, 0, 0, .16);
      }
      .metrics [data-role="metrics-overflow-menu"][hidden] { display: none !important; }
      .metrics [data-role="metrics-overflow-menu"] .metric { justify-content: space-between; gap: 12px; }
      .metrics .metric b, .limit-values .metric b {
        font-weight: 500;
        /* 成交量「7251.1万股」等长数值也能完整显示；固定槽宽保证两行数字严格右对齐、划过不跳动 */
        width: 76px;
        text-align: right;
        font-variant-numeric: tabular-nums;
        color: var(--sw-text, #1F2329);
        /* 同列标签字数不同（如「开」/「量比」）时把数值推到列右端，两行数字严格右对齐 */
        margin-left: auto;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      /* 未 hover 时仅弱化中性数值；涨 / 跌 / 均价线色项保持不变，避免默认状态整行灰掉 */
      .head-line2.muted .metric b:not(.up):not(.down):not(.avg),
      .limit-values.muted .metric b:not(.up):not(.down):not(.avg) {
        color: var(--sw-muted, #6B7280);
      }
/* @module:base */
      stock-chart {
        width: 100%;
        height: 600px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 10px;
        overflow: hidden;
        position: relative;
      }
      .chart-card stock-chart {
        border: 0;
        border-radius: 0;
        display: block;
      }
/* @module:paneBars */
      #pane-bars {
        position: absolute;
        inset: 0;
        pointer-events: none;
        z-index: 5;
      }
      /* 分隔线用 inset 阴影，不占高度也不裁切 18px 的下拉 */
      .pane-bar {
        position: absolute;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 0 10px;
        box-sizing: border-box;
        background: var(--sw-panel, #F7F8FA);
        box-shadow: inset 0 1px 0 var(--sw-line, #ECEEF1);
        font:
          11px/16px system-ui,
          -apple-system,
          "PingFang SC",
          sans-serif;
        color: var(--sw-muted, #6B7280);
        white-space: nowrap;
        overflow: hidden;
        pointer-events: auto;
      }
      /* 无边框下拉：行高与 LAYOUT.rowH 一致，渐变自绘箭头，hover 才给淡底 */
      .pane-bar select {
        -webkit-appearance: none;
        appearance: none;
        box-sizing: border-box;
        height: var(--sw-row-h, 18px);
        margin: 0;
        padding: 0 24px 0 6px;
        font:
          500 11px/16px system-ui,
          -apple-system,
          "PingFang SC",
          sans-serif;
        color: var(--sw-text, #1F2329);
        background-color: transparent;
        background-image:
          linear-gradient(45deg, transparent 50%, var(--sw-muted, #6B7280) 50%),
          linear-gradient(135deg, var(--sw-muted, #6B7280) 50%, transparent 50%);
        background-position:
          calc(100% - 14px) center,
          calc(100% - 10px) center;
        background-size:
          4px 4px,
          4px 4px;
        background-repeat: no-repeat;
        border: 0;
        border-radius: 3px;
        min-width: 72px;
        cursor: pointer;
        outline: none;
      }
      /* 无边框下拉：只在操作时给淡底，文字保持常态（不套用带边框下拉的蓝色激活） */
      .pane-bar select:not(:disabled):hover,
      .pane-bar select:focus-visible,
      .pane-bar select:active {
        outline: none;
        background-color: var(--sw-panel, #F7F8FA);
        border-color: transparent;
        color: var(--sw-text, #1F2329);
      }
      .pane-bar select:disabled {
        color: var(--sw-muted, #6B7280);
        cursor: default;
        background-color: var(--sw-panel, #F7F8FA);
      }
      .pane-bar .vals {
        color: var(--sw-muted, #6B7280);
        line-height: 16px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pane-bar .vals b {
        font-weight: 500;
        color: var(--sw-text, #1F2329);
      }
      stock-chart > price-pane,
      stock-chart > indicator-pane,
      stock-chart > chip-pane,
      stock-chart > auction-pane {
        display: none;
      }
/* @module:tapeCard */
      .card.tape-in-side {
        border: 0;
        border-radius: 0;
        border-top: 1px solid var(--sw-line, #ECEEF1);
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        cursor: pointer;
      }
      /* 明细标题行与盘口两条行同高（统一 --sw-bar-h）；flex 垂直居中 */
      .card.tape-in-side h2 {
        height: var(--sw-bar-h, 24px);
        padding: 0 8px;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 6px;
        background: var(--sw-panel, #f7f8fa);
        color: var(--sw-text, #4b5563);
        font-weight: 500;
        border-bottom: 1px solid var(--sw-line, #e3e6eb);
      }
      .card.tape-in-side trade-tape {
        flex: 1 1 0%;
        min-height: 0;
        height: auto;
      }
      .card.tape-in-side .tape-note {
        display: none;
      }
      .tape-hint {
        display: none;
        font-size: 10px;
        color: var(--sw-muted, #6B7280);
        font-weight: 400;
        margin-left: auto;
        margin-right: 6px;
        background: var(--sw-line, #ECEEF1);
        border-radius: 4px;
        padding: 1px 6px;
        line-height: 1.4;
      }
      .card.tape-in-side .tape-hint {
        display: inline-flex;
        align-items: center;
      }
      /* 固定整数高度：让 syncSideBars 的侧栏余量计算不产生亚像素零头 */
      .tape-footer {
        flex: 0 0 auto;
        height: 32px;
        box-sizing: border-box;
        padding: 0 8px;
        border-top: 1px solid var(--sw-line, #ECEEF1);
        background: var(--sw-bg, #FFFFFF);
        cursor: pointer;
        display: flex;
        align-items: center;
      }
      .tape-footer[hidden] {
        display: none;
      }
      /* 弱化为与「全景盘口 →」同款的文字链接：无底色/边框/圆角，仅链接色 + hover 下划线 */
      .tape-footer b {
        display: block;
        width: 100%;
        border: 0;
        background: none;
        padding: 0;
        white-space: nowrap;
        color: var(--sw-link, #1b5fbf);
        font:
          10px/1.4 system-ui,
          -apple-system,
          sans-serif;
        font-weight: 400;
        text-align: center;
      }
      .tape-footer:hover b {
        text-decoration: underline;
      }
/* @module:detailCover */
      /* 逐笔明细：铺满整个图表区的多组视图（不使用弹窗） */
      .detail-cover {
        position: absolute;
        inset: 0;
        z-index: 10;
        background: var(--sw-bg, #FFFFFF);
        display: flex;
        flex-direction: column;
      }
      .detail-cover .cover-bar {
        flex: 0 0 auto;
        display: grid;
        /* 两侧按内容、中间计数占剩余空间并省略：长计数不再把 tab 挤成两行 */
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        padding: 8px 14px;
        background: var(--sw-panel, #F7F8FA);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        font-size: 12px;
        color: var(--sw-text, #1F2329);
      }
      .detail-cover .cover-bar b {
        font-weight: 600;
        color: var(--sw-text, #1F2329);
      }
      .detail-cover .cover-back {
        justify-self: end;
        box-sizing: border-box;
        height: 26px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 6px;
        background: var(--sw-bg, #FFFFFF);
        padding: 0 12px;
        font: 12px/1 system-ui;
        cursor: pointer;
        color: var(--sw-text, #1F2329);
      }
      .detail-cover .cover-back:hover {
        background: color-mix(
          in srgb,
          var(--sw-link, #1b5fbf) 12%,
          var(--sw-panel, #F7F8FA)
        );
        border-color: color-mix(
          in srgb,
          var(--sw-link, #1b5fbf) 30%,
          transparent
        );
      }
      .detail-cover .cover-tabs {
        display: inline-flex;
        gap: 4px;
      }
      /* 右侧：逐笔展示模式切换（列表 / 买卖单）+ 返回按钮 */
      .detail-cover .cover-right {
        justify-self: end;
        display: inline-flex;
        align-items: center;
        gap: 10px;
      }
      /* 逐笔展示模式：分段控件（凹槽底 + 选中项浮起），高度与「返回图表」一致 */
      .detail-cover .cover-view {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        box-sizing: border-box;
        height: 26px;
        padding: 2px;
        border-radius: 7px;
        background: color-mix(in srgb, var(--sw-muted, #6B7280) 12%, var(--sw-panel, #F7F8FA));
      }
      .detail-cover .cover-view[hidden] { display: none; }
      .detail-cover .cover-view button {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        box-sizing: border-box;
        height: 22px;
        padding: 0 10px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: var(--sw-muted, #6B7280);
        font: 12px/1 system-ui, -apple-system, "PingFang SC", sans-serif;
        cursor: pointer;
        transition: background-color .15s, color .15s, box-shadow .15s;
      }
      .detail-cover .cover-view button svg {
        display: block;
        width: 12px;
        height: 12px;
        flex: 0 0 12px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.4;
        stroke-linecap: round;
      }
      .detail-cover .cover-view button:not(.on):hover { color: var(--sw-text, #1F2329); }
      .detail-cover .cover-view button.on {
        background: var(--sw-bg, #FFFFFF);
        color: var(--sw-link, #1b5fbf);
        font-weight: 500;
        box-shadow: 0 1px 2px rgba(15, 23, 42, .12), 0 0 0 .5px rgba(15, 23, 42, .06);
      }
      .detail-cover .cover-tabs button {
        white-space: nowrap;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 5px;
        background: var(--sw-bg, #FFFFFF);
        padding: 3px 9px;
        font: 11px system-ui;
        cursor: pointer;
        color: var(--sw-text, #1F2329);
      }
      .detail-cover .cover-tabs button.on {
        background: color-mix(
          in srgb,
          var(--sw-link, #1b5fbf) 12%,
          var(--sw-panel, #F7F8FA)
        );
        border-color: color-mix(
          in srgb,
          var(--sw-link, #1b5fbf) 30%,
          transparent
        );
        color: var(--sw-link, #1b5fbf);
        font-weight: 600;
      }
      .detail-cover .cover-count {
        margin: 0;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: center;
        color: var(--sw-muted, #6B7280);
        font-size: 11px;
        white-space: nowrap;
      }
      .detail-cover .cover-body {
        position: relative;
        flex: 1;
        min-height: 0;
      }
      .detail-cover .cover-scroll {
        position: absolute;
        inset: 0;
        overflow-y: auto;
        z-index: 1;
        scrollbar-width: none;
        -ms-overflow-style: none;
      }
      .detail-cover .cover-scroll::-webkit-scrollbar {
        display: none;
      }
      .detail-cover .cover-scroll-spacer {
        width: 1px;
      }
      .detail-cover .cover-groups {
        position: absolute;
        inset: 0;
        z-index: 2;
        display: grid;
        pointer-events: none;
      }
      .cover-body.pano-mode .cover-scroll,
      .cover-body.pano-mode .cover-groups {
        display: none;
      }
      .cover-body:not(.pano-mode) .cover-panorama {
        display: none;
      }
      .cover-panorama {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
      }
/* @module:panorama */
      .pano-mid {
        flex: 0 0 auto;
        text-align: center;
        padding: 6px 10px;
        background: var(--sw-bg, #FFFFFF);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        color: var(--sw-text, #1F2329);
        font-size: 11px;
      }
      .pano-mid b {
        color: var(--sw-text, #1F2329);
        font-weight: 600;
      }
      .pano-cols {
        flex: 1;
        min-height: 0;
        display: flex;
      }
      .pano-stat {
        flex: 0 0 auto;
        padding: 6px 10px;
        background: var(--sw-panel, #F7F8FA);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        font-size: 10.5px;
        color: var(--sw-muted, #6B7280);
        line-height: 1.5;
      }
      .pano-stat b {
        font-weight: 600;
      }
      .pano-empty {
        padding: 28px 12px;
        text-align: center;
        color: var(--sw-muted, #6B7280);
        font-size: 11px;
      }
      .pano-side.bids .pano-stat b {
        color: var(--sw-up, #E24B4A);
      }
      .pano-side.asks .pano-stat b {
        color: var(--sw-down, #1D9E75);
      }
      .pano-side {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        border-right: 1px solid var(--sw-line, #ECEEF1);
      }
      .pano-side:last-child {
        border-right: 0;
      }
      .pano-cap {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        background: var(--sw-panel, #F7F8FA);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        font-size: 11px;
        color: var(--sw-text, #1F2329);
      }
      .pano-cap b {
        font-weight: 600;
        color: var(--sw-text, #1F2329);
      }
      .pano-cap span {
        color: var(--sw-muted, #6B7280);
        font-size: 10px;
        white-space: nowrap;
      }
      .pano-head {
        flex: 0 0 auto;
        display: grid;
        grid-template-columns: 52px 1fr 1fr 46px;
        gap: 4px;
        padding: 5px 10px;
        background: var(--sw-bg, #FFFFFF);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        color: var(--sw-muted, #6B7280);
        font-size: 10px;
        letter-spacing: 0.2px;
      }
      .pano-list {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        scrollbar-width: none;
        -ms-overflow-style: none;
      }
      .pano-list::-webkit-scrollbar {
        display: none;
      }
      .pano-row {
        position: relative;
        display: grid;
        grid-template-columns: 52px 1fr 1fr 46px;
        gap: 4px;
        padding: 0 10px;
        height: var(--sw-row-h, 18px);
        align-items: center;
        font-variant-numeric: tabular-nums;
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        font-size: 11px;
        overflow: hidden;
      }
      .pano-row > span {
        position: relative;
        z-index: 1;
      }
      .pano-row .bar {
        position: absolute;
        right: 0;
        left: auto;
        top: 0;
        bottom: 0;
        z-index: 0;
      }
      .pano-side.bids .pano-row {
        color: var(--sw-up, #E24B4A);
      }
      .pano-side.bids .pano-row .bar {
        background: #fde7e7;
        background: color-mix(in srgb, var(--sw-up, #E24B4A) 12%, transparent);
      }
      .pano-side.asks .pano-row {
        color: var(--sw-down, #1D9E75);
      }
      .pano-side.asks .pano-row .bar {
        background: #e3f4ec;
        background: color-mix(in srgb, var(--sw-down, #1D9E75) 12%, transparent);
      }
      .pano-row:nth-child(even) {
        background: var(--sw-panel, #F7F8FA);
      }
      .pano-row:hover {
        background: #eef4fc;
        background: color-mix(
          in srgb,
          var(--sw-link, #1b5fbf) 10%,
          transparent
        );
      }
      .pano-row.near {
        font-weight: 600;
      }
      .pano-row.near .lbl {
        color: var(--sw-text, #1F2329);
      }
      .pano-row.bound,
      .pano-row.bound:nth-child(even) {
        background: #fff8e8;
        background: color-mix(in srgb, var(--sw-up, #E24B4A) 8%, transparent);
      }
      .pano-row.bound .lbl {
        color: var(--sw-up, #E24B4A);
      }
      .pano-head .num,
      .pano-row .num {
        text-align: right;
      }
      .pano-row .lbl {
        color: var(--sw-muted, #6B7280);
      }
/* @module:detailCover */
      .detail-cover .group {
        display: flex;
        flex-direction: column;
        min-width: 0;
        border-right: 1px solid var(--sw-line, #ECEEF1);
      }
      .detail-cover .group:last-child {
        border-right: 0;
      }
      .detail-cover .group-head {
        flex: 0 0 auto;
        box-sizing: border-box;
        height: 26px;          /* 与历史逐笔共用同一组标题高度，避免小数差 */
        padding: 5px 6px;
        background: var(--sw-panel, #F7F8FA);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
        font: 11px/1.4 system-ui;
        color: var(--sw-muted, #6B7280);
        text-align: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .detail-cover trade-tape {
        flex: 1 1 0%;
        min-height: 0;
        height: auto;
        /* 两个逐笔视图共用同一表头高度（LAYOUT.barH），不继承主图侧栏的均分余数 */
        --sw-bar-h: 24px;
      }
/* @module:depthBook */
      .card {
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 10px;
        overflow: hidden;
        background: var(--sw-bg, #FFFFFF);
      }
      .card h2 {
        margin: 0;
        padding: 6px 12px;
        font-size: 11px;
        font-weight: 400;
        color: var(--sw-muted, #6B7280);
        background: var(--sw-panel, #F7F8FA);
        border-bottom: 1px solid var(--sw-line, #ECEEF1);
      }
      trade-tape {
        height: 280px;
        display: block;
      }
      /* 盘口高度完全按内容自适应、不允许滚动（十档 20 行也要完整展示）；明细占剩余高度 */
      depth-book {
        display: block;
        overflow: hidden;
        scrollbar-width: none;
        -ms-overflow-style: none;
      }
      depth-book::-webkit-scrollbar {
        display: none;
      }
/* @module:historicalIntraday */
      /* 历史分时覆盖视图：与逐笔明细 / 全景盘口三态互斥 */
      .detail-cover .cover-intraday {
        position: absolute;
        inset: 0;
        z-index: 3;
        display: none;
        flex-direction: column;
        background: var(--sw-bg, #FFFFFF);
      }
      .cover-body.intraday-mode .cover-intraday {
        display: flex;
      }
      .cover-body.intraday-mode .cover-scroll,
      .cover-body.intraday-mode .cover-groups,
      .cover-body.intraday-mode .cover-panorama {
        display: none;
      }
      .cover-body:not(.intraday-mode) .cover-intraday {
        display: none;
      }
      /* 历史分时：左侧日期控件 + 右侧功能按钮，不展示来源 / 示意说明 */
      .detail-cover .hist-toolbar {
        flex: 0 0 auto;
        box-sizing: border-box;
        height: 44px;          /* 使 hist-body-24 恰为整行高，侧栏无需扣视口、底部不留白 */
        display: flex;
        align-items: center;
        justify-content: space-between;  /* 左：日期导航；右：功能按钮 */
        padding: 0 10px;
        /* 用 inset 阴影代替 border-bottom：不占内容盒，控件相对 44px 精确居中（无 0.5px 偏移） */
        box-shadow: inset 0 -1px 0 var(--sw-line, #ECEEF1);
        background: var(--sw-bg, #FFFFFF);
      }
/* @module:dateNav */
      /* 日期控件：icon 前后切换 + 触发器 + 自绘月历（无数据日期置灰）；历史分时 / 大单透视共用 */
      .detail-cover .hist-date-nav {
        position: relative;   /* 为月历浮层提供定位上下文，不占文档流 */
        display: flex;
        align-items: center;
      }
      /* 单交易日时整组隐藏：[hidden] 需显式覆盖上面的 display:flex */
      .detail-cover .hist-date-nav[hidden] { display: none; }
      /* 三段合一的分段控件：统一边框/圆角/背景，内部只用细分隔线 */
      .detail-cover .hist-date-group {
        box-sizing: border-box;
        height: 26px;
        display: flex;
        align-items: center;
        overflow: hidden;
        border: 1px solid var(--sw-line, #E3E6EB);
        border-radius: 6px;
        background: var(--sw-panel, #F7F8FA);
        font: 11px/1.4 system-ui, sans-serif;
      }
      .detail-cover .hist-date-group > button {
        box-sizing: border-box;
        height: 100%;
        padding: 0 9px;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        border: 0;
        border-radius: 0;
        background: transparent;
        color: var(--sw-text, #1F2329);
        font: inherit;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
      }
      .detail-cover .hist-date-group > button + button {
        border-left: 1px solid var(--sw-line, #E3E6EB);
      }
      .detail-cover .hist-date-icon { width: 26px; padding: 0; flex: 0 0 26px; }
      /* 触发器按「日期文字 + 图标 + padding」的最小需求留宽，历史分时与大单透视共用 */
      .detail-cover .hist-date-trigger { min-width: 104px; }
      /* 日期文字与 12px SVG 使用同高内容盒，避免 line-height:1 造成视觉重心偏移 */
      .detail-cover .hist-date-trigger > span {
        display: flex;
        align-items: center;
        height: 12px;
        line-height: 12px;
      }
      .detail-cover .hist-date-group svg {
        display: block;       /* 显式块级，避免 inline svg 基线间隙影响视觉居中 */
        width: 12px;
        height: 12px;
        flex: 0 0 12px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.6;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .detail-cover .hist-date-trigger svg { color: var(--sw-muted, #6B7280); }
      .detail-cover .hist-date-group > button:hover:not(:disabled) {
        background: var(--sw-bg, #FFFFFF);
      }
      .detail-cover .hist-date-group > button:disabled {
        opacity: 0.38;
        cursor: default;
      }
      .hist-date-group > .hist-date-trigger[aria-expanded="true"] {
        background: color-mix(in srgb, var(--sw-link, #185FA5) 18%, var(--sw-bg, #FFFFFF));
        color: var(--sw-link, #185FA5);
      }
      .hist-date-group > .hist-date-trigger[aria-expanded="true"] svg { color: var(--sw-link, #185FA5); }
      .detail-cover .hist-date-panel {
        position: absolute;
        top: calc(100% + 6px);
        left: 0;
        z-index: 40;
        box-sizing: border-box;
        width: 236px;
        padding: 8px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 8px;
        background: var(--sw-bg, #FFFFFF);
        box-shadow: 0 6px 20px rgba(31, 35, 41, .16);
      }
      .detail-cover .hist-date-panel[hidden] { display: none; }
      .detail-cover .hist-cal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
      }
      .detail-cover .hist-cal-title {
        color: var(--sw-text, #1F2329);
        font: 11px/1.4 system-ui, sans-serif;
        font-weight: 600;
      }
      .detail-cover .hist-cal-icon {
        width: 22px;
        height: 22px;
        padding: 0;
        display: grid;
        place-items: center;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: var(--sw-text, #1F2329);
        cursor: pointer;
      }
      .detail-cover .hist-cal-icon:hover { background: var(--sw-panel, #F7F8FA); }
      /* 月份切换 icon 与工具栏箭头同一套细线风格（默认 fill 会变成实心黑三角） */
      .detail-cover .hist-cal-icon svg {
        width: 12px;
        height: 12px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.6;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .detail-cover .hist-cal-week,
      .detail-cover .hist-cal-grid {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 2px;
      }
      .detail-cover .hist-cal-week span {
        text-align: center;
        color: var(--sw-muted, #6B7280);
        font: 10px/1.8 system-ui, sans-serif;
      }
      .detail-cover .hist-cal-cell {
        box-sizing: border-box;
        height: 26px;
        padding: 0;
        display: grid;
        place-items: center;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: var(--sw-text, #1F2329);
        font: 11px/1 system-ui, sans-serif;
        cursor: pointer;
      }
      .detail-cover button.hist-cal-cell:hover { background: var(--sw-panel, #F7F8FA); }
      .detail-cover .hist-cal-cell.disabled {
        color: var(--sw-muted, #6B7280);
        opacity: 0.42;
        cursor: default;
      }
      .detail-cover .hist-cal-cell.empty { visibility: hidden; }
      .detail-cover .hist-cal-cell.sel {
        background: color-mix(in srgb, var(--sw-link, #185FA5) 16%, var(--sw-bg, #FFFFFF));
        color: var(--sw-link, #185FA5);
        font-weight: 600;
      }
/* @module:historicalIntraday */
      .detail-cover .hist-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex: 0 0 auto;
      }
      /* 行情条：居中占剩余宽度；定宽项逐行换行，追加涨停 / 跌停后允许两行完整显示 */
      .detail-cover .hist-quote {
        flex: 1 1 0;
        min-width: 0;
        min-height: 20px;
        max-height: 40px;
        height: auto;
        overflow: hidden;
        /* 以行情条自身可用宽度（而非整条 toolbar）决定两档排列 */
        container-type: inline-size;
        margin: 0 12px;
        font: 12px/20px system-ui, -apple-system, "PingFang SC", sans-serif;
        font-variant-numeric: tabular-nums;
        color: var(--sw-text, #1F2329);
      }
      .detail-cover .hist-quote .hq-item {
        display: inline-flex;
        align-items: baseline;
        gap: 4px;
        flex: 0 0 auto;
        white-space: nowrap;
      }
      .detail-cover .hist-quote i {
        font-style: normal;
        width: 2em;          /* 标签统一宽度，6 项形成规整列 */
        flex: 0 0 2em;
        color: var(--sw-muted, #6B7280);
      }
      /* 6 项所需约 610px：不足即切 2 行各 3 项，只允许这两种排列 */
      .detail-cover .hq-grid {
        display: grid;
        grid-template-columns: repeat(6, max-content);
        grid-template-rows: 20px;
        justify-content: center;
        align-content: center;
        column-gap: 14px;
      }
      @container (max-width: 620px) {
        .detail-cover .hq-grid {
          grid-template-columns: repeat(3, max-content);
          grid-template-rows: 20px 20px;
        }
      }
      .detail-cover .hist-quote b {
        display: inline-block;
        width: var(--hq-w);
        font-weight: 500;
        text-align: left;
      }
      /* 极窄：只压缩尺寸不改变排列，保证 3 项一行仍完整可见；变量覆写 inline 定宽 */
      @container (max-width: 320px) {
        .detail-cover .hq-grid { column-gap: 6px; font-size: 10px; }
        .detail-cover .hist-quote b { --hq-w: 6.5ch !important; }
        .detail-cover .hist-quote i { width: 1.6em; flex-basis: 1.6em; }
      }

      .detail-cover .hist-quote b.up { color: var(--sw-up, #E24B4A); }
      .detail-cover .hist-quote b.down { color: var(--sw-down, #1D9E75); }
      .detail-cover .hist-quote b.flat { color: var(--sw-muted, #6B7280); }
      .detail-cover .hist-quote b.avg { color: var(--sw-avg, #F0A020); }
      .detail-cover .hist-empty {
        padding: 20px;
        color: var(--sw-muted, #6B7280);
        font: 12px/1.6 system-ui, sans-serif;
      }
      /* 读不到历史分时数据时：中央浮层卡片，3 秒自动消失，不占文档流、不挤动界面 */
      .hist-no-data {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        z-index: 30;
        padding: 10px 18px;
        border: 1px solid var(--sw-line, #ECEEF1);
        border-radius: 8px;
        background: color-mix(in srgb, var(--sw-up, #E24B4A) 10%, var(--sw-bg, #FFFFFF));
        color: var(--sw-up, #E24B4A);
        box-shadow: 0 4px 18px rgba(31, 35, 41, .16);
        font: 12px/1.5 system-ui, sans-serif;
        white-space: nowrap;
        pointer-events: none;
      }
      .detail-cover .hist-actions button {
        padding: 3px 9px;
        border: 1px solid var(--sw-line, #E3E6EB);
        border-radius: 4px;
        background: var(--sw-panel, #F7F8FA);
        color: var(--sw-text, #1F2329);
        font: 11px/1.4 system-ui, sans-serif;
        cursor: pointer;
      }
      .detail-cover .hist-actions button:disabled { opacity: .5; cursor: default; }
      .detail-cover .hist-actions button.active {
        border-color: var(--sw-link, #185FA5);
        color: var(--sw-link, #185FA5);
      }
      /* 内容区：分时图全宽；展开态由 .hist-tape-panel 全宽覆盖（与当日逐笔明细一致） */
      .detail-cover .hist-body {
        position: relative;
        display: flex;
        flex: 1 1 auto;
        min-height: 420px;
        min-width: 0;
      }
      .cover-intraday .hist-body > stock-chart {
        display: block;
        flex: 1 1 auto;
        width: 100%;
        min-width: 0;
        min-height: 420px;
        height: 100%;
        border: 0;
        border-radius: 0;
      }
      /* 展开态：多栏逐笔占满整个内容区，与当日「打开逐笔明细」的全宽连续时间线一致 */
      .detail-cover .hist-tape-panel {
        display: none;
        position: absolute;
        inset: 0;
        /* 需高于 mini 内部 #pane-bars(z-index:5) 与 overlay，否则副图信息栏会透出 */
        z-index: 10;
        flex-direction: column;
        background: var(--sw-bg, #FFFFFF);
      }
      .cover-intraday.hist-tape-expanded .hist-tape-panel {
        display: flex;
      }
      /* 内容区：透明滚动层在下、多栏 grid 在上，滚轮穿透到滚动层驱动全栏同步换段 */
      .detail-cover .hist-tape-view {
        position: relative;
        flex: 1 1 auto;
        min-height: 0;
      }
      .detail-cover .hist-tape-scroll {
        position: absolute;
        inset: 0;
        overflow-y: auto;
        z-index: 1;
        scrollbar-width: none;
        -ms-overflow-style: none;
      }
      .detail-cover .hist-tape-scroll::-webkit-scrollbar { display: none; }
      .detail-cover .hist-tape-spacer { width: 1px; }
      .detail-cover .hist-tape-grid {
        position: absolute;
        inset: 0;
        z-index: 2;
        display: grid;
        gap: 1px;
        background: var(--sw-line, #ECEEF1);
        pointer-events: none;
      }
      .detail-cover .hist-tape-grid .group {
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        background: var(--sw-bg, #FFFFFF);
      }
      .detail-cover .hist-tape-grid trade-tape {
        flex: 1 1 auto;
        min-height: 0;
        display: block;
      }
      .detail-cover .hist-tape-foot {
        flex: 0 0 auto;
        box-sizing: border-box;
        height: 28px;          /* 补偿功能栏调整，使展开态多栏视口仍为 24×18＝432px */
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 0 10px;
        border-top: 1px solid var(--sw-line, #ECEEF1);
        background: var(--sw-panel, #F7F8FA);
        font: 11px/1.4 system-ui, sans-serif;
        color: var(--sw-muted, #6B7280);
      }
      .detail-cover .hist-tape-info { margin-left: auto; }
      .detail-cover .hist-tape-foot span:last-child {
        padding: 2px 8px;
        border: 1px solid var(--sw-line, #E3E6EB);
        border-radius: 4px;
        background: var(--sw-bg, #FFFFFF);
      }
      /* 逐笔明细侧栏（替代十档盘口）：占满右列，不显示档位表 */
      /* 历史分时右侧栏与分时主图同构（depth-book + .card.tape-in-side），样式完全复用主图规则；
         这里只放开覆盖视图对逐笔表头的固定高度，让 mini 的 syncSideBars 余数分配生效 */
      .detail-cover .card.tape-in-side trade-tape { --sw-bar-h: inherit; }
      /* 历史分时播放控制条：只占左侧主 / 副图列（图表左列底部预留 --hp-h，右侧栏保持全高）。
         .hp-inner 由 JS 对齐到分时图时间轴左右端：上行进度条，下行左「播放 + 时间」、右「倍速 + 退出」 */
      .detail-cover .hist-play {
        position: absolute;
        left: 0;
        bottom: 0;
        z-index: 4;
        width: 100%;
        height: var(--hp-h, 64px);
        box-sizing: border-box;
        background: var(--sw-bg, #FFFFFF);
        border-top: 1px solid var(--sw-line, #ECEEF1);
        font: 12px/1.4 system-ui, -apple-system, "PingFang SC", sans-serif;
        font-variant-numeric: tabular-nums;
        color: var(--sw-text, #1F2329);
      }
      .detail-cover .hist-play[hidden],
      .cover-intraday.hist-tape-expanded .hist-play { display: none; }
      .detail-cover .hist-play .hp-inner {
        position: absolute;
        top: 0;
        bottom: 0;
        left: 16px;
        width: calc(100% - 32px);
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 6px;
        container-type: inline-size;
      }
      .detail-cover .hist-play button {
        font: inherit;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
      }
      .detail-cover .hist-play button:focus { outline: none; }
      .detail-cover .hist-play button:focus-visible {
        outline: 2px solid color-mix(in srgb, var(--sw-up, #E24B4A) 45%, transparent);
        outline-offset: 1px;
      }
      /* 进度轨道：range 两侧各外扩半个 thumb（6px），thumb 中心行程恰为时间轴宽度 */
      .detail-cover .hist-play .hp-track { position: relative; height: 14px; }
      .detail-cover .hist-play .hp-range {
        position: absolute; top: 0; left: -6px; width: calc(100% + 12px);
        height: 14px; margin: 0; padding: 0; background: transparent;
        -webkit-appearance: none; appearance: none; cursor: pointer;
      }
      .detail-cover .hist-play .hp-range:focus { outline: none; }
      .detail-cover .hist-play .hp-range::-webkit-slider-runnable-track {
        height: 4px; border-radius: 2px;
        background: linear-gradient(to right,
          var(--sw-up, #E24B4A) 0 calc(6px + (100% - 12px) * var(--hp-p, 0)),
          color-mix(in srgb, var(--sw-muted, #6B7280) 22%, transparent) 0);
        transition: height .12s;
      }
      .detail-cover .hist-play .hp-range:hover::-webkit-slider-runnable-track { height: 6px; }
      .detail-cover .hist-play .hp-range::-moz-range-track {
        height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--sw-muted, #6B7280) 22%, transparent);
      }
      .detail-cover .hist-play .hp-range::-moz-range-progress { height: 4px; border-radius: 2px; background: var(--sw-up, #E24B4A); }
      .detail-cover .hist-play .hp-range::-webkit-slider-thumb {
        -webkit-appearance: none; appearance: none; width: 12px; height: 12px; margin-top: -4px;
        border-radius: 50%; background: var(--sw-bg, #fff); border: 2px solid var(--sw-up, #E24B4A);
        box-sizing: border-box; box-shadow: 0 1px 3px rgba(31, 35, 41, .25); transition: transform .12s;
      }
      .detail-cover .hist-play .hp-range:hover::-webkit-slider-thumb { margin-top: -3px; transform: scale(1.2); }
      .detail-cover .hist-play .hp-range::-moz-range-thumb {
        width: 12px; height: 12px; border-radius: 50%; background: var(--sw-bg, #fff);
        border: 2px solid var(--sw-up, #E24B4A); box-sizing: border-box;
      }
      /* 悬停时间提示：位于轨道上方，指向指针所在时刻 */
      .detail-cover .hist-play .hp-tip {
        position: absolute; bottom: calc(100% + 4px); transform: translateX(-50%);
        padding: 2px 6px; border-radius: 4px; white-space: nowrap; pointer-events: none;
        background: var(--sw-text, #1F2329); color: var(--sw-bg, #fff); font-size: 11px; line-height: 16px;
      }
      .detail-cover .hist-play .hp-tip[hidden] { display: none; }
      .detail-cover .hist-play .hp-controls {
        display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0;
      }
      .detail-cover .hist-play .hp-left,
      .detail-cover .hist-play .hp-right { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .detail-cover .hist-play .hp-toggle {
        flex: 0 0 auto; display: grid; place-items: center; width: 28px; height: 28px; padding: 0;
        border: 0; border-radius: 50%; background: var(--sw-up, #E24B4A); color: #fff;
        box-shadow: 0 1px 4px color-mix(in srgb, var(--sw-up, #E24B4A) 40%, transparent);
        transition: transform .12s, filter .12s;
      }
      .detail-cover .hist-play .hp-toggle:hover { filter: brightness(1.06); transform: scale(1.05); }
      /* 图标不接收指针事件：点击目标恒为按钮本身，图标切换不影响 click */
      .detail-cover .hist-play .hp-toggle svg,
      .detail-cover .hist-play .hp-exit svg { pointer-events: none; }
      .detail-cover .hist-play .hp-toggle svg { width: 14px; height: 14px; fill: currentColor; }
      .detail-cover .hist-play .hp-clock { display: inline-flex; align-items: baseline; gap: 6px; white-space: nowrap; }
      /* 斜杠独立成元素：flex gap 让「当前时间 / 15:00:00」两侧间距严格相等；
         当前时间不固定 8ch 宽（会在文本后留下约 10px 空白），由 tabular-nums 保证时长恒定不抖动 */
      .detail-cover .hist-play .hp-now { font-weight: 600; font-size: 13px; font-variant-numeric: tabular-nums; }
      .detail-cover .hist-play .hp-clock i { font-style: normal; color: var(--sw-muted, #6B7280); }
      .detail-cover .hist-play .hp-end { color: var(--sw-muted, #6B7280); font-variant-numeric: tabular-nums; }
      /* 倍速：分段按钮，一键切换 */
      .detail-cover .hist-play .hp-speeds {
        display: inline-flex; padding: 2px; gap: 2px; border-radius: 6px;
        background: color-mix(in srgb, var(--sw-muted, #6B7280) 12%, transparent);
      }
      .detail-cover .hist-play .hp-speeds button {
        min-width: 34px; height: 22px; padding: 0 6px; border: 0; border-radius: 4px;
        background: transparent; color: var(--sw-muted, #6B7280); font-size: 11px;
      }
      .detail-cover .hist-play .hp-speeds button:hover { color: var(--sw-text, #1F2329); }
      .detail-cover .hist-play .hp-speeds button.on {
        background: var(--sw-bg, #fff); color: var(--sw-up, #E24B4A); font-weight: 600;
        box-shadow: 0 1px 2px rgba(31, 35, 41, .12);
      }
      .detail-cover .hist-play .hp-exit {
        flex: 0 0 auto; display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px;
        border: 1px solid var(--sw-line, #ECEEF1); border-radius: 6px;
        background: var(--sw-bg, #fff); color: var(--sw-text, #1F2329);
      }
      .detail-cover .hist-play .hp-exit:hover {
        color: var(--sw-up, #E24B4A); border-color: color-mix(in srgb, var(--sw-up, #E24B4A) 40%, transparent);
      }
      .detail-cover .hist-play .hp-exit svg { width: 12px; height: 12px; fill: currentColor; }
      /* 窄宽度：先收起终点时间，再收起退出文字，保证一行放下 */
      @container (max-width: 560px) {
        .detail-cover .hist-play .hp-clock i,
        .detail-cover .hist-play .hp-end { display: none; }
        .detail-cover .hist-play .hp-exit span { display: none; }
        .detail-cover .hist-play .hp-speeds button { min-width: 28px; padding: 0 4px; }
      }
/* @module:bigOrder */
      /* 大单透视：与其它视角互斥 */
      .cover-body.bigorder-mode .cover-scroll,
      .cover-body.bigorder-mode .cover-groups {
        display: none;
      }
      .cover-body:not(.bigorder-mode) .cover-bigorder {
        display: none;
      }
      .detail-cover .cover-bigorder {
        position: absolute;
        inset: 0;
        z-index: 3;
        background: var(--sw-bg, #FFFFFF);
        color: var(--sw-text, #1F2329);
        font: 12px/1.4 system-ui, -apple-system, "PingFang SC", sans-serif;
      }
      .detail-cover .bo-root {
        display: grid;
        /* 左栏按容器比例适当变窄，到 288px（头部日期控件 + 筛选下拉 + padding 的最小需求）后固定 */
        grid-template-columns: clamp(288px, 26%, 330px) minmax(0, 1fr);
        height: 100%;
        min-height: 0;
      }
      .detail-cover .bo-up, .detail-cover .bo-root .up { color: var(--sw-up, #E24B4A); }
      .detail-cover .bo-root .down { color: var(--sw-down, #1D9E75); }
      /* 平盘 / 无方向统一中性灰：读数与统计条的容器规则优先级更高，显式补一组 */
      .detail-cover .bo-root .flat,
      .detail-cover .bo-net b.flat,
      .detail-cover .bo-sub-val .bo-sv b.flat,
      .detail-cover .bo-hover b.flat { color: var(--sw-muted, #6B7280); }
      /* 左侧：大单列表 */
      .detail-cover .bo-side {
        display: flex;
        flex-direction: column;
        min-height: 0;
        border-right: 1px solid var(--sw-line, #ECEEF1);
      }
      .detail-cover .bo-side-head {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        height: 44px;
        padding: 0 10px;
        box-sizing: border-box;
        box-shadow: inset 0 -1px 0 var(--sw-line, #ECEEF1);
      }
      .detail-cover .bo-min {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex: 0 0 auto;
        white-space: nowrap;
        color: var(--sw-muted, #6B7280);
        font-size: 11px;
      }
      /* 日期控件与历史分时完全同款（共用 .hist-date-* 样式，不再单独收窄）；门槛下拉限宽 */
      .detail-cover .bo-side-head .hist-date-nav { flex: 0 0 auto; }
      .detail-cover .bo-min select {
        box-sizing: border-box;
        max-width: 118px;
        height: 26px;
        padding: 0 24px 0 6px;
        border: 1px solid var(--sw-line, #E3E6EB);
        border-radius: 6px;
        background-color: var(--sw-panel, #F7F8FA);
        color: var(--sw-text, #1F2329);
        font: 12px system-ui, sans-serif;
        cursor: pointer;
      }
      /* 门槛下拉的常态规则比 base 的 hover 规则权重高，需显式补一条同源激活规则 */
      .detail-cover .bo-min select:not(:disabled):hover,
      .detail-cover .bo-min select:focus-visible,
      .detail-cover .bo-min select:active {
        background-color: var(--sw-select-active-bg);
        border-color: var(--sw-link, #85b7eb);
        color: var(--sw-link, #0c447c);
      }
      .detail-cover .bo-cols,
      .detail-cover .bo-row {
        display: grid;
        grid-template-columns: 64px 1fr 1fr 56px;
        gap: 4px;
        align-items: center;
        padding: 0 10px;
        box-sizing: border-box;
        font-variant-numeric: tabular-nums;
      }
      .detail-cover .bo-cols span,
      .detail-cover .bo-row span { white-space: nowrap; }
      .detail-cover .bo-cols {
        flex: 0 0 auto;
        height: 24px;
        color: var(--sw-muted, #6B7280);
        font-size: 11px;
        background: var(--sw-panel, #F7F8FA);
        box-shadow: inset 0 -1px 0 var(--sw-line, #ECEEF1);
      }
      .detail-cover .bo-cols span:nth-child(n+2),
      .detail-cover .bo-row span:nth-child(n+2) { text-align: right; }
      .detail-cover .bo-cursor {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        height: 26px;
        padding: 0 6px 0 10px;
        background: color-mix(in srgb, var(--sw-link, #1b5fbf) 14%, var(--sw-panel, #F7F8FA));
        color: var(--sw-link, #1b5fbf);
        font-size: 12px;
      }
      .detail-cover .bo-cursor[hidden] { display: none; }
      .detail-cover .bo-cursor button {
        border: 0;
        background: transparent;
        color: inherit;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        padding: 0 4px;
      }
      .detail-cover .bo-list {
        position: relative;
        flex: 1 1 auto;
        min-height: 0;
        overflow: auto;
        /* 滚动条宽度由 base 段全局单一真源统一提供 */
      }
      .detail-cover .bo-row {
        height: 26px;
        font-size: 12px;
        cursor: pointer;
        border-bottom: 1px solid color-mix(in srgb, var(--sw-line, #ECEEF1) 60%, transparent);
      }
      .detail-cover .bo-row .t { color: var(--sw-text, #1F2329); }
      .detail-cover .bo-row:hover { background: color-mix(in srgb, var(--sw-link, #1b5fbf) 8%, transparent); }
      .detail-cover .bo-row.nosel { cursor: default; opacity: .55; }
      .detail-cover .bo-row.nosel:hover { background: transparent; }
      .detail-cover .bo-row.hit { background: color-mix(in srgb, var(--sw-up, #E24B4A) 14%, transparent); }
      .detail-cover .bo-empty {
        padding: 24px 12px;
        text-align: center;
        color: var(--sw-muted, #6B7280);
      }
      .detail-cover .bo-seg {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        box-sizing: border-box;
        padding: 2px;
        border-radius: 7px;
        background: color-mix(in srgb, var(--sw-muted, #6B7280) 12%, var(--sw-panel, #F7F8FA));
      }
      .detail-cover .bo-seg button {
        height: 22px;
        padding: 0 10px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: var(--sw-muted, #6B7280);
        font: 12px/1 system-ui, -apple-system, "PingFang SC", sans-serif;
        cursor: pointer;
        transition: background-color .15s, color .15s, box-shadow .15s;
      }
      .detail-cover .bo-seg button:not(.on):hover { color: var(--sw-text, #1F2329); }
      .detail-cover .bo-seg button.on {
        background: var(--sw-bg, #FFFFFF);
        color: var(--sw-link, #1b5fbf);
        font-weight: 500;
        box-shadow: 0 1px 2px rgba(15, 23, 42, .12), 0 0 0 .5px rgba(15, 23, 42, .06);
      }
      .detail-cover .bo-metric {
        flex: 0 0 auto;
        display: flex;
        margin: 8px 10px;
      }
      .detail-cover .bo-metric button { flex: 1 1 0; height: 24px; }
      /* 右侧：统计条 + 图 + 滑块 */
      .detail-cover .bo-main {
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        /* 统计条按自身可用宽度自适应，而不是按浏览器视口 */
        container-type: inline-size;
      }
      .detail-cover .bo-stats {
        flex: 0 0 auto;
        display: grid;
        grid-template-columns: 150px 170px minmax(0, 1fr) minmax(0, 1fr);
        gap: 18px;
        align-items: center;
        padding: 10px 16px;
        box-shadow: inset 0 -1px 0 var(--sw-line, #ECEEF1);
      }
      /* 各列都不允许内容把栅格撑破；窄容器下后两列会被压成 0px 导致文字重叠 */
      .detail-cover .bo-stats > * { min-width: 0; }
      @container (max-width: 760px) {
        .detail-cover .bo-stats {
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          gap: 8px 14px;
          padding: 8px 12px;
        }
      }
      .detail-cover .bo-net-label {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--sw-muted, #6B7280);
        font-size: 12px;
      }
      .detail-cover .bo-badge {
        padding: 0 5px;
        border: 1px solid var(--sw-up, #E24B4A);
        border-radius: 3px;
        color: var(--sw-up, #E24B4A);
        font: 11px/16px system-ui, sans-serif;
        font-style: normal;
      }
      .detail-cover .bo-net b {
        display: block;
        margin-top: 2px;
        font: 600 24px/1.2 system-ui, -apple-system, sans-serif;
        font-variant-numeric: tabular-nums;
      }
      .detail-cover .bo-kv {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 2px 12px;
        margin: 0;
        font-size: 12px;
      }
      .detail-cover .bo-kv dt { color: var(--sw-muted, #6B7280); }
      .detail-cover .bo-kv dd {
        margin: 0;
        text-align: right;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .detail-cover .bo-ratio-head,
      .detail-cover .bo-cost {
        display: flex;
        justify-content: space-between;
        font-size: 12px;
        color: var(--sw-muted, #6B7280);
      }
      .detail-cover .bo-cost b {
        color: var(--sw-text, #1F2329);
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .detail-cover .bo-bar {
        display: flex;
        gap: 2px;
        height: 8px;
        margin: 4px 0 6px;
        border-radius: 2px;
        overflow: hidden;
      }
      .detail-cover .bo-bar i { display: block; min-width: 0; }
      .detail-cover .bo-ratio.buy .bo-bar i:first-child { background: var(--sw-up, #E24B4A); }
      .detail-cover .bo-ratio.buy .bo-bar i:last-child { background: color-mix(in srgb, var(--sw-up, #E24B4A) 45%, var(--sw-bg, #FFFFFF)); }
      .detail-cover .bo-ratio.sell .bo-bar i:first-child { background: var(--sw-down, #1D9E75); }
      .detail-cover .bo-ratio.sell .bo-bar i:last-child { background: color-mix(in srgb, var(--sw-down, #1D9E75) 45%, var(--sw-bg, #FFFFFF)); }
      .detail-cover .bo-chart-wrap {
        position: relative;
        flex: 1 1 auto;
        min-height: 0;
      }
      .detail-cover .bo-chart {
        position: absolute;
        inset: 0;
        display: block;
        cursor: crosshair;
      }
      .detail-cover .bo-chart .bo-grid { stroke: var(--sw-line, #ECEEF1); stroke-width: 1; }
      .detail-cover .bo-chart .bo-grid.base { stroke-dasharray: 4 3; stroke: var(--sw-muted, #9AA1AC); opacity: .6; }
      .detail-cover .bo-chart .bo-ax {
        fill: var(--sw-muted, #6B7280);
        font: 10px system-ui, sans-serif;
        dominant-baseline: middle;
      }
      .detail-cover .bo-chart .bo-ax.up { fill: var(--sw-up, #E24B4A); }
      .detail-cover .bo-chart .bo-ax.down { fill: var(--sw-down, #1D9E75); }
      .detail-cover .bo-chart .bo-price { fill: none; stroke: var(--sw-text, #1F2329); stroke-width: 1.3; }
      .detail-cover .bo-chart .bo-avg { fill: none; stroke: var(--sw-avg, #E8A33D); stroke-width: 1.2; }
      .detail-cover .bo-chart .bo-dot { stroke: var(--sw-bg, #FFFFFF); stroke-width: 1; }
      .detail-cover .bo-chart .bo-dot.up { fill: color-mix(in srgb, var(--sw-up, #E24B4A) 88%, transparent); }
      .detail-cover .bo-chart .bo-dot.down { fill: color-mix(in srgb, var(--sw-down, #1D9E75) 88%, transparent); }
      .detail-cover .bo-chart .bo-dot.zero { fill: var(--sw-bg, #FFFFFF); stroke: var(--sw-muted, #9AA1AC); }
      .detail-cover .bo-chart .bo-legend { font-size: 10px; }
      .detail-cover .bo-hover-layer .bo-hv-dot.snap { fill: none; }
      .detail-cover .bo-chart .bo-vol.up { fill: var(--sw-up, #E24B4A); opacity: .75; }
      .detail-cover .bo-chart .bo-vol.down { fill: var(--sw-down, #1D9E75); opacity: .75; }
      .detail-cover .bo-chart .bo-vol.flat { fill: var(--sw-muted, #9AA1AC); opacity: .6; }
      /* 副图：标题行（指标下拉 + 读数）与曲线样式，与主图副图信息栏同风格 */
      .detail-cover .bo-sub-head {
        position: absolute; left: 50px; right: 54px; z-index: 3;
        display: flex; align-items: center; gap: 10px; height: 20px; min-width: 0;
        font: 11px/1 system-ui, -apple-system, "PingFang SC", sans-serif;
        font-variant-numeric: tabular-nums; pointer-events: none;
      }
      .detail-cover .bo-sub-select {
        pointer-events: auto; flex: 0 0 auto; height: 20px; padding: 0 24px 0 6px;
        border: 1px solid var(--sw-line, #ECEEF1); border-radius: 4px; cursor: pointer;
        background-color: var(--sw-bg, #FFFFFF);
        color: var(--sw-text, #1F2329); font: inherit;
      }
      .detail-cover .bo-sub-val { display: flex; align-items: center; gap: 10px; min-width: 0; overflow: hidden; white-space: nowrap; }
      .detail-cover .bo-sub-val .bo-sv-time,
      .detail-cover .bo-sub-val .bo-sv-note { color: var(--sw-muted, #6B7280); }
      /* 门槛 / MACD 参数注释定宽：(≥30万) → (≥1000万) 不再推动后面的累计净额项 */
      .detail-cover .bo-sub-val .bo-sv-note {
        display: inline-block; min-width: 9.5ch; text-align: left;
      }
      .detail-cover .bo-sub-val .bo-sv { display: inline-flex; gap: 4px; }
      .detail-cover .bo-sub-val .bo-sv i { font-style: normal; color: var(--sw-muted, #6B7280); }
      .detail-cover .bo-sub-val .bo-sv b {
        display: inline-block; min-width: 6.5ch; text-align: right;
        font-weight: 500; color: var(--sw-text, #1F2329);
      }
      .detail-cover .bo-sub-val .bo-sv b.up { color: var(--sw-up, #E24B4A); }
      .detail-cover .bo-sub-val .bo-sv b.down { color: var(--sw-down, #1D9E75); }
      .detail-cover .bo-chart .bo-sub-line { fill: none; stroke-width: 1.3; stroke: var(--sw-text, #1F2329); }
      .detail-cover .bo-chart .bo-sub-line.up { stroke: var(--sw-up, #E24B4A); }
      .detail-cover .bo-chart .bo-sub-line.down { stroke: var(--sw-down, #1D9E75); }
      .detail-cover .bo-chart .bo-sub-line.ratio { stroke: var(--sw-chip-loss, #3B82F6); }
      .detail-cover .bo-chart .bo-sub-line.dif { stroke: var(--sw-avg, #E8A33D); }
      .detail-cover .bo-chart .bo-sub-line.dea { stroke: var(--sw-chip-loss, #3B82F6); }
      .detail-cover .bo-chart .bo-range { fill: color-mix(in srgb, var(--sw-up, #E24B4A) 13%, transparent); }
      .detail-cover .bo-chart .bo-cross { stroke: var(--sw-up, #E24B4A); stroke-width: 1; }
      .detail-cover .bo-chart .bo-cross-dot { fill: var(--sw-bg, #FFFFFF); stroke: var(--sw-up, #E24B4A); stroke-width: 1.5; }
      /* 悬停层：只展示、不拦截事件 */
      .detail-cover .bo-hover-layer {
        position: absolute;
        inset: 0;
        display: block;
        pointer-events: none;
      }
      .detail-cover .bo-hover-layer .bo-hv {
        stroke: var(--sw-muted, #6B7280);
        stroke-width: 1;
        stroke-dasharray: 3 3;
      }
      .detail-cover .bo-hover-layer .bo-hv-dot {
        fill: var(--sw-bg, #FFFFFF);
        stroke: var(--sw-link, #1b5fbf);
        stroke-width: 1.5;
      }
      .detail-cover .bo-hover-layer .bo-hv-dot.snap { stroke-width: 2; }
      .detail-cover .bo-hover-layer .bo-hv-tag { fill: var(--sw-text, #1F2329); }
      .detail-cover .bo-hover-layer .bo-hv-txt {
        fill: var(--sw-bg, #FFFFFF);
        font: 10px system-ui, sans-serif;
        dominant-baseline: middle;
      }
      .detail-cover .bo-hover {
        position: absolute;
        z-index: 2;
        /* 固定宽度：数值变长不撑宽浮层，整张卡片不随 hover 抖动 */
        width: 132px;
        min-width: 0;
        padding: 6px 8px;
        border: 1px solid var(--sw-line, #E3E6EB);
        border-radius: 6px;
        background: color-mix(in srgb, var(--sw-bg, #FFFFFF) 94%, transparent);
        box-shadow: 0 4px 12px rgba(15, 23, 42, .12);
        pointer-events: none;
        font-size: 12px;
        line-height: 1.6;
        font-variant-numeric: tabular-nums;
      }
      .detail-cover .bo-hover[hidden] { display: none; }
      .detail-cover .bo-hover > div:not(.bo-hv-sep):not(.bo-hv-time) {
        display: flex;
        justify-content: space-between;
        gap: 12px;
      }
      .detail-cover .bo-hover span { flex: 0 0 auto; color: var(--sw-muted, #6B7280); }
      .detail-cover .bo-hover b {
        min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        font-weight: 500; color: var(--sw-text, #1F2329);
      }
      .detail-cover .bo-hover b.up { color: var(--sw-up, #E24B4A); }
      .detail-cover .bo-hover b.down { color: var(--sw-down, #1D9E75); }
      .detail-cover .bo-hv-time { font-weight: 600; color: var(--sw-text, #1F2329); }
      .detail-cover .bo-hv-sep { height: 1px; margin: 4px 0; background: var(--sw-line, #ECEEF1); }
      .detail-cover .bo-tip {
        position: absolute;
        pointer-events: none;
        padding: 3px 8px;
        border-radius: 4px;
        font-size: 12px;
        line-height: 1.5;
        white-space: nowrap;
        color: var(--sw-text, #1F2329);
        background: color-mix(in srgb, var(--sw-bg, #FFFFFF) 88%, transparent);
      }
      .detail-cover .bo-tip[hidden] { display: none; }
      .detail-cover .bo-tip.boxed { border: 1px solid var(--sw-up, #E24B4A); }
      .detail-cover .bo-ctrl {
        position: absolute;
        top: 20px;   /* 顶部留白 (0..top=40) 正中，与 SVG 图例文本 y=top-20(=20) 同心 */
        transform: translateY(-50%);
        right: 54px;
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .detail-cover .bo-switch {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 26px;
        padding: 0 10px 0 6px;
        border: 1px solid var(--sw-line, #E3E6EB);
        border-radius: 13px;
        background: var(--sw-bg, #FFFFFF);
        color: var(--sw-text, #1F2329);
        font: 12px system-ui, sans-serif;
        cursor: pointer;
      }
      .detail-cover .bo-switch i {
        position: relative;
        width: 28px;
        height: 16px;
        border-radius: 8px;
        background: color-mix(in srgb, var(--sw-muted, #6B7280) 35%, transparent);
        transition: background-color .15s;
      }
      .detail-cover .bo-switch i::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 12px;
        height: 12px;
        border-radius: 50%;
        background: #FFFFFF;
        box-shadow: 0 1px 2px rgba(0, 0, 0, .25);
        transition: transform .15s;
      }
      .detail-cover .bo-switch.on i { background: var(--sw-up, #E24B4A); }
      .detail-cover .bo-switch.on i::after { transform: translateX(12px); }
      .detail-cover .bo-slider {
        flex: 0 0 auto;
        height: 40px;
        box-sizing: border-box;
      }
      .detail-cover .bo-track {
        position: relative;
        height: 6px;
        margin-top: 24px;
        border-radius: 3px;
        background: color-mix(in srgb, var(--sw-muted, #6B7280) 22%, transparent);
        cursor: pointer;
        touch-action: none;
      }
      .detail-cover .bo-fill {
        position: absolute;
        top: 0;
        bottom: 0;
        border-radius: 3px;
        background: color-mix(in srgb, var(--sw-up, #E24B4A) 45%, transparent);
      }
      .detail-cover .bo-fill[hidden] { display: none; }
      .detail-cover .bo-handle {
        position: absolute;
        top: 50%;
        width: 16px;
        height: 16px;
        margin: -8px 0 0 -8px;
        padding: 0;
        border: 2px solid #FFFFFF;
        border-radius: 50%;
        background: var(--sw-up, #E24B4A);
        box-shadow: 0 1px 3px rgba(0, 0, 0, .3);
        cursor: grab;
      }
      .detail-cover .bo-handle[hidden] { display: none; }
      .detail-cover .bo-handle em {
        position: absolute;
        bottom: 18px;
        left: 50%;
        transform: translateX(-50%);
        padding: 0 4px;
        border-radius: 3px;
        background: var(--sw-text, #1F2329);
        color: var(--sw-bg, #FFFFFF);
        font: 10px/15px system-ui, sans-serif;
        font-style: normal;
        white-space: nowrap;
      }
      .detail-cover .bo-handle em:empty { display: none; }

/* @module:drawingUi */
      /* 分时 / K 线画线：右侧工具面板 + 竖排快捷栏 + 底部浮动条；容器不拦截指针，仅子控件可点 */
      .draw-ui { position:absolute; inset:0; pointer-events:none; z-index:8; }
      .draw-ui[hidden] { display:none; }
      .draw-ui > * { pointer-events:auto; }
      .draw-panel { position:absolute; right:44px; top:8px; width:206px; max-height:calc(100% - 60px); overflow:auto;
        box-sizing:border-box; padding:8px; border:1px solid var(--sw-line,#ECEEF1); border-radius:8px;
        background:var(--sw-panel,#F7F8FA); box-shadow:0 6px 20px rgba(31,35,41,.12); }
      .draw-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;
        font:600 12px/18px system-ui,-apple-system,"PingFang SC",sans-serif; color:var(--sw-text,#1F2329); }
      .draw-head button { border:0; background:transparent; color:var(--sw-muted,#6B7280); font-size:15px; cursor:pointer; }
      .draw-group { margin-top:6px; }
      .draw-group h4 { margin:0 0 4px; font:600 10px/14px system-ui,sans-serif; color:var(--sw-text,#1F2329); opacity:.72; }
      .draw-items { display:grid; grid-template-columns:1fr 1fr; gap:4px; }
      .draw-items:empty::after { content:"暂无"; grid-column:1 / -1; font:10px/16px system-ui,sans-serif; color:var(--sw-muted,#6B7280); }
      .draw-items button { padding:4px 2px; border:1px solid var(--sw-line,#ECEEF1); border-radius:4px;
        background:var(--sw-bg,#fff); color:var(--sw-text,#1F2329); font:11px/16px system-ui,sans-serif; cursor:pointer; }
      .draw-items button:hover { border-color:var(--sw-link,#1B5FBF); }
      .draw-items button.active { border-color:var(--sw-link,#1B5FBF); background:color-mix(in srgb,var(--sw-link,#1B5FBF) 12%,var(--sw-bg,#fff)); color:var(--sw-link,#1B5FBF); }
      .draw-side { position:absolute; right:6px; top:8px; width:32px; display:flex; flex-direction:column; gap:4px; }
      .draw-side button { width:32px; height:30px; padding:0; border:1px solid var(--sw-line,#ECEEF1); border-radius:4px;
        background:var(--sw-bg,#fff); color:var(--sw-text,#1F2329); font:500 10px/12px system-ui,sans-serif; cursor:pointer; }
      .draw-side button.active { border-color:var(--sw-link,#1B5FBF); color:var(--sw-link,#1B5FBF); }
      .draw-side button.primary { background:var(--sw-link,#1B5FBF); border-color:var(--sw-link,#1B5FBF); color:#fff; }
      .draw-dock { position:absolute; left:50%; bottom:8px; transform:translateX(-50%); display:flex; gap:4px;
        padding:4px; border:1px solid var(--sw-line,#ECEEF1); border-radius:6px; background:var(--sw-panel,#F7F8FA);
        box-shadow:0 3px 12px rgba(31,35,41,.1); }
      .draw-dock[hidden] { display:none; }
      .draw-dock button { padding:3px 8px; border:1px solid var(--sw-line,#ECEEF1); border-radius:4px;
        background:var(--sw-bg,#fff); color:var(--sw-text,#1F2329); font:11px/16px system-ui,sans-serif; cursor:pointer; }
      .draw-dock button:disabled { opacity:.4; cursor:default; }
      .draw-dock button.active { border-color:var(--sw-link,#1B5FBF); color:var(--sw-link,#1B5FBF); }
      .draw-dock .draw-dock-sep { width:1px; align-self:stretch; background:var(--sw-line,#ECEEF1); margin:0 2px; }
      .draw-dock .draw-current { min-width:72px; align-self:center; font:10px/16px system-ui,sans-serif; color:var(--sw-muted,#6B7280); white-space:nowrap; }
      .draw-dock .draw-colors, .draw-dock .draw-styles { display:flex; align-items:center; gap:3px; }
      .draw-dock .draw-colors button { width:15px; height:15px; padding:0; border:2px solid transparent; border-radius:50%; background:var(--c); }
      .draw-dock .draw-colors button.active { border-color:var(--sw-text,#1F2329); box-shadow:0 0 0 1px var(--sw-bg,#fff) inset; }
      .draw-dock .draw-styles button { padding:3px 5px; }
      .draw-dock button:disabled { opacity:.35; }
      /* left:50% + translateX 的绝对定位会按「剩余宽度」收缩，改用 max-content 让内容一行排完；
         极窄屏仍有 max-width + wrap 兜底 */
      .draw-dock { width:max-content; max-width:calc(100% - 16px); flex-wrap:wrap; justify-content:center; }
      .draw-help-box { position:absolute; right:44px; top:8px; width:206px; box-sizing:border-box; padding:10px;
        border:1px solid var(--sw-line,#ECEEF1); border-radius:8px; background:var(--sw-bg,#fff);
        font:11px/1.7 system-ui,sans-serif; color:var(--sw-text,#1F2329); box-shadow:0 6px 20px rgba(31,35,41,.12); }
`;

interface CssSegment {
  key: string;
  text: string;
}

interface CssParts {
  prefix: string;
  segments: CssSegment[];
}

/** 按标记行切分；split 的捕获组把每个 key 与随后的片段文本交替放入结果数组。 */
function splitCssSource(source: string): CssParts {
  const parts = source.split(/\/\* @module:([A-Za-z][A-Za-z0-9]*) \*\/\n/);
  const segments: CssSegment[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    segments.push({ key: parts[i], text: parts[i + 1] });
  }
  return { prefix: parts[0], segments };
}

const CSS_PARTS: CssParts = splitCssSource(CSS_SOURCE);

/** 启用模块的 cssKeys 并集；base 为共享兜底，无条件保留。 */
function enabledCssKeys(moduleIds: string[]): ReadonlySet<string> {
  const keys = new Set<string>(['base']);
  for (const id of moduleIds) {
    const def = MODULE_CATALOG[id];
    if (!def) continue;
    for (const key of def.cssKeys) keys.add(key);
  }
  return keys;
}

/** 内置 CSS 分段键集合（含无条件保留的 base）。 */
const BUILTIN_CSS_KEYS: ReadonlySet<string> =
  new Set(['base', ...CSS_PARTS.segments.map((seg) => seg.key)]);

/** 自定义 CSS 片段登记表：registerCssSegment() 写入，buildWorkspaceCSS() 追加合并。 */
const CUSTOM_CSS_SEGMENTS: Map<string, string> = new Map();
/** 已告警过的缺失 cssKey，保证同一 key 只 warn 一次。 */
const warnedCssKeys: Set<string> = new Set();

/** 登记自定义 CSS 片段：启用模块声明非内置 cssKey 时由该片段提供内容。 */
export function registerCssSegment(key: string, css: string): void {
  CUSTOM_CSS_SEGMENTS.set(key, css);
}

/** 按启用模块拼接 CSS 片段（过滤标记行），full 时输出全部原规则。 */
export function buildWorkspaceCSS(moduleIds: string[]): string {
  const keys = enabledCssKeys(moduleIds);
  let css = CSS_PARTS.prefix;
  for (const seg of CSS_PARTS.segments) {
    if (keys.has(seg.key)) css += seg.text;
  }
  // 启用模块声明的非内置 cssKey：合并已登记片段；未登记则给一次告警（不抛错）。
  for (const key of keys) {
    if (BUILTIN_CSS_KEYS.has(key)) continue;
    const custom = CUSTOM_CSS_SEGMENTS.get(key);
    if (custom !== undefined) css += custom;
    else if (!warnedCssKeys.has(key)) {
      warnedCssKeys.add(key);
      console.warn(`[template] cssKey "${key}" 无内置 CSS 片段且未 registerCssSegment() 登记，已跳过`);
    }
  }
  return css;
}

/** 保留：全量 CSS（= buildWorkspaceCSS(fullModules)）。 */
export const WORKSPACE_CSS: string = buildWorkspaceCSS(fullModules);

/* ------------------------------------------------------------------ 模板切片 */

/**
 * 模块级归属的模板切片：
 * - id：切片唯一标识，供启用模块的 templateSlices 显式声明、以及登记切片的 after 定位；
 * - owners：拥有该切片的模块 id（requireAny：任一启用即输出）；
 * - always：core 骨架恒输出（开/闭标签等不依赖具体功能模块）；
 * - after：（登记项）指定插入到某内置切片 id 之后；未指定时统一插到 `</stock-chart>` 切片之前。
 * 逐字取自原 WORKSPACE_TEMPLATE；full 时全部输出 → 拼接即原文（视觉零变化）。
 */
export interface TemplateSlice {
  id: string;
  text: string;
  owners: readonly string[];
  always?: boolean;
  after?: string;
}

/** 有序切片：逐字取自原 WORKSPACE_TEMPLATE，full 时全部启用 → 拼接即原文。 */
const TEMPLATE_SLICES: readonly TemplateSlice[] = [
  { id: 'shell', text: `
      <div class="chart-card">
`, owners: [], always: true },
  { id: 'header', text: `        <div class="chart-header">
          <!-- 第一行：股票标识（强调、置顶）在左，图表功能控件在右 -->
          <div class="hdr-row">
            <div class="hdr-left">
              <div class="brand">
                <b id="head-name">贵州茅台</b
                ><span id="head-symbol">600519.SH</span>
              </div>
              <div class="quote up" id="head-quote">
                <b id="q-price">—</b>
                <span class="q-stack"><span id="q-change">—</span><span id="q-pct">—</span></span>
                <span class="q-since" id="q-since" aria-hidden="true">
                  <span class="q-row"><i>至今</i><em id="q-since-pct">—</em></span>
                  <span class="q-row"><i>周期</i><em id="q-since-n">—</em></span>
                </span>
              </div>
            </div>
`, owners: ['header'] },
  // 原 header+toolbar 大切片按功能域拆成 6 段（顺序拼接逐字符 = 原文）：
  // toolbar 外壳 + 共用控件 / 分时专属 / K 线周期筹码均线 / 历史分时入口 / ma-panel 收尾。
  // 标题栏编排依据（从左到右）：用户决策链 + 作用范围
  // ① 视图模式（全局，最先决定后续控件集合） → ②③ 模式专属的时间范围与行情叠加（整组显隐）
  // → ④ 主动分析工具（跨模式） → ⑤ 布局 → ⑥ 外观（全局低频）。组间用统一分隔线，组内只用间距。
  { id: 'toolbar', text: `            <div class="chart-tools">
              <span class="tool-group" data-group="mode" title="① 视图模式：分时 / K 线">
                <button id="btn-intraday" class="active">分时</button>
                <button id="btn-candle">K 线</button>
              </span>
              <span class="sep"></span>
              <!-- ②③ 模式专属组：时间范围 + 行情叠加，随模式整组显示 -->
`, owners: ['toolbar'] },
  { id: 'intraday-tools', text: `              <span class="tool-group" id="intraday-only" data-group="intraday" title="② 分时时间范围 + ③ 行情叠加">
                <label id="lbl-intraday-days" style="color: var(--sw-muted, #6B7280)">多日</label>
                <select id="sel-intraday-days" aria-label="分时天数">
                  <option value="1">1 日</option>
                  <option value="2">2 日</option>
                  <option value="3">3 日</option>
                  <option value="4">4 日</option>
                  <option value="5">5 日</option>
                </select>
                <span id="auction-toggle-wrap"
                  ><button id="btn-auction" class="active" title="显示 / 隐藏集合竞价">竞价</button></span
                >
                <button id="btn-intraday-range" type="button" title="框选分时区间查看资金统计">分时统计</button>
              </span>
`, owners: ['price-intraday'] },
  { id: 'candle-tools', text: `              <span class="tool-group" id="candle-only" hidden data-group="candle" title="② K 线时间范围 + ③ 行情叠加">
                <label id="lbl-period" style="color: var(--sw-muted, #6B7280)">周期</label>
                <select id="sel-period"></select>
`, owners: ['price-candle'] },
  { id: 'candle-tools-tail', text: `                <button id="btn-chips" class="active" title="显示 / 隐藏筹码峰">筹码峰</button>
                <button id="btn-gaps" class="active" title="显示 / 隐藏 K 线跳空缺口标注">跳空缺口</button>
                <button id="btn-ma">均线设置</button>
                <button id="btn-range" title="在 K 线上框选区间，统计区间涨跌、最高最低、振幅、换手、量额与大单净额">区间统计</button>
                <div id="ma-panel" style="display: none">
                  <h3>
                    K 线均线设置
                    <button id="ma-close" type="button">关闭</button>
                  </h3>
                  <div id="ma-list"></div>
                  <div
                    class="ma-row"
                    style="
                      border-top: 1px solid var(--sw-line, #ECEEF1);
                      padding-top: 8px;
                      margin-top: 8px;
                    "
                  >
                    <span>MA</span>
                    <input
                      id="ma-period"
                      type="number"
                      min="1"
                      max="250"
                      value="60"
                    />
                    <input id="ma-color" type="color" value="#8D6E63" />
                    <button id="ma-add" type="button">+ 添加</button>
                  </div>
                  <div
                    style="
                      color: var(--sw-muted, #6B7280);
                      font-size: 11px;
                      margin-top: 6px;
                    "
                  >
                    最多 8
                    条，周期重复会自动顺延；点击色块改颜色，改数字后失焦生效
                  </div>
                </div>
              </span>
`, owners: ['price-candle'] },
  // ④ 分析工具（跨模式）：画线 + 大单透视相邻，位于模式专属组之后
  { id: 'drawing-tools', text: `              <span class="sep"></span>
              <span class="tool-group" id="drawing-only" data-group="analysis" title="④ 分析工具：画线">
                <button id="btn-drawing" title="画线：直线 / 水平线 / 线段 / 射线 / 箭头 / 垂直线 / 平行线 / 通道线 / 黄金分割（K 线另有智能撑压）">画线</button>
              </span>
`, owners: ['toolbar'] },
  { id: 'big-order-tools', text: `              <button id="btn-big-order" type="button" data-group="analysis" title="④ 分析工具：大单透视（查看当日 / 历史）">大单透视</button>
`, owners: ['big-order'] },
  // ④ 分析工具：历史分时与「大单透视」同形态的功能按钮，不再附带日期下拉
  { id: 'historical-intraday-tools', text: `              <button id="btn-historical-intraday" type="button" data-group="analysis" title="打开当前定位 K 线对应日期的历史分时">历史分时</button>
`, owners: ['historical-intraday'] },
  { id: 'toolbar-tail', text: `              <span class="sep"></span>
              <!-- 两种模式共用 -->
              <span class="tool-group" id="subplots-wrap" data-group="layout" title="⑤ 布局：副图数量">
                <label style="color: var(--sw-muted, #6B7280)">副图数量</label>
                <select id="sel-subplots">
                  <option value="0">0 个</option>
                  <option value="1">1 个</option>
                  <option value="2">2 个</option>
                  <option value="3" selected>3 个</option>
                  <option value="4">4 个</option>
                  <option value="5">5 个</option>
                </select>
              </span>
              <span class="sep"></span>
              <button id="btn-theme" type="button" class="theme-toggle" data-group="appearance" aria-label="切换明暗主题" title="⑥ 外观：明暗主题">暗色</button>
            </div>
`, owners: ['toolbar'] },
  { id: 'header-tail', text: `          </div>
          <!-- 左右各占两行：左侧信息 / 涨停跌停与图例，右侧其余指标 -->
          <div class="hdr-row head-metrics-row">
            <div class="limit-values muted" id="head-limit-values">
              <div class="context">
                <span id="head-mode">分时</span><i>·</i
                ><span id="head-datetime">—</span>
              </div>
              <span class="ma-values" id="head-ma-values"></span>
              <div class="limit-metrics" id="head-limit-metrics"></div>
              <span class="legend" id="head-legend" style="display: none"></span>
            </div>
            <div class="head-line2 muted" id="head-metrics">
              <span class="metrics" id="head-metric-list"></span>
            </div>
          </div>
        </div>
`, owners: ['header'] },
  { id: 'chart', text: `        <stock-chart id="chart" mode="intraday">
`, owners: [], always: true },
  { id: 'panes', text: `          <price-pane height="50">
            <!-- 不写死颜色：由组件按实例色板依次分配（橙 / 蓝 / 紫），换肤自动跟随 -->
            <ma-line period="5"></ma-line>
            <ma-line period="20"></ma-line>
            <ma-line period="60"></ma-line>
          </price-pane>
`, owners: ['core'] },
  { id: 'indicator', text: `          <indicator-pane indicator="VOL" height="12"></indicator-pane>
          <indicator-pane indicator="AMOUNT" height="12"></indicator-pane>
          <indicator-pane
            id="pane-third"
            indicator="MACD"
            height="12"
          ></indicator-pane>
          <!-- 第 4 / 5 副图默认隐藏（默认 3 个），副图数量调大时按顺序显示 -->
          <indicator-pane id="pane-fourth" indicator="BIGNET" height="12" hidden></indicator-pane>
          <indicator-pane id="pane-fifth" indicator="BUYSELL" height="12" hidden></indicator-pane>
`, owners: ['indicator'] },
  { id: 'auction', text: `          <auction-pane width="150"></auction-pane>
`, owners: ['auction'] },
  { id: 'chip', text: `          <chip-pane dock="right" width="210" mode="histogram"></chip-pane>
`, owners: ['chip'] },
  { id: 'depth-book', text: `          <depth-book slot="side" id="book" width="210"></depth-book>
`, owners: ['depth-book'] },
  { id: 'shell-close', text: `        </stock-chart>
      <!-- 分时画线：仅当日分时主图启用，K 线 / 多日 / 覆盖视图由 controls 隐藏 -->
      <div class="draw-ui" id="draw-ui" hidden>
        <div class="draw-panel" id="draw-panel">
          <div class="draw-head"><span>画线</span><button type="button" id="draw-close" title="关闭面板">×</button></div>
          <div class="draw-group"><h4>最近使用</h4><div class="draw-items" id="draw-recent"></div></div>
          <div class="draw-group"><h4>智能画线</h4><div class="draw-items" id="draw-smart"></div></div>
          <div class="draw-group"><h4>趋势线</h4><div class="draw-items" id="draw-trend"></div></div>
          <div class="draw-group"><h4>几何</h4><div class="draw-items" id="draw-geometry"></div></div>
          <div class="draw-group"><h4>标注</h4><div class="draw-items" id="draw-annotation"></div></div>
        </div>
        <div class="draw-side">
          <button type="button" id="draw-continuous" title="连续画线：画完一条后保持工具">连续</button>
          <button type="button" id="draw-clear" title="全部删除">清空</button>
          <button type="button" id="draw-snap" class="active" title="吸附到分时价 / 均价 / 昨收 / 当日高低">吸附</button>
          <button type="button" id="draw-hidden" title="隐藏 / 显示全部画线">隐藏</button>
          <button type="button" id="draw-help" title="画线说明">说明</button>
          <button type="button" id="draw-done" class="primary" title="完成画线（Esc）">完成</button>
        </div>
        <div class="draw-dock" id="draw-dock" hidden>
          <span class="draw-current" id="draw-current">未选中画线</span>
          <span class="draw-dock-sep"></span>
          <button type="button" id="draw-undo" title="撤销（Ctrl+Z）">撤销</button>
          <button type="button" id="draw-redo" title="重做（Ctrl+Y）">重做</button>
          <span class="draw-dock-sep"></span>
          <!-- 色块由 controls 按 DRAWING_COLORS 单一真源动态渲染 -->
          <span class="draw-colors" id="draw-colors"></span>
          <span class="draw-styles">
            <button type="button" data-dash="solid" title="实线">实线</button>
            <button type="button" data-dash="dashed" title="虚线">虚线</button>
            <button type="button" data-dash="dotted" title="点线">点线</button>
          </span>
          <span class="draw-styles">
            <button type="button" data-width="1.2" title="细线">细</button>
            <button type="button" data-width="1.8" title="中线">中</button>
            <button type="button" data-width="2.6" title="粗线">粗</button>
          </span>
          <span class="draw-dock-sep"></span>
          <button type="button" id="draw-lock" title="锁定当前画线，锁定后不可拖动 / 改属性 / 删除">锁定</button>
          <button type="button" id="draw-text-edit" title="编辑选中文本（也可双击文本或按 Enter）">编辑文字</button>
          <button type="button" id="draw-del" title="删除当前画线（Delete）">删除</button>
        </div>
        <div class="draw-help-box" id="draw-help-box" hidden>
          <b>画线说明</b><br>选工具后按提示点击 1–3 个点完成一条线；Esc 取消当前绘制或退出工具。<br>
          未选工具时可点击线条选中，拖动圆点手柄改锚点、拖动线条整体平移；Delete 删除选中，Ctrl+Z / Ctrl+Y 撤销重做。<br>
          吸附会把落点对齐到该分钟价格、均价、昨收或当日高低；数据仅保存在当前会话。
        </div>
      </div>
      </div>
`, owners: [], always: true },
  { id: 'tapeCard', text: `
      <!-- 交易明细：分时模式挂进图表右列（十档盘口下方）；K 线模式留在此隐藏寄主中不展示 -->
      <div id="tape-home" hidden>
        <div class="card" id="tape-card">
          <h2>
            交易明细<span class="tape-note">（虚拟滚动 · 与十字光标联动）</span>
            <span class="tape-hint" id="tape-hint">点击展开</span>
          </h2>
          <trade-tape id="tape" order="desc"></trade-tape>
          <div class="tape-footer" id="tape-detail" hidden>
            <b>查看逐笔明细 →</b>
          </div>
        </div>
      </div>
`, owners: ['trade-tape', 'detail-cover'] },
];

/**
 * 自定义模板切片登记表：registerTemplateSlice() 写入，buildWorkspaceTemplate() 合并。
 * 新模块登记独占 DOM 切片、并在其 WorkspaceModuleDef.templateSlices 显式声明该 id 后，
 * 显式启用该模块即可产出该 DOM，无需改动内置切片的 owners 白名单。
 */
const REGISTERED_TEMPLATE_SLICES: TemplateSlice[] = [];

/** 登记自定义模板切片（单参数对象）：id / owners / text / 可选 after 插入位置。 */
export function registerTemplateSlice(slice: TemplateSlice): void {
  REGISTERED_TEMPLATE_SLICES.push(slice);
}

/**
 * 合并内置切片 + 已登记切片：按登记顺序插入。
 * - 无 after：统一插到含 `</stock-chart>` 的 shell-close 切片之前；
 * - 有 after：插到指定切片 id 之后（找不到则追加末尾）。
 * 登记项仍受 templateSliceEnabled 过滤，故 full（不含新模块）输出不受登记影响 → 恒等保持。
 */
function orderedSlices(): readonly TemplateSlice[] {
  if (REGISTERED_TEMPLATE_SLICES.length === 0) return TEMPLATE_SLICES;
  const list: TemplateSlice[] = [...TEMPLATE_SLICES];
  for (const reg of REGISTERED_TEMPLATE_SLICES) {
    const anchor = reg.after ?? 'shell-close';
    const idx = list.findIndex((s) => s.id === anchor);
    // after：插到锚点之后；默认（shell-close）：插到锚点之前。
    const at = idx >= 0 ? idx + (reg.after ? 1 : 0) : list.length;
    list.splice(at, 0, reg);
  }
  return list;
}

/**
 * 切片是否输出（模块级归属、数据驱动）：
 * - always：core 骨架恒输出；
 * - owners 中任一模块 id 被启用；
 * - 任一启用模块在其 templateSlices 中显式声明了该切片 id（新模块扩展点）。
 * templateKeys 为向后兼容的共享键字段，不再参与判定（避免共享键并集把别的模块 DOM 带出）。
 */
export function templateSliceEnabled(
  slice: TemplateSlice,
  enabled: readonly string[],
): boolean {
  if (slice.always) return true;
  if (slice.owners.some((id) => enabled.includes(id))) return true;
  for (const id of enabled) {
    if (MODULE_CATALOG[id]?.templateSlices?.includes(slice.id)) return true;
  }
  return false;
}

/** 按启用模块归属筛选切片（内置 + 已登记），拼接 DOM 模板。纯函数，不改入参数组。 */
export function buildWorkspaceTemplate(moduleIds: string[]): string {
  let html = '';
  for (const slice of orderedSlices()) {
    if (templateSliceEnabled(slice, moduleIds)) html += slice.text;
  }
  return html;
}

/** 保留：全量模板（= buildWorkspaceTemplate(fullModules)）。 */
export const WORKSPACE_TEMPLATE: string = buildWorkspaceTemplate(fullModules);
