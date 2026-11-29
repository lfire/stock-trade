# Stock Chart · 组件实现（P0 可运行骨架）

> **当前事实速查（2026-11-23）**：14 个模块 / 5 个预设（full、intraday、candle、candle-full、minimal）/ 18 个 DOM 模板切片 / 17 段 CSS；`test` /（产物数量与体积一律以 `npm run build` / `npm pack --dry-run` 实测为准）；当前几何：行高 18px、组标题 26px、表头 24px、`.hist-toolbar` 44px、`.hist-tape-foot` 28px、共享 `.cover-bar` 46px（三视图等高），侧栏 `486 = 27×18`、展开多栏 `432 = 24×18`、均 `gap=0`。文末「变更记录」只记做法与结论，过程中的像素值与验收数字均为当时值，**当前事实一律以本速查为准**。


集主图、多副图、筹码峰、集合竞价、交易明细、十档盘口于一体的 Web Components 实现。
**重点是可运行的组件**；数据先真实抓取公开源，抓不到的按固定种子确定性 mock，产出结构稳定的示例 case。

## 运行

需要通过 HTTP 访问（浏览器 `fetch` 不能读 `file://` 的 JSON）：

```bash
cd /Users/benji/Documents/benji/github/stock-trade
npm run serve
# 默认 8080；若被占用会自动顺延到 8081…，以终端打印的地址为准
# 也可指定端口：PORT=8090 npm run serve
```

`serve` 是零依赖的 Node 静态服务（`scripts/serve.mjs`），带 `Cache-Control: no-store`，避免开发期缓存到旧模块；不依赖 Python 版本。

在 WorkBuddy 中直接打开 `index.html` 预览面板即可（内置预览服务会映射整个项目目录，提供同源访问）。

若页面空白，顶部红色「加载诊断」框会直接显示原因（模块/资源加载失败、数据未就绪、`file://` 直接打开等），便于快速定位。页面模块 URL 使用干净相对路径，不依赖查询串版本号。

## 目录

> **概念定义以 [`docs/00-概念总览与术语词典.md`](docs/00-概念总览与术语词典.md) 为准**：容器 / 布局 / 模块、L0–L2 数据分层、算法单元、A 股业务口径与旧词→新词映射均在该文件统一定义。本 README 记录工程演进与各轮验收结果；**评审请读 [`docs/04-架构设计说明书（评审版）.md`](docs/04-架构设计说明书（评审版）.md)**（含设计决策、权衡、风险与检查清单）。

```text
index.html                          示例页：三列两行布局 + 竞价/筹码峰开关 + 副图数量 + 明细
src/                                 TypeScript 源码（strict，0 显式 any），tsc 编译到 dist/
  index.ts / pure.ts               组件注册入口 / 纯函数子入口（含全部算法单元）
  global.d.ts                      唯一手写声明（JSX / HTMLElementTagNameMap）
  types.ts                         共享数据契约、配置、事件映射、色板的单一真源
  events.ts                        CHART_EVENTS 冻结事件表 + emitEvent() 统一派发
  architecture/                    【架构层】6 文件：Layout / Region / Module / Registry / 装饰 / 术语
  algorithms/                      【以算法概念为分割单元】18 个纯 TS 模块 + ALGORITHMS 注册表
    rounding / random / market-time / price-limits / returns / vwap / volume-ratio
    indicators / aggregation / format / chip-distribution / intraday-multi
    auction-match / auction-series / trade-series / depth-snapshot
    order-book / depth-scenarios
  core/
    derive-dataset.ts              【数据分层枢纽】L0 输入 → L1 运行时派生 + 跨图数值闭合
    data-store.ts                  静态分片加载（串行 + 重试 + no-store），加载后调用派生层
    chart-context.ts               状态真源：viewport / priceScale / crosshair / 色板（布局归 Layout）
    bar-aggregator.ts              多周期 K 线聚合
    market-constants.ts            A 股业务常量单一真源
    auction-layer.ts               竞价分段绘制层
    indicator-params.ts            指标参数解析 / 防御
  elements/                        9 个公开标签（含 stock-workspace / detail-canvas）+ pane-base 基类
    detail-canvas.ts               detail-canvas 容器（DOM 覆盖层）
    pane-base.ts                  pane 基类
  compute/  gl/  frameworks/       指标 / WebGL / React·Vue 薄封装
  data/                            L0 外部输入（见 data/SOURCES.md）
    manifest.json                  5 个落盘输入（files/provenance 5 键）+ units 5 组 / demoPatterns（示例为空）
    bars_1d.json                   935 根真实公开日 K（前复权，东财原生 11 列，13 字段）
    intraday_20261113.json         267 点真实公开分时（5 字段）
    auction_*.json                 90 点竞价示意（7 字段，9:25/15:00 锚定真实）
    depth_*.json                   十档快照示意（顶层 3 + 每档 2，需 Level-2 授权）
    orders_*.json                  委托流示意（7 字段，需 Level-2 授权）
    raw/                           抓取到的原始响应 + 流通股本静态资料
  【L1 运行时派生，不再落盘】chips / intradayMulti / depthFull / depthScenarios / trades（472 条，buildTradeSeries(intraday)）
scripts/
  fetch-public-data.mjs            抓取公开数据（可重跑）
  build-sample-data.mjs            归一化 + 确定性 mock（写 5 个落盘输入分片：2 个公开行情 + 3 份示意/授权；orders 由 build-order-book.mjs 补回）
  build-order-book.mjs             委托流 mock + manifest 补回 orders
  build.mjs                        tsc 编译 + import 扩展名补全 + 产物校验
  verify.mjs                       数据口径 / 跨图闭合 / 源码 / 页面引用校验
  tests/*.test.mjs                  个行为与契约测试（含第三方 TS 消费者探针与 SSR / 扩展点测试）
  shared / limit-rules / auction-match   薄 re-export，复用 dist/algorithms
  serve.mjs                        零依赖静态服务（端口自动顺延 + no-store）
docs/
  00-概念总览与术语词典.md        【概念权威定义】分层总图 / 数据 / 算法 / 架构 / 业务口径 / 术语消解
  01-历史行情数据格式调研.md / 02-扩展数据类型与Level2调研.md / 03-组件架构与Rust性能方案设计.md
  04-架构设计说明书（评审版）.md  【评审用】四轮设计决策 / 权衡 / 验证证据 / 检查清单
  architecture-audit.html / algorithm-audit.html   架构与算法审计报告
```

## 数据来源

| 数据 | 来源 | 说明 |
|---|---|---|
| 日 K 935 根 | 东方财富 `push2his` kline | 真实，前复权；剔除 2026-11-13 之后未完成的 K 线，固定到 2026-11-13 |
| 分时 267 点 | 腾讯 `minute/query` | 真实完整交易日；累计量额已差分为每分钟增量 |
| 筹码 150 档 | **自行计算** | 基于真实日 K + 换手率，三角形成本分布算法（公开 cyq 接口空响应） |
| 集合竞价 **69 点 · 尾盘竞价 21 点 / 9 秒** | **mock（锚定真实）** | 历史竞价虚拟撮合快照属 L2、免费接口无法回溯；同一文件用 `phase` 区分 `open`(9:15–9:25) / `close`(14:57–15:00)，均锚定真实值拟真生成：开盘末点 = 真实 9:25 开盘价/量额，尾盘末点 = 真实 15:00 收盘价/量额（见下方说明） |
| 逐笔明细 472 条（不落盘） | **运行时派生** | 真实接口只给当日 3 秒合并分笔片段；`trades_20261113.json` 已删除、不再写盘，由 `derive-dataset.ts` 经 `buildTradeSeries(intraday)` **运行时生成 472 条**（09:25 竞价成交 1 条取首个分钟点量额、09:30 分钟不重复拆分、盘后只记真实成交，逐笔总量 = 分时总量）以严格闭合分时量额 |
| 十档盘口 | **mock** | 公开盘口接口空响应，按收盘价上下各 10 档生成 |
| 全部挂单 1710 条（落盘 1315） | **mock（Level-2）** | 公开接口无逐笔委托（抓取复核见 `src/data/raw/em_order_attempt.json`）；按分时市价轨迹 + 收盘十档快照闭合确定性生成；含 `NEW / FILL / CANCEL` 完整委托生命周期（部分成交后按剩余量撤单）。L2 **落盘分片 1315 条**（7 字段），加载时由 `derive-dataset.ts` 经 `order-book` 算法**运行时派生为 1710 条**以满足委托守恒，详见 `src/data/SOURCES.md` |
| 全景盘口 买 53 / 卖 33 档 | **回放计算（真实 L2 做法）** | 由逐笔委托流重建完整委托簿（NEW 入簿 / CANCEL 出簿 / 被市价穿越即成交离场），未撤单远档一直留存，买档覆盖至跌停 1269.24、卖档覆盖至涨停 1551.30，前十档与十档快照闭合 |
| 盘口场景 3 组 | **mock** | 普通 / 涨停 / 跌停三组十档快照与对应全景盘口；涨停无卖盘、买1 为涨停价封单，跌停反之 |

所有 mock 使用固定种子 `mulberry32(20261113)`，重复运行输出一致。详见 `src/data/SOURCES.md`。

**输入层精简（当前事实）**：`manifest.files` / `provenance` 只登记 **5 个落盘输入**（`bars` / `intraday` / `auction` / `depth` / `orders`），逐笔 `trades` 不再落盘、由 `buildTradeSeries(intraday)` 运行时生成 472 条；`provenance` 中 `level2-licensed` 仅 `depth` / `orders` **2 个**（`auction` 为 `l1-intraday-only`），需授权共 2 个。落盘字段精简为 `intraday` 5 / `auction` 7 / `depth` 顶层 3 + 每档 2 / `orders` 7 / `bars` 13；累计量额、均价、`orderCount`、`limitState`、`tag`、`trend` 等由 `deriveDataset()` 运行时补回，**对外 `ChartDataset` 语义不变**。`manifest` 新增逐数据集 `units` 5 组、`demoPatterns` 4 项，删除 11 个零消费者字段（`market/timezone/currency/interval/source/afterHours/l2/floatSharesSource/palette/upColor/downColor`）。

**单位口径**：`volume` 落盘为**股**（东财原生「手」× `LOT_SIZE=100`）；`auction.matchedQty` / `unmatchedQty` 为**手**；`depth.bids/asks[].volume` 为**股**（市面十档常显「手」，差 100 倍）；`turnoverRate` / `pctChg` / `amplitude` 为 **% 数值**（0.33 = 0.33%），`change` 为元；日线 `timestamp` 取交易日 00:00 UTC 毫秒；所有手股换算统一用 `LOT_SIZE`。

## 组件 API

**注册方式**：`src/elements/*.ts` 只导出 class、import 时不产生 `customElements.define` 副作用。用注册入口显式升级标签：

```js
import { defineAll, defineElements, StockChart } from 'stock-chart';
defineAll();                                              // 注册全部 9 个标签
defineElements(['stock-chart', 'price-pane', 'indicator-pane']); // 或按需只注册用到的标签
// 两者都可传自定义 registry 便于测试隔离；服务端（无 customElements）自动 no-op 返回 []
```

**SSR / 框架工程**：元素类继承 SSR 安全基类 `BaseElement`（浏览器即原生 `HTMLElement`，Node 中退化为空类、**不污染全局**），因此根入口、`stock-chart/elements/*`、`stock-chart/react`、`stock-chart/vue` 都可以在 Next / Nuxt / Vite SSR 的服务端代码里直接 import；注册标签放在客户端生命周期（`useEffect` / `onMounted`）里调用即可。React / Vue 用注入式工厂，不绑定框架版本：

```js
import { createReactWorkspace } from 'stock-chart/react';   // const Workspace = createReactWorkspace(React)
import { createVueWorkspace, useWorkspace } from 'stock-chart/vue'; // const Workspace = createVueWorkspace(Vue)
```

**数据输入契约与单模块出入参**：接入方只需提供 `manifest` 与启用模块所需的落盘输入（`bars` / `intraday` / `auction` / `depth` / `orders` 的子集），字段、单位、市面口径、来源可得性统一定义在 `INPUT_CONTRACT`；注入前可调用 `validateDatasetInput(data, { modules | preset })` 自检（`<stock-workspace>` 注入后也会自动校验并派发非致命事件 `data-validate`）。每个模块的必需输入 / 派生数据 / 元素 / API / 配置 / 事件可由 `describeModule(id)` 或子路径门面 `stock-chart/modules/<id>` 的 `io` 读取；完整说明见 [`docs/05-数据输入契约与模块出入参.md`](docs/05-数据输入契约与模块出入参.md)（由代码契约生成，`npm run docs:io`）。

```js
import { validateDatasetInput, describeModule } from 'stock-chart';
const report = validateDatasetInput(data, { modules: ['depth-book'] }); // { ok, required, errors, warnings }
describeModule('depth-book').requiredInputs;                            // ['bars', 'intraday', 'depth', 'orders']
```

**大单透视**：第 14 个功能模块 `big-order`（`full` / `intraday` 预设默认启用），入口为工具栏「大单透视」按钮、覆盖视图「大单透视」tab，或历史分时工具栏的「大单透视」（直达该交易日）。左侧为大单列表（时间 / 成交量或金额 / 均价 / 主动买·被动买·主动卖·被动卖，日期切换 + 门槛筛选「自动 / 30 万 / 50 万 / 100 万 / 300 万 / 1000 万 / 3000 万 / 5000 万 / 1 亿」+「按成交量 / 按金额」）；右侧为大单净额、大单买 / 大单卖 / 总成交、主买被买 / 主卖被卖比例条与买入 / 卖出成本，下方分时图在价格线上每个有大单的时刻画一个点：红色净买、绿色净卖，**点的大小按当前单位（按成交量 = 净量、按金额 = 净额）下净值绝对值在当日的区间比例线性映射到 2.5–8px**，越大表示净值绝对值越大（`proportionalRadius`），买卖对称、净额为 0 的时刻画小号空心点，「区间」开关打开后用双手柄滑块选时间段（统计切换为区间口径并标「区间」），关闭时点击图表或列表行可选中某一时刻（显示该分钟净额与买卖单数）；鼠标在曲线上滑动时十字线自动吸附到最近的**大单净额不为 0** 的分时点（净额为 0 的点不能被吸附或选中，点击图表、点击列表行、拖动单游标同样只落在这些点上），并显示时间 / 价格 / 涨跌幅 / 均价 / 成交量与该分钟大单净额；「全部 / 只看买 / 只看卖」筛选方向。统计口径：一个委托整体归到其成交完成时刻，区间 / 时刻统计、列表高亮、图上大单点三者同一口径。当日数据取自 `dataset.trades`，历史交易日取 `historicalIntraday` 现场派生，二者同一套算法（`aggregateOrders` / `selectBigOrders` / `summarizeBigOrders` / `autoBigOrderMin`，均在 `stock-chart/pure`）。配置 `bigOrderDate` / `bigOrderMin`（0 = 自动）/ `bigOrderSide` / `bigOrderMetric`，URL `?tape-set=bigorder&tape-side=detail&bo-date=&bo-min=&bo-side=&bo-metric=`。

