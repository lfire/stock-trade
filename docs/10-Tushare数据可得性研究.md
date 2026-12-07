# 10 · Tushare 数据可得性研究

> 目的：回答「通过 Tushare HTTP 接口，能补全组件完整形态所需的哪些数据，哪些数据从该渠道无法获得」。
> 判定基准：[`docs/09`](./09-外部数据采集清单与结构定义.md) 的 6 份 L0 输入 + 可选注入通道 + 派生字段；字段差异与单位换算见 [`docs/08`](./08-Tushare接口对齐分析.md)，缺数据时界面表现见 [`docs/07`](./07-数据缺失场景与界面表现.md)。
> 官方依据：[doc_id=130](https://tushare.pro/document/1?doc_id=130)（HTTP 协议）、[doc_id=290](https://tushare.pro/document/1?doc_id=290)（积分与独立权限表）；**全部接口名与官方介绍地址汇总见 §2.1 接口索引**，正文接口名也已链到对应页面。核对时间：2026-12-07。

## 1. 结论速览

| 类别 | 可得性 | 说明 |
|---|---|---|
| 6 份 **必需 L0** | **3 份可直接/换算补全**（`manifest` / `bars` / `intraday`），**1 份部分可得**（`depth` 五档），**2 份不可得**（`auction` 过程 / `orders` 事件流） | 决定组件「完整形态」能否达成 |
| 可选注入通道 | `historicalIntraday` / `prevIntraday` **可得**（分钟权限） | 真实多日/历史分时替代拟真派生 |
| 派生字段 | `chips` 可**升级为真实数据**（5000 积分特色数据）；`trades` / `depthFull` / `depthScenarios` **不可得** | 缺省时由确定性算法派生或跳过 |
| 无法从 Tushare 渠道获得 | 集合竞价 9 秒过程、Level-2 逐笔委托/成交、十档与全景盘口、盘口场景 | 需 Level-2 授权行情或厂商数据，按 `docs/07` 降级隐藏 |

**一句话**：Tushare 能覆盖「日频 + 分钟频 + 每日指标 + 筹码」这条公开/积分主线，覆盖不了「竞价过程 + Level-2 逐笔/盘口」这条授权主线。

## 2. 权限与频次门槛（采集前必读）

官方分两种权限模式（doc_id=290）：**表一积分接口**（达积分门槛即可）与**表二独立权限接口**（单独开通、与积分无关，各自独立）。

| 档位 | 频次 | 可访问接口（与本工程相关） |
|---|---|---|
| 0 积分 | — | `realtime_quote`（爬虫版，需账号，数据不进 Tushare 服务器、质量不担保） |
| 120 积分 | 50 次/分钟、8000 次/天 | 仅非复权日线（`daily`） |
| 2000 积分 | 200 次/分钟、10 万次/天/API | `daily_basic`（≥2000）、`stk_limit`（≥2000）、`stock_basic` / `trade_cal` 等常规接口 |
| 5000 积分 | 常规无上限、特色数据 300 次/分钟 | `cyq_perf` / `cyq_chips`（5000 积分 2 万次/天、200 次/分钟；10000 积分 20 万次/天） |
| 表二 · 历史分钟 | **单独 2000 元/年** | `stk_mins`（1/5/15/30/60min），500 次/分钟、单次 8000 行、2010 年起（doc_id=370 写起始 2010-01-01） |
| 表二 · 集合竞价成交 | 单独申请（开通股票分钟权限后可自动获得） | `stk_auction_o`（doc_id=353）、`stk_auction_c`（doc_id=354）、`stk_auction`（doc_id=369） |
| 表二 · 实时分钟 / 实时日线等 | 1000 元/月、200 元/月 等 | 不在本工程采集范围 |

HTTP 协议：`POST` JSON `{api_name, token, params, fields}` → `{code, msg, data:{fields, items}}`；`code != 0` 报错（`2002` 权限不足）。当前 demo 经同源 `/api/tushare` 转发到镜像站 `http://tus.sxdata.top/tu_share/`；积分接口可配 `backup_token` 走积分高速服务器，独立权限接口一律用正常 token 兜底（见 `docs/09` §3）。

### 2.1 接口索引（官方介绍地址）

下表汇总本文涉及的全部接口；正文中的接口名也已链到对应页面。

| 接口 | 官方介绍 | 权限档 | 用于补全 / 判定的数据 |
|---|---|---|---|
| [`daily`](https://tushare.pro/document/1?doc_id=27) | 日线行情 | 120 积分起（未复权） | `bars`、`manifest` 当日开收盘 / 昨收 |
| [`stock_basic`](https://tushare.pro/document/2?doc_id=25) | 股票列表 / 基本资料 | 常规积分 | `manifest.symbol/name/tsCode` |
| [`daily_basic`](https://tushare.pro/document/1?doc_id=32) | 每日指标 | **≥2000 积分** | `manifest.floatShares`、`bars.turnoverRate`、`volume_ratio` |
| [`stk_limit`](https://tushare.pro/document/2?doc_id=183) | 每日涨跌停价格 | **≥2000 积分** | `manifest.limitPricesByDate` |
| [`trade_cal`](https://tushare.pro/document/1?doc_id=40) | 交易日历 | 常规积分 | `manifest.tradeDates` |
| [`adj_factor`](https://tushare.pro/wctapi/documents/28.md) | 复权因子 | 常规积分 | `bars` 前/后复权口径 |
| [`stk_factor`](https://tushare.pro/document/2?doc_id=296) | 技术因子（含复权 OHLC） | 常规积分 | 复权价 / 技术指标（可选） |
| [`stk_mins`](https://tushare.pro/document/2?doc_id=370) | 股票历史分钟行情 | **表二独立权限** 2000 元/年 | `intraday`、`historicalIntraday`、`prevIntraday` |
| [`cyq_perf`](https://tushare.pro/document/2?doc_id=293) | 每日筹码及胜率 | **5000 积分**特色数据 | `chips` 统计（近似口径） |
| [`cyq_chips`](https://tushare.pro/wctapi/documents/294.md) | 每日筹码分布 | **5000 积分**特色数据 | `chips` 直方图（近似口径） |
| [`stk_auction_o`](https://tushare.pro/document/2?doc_id=353) | 股票开盘集合竞价数据 | 表二「集合竞价成交」 | 仅开盘竞价**汇总一条**（诊断用） |
| [`stk_auction_c`](https://tushare.pro/document/2?doc_id=354) | 股票收盘集合竞价数据 | 表二「集合竞价成交」 | 仅收盘竞价**汇总一条**（诊断用） |
| [`stk_auction`](https://tushare.pro/document/2?doc_id=369) | 当日集合竞价成交 | 表二「集合竞价成交」 | 全市场每日汇总，无 9 秒过程 |
| [`realtime_quote`](https://tushare.pro/document/2?doc_id=315) | 实时盘口 TICK 快照（爬虫版） | **0 积分**（爬虫数据） | `depth` 五档（量：手→股） |
| [`pro_bar`](https://tushare.pro/document/1?doc_id=109) | 通用行情（复权 / 频度） | SDK 接口，非 HTTP 直取 | 相关但未接入，仅供参考 |

按 6 份 L0 输入分组的接口清单（含官方地址）见 [`docs/09` §3.1](./09-外部数据采集清单与结构定义.md)。

通用页面：[HTTP 协议 doc_id=130](https://tushare.pro/document/1?doc_id=130)、[积分与权限对应表 doc_id=290](https://tushare.pro/document/1?doc_id=290)、[权限中心](https://tushare.pro/weborder/#/permission)、[积分明细表](https://docs.qq.com/sheet/DT0FIYUxYakJ5c1FF?tab=BB08J2)。

## 3. 必需 L0 输入逐项判定

### 3.1 `manifest` — ✅ 可补全

| 目标字段 | 接口 | 换算 / 约束 |
|---|---|---|
| `symbol` / `name` / `tsCode` | [`stock_basic`](https://tushare.pro/document/2?doc_id=25) | `splitTsCode()` 拆 6 位代码 + 交易所 |
| `tradeDate` / `preClose` / `open` / `close` | [`daily`](https://tushare.pro/document/1?doc_id=27)（当日一根） | `toIsoDate()`；须与当日日 K 一致 |
| `floatShares` | `daily_basic.float_share` | **万股 → 股 ×1e4**（≥2000 积分） |
| `limitPricesByDate` | [`stk_limit`](https://tushare.pro/document/2?doc_id=183) | 官方 `up_limit/down_limit`，优先于按板块比例推导（≥2000 积分，2007 年起、每日 9 点更新） |
| `tradeDates` / `preCloseByDate` | [`trade_cal`](https://tushare.pro/document/1?doc_id=40) + [`daily`](https://tushare.pro/document/1?doc_id=27) | 交易日历 + 逐日昨收 |
| `limitRate` / `adjust` | 无需接口 | 按代码/名称识别板块；复权方式由采集口径声明 |

### 3.2 `bars` — ✅ 可补全

[`daily`](https://tushare.pro/document/1?doc_id=27)（120 积分起，未复权，盘后 15–16 点入库）→ `Bar[]`。关键换算已由适配层收口：`vol` **手 → 股 ×100**、`amount` **千元 → 元 ×1000**、`turnoverRate` 可取 `daily_basic.turnover_rate` 或 `volume/floatShares`、`pctChg`/`amplitude`/`change` 由 `preClose` 计算。复权需 [`adj_factor`](https://tushare.pro/wctapi/documents/28.md) 或 [`stk_factor`](https://tushare.pro/document/2?doc_id=296)（`close_qfq/hfq`），`applyAdjustFactors()` 统一口径；`limitState` 由官方涨跌停价 + OHLC 判定。

### 3.3 `intraday` — ✅ 可补全（需独立权限）

`stk_mins(ts_code, freq='1min', start_date, end_date)`：`trade_time`(`YYYY-MM-DD HH:MM:SS`)、`open/close/high/low`、`vol`(**股**)、`amount`(**元**)。按交易日分组、按分钟排序，`avgPrice` = 累计额/累计量、`cumulativeVolume/Amount`、`session`、`timestamp` 由适配层补齐（不采集）。注意官方返回**倒序**、单次最多 8000 行（约 33 个交易日），需按日期循环；数据每天盘后更新。

### 3.4 `auction` — ❌ 不可得（9 秒过程）

工程需要 `AuctionPoint[]`：开盘 09:15–09:25 / 收盘 14:57–15:00 每 9 秒一个节点，含 `virtualPrice` / `matchedQty` / `unmatchedQty` / `unmatchedSide`（量单位手）。

- [`stk_auction_o`](https://tushare.pro/document/2?doc_id=353)（doc_id=353，开盘 9:30 集合竞价数据）、[`stk_auction_c`](https://tushare.pro/document/2?doc_id=354)（doc_id=354，收盘 15:00 集合竞价数据）：**每股票每交易日仅一条** `open/high/low/close/vol/amount/vwap`，每天盘后更新（[`stk_auction_c`](https://tushare.pro/document/2?doc_id=354) 明确每交易日 20 点），2010 年起；只能作为汇总诊断，无法生成过程序列。
- [`stk_auction`](https://tushare.pro/document/2?doc_id=369)（doc_id=369，当日集合竞价成交）：全市场每日一条 `vol/price/amount/pre_close/...`，9:26–9:29 可得，历史自 2025-01-16；同样是汇总。
- `docs/08` #13 明确「适配层不伪造 auction」；`docs/09` 与 demo 也只在诊断区展示汇总。

**结论**：竞价过程属交易所即时行情的历史留存，Tushare 公开 HTTP 接口无等价数据；缺该分片时按 `docs/07` 的 A 系列场景隐藏竞价列与竞价开关。

### 3.5 `depth` — ⚠️ 部分可得（五档）

[`realtime_quote`](https://tushare.pro/document/2?doc_id=315)（doc_id=315，**0 积分爬虫版**，`src=sina|dc`）给 `b1_p/b1_v … a5_p/a5_v`（**量单位手 → 股 ×100**）+ `date/time/price`，可生成 `DepthBook`（5 档）。

限制：纯爬虫接口、数据不进 Tushare 服务器、平台不对数据质量负责、商用合规需自行解决；**十档 / 全景盘口（53 买 / 33 卖）属 Level-2 授权行情**，无 HTTP 等价接口。工程 `depthFromRealtime()` 支持五档转 `Dataset.depth`，`depthFull` / `depthScenarios` 仍需 `orders` 回放，不可得。

### 3.6 `orders` — ❌ 不可得

工程需要 `OrderRecord[]`（`ordId/time/price/volume/side/action(NEW|FILL|CANCEL)/origOrdId`），即逐笔委托事件流。Tushare 公开 HTTP 接口无 NEW/FILL/CANCEL 事件数据（doc_id=290 表二也未列 A 股逐笔委托）；需上交所 Level-2 逐笔合并流 / 深交所逐笔委托授权。`docs/08` #14 明确留空交降级体系；受影响入口：逐笔明细、买卖单视图、大单透视、全景盘口、盘口场景。

## 4. 可选注入通道与派生字段

| 字段 | 可得性 | 说明 |
|---|---|---|
| `historicalIntraday`（按交易日的历史分时索引） | ✅ | [`stk_mins`](https://tushare.pro/document/2?doc_id=370) 按交易日循环（分钟权限），按 `HistoricalIntradaySeries` 组织；工程适配层 `historicalIntradayFromMins()` 已支持，参考 `src/data/latest/historical-intraday.json` |
| `prevIntraday`（成交对比前一日分时） | ✅ | 前一交易日 [`stk_mins`](https://tushare.pro/document/2?doc_id=370) 的 `IntradayPoint[]` |
| `chips` / 筹码统计 | ⚠️ 可**升级为真实数据** | [`cyq_perf`](https://tushare.pro/document/2?doc_id=293)（`cost_5/15/50/85/95pct`、`weight_avg`、`winner_rate`，2018 年起）与 [`cyq_chips`](https://tushare.pro/wctapi/documents/294.md)（`price`、`percent`%，2018 年起）需 **5000 积分**特色数据；适配层 `chipsFromTushare()` 映射（胜率/100、分位近似 90/70 区间、percent/100），属**近似口径**。缺省时由 `buildChipDistribution()` 用日 K + 换手率确定性派生 |
| `intradayMulti` | ❌ 非注入通道 | 由 `deriveDataset()` 从 `intraday` 派生；要真实多日分时走 `historicalIntraday` 注入 + 历史分时覆盖视图 |
| `trades`（真实逐笔成交） | ❌ | 公开 HTTP 无逐笔成交流；工程由 `buildTradeSeries(intraday)` 按分钟量额锚定派生**示意**数据。`HistoricalIntradaySeries.trades` 可注入授权数据（如 3 秒合并分笔），但那是外部采集、非 Tushare |
| `depthFull` / `depthScenarios` | ❌ | 依赖 `orders` 事件流回放 |

## 5. 补全路线图（按权限分级）

| 阶段 | 门槛 | 新增接口 | 能补全的数据 | 组件形态 |
|---|---|---|---|---|
| 0 | 0 / 120 积分 | [`daily`](https://tushare.pro/document/1?doc_id=27)、[`stock_basic`](https://tushare.pro/document/2?doc_id=25)、[`realtime_quote`](https://tushare.pro/document/2?doc_id=315) | `bars`、`manifest` 基础项、`depth` 五档 | 主图 K 线、页头、五档盘口；分时与竞价降级 |
| 1 | 2000 积分 | [`daily_basic`](https://tushare.pro/document/1?doc_id=32)、[`stk_limit`](https://tushare.pro/document/2?doc_id=183)、[`trade_cal`](https://tushare.pro/document/1?doc_id=40)、[`adj_factor`](https://tushare.pro/wctapi/documents/28.md) | `manifest` 完整（`floatShares` / 官方涨跌停价 / 交易日历）、`bars` 换手率与复权 | 页头换手率、涨跌停价、四态配色准确 |
| 2 | 独立权限 · 历史分钟 | `stk_mins(1min)` | `intraday`、`historicalIntraday`、`prevIntraday` | 分时主图、历史分时覆盖视图、成交对比副图 |
| 3 | 5000 积分 | [`cyq_perf`](https://tushare.pro/document/2?doc_id=293)、[`cyq_chips`](https://tushare.pro/wctapi/documents/294.md) | `chips` 真实化（替代估算模型） | 筹码分布与统计（近似口径） |
| 4 | 表二 · 集合竞价成交 | [`stk_auction_o`](https://tushare.pro/document/2?doc_id=353) / [`stk_auction_c`](https://tushare.pro/document/2?doc_id=354) / [`stk_auction`](https://tushare.pro/document/2?doc_id=369) | 仅**汇总诊断**，不能生成 `auction` 过程 | 竞价列仍隐藏 |
| 5 | 无解（需 L2 授权 / 厂商） | — | `auction` 9 秒过程、`orders`、`depth` 十档/全景、`depthFull`、`depthScenarios`、真实 `trades` | 相关入口按 `docs/07` 降级隐藏 |

## 6. 当前 demo 与工程适配层的对应

- `tushare.html` 已采集：[`daily`](https://tushare.pro/document/1?doc_id=27)、[`stock_basic`](https://tushare.pro/document/2?doc_id=25)、[`daily_basic`](https://tushare.pro/document/1?doc_id=32)、[`stk_limit`](https://tushare.pro/document/2?doc_id=183)（积分接口，可走 `backup_token` + 积分高速服务器）、[`stk_mins`](https://tushare.pro/document/2?doc_id=370)、[`stk_auction_o`](https://tushare.pro/document/2?doc_id=353)、[`stk_auction_c`](https://tushare.pro/document/2?doc_id=354)（独立权限接口，正常 token 兜底）。
- 未接入但可补：[`realtime_quote`](https://tushare.pro/document/2?doc_id=315)（五档 `depth`）、[`trade_cal`](https://tushare.pro/document/1?doc_id=40) / [`adj_factor`](https://tushare.pro/wctapi/documents/28.md)（manifest 与复权增强）、[`cyq_perf`](https://tushare.pro/document/2?doc_id=293) / [`cyq_chips`](https://tushare.pro/wctapi/documents/294.md)（真实筹码）、[`stk_mins`](https://tushare.pro/document/2?doc_id=370) 按日循环（历史分时注入）。
- 纯函数适配层 `buildDatasetFromTushare()`（`pure` 子入口）已声明 [`stk_mins`](https://tushare.pro/document/2?doc_id=370) / [`cyq_perf`](https://tushare.pro/document/2?doc_id=293) / [`cyq_chips`](https://tushare.pro/wctapi/documents/294.md) / [`realtime_quote`](https://tushare.pro/document/2?doc_id=315) / [`trade_cal`](https://tushare.pro/document/1?doc_id=40) / [`adj_factor`](https://tushare.pro/wctapi/documents/28.md) 等输入并收口单位与口径；`auction` / `trades` / `orders` / `depthFull` / `depthScenarios` 明确留空。
- 接入时不要伪造 Level-2 数据：缺字段时由缺数据降级体系隐藏入口、不渲染半可用控件。

## 7. 判定口径与复核

本文「可得 / 部分可得 / 不可得」按 **Tushare 公开 HTTP 接口（doc_id=130 协议）+ 官方权限表（doc_id=290）** 判定；表二未列出的 A 股 Level-2 逐笔委托、十档全景盘口、竞价 9 秒过程一律记为不可得。积分与价格以官方页面为准（个人价格；机构为 10 倍），接口字段/起始日期/更新时点可能变化，采集前建议按本文官方链接复核。
