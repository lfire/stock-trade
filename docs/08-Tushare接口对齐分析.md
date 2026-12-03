# 08 · Tushare Pro 接口对齐分析

> 目的：后继组件会尝试接入 Tushare 接口数据。本文对照 Tushare Pro 官方接口定义与 `stock-trade` 组件的数据需求，列出差异、判定影响，并说明已做的对齐与仍需接入方处理的部分。
> 结论先行：**结构可以直接对齐，最大的差异在单位、复权、官方涨跌停价与 Level-2 数据缺口**；前三者已由新增的纯函数适配层收口，后者由工程既有的缺数据降级体系承接。

## 1. 官方接口依据（2026-12-03 核对）

| 接口 | 用途 | 关键输出字段（单位） | 官方链接 |
|---|---|---|---|
| `daily` | 未复权 A 股日线，盘后 15–16 点入库 | `ts_code`、`trade_date`(YYYYMMDD)、`open/high/low/close/pre_close/change`、`pct_chg`(%)、`vol`(**手**)、`amount`(**千元**) | https://tushare.pro/document/1?doc_id=27 |
| `stk_mins` | 历史分钟行情（1/5/15/30/60min） | `trade_time`(`YYYY-MM-DD HH:MM:SS`)、`open/close/high/low`、`vol`(**股**)、`amount`(**元**) | https://tushare.pro/document/2?doc_id=370 |
| `pro_bar` | 通用行情，支持 `adj=qfq/hfq`、`freq`、`ma`、`factors` | 同上，附复权价与均线 | https://tushare.pro/document/1?doc_id=109 |
| `adj_factor` | 复权因子 | `trade_date`、`adj_factor` | https://tushare.pro/wctapi/documents/28.md |
| `daily_basic` | 每日指标 | `turnover_rate`(%)、`turnover_rate_f`(%)、`volume_ratio`、`float_share`(**万股**)、`total_mv`(万元)、`limit_status`(0–6) | https://tushare.pro/document/1?doc_id=32 |
| `stk_limit` | 官方每日涨跌停价 | `pre_close`、`up_limit`、`down_limit` | https://tushare.pro/document/2?doc_id=183 |
| `stock_basic` | 标的资料 | `ts_code`(带 `.SH/.SZ/.BJ`)、`symbol`(6 位)、`name`、`exchange`、`list_date` | https://tushare.pro/document/2?doc_id=25 |
| `trade_cal` | 交易日历 | `cal_date`(YYYYMMDD)、`is_open`、`pretrade_date` | https://tushare.pro/document/1?doc_id=40 |
| `cyq_perf` | 每日筹码及胜率 | `cost_5/15/50/85/95pct`、`weight_avg`、`winner_rate`(%) | https://tushare.pro/document/2?doc_id=293 |
| `cyq_chips` | 每日筹码分布 | `price`、`percent`(%) | https://tushare.pro/wctapi/documents/294.md |
| `stk_auction` / `stk_auction_c` | 当日开盘 / 收盘集合竞价**汇总** | `vol`(股)、`price`、`amount`(元) / `open/high/low/close`、`vwap` | https://tushare.pro/document/2?doc_id=369 、 https://tushare.pro/document/2?doc_id=354 |
| `realtime_quote` | 实时五档快照（爬虫版） | `b1_p/b1_v … a5_p/a5_v`（量单位**手**）、`date`、`time`、`price` | https://tushare.pro/document/2?doc_id=315 |
| `stk_factor` | 技术因子（含前/后复权 OHLC、MACD 等） | `close_qfq/hfq`、`adj_factor`、MACD/KDJ/RSI… | https://tushare.pro/document/2?doc_id=296 |

HTTP 统一返回 `{ data: { fields: string[], items: (string|number|null)[][] } }`，见 https://tushare.pro/document/1?doc_id=130 。

## 2. 组件的数据需求

工程 `ChartDataset`（`src/types.ts`）的 L0 输入与派生字段，详见 `docs/05-数据输入契约与模块出入参.md`：

| 键 | 形态 | 关键字段与单位 |
|---|---|---|
| `manifest` | 必填对象 | `symbol`(6 位代码)、`name`、`tradeDate`(YYYY-MM-DD)、`close/preClose`、`floatShares`(**股**)、`limitRate`(比例)、`adjust`、`session`、`tradeDates`、`preCloseByDate`、`units`、`provenance` |
| `bars` | 必填 `Bar[]` | `tradeDate`(YYYY-MM-DD)、OHLC(元)、`preClose`、`volume`(**股**)、`amount`(**元**)、`turnoverRate`(**%数值**)、`pctChg`(%)、`limitState`(5 态) |
| `intraday` | 必填 `IntradayPoint[]` | `time`(`HH:MM`)、`tradeDate?`、`price`、`avgPrice`、`volume/amount`(**分钟增量**，股/元)、累计量额、`session`、`timestamp`(UTC ms) |
| `auction` | 可选 | 9 秒节点虚拟撮合序列，`phase=open/close`，`matchedQty/unmatchedQty`(**手**) |
| `trades` | 可选 | 逐笔明细（含买卖方向、委托号、授权标记） |
| `orders` | 可选 | Level-2 逐笔委托事件流（NEW/FILL/CANCEL） |
| `depth` / `depthFull` / `depthScenarios` | 可选 | 五/十档快照、全景委托簿、盘口场景 |
| `chips` | 可选 | `ChipStat`（90/70 成本区间、集中度、`profitRatio` **0–1**、`avgCost`）、`ChipHistogram.ratios` **0–1** |
| `historicalIntraday` / `intradayMulti` / `prevIntraday` | 可选 | 按交易日索引的 242 点分钟序列、多日分时、前一日分时 |

