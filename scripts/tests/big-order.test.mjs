// 大单透视：算法口径、逐笔数据前提、模块装载与配置的真实行为断言。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  aggregateOrders, selectBigOrders, summarizeBigOrders, autoBigOrderMin, orderInRange, BIG_ORDER_LEVELS, DEFAULT_BIG_ORDER_MIN,
  bigOrderNetByMinute,
  deriveHistoricalDayView,
} from '../../dist/pure.js';
import { deriveDataset } from '../../dist/core/derive-dataset.js';
import { MODULE_CATALOG, MODULE_PRESETS, resolveModules, requiredDataFor } from '../../dist/workspace/module-catalog.js';
import { describeModule } from '../../dist/workspace/module-io.js';
import { buildWorkspaceTemplate } from '../../dist/workspace/template.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const rd = (f) => JSON.parse(readFileSync(join(root, 'src/data', f), 'utf8'));
const src = (f) => readFileSync(join(root, f), 'utf8');
const manifest = rd('manifest.json');
const raw = { manifest };
for (const [k, f] of Object.entries(manifest.files)) raw[k] = rd(f);
const d = deriveDataset(raw, { preset: 'full' });
const sum = (a, k = 'amount') => a.reduce((s, x) => s + x[k], 0);

test('逐笔数据前提：无零量成交、秒级时间升序、15:00 收盘集合竞价同价无方向', () => {
  assert.equal(d.trades.filter((t) => !(t.volume > 0)).length, 0, '不得出现零量成交');
  assert.ok(d.trades.every((t) => /^\d{2}:\d{2}:\d{2}$/.test(t.time)), '逐笔时间须为 HH:MM:SS');
  assert.ok(d.trades.every((t, i) => i === 0 || t.time >= d.trades[i - 1].time), '时间须升序');
  const close = d.trades.filter((t) => t.time.startsWith('15:00'));
  assert.ok(close.length >= 1);
  assert.ok(close.every((t) => t.time === '15:00:00' && t.side === 'N' && t.phase === 'auction'
    && t.price === manifest.close), '收盘竞价须 15:00:00、收盘价、方向 N');
  assert.equal(d.trades.filter((t) => t.time > '14:57:00' && t.time < '15:00:00').length, 0,
    '14:57–15:00 收盘集合竞价期间不得有连续竞价成交');
  assert.equal(sum(d.trades, 'volume'), sum(d.intraday, 'volume'));
});

test('aggregateOrders：按委托还原，两侧各自守恒；主动 / 被动按首笔成交；竞价成交为被动', () => {
  const orders = aggregateOrders(d.trades);
  for (const side of ['B', 'S']) {
    const os = orders.filter((o) => o.side === side);
    assert.equal(sum(os, 'volume'), sum(d.trades, 'volume'), `${side} 侧量守恒`);
    assert.ok(Math.abs(sum(os) - sum(d.trades)) < 1e-3, `${side} 侧额守恒`);
  }
  const key = (t, side) => (side === 'B' ? t.buyOrdId : t.sellOrdId);
  for (const o of orders.slice(0, 80)) {
    const fills = d.trades.filter((t) => key(t, o.side) === o.ordId);
    assert.equal(fills.length, o.fills);
    assert.equal(o.aggressive, fills[0].side === o.side);
    assert.equal(o.time, fills.at(-1).time);
    assert.equal(o.firstMinute, fills[0].time.slice(0, 5));
    assert.ok(Math.abs(o.avgPrice - sum(fills) / sum(fills, 'volume')) < 1e-9);
  }
  assert.ok(orders.filter((o) => o.time === '15:00:00').every((o) => !o.aggressive), '收盘竞价委托为被动');
  assert.ok(orders.every((o, i) => i === 0 || o.time >= orders[i - 1].time), '按最后成交时间升序');
});

