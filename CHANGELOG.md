# 变更记录

## 未发布（2026-12-07，v1.16.0 之后）

- `docs/09` 新增 §3.1「六份数据分别涉及的 Tushare 接口」：按 manifest / bars / intraday / auction / depth / orders 分组列出接口名与官方介绍地址、取用字段与权限档，标注 auction/orders 无可得接口；§3 原表格接口名同步链接化，`docs/10` 加交叉引用。

- `docs/10` 补全接口索引：15 个 Tushare 接口名与官方介绍地址（`doc_id`）、权限档、对应补全数据项，正文接口名同步链接化，另附 HTTP 协议 / 权限表 / 权限中心 / 积分明细表通用链接。

- 新增 `docs/10-Tushare数据可得性研究.md`：按 6 份 L0 输入 + 可选注入 + 派生字段给出可得/部分可得/不可得矩阵，含官方积分与独立权限门槛、逐项接口映射与换算、按权限分级的补全路线图及 L2 缺口降级结论；README 加索引。

- 复核并修正 `docs/09`：补 Tushare HTTP 协议（doc_id=130）与镜像站地址、双 Token 分流（doc_id=290 表一/表二）、3/6/10 秒重试与补全机制、可选注入通道（第 7 份数据与 historical-intraday.json 示例）、demo 覆盖段的机制说明；修正 `manifest.files` 必填/可省略的表述冲突与示例路径，补 `src/data/SOURCES.md` 引用。

- 清理 `src/data/raw/` 下 4 份全工程零引用的原始归档（`latest_sina_day.json`、`em_order_attempt.json`、`latest_tx_detail.txt`、`latest_tx_qfq_day.json`，已备份到 /tmp）；核对顶层 6 文件、`latest/` 补充集与 15 份 raw 归档均被引用。整理 `src/data/SOURCES.md` / `latest/SOURCES.md`：修正 225+→324+ 测试计数、重建来源表述与 em_depth 留档说明，新增目录清单表，并把该节同步进 `build-sample-data.mjs` / `build-latest-data.mjs` 生成模板避免 `npm run data` 覆盖回退。

- 新增 `docs/09-外部数据采集清单与结构定义.md`：完整形态所需 6 份外部输入（manifest + bars/intraday/auction/depth/orders）、可直接用于采集脚本的 TS 结构定义、Tushare 接口映射与单位换算、采集顺序/校验、当前 demo 覆盖缺口；README 加索引并清理重复段。

- Tushare demo 接入 `stk_auction_o` / `stk_auction_c` 竞价汇总（正常 token、失败重试与补全体系），页面诊断区展示每交易日一条 OHLC 汇总；公开接口无 9 秒过程数据，不伪造组件竞价序列。

- 清理组件发包中的示例数据：模板页头初始「贵州茅台 / 600519.SH」改为中性占位，筹码分布算法不再硬编码示例标的（改为 `opts.symbol` 由 `deriveDataset` 注入 `manifest.symbol`），输入契约提示文案去掉具体代码；新增发布门禁契约，`npm pack` 复查包内无示例标的与 `src/data`。

- Tushare demo 权限分类补充开盘集合竞价 `stk_auction_o` 与收盘集合竞价 `stk_auction_c`：二者属非积分特权接口，登记到 `INDEPENDENT_APIS`，一律走正常 token（兜底）。

- 修复 `price-pane.overlayText()` 在序列为空 / 视口未对齐的空帧读取 `undefined.preClose` 抛 `TypeError`；空序列改为不渲染页头明细。

- 纠正 Tushare demo 权限分流口径：官方表一「积分接口」才走 `backup_token` + 积分高速服务器；表二「需单独开通权限」的独立权限接口（`stk_mins` 等）一律走正常 token，正常 token 兜底全部接口。

- Tushare demo 增加接口失败自动重试（3/6/10 秒共 3 次）与全局「数据补全刷新」按钮：只重发失败接口并重新组装数据，全部成功时按钮置灰。

- Tushare demo 页按官方 doc_id=290 做双 Token 分流；分流逻辑只在 demo 页与本地代理脚本，不进入组件发包代码（具体口径见本段首条纠正说明）。

- Tushare 示例分时诊断：`stk_mins` 单独处理并保留失败原因（需开通「A股历史分钟」权限），查询覆盖近 30 天 / 官方 19:00:00，最新日线日无分钟数据时回退到有分钟数据的交易日；状态栏不再把日 K 末点占位误报为分时点。

- 信息栏同列标签字数不同（如「开」/「量比」）导致数值右边缘差一个汉字宽；数值 `b` 加 `margin-left:auto` 推到列右端，两行严格右对齐。

