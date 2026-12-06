// 信息栏数值样式对齐：标签中性、字重统一、平盘灰、读数定宽，颜色全部走主题变量。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('所有标题栏 / 信息栏数值：着色、字重、标签与定宽统一', () => {
  const tpl = src('src/workspace/template.ts');
  const sc = src('src/elements/stock-chart.ts');
  const bo = src('src/workspace/big-order.ts');
  const pane = src('src/elements/price-pane.ts');
  // 1) 字重：主数值 600（与大单净额 24px 一致），其余次要数值 500（不再用浏览器默认 700）
  assert.ok(tpl.includes('.sc-irange-stats .irs-main b { font-size: 24px; line-height: 1.1; font-weight: 600;')
    && tpl.includes('.sc-irange-stats .irs-tier b { text-align: right; font-size: 10px; font-weight: 500;')
    && tpl.includes('.sc-irange-stats .irs-grid b { font-size: 12px; font-weight: 500;'),
    '区间统计主 / 次要数值字重分层');
  assert.ok(tpl.includes('font-weight: 500;\n        font-variant-numeric: tabular-nums;\n      }') // bo-kv dd / bo-cost b
    && tpl.includes('.detail-cover .bo-cost b {') && tpl.includes('.detail-cover .bo-kv dd {'),
    '大单透视统计条数值 500');
  // 2) 平盘 / 无方向：所有容器统一 --sw-muted，且大单透视 tone 返回 flat 而非空类
  assert.ok(tpl.includes('.metrics .metric b.flat, .limit-values .metric b.flat { color: var(--sw-muted')
    && tpl.includes('.detail-cover .hist-quote b.flat { color: var(--sw-muted')
    && tpl.includes('.detail-cover .sc-irange-stats .flat') === false, '页头 / 历史行情条平盘中性灰');
  assert.ok(tpl.includes('.detail-cover .bo-root .flat,') && tpl.includes('.detail-cover .bo-net b.flat,')
    && tpl.includes('.detail-cover .bo-sub-val .bo-sv b.flat,') && tpl.includes('.detail-cover .bo-hover b.flat'),
    '大单透视各容器平盘规则显式覆盖高优先级容器规则');
  assert.ok(bo.includes("shortNum, toneOf } from '../algorithms/format'")
    && (bo.match(/toneOf\(/g) || []).length >= 4 && !bo.includes('const tone = (v: number)'),
    '大单透视复用 toneOf 单一真源，不再本地重复实现');
  // 3) 标签与数值分离：副图信息栏标签不再跟随指标色 / 涨跌色
  assert.ok(sc.includes('#pane-bars .pane-bar .vals .iv i{font-style:normal;color:var(--sw-muted')
    && sc.includes('.iv b{display:inline-block;color:var(--iv-c)'),
    '副图信息栏标签 muted、数值保留指标色');
  assert.ok(sc.includes('const colorOf = (key: SubplotColorKey) => `var(${WORKSPACE_CSS_VARS[key]},${pal[key]})`'),
    '指标色走 --sw-* 主题变量，暗色自动适配');
  // 4) 读数定宽：MACD 等数值长度变化不推动后续项
  assert.ok(tpl.includes('min-width: 6.5ch; text-align: right'), '大单透视副图读数定宽右对齐');
  // 5) 页头着色单一真源仍是主题变量
  assert.ok(pane.includes('toneUpDown(b.open - base)')
    && tpl.includes('.metrics .metric b.up, .limit-values .metric b.up { color: var(--sw-up'));
  assert.ok(src('README.md').includes('### 信息栏数值样式对齐'));
});