**逐笔买卖单视图**：逐笔明细支持两种展示——「列表」（时间 / 价格 / 成交量 / 方向）与「买卖单」（时间 / 成交价 / 成交（手）/ 买单 / 卖单，对齐手机行情 App 的逐笔明细页）。买卖单视图里，相邻多笔成交属于同一买单（或卖单）时合并为一个跨行虚线框，框内显示该委托在这段连续成交中的合计手数与金额，金额 ≥ `bigOrderAmount`（默认 20 万元，东方财富资金流「大单」下限）时框体着红 / 绿并带「大」角标；单笔委托直接显示手数，价格与单格按昨收着色。覆盖视图右上角「列表 / 买卖单」切换，历史分时展开态多栏同样生效；配置 `tradeView: 'list' | 'match'`、URL `?trade-view=match&big-order=200000`。数据上，逐笔每行带 `buyOrdId` / `sellOrdId`（对应 L2 逐笔明细的买卖委托号，授权数据注入即原样使用；示例数据由 `assignTradeOrderNos()` 确定性生成示意号），`buildOrderRuns()` 合并连续成交（均为纯函数，`stock-chart/pure` 可用）。

**副图扩展点**：新增副图只需注册描述符，**不改库源码**；注册后自动出现在副图下拉、可被 `setSubplotIndicator()` 切换，绘制复用通用渲染器（`bar` / `line` / `compare`）。内置「成交对比 VOLCMP」即按此方式实现：

```js
import { registerSubplotIndicator } from 'stock-chart';
registerSubplotIndicator({
  id: 'AMT_CUM', label: '累计成交额', modes: ['intraday'], axisUnit: 'AMOUNT',
  series: (ctx) => { let a = 0; return { type: 'line', values: ctx.getSeries().map((p) => ({ value: (a += p.amount) })) }; },
  valueText: (ctx, i, f) => `累计额 ${f.b(f.shortNum(/* 第 i 点累计值 */ 0))}`,
});
```

`./dist/pure.js`（包导出 `stock-chart/pure`）导出几何 / 指标 / 聚合 / 常量 / **`ALGORITHMS` 注册表中的全部算法单元**与**架构层**（Layout / Region / Registry / 术语），不含 DOM / `customElements` 引用，可在 Node 或 Worker 中直接 import。

**主题（组件内置，不暴露在外）**：`<stock-workspace theme="light|dark">`、`workspace.config.theme` 与示例页 `?theme=dark` 三个入口归一到同一内部状态。组件自带 **light / dark 两套完整主题**（各 18 个颜色键 + 5 个尺寸键，dark 已补齐 `avg/chipProfit/chipLoss`），由 `src/workspace/theme.ts` 的 `applyWorkspaceTheme()` 把 23 个 `--sw-*` 变量写到 `<stock-workspace>` **根元素**；`WORKSPACE_CSS` 与两个 Shadow DOM 组件（`<depth-book>` / `<trade-tape>`）、`<detail-canvas>` 覆盖视图、全景盘口、竞价浮层、副图信息栏全部只引用组件自有的 `--sw-*`，shadow 后代靠 CSS 变量继承自动换肤。WebGL 画布走 `withPalette(instancePalette, renderFrame)` 帧级隔离（同页多实例不串色），与 DOM 变量双通道同源色板。`theme-change` 保留为**纯通知事件**（框架层 `onThemeChange` 可用），页面不再订阅它、不再写 `:root`；页面壳（标题/演示条/页脚/状态条）的样式与 `--page-*` 两套主题变量**也全部定义在组件代码 `src/workspace/shell-css.ts`**，由 `ensureStyles()` 注入并随 npm 包发布；`index.html` 不含任何 `<style>` 或变量定义，仅保留纯宿主结构与引导脚本。组件根上的 `data-theme` 通过 `:root:has(stock-workspace[data-theme="dark"])` 自动驱动页面壳换肤（`html[data-theme]` 作兼容 fallback）。`manifest.palette/upColor/downColor` 的死代码已清理，主题只由配置属性与内置预设驱动。

**全局标签声明与 JSX 薄封装**：唯一手写声明 `src/global.d.ts` 声明全局 `JSX.IntrinsicElements`（9 个自定义标签）与 `HTMLElementTagNameMap`，由构建脚本复制为 `dist/global.d.ts`，并在 `dist/index.d.ts` 顶部注入 `/// <reference path="./global.d.ts" />` 三斜线引用（不存在 `dist/src/`；组件类与数据契约声明由 tsc 自动生成）；`stock-chart/react` 导出 `bindStockChart(el, options)`，把 props 映射到公开 setter、注册 `on` 事件并返回 cleanup，**不依赖 react 运行时**，可用于 React ref / 任意框架：

```jsx
<stock-chart ref={(el) => bindStockChart(el, {
  mode: 'candle', theme: 'light',
  on: { 'crosshair-change': (e) => console.log(e.detail.index) },
})} />
```

**类型与发布**：源码已全面切换为 **TypeScript（strict，全部 `.ts` 实现模块 + `global.d.ts`，0 显式 any）**。`npm run build` 调用 `tsc -p tsconfig.json`，把 `src/**/*.ts` 编译为 `dist/**/*.js` 并**自动生成 `dist/**/*.d.ts`**（不再维护配套手写声明，仅保留唯一 `src/global.d.ts`）；`src/global.d.ts`（JSX / `HTMLElementTagNameMap`）由构建脚本复制进 `dist`，并在 `dist/index.d.ts` 顶部注入三斜线引用，保证消费者 import 时获得全局声明；最后对每个 JS 产物做 `node --check`。`main` / `module` / `types` / `exports` 全部指向构建产物，`files` 只含 `dist` + `README.md` + `LICENSE`。`devDependencies.typescript` 锁定 `5.6.3`（CI 可 `npm ci` 复现，不依赖全局 `tsc`）。`npm test` 运行  个真实行为/契约断言（/ 通过）；`pretest` / `precheck` / `predata` / `preserve` 会先构建，保证 Node 脚本与浏览器页面始终加载最新 `dist` 产物。`JSX.IntrinsicElements`、React 与 Vue 薄封装均已提供。

```html
<stock-workspace id="ws"></stock-workspace>
<script type="module">
  import { defineAll, loadDataset, parseWorkspaceConfig } from 'stock-chart';
  defineAll();
  const ws = document.getElementById('ws');
  ws.config = parseWorkspaceConfig(new URLSearchParams(location.search));  // 配置对象输入
  ws.data = await loadDataset('./src/data');                              // 结构化数据输入
  ws.addEventListener('chart-error', (e) => console.error(e.detail.message)); // 事件输出
</script>
```

`<stock-chart>` 方法（按职责分组）：
- 数据 / 模式：`setDataset(ds)` / `setMode('candle'|'intraday')` / `setPeriod(key)` / `getPeriod()` / `setChipMode('stat'|'histogram')` / `setViewport({start,end})`
- 开关：`setAuctionEnabled(on)` / `setChipsEnabled(on)`
- 副图：`setSubplotCount(n)` / `getSubplotConfig()` / `getSubplotLayout()` / `setSubplotIndicator(index, name)`
- 均线：`getMovingAverages()` / `setMovingAverages(list)` / `addMovingAverage(cfg)` / `removeMovingAverage(period)` / `updateMovingAverage(period, patch)`
- 状态 / 数据：`getState()`（只读快照：mode / period / crosshair / viewport / pano / 场景 / 单位）/ `getDataset()` / `setDetailData(data)` / `setDepthScenario(key)` / `setDepthUnit(unit)`
- 编程式交互：`setCrosshair(i)` / `setPointer(x,y)` / `setAuctionHover(i)` / `setClosingHover(i)`
- DOM 挂载：`attachDetailCard(card)` / `detachDetailCard(card, home)` / `attachCover(el)`；布局尺寸由 `getLayoutHints()` 交给 core，页面不再注入 `#pane-bars`
- 其他：`getComputeMode()`（当前恒为 `js`）/ `destroy()` / `getContext()` —— **返回只读门面 `ChartContextFacade | null`（`Object.freeze` + Proxy set/delete 陷阱，不暴露内部可变状态与方法），已标 `@deprecated`，示例页不再使用，不属于稳定对外契约**。

事件（全部经 `bubbles + composed` 冒泡）：`load-start` / `data-loaded` / `dataset-ready` / `chart-error` / `webglcontext-lost` / `viewport-change` / `layout-change` / `period-change` / `crosshair-change` / `chip-mode-change` / `compute-mode-change` / `subplot-config-change` / `ma-config-change` / `auction-toggle` / `chips-toggle` / `auction-hover` / `closing-hover` / `head-change`（头部信息结构化数据）/ `detail-data-change` / `depth-scenario-change` / `depth-unit-change`。
交互：滚轮缩放、拖拽平移、十字光标联动（明细表格会高亮对应分钟）。

> **组件化核验（2026-11-18）**：P0 目标已达成 —— 单 canvas / 单 WebGL2 context + scissor 多 pane、单一 `ChartContext` 真源、7 个 Custom Elements 标签、`ComputeEngine` 抽象（JS 实现 + WASM 占位）、`ChipDataset` 双模式、纯函数层（`gl/geometry`、`compute/indicators`、`core/bar-aggregator`）。**已收口（第 1、2 步）**：示例页不再写 `ctx.dataset` / 读 `chart.ctx` / 调内部 `setCrosshair` 等方法 —— 场景、盘口单位、L2 明细数据、编程式交互均由组件公开 API 承接并派发结构化事件；副图信息栏的容器、样式、指标计算与刷新整套搬进 `<stock-chart>` 内部（组件自带 `PANE_BARS_CSS`）；交易明细卡片与覆盖层改经 `attachDetailCard/attachCover` 挂载；core 的布局尺寸改由 `getLayoutHints()` 传入，不再 `querySelector` DOM。**第 3 步已拆注册副作用**：7 个 `src/elements/*.js` 不再 `customElements.define`，统一由 `src/index.ts` 的 `defineAll()` 显式注册；新增 `src/pure.ts` 纯函数子入口（Node 可直接 import）；`package.json` 补 `exports`（`.` / `./pure` / `./elements/*`）与 `files`。**第 3 步已完成**：`package.json` 移除 `private` 并补齐 `main` / `module` / `types` / `exports`（含 types 条件）/ `files` / `sideEffects:false` / `engines` / `typecheck` 脚本 / `devDependencies.typescript`；新增 `dist/src/index.d.ts`（数据契约 + 7 个 class + 事件映射 + `HTMLElementTagNameMap`）与 `dist/src/pure.d.ts`（26 个纯函数签名），`npm run typecheck` 与第三方 TS 消费校验均通过，`npm pack --dry-run` 确认声明文件入包。**第 4 步已补 theme 与 JSX 薄封装**：`setTheme()` / `theme` 属性 / `?theme=dark`、内置 light/dark 预设 + 自定义色板、`manifest.palette/upColor/downColor` 自动生效、CSS 变量贯通 WebGL 与 DOM；`JSX.IntrinsicElements` + `stock-chart/react` 零依赖 ref 绑定器。**重连幂等与类型契约已补齐**：`AbortController` 统一管理连接期全部监听，`disconnectedCallback()` 撤销监听并移除 canvas/overlay/`<style>`/`#pane-bars`（保留含页面节点的 sideSlot），`connectedCallback()` 复用侧栏、重建渲染节点，`theme` 属性变化也能反射到 `setTheme()`；`dist/src/index.d.ts` 补齐 `setSideExpanded`/`updateSide`、9 个事件、`TradeTape`/`DepthBook`/pane 方法，`getDataset()` 与 `getState().pano` 改为快照。**第 2 步多实例隔离已完成**：`withPalette()` 帧级色板作用域 + 实例 `ctx.palette`、`--sc-*` 变量下沉到 host（不再写 `:root`）、页面级事件改挂各自 `chart`、`trade-tape` 的 crosshair 监听改挂 `closest('stock-chart')`；两个 Shadow DOM 组件与竞价浮层的颜色快照改为 CSS 变量 / `color-mix`，深色主题因此完整覆盖头部控件、盘口、明细与信息栏。**残留硬编码已收口**：`SUBPLOT_INFO_H`、两处 `select{height:18px}`、`.pano-row{height:22px}` 与 `.split` margin 全部引用 `LAYOUT` / `--sc-row-h`；`defaultMA()` 与 `<ma-line>` 改按实例色板取色（页面不再写 `#F0A020` 等 hex），`price-pane` 的预调浅色改为 `softColor()` 按主题涨跌色与背景预混、`chip-pane` 位置线与竞价阶梯线改取 `PALETTE.*`，页面 CSS 的 61 处裸语义 hex 批量改为 `--up/--down/--text/--muted/--line/--panel/--sc-link` 与 `color-mix`（`var(...)` 内的兜底值保留）。**第三轮回归与类型契约已清掉**：`setTheme()` 末尾重算 `syncSideBars()`（避免切换主题把 4 条行打回基准 24px）并刷新 `MA_DEFAULT_KEYS` 记录的默认均线色；`showError()` 改用 `var(--sc-up)`；侧栏底部条 `hidden` 变化由 `MutationObserver` 自动触发重算，`syncSideBars()` 改用 `getClientRects()` 实测可见性，页面同时把 hidden 赋值提前，两种调用顺序都收敛。`dist/src/index.d.ts` 删除幽灵基类导出、`AuctionPane` 改回 `extends HTMLElement`、`overlayText()` 改对象数组、补齐 3 处事件 detail 与 `syncSideBars`/`refreshDefaultMAColors`/`theme` 声明。**第 3~6 步已完成**：发布收尾（`dist` 构建产物 + 元数据 + `files` 收窄 + `test`/`build`/`prepublishOnly` + 锁定 TypeScript 与 lock 文件）、WebGL context-restored 重建 program/VBO 并触发重绘、dataset 解绑（无 `dataset` 属性不 fetch，`loadDataset` 改 manifest 驱动，`setDataset` 支持部分分片注入并归一化）、`verify.mjs` 与 `npm test` 补真实行为/一致性断言。**仍待收口**：主入口 class 仍 `extends HTMLElement`（Node 侧只能用 `./pure`）、Vue 薄封装与 E2E/浏览器行为测试、中文文案与 A 股业务口径（交易时段、涨跌停比例）外置；`dataset` 属性仍绑死 `./src/data` 目录与 9 个 JSON 分片；中文文案与 A 股业务口径（交易时段、涨跌停比例）仍硬编码；组件间事件仍走 document 全局总线。Rust/WASM、Worker、列式 SoA、React/Vue 薄封装属 P1–P4，不计入当前可复用性判断（见下方「Rust / WASM 状态」）。（以上为 2026-11-18 当时状态，现均已完成）

