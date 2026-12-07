# 最新真实数据补充集 · 2026-11-30

> 本目录由 `node scripts/build-latest-data.mjs` 从 `src/data/raw/` 的归档原始响应生成，**不覆盖** `src/data/` 下固定交易日 2026-11-13 的示例数据（固定示例用于保证 324+ 个行为与契约测试与 `npm run check` 口径稳定）。

## 数据清单

| 文件 | 来源 | 真实性 | 说明 |
|---|---|---|---|
| `bars_1d.json` | 东财 push2his kline（fqt=1）历史归档 + 2026-11-30 最新尾部 | 真实 | 946 根（2023-01-03 → 2026-11-30）；补齐 11-16 ~ 11-30 共 11 个交易日，并用真实收盘值覆盖归档中 11-16 的盘中未完成 K 线 |
| `intraday_20261130.json` | 腾讯 minute/query | 真实 | 267 点（09:30–15:30，含盘后 25 点）；累计量额已差分，15:00 累计量额锚定当日日 K |
| `historical-intraday.json` | 腾讯 day/query | 真实 | 近 5 个交易日 × 267 点，按 tradeDate 索引，作为 `historicalIntraday` 注入通道数据（`source: 'custom'`） |
| `depth_20261130.json` | 腾讯 qt.gtimg.cn（GBK） | 真实（L1 五档） | 收盘后快照，5 档；十档属 Level-2，需授权，本集不提供 |
| `trades_20261130.json` | 东财 details/get | 真实（3 秒合并分笔） | 200 条，含盘后固定价交易；**不是交易所逐笔**，无委托号/撤单，不能作为 `orders` 输入 |
| `manifest.json` | 上述 + 东财 push2 stock/get（f85 复核） | 真实 | 昨收/开收盘取当日日 K；流通股本 1,250,081,601 股经 f85 复核未变 |

## 口径与已知边界

- 单位：价格元、成交量股（东财「手」×100、腾讯「手」×100）、成交额元、百分比为 % 数值；时间保留市场本地字符串，timestamp 为 UTC 毫秒。
- 分时常规段（≤15:00）成交量/额与当日日 K 严格闭合；盘后 15:01–15:30 不参与日 K 量能。
- `auction` 与 `orders` **未提供**：集合竞价 9 秒过程与逐笔委托属 Level-2 授权数据，公开源不可得。若要用 `preset: 'full'`，需显式挂载固定示例的示意输入并标注其非本交易日数据；推荐按最小模块装载：
  ```js
  ws.config = { modules: ['core', 'price-intraday', 'price-candle', 'indicator', 'header', 'toolbar'] };
  ws.data = await loadDataset('/data/latest', { modules: ['core','price-intraday','price-candle','indicator','header','toolbar'] });
  ```
- `historicalIntraday` 是 `DataKey`，可经 `manifest.files.historicalIntraday` 由 `loadDataset` 加载（需启用依赖该键的模块），或内存注入；`prevIntraday` 不是 DataKey，只能内存注入。
- `trades_20261130.json` 可经 `historicalIntraday[tradeDate].trades` 注入逐笔列表，但买卖单视图/大单透视仍需真实委托号。
- 主图 1~5 日分时（`intradayMulti`）恒由 `deriveDataset()` 派生，不受本集注入影响；如需显示真实多日分时，按 `docs/06` §5.9 增加注入通道。

## 原始数据归档

`src/data/raw/latest_*` 保存本次抓取的原始响应（东财/腾讯/新浪），便于复核字段、单位与抓取时点；`scripts/fetch-public-data.mjs` 可重抓公开源，本集用 `scripts/build-latest-data.mjs` 重建。

> 本集仅用于验证组件数据结构与渲染，不构成投资建议；Level-2 授权边界见 `docs/06` §7.1 / §7.2。