统一口径：**价格元、成交量股、成交额元、百分比为数值（1.77 = 1.77%）、时间市场本地字符串、timestamp UTC 毫秒**。

## 3. 差异对照与对齐结论

| # | 维度 | 工程定义 | Tushare | 差异级别 | 对齐方式 |
|---|---|---|---|---|---|
| 1 | 代码 | `manifest.symbol` 6 位 | `ts_code`（`000001.SZ`）、`symbol` 6 位 | 小 | `splitTsCode()` 拆出 symbol + 交易所；`manifest.tsCode` 另存 |
| 2 | 日期 | `YYYY-MM-DD` | `trade_date` `YYYYMMDD` | 小 | `toIsoDate()` 归一 |
| 3 | 分钟时间 | `time:HH:MM` + `tradeDate` + `timestamp` UTC ms | `trade_time` 完整时间戳 | 中 | `minuteKey()` + `marketTimeToUtcMs()`（默认 +08:00） |
| 4 | 日线成交量 | **股** | `daily.vol` **手** | **大** | `handsToShares()` ×100；`stk_mins.vol` 已是股，不二次换算 |
| 5 | 日线成交额 | **元** | `daily.amount` **千元** | **大** | `thousandYuanToYuan()` ×1000；`stk_mins.amount` 已是元 |
| 6 | 流通股本 | **股** | `daily_basic.float_share` **万股** | **大** | `tenThousandSharesToShares()` ×10000 |
| 7 | 换手率 / 涨跌幅 | % 数值 | `turnover_rate`、`pct_chg` 同为 % | 小 | 直接映射；`volume_ratio` 量比不覆盖工程派生指标 |
| 8 | 复权 | `manifest.adjust` 声明数据集口径（qfq/hfq/none） | `daily` **未复权**；`adj_factor` 另给因子 | **大** | `applyAdjustFactors()`：qfq = 价 × 当日因子 / 最新因子，hfq = 价 × 因子；成交量/额不缩放；复权后重算涨跌额/幅/振幅 |
| 9 | 涨跌停价 | `limitRateFor()` 按代码/名称推 ±10/20/30/5%，再四舍五入 | `stk_limit` 给**官方** `up_limit/down_limit`（含 ST、科创、新股等规则，精确到分） | **大** | 新增 `manifest.limitPricesByDate`；`limitPricesFor(..., official)` **官方价优先**，未注入时保持原推导（现有数据集零影响） |
| 10 | 涨跌停四态 | `limitState` 5 态（含炸板） | `daily_basic.limit_status` 0–6 枚举 | 中 | 适配层用官方涨跌停价 + OHLC 判定四态，避免枚举语义与价格不符 |
| 11 | 筹码统计 | `profitRatio` 0–1、90/70 区间、`concentration=(high-low)/(high+low)`、`cost_50pct` 均成本 | `winner_rate`(%)、5/15/50/85/95 分位、`weight_avg` | 中 | `winner_rate/100`；90 区间≈5/95 分位、70 区间≈15/85 分位；集中度同式计算；文档标注为**近似口径** |
| 12 | 筹码分布 | `priceGrid` + `ratios`(0–1) | `cyq_chips.price` + `percent`(%) | 中 | `percent/100`，按价格升序对齐 |
| 13 | 集合竞价 | 9 秒节点虚拟撮合序列（open/close 两段，含未匹配量） | `stk_auction` / `stk_auction_c` **仅当日汇总一条** | **大（无过程数据）** | 适配层**不伪造** `auction`；留空后由缺数据降级体系隐藏竞价列 / 竞价开关 |
| 14 | 逐笔 / 委托流 / 十档全景 / 盘口场景 | `trades`、`orders`、`depthFull`、`depthScenarios` | Tushare 公开 HTTP 接口**无稳定等价数据**；`realtime_quote` 仅实时五档快照 | **大（数据缺口）** | `depth` 可由实时五档生成（手→股）；其余留空，交缺数据降级体系隐藏入口（大单透视、全景盘口、逐笔明细等） |
| 15 | 历史分时 / 多日分时 | 按交易日 242 点序列 | `stk_mins(1min)` 可覆盖交易日分钟（需单独权限） | 中 | 按交易日分组构造 `HistoricalIntradaySeries`（`source:'custom'`）；缺失分钟不插值，累计量额与均价由真实增量重算 |
| 16 | 交易日历 / 标的资料 | `manifest.tradeDates`、`name` | `trade_cal`、`stock_basic` | 小 | 直接映射 |
| 17 | 数据可得性元数据 | `units`、`provenance`、`source` | 无 | 小 | 适配层按接口生成（区分 `public-eod` / `vendor-minute` / `level2-licensed`） |

