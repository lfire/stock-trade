# @lfire/stock-chart

基于 **WebGL2 + Web Components** 的 A 股行情图表组件库。一个 `<stock-workspace>` 即包含页头、工具栏、分时 / K 线主图、多副图、集合竞价、筹码分布、十档盘口、逐笔明细、历史分时、大单透视与 K 线区间统计。

覆盖视图内可切换「逐笔明细 / 全部挂单 / 全景盘口」、历史分时与大单透视，页头会随当前视图显示对应数据。 历史分时页签栏标题的日期带时刻（hover / 单击定位取该分钟，收盘回落 `15:00`），与工具栏行情条同源于 mini 图的 `head-change`。

- **零运行时依赖**：纯 ESM、原生自定义元素，可直接用于任意前端工程或原生 HTML。
- **数据由接入方注入**：组件不请求行情接口、不读取 URL；页面负责「加载数据 → 赋值 → 订阅事件」。
- **类型齐全**：随包提供自动生成的 `.d.ts`（含 9 个自定义标签的 JSX / `HTMLElementTagNameMap` 声明）。
- **SSR 安全**：元素基类在服务端退化为空类，`pure` 子入口完全不含 DOM / WebGL。
- **可扩展**：模块目录、模板 / CSS 切片、生命周期、副图指标均可注册，不需要修改库源码。

> 本包**不包含行情数据**。仓库 `src/data/` 下是一份可自由取用的示例数据，接入自有数据时按本文「数据输入契约」构造即可。

## 目录