## 布局与显示规则

**三列两行网格 = 主画布 Region 分区**（canvas 内像素分区、非 DOM 结构；Region 树由 `MainCanvasLayout.compute()` 计算，`Container.applyLayout()` 适配层应用）：

| 区域 | 位置 | 内容 |
|---|---|---|
| 集合竞价 | 左列 | **上段占满主图区高度**：灰底 + 黑色阶梯价格线（9:15–9:25 **每 9 秒 1 个撮合节点、共 69 点**，仅画阶梯线、不画节点圆点）+ 9:20 分界 + 09:30 竖线；**下段占副图区高度**：挂单量（未匹配量，红=买方堆积/绿=卖方堆积）**吸顶**——贴顶部基线向下画；成交量（匹配量，涨红/跌绿）**吸底**——贴底部基线向上画；中间留分隔空隙 |
| 主图 | 中列居上 | 分时图（价格线 + 均价线，价格轴以昨收上下对称）或 K 线（蜡烛 + MA5/MA20/MA60）；分时画到 `15:00` 收盘（含 14:58/14:59 价有量无与 15:00 统一撮合），15:01–15:30 盘后固定价段不画 |
| 尾盘竞价 | 中列右端（分时模式） | **14:57–15:00 收盘集合竞价**：上段灰底 + 黑色阶梯价格线（21 个 9 秒节点）、`14:57` 左分界 + 段内 `15:00` 刻度（`14:57` 由主图静态时间刻度标示）；下段挂单量吸顶 / 成交量吸底 + 纵轴刻度。**宽度按与开盘列相同的「每节点像素密度」换算**（`auctionW × 21/69 ≈ 46px`），采集点同为 9 秒/点，因此两段视觉比例一致。共用 `AuctionPoint` 契约与绘制函数，同一 `竞价` 开关控制 |
| 副图 | 中列居下 | **至少一个、可多个**：成交量 / 成交额 / MACD / KDJ / 量比，按 `height` 比例分配；分时模式右侧同样让给尾盘竞价段 |
| 筹码峰 | 右列 | **上段占满主图区高度**：150 档横向柱（与主图共享价格轴）；**下段占副图区高度**：DOM 统计面板（获利比例、平均成本、居中成本、90%/70% 成本区间与集中度），采用分区布局 —— 标题行加粗 + 右侧日期、获利比例红色大字 + 占比进度条、90%/70% 成本分布各成一组（区间 / 集中度两列右对齐 + 等宽数字）。**平均成本** = `Σ(价格档 × 筹码占比) / Σ占比`（`weightedAvgCost`，按 150 档直方图加权），与**居中成本**（`avgCost`，50% 分位中位数）是两个不同口径，面板分别展示；两者都逐日存于 `chips.stats`，随光标联动。**随 K 线光标按交易日联动**：`chipSnapshotAt()` 取该日的 `histograms` / `stats`（数据覆盖 120 日逐日快照），直方图按该日收盘价分色、标题与统计面板标注实际日期；**加权平均成本位置线**按同一价格轴绘制，与统计面板的「平均成本」同源联动；样式取中性深灰 `#5B6472` 细虚线（13px 步长），左端贴筹码柱起点 `r.x+4`、右端延伸到筹码峰画布边沿 `r.x+r.w`（不越出 rect，也不留右侧空白）。**直方图模式图上不放任何标签**（不再有「筹码峰 · 150 档 · 日期」标题条与「均成本」浮标），日期与数值统一由右侧 DOM 统计面板承载；hover 到窗口外更早的 K 线时回退到窗口内最近一日并标注该日期 |
| 十档盘口 | 右列（分时模式） | DOM 侧栏占满右列全高 |

- **操作区分组**：页面顶部「数据演示」条只放切换示例数据的控件（`盘口场景`、`盘口单位`），明确标注非真实行情功能；图表功能条集成在图表卡片内部顶部（与绘图区同一张卡片、共用边框圆角）。**功能按图分工、各自管理**：`分时` / `K线` 模式切换与 `副图数量` 两种模式共用；**分时专属** `多日` 分段控件与 `竞价` 开关（开盘+尾盘），**K 线专属** `周期` / `筹码峰` / `均线设置`（含均线面板），各自成组，切到相应图才整组展示，**不再把不适用的控件置灰**。`syncToggles()` 用 `hidden` 切换两组容器。**默认展示分时图**（`<stock-chart mode="intraday">`），`?mode=candle` 可切回 K 线。
- **显示规则**：集合竞价只在主图为分时图时出现；筹码峰只在主图为 K 线图时出现；十档盘口只在分时模式出现。竞价与筹码峰都**支持开启/关闭**（工具栏按钮，或 `setAuctionEnabled()` / `setChipsEnabled()`，或 `<stock-chart auction="off" chips="off">`）。关闭后对应列宽度归零，主图区自动扩展。
- **高度分配**：示例页画布 600px，主图占 50%（`mainH = height * 0.5`），副图区 50%；每个副图上方先扣 18px 信息栏，其余为绘图区，三个副图等分权重 `height="12"`（3 个副图时每个绘图区约 82px）。
- **副图数量**：`setSubplotCount(n)` 或工具栏「副图数量」；隐藏全部时强制保留第一个，保证至少一个。
- 竞价列与筹码峰上段都与主图共用 `ChartContext.priceScale`（`render()` 强制 price-pane 先计算），因此 9:25 撮合价与 9:30 分时价在同一价格高度衔接。
- 十档盘口 / 筹码统计是 DOM 侧栏，由 `updateSide(sideRect)` 定位并按 `content` 切换内容，不参与 WebGL 绘制。盘口**表头分两层**：主行是「盘口」标题 + `10档 ▾` / `量 ▾` 中性分段控件 + 右对齐「全景盘口 →」入口；下方列头行按与数据行相同的 `40px 1fr 1fr 1fr` 网格列出 `档位 / 价格 / 挂单量(额) / 笔数`，数值列右对齐，每行只显示纯数字、不再重复单位后缀。控件、列头、量能底色与行分隔线统一走 `--sw-*` 主题变量（量能底色用 `color-mix` 按主题涨跌色混合），浅色/深色都保持低饱和。**行高单一真源**：`src/types.ts` 导出 `LAYOUT = { rowH:18, barH:24, headH:24, titleH:24, splitH:5 }`（px；`headH/titleH` 为 `barH` 别名），盘口 5/10 档 / compact 数据行、盘口列头与标题行、交易明细虚拟滚动行与列头、页面「交易明细」标题行、多组逐笔覆盖视图的 `DETAIL_ROW_H` 全部引用它；组件通过 `--sw-row-h/--sw-head-h/--sw-title-h` 把数值下发给页面级 CSS。**盘口高度完全按内容自适应且 `overflow:hidden`**（无 `max-height` / `auto` 滚动），十档 20 行在窄、矮窗口也完整展示；展开态盘口固定为 `titleH + headH + 2×rowH + splitH = 89px`（卖1/买1 精确容纳），明细占满剩余，既无滚动也无异常留白。**4 条标题/表头行统一**：盘口主行、盘口列头、交易明细标题、交易明细列头全部用同一个 `--sw-bar-h`（基准 `LAYOUT.barH = 24`，原 28+20 两组各均分为 24+24，总高不变）。`stock-chart.syncSideBars()` 按侧栏实际高度统一分配：`R = H - (4×barH + 2×levels×rowH + splitH + 卡片边框 + 底部条)`，`rows = floor(R/rowH)` 给明细整数行，`rem = R - rows×rowH` **均分给这 4 条行**（`each = floor(rem/4)`），**除不尽的 `left` 全部给买1/卖1 之间的间隙**（`--sw-split-h = splitH + left`）。因此 4 条行等高、间隙吸收零头、明细视口恰好 `M×rowH`，既无半行也无底部留白；`trade-tape` 的 `.view` 直接用 `calc(100% - var(--sw-bar-h))`，不再由 JS 逐次算高度。展开态把「查看逐笔明细」底部条的固定 32px 计入 `R`。`verify.mjs` 有对应契约断言。
- **筹码峰背景**：筹码峰左右没有坐标刻度（价格刻度在主图右坐标栏），因此不使用 `paneBg()`（它会在两侧画浅灰坐标栏、网格只画中间，导致右侧突兀灰带且与下方统计区底色断裂）。改为纯白底 + 贯穿全宽的 5 行网格 + 左边界线，与下方白底统计面板连成一片。
- **光标数值**：鼠标划过图表时，图表卡片头部第二行显示光标处的时间与数值 —— **标签统一用简写**：K 线 `开/高/低/日量比/换/量/额`（收盘价与涨跌幅由第一行强调报价承担，明细不再重复；日量比=`VOL_RATIO` 对当前周期 K 线取前 5 根均量，换手按成交量 ÷ `floatShares`），分时 `高/低/均/量/额/换`（高/低取当日日 K 的 `high/low`，为全天最高最低、不随光标变化；均=均价，量=成交量，额=成交额，换=当日累计成交量 ÷ `floatShares`）；**第一行品牌区旁有强调报价**（当前价 20px 大字 + 涨跌额 + 涨跌幅，涨红跌绿），随光标实时联动；**每个副图**左上角同步显示该指标在光标处的值（VOL / AMOUNT / MACD 的 DIF·DEA·柱 / KDJ 的 K·D·J / 量比）。主图画竖线 + 价格水平虚线，各副图画竖线。`?crosshair=N` 可固定光标位置便于验证与分享。
- **竞价区 hover**：鼠标按 x 分三段互斥 —— 开盘竞价列用 `auctionHover`、尾盘竞价段用 `closingHover`、其余用主图 `crosshair`。三者都画竖线 + 价格水平虚线（交点不画圆点）、时间轴高亮当前时间；浮层显示 **虚拟撮合价 / 涨跌幅（开盘较昨收、尾盘较 14:57）/ 匹配量 / 未匹配量 / 挂单方向 / 可撤单或不可撤单时段**，图表卡片头部第二行同步显示时间与数值。**浮层为固定 232px 分区卡片**（`segmentOverlay()`）：标题行含名称/时间/可撤单状态胶囊，主价格区突出虚拟撮合价与涨跌色涨跌幅，指标区两列右对齐并用色点标注挂单方向（不再写「（红）」），固定宽度 + 等宽数字避免 hover 时跳动。分别派发 `auction-hover` / `closing-hover` 事件。
- **刻度**：两段竞价量区「成交量（吸底）」都在纵轴显示 `0 / 50% / 100%` 三档刻度（单位「手」）并画横向刻度线；分时图 **0 轴**（昨收）画明显虚线，右侧标注 `0轴 0.00% 昨收价`。
- **主副图分界与半小时网格**：`ChartContext.render()` 在 `y = mainH` 画一条贯穿全画布的分界线（**1px `PALETTE.grid` #ECEEF1**，与副图信息栏的 inset 分隔线完全同款；最后绘制，不被 Region 背景覆盖；竞价量区不再重复画上边沿以免叠加变粗，因此竞价段与分时段的时间轴下沿线统一）；分时模式 `halfHourMarks()` 给出 `09:30 / 10:00 / 10:30 / 11:00 / 11:30 / 13:00 / 13:30 / 14:00 / 14:30` 的 x，主图与所有副图共用同一组 x 画竖网格、上下对齐，主图底部标注时间（`11:30` 与 `13:00` 在分钟数据里紧邻，合并为 `11:30/13:00` 午休标注避免重叠）。**时间轴底带**：分时模式在 `[mainH-18, mainH]` 画一条贯穿竞价列 + 连续竞价 + 尾盘段的浅灰带（`#FAFBFC` + 上细线），主图与竞价阶梯线的价格轴 `bottom` 同步上移到 `mainH-26`，数据不进时间轴区域；两段时间刻度的底色因此完全一致（K 线模式无时间轴、绘图区不变）。
**时间轴统一规划**：竞价列 `9:15 / 9:20`、连续竞价半小时刻度、收盘 `15:00` 全部落在同一基线 `y = mainH - 16`；去掉竞价列 `9:25`（与 `9:30` 相邻会叠加）与尾盘段独立的 `15:00`（与右侧百分比刻度挤压），`9:30` 左对齐贴绘图区起点、`11:30/13:00` 长文本居中、`15:00` 右对齐贴绘图区右端，任意两个标签不重叠。K 线模式不画半小时竖线。竞价列内的 9:20 可撤单分界、竞价区右边界、尾盘段左边界与这些半小时竖网格统一为「宽度 1 + `PALETTE.grid`」（区域区分由灰底承担），避免颜色深浅不一看起来像粗细不同。
- 可用 `?mode=candle|intraday`（默认 `intraday`）、`?auction=off`、`?chips=off`、`?crosshair=N`、`?auction-hover=0..68`、`?closing-hover=0..20` 直接打开指定模式 / 开关 / 光标位置，便于分享与验证。

### 纵坐标轴刻度（专用留白栏）

为彻底避免刻度遮挡图表内容，中列每个绘图区（Region）左右各预留 `AXIS_GUTTER_L/R = 54px` 的**专用坐标栏**（浅灰、无网格、无数据）：