- 信息栏数值槽由 58px 放宽到 76px：成交量「7251.1万股」等长数值完整显示，数字仍严格右对齐且两行不跳动。

- 信息栏数值槽统一 58px 右对齐（K 线明细移除逐项 `width`），4+4 网格上下严格对齐；换手率与量比缺失时经 `fmtTurnover()` 统一显示 `-`，不再出现 `Infinity%` / 截断，也不报错。

- 新增 Tushare 实时数据示例入口 `tushare.html`：页面壳提供 Token 配置（localStorage 缓存）与股票切换，按 doc_id=130 协议经同源 `/api/tushare` 无状态代理取 `daily` 日 K 与 `stk_mins` 最新分时，复用 `dist/pure.js` 的 `buildDatasetFromTushare` 注入组件；组件本体保持纯输入。新增接入契约测试。 代理缺失时页面给出重启 `npm run serve` 的明确诊断，启动日志打印代理端点。

- 发布通道统一为 GitHub Actions（推送 `v*` tag 触发 `publish.yml`），本地不再执行 `npm publish`；`prepublishOnly` 前置 `scripts/assert-ci-publish.mjs` 防呆，非 CI 环境直接终止，应急可用 `CI_PUBLISH_ALLOW_LOCAL=1` 放行。README「本机发布」段改为「发布通道：统一走 CI」，并清理重复句。

## v1.16.0（2026-12-07）

- 页头「均」恒与图中均价线同色：`HeadMetric.tone` 扩展 `'avg'`，复用 `--sw-avg` / `PALETTE.avg`；分时与历史分时一致，默认（muted）态不弱化为灰色。
- K 线信息栏新增「收」（该根收盘价），顺序统一为「开 / 高 / 低 / 收 / 量比 / 换 / 量 / 额」8 项 4+4；与开 / 高 / 低同基准、与分时「收」共用 `toneUpDown`。
- 大单透视午休合并标签 `11:30/13:00` 的 `/` 中心按 SVG 实际字形边界严格对齐中间刻度；新增对应契约，测试总数 321。
- 模块化与类型完整性审查：清理 `segmentOverlay` 未使用参数（含 2 处调用与契约同步），`--noUnusedLocals --noUnusedParameters` 零错误；生成型 `docs/05` 复核无漂移。

**校验**：321 个行为与契约测试、分层契约 7/7、`npm run check`、tsc strict / `--noUnusedParameters` 全通过；全量文档审计无漂移，80 场景 0 异常。

## v1.15.0（2026-12-06）

**历史分时与定位体系**
- 单击定住扩展到分时 / 历史分时，页头、副图、行情条回落到定位点；定位实线竖线与 hover 虚线独立。
- 历史分时定位时右侧盘口与逐笔明细呈现 hover 同款效果：该分钟高亮并滚动到可见区、盘口按分钟现价回放；移出回落到定位点。
- 分时统计区间左端优先取界面上可见的定位点，否则保持默认 1 小时。
- 历史分时节标题日期带时刻（hover / 定位取该分钟，收盘回落 15:00）；历史明细展开态点「播放」自动收起明细。

**信息栏与布局**
- 分时 / 历史分时页头信息栏统一为「高 / 低 / 均 / 开 / 量 / 额 / 换 / 收」8 项 4+4 两行，同款涨红跌绿；分时未收盘「收」显示 `-`。历史页头汇总新增「均」。
- 历史分时行情条调整为「价格 / 涨跌 / 均价 / 幅 / 量 / 额」6 项，标签与值统一宽度；按行情条自身宽度只在「1 行 6 项」与「2 行各 3 项」间切换，极窄只压缩尺寸不产生遮挡；去除行情条时间槽与涨停 / 跌停项。
- 四色图例与 MA 值上下调换；K 线明细「日量比」更名「量比」。
- 大单透视：左栏下限按头部控件最小需求设为 288px，共享日期触发器收至 104px（历史分时同款同步）；过滤控件移到顶部留白正中。
- 竞价列按全量序列点数定基准，滚轮缩放视口不改变竞价空间比例，仅组件宽度变化时同比缩放。

**导出与模块**
- 修复整体导出图丢失坐标刻度：覆盖视图的历史分时 mini 也通过自身浮层合成位图导出。
- 新增 `metrics-overflow` / `toolbar-overflow` 独立模块与对应契约；收盘时刻兜底收敛到 `TIME.SESSION_END`。

**校验**：319 个行为与契约测试、分层契约 7/7、`npm run check`、tsc strict / noUnusedLocals 全通过；80 场景 0 异常。