test('标题栏数据项防跳动：所有定宽槽位同源，内容变化不推动相邻项', () => {
  const tpl = src('src/workspace/template.ts');
  const book = src('src/elements/depth-book.ts');
  const chart = src('src/elements/stock-chart.ts');
  const hist = src('src/workspace/historical-summary.ts');
  const pane = src('src/elements/price-pane.ts');
  // 本轮补齐的三处槽位
  assert.ok(tpl.includes('min-width: 9.5ch; text-align: left;'),
    'BIGNET 门槛 / MACD 参数注释定宽，(≥30万)→(≥1000万) 不推动累计净额');
  assert.ok(tpl.includes('width: 132px;') && tpl.includes('min-width: 0;') && tpl.includes('text-overflow: ellipsis'),
    '大单透视悬停卡片固定宽度，长数值省略而非撑宽浮层');
  assert.ok(book.includes('.seg button.lvl{min-width:42px'),
    '盘口 5 档 / 10 档按钮定宽 42px，标题栏与右侧入口不跳动');
  // 既有槽位仍是单一真源（回归保护）
  assert.ok(tpl.includes('.metrics .metric b, .limit-values .metric b {') && tpl.includes('font-variant-numeric: tabular-nums')
    && tpl.includes('.quote b {') && tpl.includes('.ma-item b {') && tpl.includes('width: 52px')
    && tpl.includes('flex: 0 0 76px') && tpl.includes('min-width: 7ch')
    && tpl.includes('min-width: 6.5ch; text-align: right')
    && tpl.includes('.hp-now { font-weight: 600; font-size: 13px; font-variant-numeric: tabular-nums; }'),
    '页头报价 / MA / 日期 / 至今 / 指标 / 播放时钟 / 副图读数槽位齐全');
  assert.ok(hist.includes('style="--hq-w:${w}ch"') && hist.includes("item('价格', q.price, 8, tone)"),
    '历史行情条每项按 ch 定宽，从价格起头');
  assert.ok(chart.includes('style="width:${width}ch"') && chart.includes('.iv b{display:inline-block;color:var(--iv-c)'),
    '副图信息栏每个数值按 ch 定宽');
  assert.ok(pane.includes('toneUpDown(b.open - base)'), '页头数值着色不受定宽影响');
  assert.ok(src('README.md').includes('### 信息栏防跳动'));
  assert.ok(src('src/elements/price-pane.ts').includes('m.x - 14')
    && src('src/elements/price-pane.ts').includes('NOON_SLASH_OFFSET')
    && src('src/elements/price-pane.ts').includes('xForIndex(last, r) - 14')
    && src('src/core/chart-context.ts').includes('r.w / (2 * this.openAuction.length) - 14'),
    '时间轴刻度标签一律居中：边界刻度不以贴边特例处理，午休合并标签居中于两刻度中点');
  assert.ok(src('src/elements/price-pane.ts').includes('const half = minuteAxis ? 30 : 15.5;')
    && src('src/elements/price-pane.ts').includes('skipRightLast: true')
    && src('src/elements/pane-base.ts').includes('skipRightLast?: boolean'),
    'K 线日期标签按实际半宽严格居中于刻度，两端价格数字让位不粘连');
  assert.ok(src('src/elements/price-pane.ts').includes('tickBars')
    && src('src/elements/price-pane.ts').includes('r.y + r.h - 22')
    && src('src/elements/price-pane.ts').includes('xForIndex(bi, r)'),
    'K 线日期刻度带与标签同源的短竖线位置标志');
  assert.ok(src('src/elements/pane-base.ts').includes('valueAt?: (y: number) => number')
    && src('src/elements/pane-base.ts').includes('gridY - (opts.halfText ?? 7.7)')
    && src('src/elements/price-pane.ts').includes('valueAt, lastY: axisBottom - 7.7')
    && src('src/elements/price-pane.ts').includes("text: '0.00%'"),
    '分时价格 / 百分比刻度按水平线反算数值并垂直居中，最下百分比移入绘图区内侧底部');
});
  assert.ok(src('src/workspace/head.ts').includes("(d.datetime || '').length > 10"),
    '带时刻的日期自动放宽槽位，避免分时时间被省略');
