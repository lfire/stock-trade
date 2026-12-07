#!/usr/bin/env node
/**
 * 生成「最新真实数据补充集」到 src/data/latest/（不覆盖固定示例 src/data/*.json）。
 *
 * 数据来源均为 src/data/raw/ 下的归档原始响应：
 *   em_kline_qfq.json                 东财 push2his 日 K（历史归档，含一根 11-16 盘中未完成 K 线）
 *   latest_em_kline_qfq_tail.json    东财 push2his 日 K 最新尾部（2026-11-02 ~ 11-30，真实收盘值）
 *   latest_tx_minute.json            腾讯 minute/query 当日分时（累计量额）
 *   latest_tx_day5.json              腾讯 day/query 近 5 交易日分时（累计量额）
 *   latest_tx_quote.txt              腾讯 qt.gtimg.cn 五档 L1 快照（GBK）
 *   latest_em_details.json           东财 details/get 3 秒合并分笔
 *
 * 用法：node scripts/build-latest-data.mjs
 * 产出：src/data/latest/{manifest.json,bars_1d.json,intraday_*.json,depth_*.json,
 *       historical-intraday.json,trades_*.json,SOURCES.md}
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawDir = path.join(root, 'src', 'data', 'raw');
const outDir = path.join(root, 'src', 'data', 'latest');
const LOT_SIZE = 100;
const r2 = (v) => Math.round(v * 100) / 100;
const read = (f) => readFileSync(path.join(rawDir, f));
const readJson = (f) => JSON.parse(read(f).toString('utf8'));
const writeJson = (f, obj) => writeFileSync(path.join(outDir, f), JSON.stringify(obj));
const isoOf = (yyyymmdd) => `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
const stampOf = (yyyymmdd) => yyyymmdd.replace(/-/g, '');
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------- 1. bars
// 尾部数据优先，覆盖历史归档中 2026-11-16 的盘中未完成 K 线。
const byDate = new Map();
for (const line of readJson('em_kline_qfq.json').data.klines) byDate.set(line.slice(0, 10), line);
for (const line of readJson('latest_em_kline_qfq_tail.json').data.klines) byDate.set(line.slice(0, 10), line);
const bars = [...byDate.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, line]) => {
    const [d, o, c, h, l, vol, amt, amp, pct, chg, turn] = line.split(',');
    const close = Number(c), change = Number(chg);
    return {
      timestamp: Date.parse(`${d}T00:00:00Z`), tradeDate: d,
      open: Number(o), high: Number(h), low: Number(l), close,
      preClose: r2(close - change),
      volume: Number(vol) * LOT_SIZE, amount: Number(amt),
      turnoverRate: Number(turn), amplitude: Number(amp), pctChg: Number(pct), change,
    };
  });
const lastBar = bars.at(-1);
const tradeDate = lastBar.tradeDate;

// ---------------------------------------------------------------- 2. intraday
const txMinute = readJson('latest_tx_minute.json').data.sh600519.data;
if (isoOf(txMinute.date) !== tradeDate) {
  throw new Error(`腾讯分时日期 ${txMinute.date} 与日 K 末根 ${tradeDate} 不一致，请重抓`);
}
const intraday = [];
let prevVol = 0, prevAmt = 0;
for (const line of txMinute.data) {
  const [hm, px, cumVol, cumAmt] = line.split(' ');
  const time = `${hm.slice(0, 2)}:${hm.slice(2)}`;
  const cumShares = Number(cumVol) * LOT_SIZE, cumYuan = Number(cumAmt);
  intraday.push({
    time, price: Number(px),
    volume: cumShares - prevVol, amount: r2(cumYuan - prevAmt), tradeDate,
  });
  prevVol = cumShares; prevAmt = cumYuan;
}
// 15:00 累计量额锚定当日日 K（盘后 15:01–15:30 点保留原样，不参与日 K 量能）
const p1500 = intraday.find((p) => p.time === '15:00');
const regular = intraday.filter((p) => p.time <= '15:00');
if (p1500 && lastBar) {
  const sumVol = regular.reduce((s, p) => s + p.volume, 0);
  const sumAmt = regular.reduce((s, p) => s + p.amount, 0);
  p1500.volume = Math.max(0, p1500.volume + lastBar.volume - sumVol);
  p1500.amount = r2(p1500.amount + lastBar.amount - sumAmt);
}

// ---------------------------------------------------------------- 3. 近 5 日真实分时（注入通道）
const day5 = readJson('latest_tx_day5.json').data.sh600519.data;
const historicalIntraday = {};
for (const day of day5) {
  const d = isoOf(day.date);
  const bar = bars.find((b) => b.tradeDate === d);
  const points = [];
  let pv = 0, pa = 0;
  for (const line of day.data) {
    const [hm, px, v, a] = line.split(' ');
    const time = `${hm.slice(0, 2)}:${hm.slice(2)}`;
    const cumShares = Number(v) * LOT_SIZE, cumYuan = Number(a);
    points.push({
      timestamp: Date.parse(`${d}T${time}:00+08:00`), time, tradeDate: d,
      price: Number(px), volume: cumShares - pv, amount: r2(cumYuan - pa),
      avgPrice: cumShares > 0 ? r2(cumYuan / cumShares) : Number(px),
      cumulativeVolume: cumShares, cumulativeAmount: r2(cumYuan),
      session: time <= '11:30' ? 'morning' : time <= '15:00' ? 'afternoon' : 'afterHours',
      source: 'custom',
    });
    pv = cumShares; pa = cumYuan;
  }
  historicalIntraday[d] = {
    tradeDate: d, points,
    preClose: bar ? bar.preClose : 0,
    source: 'custom',
  };
}

// ---------------------------------------------------------------- 4. 五档 L1 盘口
// 腾讯 qt.gtimg.cn 为 GBK，中文简称不参与解析，按 latin1 取数字字段即可。
const qt = read('latest_tx_quote.txt').toString('latin1');
const f = qt.slice(qt.indexOf('="') + 2, qt.lastIndexOf('"')).split('~');
const levelAt = (i) => ({ price: Number(f[i]), volume: Number(f[i + 1]) * LOT_SIZE });
const t = f[30];
const depth = {
  timestamp: Date.parse(`${isoOf(t.slice(0, 8))}T${t.slice(8, 10)}:${t.slice(10, 12)}:${t.slice(12, 14)}+08:00`),
  bids: [9, 11, 13, 15, 17].map(levelAt),
  asks: [19, 21, 23, 25, 27].map(levelAt),
};

// ---------------------------------------------------------------- 5. 3 秒合并分笔（补充原始数据）
const details = readJson('latest_em_details.json').data.details;
const trades = details.map((line, i) => {
  const [time, px, vol, cnt, flag] = line.split(',');
  const price = Number(px), volume = Number(vol) * LOT_SIZE;
  return {
    timestamp: Date.parse(`${tradeDate}T${time}+08:00`), time, seq: i,
    price, volume, amount: r2(price * volume),
    side: flag === '1' ? 'B' : flag === '2' ? 'S' : 'N',
    rawSide: flag, sideSource: 'EM.f55',
    granularity: 'merged3s', tradeCount: Number(cnt),
    phase: time < '09:30:00' ? 'auction' : time > '15:00:00' ? 'afterHours' : 'continuous',
    license: 'public-demo',
  };
});

// ---------------------------------------------------------------- 6. manifest
const suffix = stampOf(tradeDate);
const files = {
  bars: 'bars_1d.json',
  intraday: `intraday_${suffix}.json`,
  depth: `depth_${suffix}.json`,
  historicalIntraday: 'historical-intraday.json',
};
const manifest = {
  symbol: '600519.SH', name: '贵州茅台', adjust: 'qfq', tradeDate,
  tradeDates: bars.slice(-5).map((b) => b.tradeDate),
  preCloseByDate: Object.fromEntries(bars.slice(-5).map((b) => [b.tradeDate, b.preClose])),
  preClose: lastBar.preClose, open: lastBar.open, close: lastBar.close,
  floatShares: 1250081601, limitRate: 0.1,
  session: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
  demoPatterns: [], files,
  provenance: {
    bars: { availability: 'public-eod', source: 'eastmoney/kline(qfq)', licensed: false },
    intraday: { availability: 'vendor-minute', source: 'tencent/minute+day-query', licensed: false },
    depth: { availability: 'l1-five-level', source: 'tencent/qt.gtimg.cn', licensed: false },
    historicalIntraday: { availability: 'vendor-5d', source: 'tencent/day-query', licensed: false },
  },
  units: {
    bars: { price: 'CNY', volume: 'share', amount: 'CNY', turnoverRate: 'percent', timestamp: 'UTC ms' },
    intraday: { price: 'CNY', volume: 'share', amount: 'CNY', timestamp: 'UTC ms' },
    depth: { price: 'CNY', volume: 'share', timestamp: 'UTC ms' },
  },
  generatedAt: new Date().toISOString(),
};

// ---------------------------------------------------------------- 7. 落盘
writeJson('bars_1d.json', bars);
writeJson(files.intraday, intraday);
writeJson(files.depth, depth);
writeJson('historical-intraday.json', historicalIntraday);
writeJson(`trades_${suffix}.json`, trades);
writeJson('manifest.json', manifest);

const sources = `# 最新真实数据补充集 · ${tradeDate}

> 本目录由 \`node scripts/build-latest-data.mjs\` 从 \`src/data/raw/\` 的归档原始响应生成，**不覆盖** \`src/data/\` 下固定交易日 2026-11-13 的示例数据（固定示例用于保证 324+ 个行为与契约测试与 \`npm run check\` 口径稳定）。

## 数据清单

| 文件 | 来源 | 真实性 | 说明 |
|---|---|---|---|
| \`bars_1d.json\` | 东财 push2his kline（fqt=1）历史归档 + 2026-11-30 最新尾部 | 真实 | ${bars.length} 根（${bars[0].tradeDate} → ${tradeDate}）；补齐 11-16 ~ 11-30 共 ${bars.length - 935} 个交易日，并用真实收盘值覆盖归档中 11-16 的盘中未完成 K 线 |
| \`${files.intraday}\` | 腾讯 minute/query | 真实 | ${intraday.length} 点（09:30–15:30，含盘后 25 点）；累计量额已差分，15:00 累计量额锚定当日日 K |
| \`historical-intraday.json\` | 腾讯 day/query | 真实 | 近 ${Object.keys(historicalIntraday).length} 个交易日 × ${day5[0].data.length} 点，按 tradeDate 索引，作为 \`historicalIntraday\` 注入通道数据（\`source: 'custom'\`） |
| \`${files.depth}\` | 腾讯 qt.gtimg.cn（GBK） | 真实（L1 五档） | 收盘后快照，5 档；十档属 Level-2，需授权，本集不提供 |
| \`trades_${suffix}.json\` | 东财 details/get | 真实（3 秒合并分笔） | ${trades.length} 条，含盘后固定价交易；**不是交易所逐笔**，无委托号/撤单，不能作为 \`orders\` 输入 |
| \`manifest.json\` | 上述 + 东财 push2 stock/get（f85 复核） | 真实 | 昨收/开收盘取当日日 K；流通股本 1,250,081,601 股经 f85 复核未变 |

## 口径与已知边界

- 单位：价格元、成交量股（东财「手」×100、腾讯「手」×100）、成交额元、百分比为 % 数值；时间保留市场本地字符串，timestamp 为 UTC 毫秒。
- 分时常规段（≤15:00）成交量/额与当日日 K 严格闭合；盘后 15:01–15:30 不参与日 K 量能。
- \`auction\` 与 \`orders\` **未提供**：集合竞价 9 秒过程与逐笔委托属 Level-2 授权数据，公开源不可得。若要用 \`preset: 'full'\`，需显式挂载固定示例的示意输入并标注其非本交易日数据；推荐按最小模块装载：
  \`\`\`js
  ws.config = { modules: ['core', 'price-intraday', 'price-candle', 'indicator', 'header', 'toolbar'] };
  ws.data = await loadDataset('/data/latest', { modules: ['core','price-intraday','price-candle','indicator','header','toolbar'] });
  \`\`\`
- \`historicalIntraday\` 是 \`DataKey\`，可经 \`manifest.files.historicalIntraday\` 由 \`loadDataset\` 加载（需启用依赖该键的模块），或内存注入；\`prevIntraday\` 不是 DataKey，只能内存注入。
- \`trades_${suffix}.json\` 可经 \`historicalIntraday[tradeDate].trades\` 注入逐笔列表，但买卖单视图/大单透视仍需真实委托号。
- 主图 1~5 日分时（\`intradayMulti\`）恒由 \`deriveDataset()\` 派生，不受本集注入影响；如需显示真实多日分时，按 \`docs/06\` §5.9 增加注入通道。

## 原始数据归档

\`src/data/raw/latest_*\` 保存本次抓取的原始响应（东财/腾讯/新浪），便于复核字段、单位与抓取时点；\`scripts/fetch-public-data.mjs\` 可重抓公开源，本集用 \`scripts/build-latest-data.mjs\` 重建。

> 本集仅用于验证组件数据结构与渲染，不构成投资建议；Level-2 授权边界见 \`docs/06\` §7.1 / §7.2。
`;
writeFileSync(path.join(outDir, 'SOURCES.md'), sources);

const sumRegularVol = regular.reduce((s, p) => s + p.volume, 0);
const sumRegularAmt = regular.reduce((s, p) => s + p.amount, 0);
console.log(`build-latest-data: tradeDate=${tradeDate}`);
console.log(`  bars=${bars.length} (${bars[0].tradeDate} -> ${tradeDate}), last=${JSON.stringify({ close: lastBar.close, volume: lastBar.volume, amount: lastBar.amount })}`);
console.log(`  intraday=${intraday.length} points, regular volume=${sumRegularVol}/${lastBar.volume}, amount=${r2(sumRegularAmt)}/${lastBar.amount}`);
console.log(`  historicalIntraday=${Object.keys(historicalIntraday).length} days x ${day5[0].data.length} points`);
console.log(`  depth=${depth.bids.length}/${depth.asks.length} levels, trades=${trades.length}`);
console.log(`  -> ${outDir}`);