- `ChartContext.plotRect()` / `plotWidth()` 给出中间绘图区（分时再扣尾盘竞价段），K 线 / 分时线 / 均线 / 量柱 / 网格 / 十字线**只画在这里**；
- **分时模式的左坐标栏放在画布最左侧**（`x = 0..54`，由 `render()` 统一绘制），开盘竞价列整体右移 54px，中列 `leftInset() = 0` 不再内嵌左留白；主图与所有副图的左刻度都对齐到这条全局栏（`axisScaleText({ leftX: 6 })`），不会夹在竞价列与分时图中间。K 线模式仍是 Region 内嵌左栏；关闭竞价时全局左栏依然保留。
- `paneBg()` 只在绘图区画网格，左右坐标栏保持纯浅灰；坐标留白区不触发 crosshair；
- `axisScaleText()` 把刻度文字固定在坐标栏内，不再压在任何数据上；股票基本信息（两行）由 `PricePane.overlayText()` 通过 `head-change` 事件实时同步到图表卡片头部，主图不再绘制；副图标签仍从绘图区左边缘开始；
- 开盘竞价列右侧留 42px 量区坐标栏（数字刻度移入其中）；尾盘竞价段太窄，不显示标题与数字刻度。

刻度档位：主图 `count=5` → 6 档、副图 `count=3` → 4 档，与 `paneBg` 的网格线对齐。

| 区域 | 左侧 | 右侧 |
|---|---|---|
| 分时主图 | 价格 | 百分比（涨红跌绿）+ 中间 `0.00%` 昨收轴；左下角让给 `09:30` 时间刻度 |
| K 线主图 | 价格 | 价格 |
| 每个副图 | 数值 | 数值 |

副图刻度参考终端排版：`pickUnit()` 按纵轴上限**尽量选大单位**（千 / 万 / 亿），单位字单独沉在左右坐标栏最底部；刻度数字只显示缩放后的**纯数值**，并按长度动态调整小数位（整数 ≥4 位用 0 位、≥3 位用 1 位，其余 2 位 —— 如 `1062 / 708 / 354` 与 `40.60 / 30.45`），避免数值过长。`KDJ` 取整，无单位指标照常显示数值；标题行与 hover 量值用同一单位与小数位（如 `MA5 427万`）。

**排版**：左右刻度都贴着绘图区一侧对齐（左栏右对齐 `translateX(-100%)`、右栏左对齐），`white-space:nowrap` 不换行；字体统一 11px，**沉底单位与刻度数字完全同款**（同字号、同灰色、不加粗），只靠「沉底位置」区分，避免深色粗体在浅灰坐标栏里显得突兀。分时模式右侧刻度落在 `plotWidth()` 内，不侵入尾盘竞价段。

**分时成交量共用刻度**：分时第一个副图固定为 `VOL`（`setMode()` 强制、组件 API 对 index 0 锁定、工具栏下拉禁用，切回 K 线时恢复原配置）；开盘竞价列与尾盘竞价段的量区只占这第一个副图的高度，其下对应副图 2/3 的空间留白。`ChartContext.volumeScaleHi()` 取「分时可见分钟成交量」与「开盘竞价 9:25 量」的最大值作为共享上限，竞价量柱由「手」换算为「股」后按同一上限绘制，因此 `9:25` 竞价柱与 `09:30` 分时柱等高；竞价列不再单独标 `150手/75手/0`，直接共用最左侧全局坐标栏里第一个副图的刻度。尾盘 `15:00` 一次性撮合量级远大于分钟量，按本段相对量绘制、不纳入共享上限。

### 交易明细（分时右列 · 两级展开 · 时分秒）

- **时间列**：逐笔 `time` 为 `HH:MM:SS`，盘后个别 `HH:MM` 自动补 `:00`；时间列宽 62px 保证秒完整显示，与十字光标的联动仍按前 5 位 `HH:MM` 匹配。
- **默认侧栏**：图表右列 `sideSlot` flex 列，十档盘口按内容自适应（标题 + 列头 sticky）、明细占满剩余；标题右侧只有浅灰提示「点击展开」。侧栏小列表使用 `<trade-tape order="desc">` **按时间倒序（最新在前）**：`setData()` 保留 `_rawRows` 原始时间序，仅在 `order="desc"` 时反转显示数组，`trend` 等派生字段随行一起反转、涨跌口径不变；覆盖视图走 `setWindow(rows)` 仍保持正序时间线，不受影响。
- **一级展开（点击明细区域）**：`chart.setSideExpanded(true)` 让十档 `setCompact(true)` 只保留卖1 / 买1（标题变 `盘口 · 1档`），十档按自然高度收缩，明细占满剩余高度；底部出现「查看逐笔明细 →」文字链接触发点（与「全景盘口 →」同款弱化样式），提示变「点击收起」，再点区域收起。
- **二级（点击底部触发点）**：**不使用弹窗** —— 在 `stock-chart` 内铺一层 `position:absolute;inset:0` 的 `.detail-cover`（z-index 10）占满整个图表区；顶部栏显示总条数、当前时间窗口与「返回图表」。
- **连续时间线分栏（非同步滚动）**：按宽度算栏数（每栏约 270px、最多 6 栏），每栏可见行数 `L = floor(栏高/LAYOUT.rowH)`；全局窗口起点 `from` 由**唯一滚动条**驱动，栏 g 显示 `allTrades[from+g*L, from+(g+1)*L)` —— 前一栏末尾紧接后一栏开头，中间栏数据始终连贯，滚动只推动第一栏开头与最后栏结尾。`trade-tape.setWindow(rows)` 关闭自身滚动条、只替换数据重绘；组标题显示该栏当前时间范围。滚动条范围 `maxFrom = total - N*L`（滚动条视觉隐藏，仅用滚轮/触摸板推动时间线），`ResizeObserver` 在栏数或 `L` 变化时重算并保留 `from`。`?tape-scroll=N` 可直接定位到指定像素对应的时间窗口。K 线模式或点击「返回图表」关闭覆盖层，回到一级展开态。
- **K 线模式**：交易明细完全不展示，卡片移回 `hidden` 寄主并复位十档展开状态；切换由 `placeTape(mode)` 在 `syncToggles()` 完成（移动同一个 DOM 节点）。
- 表格四列 **时间 / 价格 / 成交量 / 方向**（紧凑列宽 `62px 1fr 1fr 30px`、11px 字号）；`ResizeObserver` 按宿主尺寸重建虚拟滚动视口并保留滚动位置。`?tape-side=1` 直接进入一级展开，`?tape-zoom=1` 直接打开多组逐笔视图（均仅分时模式生效）。
- **逐笔涨跌着色**：`bindDataset()` 以相邻两笔成交价比较（首行对 `preClose`，容差 `1e-6`）算出 `trend`（涨 1 / 跌 -1 / 平 0），整行时间、价格、成交量文字与方向标签按 A 股习惯**涨红跌绿**、平盘中性灰着色，价格列加粗；隔行极淡底与十字光标选中高亮保留。
- **侧栏视觉统一**：`sideSlot` 用 1px `#E3E6EB` 左边界 + 轻微阴影与图表分区；十档与明细标题条统一 `#F7F8FA` 底 + 深色细线，表头白底细线；明细行去掉逐行硬边框，改隔行极淡底（`#FAFBFC`）+ hover 高亮，方向 B/S/N 用浅红 / 浅绿 / 浅灰圆角标签；底部「查看逐笔明细」做成圆角按钮。1 档收缩态用细分隔线代替整行「买卖分界」文字，十档固定 66px。
- **全部挂单（Level-2）**：由覆盖层顶部「逐笔明细 / 全部挂单 / 全景盘口」切换进入（十档盘口标题条右侧的入口已改为「全景盘口 ›」），与逐笔明细共用连续时间线多栏视图。挂单模式为 5 列 `时间 / 委托价 / 数量 / 剩余 / 类型`（`trade-tape.setViewConfig()` 可配列模板与额外列），标签 `B / S / BF / SF / BC / SC`（买 / 卖 / 买成交 / 卖成交 / 买撤 / 卖撤），成交标签加细边框区分，撤单按方向红系/绿系着色。`?tape-zoom=1&tape-set=orders` 可直接打开挂单视图。数据契约见 `manifest.json → files.orders`，生成脚本 `scripts/build-order-book.mjs`。
- **委托生命周期（真实口径）**：一张委托 `NEW` 入簿后，`FILL` 按成交量扣减剩余在挂量，`CANCEL` 撤的是**当时的剩余量**而非原委托量（例如委托 2000 手 → 成交 1200 手 → 撤单 800 手）。事件带 `origOrdId / origVolume / remainVolume / tradeId`，`volume` 语义随事件变化；合并分笔 `trades` 新增 `ordIds`（该分钟内参与成交的委托号）形成可追溯关联。委托簿回放按剩余量聚合，`verify.mjs` 校验 `NEW − ΣFILL − ΣCANCEL = 剩余` 守恒。
- **全景盘口（与「全部挂单」平行的第三个视角）**：真实 Level-2 里全景盘口不是独立数据，而是行情商用**逐笔委托消息重建完整委托簿（order book）**后按价格聚合的当前状态；本例严格由「全部挂单」事件流回放得到（撤单按 `cancelOf` 出簿、被市价穿越才成交离场，**未撤单的远档会一直留存**），因此买单覆盖现价 → 跌停 1269.24、卖单覆盖现价 → 涨停 1551.30，并含涨跌停边界埋伏单。视图分左右两块（左买单降序红系 / 右卖单升序绿系），每块 `档位 / 委托价 / 挂单量 / 笔数`，带挂单量占比色条、前十档加粗、边界档高亮、中间价浮标与价格区间摘要，档位多时各自滚动（滚动条隐藏）。数据取自 `ChartDataset.depthFull`（L1 运行时派生：由委托流回放聚合，不落盘；`manifest.files` 无此键），前十档与十档快照闭合。`?tape-zoom=1&tape-set=panorama` 可直接打开，十档盘口标题条右侧的「全景盘口 ›」入口也直接跳转到本视图；「全部挂单」时间线视图保持原样。
- **全景盘口实时统计**：两侧统计条不写死在数据里，而是渲染时按当前 `bids/asks` 实时累加 —— 卖单「拉至涨停」与买单「砸至跌停」分别给出 `Σvolume` 成交量、`Σ(price×volume)` 消耗金额、`ΣorderCount` 委托笔数及到涨跌停的涨跌幅。现价改为独立居中条（`pano-mid`），顶部栏统计也居中，不再有浮标遮挡内容。
- **盘口量 / 金额切换**：页面顶部「数据演示」条的「盘口单位」下拉、十档盘口标题条的单位按钮、`?depth-unit=amount` 三处共用全局 `depthUnit` 状态，十档盘口与全景盘口同步切换第 3 列显示口径。金额按 `委托价 × 挂单量` 实时计算，表头在「挂单量 / 挂单额」间切换，量柱也按当前口径归一化；全景盘口顶部统计标注当前显示口径。**两种口径都按数值大小自适应换算 `万 / 亿` 短格式**（小数位随量级收敛，避免大数值撑爆窄列）：量为 `股 / 万股 / 亿股`、金额为 `元 / 万元 / 亿元`，`hover` 单元格可看精确股数与元值，表头 `title` 标明当前单位口径；统计条仍给出完整单位的汇总值。分时主图右侧量柱仍按挂单量绘制。
- **分时主图右侧挂单量柱**：`price-pane` 在分时模式读取 `dataset.depthFull`，把各价位挂单量按主图 `priceScale` 的 y 轴分 64 个桶聚合，从绘图区右边缘向左画细横柱（买浅红 `#F3CFCF` / 卖浅绿 `#CFEBDD`，渲染器未启用 alpha 混合故用预调浅色，`sqrt` 归一化让小档位也可见），与价格刻度天然对齐、只占右侧约 20% 宽度且画在曲线之下；仅分时模式显示。
- **五档 / 十档与涨跌停场景**：`depth-book` 支持 `levels` 属性（`5` / `10`），标题条的档位标签可点击切换，五档时行高自动加大以均衡留白；缺档渲染为淡灰 `—` 占位。工具栏「盘口场景」下拉（或 `?depth-scenario=limitUp|limitDown`）可在普通 / 涨停 / 跌停间切换：涨停时卖盘区显示「涨停 xxxx · 无卖盘」提示条、买1 封单行高亮，跌停反之；切换会同步十档盘口、全景盘口与分时主图右侧量柱三处数据。`?depth-levels=5` 可直接进入五档。

### 每个副图上方的信息栏与切换下拉

参考终端：**每个副图上方预留 18px 独立信息栏**（`MainCanvasLayout.compute()` 划出的副图 Region 整体下移 18px 让出信息栏），栏内左侧是切换指标的下拉框（**承担指标名，右侧不再重复**），右侧只显示参数与数值（如 `MA5 323.68万 MA10 473.65万 量 417.80万`、`(12,26,9) MACD -2.019 DIFF 35.460 DEA 36.470`）。信息栏用浅灰底 `#FAFBFC` 与白底绘图区分层，下拉去掉浏览器默认蓝色焦点框、禁用项淡灰显示、间距与基线统一。**画布内不再渲染这些文本**，`indicator-pane.overlayText()` 只返回左右坐标刻度；下拉与数值是常驻 DOM（`#pane-bars`），不随每帧重绘打断交互，仅在 `layout-change` / `subplot-config-change` 时重建、在 `crosshair-change` / `viewport-change` 时只更新数值。

- 组件 API：`getSubplotLayout()` 返回 `[{ x, y, w, h, index, indicator }]`（信息栏位置）；`getSubplotConfig()` 返回 `[{ index, indicator, height, hidden }]`；`setSubplotIndicator(index, name)` 单独切换；`setSubplotCount(n)` 调整数量。配置变化派发 `subplot-config-change`，布局变化派发 `layout-change`。
- `SUBPLOT_INDICATORS` 由 `stock-chart.js` 导出供 UI 复用，非法指标名忽略；**第一个副图恒为成交量**（K 线 / 分时都锁定，`setSubplotIndicator(0, 非VOL)` 被忽略，`?panes=` 也改不动），其下拉禁用。分时模式下它同时与竞价列共用成交量刻度。
- `?panes=KDJ,VOL,MACD` 可一次性配置所有副图（数量随列表长度，最多 3 个），便于验证与分享。
- 竞价列 / 尾盘段的下半部与第一个副图的**整个槽位**等高（`y = mainH`，高度 = 18px 信息栏 + 绘图区），铺灰底并画出上下边沿，与副图上下边沿严格对齐；顶部 18px（对应信息栏）留白不画量柱，量柱与网格只在绘图区高度内绘制，继续共用成交量刻度；第二个及之后的副图高度处仍留白。**零值基线**：竞价量区 `botBase` 与副图柱底统一为 `volRect 底 - 8`（副图 `bottom = 副图 rect 底 - 8`，两者 rect 底相同），并在副图 `bottom` 处画一条 0 值基线，底端对齐可见。