test('summarizeBigOrders：全天净额 = 大单买 − 大单卖；区间 / 时刻统计与列表逐单一致（按成交完成时刻归属）', () => {
  const orders = aggregateOrders(d.trades);
  const min = 10_000_000;
  const day = summarizeBigOrders(orders, d.trades, { min });
  assert.ok(Math.abs(day.net - (day.buyAmount - day.sellAmount)) < 1e-3);
  assert.ok(Math.abs(day.totalAmount - sum(d.trades)) < 1e-3);
  assert.ok(Math.abs(day.activeBuyAmount + day.passiveBuyAmount - day.buyAmount) < 1e-3);
  assert.ok(Math.abs(day.activeSellAmount + day.passiveSellAmount - day.sellAmount) < 1e-3);
  const lo = Math.min(...d.trades.map((t) => t.price)), hi = Math.max(...d.trades.map((t) => t.price));
  assert.ok(day.buyCost >= lo && day.buyCost <= hi && day.sellCost >= lo && day.sellCost <= hi, '成本须落在成交价区间');
  for (const [from, to] of [['10:00', '10:30'], ['13:02', '13:16'], ['14:00', '15:00'], ['13:41', '13:41']]) {
    const r = summarizeBigOrders(orders, d.trades, { min, from, to });
    const list = selectBigOrders(orders, { min, from, to });
    const buys = list.filter((o) => o.side === 'B'), sells = list.filter((o) => o.side === 'S');
    assert.equal(r.buyCount, buys.length, `${from}-${to} 买单数`);
    assert.equal(r.sellCount, sells.length, `${from}-${to} 卖单数`);
    assert.ok(Math.abs(r.buyAmount - sum(buys)) < 1e-3 && Math.abs(r.sellAmount - sum(sells)) < 1e-3, `${from}-${to} 金额`);
    assert.ok(list.every((o) => o.minute >= from && o.minute <= to), '列表只含成交完成于区间内的委托');
  }
  // 方向筛选只影响净额，大单买卖始终同时给出
  const buyOnly = summarizeBigOrders(orders, d.trades, { min, filter: 'buy' });
  assert.equal(buyOnly.net, buyOnly.buyAmount);
  assert.equal(buyOnly.sellAmount, day.sellAmount);
  assert.equal(summarizeBigOrders(orders, d.trades, { min, filter: 'sell' }).net, -day.sellAmount);
  const counts = BIG_ORDER_LEVELS.map((lv) => selectBigOrders(orders, { min: lv }).length);
  assert.ok(counts.every((c, i) => i === 0 || c <= counts[i - 1]));
});

test('回归：选中时刻不得因「同一笔成交同时计入买卖两侧」而净额恒为 0', () => {
  // 2026-11-12 13:41 只有 1 笔成交，买卖双方都是跨 13:39–13:46 的大单：
  // 旧口径按成交累计 → 买 = 卖 → 净额 0，且与左侧列表（13:46 完成的两单）不一致
  const v = deriveHistoricalDayView(d.historicalIntraday['2026-11-12'], d.bars, manifest);
  const orders = aggregateOrders(v.trades);
  const min = autoBigOrderMin(orders);
  const at = (m) => summarizeBigOrders(orders, v.trades, { min, from: m, to: m });
  const list = (m) => selectBigOrders(orders, { min, from: m, to: m });
  assert.equal(list('13:41').length, 0, '13:41 没有成交完成的大单');
  assert.equal(at('13:41').buyCount + at('13:41').sellCount, 0);
  const done = list('13:46');
  assert.ok(done.length >= 2);
  assert.equal(at('13:46').buyCount + at('13:46').sellCount, done.length);
  // 全天逐分钟：统计与列表一一对应
  for (const p of v.trades) {
    const m = p.time.slice(0, 5);
    const r = at(m), l = list(m);
    assert.equal(r.buyCount + r.sellCount, l.length, m);
  }
});