**分级结论**

- **可直接映射**：#1、#2、#7、#16、#17。
- **需确定性换算（已对齐）**：#3–#6、#8–#12、#15。
- **较大差异、已做接口级对齐**：#9 官方涨跌停价（改了 `Manifest` 与 `limitPricesFor`）、#8 复权、`#11/#12` 筹码口径。
- **Tushare 公开接口无对应、必须降级**：#13 竞价过程、#14 Level-2 逐笔/委托/全景盘口。工程已有完整降级矩阵（见 `docs/07`），这些字段留空时相关入口会自动隐藏、不报错。

## 4. 适配层用法

新增 `src/adapters/tushare.ts`（纯函数、SSR 安全、不请求网络），从 `@lfire/stock-chart/pure` 导出：

```js
import { buildDatasetFromTushare } from '@lfire/stock-chart/pure';

// HTTP 响应：{ data: { fields, items } }，直接把 data 传入
const source = {
  stock_basic:     basicRes.data,
  daily:           dailyRes.data,          // 必填：bars 来源
  daily_basic:     basicDailyRes.data,     // 可选：换手率 / 流通股本
  stk_limit:       limitRes.data,          // 可选：官方涨跌停价
  adj_factor:      factorRes.data,         // qfq/hfq 时必填
  stk_mins:        minsRes.data,           // 可选：分时 / 历史分时
  cyq_perf:        perfRes.data,           // 可选：筹码统计
  cyq_chips:       chipsRes.data,          // 可选：筹码分布
  realtime_quote:  quoteRes.data,          // 可选：实时五档
  trade_cal:       calRes.data,            // 可选：交易日历
};

const dataset = buildDatasetFromTushare(source, {
  adjust: 'qfq',          // 'none'（默认）| 'qfq' | 'hfq'
  utcOffsetHours: 8,      // A 股默认 +8
  tradeDate: '2026-11-13' // 默认取 daily 最后一个交易日
});
document.querySelector('stock-workspace').data = dataset;
```

也接受等价的对象数组（`[{ trade_date: '20250218', ... }]`）。工具函数 `parseTushareTable / toIsoDate / splitTsCode / handsToShares / thousandYuanToYuan / tenThousandSharesToShares / marketTimeToUtcMs / applyAdjustFactors` 均可单独调用。

**接入时建议**：先用 `daily + stock_basic + stk_limit + daily_basic` 跑通 K 线与页头；再按权限补 `stk_mins`（分时、历史分时）、`cyq_*`（筹码）、`realtime_quote`（实时五档）；Level-2 相关能力保持降级，不要伪造逐笔 / 委托数据。`manifest.provenance` 已标注每个字段的可得性与是否需授权，可直接用于前端提示。

## 5. 接入注意事项

1. **积分与权限**：`daily` 120 分起、`daily_basic`/`stk_limit`/`adj_factor` 2000 分起；`stk_mins` 分钟数据需单独开通权限；`cyq_*` 属特色数据（10000 分以上）。频次与单次条数限制以官方文档为准。
2. **更新时点**：日线 15–16 点入库、每日指标 15–17 点、涨跌停价盘前 9 点、复权因子盘前 9:15–9:20；盘中展示需明确「尚未收盘」的数据边界。
3. **复权口径**：`pro_bar` 是按 `end_date` 动态前复权，`stk_factor` 是最新交易日快照前复权，两者可能不一致；本适配层用 `adj_factor` 显式复权，结果由 `manifest.adjust` 声明，便于追溯。
4. **单位元数据**：`manifest.units` 已写明各字段单位；若接入方直接提供自家数据而非走适配层，务必遵循「股 / 元 / %数值 / UTC ms」口径（README「数据输入契约」）。
5. **缺数据降级**：Tushare 未提供竞价过程与 Level-2 数据时，`auction/trades/orders/depthFull/depthScenarios` 保持 undefined；组件会隐藏竞价开关、逐笔明细 / 全景盘口 / 大单透视等入口，不会渲染空白控件或抛错（见 `docs/07` 的 35 个场景）。
6. **筹码口径差异**：Tushare 筹码是其自建估算模型，与工程原 `buildChipDistribution()` 的三角形分布模型不同；分位近似只保证结构与量纲一致，数值不可跨平台直接比较。

## 6. 变更记录

| 日期 | 内容 |
|---|---|
| 2026-12-03 | 核对 Tushare Pro 官方接口定义，完成与工程数据契约的 17 项差异分析；新增 `src/adapters/tushare.ts` 纯函数适配层（单位 / 代码 / 日期 / 时间 / 复权 / 官方涨跌停价 / 筹码口径 / 实时五档）；`Manifest` 增 `tsCode`、`limitPricesByDate`，`limitPricesFor` 支持官方价优先；新增 3 项适配层测试（307 项），README 与本文同步。 |