### 标题样式统一

除副图信息栏外，全页标题统一为与信息栏一致的**浅灰轻量条**（`#FAFBFC` 底 + `1px #ECEEF1` 分隔线、11px 灰色细体、不加粗），指标名只出现一次、不在正文重复：

- **图表卡片头部**（DOM）：两行左右分布、视觉平衡。**第一行左侧是强调的股票标识**（`manifest.name` 加粗 16px + `symbol` 12px）+ **强调报价**（当前价 / 涨跌额 / 涨跌幅，固定宽度槽位 + 等宽数字、涨红跌绿，随光标联动），右侧是图表功能控件（无「图表功能」文字）；**第二行左侧**为模式 · 日期时间 · **带均线颜色的 MA 实时值**（`MA5/MA20/MA60`，hover 读光标处/无光标取最后一根，标签与数值都用该均线的 `color`，数值固定 52px 槽位），**右侧**为**四色涨跌停图例**（仅日 K，已从主图左上移到此处，与指标行竖线分隔）+ 固定槽位指标，两行间有细分隔线。**日期时间只出现一次**且占固定 104px 槽位（等宽数字、溢出省略并带 `title`），不会推动后面的 MA 参数；指标拆成固定槽位且标签简写（分时 `价/均/量比/量/额/换`、K 线 `开/高/低/量比/换/量/额`、竞价 `虚拟撮合价/匹配量/未匹配量`），数值 `width:58px` 右对齐 + `tabular-nums` 等宽数字；MA 区、图例、指标区间距收紧，保证 K 线七项与四色图例同排时仍有呼吸空间。所有结构仅在标签序列变化时重建、同一场景只更新数值，避免 hover 时整行位移。`head-change` 事件派发 `name/symbol/modeLabel/datetime/maValues/legend/metrics/note/active` 结构化字段；均线设置面板相对控件行展开。
- **图内**（canvas overlay）：竞价列「集合竞价」通过 `bg: true` 的 span 渲染浅灰条；筹码峰直方图区不再放标题条与数值浮标（信息都在右侧 DOM 统计面板）；坐标刻度仍是纯文字。
- **DOM 侧栏**：十档盘口标题与「买卖分界」条、筹码统计 head、交易明细列标题与说明条、信息卡片 `h2` 全部同款。
- 文字保持在各自原区域，**不改变图表布局与高度分配**。
- 副图信息栏的下拉**无边框**：`appearance:none` + `18px` 高 / `16px` 行盒（`line-height:16px`、垂直 padding 归零）精确居中，渐变自绘箭头，仅 hover / focus 给淡底反馈，禁用态用浅灰块区分。信息栏的分隔线改用 `box-shadow:inset 0 1px 0`（不占高度），避免 `overflow:hidden` 把 18px 下拉裁掉一条边。整行（下拉与数值文本）统一 16px 行高。

### K 线多周期

工具栏「周期」下拉与 `?period=` 支持 **11 个周期**，按分钟→日→周月年排序：`1 分钟 / 5 分钟 / 15 分钟 / 30 分钟 / 60 分钟 / 120 分钟 / 日 K / 周 K / 月 K / 季 K / 年 K`（键 `1m/5m/15m/30m/60m/120m/1d/1w/1M/1Q/1Y`，分时模式禁用）。`DEFAULT_PERIOD = '1d'`，组件 `ChartContext.period` 与页面下拉都**显式默认日 K**（列表首项是 1 分钟，不能依赖浏览器默认选中第一项）；未知周期由 `periodMeta()` 回退到日 K。分钟周期按上午 9:30–11:30 / 下午 13:00–15:00 两段独立分桶，实测根数 `1m 238 / 5m 48 / 15m 16 / 30m 8 / 60m 4 / 120m 2`，日/周/月/季/年 `935/198/47/16/4`。

- 聚合器 `src/core/bar-aggregator.ts`：日 K 按 ISO 周 / 月 / 季 / 年分组，OHLC 取组内首开、末收、最高、最低，量额与换手率求和，涨跌幅/振幅按首根 `preClose` 重算；分钟级把当日分时点按序号每 5/30/60/120 个聚合成一根（open/close 取首末价、high/low 取区间极值、量额求和）。输出与 `bars_1d.json` 同字段，额外带 `label` 供时间轴与明细显示。
- `ChartContext.period` + `getBars()`（按周期缓存）是 K 线数据的单一入口：`getSeries()`、MA / MACD / KDJ / 量比 / 成交量额指标与副图信息栏数值全部走它；切换周期会清空光标、按 `min(120, n)` 重置视口，少量 K 线时蜡烛/量柱宽度上限 24px。
- 两种模式统一使用底部 18px 时间轴带：K 线按可见区间等分显示 6 个当前周期标签，分时显示半小时刻度；主图价格轴让出同样高度。
- **指标参数**：MA 仍按当前周期根数自适应（`adaptiveMAPeriods`，避免短周期全为 null）；**MACD 固定为通达信默认 `(12,26,9)`**，可通过 `chart.setMACDParams()` / `macd` 属性 / `?macd=` 配置，短周期预热不足时按软件语义留空（信息栏显示 `—`）。主图标题、hover 明细、副图信息栏同步显示实际参数。
- **涨跌停样式只属于日 K**：`limitState`（涨停 / 跌停 / 涨停炸板 / 跌停炸板）是日线级别状态，聚合到周 / 月 / 季 / 年或分钟周期时不继承（`mergeBars` 输出空值），主图四色图例只在 `period === '1d'` 显示；其他周期蜡烛一律按普通红涨绿跌渲染、不加粗，hover 明细也不带状态标签。
- **数据边界**：示例只含 935 根日 K + 当日 267 个分时点，分钟级周期仅有当日约 48 / 8 / 4 / 2 根，历史深度有限；周 / 月 / 季 / 年分别约 187 / 45 / 15 / 4 根。

### 多日分时

- 数据来源：`ChartDataset.intradayMulti` 由 `derive-dataset.ts` 经 `src/algorithms/intraday-multi.ts` **运行时派生、不落盘**（扁平序列、每点带 `tradeDate`，共 1210 点 = 5 个交易日 × 242 点；末日取真实分时并截到 15:00，前 4 日按当日日 K 的 OHLC 以固定种子确定性拟真生成）。`manifest.tradeDates` / `preCloseByDate` 提供各日昨收。单日 `files.intraday`（267 点）保持不变。
- 组件 API：`chart.setIntradayDays(1..5)` / `getIntradayDays()`、HTML 属性 `intraday-days="3"`、事件 `intraday-days-change`。**界面入口**是图表工具栏「多日」后面的一组 tab 式分段按钮 `1 日 / 2 日 / 3 日 / 4 日 / 5 日`（点击即时切换、当前天数高亮），比下拉更直观；也支持 `?intraday-days=3`。默认 1 日，主图标题在多日时显示「多日分时 · N 日」。
- 渲染：`getSeries()` 逐点过滤盘后点（不能用 `findIndex` 截断，否则第一天盘后点会丢掉后续交易日）；`halfHourMarks()` 按 `tradeDate` 分日生成刻度并标记 `dayStart`，多日时时间轴只标日期（MM/DD）、画日界竖线，价格线与均价线在日界处**断开**，不画跨日垂直连线。价格轴与涨跌幅统一以**首日昨收**为基准；头部的日期与「高/低」按光标所在交易日取值。
- **多日场景隐藏竞价**：`ChartContext.isMultiDay` 为真时清空 `openAuction` / `closeAuction`，`MainCanvasLayout.compute()` 不再分配竞价列（`auctionOn = ... && !isMultiDay`），`closingW = 0` 让主图铺满；几何、hover、浮层因 rect 为 `null` 自动跳过。页面上竞价开关**不直接隐藏**，而是置为禁用并显示「多日不展示竞价」，让用户知道竞价为何消失；切回 1 日完整恢复。
- 分时量比曲线按 `tradeDate` 在日界处把累计成交量归零，每个交易日各自从 09:30 起算。

### 十字光标坐标轴定位（以鼠标为中心）

`mousemove` 同时记录 `crosshair`（吸附到数据索引）与 `pointer = {x, y}`（精确像素位置）。鼠标划过时：

- **水平十字虚线画在 `pointer.y`**（不再吸附到数据点价格），竖线仍吸附数据索引；鼠标所在的副图也画同一条水平虚线。
- **主图**：左坐标栏显示鼠标 y 反算的价格（`PricePane.axisValueAt()`，按 `priceScale` 与 `makeScale` 的 pad 反算），分时额外在右坐标栏显示涨跌幅（红涨绿跌）；标签垂直居中于鼠标高度，深色高亮块覆盖静态刻度。
- **副图**：鼠标所在副图的左坐标栏显示该指标在鼠标 y 处的值（`IndicatorPane.axisValueAt()`，按 `axis {lo,hi,top,bottom,pad}` 反算，复用刻度的缩放单位）；不在鼠标所在绘图区（Region）时不显示 y 标签，避免 clamp 到轴底反算出超范围数值。
- **时间轴**：底部标签水平位置跟随 `pointer.x`，内容取 `crosshair` 对应的时间（分时 `HH:MM`）或日期（K 线 `YYYY-MM-DD`）。
- 鼠标离开时 `pointer` 与 `crosshair` 一起清空。`?pointer=X,Y` 可固定鼠标像素位置便于验证/分享（与 `?crosshair=N` 搭配）。

### K 线均线配置（可添加 / 设置）

均线不再硬编码为 MA5 / MA20，改由 `ChartContext.maConfig` 单一真源驱动，最多 8 条，每条 `{ period, color }`。

**声明式**：在 `<price-pane>` 内放 `<ma-line>` 配置节点（不产生可见 DOM），组件启动时读取：

```html
<price-pane height="50">
  <ma-line period="5" color="#F0A020"></ma-line>
  <ma-line period="20" color="#4A90D9"></ma-line>
  <ma-line period="60" color="#8D6E63"></ma-line>
  <ma-line period="60" color="#8D6E63"></ma-line>
</price-pane>
```

**运行时 API**（`<stock-chart>` 实例上）：`getMovingAverages()` / `setMovingAverages(list)` / `addMovingAverage(cfg)` / `removeMovingAverage(period)` / `updateMovingAverage(period, patch)`；配置变化时派发 `ma-config-change` 事件（`detail.list`）。

**工具栏**：「均线设置」面板支持增删、改周期（数字输入）、改颜色（取色器）；`?ma=5,10,60` 可直接覆盖配置、`?ma-panel=1` 直接展开面板，便于验证与分享。

- `period` 规整为正整数、周期重复自动顺延，颜色非法回退到默认橙；价格轴范围会纳入所有可见均线值，避免长周期均线被裁掉；K 线 hover 明细追加前 4 条均线值。
- **量额副图量均线**：K 线模式的 `VOL` / `AMOUNT` 副图额外叠加 **MA5（橙）/ MA10（蓝）**，对 `volume` / `amount` 序列计算（`computeIndicator('MA', bars, { n, field })`，`ma()` 现支持任意字段），y 轴范围纳入均线值；无光标时标签显示 `MA5/MA10`，hover 时显示两条均线的当前值。分时模式使用分钟增量口径，不画日线量均线。

### K 线涨跌停 / 炸板四色区分

`Bar.limitState` 标注四种特殊状态，蜡烛按状态着色（不适用普通红涨绿跌），并略微加宽以便识别：

| 状态 | 颜色 | 判定（按代码/名称识别比例，本例沪市主板 10%；涨跌停价四舍五入到分，容差固定 0.001 元） |
|---|---|---|
| `limitUp` 涨停 | 深玫红 `#C2185B`（暗色 `#FF4F9A`），实心 + 顶部触板短横 | 收盘价 = 涨停价 |
| `limitDown` 跌停 | 深青 `#00695C`（暗色 `#1DE9B6`），实心 + 底部触板短横 | 收盘价 = 跌停价 |
| `limitUpBroken` 涨停炸板 | 深橙 `#E65100`（暗色浅橙 `#FFCC80`），**空心** + 顶部触板短横 | 最高价触及涨停价，但收盘未封住 |
| `limitDownBroken` 跌停炸板 | 深紫 `#5E35B1`（暗色 `#B388FF`），**空心** + 底部触板短横 | 最低价触及跌停价，但收盘未封死 |

四态只标在价格相符的 K 线上：`manifest.demoPatterns`（`tradeDate + state`）声明的状态须通过 `limitStateMatches`（相对昨收的涨跌幅达到涨跌停幅度附近、收盘是否封住）才由 `deriveDataset()` 在**内存**叠加，矛盾的声明被忽略并由 `validateDatasetInput` 给出 `DEMO_PATTERN_MISMATCH` 告警；不复权（`adjust: 'none'`）数据另按价格自动判定。示例为前复权价，无法还原交易所涨跌停价，按复权差额估算后 935 根中也没有可确认的涨跌停 / 炸板日，故示例不声明（原先 4 条演示声明标在普通涨跌日上，如 2026-08-21 收跌 1.45% 却显示涨停炸板，已移除）。**落盘 `bars_1d.json` 保持东财 push2his 原生 11 列映射（13 字段，无 `limitState` / `source`）**。四色配色图例已移至图表卡片头部第二行右侧，卡片头部的 hover 明细会追加 `【涨停】` 等状态标签。

### 集合竞价的数据粒度：交易所 3 秒 vs 终端 9 秒