test('bigOrderNetByMinute：只含净额不为 0 的分钟，且与该分钟 summarizeBigOrders 净额一致（吸附 / 选中依据）', () => {
  const orders = aggregateOrders(d.trades);
  const minutes = [...new Set(d.trades.map((t) => t.time.slice(0, 5)))];
  for (const filter of ['all', 'buy', 'sell']) {
    for (const min of [autoBigOrderMin(orders), 10_000_000]) {
      const net = bigOrderNetByMinute(orders, { min, filter });
      assert.ok(net.size > 0, `${filter}/${min} 应有可选中点`);
      for (const m of minutes) {
        const r = summarizeBigOrders(orders, d.trades, { min, filter, from: m, to: m });
        if (net.has(m)) {
          assert.ok(Math.abs(net.get(m) - r.net) < 1e-3, `${filter}/${min} ${m}`);
          assert.notEqual(net.get(m), 0);
        } else {
          assert.ok(Math.abs(r.net) < 1e-6, `${filter}/${min} ${m} 净额非 0 却不可选中`);
        }
      }
    }
  }
});

test('autoBigOrderMin：取把大单筛到半数以下的最小档，低价股落在 30 万', () => {
  const orders = aggregateOrders(d.trades);
  const auto = autoBigOrderMin(orders);
  assert.ok(BIG_ORDER_LEVELS.includes(auto));
  // 固定 5 档后若没有任何档位能把大单筛到半数以下，auto 回落到最高档
  const fit = BIG_ORDER_LEVELS.find((lv) => selectBigOrders(orders, { min: lv }).length <= orders.length / 2);
  assert.equal(auto, fit ?? BIG_ORDER_LEVELS[BIG_ORDER_LEVELS.length - 1]);
  const prev = BIG_ORDER_LEVELS[BIG_ORDER_LEVELS.indexOf(auto) - 1];
  if (prev) assert.ok(selectBigOrders(orders, { min: prev }).length > orders.length / 2);
  // 低价股：大部分委托几万元，少量几十万 → 30 万
  const cheap = Array.from({ length: 10 }, (_, i) => ({ amount: i < 2 ? 500_000 : 50_000 }));
  assert.equal(autoBigOrderMin(cheap), 300_000);
  assert.equal(autoBigOrderMin([]), BIG_ORDER_LEVELS[0]);
});

test('历史交易日：每个日期都能还原委托并统计（与当日同一套算法）', () => {
  const dates = Object.keys(d.historicalIntraday);
  assert.equal(dates.length, 5);
  for (const date of dates) {
    const v = deriveHistoricalDayView(d.historicalIntraday[date], d.bars, manifest);
    assert.ok(v.trades.every((t) => t.buyOrdId && t.sellOrdId), `${date} 缺委托号`);
    const orders = aggregateOrders(v.trades);
    const r = summarizeBigOrders(orders, v.trades, { min: autoBigOrderMin(orders) });
    assert.ok(r.buyCount > 0 && r.sellCount > 0, date);
    assert.ok(Math.abs(r.totalAmount - sum(v.trades)) < 1e-3, date);
  }
});

test('big-order 模块：第 14 个模块，按需派生历史索引，独占工具栏入口', async () => {
  const def = MODULE_CATALOG['big-order'];
  assert.ok(def);
  assert.deepEqual(def.dependencies, ['core', 'detail-cover']);
  assert.ok(def.requiresData.includes('historicalIntraday') && def.requiresData.includes('trades'));
  assert.ok(MODULE_PRESETS.full.includes('big-order') && MODULE_PRESETS.intraday.includes('big-order'));
  assert.ok(!MODULE_PRESETS.candle.includes('big-order') && !MODULE_PRESETS.minimal.includes('big-order'));
  assert.ok(requiredDataFor(['big-order']).includes('intradayMulti'), 'historicalIntraday 依赖 intradayMulti');
  const only = deriveDataset(raw, { modules: ['big-order'] });
  assert.ok(only.historicalIntraday && only.trades, '单独启用须派生逐笔与历史索引');
  assert.equal(deriveDataset(raw, { preset: 'minimal' }).historicalIntraday, undefined, '未声明的组合不派生历史索引');
  const tpl = buildWorkspaceTemplate(resolveModules({ modules: ['big-order'] }));
  assert.ok(tpl.includes('btn-big-order'));
  assert.ok(!buildWorkspaceTemplate(resolveModules({ preset: 'candle' })).includes('btn-big-order'));
  const io = describeModule('big-order');
  // 依赖 detail-cover（全景 / 场景需要 depth），必需输入由模块目录计算
  const { inputsForModules } = await import('../../dist/pure.js');
  assert.deepEqual(io.requiredInputs.slice().sort(), inputsForModules({ modules: ['big-order'] }).sort());
  assert.ok(['bars', 'intraday', 'orders'].every((k) => io.requiredInputs.includes(k)));
  assert.ok(io.derivedData.includes('historicalIntraday') && io.derivedData.includes('trades'));
});