[安装](#安装) · [快速开始](#快速开始) · [使用内存数据](#使用内存数据) · [数据输入契约](#数据输入契约) · [组件与标签](#组件与标签) · [配置](#配置) · [组件 API](#组件-api) · [宽度自适应](#宽度自适应) · [图片导出](#图片导出) · [状态快照](#状态快照导出--导入) · [多栏明细行选中](#多栏明细行选中) · [事件](#事件) · [副图指标](#副图指标) · [主题](#主题) · [区间统计](#区间统计) · [跳空缺口](#跳空缺口k-线) · [键鼠交互](#键鼠交互k-线--分时) · [画线（分时 / K 线）](#画线分时--k-线) · [框架接入](#框架接入) · [纯函数子入口](#纯函数子入口) · [子路径导出](#子路径导出) · [扩展点](#扩展点) · [常见问题](#常见问题) · [开发](#开发) · [通过 GitHub Actions 发布](#通过-github-actions-发布) · [许可](#许可)

---

## 安装

```bash
npm install @lfire/stock-chart
# 或 pnpm add @lfire/stock-chart / yarn add @lfire/stock-chart
```

**运行环境**

| 项 | 要求 |
|---|---|
| 浏览器 | 支持 ES Modules、Custom Elements、ResizeObserver、**WebGL2**；WebGL2 不可用时组件会在页面上显示诊断信息并派发 `chart-error` |
| 模块格式 | 仅 ESM（`type: module`），无 CJS 构建 |
| Node | `>= 18`（使用构建 / 校验脚本或 `@lfire/stock-chart/pure` 时需要；浏览器运行时不依赖 Node） |
| 服务端渲染 | 根入口、`pure`、`react` / `vue` / `frameworks/*` 可在服务端 import；`defineAll()` 放到客户端生命周期里调用 |

> 包名带 `@lfire` scope：npm 判定无 scope 的 `stock-chart` 与已有包 `stockchart` 过于相似，
> 官方建议使用 scope 名。scoped 包首次发布需 `--access public`（工作流与 `publishConfig` 已配置）。

裸模块说明符（`import ... from '@lfire/stock-chart'`）由 Vite / webpack / Rollup 等打包器解析；纯 HTML 无打包器时，用 `<script type="importmap">` 把 `@lfire/stock-chart` 映射到 `dist/index.js` 的 URL。

---

## 快速开始

推荐直接使用 `<stock-workspace>`：它内置页头、工具栏、主图与副图，并自动完成模块装载。

```html
<!doctype html>
<html lang="zh-CN">
  <body>
    <stock-workspace id="ws"></stock-workspace>

    <script type="module">
      import { defineAll, loadDataset, parseWorkspaceConfig } from '@lfire/stock-chart';

      defineAll();                     // 注册 9 个自定义标签（服务端自动 no-op）
      const ws = document.querySelector('#ws');

      // 1) 配置：结构化对象增量合并；组件自身不读 URL
      ws.config = {
        ...parseWorkspaceConfig(new URLSearchParams(location.search)),
        preset: 'full',
        mode: 'candle',
        theme: 'light',
      };

      // 2) 数据：页面加载结构化对象后注入
      ws.addEventListener('chart-error', (e) => console.error(e.detail.message));
      ws.data = await loadDataset('/data');
    </script>
  </body>
</html>
```

`/data` 是**你自己的静态目录**，至少包含 `manifest.json`，以及 `manifest.files` 指向的 JSON 分片（`bars` / `intraday` / `auction` / `depth` / `orders`）。`loadDataset(base)` 会按顺序加载、串行重试，并在内部调用 `deriveDataset()` 补齐所有派生字段。

- 必须通过 HTTP(S) 访问，`file://` 下浏览器无法 `fetch` JSON。
- 仓库 [`src/data/`](https://github.com/lfire/stock-trade/tree/main/src/data) 提供一份示例数据，可复制到静态目录后直接试用；数据字段口径见 [`src/data/SOURCES.md`](https://github.com/lfire/stock-trade/blob/main/src/data/SOURCES.md)。
- 也可以完全跳过 `fetch`，改用 `setDataset()` / `ws.data` 注入内存数据（见下节）。

---

## 使用内存数据

接入自有行情接口时，把结果组织成 `ChartDataset` 传给组件。**原始 L0 输入必须先经 `deriveDataset()` 派生**，它负责筹码分布、多日分时、逐笔数据、盘口场景、历史分时、均价与量额闭合等运行时字段；直接注入未派生对象会缺少这些字段。

```js
import {
  defineAll, deriveDataset, validateDatasetInput,
} from '@lfire/stock-chart';

defineAll();
const ws = document.querySelector('stock-workspace');

// 配置与派生选项使用同一套 modules / preset
const options = { preset: 'candle' };
ws.config = { ...options, mode: 'candle', theme: 'light' };

const raw = {
  manifest: {
    symbol: '600519.SH', name: '示例股份', tradeDate: '2026-11-13',
    preClose: 1410.27, floatShares: 1.26e9,
  },
  bars: [
    { tradeDate: '2026-11-12', open: 1395.13, high: 1411, low: 1388.11, close: 1410.27,
      preClose: 1402.30, volume: 3237000, amount: 4.53e9 },
    { tradeDate: '2026-11-13', open: 1404, high: 1437.69, low: 1394, close: 1435.26,
      preClose: 1410.27, volume: 4178000, amount: 5.9e9 },
  ],
  intraday: [
    { time: '09:30', price: 1404,    volume: 200000,  amount: 2.81e8 },
    { time: '10:30', price: 1420,    volume: 2000000, amount: 2.84e9 },
    { time: '15:00', price: 1435.26, volume: 1978000, amount: 2.78e9 },
  ],
};

const report = validateDatasetInput(raw, options);
if (!report.ok) console.warn('数据契约有误', report.errors);

ws.data = deriveDataset(raw, options);
```

`validateDatasetInput()` 是纯函数，报告 `errors`（会导致口径错误的结构性问题）与 `warnings`（可容忍偏差）；`<stock-workspace>` 在注入数据后也会自动校验并派发非致命的 `data-validate` 事件。示例中的 `intraday` 仅演示结构，真实数据应为全天分钟序列。

如果只想嵌入图表本体、不需要工作台壳，可用 `<stock-chart setDataset>`，但它需要自行声明子 pane：

```html
<stock-chart id="chart" mode="candle" period="1d">
  <price-pane height="50">
    <ma-line period="5"></ma-line><ma-line period="20"></ma-line>
  </price-pane>
  <indicator-pane indicator="VOL" height="12"></indicator-pane>
  <indicator-pane indicator="MACD" height="12"></indicator-pane>
</stock-chart>
<script type="module">
  import { defineAll } from '@lfire/stock-chart';
  defineAll();
  document.querySelector('#chart').setDataset(data);  // data 为已 deriveDataset 的结果
</script>
```

---

## 数据输入契约

接入方只需提供下列 **L0 输入**；其余字段（筹码 `chips`、多日分时 `intradayMulti`、逐笔 `trades`、十档全景 `depthFull`、盘口场景 `depthScenarios`、历史分时 `historicalIntraday` 等）由 `deriveDataset()` 在运行时生成，**不需要也不应手工提供**。

| 键 | 形态 | 主要字段 | 可得性 |
|---|---|---|---|
| `manifest` | 对象（必填） | `symbol`、`name`、`tradeDate`、`preClose`；可选 `floatShares`、`limitRate`、`adjust`、`files`、`tradeDates`、`preCloseByDate` | 证券基本资料 + 当日行情头 |
| `bars` | `Bar[]`，按 `tradeDate` 升序 | `tradeDate` / `open` / `high` / `low` / `close` / `volume` / `amount`；可选 `preClose`、`timestamp`、`turnoverRate`、`pctChg`、`amplitude`、`change` | 公开日频接口 |
| `intraday` | `IntradayPoint[]`，按 `time` 升序 | `time` (`HH:MM`) / `price` / `volume` / `amount`；可选 `tradeDate` | 公开分时接口（返回累计量额需先差分为每分钟增量） |
| `auction` | `AuctionPoint[]` | `time` (`HH:MM:SS`) / `phase` (`'open'` \| `'close'`) / `virtualPrice` / `matchedQty` / `unmatchedQty`；可选 `unmatchedSide`、`timestamp` | 仅盘中竞价阶段可采集，历史过程需自行留存 |
| `depth` | 十档快照数组（取首个） | `bids` / `asks`：各 `[{ price, volume }]`；可选 `timestamp` | 五档为 L1，十档需 Level-2 授权 |
| `orders` | `OrderRecord[]`，按 `time` 非递减 | `ordId` / `time` / `price` / `volume` / `side` (`'B'` \| `'S'`) / `action` (`'NEW'` \| `'CANCEL'` \| `'FILL'`) / `origOrdId` | 逐笔委托，需 Level-2 授权 |

**统一口径**：价格 = 元；成交量 = **股**（公开接口常返回「手」，需 × 100）；成交额 = 元；百分比 = 数值（如 `1.77` 表示 1.77%）；时间 = 市场本地字符串；`timestamp` = UTC 毫秒。集合竞价的 `matchedQty` / `unmatchedQty` 以「手」为单位。日 K 与分时须自洽：`low ≤ min(open, close) ≤ max(open, close) ≤ high`、`preClose` 与上一根 `close` 衔接、连续竞价段分时量合计等于当日日 K 量。

完整字段说明（含单位、来源可得性与市面口径约束）在代码契约 `INPUT_CONTRACT` 中，也可查看仓库的 [`docs/05-数据输入契约与模块出入参.md`](https://github.com/lfire/stock-trade/blob/main/docs/05-数据输入契约与模块出入参.md)。 若准备通过外部接口自行采集数据，见 [`docs/09-外部数据采集清单与结构定义.md`](https://github.com/lfire/stock-trade/blob/main/docs/09-外部数据采集清单与结构定义.md)（6 份外部输入、TS 结构定义、Tushare 采集映射与单位换算）。

**外部数据源（Tushare Pro）接入**：`daily` 的成交量是「手」、成交额是「千元」，`daily_basic.float_share` 是「万股」，`stk_limit` 提供官方涨跌停价，且日线本身未复权——与上述口径存在系统性差异。纯函数适配层 `buildDatasetFromTushare()`（从 `pure` 子入口导出，SSR 安全）把 Tushare HTTP 的 `fields/items` 一次映射为标准 `ChartDataset`，统一代码 / 日期 / 时间 / 单位 / 复权 / 官方涨跌停价 / 筹码口径；`manifest.limitPricesByDate` 存在时涨跌停价优先用官方值。集合竞价逐 9 秒过程、Level-2 逐笔委托与十档全景盘口在 Tushare 公开 HTTP 接口无等价数据，适配层保持留空，由缺数据降级体系隐藏入口。完整差异矩阵与用法见 [`docs/08-Tushare接口对齐分析.md`](https://github.com/lfire/stock-trade/blob/main/docs/08-Tushare接口对齐分析.md)。 按 Tushare 渠道逐项判定「能补全哪些数据、哪些无法获得」的研究见 [`docs/10-Tushare数据可得性研究.md`](https://github.com/lfire/stock-trade/blob/main/docs/10-Tushare数据可得性研究.md)。

```js
import { INPUT_CONTRACT, inputsForModules, describeModule } from '@lfire/stock-chart';

INPUT_CONTRACT.bars.fields;                    // 字段 / 类型 / 单位 / 是否必填
inputsForModules({ preset: 'candle' });         // ['bars', 'intraday']
describeModule('depth-book')?.requiredInputs;  // 该模块必需的落盘输入
```

**模块与预设**决定哪些输入是必需的，未启用的模块不会要求对应数据：

| preset | 装载内容 | 必需 L0 输入 |
|---|---|---|
| `full`（默认） | 全部 14 个模块 | `bars`, `intraday`, `auction`, `depth`, `orders` |
| `intraday` | 分时相关（不含历史分时 / K 线） | `bars`, `intraday`, `auction`, `depth`, `orders` |
| `candle` | 按需 K 线（不含历史分时） | `bars`, `intraday` |
| `candle-full` | K 线 + 历史分时 | `bars`, `intraday`, `depth`, `orders` |
| `minimal` | 仅核心分时图 + 页头 | `bars`, `intraday` |

也可用 `config.modules` 显式给出模块 id 清单（优先于 `preset`，依赖自动补齐）：`core`、`price-intraday`、`price-candle`、`auction`、`indicator`、`chip`、`depth-book`、`trade-tape`、`detail-cover`、`panorama`、`header`、`toolbar`、`historical-intraday`、`big-order`。

---

## 组件与标签

`import` 本身不会注册标签，需显式调用：

```js
import { defineAll, defineElements, ELEMENT_TAGS } from '@lfire/stock-chart';
defineAll();                                                // 全部 9 个
defineElements(['stock-chart', 'price-pane', 'indicator-pane']); // 按需注册
// 两者均可传入自定义 CustomElementRegistry 便于测试隔离；无 customElements 时返回 []
```

| 标签 | 作用 |
|---|---|
| `stock-workspace` | **推荐使用**：完整工作台（页头 / 工具栏 / 主图 / 副图 / 明细 / 覆盖视图），接受 `data` / `config` |
| `stock-chart` | 图表本体：WebGL2 主图 + 副图信息栏，需声明式子 pane |
| `price-pane` | 价格主图（内部可放 `<ma-line>`） |
| `indicator-pane` | 副图（成交量 / MACD / 自定义指标） |
| `chip-pane` / `auction-pane` | 筹码分布 / 集合竞价 |
| `trade-tape` / `depth-book` | 逐笔明细 / 十档盘口（Shadow DOM） |
| `detail-canvas` | 覆盖视图容器 |

`BaseElement` 在浏览器是原生 `HTMLElement`，在 Node 中退化为空类，因此服务端 import 根入口与框架封装是安全的；把 `defineAll()` 放在 `useEffect` / `onMounted` 等客户端生命周期里。

### 标题栏编排依据

第一行标题栏（`.hdr-row`）从左到右按「**用户决策链 + 作用范围**」组织：同作用域控件收成连续组，模式切换时整组显隐、不在中间留空洞；组间用统一分隔线，组内只用间距，`data-group` / `title` 标注每组定位。

| 序 | 组 | 内容 | 编排依据 |
|---|---|---|---|
| ① | 视图模式 | 分时 / K 线 | 最先做的选择，决定后面所有控件的可用集合 |
| ② | 时间范围 | 分时「多日下拉（1–5 日）」；K 线「周期下拉」 | 选完模式后先定看多久 / 什么粒度；两者同形态下拉，节约工具栏空间 |
| ③ | 行情叠加 | 分时「竞价」（高亮 = 开）；K 线「筹码峰」「跳空缺口」「均线设置」「区间统计」 | 在既定时间范围上叠加信息，与 ② 同属模式专属组、整组显隐 |
| ④ | 主动分析 | 画线、大单透视、历史分时 | 用户发起的分析动作，与模式无关；放在模式组之后、跨模式连续相邻 |
| ⑤ | 布局 | 副图数量 | 跨模式的显示结构调整，频率低于分析 |
| ⑥ | 外观 | 暗色 / 浅色 | 全局、低频偏好，放最右 |

分隔线由 `normalizeSeparators()` 按当前可见项自动整理，窄屏换行时首尾分隔线自动隐藏；鼠标悬停各组可看到该组在决策链中的定位。

---

## 配置

`workspace.config = patch` 是**增量合并**（只写要改的键），可用 `workspace.setConfig(patch)` 达到同样效果；读取 `workspace.config` 得到当前完整配置。组件不读 URL，`parseWorkspaceConfig(new URLSearchParams(location.search))` 只是页面侧的可选工具。

```js
ws.config = {
  preset: 'full',
  theme: 'dark',                  // 'light' | 'dark' | 自定义色板对象 | null
  mode: 'candle',                 // 'intraday' | 'candle'
  period: '1w',                   // 1m 5m 15m 30m 60m 120m 1d 1w 1M 1Q 1Y
  subplotCount: 3,                // 0–5，默认 3（0 = 无副图）
  subplotIndicators: ['VOL', 'AMOUNT', 'MACD'],
  movingAverages: [{ period: 5, color: '#F0A020' }, { period: 20, color: '#378ADD' }],
  macd: '12,26,9',
  auctionEnabled: true,
  chipsEnabled: true,
  gapsEnabled: true,             // 跳空缺口标注，默认开（URL gaps=off 关闭）
  depthUnit: 'volume',            // 'volume' | 'amount'
  depthLevels: 5,
  tapePlacement: 'side',          // 'side' | 'detail'
  tapeSet: 'trades',              // 'trades' | 'orders' | 'panorama' | 'intraday' | 'bigorder'
  tradeView: 'list',              // 'list' | 'match'
  historicalIntradayDate: null,   // 'YYYY-MM-DD'，查看某交易日历史分时
};
```

其他常用键：`intradayDays`（多日分时 1–5）、`chipMode`（`stat` / `histogram`）、`depthScenario`、`tapeZoom`、`tapeScroll`、`bigOrderDate` / `bigOrderMin` / `bigOrderSide` / `bigOrderMetric`、`bigOrderAmount`、`crosshair` / `pointer`（编程式交互）。其中**大单透视筛选 `bigOrderMin` 固定为 30 万 / 50 万 / 100 万 / 300 万 / 1000 万五档，默认 100 万**，URL `bo-min` 只接受这五档。完整字段与默认值见 `DEFAULT_WORKSPACE_CONFIG` 和 `WorkspaceConfig` 类型声明。

大单透视顶部统计条按**主动方向**口径：委托聚合下同一笔成交的买 / 卖委托金额相等，直接相减会让净额恒为 0（甚至 `-0`）；因此「大单净额 / 大单买 / 大单卖」取主买与主卖金额之差 / 各自金额，与下方「主买 / 被买、主卖 / 被卖」比例条同口径。区间内无大单时买入 / 卖出成本回落到当日均价（title 标注），不再留空值。 左栏按容器宽度比例在 288–330px 之间收缩，到 288px 后固定（下限取头部日期控件 + 筛选下拉 + padding 的最小需求，避免筛选下拉过界），列内文字 `nowrap` 且保持 4px 间隙；图例说明文本与右侧开关 / 方向筛选同心对齐。共享日期触发器按「日期文字 + 图标 + padding」收窄到 104px，历史分时与大单透视同款同步。 午休合并标签 `11:30/13:00` 以 `/` 中心按 SVG 实际字形边界（`getExtentOfChar`）严格对齐中间刻度，不依赖字体度量估算。 图表顶部的区间开关与方向筛选置于顶部留白（`0..top=40`）**正中**（中心 20px），与图例文本同心，上方留白 7px、与价格线起始间隔 7px。

URL 辅助解析支持 `?mode=candle&period=1w&theme=dark&panes=5&ma=5,20,60&historical-intraday=2026-11-12` 等参数；白名单外的值会回退默认，不会写入未出现的键。

### 资金博弈副图（FUNDGAME）

分时专用扩展副图，注册在 `subplotIndicatorIds()` 中，通过副图下拉或 `chart.setSubplotIndicator(1, 'FUNDGAME')` 切换；K 线下显示「资金博弈（仅分时）」。四条曲线为**每分钟各档成交额**（元），共用同一纵轴：

| 档位 | 划分条件（满足任一高档条件即归该档） | 颜色 |
|---|---|---|
| 小单 | <100 手 或 <5 万 | 绿（`down`） |
| 中单 | 100~600 手 或 5 万~30 万 | 蓝（`chipLoss`） |
| 大单 | 600~2000 手 或 30 万~100 万 | 黄（`avg`） |
| 超大单 | ≥2000 手 或 ≥100 万 | 红（`up`） |

算法在 `algorithms/fund-game.ts`（纯函数、SSR 安全、`pure` 子入口导出）：`fundTierOf(t, mode)` 支持 `max`（默认，双口径取较高档）/ `min` / `lots` / `amount`；`fundGameByMinute(trades, points, tradeDate, mode)` 按分钟聚合，竞价 / 盘后成交归入首 / 末分时点。数据取当日逐笔 `trades`（`volume` 单位为股，1 手 = 100 股）。示例数据为高价股、逐笔拆分较细，默认 `max` 口径下小单档无成交；接入真实 / 低价股数据或切到 `min` 口径可见四档起伏。

### 分时区间统计

分时模式下工具栏「分时统计」按钮（**仅单日分时可用**）**默认统计可视区最右侧点位向前 1 小时；若界面上有可见的分时定位点（单击定住且在可视区内），则左端改取该定位点，否则保持默认 1 小时**（60 个交易分钟；全量视口时为尾盘 14:00–15:00，左端不越过可视区左边界，数据不足时退化为全部可用点），在分时图上框出一段分钟区间，两侧红色手柄可拖动调整起止；× / Esc / 再次点击关闭，切到 K 线或换数据自动关闭。它与 K 线区间统计（页头汇总）**互不干扰**。

默认选区效果（最右侧 1 小时）：

![分时区间统计默认选区](docs/images/intraday-range-default.png)

开启时**右侧栏整列让位给统计面板**（盘口 / 交易明细隐藏），关闭后自动恢复：

| 区块 | 内容 |
|---|---|
| 主力净额 | 大于50万档主动买 − 主动卖（大字，涨红跌绿） |
| 四档资金 | 大于50万 / 30~50万 / 10~30万 / 小于10万，按单笔成交金额分档，红买绿卖双向条 + 净额 |
| 指标网格 | 区间涨幅、主力买入、主力卖出、流通市值、区间成交、总成交 |

口径在 `algorithms/intraday-range-stats.ts`（纯函数、`pure` 子入口导出）：主动买（B）/ 主动卖（S）计入四档，无方向成交（N：集合竞价 / 盘后）只计入成交额；区间涨幅为终点价相对起点价。示例数据为高价股、逐笔拆分较细且小额成交多为无方向，四档中小额档可能为 0；接入真实逐笔数据后四档都会有数值。

API：`stock-chart.setIntradayRange()`（不传参 = 整段分时，传 `null` 关闭）、`getIntradayRange()`、`setSideStats(html | null)`；事件 `intraday-range-change` 携带 `range` 与 `stats`。

**K 线区间统计同步**：K 线框选区间时，右侧栏用**同款卡片**展示「K 线区间统计」（区间涨幅大字、四行相对昨收的价格偏离双向条、周期 / 换手 / 成交量 / 成交额 / 大单净额 / 涨跌额），页头保持常规行情数据（随 hover / 定住联动），不再显示区间汇总；K 线模式下**整列右栏（含上方筹码峰）全部让位给该卡片**：布局层用独立于 `chipsEnabled` 的 `sideStatsActive` 状态强制右列从 y=0 占满全高、筹码峰不参与布局，因此不受「筹码峰」按钮开关影响；关闭选区后侧栏与筹码峰按原布局恢复。两套选区互斥（切模式时各自自动关闭），由同一套侧栏状态机择一展示；**选区视觉规范也同源**（`elements/range-visual.ts`）：淡红底 + 2px 红色实线边框 + 红色手柄 / 标签 / 关闭按钮，K 线只额外保留视口裁切虚线与手柄 hover 反馈。

### 历史分时播放

历史分时覆盖视图工具栏点「播放」进入回放模式（若「历史明细」正展开，会先自动收起，否则播放条在展开态被隐藏），底部出现独立控制条：**播放 / 暂停、可拖动进度条、当前模拟时间 / 15:00:00 终点、倍速菜单（1 / 3 / 10 / 30 / 60 / 120 倍，默认 60）、退出播放**。

播放按**分时点 + 帧**推进：每个分时点（1 分钟行情）再细分为 **20 帧，即每 3 秒（行情时间）画一个点**，与 Level-1 行情 3 秒快照节奏一致；倍速语义为「1 真实秒播放 N 秒行情」——1 倍速每 3 真实秒一帧、60 倍速每真实秒 20 帧（一分钟）、120 倍速每真实秒 40 帧，序列自身跳过午休。每帧快照由算法层 `createIntradayReplay(points, trades)`（`algorithms/intraday-replay.ts`）按当日逐笔生成：最新价取截至该秒的最后一笔成交价（分钟末笔锚定为分时收盘价，第 20 帧与分时点逐字段一致、不跳变），量额为分钟内累计，均价按累计额 / 累计量。播放引擎经 `stock-chart.setPlayhead(index, partial)` 驱动，控制条与行情条时间均为 `HH:MM:SS` 且同帧更新：

- 分时价格线 / 均价线末端与成交量 / 成交额柱按每 3 秒一帧逐步推进（当前分钟取分钟内快照）；**大单净额**副图通过注册描述的可选 `livePoint()` 提供分钟内实时值（上一分钟当日累计 + 本分钟截至该秒的大单主动买卖额，归属规则与整分钟统计一致，末帧与整分钟值相等），同样逐帧推进；其余没有实时值的副图（MACD 等）只绘制已走完的分钟，避免提前泄露整分钟数据；右侧留白，**x 轴与纵轴仍按全日计算**，推进时不缩放、不跳动；
- 行情条、逐笔明细、副图竖线随播放时刻联动（复用 `CROSSHAIR_CHANGE`）；播放期间由播放头独占光标，鼠标 hover 不覆盖回放时刻；
- **播放中控件可点击**：播放时控制条与右侧盘口每 3 秒一帧更新，但播放键图标只在播放 / 暂停 / 重播状态变化时替换（图标 `pointer-events: none`），盘口组件数据更新只刷新档位行、不重建标题栏，保证按下与抬起之间按钮节点不被替换（否则浏览器不触发 click，表现为无法暂停、五 / 十档与量 / 额切换失灵）。
- **播放体验**：播放不涉及竞价——开始播放自动关闭竞价段并禁用竞价按钮，退出播放（或播放中换交易日 / 关闭视图）后恢复原状态；控制条**只占左侧主 / 副图列**：开始播放时经 `stock-chart.setBottomInset(64)`（布局层 `LayoutHints.bottomInset`）让左列主副图在底部让出 64px，右侧盘口 / 交易明细栏仍占满全高，控制条经 `getBottomInsetRect()` 放进该预留区、宽度止于右侧栏左缘，退出播放取消预留；控制条内部经 `getTimeAxisRect()` 与分时图时间轴左右端严格对齐——上行进度条（thumb 中心行程 = 时间轴宽度，第 i 分钟对应 `xForIndex` 第 i 格，进度圆点与图上竖线同位，悬停显示对应时刻），下行左侧「圆形播放 / 暂停 / 重播按钮 + 当前时间 / 15:00:00」、右侧「1× ~ 120× 倍速分段按钮 + 退出播放」，两端分别与进度条起止对齐；窄宽度时收起终点时间与退出文字；布局变化时自动重新对齐；行情条每项按 `ch` 定宽不再显示时间槽，成交量额为 0 也不推动相邻项；收盘竞价分钟统一显示 15:00:00；时间显示「当前时间 / 15:00:00」的斜杠独立成元素，两侧间距由 flex `gap: 6px` 统一（此前斜杠与终点时间挤在同一元素里只有一个空格，且当前时间固定 `8ch` 宽留下约 10px 尾部空白，实测左右为 16px / 3.4px 明显不对称），当前时间改用 `tabular-nums` 保证宽度恒定、播放时不抖动，窄屏收起终点时间时同步隐藏斜杠。
- **右侧栏与分时主图同构**：`<depth-book>` 作为 `slot=side`，逐笔放进同款 `.card.tape-in-side`「交易明细」卡片经 `attachDetailCard()` 挂入 mini 的 `tradeHost`，颜色 / 行高 / 标题行完全复用主图样式；由 mini 自身的 `syncSideBars()` 按主图同一算法把除不尽的余数均分给 4 条标题 / 表头行（`--sw-bar-h`，零头给买卖分隔 `--sw-split-h`），保证底部明细恰为整数行、不露半行（覆盖视图对逐笔表头的固定高度在此放开）；点击明细卡片与主图一样一级展开 / 收起。
- **右侧栏同步**：播放帧（`onFrame(index)`）按当前时刻过滤逐笔明细（只显示该时刻之前的成交），并用算法层 `orderBookAt(orders, hhmm, lastPrice)`（`algorithms/order-book.ts`，复用 `stepOrderBook` 同语义）回放该时刻的挂单簿，再**按该分钟现价撮合**剔除已越价的挂单（示例委托流只保证收盘簿一致，不撮合会出现卖 1 < 买 1），**直接交给分时主图同款的 `<depth-book>` 组件渲染**（五档、量柱、单位切换、主题着色全部同源，隐藏全景入口）。**鼠标划过分时图时盘口同样按划过的时间点回放**，移出回到收盘；播放期间光标由播放头独占、盘口由播放帧驱动。结果按分钟缓存。退出播放 / 切离视图时 `onFrame(null)` 恢复收盘盘口与全量逐笔。

- 播放头状态由 `ChartContext.setPlayhead()` 单一真源管理，退出播放或切离历史分时视图时清除（`disposeIntradayMini` 销毁控制条与 rAF）。
- **定位联动**：单击定住历史分时某分钟后，右侧栏呈现**与鼠标划过同款效果**：逐笔明细高亮该分钟并滚到可见区、盘口按该分钟现价回放挂单簿（与行情条、页头同口径）；hover 别处时高亮与盘口优先跟随光标，移出图表后回落定位点，清除定位则清除高亮并回到收盘盘口。逐笔数据不截断，仍可查看全天明细。

### Level-2 数据缺失时的降级

**Level-2 数据 = `depth`（十档盘口快照）与 `orders`（逐笔委托事件流）**，两者在 `manifest.provenance` 标记为 `level2-licensed`；`depthFull`（十档全景）与 `depthScenarios`（盘口场景）随之派生。其余 `bars` / `intraday` / `auction` 为公开或 L1 数据，`trades` 由分时分钟量额运行时派生（示意委托号），缺 L2 时仍可用。

| 受影响模块 | 依赖 | 缺 L2 时的响应 |
|---|---|---|
| `depth-book` 十档盘口 | `depth` | 侧栏显示「十档盘口需 Level-2 行情 / 当前数据源未提供 L2 盘口快照」，不留空白 |
| 覆盖视图「全部挂单」 | `orders` | tab 置灰并标注「需 Level-2 逐笔委托数据」；若被程序化选中则回退到逐笔明细并轻提示 |
| 覆盖视图「全景盘口」 | `depthFull` | tab 置灰并标注「需 Level-2 十档全景数据」；直接进入时显示「全景盘口数据未就绪」并回退 |
| 副图「总买总卖」BUYSELL | `orders` | 曲线留空，信息栏显示「总买总卖（需 L2 委托数据）」 |
| 盘口场景切换 | `depthScenarios` | 无场景数据时不触发切换，保持原始盘口 |

**不受影响**：分时 / K 线主图、竞价段、筹码分布、画线、K 线与分时区间统计、大单透视、历史分时、逐笔明细、资金博弈 FUNDGAME、页头涨跌停价等（均基于 L1 或运行时派生数据）。`deriveDataset()` 在 `has('depth')` / `has('orders')` 为 false 时把相关派生字段置为 `undefined`，逐笔以 `orders ?? []` 兜底，不抛错、不产生 NaN。

### 覆盖视图页签切换

覆盖视图（逐笔明细 / 全部挂单 / 全景盘口 / 历史分时 / 大单透视）打开后，**页签以配置 `tapeSet` 为准**：工具栏「历史分时」「大单透视」按钮、日 K 双击都只写配置，若当前页签不同（如在大单透视中点历史分时，或在历史分时中点大单透视）会切到配置指定的页签；视图内页签点击先切页签再写配置，不会被打回。再次点击已处于按下态的工具栏按钮 = 返回图表。

### 分钟级 K 线交互与数据口径

- **十字线时间标签**（鼠标划过时 x 轴上的黑底标签）：分钟级显示 `MM-DD HH:MM`，与页头、x 轴静态刻度同源；日 K 及以上仍显示完整日期。此前一律显示 `YYYY-MM-DD`，分钟周期看不到时间。
- **与成交明细联动**：分钟级 K 线 hover 时，只有该根所属交易日 = 逐笔数据集交易日，才把桶起始时刻传给逐笔明细（高亮并滚动到该分钟）；跨交易日或日 K 传空，避免 5 个交易日里同名 `HH:MM` 错配。K 线模式右侧栏按设计显示筹码统计，逐笔明细在分时 / 历史分时视图中可见；**双击分钟 K 可直接打开该根所属交易日的历史分时**（周 / 月 / 季 / 年 K 不响应，避免周期末日语义歧义）。
- **盘后成交口径**：`afterHours` 逐笔（如 11-13 的 8 笔 / 1400 手）在成交明细里完整展示，但按行情惯例不计入分时 / 日 K / 分钟 K 的量额与开高低。已逐日核对：5 个交易日 × 6 个周期的量额与分时点、日 K 完全闭合；逐笔分钟汇总（不含盘后）与分钟 K 每根一致；页头、副图信息栏、区间统计的量额与 K 线同源（如 5 根 5m 区间 56.3 万手 / 8.08 亿元 = 覆盖 25 分钟逐笔汇总）。

### 大单透视副图

大单透视的价格图下方副图可切换：**成交量 / 成交额 / 大单净额 / 资金博弈 / 量比 / MACD**（副图标题行左侧下拉，配置项 `bigOrderSubplot`，URL `?bo-sub=bignet`，切换交易日保持选择）。序列由 `algorithms/day-subplots.ts` 的 `daySubplotSeries()` 计算，与主图副图同口径：

- 成交量 / 成交额：每分钟柱，按与上一分钟价格比较着色；
- 大单净额：当前筛选门槛下的**主动方向**净额（主买大单额 − 主卖大单额，`bigOrderActiveNetByMinute`）按分钟累计，0 轴之上红、之下绿；全天累计值即统计条「大单净额」。不能用委托口径（同一笔成交的买 / 卖委托金额相等，全天累计恒约为 0）；
- 资金博弈：小单 / 中单 / 大单 / 超大单每分钟成交额（与主图资金博弈一致，需传入交易日匹配分钟）；
- 量比：当日每分钟均量 ÷ 前 5 日每分钟均量，基准线 1；
- MACD：以分钟收盘价计算，参数随工作区 `macd` 配置（默认 12 / 26 / 9）。

标题行右侧读数：悬停时为悬停时刻，否则为选中时刻，再否则为最后一分钟。

### 分钟级 K 线

1 / 5 / 15 / 30 / 60 / 120 分钟 K 线由 `algorithms/minute-bars.ts` 的 `buildMinuteBars()` 推导（`buildBars` 统一入口调用）：

- **数据范围**：使用最近 5 个交易日的多日分时（`intradayMulti`），单日只够 2 根 120 分钟 K；缺多日数据时退回当日分时。每日按交易时段分桶（上午 / 下午各自独立、绝不跨午休，11:30 / 15:00 收盘点归入所在时段最后一根），每日 240 / size 根，label 为桶起始时刻（09:30、09:35 … 13:00 …）。
- **分钟内开高低**：分时点每分钟只有一个价格，直接做 OHLC 会让 1 分钟 K 全是一字线。现按逐笔推导：收 = 分时价；开 = 本分钟首笔成交价（无成交取上一分钟收，当日首根为开盘集合竞价价）；高 / 低 = 开、收与本分钟逐笔的极值。逐笔归属与历史分时播放同口径；缺逐笔的交易日按「开 = 上一分钟收」推导。
- **昨收与涨跌**：当日首根取该交易日昨收（可处理除权），其余取上一根收盘；涨跌 / 涨跌幅 / 振幅相对昨收。各日量和与日 K 闭合、末根收 = 当日收盘。
- **页头第二行**（鼠标划过）：时间带交易日（如 `2026-11-13 14:09`）；开 / 高 / 低为本根；**量比**为标准量比（当日截至本根的每分钟均量 ÷ 前 5 日每分钟均量，副图「量比」同源）；换手 = 本根量 ÷ 流通股本（单根常 < 0.01%，按量级保留 3 位小数）；**涨停 / 跌停按该交易日昨收**计算（而非上一根收盘）。时间轴与 K 线区间统计的起止同样带日期；大单净额按交易日分别用当日逐笔分桶。

### 信息栏数值样式对齐

页头第二行之外的所有信息栏数值（历史分时行情条、副图信息栏、大单透视统计条 / 副图读数 / 悬停卡片、分时与 K 线区间统计卡片）统一遵循同一套规范：

- **标签**：`--sw-muted` 中性灰、常规字重；**数值**：`font-variant-numeric: tabular-nums`、字重 500（24px 主数值 600，与大单净额一致），涨跌走 `--sw-up` / `--sw-down`、平盘 `flat` 走 `--sw-muted`，全部随主题自动换肤。
- **副图信息栏**：标签不再跟随指标色 / 涨跌色（原 `MA5`、`量` 等标签与数值同色），数值仍按指标色（`--sw-avg` / `--sw-chip-loss` / 涨跌色）显示。
- **区间统计**：次要数值由浏览器默认粗体 700 改为 500，主数值 24px/600，与大单透视统计条对齐。
- **大单透视**：`bo-kv`、`bo-cost` 数值字重统一 500；统计条 / 副图读数 / 悬停卡片的平盘 tone 统一返回 `flat` 并显示中性灰（原为空类）。
- **读数定宽**：大单透视副图读数数值 `min-width: 6.5ch` + 右对齐，MACD 的 `—` 与 `-0.408` 等宽度不同的值不再推动后面的 DIF / DEA 项。

各容器保留原有定宽槽与对齐方式（页头 / 历史行情条 / 副图信息栏各有 `ch` 槽位），数值变化时不会跳动。

### 架构一致性

整体架构按「分层依赖 / 单一真源 / 事件解耦 / CSS 分段 / SSR 纯入口」五个维度守护，`scripts/tests/layering.test.mjs`（运行时 import 图、无循环、下层不依赖上层、生命周期模块互不耦合、pure 闭包不含 DOM / WebGL、事件名走常量）与 `scripts/tests/architecture-contract.test.mjs` 共同把关：

- **单一真源**：涨红跌绿的判断收口在 `algorithms/format.toneOf / toneUpDown`（纯函数，只返回类名，主题着色仍由各容器 CSS 自己负责）；页头、历史分时行情条、区间统计、大单透视、副图信息栏不再各自实现。周期 `periodMeta`、色板 `--sw-*`、尺寸 `LAYOUT`、格式化 `fmt*`、算法登记 `ALGORITHMS` 均为单一出处。
- **事件解耦**：`CROSSHAIR_CHANGE` 的 detail 用通用 `activeTime / follow` 字段，核心层不引用任何具体消费者；组件通过所属 `stock-chart` 的事件宿主监听，不跨实例串扰。
- **CSS 分段**：`CSS_SOURCE` 按 `@module:key` 切分，`buildWorkspaceCSS()` 按启用模块的 `cssKeys` 拼接（base 无条件）；共享样式（滚动条、区间统计卡片、下拉控件）放 base，模块私有样式留在各自段，避免跨模块选择器造成耦合。组件内嵌 `PANE_BARS_CSS`（脱离示例页可用）与工作区主题覆盖由契约测试锁定同步。
- **SSR / 纯入口**：`pure.ts` 传递闭包不含组件、工作区与 WebGL 渲染器；新增算法（分钟 K、单日副图、分钟内回放、盘中挂单簿）均为 `ALGORITHMS` 登记的纯函数。

### 缺数据的功能入口

数据集分片为空时（模块已启用但内容缺失），相关功能入口一并隐藏或关闭交互，不留下点了没反应 / 空白的入口。判定统一走 `core/data-availability.dataAvailability()`（纯函数、`pure` 子入口可导出，按实际内容而非字段存在性）：

- **工具栏**：缺竞价序列隐藏「竞价」开关组；缺多日分时隐藏「多日」下拉与标签；缺逐笔明细隐藏「分时统计」；缺历史分时索引隐藏「历史分时」（「大单透视」在逐笔明细或历史分时索引**任一缺失**时直接隐藏）；缺筹码分布隐藏「筹码峰」。模式切换、周期、均线、画线、副图数量、主题等只依赖基础数据，保持可用。
- **覆盖视图页签**：逐笔明细 / 全部挂单 / 全景盘口 / 历史分时 / 大单透视各自缺数据时页签隐藏并禁用；历史分时视图按该交易日的注入数据判定，不再误用主数据集。
- **副图指标下拉**：BIGNET / BUYSELL 需委托流、FUNDGAME 需逐笔、VOLCMP 需多日或前一日分时；缺对应数据的选项标注「暂无数据」并禁用（当前已选中的保留，曲线空白）。
- **历史分时工具栏**：缺该日竞价 / 逐笔 / 大单数据分别隐藏「竞价」「历史明细」「大单透视」；只有一个历史交易日时隐藏日期切换；播放只依赖分时序列，保留。
- **大单透视**：只依赖逐笔明细（当日 `ds.trades`）与历史分时索引（历史日 `series.points` / 注入 `series.trades`），**不依赖** Level-2 委托流 / 挂单快照；逐笔明细或历史分时索引**任一缺失**时，入口与 `bigorder` 页签直接隐藏（不再留半可用入口）；通过 URL 直接打开视图仍不报错。详见 `docs/07` 的 B 系列场景。
- **竞价**：竞价开关与竞价列按「盘前竞价节点（`phase !== 'close'`）」判定；只有盘前数据时开关可用，开启后仅加载左侧盘前列，**尾盘竞价区块（价格段 / 量柱段 / 浮层 / 灰底）自动隐藏**、主图占回该段宽度；只有尾盘数据时开关直接隐藏；开关关闭时竞价列整体不占位。详见 `docs/07` 的 A1–A4 场景。**竞价时间尺固定对标**：竞价段每个节点的宽度 = 分时主图每格宽度 × **2/3**（竞价节点密集，按此比例压缩后与主图时间轴对标，全量视口下竞价列约 156px，与原先 150px 视觉一致）。布局层按 `净宽 / (全量序列点数 + 竞价节点数×2/3)` 解出基准每格宽度，再据此分配竞价列与尾盘竞价区块；因此**滚轮 / 方向键 / 拖拽缩放视口不改变竞价空间比例**，只有组件整体宽度变化时才同比缩放；竞价列钳制在组件宽度 40% 与最小 32px 之间避免挤压主图，视口长度变化触发一次布局重算，纯平移不改变比例。**K 线日期刻度标志**：底部时间轴带的 6 个等分日期标签各自带一条短竖线刻度标志，与 `overlayText` 的刻度取点同源。标签按实际文字半宽（日 K ≈15.5px、分钟 ≈30px）**严格居中于刻度**，不再用固定宽度估算或边界钳制；绘图区两侧的 `skipLeftLast` / `skipRightLast` 让最底一档价格数字不占用时间轴带，避免两端粘连。

**时间轴刻度统一居中**：竞价段 `9:15 / 9:20`、连续竞价 `09:30–14:30` 半小时刻度与 `15:00` 一律以刻度线为中心标注（起点 / 终点不再做左右贴边特例），午休合并标签 `11:30/13:00` 以 **`/` 中心**对齐 11:30 与 13:00 两刻度的中点（中间的 `||`），按 11px system-ui 实测偏移 29.3px 定位，而非整串半宽。
- **筹码峰**：缺筹码分布时筹码峰右列（图形 + 统计面板）整列不占位，**K 线主图直接占满画布**；`chip-pane` 空快照守卫与统计面板清空作兜底，不再因读取 `ratios` 抛错。

各类数据缺失组合（35 个场景）下工具栏、右侧栏、覆盖页签、副图指标、历史分时按钮与布局宽度的完整矩阵，见 [`docs/07-数据缺失场景与界面表现.md`](https://github.com/lfire/stock-trade/blob/main/docs/07-数据缺失场景与界面表现.md)。

### 缺数据降级

分时图右侧栏按「逐笔明细」与「挂单快照」两类数据的实际内容判定可用性（纯函数 `core/side-data.sideDataAvailability`，可从 `pure` 子入口调用；`setDataset` 会把缺省字段归一化为 `[]` / `{}`，故按长度与档位内容判断，不看字段是否存在）：

- **缺逐笔明细**：逐笔明细功能区留白（`tradeHost` 隐藏），盘口正常。
- **缺挂单快照**：盘口功能区留白（`depth-book` 隐藏，不显示空态提示或占位行），逐笔明细占满侧栏。
- **两者都缺**：分时主图与历史分时迷你图的右侧栏**整列隐藏**（`LayoutHints.sideHidden` → 右列宽 0、`sideRect = null`），主图占满画布；覆盖视图相关页签自动置灰，内容区显示 0 条，竞价、播放、副图与画线等功能不受影响，全程无报错。
- 历史分时迷你图的盘口由该日委托流回放（`dataset.depth` 恒为空），因此由视图用 `setSideAvailability({hasTrades, hasDepth})` 显式声明；主图由 `detailData` 自动判定。区间统计激活时仍保留右列显示统计面板。

### 信息栏防跳动

所有标题栏 / 信息栏的数据项均采用**定宽槽位 + 等宽数字**，hover、播放推进、门槛或档位切换时数值内容变化不会推动相邻项：

- 页头第一行：当前价 84px、涨跌额/幅 56px、`至今 / 周期` 数值 7ch（用 `visibility` 保留占位，不显隐重排）；日期时间 104px、MA 实时值 52px；第二行指标按 `m.width`（ch）或默认 76px 定宽。
- 历史分时行情条：6 项固定顺序「价格 / 涨跌 / 均价 / 幅 / 量 / 额」，不含涨停跌停与时间槽；标签统一 2em、值统一 8ch，形成规整列。以 `.hist-quote` **自身可用宽度**（容器查询，非整条 toolbar）为准只允许两种排列：足够（>620px）时 1 行 6 项，不足时 2 行各 3 项，由显式 `grid-template-columns` 保证不出现其他排列；极窄（≤320px）只压缩字号 / 间距 / 值宽（`--hq-w` 变量覆写）而不改变排列；播放控制条当前时间用 `tabular-nums`，`/` 两侧 `gap: 6px` 对称。
- 主图副图信息栏：每个数值按 `ch` 定宽；大单透视副图读数数值 `min-width: 6.5ch + 右对齐`，门槛 / MACD 参数注释 `min-width: 9.5ch`（`(≥30万)` → `(≥1000万)` 不再推动累计净额）；悬停卡片固定 132px，长数值省略。
- 盘口：标题栏档位按钮固定 42px（`5档` / `10档` 同宽），列头与数据行按 `grid-template-columns: 40px 1fr 1fr 1fr` 固定列，量柱宽度变化不影响价格 / 量 / 笔数列；区间统计卡片用 `grid` 固定列。

浏览器以相对坐标扫描多组状态（日 K / 5m / 分时 / 历史分时各 3~5 个 hover 点、播放 5 个进度点、门槛 4 档、盘口档位与单位切换、4 个区间、悬停卡片 4 个时刻）逐项比对：除不同指标切换时数据项数量本身变化（预期）与量柱宽度（数据可视化）外，所有数据项位置与宽度恒定。

### 页头明细着色

页头第二行的数值按「涨红跌绿」（A 股口径）着色，规则收口在 `price-pane.overlayText()` 的 `toneOf()`：

- **开 / 高 / 低**（K 线）：相对该根前收（日 K 昨收、分钟 K 上一根收盘，与第一行涨跌幅同一基准）——高开、高于前收显示红色，低开、低于前收显示绿色，持平保持常规文字色。分时模式的「高 / 低」相对该交易日昨收同样着色。
- **数值槽与缺失数据**：所有信息栏数值统一 76px 右对齐（可容纳「7251.1万股」等长成交量），同列标签字数不同时由 `margin-left:auto` 把数值推到列右端，上下严格对齐（`tabular-nums`），K 线明细不再按字段单独设 `width`，与分时 / 历史分时同款 4+4 网格严格上下对齐；流通股本缺失 / 为 0 时「换」由 `fmtTurnover()` 统一显示 `-`（量比无值同样 `-`），不出现 `Infinity` / `NaN` 也不报错。
- **均**（分时 / 历史分时）：恒与图中均价线同色，由 `--sw-avg`（`PALETTE.avg`）单一色板变量控制，与历史行情条「均价」同款；`tone: 'avg'` 写入页头数值 className，默认（muted）态也不弱化为灰色，浅色 `#F0A020` / 深色 `#F0B429`。
- **量比**（K 线明细统一标签；日 K 及以上为「本根量 ÷ 前 5 根均量」，分钟 K 与分时为标准量比）：以 1 为界，大于 1（放量）红色、小于 1（缩量）绿色。
- **量 / 额**：K 线随本根阴阳（收 ≥ 开红、否则绿），分时随现价相对昨收的涨跌方向。
- **换手率**：无明确涨跌基准，保持中性色，避免整行全部彩色。
- **涨停 / 跌停**：维持原有红 / 绿。

`HeadMetric.tone` 经 `head.ts` 写入数值节点的 className；未 hover 的默认态只弱化中性项，已着色的红绿数值仍保留，不会整行变灰。

### 页头涨跌停价

历史分时主页头汇总在「低」之后展示**均价**（末点 `avgPrice`，缺失时按成交额 / 成交量兜底）；分时主图、K 线主图（含鼠标划过 / 单击定住）、历史分时（主页头汇总与覆盖视图工具栏行情条）都在明细行追加**涨停价 / 跌停价**两项，涨红跌绿着色。口径由 `algorithms/price-limits.ts` 的 `limitPricesFor(preClose, symbol, name, rate?)` 统一：比例优先取注入的 `manifest.limitRate`，否则按标的代码 / 名称判定（主板 10% / 创业科创 20% / 北交 30% / ST 5%）；基准昨收在分时取当前显示交易日、K 线取当前 K 线的 `preClose`（前一根收盘）、历史分时取该交易日 `preClose`，因此 hover 到不同 K 线或切换历史交易日时会随数据点联动。

### 下拉样式统一

所有下拉（工具栏「多日 / 周期 / 副图数量」、副图信息栏指标、大单透视「筛选」与副图下拉）共用 base 段的统一自绘箭头：去掉系统原生箭头，`padding-right: 24px`，箭头右缘距边框 10px（两个 4px 渐变三角，水平 `calc(100% - 14px) / calc(100% - 10px)`、垂直居中），颜色随 `--sw-muted` 自动适配明暗主题；组件内嵌的副图信息栏样式同步同源。

下拉**不保持激活样式常亮**：常态为普通灰底 / 灰边 / 默认文字色，仅在 `:hover`、`focus-visible`（键盘聚焦）、`:active` 时显示淡蓝底 + 蓝边蓝字（`--sw-select-active-bg` 为单一真源），选完或移开即恢复；无边框的副图信息栏下拉在操作时只给淡底，保持轻量。工具栏按钮（分时 / K 线等）的选中态仍常亮以指示当前模式。

### 滚动条样式统一

全工程所有**可见**滚动条统一为细滑块：8px 宽、透明轨道、`--sw-muted` 45% 滑块（hover 70%）。单一真源在 `WORKSPACE_CSS` 的 base 段（`scrollbar-width: thin` 用 `:where()` 降低优先级，配合 `stock-workspace ::-webkit-scrollbar` 规则），颜色由 `applyScrollbarTheme` 写在主题根元素的 `scrollbar-color` 继承。K 线 / 分时区间统计的右侧统计栏与大单透视左侧栏因此完全一致。虚拟滚动容器（逐笔明细 `.view`、覆盖视图列表 `.cover-scroll` / `.pano-list` / `.hist-tape-scroll`）刻意隐藏原生滚动条、不产生可见滚动条，保留原有隐藏规则。

---

## 宽度自适应

`<stock-workspace>` 根元素为块级、`width: 100%`，在 **[640, 1600] px** 范围内随容器宽度自适应：低于 640 钳到下限、高于 1600 钳到上限，超出范围不再伸缩。`stock-chart` 宽度 100% 并由 ResizeObserver 触发布局重算；`main-canvas-layout` 按固定宽度扣除右侧栏（分时 210、K 线筹码峰 170）、按时间尺比例扣除竞价列，**剩余宽度全部分给中列主图 / 副图**，因此增加或压缩宽度只作用在分时曲线 / K 线绘制空间，侧栏保持定宽。绘图区另有最小宽度保护（`plotWidth` 下限 60、布局层 mainW 下限 120），极窄时不溢出。

分时 / K 线、覆盖视图、历史分时等界面共用同一套布局算法。

**页头左右各两行**：工具栏下方只有一个信息区行，左右各占两行——**左侧两行**（第一行：模式 / 日期与四色图例；第二行：`涨停` / `跌停` 在前、MA 实时值在后；共用两列网格，图例与 MA 同起点对齐）与**右侧两行**（分时 / 历史分时统一为 8 项固定顺序「高 / 低 / 均 / 开 / 量 / 额 / 换 / 收」；K 线明细为「开 / 高 / 低 / 收 / 量比 / 换 / 量 / 额」，「收」取该根收盘价、与开 / 高 / 低同基准涨红跌绿（同为 4+4 两行），按 4+4 共享列宽网格上下对齐；价格类相对该交易日昨收涨红跌绿、量额随涨跌方向、换手率中性。分时「收」为当前收盘价，序列尚未走到 `manifest.session` 收盘时刻时显示 `-`；历史分时取当日收盘价）；行间不画分隔线，仅工具栏与信息区之间保留分界。日期固定槽位只放 `YYYY-MM-DD`，带时刻（分时 hover / 分钟 K / 区间统计）时自动放宽且宽度稳定，不被省略；左右两行信息区共用同一套文字口径（11px/1.4、`--sw-muted`、`tabular-nums`，数值 500 字重 + 红绿着色），四色图例同口径且仅在日 K 显示；各行高度恒定，宽度变化不影响布局、极窄时只影响「+N」收纳数量，页头与图表起点不再跳变（实测 K 线 / 分时 640–1600px 页头恒 98px）；左右两行共用同一套行高与间距（基线严格对齐）；K 线 MA 实时值按实际剩余空间动态让位，空间足够时始终显示。`.hdr-row + .hdr-row` 的整组换行降级契约仍保留。

**指标溢出收纳**：指标行不再换行撑高页头。`src/workspace/metrics-overflow.ts` 以 `.head-line2` 分配到的剩余宽度为稳定单行基准，按实际宽度平衡把指标分到两个 `.metric-row`，都放不下时把尾部指标移入「+N」浮层，宽度恢复按原顺序放回；浮层挂在 `#head-metric-list` 内，`renderHead` 动态重建指标或更新数值时仍能覆盖两行与浮层里的项（实测 hover 后均 / 量 / 额 / 换同步刷新）。`head.ts` 把 `涨停` / `跌停` 单独渲染到 `#head-limit-values`，与右侧指标同款样式。「+N」按钮与指标等高，收纳时行高不变；极窄宽度下信息行与指标区仍不互相压叠。

**工具栏溢出收纳**：控件较多时，`.chart-tools` 不再 flex 换行成多行。`src/workspace/toolbar-overflow.ts` 按可用宽度把放不下的**尾部控件**（按钮 / 下拉 / 标签 / 分隔线）移入「更多」下拉浮层，宽度恢复后按原顺序放回；控件节点本身不重建，事件绑定、`syncAvailability` 显隐与 `normalizeSeparators` 分隔线整理照常生效。浮层角色登记在 `src/core/dom-contract.ts`，控件 `flex-shrink: 0` 避免被压窄后文字换行撑高页头；收纳判定用**实际子元素宽度 + margin + gap 闭环累加**，保证内容总宽不超过工具栏，避免右对齐时向左溢出遮挡页头左侧行情。实测 K 线 / 分时、640–1600px 下页头恒为单行（约 45px）、无遮挡，「更多」内的区间统计 / 暗色 / 画线等功能均可正常触发。

## 组件 API

`<stock-chart>` 的公开方法（按职责分组）：

| 分组 | 方法 |
|---|---|
| 数据 / 模式 | `setDataset(ds)`、`getDataset()`、`setMode(mode)`、`setPeriod(key)`、`getPeriod()`、`setChipMode(mode)`、`setViewport({ start, end })`、`setIntradayDays(n)`、`getIntradayDays()` |
| 开关 | `setAuctionEnabled(on)`、`setChipsEnabled(on)`、`setGapsEnabled(on)` |
| 副图 | `setSubplotCount(n)`（0–5）、`getSubplotConfig()`、`getSubplotLayout()`、`setSubplotIndicator(index, name)`、`setSubplotRatio(r)` / `getSubplotRatio()` |
| 均线 / 指标参数 | `getMovingAverages()`、`setMovingAverages(list)`、`addMovingAverage(cfg)`、`removeMovingAverage(period)`、`updateMovingAverage(period, patch)`、`setMACDParams(input)` |
| 盘口 / 明细 | `setDetailData(data)`、`setDepthScenario(key)`、`setDepthUnit(unit)`、`attachDetailCard(card)`、`detachDetailCard(card, home)`、`attachCover(el)` |
| 编程式交互 | `setCrosshair(i)`、`setPointer(x, y)`、`setAuctionHover(i)`、`setClosingHover(i)`、`setHistoricalIntradayDate(date)` |
| 区间统计 | `setRangeSelection(range?)`、`getRangeSelection()` |
| 其他 | `getState()`（只读状态快照）、`getComputeMode()`、`destroy()` |

`getContext()` 返回只读门面且已标记 `@deprecated`，不属于稳定契约。所有事件均为 `bubbles + composed`，可从 Shadow DOM 冒泡到页面。

---

## 图片导出

`<stock-workspace>` 默认导出**整体界面**（页头标题栏 / 工具栏 / 行情指标 / 图形画布 / 右侧栏盘口与筹码统计 / 覆盖视图），`<stock-chart>` 单独使用时导出图形画布：

```js
const ws = document.querySelector('stock-workspace');
await ws.exportImage({ scale: 2 });                  // 整体界面 PNG dataURL
await ws.downloadImage('行情界面.png', { scale: 2 }); // 下载整体界面
await ws.copyImage({ scale: 2 });                    // 复制整体界面到剪贴板（返回 boolean）
await ws.exportImage({ scale: 2, scope: 'chart' }); // 只要图形画布

const chart = document.querySelector('#chart');
await chart.exportImage({ scale: 2 });                // 独立组件：仅图形画布
await chart.downloadImage('K线.png');
```

| 选项 | 默认 | 说明 |
|---|---|---|
| `scale` | `2` | 相对 CSS 尺寸的导出倍率，钳制在 1–4 |
| `scope` | `'workspace'` | workspace 专用：`'chart'` 只导出图形画布 |
| `background` | `null` | 额外底色；默认使用界面自身背景 |
| `includeOverlay` | `true` | 图形画布是否合成浮层文字 |
| `format` | `'png'` | `'png'` 或 `'jpeg'` |
| `quality` | `0.92` | 仅 JPEG 有效 |

实现：图形部分由 `composeChartImage()` 把 WebGL 画布与浮层 `span` 合成到 2D 画布（渲染器启用 `preserveDrawingBuffer`，导出前等一帧渲染）；整体界面由 `composeWorkspaceImage()` 把工作台 DOM 用 **data URL SVG + foreignObject** 渲染为界面底图，再把图形位图按坐标贴回，并把叠在画布上方的右侧栏 / 覆盖视图 DOM 区域按坐标复原。SVG 必须用 data URL（blob URL 会让画布被 taint）；`<canvas>` 换占位 / `<img>`，`<select>` 换成同尺寸文本。分时 / K 线区间统计选区浮层与画线层也标记为画布上层 DOM 一起导出：整块贴回前把**中性白 / 浅灰（暗色主题下为中性深色）背景**透明化、淡红等偏色底色改为半透明，只让红色选区框、淡红底、手柄、文字与画出的线条叠回图形上，不会盖掉曲线；下拉框的 CSS 渐变箭头随计算样式复制，浅色 / 暗色主题、覆盖视图（历史分时 / 大单透视）与右侧栏 Shadow DOM 内容都按界面当前状态导出。覆盖视图的虚拟列表（大单透视 `.bo-list` / 逐笔明细 `.view` 等）滚动位置是运行时状态，`cloneNode` 不会保留——导出时按选择器配对冻结当前可见窗口，避免「区间」模式下命中的红色高亮行滚出画面而丢失。零第三方依赖、无外链资源。

**右键复制**：浏览器对画布的原生「复制图片」只会复制裸 WebGL 位图（没有任何文字、页头或侧栏），因此图表区域的右键菜单由组件接管，提供「复制完整界面图片」「下载完整界面图片」「下载图形画布」三项；在组件内按 Ctrl+C（且无文本选区）也会复制整体界面 PNG。剪贴板不可用时自动降级为下载；选中有文本时仍按原样复制文字。

限制：不含 hover 弹层；下拉框显示为当前选中文本；`copyImage()` 需 HTTPS 与剪贴板写权限（失败返回 `false`）；SSR / 无 WebGL 环境下 `exportImage()` 返回空串。导出图使用系统字体。

导出的整体界面示例：

![整体界面导出示例](docs/images/workspace-export.png)

分时模式同样包含页头、工具栏、价格/时间刻度与右侧栏；覆盖视图里的历史分时 mini 也通过自身的浮层合成位图导出，坐标刻度不会因 DOM 浮层去重而丢失：

![分时整体界面导出示例](docs/images/workspace-export-intraday.png)

打开分时统计并画线时，选区与线条同样在导出图上：

![选区与画线导出示例](docs/images/workspace-export-range-drawing.png)

大单透视「区间」模式（左侧命中行淡红底与中间区间竖带都在图上）：

![大单透视区间导出示例](docs/images/workspace-export-bigorder.png)


## 状态快照（导出 / 导入）

状态 JSON **只记录界面操作，不携带详细行情数据**（约 2–5 KB）：`identity` 记录股票代码与交易日，`config` / `chart` / `ui` 记录操作后留下的状态，`modes` 记录分时 / K 线两种模式各自常驻的运行时状态。

**单次操作状态内存常驻**：在分时图上画线、框选分时统计，切到 K 线（同样可画线、框选区间统计），再切回来，两侧的画线、选区、视口、定位等都会原样恢复；这些按模式分域的状态由 `src/elements/mode-state-store.ts` 按组件实例用 `WeakMap` 保存，`src/core/mode-state.ts` 定义契约。导出时会带上 `modes.intraday` / `modes.candle`，导入后在两种模式间切换即可重现。

**历史分时**：mini 图表的缩放与左右平移（视口）按 workspace 实例 + 交易日由 `src/workspace/historical-view-state.ts` 用 `WeakMap` 内存常驻——切页签、返回图表、切主图模式销毁 mini 前保存，切回来重建后恢复；仓库在 mini 的 `viewport-change` 事件上**实时记录**缩放 / 平移（按 mini 实际渲染的日期保存，不受模式按钮先清空 `historicalIntradayDate` 影响），并保留「最后一次查看的日期与视口」作为回退；因此点工具栏分时 / K 线按钮、返回图表、或再次进入页签落到最新交易日时，仍会回到上次查看的日期并恢复缩放与拖动位置。即使当前不在历史分时页签，导出也会回退读仓库把该状态带走。`ui.activeSet` 记录覆盖视图实际激活页签（不再只靠 `config.tapeSet` 判断，避免在历史分时里选中的日期被误清）；`config.historicalIntradayDate / historicalAuctionEnabled / historicalTapeExpanded` 记录日期、竞价列与明细展开；`ops.historical` 记录覆盖视图内独立 mini 图表的缩放视口 / 十字线 / 定位，导入后在下一帧写回 mini；`ui.histScrollTop` 记录历史明细滚动，选中项以 `hist:` 前缀常驻。

**局部操作状态 `ops`**：大单透视的区间开关 / 起止 / 游标（选中的时间点）/ 日期键、画线工具面板当前激活项（颜色 / 线宽 / 线型 / 吸附）、侧栏展开态，由 `src/workspace/operation-state.ts` 统一采集与写回；`src/workspace/big-order.ts` 暴露局部状态接口。大单透视的选区与时间点在**切到别的页签再切回来**时也常驻（只在查看日期或数据集真变化时复位）；按成交量 / 按金额、周期、分时多日、副图个数与各位置指标、逐笔展示模式等都随 `config` 一起导出，导入后逐项恢复。连同逐笔 / 全部挂单 / 历史明细的选中项与覆盖视图滚动位置，所有操作状态都按组件实例常驻，并随导出 JSON 带走、导入后重现。播放进度属于瞬时动画状态，不纳入持久化。详细数据由**股票代码关联**：同标的直接用当前数据，跨标的由宿主按代码提供数据。

右键图表区域菜单新增「导出当前状态」「导入状态数据」，点击后各提供两种方式的二级选择：

- **导出**：「下载 JSON 文件」生成 `stock-state-<symbol>-<时间戳>.json`；「复制 JSON 字符串」写入系统剪贴板（无剪贴板权限时弹出可全选的 JSON 文本框，按 Ctrl+C 复制）。内容包含配置快照（模式 / 周期 / 主题 / 覆盖视图页签 / 历史交易日 / 逐笔展示模式 / 大单参数…）、图表状态（视口 / 十字线 / 定住 / 画线 / K 线与分时区间统计选区）、界面状态（覆盖视图与历史明细滚动位置、多栏列表选中集合）。
- **导入**：「选择本地 JSON 文件」打开系统文件选择；「粘贴状态 JSON 串」弹出自定义文本框，粘贴后点「导入」。两种方式都依此切换配置、画线、选区、打开的界面、滚动位置与选中项。

按股票代码关联详细数据（程序入口，组件本身不 fetch）：

```js
const ws = document.querySelector('stock-workspace');
const snap = ws.exportState();          // JSON 对象
const json = ws.exportStateJson();      // 格式化 JSON 字符串（约 12 KB）
ws.importState(json);                   // 也可直接传对象

// 导入他人状态时：状态标的与当前数据不一致，按 identity.symbol / tsCode 取对应数据
ws.setStateDataResolver((identity) => myDatasetBySymbol[identity.symbol] ?? null);
ws.setStateDataResolver(null);          // 取消解析器
```

导入时若状态标的与当前标的相同 → 直接恢复界面；不同 → 调用解析器取数据并注入，未注册解析器或未匹配到数据时**仅恢复界面状态**并提示标的差异。状态文件里的 `modules` / `preset` 不随导入应用（它们属于工程装载配置，应用会触发组件重建并丢失界面状态）；若关联到的数据 K 线数量不同，区间统计选区会按数据边界钳制。

状态数据（`version: 1`，`src/workspace/state-snapshot.ts` 定义）：

```json
{
  "version": 1,
  "generatedAt": "2026-12-04T03:00:00.000Z",
  "identity": { "symbol": "600519.SH", "name": "贵州茅台", "tradeDate": "2026-11-13" },
  "config": { "...": "WorkspaceConfig 快照" },
  "chart": {
    "state": {}, "viewport": { "start": 815, "end": 935 },
    "crosshair": null, "pinned": null, "drawings": null,
    "rangeSelection": null, "intradayRange": null
  },
  "ui": { "pickedRows": [], "coverScrollTop": 0, "histScrollTop": 0 },
  "modes": {
    "intraday": { "viewport": {...}, "drawings": {...}, "intradayRange": {...} },
    "candle": { "viewport": {...}, "drawings": {...}, "rangeSelection": {...} }
  },
  "ops": {
    "bigOrder": { "dayKey": "...", "rangeOn": true, "range": [52, 66], "cursor": null },
    "drawingUi": { "color": null, "lineWidth": null, "dash": null, "snap": null },
    "sideExpanded": false
  }
}
```

边界说明：`historicalIntradayDate` 非空会强制打开历史分时视图并压过 `tapeSet`；因此当前不在「历史分时」页签时，导出与导入都会把它清成 `null`（只在 `tapeSet === 'intraday'` 时保留），否则覆盖视图会渲染成空白历史分时视图、看不到逐笔明细与选中项。`chart.state` 中的 `pano`（数据集派生的完整盘口明细）属于详细数据，不写入状态文件。

兼容说明：v1 早期文件可能仍带 `dataset` 段或 `chart.state.pano`，导入时**忽略**（不再随状态注入数据）。导入点击后先关闭弹窗 / 文件框并显示「正在导入状态…」，解析与应用放到下一帧；状态 JSON 必须完整包含 `identity` / `config` / `chart` / `ui` 段，被截断的文本会提示「状态 JSON 解析失败：文本不完整或被截断」。

**数据缺失场景**：组件缺少某些分片数据时，对应功能会按 `dataAvailability` 自动隐藏 / 置灰（如 Level-2 委托流、历史分时、竞价等），但状态快照**不受影响**——导出只需 `identity / config / chart / ui / modes / ops`，不读取可用性判定；导入时被禁用的页签按既有降级规则回退（例如缺委托流时 `orders` 回退 `trades`），历史分时 mini / 大单视图在无数据时安全空转，不抛错。缺数据页面导出的快照导入到完整数据页面同样可正常重现并再次导出。

`state-snapshot` 事件在导出 / 导入完成时派发（`action` / `ok` / `symbol` / `dataResolved`），便于埋点。实现按模块化拆分：状态契约与序列化 / 应用在 `src/workspace/state-snapshot.ts`（数据解析器按实例 `WeakMap` 隔离），二级菜单、剪贴板复制、文件选择与粘贴弹窗在右键菜单模块 `image-actions.ts`（弹窗角色常量登记于 `src/core/dom-contract.ts`），编程 API 由 `<stock-workspace>` 暴露；不引入全局状态单例，选中集合仍按实例隔离。 各状态模块采集 / 写回局部操作状态所用的 DOM 选择器（滚动容器、激活页签、画线面板、侧栏展开、历史分时 mini）统一登记在 `src/core/dom-contract.ts`，不在模块内硬编码，保持单一真源。

## 多栏明细行选中

覆盖视图的【逐笔明细】【全部挂单】、历史分时展开态的【历史明细】多栏列表支持**多选**：点击一行高亮（浅蓝底 + 左侧蓝色竖条），**再次点击同一行只取消这一项**，其它已选项（含其它栏）保持选中。逐笔明细的【列表】与【买卖单】两种展示模式都支持。

逐笔明细的【列表】与【买卖单】是同一份数据，选中态按「数据集 + 全局记录索引」标识，两个视图**共享**：在其中一个视图选中 / 取消，切换后另一视图同步。选中集合按数据集前缀（`trades:` / `orders:` / `hist:`）分别常驻，切到全部挂单、大单透视再切回来，各自的选中项都还在。

多栏是同一条时间线的连续分段，滚动时 `setWindow()` 会重新分配每栏窗口，**同一条记录会从一栏迁移到相邻栏**。选中集合是全局的（按「数据集 + 全局记录索引」标识，不绑定具体栏），行 DOM 重建后对**所有栏**的可见行重新匹配：记录滚到哪一栏就在哪一栏保持高亮，滚出视野的项滚回时也会恢复；选中态同样随整体界面导出到图片。

主图侧栏「交易明细」不在范围内：这里点击仍是**原有的展开 / 收起明细**功能，不受选中态影响。

**架构归属**：图片导出的右键菜单与多栏行选中分别由 `src/workspace/image-actions.ts`、`src/workspace/detail-row-selection.ts` 两个生命周期模块提供（`mount` 挂持久事件并返回 cleanup、`sync` 在刷新后恢复状态），DOM 标记 / 角色 / 虚拟滚动选择器集中在 `src/core/dom-contract.ts` 单一真源，运行时状态按 workspace 实例用 `WeakMap` 隔离、不写 DOM 属性；`<stock-workspace>` 与 `detail.ts` 只负责挂载与卸载。图片合成器 `src/elements/image-export.ts` 依赖 DOM，归 elements 层，不进 `pure` 子入口。

## 事件

```js
import { CHART_EVENTS, WORKSPACE_EVENTS } from '@lfire/stock-chart';

ws.addEventListener(CHART_EVENTS.HEAD_CHANGE, (e) => {
  // e.detail: { quote, metrics, modeLabel, datetime, since, ... }
  console.log(e.detail.quote.price, e.detail.quote.pct);
});
ws.addEventListener(CHART_EVENTS.CROSSHAIR_CHANGE, (e) => console.log(e.detail.index));
ws.addEventListener(CHART_EVENTS.RANGE_CHANGE, (e) => console.log(e.detail.range?.stats));
ws.addEventListener(WORKSPACE_EVENTS.DATA_VALIDATE, (e) => console.log(e.detail.errors));
```

| 类别 | 事件（`CHART_EVENTS`） |
|---|---|
| 数据 / 状态 | `load-start`、`data-loaded`、`dataset-ready`、`chart-error`、`data-validate`（`WORKSPACE_EVENTS`）、`workspace-ready`、`workspace-config-change`、`workspace-status` |
| 页头 / 十字线 | `head-change`、`detail-data-change`、`crosshair-change`、`pinned-candle-change`（K 线 / 分时 / 历史分时单击定住的数据点）、`auction-hover`、`closing-hover` |
| 配置变化 | `viewport-change`、`layout-change`、`period-change`、`chip-mode-change`、`ma-config-change`、`macd-params-change`、`intraday-days-change`、`subplot-config-change`、`theme-change`、`compute-mode-change` |
| 缩放边界 | `zoom-limit`（K 线缩到最小级后继续缩小） |
| 状态快照 | `state-snapshot`（导出 / 导入完成，`action` / `ok` / `symbol`） |
| 交互开关 | `auction-toggle`、`chips-toggle`、`gaps-toggle`、`depth-scenario-change`、`depth-unit-change`、`depth-levels-change`、`tape-scroll`、`view-panorama`、`historical-intraday-request`、`range-change`、`intraday-range-change`（分时区间选区，携带 range 与 stats）、`depth-unit-request`（盘口单位切换请求） |
| 渲染上下文 | `webglcontext-lost`、`webglcontext-restored`、`module-mounted`（架构层反向事件，由 `ARCH_EVENTS` 登记） |
| 画线 / 帧渲染 | `drawing-change`、`drawing-tool-change`、`frame-rendered`（画布一帧渲染完成，浮层据此按稳定布局补重绘） |
| 画线 / 帧渲染 | `drawing-change`、`drawing-tool-change`、`frame-rendered`（画布一帧渲染完成，浮层据此按稳定布局补重绘） |

`detail` 的精确类型见 `StockChartEventMap` / `WorkspaceEventMap`；`emitEvent()` 是统一派发工具。框架适配层还提供驼峰回调（如 `onHeadChange`、`onRangeChange`）。

---

## 跳空缺口（K 线）

K 线主图自动检测跳空缺口并可视化。检测为纯函数 `algorithms/price-gaps.findPriceGaps()`（登记在 `ALGORITHMS`，可从 `pure` 子入口直接调用）：

- **判定**：当日 `low >` 前一日 `high` 为向上跳空，当日 `high <` 前一日 `low` 为向下跳空；之后第一根触及缺口下沿（向上）/ 上沿（向下）的 K 线记为**回补点**，未回补则为 `null`。
- **样式**：缺口价格区间画低饱和方向色带（A 股涨红跌绿，与当前主题背景预混，WebGL 未启用 alpha 混合）、上下沿虚线与缺口起点竖线；色带从缺口 K 线延伸到回补处或视口右端，已回补缺口至少保留 3 根 K 线宽；最多显示最近 6 条。色带先于蜡烛绘制，不遮挡 K 线。
- **标签**：视口内最近 3 条附「跳空↑/↓ 下沿–上沿 ·已补」文字，按方向着色，不压右侧价格刻度；标签与色带**共用同一帧价格→y 映射**（`price-pane.priceY`），缩放 / 周期切换后始终随色带移动，仅当两个标签真正重叠时才做最小 18px 避让。
- **开关（默认开）**：与「筹码峰」同形态——工具栏「跳空缺口」按钮（高亮 = 开、非高亮 = 关，与「筹码峰」按钮同形态）、`ws.config.gapsEnabled`、URL `gaps=off`、组件属性 `gaps="off"`、`chart.setGapsEnabled(false)` / `getGapsEnabled()` 均可控制；状态变化派发 `gaps-toggle`。关闭后色带、虚线、起点竖线与文字标签全部不绘制，K 线与其它功能不受影响。直接调用 `chart.setGapsEnabled()` 只改组件实例（工具栏高亮态由 `ws.config` 驱动），需要工具栏同步时请改 `ws.config.gapsEnabled`。
- **范围**：仅 K 线模式；分钟级 K 线只在同一交易日内检测，排除隔夜不连续造成的假缺口；分时模式不绘制。

浅色 / 暗色效果（示例数据注入跳空后）：

![K 线跳空缺口（浅色）](docs/images/gaps/gap-light.png)

![K 线跳空缺口（暗色）](docs/images/gaps/gap-dark.png)

缩放后标签仍随缺口带同步：

![K 线跳空缺口（缩放后）](docs/images/gaps/gap-zoom.png)

开关关闭后色带、虚线与标签全部消失：

![跳空缺口开关关闭](docs/images/gaps/gap-off.png)

## 副图指标

默认显示 3 个副图（`VOL` / `AMOUNT` / `MACD`），数量可在 **0–5** 之间调整（工具栏「副图数量」或 URL `panes=0`）。设为 0 时主图占满左列可用高度、信息栏与高度分隔条隐藏，右侧栏仍保持全高；时间轴标签与竞价价格段照常显示。**例外**：分时模式且竞价开启时，主图会让出约 25% 高度，为竞价列下半部（挂单量 / 成交量柱）预留空间，整条预留带铺与竞价列同款灰底避免白色断层；关闭竞价后主图占满。第 4、第 5 个默认隐藏，设为 4 / 5 个或直接用下拉切换即可显示。
**分时坐标刻度**：左侧价格与右侧百分比刻度按水平网格线 y 反算数值（`valueAt`），文字中心精确落在对应横线上，数值严格等于该线的价格 / 相对昨收涨跌幅；0 轴 `0.00%` 同样对齐昨收虚线。最下一档百分比的**文字中心**落在价格轴下端（值与端点严格对应），底边刚好在时间轴带上方，避开 `15:00`。 **所有副图**同样按 `subplotRows()` 与 `paneBg` 共用网格行数，每条横线都有对应刻度、数值按该副图 `makeScale`（含 `pad` 与留白）反算，文字中心精确落在横线上；最上 / 最下两档仍按既有规则处理。

**首个副图类型可编辑**：默认仍为成交量，但与其余副图共用同一套下拉；切模式不再强制改回成交量。若所选指标在当前模式不可用（如 K 线下选「总买总卖」），该副图按既有规则隐藏，其余副图与主图高度自动重排。

**高度可拖动编辑**：主图与副图之间有一条 6px 分隔条（悬停显示把手），与指针同向移动——向下拖主图变高 / 副图变矮，向上拖副图变高（占比 0.15–0.85，默认 0.5）；只调整左列主 / 副图，右侧栏不变；比例保持在当前图表实例内，切模式 / 周期 / 数据不丢失，也可用 `stock-chart.setSubplotRatio(r)` / `getSubplotRatio()` 编程读写。

| 类型 | id | 说明 |
|---|---|---|
| 内置 | `VOL`、`AMOUNT`、`MACD`、`KDJ`、`VOL_RATIO` | 成交量、成交额、MACD、KDJ、量比 |
| 扩展（已注册） | `VOLCMP` | 成交对比（与前一交易日累计量，仅分时） |
| 扩展（已注册） | `BIGNET` | 大单净额：分时为当日累计曲线，K 线为 0 轴正红负绿柱 |
| 扩展（已注册） | `BUYSELL` | 总买 / 总卖：盘口未成交挂单量的双线，仅分时 |

指标不适用于当前模式时（例如 `BUYSELL` 在 K 线下），该副图会自动退出布局，其余副图分摊高度。

**注册自定义副图**（无需修改库源码）：

```js
import { registerSubplotIndicator, subplotIndicatorIds } from '@lfire/stock-chart';

registerSubplotIndicator({
  id: 'AMT_CUM', label: '累计成交额', modes: ['intraday'], axisUnit: 'AMOUNT',
  series(ctx) {
    let sum = 0;
    return {
      type: 'line',
      values: ctx.getSeries().map((p) => ({ value: (sum += p.amount ?? 0) })),
    };
  },
  valueText(ctx, index, fmt) {
    const series = ctx.getSeries();
    let sum = 0;
    for (let i = 0; i <= index; i += 1) sum += series[i]?.amount ?? 0;
    return fmt.item ? fmt.item('累计额', fmt.shortNum(sum), 'avg', 10) : `累计额 ${fmt.b(sum)}`;
  },
});
subplotIndicatorIds();   // 含新增的 AMT_CUM
const chart = document.querySelector('stock-workspace #chart');
chart.setSubplotIndicator(2, 'AMT_CUM');
```

`series()` 返回与当前序列等长的点数组；可用渲染类型：`bar`、`line`、`compare`、`zero-line`（0 轴分段着色折线）、`net-bar`（0 轴正负柱）、`pair-line`（双线）。`valueText()` 用 `fmt.item` 生成与内置指标一致的定宽信息栏。

---

## 主题

`config.theme` 支持 `'light'`、`'dark'`、自定义色板对象或 `null`（回退 light）：

```js
ws.config = { theme: 'dark' };
ws.config = { theme: { up: '#D33', down: '#090', bg: '#101418' } };  // 未给出的键用 light 补齐
```

- 两套内置主题均为完整 **19 键色板**，另有 5 个布局尺寸；组件把 `--sw-*` CSS 变量写到 `<stock-workspace>` 根元素，Shadow DOM 后代靠变量继承自动换肤。
- WebGL 画布通过帧级色板作用域隔离，同页多个实例不会串色。
- `theme-change` 是纯通知事件；页面壳可自行订阅它切换自己的 `data-theme`。
- 色板键与 `PALETTE` / `THEMES` / `createPalette()` / `withPalette()` 同源，可从根入口导入。

---

## 区间统计

K 线模式下，工作台工具栏的「区间统计」会框选连续 K 线，**右端锚定可视区最右侧的一根 K 线**（随缩放 / 平移变化）：无定位时**从该点前推 5 个周期**统计（左端不越过可视区左边界），有定位 K 柱时**从定位柱一直统计到可视区最右点**（周期数随定位位置变化）：两侧手柄可拖动调整起止，顶部显示日期与「N周期」，点 × / 按 Esc / 再点按钮退出，切周期或切到分时自动退出。选区期间页头显示区间汇总：

- **区间涨跌**：终点收盘价相对**起点 K 线昨收**的涨跌额 / 涨跌幅（与「至今」同口径）；停在最新一根时即当日涨跌幅。
- **周期**：起止含两端的 K 线根数。
- **最高 / 最低 / 振幅**：区间极值与 `(最高 − 最低) ÷ 起点昨收`。
- **换手 / 成交量 / 成交额**：区间合计；分钟 K 无换手率时按 `成交量 ÷ 流通股本`。
- **大单净额**：单笔成交额 ≥ 30 万的主动买入减主动卖出；区间内任一交易日缺少逐笔数据时显示「—」，不用部分数据凑数。

```js
chart.setRangeSelection({ start: 100, end: 104 }); // 传 null 退出；不传参数 = 以可视区最右侧 K 线为终点（无定位前推 5 周期，有定位从定位柱到最右点）
const range = chart.getRangeSelection();           // { start, end, startLabel, endLabel, stats }
chart.addEventListener('range-change', (e) => console.log(e.detail.range?.stats.pct));

import { computeRangeStats } from '@lfire/stock-chart/pure';
const stats = computeRangeStats(bars, 100, 119, { floatShares, bigNet });
```

---

## 键鼠交互（K 线 / 分时）

拖动平移以按下位置为固定基准累计位移，**慢速拖动不丢步**；**拖动松开不误添定位线**（松开后浏览器派发的 click 被抑制，只有真实单击才定住数据点）；拖动期间跳过 hover 联动、把副图与筹码面板刷新合并到一帧，顶住序列边界时不重复刷新，避免卡顿 / 失灵。

拖动画布（分时与 K 线）时鼠标指针变为**手型 `grabbing`**，松开 / 鼠标离开 / 指针取消后恢复十字星，便于区分「查看」与「拖动平移」两种状态。

K 线模式下按 `←` / `→` 方向键可左右平移 K 线图，**每次移动一条 K 线柱**：视口整体平移、可见根数保持不变，到序列两端自动停止；长按可连续逐根移动。输入框 / 下拉 / 文本编辑区聚焦时不拦截方向键，分时模式不响应；组件独立使用（不依赖 `<stock-workspace>`）时同样生效。平移复用既有 `setViewport()` 与 `viewport-change` 事件，缩放、滚轮、区间选区等交互不受影响。

滚轮缩放 K 线时，缩到**最小级**（可见根数上限 `MAX_ZOOM_OUT_BARS`）后不再保持蜡烛形态，改绘**一条收盘价曲线**（隐藏均线与缺口色带，副图仍保留）；此时继续缩小视口不再变化，界面轻提示「已无法再缩小」。放大离开该级后自动恢复蜡烛。数据不足以压缩（少于 `MIN_CURVE_BARS` 根）时始终保留蜡烛。缩放级别判定集中在 `src/core/zoom.ts`（`pure` 子入口可导出），到界通过 `zoom-limit` 事件交给 workspace 轻提示。


横向平移 / 缩放 / 拖动视口时，**筹码峰始终联动对齐可见区最右侧一根 K 线柱**：筹码快照恒取 `viewport.end - 1`（而非数据集最后一根），不受鼠标 hover / 单击定住影响；右侧统计面板在视口变化与拖动结束时同步刷新。页头 / 副图数值仍可跟随光标 / 定位。

单击图表内某个数据点可**临时定住**（K 线 / 分时 / 历史分时通用，页头 / 副图数值或历史行情条回落到该点）。**单纯滑动鼠标（hover）不会取消定位**；只有**点击画布**或**按钮 / 配置类操作**（工具栏开关、周期与副图设置、方向键 / 滚轮 / 拖拽平移、区间选区、画线、主题、打开 / 切换覆盖视图等）才自动取消定位并回到最新一根；定住后静止不动则保持。`<stock-chart>` 以明确的事件白名单统一收口（不订阅 `crosshair-change` / 竞价段 hover 与每帧渲染反馈），双击让位用的待定住定时器也会一并取消。

## 画线（分时 / K 线）

**历史分时按钮**：工具栏「历史分时」是与「大单透视」同形态的功能按钮（不再附带日期下拉）。点击后打开历史分时覆盖视图，默认加载**当前定位 K 线**对应交易日的数据（未定住则最新一根）；该日没有历史分时数据时给出轻提示、界面保持不动；已打开时再次点击返回图表。日 K 双击蜡烛仍可直接打开对应交易日；覆盖视图内仍可用日期控件切换交易日。

**hover / 定住线型**：鼠标划过的十字线竖线为**虚线**，当前定位 K 柱的标记为**实线且一直展示**（hover 时两条并存，便于区分光标位置与定住位置）。两条竖线由主图与所有指标副图共用同一绘制逻辑，**从主图贯穿到最底部副图**，在副图里也分别保持虚线 / 实线，不会变成实线或中断。

**数据定住**：默认进入 K 线 / 分时 / 历史分时时页头 / 副图（或历史行情条）展示**最新一根**的数据；鼠标划过时仍按现有十字线交互显示光标处数据；**单击**图内某点即定住它，划出图表后数据保持显示该点（并有一条淡色实线竖线标记，hover 虚线与之独立），再次单击其他位置可切换；分时明细提示「已定住 · 单击其他位置切换」。K 线**双击**仍打开该交易日的历史分时，且不会改变已定住的点；单击定住同样有 210ms 延迟让位双击。切换模式 / 周期 / 数据集时回到默认最新一根。

**统一裁剪与越界句柄**：所有画线（线段 / 射线 / 箭头 / 通道 / 黄金分割 / 智能撑压 / 矩形 / 圆 / 文本，以及光晕、标签、命中区）都统一裁剪到绘图区，超出边界的部分不显示，允许锚点定义到边界之外；**操作句柄不裁剪**，锚点被拖出边界（甚至拖出组件）后仍能看到、并可在边界外点回来继续拖动编辑。

**适用范围**：当日单日分时（`mode: 'intraday'` 且 `intradayDays: 1`）与 **K 线全部 11 个周期**；5 日多日、历史分时覆盖视图不启用。**分时与 K 线的画线分别关联**：各自保存自己的线与撤销栈，在分时画的线切到 K 线不会出现，反之亦然；切回原模式时各自的线仍在。点工具栏「画线」打开右侧面板，面板按当前模式过滤工具，选工具后按提示点击 1–3 个点完成一条线，`Esc` 取消当前绘制或退出工具。

| 分区 | 工具 | 适用 | 点数 |
|---|---|---|---|
| 趋势线 | 直线（两端延长）、射线（向一端延长）、线段、箭头、水平线、垂直线、平行线、通道线 | 分时 + K 线 | 1–3 |
| 智能画线 | 黄金分割（两点定波段，最上 / 最下边界为实线、中间 5 条为虚线，各带比例与价格标注） | 分时 + K 线 | 2 |
| 智能画线 | 智能撑压（按当前价分侧，自动识别最显著的 1 个压力位 + 1 个支撑位，一次生成一组可拖动水平线） | **仅 K 线** | 1 |
| 几何 | 矩形（两点定外接框）、圆形（**第一点定圆心、第二点定半径生成正圆**；**原生平滑圆曲线**；半径按两点距离不做钳制，超出绘图区的部分统一裁剪隐藏；选中时显示半径虚线与圆心实心点，拖圆心整体平移、拖圆周点改半径）；矩形 / 圆形**均不加线光晕，仅两个操作句柄带光晕** | 分时 + K 线 | 2 |
| 标注 | 文本（点击位置就地输入；底板按实际字形测量、左右内边距对称，操作点在底板左侧外不遮挡文字；编辑时原标签隐藏、输入框与底板重合且宽度随内容自适应、光标落末尾不全选；**双击文本 / Enter / 浮动条「编辑文字」**可重新编辑，Enter / Esc / 点击外部提交；完成后只读） | 分时 + K 线 | 1 |

**两种模式共用同一套实现**：数据模型、几何算法、SVG 浮层、工具面板、属性浮动条、撤销栈与公开 API 都是同一份。差异只在坐标层——分时价格轴以昨收为中心（`pad=0`），K 线用带 8% 留白的价格轴（`pad=0.08`）；分时吸附分钟价 / 均价 / 昨收 / 当日高低，K 线吸附开 / 高 / 低 / 收、昨收与涨跌停价。锚点以 `tradeDate + time + price` 为稳定键：分时 `time` 是分钟，K 线 `time` 存聚合 `label`（分钟 K 同一交易日的多根由此区分）；切周期后按日期映射，映射不到的线**隐藏而不是错位**，切回原周期自动恢复。

**当前编辑中的画线**：新建线默认**细线（1.2px）**。**画完自动激活**（保持选中，可直接改属性）。**取消激活只认点击**：且这个点击必须既不落在画线上、也不落在编辑控件（画线面板 / 底部浮动条）上；鼠标移动、悬停到面板按钮、移出图表都不会取消。切换工具、点「完成」/关闭面板属于显式结束操作；取消后**再次点击线条**重新激活。底部编辑控件**仅在有激活中的画线时显示**。**只有当前选中的那条线**及其所有操作触点会显示同色光晕（两层更宽、带透明度的背景描边，不使用模糊滤镜），用来区分别的线（适用于全部画线类型，含多段的箭头 / 通道 / 黄金分割 / 智能撑压 / 矩形 / 圆形 / 文本）。面板 / 浮动条内改颜色线型等操作属于继续编辑，不会取消激活。底部浮动条里的**颜色（8 色）、线型（实线 / 虚线 / 点线）、线宽（细 / 中 / 粗）、锁定、删除**都只作用于这一条线；`撤销 / 重做`（`Ctrl+Z` / `Ctrl+Y`）按操作顺序回退，撤销后仍保持该线选中。锁定后的线不能再拖动、改属性或删除，需先解锁。未选工具时可点击线条选中，拖动圆点手柄改锚点、拖动线条整体平移，`Delete` 删除选中。吸附会把落点对齐到该分钟价格、均价、昨收或当日最高 / 最低价。其他管理项：最近使用、连续画线、全部删除、吸附开关、隐藏 / 显示、画线说明、完成画线。

**完成后只读**：点「完成」或面板 `×` 关闭画线面板后，编辑态结束——已画好的线不再有命中区与手柄，不能选中、拖动或改属性，十字线 / 平移 / 缩放照常；重新点工具栏「画线」才再次进入编辑态，可继续选中并修改已有线。

数据默认**只保存在内存**（刷新即清空，不写 localStorage、不发请求）。`getDrawings() / setDrawings()` 与 `drawing-change` 是手动持久化通道；另有可插拔的自动持久化扩展点，见下节（当前未启用）：

```js
const chart = document.querySelector('#chart');
chart.setDrawingTool('line');                 // 激活工具
chart.addEventListener('drawing-change', (e) => {
  console.log(e.detail.state.drawings);       // 完整画线列表与开关状态
});
chart.setDrawings(list);                     // 回填 / 恢复
chart.setDrawingTool(null);                  // 完成画线
```

其他 API：`getDrawings()`、`clearDrawings()`、`deleteDrawing()`、`undoDrawing()`、`redoDrawing()`、`toggleDrawings()`、`toggleDrawSnap()`、`toggleDrawLock()`（作用于当前选中线）、`toggleDrawContinuous()`、`getDrawingState()`、`setDrawingEditable(on)`、`updateSelectedDrawing({ color, dash, lineWidth, locked })`；工具清单由 `DRAWING_TOOLS` / `toolsForMode(mode)` 提供（纯函数，`@lfire/stock-chart/pure`）。

### 持久化扩展（当前未启用）

组件只依赖 `DrawingStorage` 接口，默认使用 `createMemoryDrawingStorage()`：仅当前实例内存，不产生任何外部存储副作用。已为以下场景预留适配器骨架，**由接入方显式注入并打开开关才会生效**：

| 场景 | 适配器 | 行为 |
|---|---|---|
| 当前进程共享 | `createProcessDrawingStorage(map?)` | 进程内 `Map`；多个图表实例注入同一 map 即可共享，读写都深拷贝 |
| 本地缓存 | `createLocalCacheDrawingStorage(store, prefix?)` | `StorageLike` 由调用方注入（`localStorage` / `sessionStorage` / 自实现），JSON 序列化、坏数据返回 null；模块本身不触碰全局对象，SSR 安全 |
| 接口逻辑持久化 | `createRemoteDrawingStorage(io)` | 委托调用方 `load / save / remove`，同步或 `Promise` 均可 |

分区键 `drawingStoreKey({ symbol, mode, scope })` 按标的 + 分时/K 线 + 可选作用域隔离（如账户、工作区、周期）。

```js
import { createLocalCacheDrawingStorage } from '@lfire/stock-chart/pure';

chart.setDrawingStorage(createLocalCacheDrawingStorage(window.localStorage), {
  autoSave: true,   // 数据变更自动写入，默认 false
  autoLoad: true,   // 切换模式 / 标的时按分区自动加载，默认 false
  scope: 'account-a',
});
chart.getDrawingStorage();   // 'memory' | 'process' | 'local' | 'remote' …
```

打开后：每次画线变更自动保存；切换图表模式或标的时按分区加载，异步结果会校验分区键，过期则丢弃；存储失败静默降级，不影响画线主流程。也可以不注入适配器，继续用 `getDrawings() / setDrawings()` 自行持久化。**当前版本不注入任何适配器，也不会写任何外部存储。**

> 复用设计：工具元数据带 `supportedModes`，面板用 `toolsForMode(mode)` 过滤；K 线复用分时的数据模型与浮层，只增加坐标 / 吸附的模式分支与 K 线专属的 `findSupportResistance` 算法。

---

## 框架接入

框架封装都是**注入式薄桥**：库不依赖 React / Vue 运行时，把宿主对象传入即可。

```jsx
// React：注入 React 对象，返回函数组件；SSR 仅创建虚拟节点，不访问 document
import React from 'react';
import { createReactWorkspace } from '@lfire/stock-chart/react';
const Workspace = createReactWorkspace(React);

<Workspace
  data={data}
  config={{ mode: 'candle', theme: 'dark' }}
  onHeadChange={(e) => console.log(e.detail.quote.price)}
  onChartError={(e) => console.error(e.detail.message)}
/>
```

```js
// Vue：注入 Vue 对象返回组件；组合式 API 另有 useWorkspace / useWorkspaceController
import * as Vue from 'vue';
import { createVueWorkspace } from '@lfire/stock-chart/vue';
const Workspace = createVueWorkspace(Vue);
```

```js
// 无框架 / 任意框架：controller 做 data 引用比较与 config 逐键 diff，支持增量 update
import { createWorkspaceController } from '@lfire/stock-chart/frameworks/controller';
const ctl = createWorkspaceController(document.querySelector('#ws'), {
  data, config: { mode: 'intraday' },
  on: { 'crosshair-change': (e) => console.log(e.detail.index) },
});
ctl.update({ config: { theme: 'dark' } });
ctl.destroy();  // 卸载时解绑
```

其他可用子入口：`@lfire/stock-chart/frameworks/vanilla`（`mountWorkspace` / `mountWithData`）、`.../svelte`、`.../angular`、`.../solid`。`bindStockChart(el, options)` 可把 props 映射到 `<stock-chart>` 的 setter 与事件，返回 cleanup，适用于任意 ref 场景。

---

## 纯函数子入口

`@lfire/stock-chart/pure` 不含 DOM、Custom Elements 与 WebGL 渲染器，可在 Node、Worker 或构建期直接 import：几何、指标、K 线聚合、常量、架构层、算法单元注册表 `ALGORITHMS`、输入契约校验器等。

```js
import {
  computeRangeStats, returnToLatest, bigTradeNet, pendingVolumeByMinute,
  buildBars, buildChipDistribution, validateDatasetInput, INPUT_CONTRACT,
} from '@lfire/stock-chart/pure';

returnToLatest(bars, bars.length - 1);        // 至今涨跌幅（起点昨收 → 最新收盘）与周期
buildBars(dataset, '1w');                     // 多周期 K 线聚合
```

常用的 `@lfire/stock-chart` 根入口同样重导出这些函数；只要不需要 DOM，推荐显式从 `pure` 引入以减小依赖闭包。

---

## 子路径导出

| 子路径 | 内容 |
|---|---|
| `@lfire/stock-chart` | 根入口：标签注册、组件类、配置 / 事件常量、框架适配、纯函数重导出、全部公共类型 |
| `@lfire/stock-chart/pure` | 纯函数层（无 DOM） |
| `@lfire/stock-chart/events` | `CHART_EVENTS` 冻结事件表与 `emitEvent()` |
| `@lfire/stock-chart/react` / `@lfire/stock-chart/vue` | React / Vue 薄封装 |
| `@lfire/stock-chart/frameworks/*` | 框架无关 controller 与各框架桥、vanilla 装载器 |
| `@lfire/stock-chart/core/*`、`@lfire/stock-chart/algorithms/*`、`@lfire/stock-chart/compute/*`、`@lfire/stock-chart/gl/*`、`@lfire/stock-chart/elements/*`、`@lfire/stock-chart/workspace/*`、`@lfire/stock-chart/modules/*` | 内部模块门面（高级集成 / 扩展用，稳定性低于根入口） |
| `@lfire/stock-chart/package.json` | 包元数据 |

`types` 条件导出随每个子路径提供，TypeScript `Bundler` 与 `NodeNext` 解析均已验证。

---

## 扩展点

| API | 用途 |
|---|---|
| `registerSubplotIndicator(def)` | 注册副图指标，自动进入下拉并可被 `setSubplotIndicator()` 切换 |
| `registerModule(def)` | 注册功能模块（数据依赖、模板 / CSS 切片、生命周期） |
| `registerTemplateSlice(slice)` / `registerCssSegment(seg)` | 注入 DOM 模板片段 / CSS 片段 |
| `registerLifecycle(name)` | 声明新的生命周期挂载点 |
| `MODULE_CATALOG` / `MODULE_IO` / `describeModule(id)` | 读取模块目录与单模块出入参 |
| `SUBPLOT_INDICATORS` / `subplotIndicatorIds()` / `getSubplotIndicator(id)` | 读取内置与已注册副图指标 |

单模块的必需输入、派生数据、元素、API、配置与事件可由 `describeModule(id)` 或 `@lfire/stock-chart/modules/<id>` 门面的 `io` 读取。

---

## 常见问题

| 现象 | 处理 |
|---|---|
| 页面空白 / 加载失败 | 必须通过 HTTP 访问；订阅 `chart-error` 查看原因；确认 `manifest.json` 与 `manifest.files` 指向的分片可访问 |
| `data-validate` 报 `errors` | 按 `errors[].key` / `code` 补齐输入；`validateDatasetInput()` 可在注入前自检。`warnings` 为非致命偏差 |
| 注入自组数据后报错或字段缺失 | 先调用 `deriveDataset(raw, options)`，且 `options` 与 `config.preset` / `config.modules` 一致 |
| WebGL2 初始化失败 | 组件会显示诊断信息并派发 `chart-error`；检查浏览器硬件加速 / 无头环境配置 |
| 图表高度不合适 | `<stock-chart>` 默认 `height: 600px`，可在宿主页面覆盖该元素的 `height`；组件用 ResizeObserver 跟随尺寸 |
| 想要完整示例数据 | 包内不含数据，见仓库 `src/data/`；Level-2 的 `depth` / `orders` 为示意数据，接入授权行情后替换即可 |
| 服务端渲染 | 服务端可 import 根入口与框架封装；`defineAll()` 放到客户端生命周期，Node 侧只用 `@lfire/stock-chart/pure` |

---

## 开发

```bash
git clone https://github.com/lfire/stock-trade.git
cd stock-trade
npm install
npm run build       # tsc 编译到 dist/，补全 import 扩展名并校验产物
npm run typecheck   # 严格类型检查
npm run check       # 数据口径 / 跨图闭合 / 源码与页面引用校验
npm test            # 行为与契约测试（含第三方 strict TS 消费者、SSR、分层门禁）
npm run serve       # 启动零依赖静态服务，地址以终端输出为准
npm run docs:io     # 由代码契约生成数据输入 / 模块出入参文档
```

概念定义、架构设计与各轮验收记录见仓库 [`docs/`](https://github.com/lfire/stock-trade/tree/main/docs)：`00-概念总览与术语词典.md`、`04-架构设计说明书（评审版）.md`、`05-数据输入契约与模块出入参.md`、`06-数据获取途径与接入方案.md`（接口清单与映射伪代码）。

---

## Tushare 实时数据示例

另一个集成入口 [`tushare.html`](./tushare.html)：页面壳负责 **Token 配置 / HTTP 取数 / 数据转换**，组件 `<stock-workspace>` 仍只接收结构化 `ChartDataset`（不 fetch、不读 localStorage、不解析 URL）。

- **双 Token 分流**（仅 demo 页逻辑，不进入组件发包代码）：按官方 [doc_id=290](https://tushare.pro/document/1?doc_id=290) 分两类——**表一积分接口**（`daily` / `stock_basic` / `daily_basic` / `stk_limit` 等，达积分门槛即可）在配置 `backup_token` 后走**积分高速服务器**；**表二独立权限接口 / 非积分特权接口**（`stk_mins` 历史分钟、`stk_auction_o` 开盘集合竞价、`stk_auction_c` 收盘集合竞价等，文档明确「本接口数据需单独开通权限」，与积分无关）一律用正常 `token`。**正常 token 兜底全部接口**：只配置它时整体照常运行，未配 `backup_token` 时积分接口也用它。两个 Token 分别缓存到 `localStorage['stock-trade:tushare-token']` / `['stock-trade:tushare-backup-token']`（高速地址存 `['stock-trade:tushare-fast-api']`），可一键清除；同源 `/api/tushare` 由 `scripts/serve.mjs` 无状态转发到 `http://tus.sxdata.top/tu_share/`（Tushare 镜像站）（浏览器直连会被 CORS 拦），服务端不缓存、不落盘 Token。
- **接口协议**：按 [doc_id=130](https://tushare.pro/document/1?doc_id=130) 的 POST JSON `{api_name, token, params, fields}` → `{code, msg, data:{fields, items}}`；`code != 0` 明确报错（含 2002 权限提示）。
- **基础数据能力**：`daily` 取近 200 天日 K，以最后一个交易日为「最新交易日」；`stk_mins(freq=1min)` 取近 30 天分钟行情（**该接口需单独开通「A股历史分钟」权限**，见 doc_id=370；查询结束时间按官方 19:00:00，覆盖分钟数据入库延迟）；`stock_basic` / `daily_basic` / `stk_limit` 补充标的资料、换手率与涨跌停价（积分不足时降级为空，由缺数据体系留白）。表数据经 `dist/pure.js` 的 `buildDatasetFromTushare` 转换为 `ChartDataset` 注入 `ws.data`，单位 / 代码 / 日期 / 复权口径在适配层一处收口，见 `docs/08`。
- **切换股票**：预置几只标的 + 自定义代码输入（6 位代码自动补 `.SH` / `.SZ` / `.BJ`），切换时重新取数，快速切换只采用最后一次响应。 分时接口失败时状态栏显示**具体错误**（不再静默降级）；若最新日线日没有分钟数据，自动回退到分钟数据里最近的一个交易日并标注日期。

运行：`npm run serve` 后访问 `http://127.0.0.1:8080/tushare.html`（端口占用会自动顺延），配置 Token 即可加载。**必须用 `npm run serve` 启动**（其它静态服务器没有 `/api/tushare` 路由）；若服务在代理加入前已启动，需**重启**——Node 进程不会热更新 `scripts/serve.mjs`。代理可用时启动日志会打印 `Tushare 代理：POST /api/tushare`，页面拿到 404 也会给出同样的重启提示。

- **竞价汇总**：`stk_auction_o`（开盘，doc_id=353）/ `stk_auction_c`（收盘，doc_id=354）属非积分特权接口，走正常 token；官方只给**每股票每日一条 OHLC 汇总**（`open/high/low/close/vol/amount/vwap`），无 9 秒虚拟撮合过程数据，因此 demo 只在页面诊断区展示汇总，并纳入失败重试与补全按钮体系；组件竞价列按 `docs/08` 的既定结论由缺数据降级体系隐藏，**不伪造 `AuctionPoint[]`**。
- **失败重试与数据补全**：任一接口失败后按 **3 / 6 / 10 秒**自动重试 3 次（切换股票会中止过期重试链）；仍失败的接口记入账本，顶部「**数据补全刷新**」按钮只重发这些接口并把成功结果重新组装进组件，全部成功时按钮置灰。重试期间状态栏显示当前接口与等待秒数。

## 通过 GitHub Actions 发布

发布白名单为 `dist` / `README.md` / `LICENSE`，**示例数据（`src/data/`）、示例页与本地脚本均不进包**；组件模板与算法层也不内置示例标的，标的标识由数据注入。

仓库内置 [`.github/workflows/publish.yml`](https://github.com/lfire/stock-trade/blob/main/.github/workflows/publish.yml)，发布到官方 `https://registry.npmjs.org/`。

| 触发方式 | 行为 |
|---|---|
| 推送 `v*` 标签 | 先校验标签与 `package.json` 版本一致，再发布 |
| 手动 `workflow_dispatch` | 可勾 `dry_run` 只校验打包不发布；`auth` 可选 `auto` / `token` / `oidc` |

每次发布前会执行 `npm ci`、类型检查、工程校验、全部测试、构建与 `npm pack --dry-run`；发布后 `npm view` 确认版本已上线。同一版本不会并发重复发布；若该版本已在 npmjs.org，工作流会打印提示并**成功跳过**（幂等，重复触发不会报错），要发布新内容必须先升版本号。`npm view` 查询本身失败（网络 / 认证问题）时会直接终止，不会误判成「尚未发布」而重复提交。

### 凭据方式 A：仓库 Secret `NPM_TOKEN`（首次发布必须用它）

1. npmjs.com → 头像 → **Access Tokens** → **Generate New Token**，创建 **Granular Access Token**：
   - **Permissions**：`Read and write (publish and stage)`（不要选 *stage only*，否则 `npm publish` 会报 `E_STAGE_REQUIRED`）
   - **Packages and scopes**：`All Packages`
   - 勾选 **Bypass 2FA**（CI 无法交互输入 OTP），设置过期时间，生成后**立刻复制**——token 只显示一次
2. GitHub 仓库 → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**，名称 `NPM_TOKEN`，值粘贴上一步的 token。
3. 推送 `v1.0.0` 标签，或手动触发工作流（`auth=auto` / `token`）。

> **为什么首发不能用 OIDC**：Trusted Publisher 要在 npmjs.com 的**包设置页**配置，包尚未发布时没有这个页面。所以 `1.0.0` 首发必须用 `NPM_TOKEN`，首发成功后即可切到方式 B。

### 凭据方式 B：OIDC Trusted Publishing（推荐，首发之后）

1. npmjs.com → `@lfire/stock-chart` 包页面 → **Settings** → **Trusted Publisher** → **GitHub Actions**，填写：
   - Organization or user：`lfire`
   - Repository：`stock-trade`
   - Workflow filename：`publish.yml`（只填文件名，须与 `.github/workflows/` 下的一致）
   - Environment name：留空
   - Allowed actions：勾选允许 `npm publish`
2. 移除或忽略 `NPM_TOKEN` Secret，工作流 `auth=auto` 会自动走 OIDC；也可显式选 `oidc`。

这种方式不需要任何长期 token，npm CLI 用 GitHub 的 OIDC 身份换取短期发布凭据，并自动生成 provenance。要求 Node ≥ 22.14、npm ≥ 11.5.1，工作流已固定 Node 24 并升级 npm。注意 `workflow_dispatch` / `workflow_call` 嵌套调用时，npm 校验的是**调用方**工作流文件名，父子工作流都要有 `id-token: write`。

### 发布通道：统一走 CI

**本地不再执行 `npm publish`**。发布唯一通道是 GitHub Actions：升级版本时同步修改 `package.json` 与 `package-lock.json` 的 `version`，提交代码后推送同名 `v*` 标签，由工作流执行带 provenance 的发布。本地手动发布会与 CI 抢同一版本，在 npm 元数据 staged 窗口期触发 `E409 Cannot publish over previously staged version`。

`prepublishOnly` 前置 `scripts/assert-ci-publish.mjs` 做防呆：非 `GITHUB_ACTIONS` 环境直接终止并给出流程提示，只有应急时显式设置 `CI_PUBLISH_ALLOW_LOCAL=1` 才放行。`package.json` 的 `publishConfig.registry` 指向官方 `https://registry.npmjs.org/`，即使本机默认 registry 是镜像也不会误发。

---

## 许可

[MIT](https://github.com/lfire/stock-trade/blob/main/LICENSE) © lfire