| 口径 | 粒度 | 说明 |
|---|---|---|
| 交易所官方行情 | **3 秒** | 《上海证券交易所 LDDS 系统竞价 Level-2 行情接口说明书》（v2.0.11）：快照分「变化全量 **3 秒**（数据无变化顺延）」与「周期全量 30 秒」；竞价快照 `UA3202` 自 8:45 发布。9:15–9:25 状态 `OCALL` 时，申买/申卖价一 = **虚拟参考价**，量一 = **虚拟匹配量**，申买量二/申卖量二 = **买方/卖方虚拟未匹配量**。10 分钟 = 201 个快照点 |
| 同花顺等终端竞价图 | **9 秒** | 竞价图时间刻度与白点（一次撮合匹配价格）**每 9 秒一个**；每 5 分钟 = 33 个 9 秒间隔（297 秒）+ 1 个 3 秒间隔对齐整点：`9:19:57→9:20:00`、`9:24:57→9:25:00`。全程约 **69 个节点**。人气冷清时可能隔几个 9 秒才有一次撮合，白点更稀疏 |

**本组件采用终端口径（9 秒 / 69 点）**，因为目标是复刻同花顺那张参考图。`auction_20261113.json` 的 `time` 精确到秒（`HH:mm:ss`），相邻 `timestamp` 大多 9000ms，两处特殊 3000ms；`verify.mjs` 会校验点数、间隔与四个特殊时间点。渲染上**只画阶梯价格线，不画节点圆点**（hover 交点也不画），靠竖线、水平虚线与浮层数值定位。

补充：免费 Level-1 通常只揭示虚拟参考价，匹配量/未匹配量属 L2；`UA5803` 竞价逐笔合并是逐笔级（09:15–15:35），比快照更细，某些终端更密的白点可能来自它。

### 为什么用「拟真 mock」而不是抓取真实竞价数据

**能抓到什么**：9:15–9:25 的虚拟撮合快照（虚拟参考价 / 虚拟匹配量 / 买卖虚拟未匹配量）属于交易所 Level-2 行情。公开资料与实测一致：AkShare（9:15 抛 `ValueError`）、Tushare（价格字段空到 9:30）、Baostock（无实时路径）、聚宽 / 米筐（分钟线从 9:30 起）、券商 Level-1 封装（虚拟字段被过滤）在竞价窗口都没有完整数据；机构 L2 有但需权限。**当日**可通过 AKShare MCP `get_stock_auction_tool`（9:15–9:25 虚拟撮合过程，仅当日可拉，首次查询落盘 CSV 归档）或通达信协议 `get_call_auction`（`0x056a` 当前交易日竞价明细）获取后自行归档，历史日期只能读自己的归档。本项目使用固定历史交易日 `2026-11-13`，无法回溯当时快照。

**能拿到的真实部分**：9:25 统一撮合结果（开盘价、竞价成交量 / 额）存在于公开日 K、1 分钟 K 首根、逐笔明细；本项目分时 `09:30` 首点的 `volume / amount` 即 9:25 竞价成交量额。

**因此采取「锚定真实 + 拟真生成」**（`scripts/build-sample-data.mjs` 的 `buildAuction()`）：

- 真实锚点：昨收 `1410.27`、9:25 开盘价 `1404.00`、竞价成交量 `15000 股 / 21060000 元 = 150 手`；末点与之精确闭合，`verify.mjs` 会校验。
- 拟真行为：价格只在少数节点跳变形成**长水平段**（而非逐点锯齿）——9:15 虚假买单托高 → 9:19:57 集中撤单跳水 → 9:20 后不可撤单缓慢收敛 → 9:25 落到真实开盘价；虚拟匹配量单调不减且后期加速；未匹配量撤单后跳降并衰减到 0；可撤单期买方堆积（红）为主、之后转卖方堆积（绿）；仅 9:25 产生成交量，其余「价有量无」。
- 若将来要换真实数据：在交易当日跑一次带归档的采集脚本，按 `AuctionPoint` 契约落盘替换 `auction_*.json` 即可，组件与渲染层不用改。

### 尾盘竞价（14:57–15:00 收盘集合竞价）

上交所自 **2018-08-20** 起对股票实施 3 分钟收盘集合竞价：14:57–15:00 可申报、不可撤单，「行情揭示同开盘集合竞价」（同样揭示虚拟参考价 / 虚拟匹配量 / 买卖虚拟未匹配量）。因此 600519.SH 分时图右端需要单独画这一段，与开盘竞价对称。

- 真实分时数据里能看到这个特征：`14:58 / 14:59` 成交量为 0（价有量无），`15:00` 一次性放出 `177300 股 / 254471605.07 元` 并把收盘价定在 `1435.26`。
- 数据同样锚定真实并拟真：21 个 9 秒节点（14:57:00–15:00:00），起始价 = `14:57` 连续竞价末价 `1434.52`，末点 = 真实收盘价 / 量 / 额（1773 手）；不可撤单期虚拟匹配量单调不减、未匹配量逐步被吸收到 0、买方堆积（红）为主。`verify.mjs` 会校验这些闭合关系。
- 时间轴处理：`ChartContext.getSeries()` 在分时模式返回到 `15:00` 的分钟数据（14:58/14:59 量为 0、15:00 为收盘统一撮合量），15:01–15:30 盘后固定价段排除；`plotWidth()` 让主图与副图自动让出右端宽度，分时线不会压到灰底区上。尾盘竞价列作为 9 秒级放大视图并列保留，与分钟级主图不冲突。
- **比例对齐**：生成脚本用统一常量 `AUCTION_STEP_SEC = 9` 生成两段节点（开盘 600 秒 → 69 点，尾盘 180 秒 → 21 点，密度一致）；`MainCanvasLayout.compute()` 用 `auctionW × closeAuction.length / openAuction.length` 换算尾盘段宽度（150 × 21/69 ≈ 46px），不再用主图固定百分比。`verify.mjs` 会校验两段密度比。窄段下标题收紧为「尾盘竞价」、只标 `15:00`（`14:57` 由主图静态刻度标示）、纵轴刻度靠左避免溢出；主图右侧 ±% 刻度与静态时间刻度都按 `plotWidth()` 排布，避开尾盘段。

## 架构要点

- **两个 Container + 四层正交**：`main-canvas` = `<stock-chart>`（单 canvas / 单 WebGL2 context，各 Module 用 `gl.scissor` 按 `Region.rect` 分区）与 `detail-canvas` = `<detail-canvas>`（DOM 覆盖层）；状态（Context）/ 空间（Layout）/ 介质（Container）/ 内容（Module）四层正交、单向依赖。Rust/WASM 只负责计算，不碰 DOM 和 GL 提交。
- **`ChartContext` 单一状态真源**：viewport、priceScale、crosshair、色板存于 `main-canvas` 容器；空间划分交给 `MainCanvasLayout.compute()` 纯数据 Layout，状态与布局职责解耦；多副图共享 x 轴、筹码峰共享价格 y 轴天然对齐。
- **粗线三角形化**：WebGL 的 `gl.lineWidth` 多数实现只有 1px，均线/影线由 `geometry.js` 在 CPU 侧扩展成三角形带。
- **文字用 DOM overlay**：刻度、图例、tooltip 不进 WebGL，保证 DPR 与缩放下的清晰度。
- **按需渲染**：无变化不跑常驻 rAF loop，`requestRender()` 置脏后合帧提交。

## Rust / WASM 状态

计算层已抽象为 `ComputeEngine`（`src/compute/engine.ts`），当前为 `JsComputeEngine`。
本机只有 `stable rustc 1.69 + wasm-pack 0.11.1`，**没有 nightly / rust-src**，无法按 `wasm-bindgen-rayon` 要求用 `build-std + atomics` 编译线程版 WASM。
工具链就绪后只需实现 `WasmComputeEngine.indicator()` 同名方法，组件层无需改动。双构建与特性检测的部署配置见 `docs/03-组件架构与Rust性能方案设计.md` §6.3。

## 实现约定与后续计划

### 后续计划

P1：分时模式副图口径统一、Worker + 列式二进制、双构建特性检测；
P2/P3：L2 双来源适配、资金流副图；（筹码峰历史回放已实现，见「三列两行网格」表格）
P4：Rust/WASM 接入、多线程压测与降级路径验证。

### MACD 参数（唯一真源）

固定默认通达信/同花顺 `(12,26,9)`，不随 K 线根数分档；旧兼容包装 `adaptiveMACDParams()` 已于 2026-11-19 P2 移除，统一用 `resolveMACDParams()` / `parseMACDParams()`。参数支持三层配置：纯函数层 `resolveMACDParams({fast,slow,signal})` / `parseMACDParams('12,26,9')`（非法值回退默认）；组件层 `chart.setMACDParams(obj|string)` / `getMACDParams()`、HTML 属性 `macd="12,26,9"`、事件 `macd-params-change`；示例页 `?macd=12,26,9`。短历史序列预热不足时 MACD 按通达信语义留空（信息栏显示 `—`），需要显示可显式配更小参数。`ChartContext.macdParams` 是唯一真源，副图与信息栏都从它读取。

### 算法口径

`EMA` 采用通达信/同花顺口径（前 N 个值取简单平均作首个 EMA，前 N−1 根为 `null`），`MACD` 的 DEA 只在 DIF 有效段上递推、柱仍为 `2×(DIF−DEA)`；`KDJ` 与通达信 `SMA(X,3,1)` 递推一致。量比拆成两套：日线 `volumeRatio()` = 当日量 ÷ 前 5 日平均日量（K 线面板标注「日量比」），分时 `intradayVolumeRatio()` = (当日累计量 ÷ 当日累计开市分钟) ÷ (前 5 日平均日量 ÷ 240)，按上午 9:30–11:30 / 下午 13:00–15:00 共 240 分钟并扣午休。分钟 K 由 `intradayBucket()` 按交易时段边界分桶，11:30 / 15:00 收盘点归入所在时段最后一根，不再跨午休成根。`scripts/tests/algorithm-regression.test.mjs` 用独立基准双实现逐根比对（EMA/MACD/KDJ/量比/分钟 K），详见 `docs/algorithm-audit.html`。**P1 已完成（2026-11-19）**：筹码三角分布峰值改当日成交均价（成交额/成交量，一字板回退四价均价），分布形状 / 历史换手衰减系数 / 分桶精度 / 回看天数可通过 `npm run data -- --chips-shape=uniform --chips-decay=2 --chips-bins=200` 配置；UI「平均成本」对齐软件面板的 `COST(50)`、加权平均另列、集中度标注「面板口径」（`(高−低)/(高+低)`，非通达信 SCR 的再除 2 版本）。涨跌停比例由代码/名称识别板块（主板 10% / 创业科创 20% / 主板 ST 5% / 北交所 30%），涨跌停价四舍五入到分、判定容差固定 0.011 元，清除了 0.5% 相对容差的误标。集合竞价虚拟价 / 匹配量 / 未匹配量 / 方向改由 `scripts/auction-match.mjs` 按上交所《交易规则》3.5.2 三原则撮合生成，末点仍与真实开盘/收盘价及成交量闭合。`scripts/verify.mjs` 的涨跌停校验改用 manifest 比例 + 独立容差，并加入 MACD/KDJ/量比的预置期望值断言，替换循环论证；新增 `scripts/tests/p1-algorithm.test.mjs`（撮合三原则、板块比例、筹码口径）。

### 源码 import 扩展名约定

源码统一写 `import { chipSnapshotAt } from './chip-pane'`（`tsconfig.json` 的 `moduleResolution: Bundler` 负责解析到 `chip-pane.ts`）。`tsc` 自身**不会给产物补扩展名**，因此 `scripts/build.mjs` 在编译后扫描 `dist/**/*.js` 与 `dist/**/*.d.ts`，把 import/export 语句里的相对无扩展名 specifier 统一补成 `.js`，并校验目标文件存在；这样浏览器与 Node ESM 都能直接加载 `dist/`，第三方 TS 消费者也能正确解析声明。`verify.mjs` 以双向断言锁定：源码 specifier 禁止 `.js`/`.ts` 后缀、产物禁止残留无扩展名引用，并设 `>= 80` 处下限断言防止回归（现为 193 处源码 import / 244 处产物补全）。`tsconfig.json` 同时用 `verbatimModuleSyntax: true` / `allowImportingTsExtensions: false` 锁住类型导入与后缀规范。注释与文档里描述**源码文件**时写 `.ts`，描述**产物/包路径**时写 `.js`。

## 变更记录（按主题归并，2026-11-23 整理）

> 本节只记「做了什么 / 最终怎么做」。过程中的像素值、行数、验收数字均为当时值，
> **当前事实一律以文首「当前事实速查」为准**；历史分节不再逐轮追加，避免前后矛盾。

### 2026-11-20 ~ 11-21 · 基础架构

| 主题 | 落地 |
|---|---|
| 数据分层 | 5 键落盘（bars / intraday / auction / depth / orders）+ L1 运行时派生；`deriveDataset()` 唯一枢纽，`loadDataset()` 只 IO，`setDataset()` 只归一化 |
| 算法单元 | `ALGORITHMS` 注册表中的全部纯函数单元，`pure` 与 `algorithms/index` 同名导出同一引用；口径 / 常量 / 单位单点定义 |
| 数值闭合 | 分时 15:00 累计额 == 日 K、逐笔按分钟 == 分时、竞价端点锚定真实 open/close/preClose、全景 53/33、委托守恒 |
| 容器与布局 | 两个 Container + `MainCanvasLayout.compute()`，rect 全部钳制在画布内；`gl.scissor` 帧级隔离 |
| 组件封装 | `<stock-workspace>` 单根组件，只 `data` / `config` 输入 + CustomEvent 输出；页面 0 `<style>` / 0 变量定义 |
| 主题 | 组件自有 18 色 + 5 尺寸 `--sw-*` light/dark 两套；`resolveWorkspaceTheme` 与 `stock-chart.setTheme` 同源 |
| 跨框架 | 内核 `createWorkspaceController` + 六类桥，零框架运行时依赖；`pure` 子入口 SSR 安全 |
| 发布自包含 | `dist` 全产物随包，`index.html` 不入包；三方 TS Bundler / NodeNext / TSX 三种配置 0 错误 |
| 模块化一/二 | `MODULE_CATALOG` 为装载依据，数据 / DOM / CSS / 生命周期按启用模块裁剪 |

### 2026-11-22 · 历史分时与多栏逐笔