test('大单透视配置：默认 100 万门槛 / 全部 / 按成交量，URL bo-* 解析与非法值回退', async () => {
  const { parseWorkspaceConfig, DEFAULT_WORKSPACE_CONFIG: D } = await import('@lfire/stock-chart');
  assert.equal(D.bigOrderDate, null);
  assert.equal(D.bigOrderMin, DEFAULT_BIG_ORDER_MIN);
  assert.equal(D.bigOrderSide, 'all');
  assert.equal(D.bigOrderMetric, 'volume');
  const c = parseWorkspaceConfig(new URLSearchParams('tape-set=bigorder&bo-date=2026-11-11&bo-min=1000000&bo-side=buy&bo-metric=amount'));
  assert.deepEqual([c.tapeSet, c.bigOrderDate, c.bigOrderMin, c.bigOrderSide, c.bigOrderMetric],
    ['bigorder', '2026-11-11', 1000000, 'buy', 'amount']);
  const bad = parseWorkspaceConfig(new URLSearchParams('bo-side=xx&bo-metric=yy&bo-min=-5'));
  assert.equal(bad.bigOrderSide, 'all');
  assert.equal(bad.bigOrderMetric, 'volume');
  assert.equal(bad.bigOrderMin, undefined);
  // 只接受固定 5 档：0（自动）与档位之外的金额都不写入配置
  assert.equal(parseWorkspaceConfig(new URLSearchParams('bo-min=0')).bigOrderMin, undefined);
  assert.equal(parseWorkspaceConfig(new URLSearchParams('bo-min=30000000')).bigOrderMin, undefined);
  assert.deepEqual(BIG_ORDER_LEVELS, [300_000, 500_000, 1_000_000, 3_000_000, 10_000_000]);
  assert.equal(DEFAULT_BIG_ORDER_MIN, 1_000_000);
});

test('大单点大小：proportionalRadius 按区间比例线性映射；净量口径与净额同分钟、同号', async () => {
  const { proportionalRadius, bigOrderNetByMinute } = await import('../../dist/pure.js');
  assert.equal(proportionalRadius(10, 10, 110, 2, 12), 2);
  assert.equal(proportionalRadius(-110, 10, 110, 2, 12), 12, '按绝对值');
  assert.equal(proportionalRadius(60, 10, 110, 2, 12), 7, '中点取区间中值');
  assert.equal(proportionalRadius(500, 10, 110, 2, 12), 12, '越界截断');
  assert.equal(proportionalRadius(5, 5, 5, 2, 12), 7, '只有一个值时取中值');
  const orders = aggregateOrders(d.trades);
  const min = autoBigOrderMin(orders);
  const amt = bigOrderNetByMinute(orders, { min });
  const vol = bigOrderNetByMinute(orders, { min, metric: 'volume' });
  for (const [m, v] of vol) {
    assert.ok(amt.has(m), `${m} 有净量却无净额`);
    assert.equal(Math.sign(v), Math.sign(amt.get(m)), `${m} 净量与净额符号不一致`);
  }
  // 单调：净额绝对值越大半径不小于更小者
  const vals = [...amt.values()].map(Math.abs);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const sorted = [...vals].sort((a, b) => a - b).map((v) => proportionalRadius(v, lo, hi));
  assert.ok(sorted.every((r, i) => i === 0 || r >= sorted[i - 1]));
});