| 主题 | 落地 |
|---|---|
| 历史分时入口 | 日 K 双击 / 下拉选日期 → `HISTORICAL_INTRADAY_REQUEST` → `patchConfig`；按 `tradeDate` 索引近 5 日分时，支持授权数据注入 |
| 数据来源 | `deriveHistoricalDayView()` 具名纯函数在算法层「只算选中日」；竞价 / 逐笔为示意预览，不进全量派生、不落盘 |
| 独立实例 | 覆盖视图内独立 mini `<stock-chart>`，事件全量 `isolate`、WebGL context 随 `disposeIntradayMini()` 回收、主题显式下沉 |
| 多栏逐笔 | 按 `detailGroupCount(width)` 分 1~6 栏，每栏 `setWindow()` 一段共享 `histFrom` 的连续时间线；透明滚动层 + spacer 让**滚轮**换段，所有栏同步 |
| 模块化收敛 | 模板切片改模块级 `owners` / `templateSlices`，生命周期改可变注册表；candle 拆为 `candle` / `candle-full`；`./modules/*` 与 `./workspace/*` 子路径可独立 import |

### 2026-11-23 · 交互与像素级精修（最终状态）

| 主题 | 最终实现 |
|---|---|
| 说明精简 | 视图内不展示来源 / 示意 / 可用日期等任何说明，一律以实际数据为准；工具栏左侧为日期控件（icon 前后切换 + 月历）、右侧为功能按钮（竞价开关 / 展开逐笔明细） |
| 无数据 | `hasHistoricalSeries()` 前置判断：读不到该日数据**不进入历史分时界面**，只在图表区中央弹一张 3 秒自动消失的「无数据」浮层卡片，不占文档流；同一日期只提示一次 |
| 主题联动 | mini 的 `setTheme(config.theme)` 下沉，WebGL 实例色板与 host `--sw-*` 与根组件同源；切换主题、URL 指定 dark、展开态均同步 |
| 严格对齐 | `rowFit(viewBase, rowH)` 是「算行数 / 扣余数」单一真源；`fitCoverBar()` 对称分配上下 padding，`fitTapeView(tape)` 用 `--sw-view-extra` 扣 shadow 视口。两套机制因几何约束相反并存 |
| 当前几何 | 行高 18px、组标题 26px、表头 24px、`.hist-toolbar` 44px、`.hist-tape-foot` 28px、共享 `.cover-bar` 46px；三视图相同位置等高，侧栏 `486 = 27×18`、展开多栏 `432 = 24×18`，均 `gap=0`、无半行 / 无留白 |
| 联动定位 | 鼠标划过分时图时，mini 侧栏 tape 按 `follow-crosshair` 把对应分钟行滚到视口中央并高亮 |
| 模块化与调用细节复查（区间统计后） | 运行时依赖无循环、分层门禁 7 条通过；`--noUnusedLocals` 清零（清理 chart-context / derive-dataset 遗留的未用导入与死常量）。收口：`RangeStats` / `RangeSelectionDetail` 类型下沉到 `types.ts`（最底层不再反向引用元素层）；选区取大单净额改用具名函数 `bigNetPerBar`，不再按字符串 `'BIGNET'` 查注册表；历史分时默认副图列表改引用 `DEFAULT_WORKSPACE_CONFIG`（去掉重复字面量）；框架适配补 `onRangeChange`。修复：覆盖视图打开时「区间统计」按钮隐藏（只作用于主图）；第三条默认均线（MA60）原借用 `limitDownBroken` 色板键，与跌停炸板同色 → 新增独立色板键 `maLong`（浅色 `#8D6E63` / 暗色 `#BCAAA4`，CSS 变量 `--sw-ma-long`），撞色测试改为四态与三条默认均线逐一比较 | 第三方 strict TS（Bundler / NodeNext）0 错误；1024 / 1400 × 浅暗 80 场景 0 异常 | `src/types.ts`、`src/core/subplot-indicators.ts`、`src/elements/range-selection.ts`、`src/workspace/controls.ts` |
| K 线区间统计 | K 线工具栏「区间统计」：在主图上框选连续 K 线（默认可视区最后 20 根），浅蓝选区两侧手柄拖动调整起止，顶部显示起止日期与「N周期」，左上角 × / Esc / 再点按钮退出，切周期或切到分时自动退出；选区主体不拦截指针，十字线、平移、缩放照常。选区期间页头显示：区间末收盘 + 区间涨跌额 / 涨跌幅（相对起点昨收，与「至今」同口径），第二行「区间统计 · 起 ~ 止」+ 周期 / 最高 / 最低 / 振幅（÷ 起点昨收）/ 换手（各根换手率之和，分钟 K 按成交量 ÷ 流通股本）/ 成交量 / 成交额 / 大单净额（沿用大单净额副图口径，区间内有任一交易日无逐笔则为「—」）。纯函数 `computeRangeStats`（`stock-chart/pure`），组件 API `setRangeSelection` / `getRangeSelection` 与事件 `range-change`；页头覆盖改为分层（覆盖视图 > 区间统计 > 主图） | 新增 `range-stats.test.mjs`；浏览器核对与独立核算一致（如 10/19–11/13：+8.00%、最高 1480.60、最低 1296.00、振幅 13.89%、换手 7.20%、成交额 1257.19 亿；近 5 日大单净额 −3.28 亿） | `src/algorithms/range-stats.ts`、`src/elements/range-selection.ts`、`src/workspace/head.ts`、`src/workspace/controls.ts` |
| 竞价悬停不联动页头 | 分时（含多日、历史分时）鼠标划过开盘 / 尾盘竞价段时，页头第二行不再切成「虚拟撮合价 / 匹配量 / 未匹配量」和竞价时刻，保持收盘状态（竞价数据由竞价气泡展示）；历史分时行情条随之简化为直接跟随页头事件 | 浏览器：集合竞价 2 处、尾盘竞价 3 处悬停页头均不变，划过曲线正常联动 | `src/elements/price-pane.ts`、`src/workspace/detail.ts` |
| 涨跌停状态与价格一致 | 截图中 2026-08-21 收跌 1.45%、最高价 = 昨收，却显示为涨停炸板：原 4 条演示声明（06-26 涨停、07-24 跌停、08-21 涨停炸板、09-18 跌停炸板）被直接盖在普通涨跌日上，当日实际涨跌幅分别为 −1.30%、+0.42%、−1.45%、−0.78%。修复：新增 `limitStateMatches`，声明须与价格相符才叠加，矛盾声明忽略并告警；示例 manifest 移除这 4 条错误声明（前复权价无可确认的涨跌停日）；不复权数据按价格自动判定。配色与形状保留，接入真实数据或不复权数据时生效 | 新增测试（含原 4 条声明全部被拒绝、构造涨停 K 线可正常显示） | `src/algorithms/price-limits.ts`、`src/core/derive-dataset.ts`、`src/core/input-contract.ts`、`src/data/manifest.json` |
| 涨跌停配色区分 | 原涨停深红 `#C62828` 与普通上涨红、暗色下涨停 `#FF6B6B` 与上涨 `#F26A66` 几乎相同，炸板橙 / 紫又与 MA5 橙、MA60 紫撞色。改为「颜色 + 形状」双重区分：涨停深玫红、跌停深青（实心），涨停炸板深橙、跌停炸板深紫（**空心**描边），四态在最高价上方 / 最低价下方加触板短横；暗色主题对应提亮；页头图例炸板改空心方框。新增测试：两套主题下各对颜色（涨停 / 上涨、跌停 / 下跌、涨停 / 炸板、炸板 / 均线）RGB 距离均须 > 60 | 浅 / 暗截图确认 | `src/types.ts`、`src/gl/geometry.ts`、`src/elements/price-pane.ts`、`src/workspace/head.ts` |
| 覆盖视图页头 | 打开逐笔明细 / 全部挂单 / 全景盘口时，页头第二行沿用分时收盘样式（日期 + 收盘时刻，高 / 低 / 均 / 量 / 额 / 换），标题由「分时」换成对应 tab 名，K 线模式下打开也如此；大单透视与历史分时同样式（日期，开 / 高 / 低 / 收 / 量 / 额 / 换），标题为「大单透视」，日期随大单透视的查看日切换；返回图表恢复主图页头。页头覆盖统一由 `syncCoverHead` 设置；大单透视的查看日判定收口到 `view-state.bigOrderViewDate` | 新增测试；浏览器逐 tab 核对 | `src/workspace/detail.ts`、`src/workspace/historical-summary.ts`、`src/workspace/view-state.ts` |
| 数据合理性核查 | 全量核对日 K、当日分时、逐笔、盘口、竞价、换手与 5 个历史交易日（49 项）。页头「1435.26 +24.99」正确：涨跌额相对**昨收 1410.27**（不是开盘 1404.00），现悬停报价显示「涨跌相对昨收 x」（周 K 等为「上一根收盘」）。修复：① 4 个历史交易日的逐笔价格越过当日最高 / 最低（逐笔在分钟价上 ±0.4 抖动未限幅）→ `buildTradeSeries` 新增 `priceRange` 限幅；② 前复权日 K 的成交额为原始金额，成交额 / 成交量是未复权均价，除权前 840 根 K 线均落在当日高低之外，筹码峰值被贴到最高价 → 区间外时改用四价均价。核实为数据源特性、不改动：前复权为等差复权（均价偏移在茅台历次除权日阶梯下降），故早期 K 线的复权价涨幅可略超 10%（如 2023-11-01、2024-09-26），涨跌停规则按原始价判定；逐笔比日 K 多 1400 股为腾讯分时返回的 15:01 后盘后点（日 K 量不含） | 新增 `data-consistency.test.mjs` 5 项（筹码用例经回退旧逻辑验证可拦截） | `src/algorithms/trade-series.ts`、`src/algorithms/chip-distribution.ts`、`src/workspace/head.ts` |
| 历史分时切换日期保留副图 | 历史分时切换交易日（前后切换、日历、工具栏下拉）时，副图的个数与种类沿用当前组合（包括在历史分时里改过的副图指标），不再回到默认；关闭覆盖视图后再打开、或主图副图配置改变后，按主图配置重新开始 | 新增测试；浏览器 3 个 / 5 个副图两种情况下改指标后连续切换 4 次日期均不变 | `src/workspace/detail.ts` |
| 总买总卖副图 | 新增注册式副图「总买总卖」（`BUYSELL`，仅分时 / 多日 / 历史分时）：两条曲线，总买（红）/ 总卖（绿）= 每分钟结束时**盘口上**全部未成交买单 / 卖单的挂单量（委托簿快照，不是成交量），与全景盘口同一状态机回放（`pendingVolumeByMinute`）。穿价挂单（买价 ≥ 成交价、卖价 ≤ 成交价）视为已成交离簿——示例委托流只为少量委托生成 FILL，不剔除会把本应成交的量一直累加成单调上升曲线；真实 L2 数据无穿价挂单，规则不改变结果。收盘撮合时刻的事件不计入。历史交易日用同一生成算法按该日分时生成委托流（`deriveHistoricalOrderFlow`，种子按日期派生）。通用规则：指标不适用于当前模式的副图不参与布局（K 线下自动隐藏）。副图数量上限 5，**分时 / K 线默认仍显示 3 个**（成交量 / 成交额 / MACD），第 4 个为大单净额、第 5 个为总买总卖，调大副图数量或在任一副图下拉中选择即可显示；矮副图自动减少纵轴刻度 | 新增测试；浏览器验证 | `src/algorithms/order-book.ts`、`src/algorithms/historical-intraday.ts`、`src/core/subplot-indicators.ts`、`src/core/chart-context.ts` |
| 大单净额副图 | 新增注册式副图「大单净额」（`BIGNET`），排在第 4 个副图（副图数量上限 3 → 5，默认显示 3 个）：分时、多日分时、历史分时为当日累计净额曲线（0 轴之上红、之下绿，跨 0 处分段），K 线为每根的净额柱（0 轴居中，正值红柱向上、负值绿柱向下）。口径：单笔成交额 ≥ 30 万为大单，净额 = 主动买入大单额 − 主动卖出大单额（集合竞价 / 盘后无方向不计）——不用「大单透视」的委托口径，因为在 30 万门槛下示例数据每笔成交买卖双方都是大单，委托口径每日恒为 0。K 线只在覆盖的交易日都有逐笔时出柱（示例数据仅近 5 个交易日有逐笔：日 K 最右 5 根、周 K 最后一周、分钟 K 当日全部有柱，月 K 及更长暂无）。算法 `algorithms/big-trade-flow.ts`；`indicator-pane` 新增通用渲染类型 `zero-line` / `net-bar`，核心文件不含该指标专属代码 | 当日 +3.52 亿、11-12 +1.87 亿等与独立核算一致（逐笔价格限幅后历史日主动方向随之微调，近 5 日合计 −3.28 亿） | `src/algorithms/big-trade-flow.ts`、`src/core/subplot-indicators.ts`、`src/elements/indicator-pane.ts` |
| K 线至今涨跌幅 | K 线页头在当前价之后新增「至今」与「周期」（小号字上下两行，与同样改为上下两行的涨跌额 / 涨跌幅并排，细竖线分隔；只在划过 K 线时显示，移出后隐藏但保留占位，工具栏不跳动；分时模式不占位）：鼠标划过某根 K 线时，至今 = 该根的**昨收（前一根收盘价）**到最新一根收盘价的涨跌幅（与主流行情软件一致，最新一根即当日涨跌幅；涨红跌绿），周期 = 从该根到最新一根的 K 线根数（含两端，最新一根记 1；日 K 即交易日数，周 K 即周数，如「5个」）；未划过时显示「—」。纯函数 `returnToLatest(bars, index)`（`stock-chart/pure`）。页头指标改为按字段定宽（价格按序列最高价位数、日量比 / 换手 / 至今 / 周期各自固定 ch 宽），划过不跳动，卡片满宽时仍为一行 | 日 / 周 / 5 分钟 K 各划过 5 处与独立核算一致、位置 0 变化 | `src/algorithms/returns.ts`、`src/elements/price-pane.ts`、`src/workspace/head.ts` |
| 工程规范整理 | 依据真实 import 图复查分层：无循环依赖、纯计算层无 DOM、无越权访问组件私有成员。整改：工具栏模块不再 import 覆盖视图模块——由配置推导的视图状态抽为 `workspace/view-state.ts`、轻提示抽为 `workspace/notice.ts`、`el()` / `moduleOn()` 三处重复收口到 `workspace/context-utils.ts`；历史交易日页头汇总与行情条抽为 `workspace/historical-summary.ts`；四处重复的数值格式化收口到 `algorithms/format.ts`（`fmtHeadQty` / `fmtHeadMoney` / `fmtWanCompact` / `fmtAmountShort` / `fmtLots`）；43 处字面量事件名改用 `CHART_EVENTS`；281 行的 `mountControls` 拆为 9 个具名绑定函数；去掉多余导出。新增分层门禁 `scripts/tests/layering.test.mjs`（7 条规则：无循环、下层不上行、叶子模块零依赖、元素只引用主题、生命周期模块互不依赖、SSR 入口闭包无 DOM / WebGL、事件名走常量），并以注入违规方式验证每条规则均能拦截 | 全链路与浏览器回归 | `src/workspace/*`、`src/algorithms/format.ts`、`scripts/tests/layering.test.mjs` |
| 历史分时页头与竞价不联动 | 查看历史分时时，页头切换为所选交易日：报价 = 该日收盘与涨跌（相对昨收），第二行「历史分时 · 日期」+ 开 / 高 / 低 / 收 / 量 / 额 / 换（取该日日 K，无日 K 时由分时推算）；切换日期随之更新，切离 tab 或返回图表即恢复主图实时头部（`setHeadOverride`）。历史分时的开盘 / 尾盘竞价段悬停不再联动工具栏行情条（保持收盘汇总）。修复拟真历史分时未锚定日 K：09:30 = 开、15:00 = 收、盘中恰触及最高 / 最低（原先页头收盘 1410.27 与分时末价 1407.13 对不上） | 新增 2 个测试；浏览器验证页头、行情条与竞价悬停 | `src/workspace/head.ts`、`src/workspace/detail.ts`、`src/algorithms/intraday-multi.ts` |
| 历史分时行情条 | 历史分时工具栏中间新增行情条：鼠标划过分时图时显示该分钟的时间、价格、涨跌、涨跌幅、均价、量、额，移出后回到收盘数据；数据取自迷你图自身的 `head-change`（与主图页头同源）。各项定宽 + 等宽数字，划过时位置不跳动；价格与涨跌按昨收红绿、均价与均价线同色；窄屏放不下的项整项隐藏而非截半；切换日期随之更新 | 浏览器悬停 19 种读数位置 0 变化；1400 / 1024 × 浅 / 暗截图确认 | `src/workspace/detail.ts`、`src/workspace/template.ts` |
| 双击无数据日不跳动 | K 线双击 / 历史分时入口在改配置前先判断该日是否有历史分时数据：无数据只弹「无数据 · 日期」轻提示（浮层不占文档流），不改配置、不打开覆盖视图、工具栏不变；提示消失后再次双击同一天会重新提示；URL 直达无数据日同样不打开覆盖视图（`isCoverOpen` 与覆盖视图开合同源） | 新增回归测试；浏览器双击前后界面状态逐项一致 | `src/workspace/controls.ts`、`src/workspace/detail.ts` |
| 暗色滚动条与原生控件 | 主题根元素（`<stock-workspace>` 与独立 `<stock-chart>`）写入 `color-scheme`（预设取名、自定义色板按背景亮度判断，`themeScheme`）与可继承的 `scrollbar-color`（灰色半透明细滑块 + 透明轨道），组件内全部可滚动区域（含 shadow DOM）统一生效；Safari 用 `::-webkit-scrollbar` 同色兜底；select 弹层、数字 / 颜色输入框随明暗变化，均线面板数字框显式取主题底色。修复暗色下大单列表白色滚动轨道、均线输入框中灰底 | 新增主题滚动条测试；运行时扫描所有可见滚动容器，浅 / 暗切换即时生效 | `src/workspace/theme.ts`、`src/workspace/template.ts`、`src/elements/stock-chart.ts` |
| 整体复查 | 全链路（tsc / check / test / build / pack / 第三方 strict TS / Node SSR）与 1024、1400 两种宽度 × 浅 / 暗 × 20 个界面共 80 个场景回归（0 报错 0 告警 0 溢出、数据校验全部通过）。修复：删除重复的 `.hist-cal-icon svg` CSS 块；窄屏下页头第二行（日期 / 均线值 / 图例 / 指标）互相压叠 → 整组换行；工具栏换行后压住左侧涨跌额 → 工具栏只占剩余宽度；覆盖栏长计数把 tab 挤成两行 → tab 不折行、计数省略号截断并悬停显示全文；换行处悬空的分隔线隐藏（随宽度变化重算）；逐笔方向标改为按 B 红 / S 绿 / N 灰着色（原先随价格涨跌，收盘竞价「N」显示成绿色）；副图量值不足 1 万显示整数（原「6000.00」） | 新增窄屏布局契约测试 | `src/workspace/template.ts`、`src/workspace/controls.ts`、`src/elements/trade-tape.ts`、`src/elements/stock-chart.ts` |
| 副图信息栏定宽着色 | 每个指标渲染为「标签 + 定宽数值」（数值区按指标固定 6–9ch、等宽数字，指标下拉定宽 80px），鼠标划过时后续指标不再左右跳动；标签与数值颜色与副图曲线 / 柱一致：MA5 / DIFF / K / 成交对比「今」= 均价橙，MA10 / DEA / D / 量比 / 成交对比「昨」= 蓝，J = 红，量 / 额 / MACD 柱值按当根涨跌红绿。分时量额副图不再显示未绘制的「MA5 MA10」参数，成交额标签改为「额」。扩展副图的 `SubplotFormat` 新增可选 `item(label, value, colorKey, width)` | 浏览器悬停扫描 130 个位置、约 100 种不同数值，指标标签位置 0 次变化 | `src/elements/stock-chart.ts`、`src/core/subplot-indicators.ts` |
| 交互可用性梳理 | 规则：模块未启用 / 与当前界面无关的操作隐藏，暂时不可用的操作置灰并给出原因。具体：主图模式按启用模块归一（`resolveChartMode`，K 线预设默认 K 线、分时预设默认分时），只有一种主图时隐藏「分时 / K 线」切换；竞价 / 筹码 / 副图数量 / 历史分时标签随各自模块显隐；覆盖视图打开时隐藏只作用于主图的控件（多日、竞价、周期、筹码、均线、副图数量），点「分时 / K 线」直接回到对应主图，「大单透视」按钮带选中态且可再次点击返回；覆盖视图在 K 线模式下各 tab 均可用，未选日期进入「历史分时」默认最近交易日，无数据的 tab 置灰；盘口「全景盘口 →」随全景模块显隐；副图下拉在 K 线下置灰「成交对比（仅分时）」；历史分时下拉有「选择日期 / 暂无数据」占位；大单列表中净额为 0 的时刻（如收盘集合竞价买卖对称）置灰不可选；隐藏控件后分隔线自动归一。均线设置：面板显示图表实际生效的均线（含默认 MA5 / 20 / 60），增删改与删光都下发图表，自定义后切换主题不覆盖用户颜色；均线周期自适应只压缩放不下的长周期（5 分钟 48 根：MA5 / MA20 / MA47，原先会变成 MA2 / MA17 / MA32） | `npm test` 新增交互可用性测试；浏览器逐场景枚举全部控件复核 | `src/workspace/controls.ts`、`src/workspace/detail.ts`、`src/elements/stock-workspace.ts`、`src/core/indicator-params.ts` |
| 大单透视 | 新增第 14 个模块 `big-order`：覆盖视图「大单透视」tab（左大单列表 + 右统计条 / SVG 分时大单图 / 区间滑块），支持当日与历史交易日、门槛（含自动）、方向、量额、区间与选中时刻；算法 `big-orders.ts`；新增 DataKey `historicalIntraday`（由声明它的模块按需派生）；历史分时日期控件抽为共享 `date-nav.ts` 与 `dateNav` CSS 段；未启用模块的覆盖视图 tab 自动隐藏。顺带修复逐笔数据：零成交分钟不再生成零量成交、15:00 收盘集合竞价改为 15:00:00 同一收盘价无主动方向、连续竞价逐笔带 3 秒粒度秒级时间 | 逐笔总量仍等于分时总量；区间 / 选中时刻的统计与左侧列表逐单一致（委托按成交完成时刻归属）；模块矩阵与 full 模板 / CSS 恒等保持 | `src/algorithms/big-orders.ts`、`src/workspace/big-order.ts`、`src/workspace/date-nav.ts`、`src/algorithms/trade-series.ts` |
| 逐笔买卖单视图 | 逐笔明细新增「买卖单」展示模式（与手机行情 App 逐笔明细页一致）：同一委托的连续成交合并为跨行框（合计手数 + 金额，≥ 20 万标「大」），单笔委托直接显示手数；`trade-tape.setViewConfig({ mode: 'match' })` 通用渲染、被可视窗口截断时去掉截断侧边框；算法层 `assignTradeOrderNos` / `buildOrderRuns` / `isBigOrder`，覆盖视图「列表 / 买卖单」切换 + 历史分时多栏共用 | 委托号缺失时确定性生成示意号、已有号原样保留；连续段合计量额与逐笔闭合；行高 18px 与多栏整行对齐不变 | `src/algorithms/trade-order-runs.ts`、`src/elements/trade-tape.ts`、`src/workspace/detail.ts` |
| 数据输入契约 | 新增 `INPUT_CONTRACT` + `validateDatasetInput()`（结构性 errors / 可容忍 warnings，含「手 / 股」单位错配识别），`<stock-workspace>` 注入后派发 `data-validate`；新增 `describeModule()` / `MODULE_IO` 与门面 `io`，数据输入由模块目录计算；`docs/05` 由契约生成并受 verify 校验。修复：逐笔 09:25 竞价成交写死 15000 且与 09:30 分钟重复计数（逐笔比分时多 16700 股）、盘后零成交分钟被造量；`depth-book` 补声明 `depthScenarios`（单模块切换涨跌停原本无效）；派生层补齐可推导字段（bars 的 preClose / timestamp / 涨跌 / 振幅 / 换手率，manifest 的 open / close / limitRate，竞价 timestamp） | 样例数据 0 错误 0 警告；最小 7 字段日 K 输入派生值与来源值逐一相等；字段齐全时补齐步骤对象引用不变 | `src/core/input-contract.ts`、`src/workspace/module-io.ts`、`src/algorithms/trade-series.ts`、`src/core/derive-dataset.ts` |
| 盘口买卖占比 | 盘口卖档与买档之间的分隔线改为**红绿占比细柱**（左红 = 买、右绿 = 卖，按占比分段，不显示文字与数值），**沿用原分隔线高度** `--sw-split-h`，柱体 3px、左右顶边、无圆角；算法层新增 `depthSideRatio(bids, asks, unit)` 并登记 `ALGORITHMS`，只统计**当前可视档位**（5 档 / 10 档 / 展开态 1 档），口径随盘口量 / 额切换；涨停 / 跌停为单色满条，无挂单为中性底色；顺带把涨跌停提示区改为恰好「档数 × 行高」 | 侧栏行均分不变，所有档位 / 场景下明细视口均为整行（修复了涨跌停时原有的 4px 半行） | `src/algorithms/depth-ratio.ts`、`src/elements/depth-book.ts` |
| 扩展与 SSR | 新增 `registerSubplotIndicator()` 副图注册表（VOLCMP 迁为首个注册式实现，`chart-context` / `stock-chart` / `indicator-pane` 不再含扩展副图专属代码）；元素类改继承 SSR 安全基类 `BaseElement`，根入口与元素子路径可在 Node / SSR import；新增 `defineElements(tags)` 按需注册、服务端自动 no-op；`exports` 通配子路径统一带 `types` 条件并补 `.js` 变体 | 不污染全局 `HTMLElement`；`SUBPLOT_INDICATORS` 兼容常量保持内置 5 项；第三方 strict TS（`skipLibCheck:false`）Bundler / NodeNext / TSX 0 错误 | `src/core/subplot-indicators.ts`、`src/elements/ssr-base.ts`、`src/index.ts`、`package.json` |
| 成交对比副图 | 新增可选指标 `VOLCMP`（默认 3 个副图与布局不变，经副图下拉切换）：算法层 `buildVolumeCompare()` / `pickPreviousDay()` 按 HH:MM 对齐并做前缀和，副图绘制**市面常用口径的累计成交量**两条曲线（当天 / 前一天从开盘到当前分钟），信息栏显示「累计 今 / 昨」；当前分时图从 `intradayMulti` 取前一日，历史分时 mini 由 workspace 注入 `prevIntraday`；K 线模式提示「成交对比（仅分时）」 | 纯函数不改入参、无数据按 0 补齐；不新增默认副图、不改工具栏 44px 与侧栏 `gap=0` | `src/algorithms/volume-compare.ts`、`src/elements/indicator-pane.ts`、`src/workspace/detail.ts` |
| 日期切换 | 工具栏为**一个分段控件**（icon 上一交易日 / 日期触发器 / icon 下一交易日，共用圆角边框与细分隔线，图标与日期文字用同高 12px 内容盒严格垂直居中）；点击展开 `position:absolute` 的自绘月历，索引里**有数据**的日期可点、其余一律置灰禁用，边界 icon 按钮禁用；切换走 `patchConfig({historicalIntradayDate})`，主工具栏下拉同步回填，工具栏仍固定 44px、面板不占文档流 |
| 分层收敛 | `Timeline<T>` + `clampFrom` / `sliceTimelineColumns` / `timelineSpacerHeight` 统一分段；`withTradeTrend()` 统一 trend；`TapeApi` 单一窄接口 + 公开 `get viewHeight()`，不再穿透 shadow DOM |

### 复核与门禁

- 模块化矩阵：13 单模块 / 5 预设 / 10 随机组合 **28 组 bad=0**；full 模板 / CSS 逐字符恒等；13 个子路径门面独立 import 通过。
- 分层与数值：6 组闭合探针全 PASS、59 个同名导出 `===`、0 显式 any、import 无扩展名、新增函数 ≤3 参数、纯函数不改入参。
- 浏览器回归：收起 / 展开 / dark / 当日逐笔 / 全景盘口 / 无数据六场景 + 十字光标联动，全部 0 JS 错误。
- `verify.mjs` 含一致性门禁：旧函数名、孤儿注释、名不副实实现、视口余数未收敛、未居中补差等都会报错。

> 本项目为前端组件工程示例，非投资建议；示例数据仅供演示，详见 `src/data/SOURCES.md`。