test('大单透视筛选档位固定：5 档、无自动项、默认 100 万', () => {
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes('BIG_ORDER_LEVELS.map((v) => `<option value="${v}">${v / 1e4}万</option>`)')
    && !bo.includes('<option value="0">自动</option>')
    && !bo.includes('insertAdjacentHTML'),
    '下拉只有固定 5 档，标签为整数万，不再有自动项 / 动态追加档位');
  assert.ok(bo.includes('sel.value = String(min)') && bo.includes('≥${min / 1e4}万'),
    '选中值与信息条门槛都跟随生效档位');
  assert.ok(src('src/workspace/types.ts').includes('bigOrderMin: DEFAULT_BIG_ORDER_MIN')
    && src('src/workspace/url-config.ts').includes('BIG_ORDER_LEVELS.includes(v)'),
    '默认 100 万且 URL 只接受固定档位');
  assert.ok(src('README.md').includes('默认 100 万'));
});

test('大单透视统计条：窄容器自适应两列，避免后两列压成 0px 导致文字重叠', () => {
  const tpl = src('src/workspace/template.ts');
  assert.ok(tpl.includes('container-type: inline-size')
    && tpl.includes('@container (max-width: 760px)')
    && tpl.includes('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)'),
    '统计条按 .bo-main 自身宽度切换为两行两列');
  assert.ok(tpl.includes('.detail-cover .bo-stats > * { min-width: 0; }'), '各列不允许被内容撑破');
  assert.ok(tpl.includes('clamp(288px, 26%, 330px)')
    && tpl.includes('.detail-cover .bo-row span { white-space: nowrap; }')
    && tpl.includes('top: 20px') && tpl.includes('transform: translateY(-50%)'),
    '左栏按比例收缩到最小宽度后固定、内容不换行且列间隙保持；图例文本与操作控件同心');
  assert.ok(tpl.includes('grid-template-columns: 150px 170px minmax(0, 1fr) minmax(0, 1fr)'),
    '宽容器仍保持原有四列');
});


test('大单透视统计：按主动方向净额、消除 -0、成本空值兜底', () => {
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes('const activeBuy = m.activeBuyAmount')
    && bo.includes('const net = activeBuy - activeSell')
    && bo.includes('net === 0 ? 0 : net'),
    '净额改为主买 − 主卖，并规范化 -0');
  assert.ok(bo.includes('fmtWanCompact(activeBuy)') && bo.includes('fmtWanCompact(-activeSell)'),
    '大单买 / 卖改用主动方向金额，不再双双等于总成交');
  assert.ok(bo.includes('fallbackPrice') && bo.includes('区间内无大单，显示当日均价'),
    '区间内无大单时成本回落当日均价，避免空值');
  assert.ok(src('README.md').includes('主动方向'));
});

test('大单透视午休合并标签：/ 中心按 SVG 字形边界严格对齐中间刻度', () => {
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes('bo-noon-label') && bo.includes('getExtentOfChar(5)')
    && bo.includes('noonX = xx') && bo.includes('noon.setAttribute(\'x\''),
    '不用整串半宽或字体度量估算，按实际字形边界校准到 11:30 刻度');
});

test('大单透视午休合并标签：/ 中心按 SVG 字形边界严格对齐中间刻度', () => {
  const bo = src('src/workspace/big-order.ts');
  assert.ok(bo.includes('bo-noon-label') && bo.includes('getExtentOfChar(5)')
    && bo.includes('noonX = xx') && bo.includes('noon.setAttribute(\'x\''),
    '不用整串半宽或字体度量估算，按实际字形边界校准到 11:30 刻度');
});
