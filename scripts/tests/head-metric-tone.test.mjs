// 页头第二行明细着色：价格相对前收、量比相对 1、量额随阴阳，涨红跌绿且默认态保留。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('页头明细着色：高开红 / 低开绿，高低价、量比、量额同口径，默认态不整行灰掉', () => {
  const pane = src('src/elements/price-pane.ts');
  const tpl = src('src/workspace/template.ts');
  const head = src('src/workspace/head.ts');
  // 着色单一真源：差值 > 0 红、< 0 绿、持平不着色
  assert.ok(pane.includes("from '../algorithms/format'") && pane.includes('fmtTurnover')
    && pane.includes('toneUpDown(b.open - base)') && !pane.includes('const toneUpDown'),
    '页头着色复用 algorithms/format 的单一真源 toneUpDown（A 股涨红跌绿）');
  // K 线：基准与第一行涨跌幅一致（该根前收），开 / 高 / 低据此着色
  assert.ok(pane.includes('const base = (b as Bar).preClose || baseForDate(shownDate) || m.preClose')
    && pane.includes('tone: toneUpDown(b.open - base)') && pane.includes('tone: toneUpDown(b.high - base)')
    && pane.includes('tone: toneUpDown(b.low - base)')
    && pane.includes("{ label: '收', value: b.close.toFixed(2), tone: toneUpDown(b.close - base) }"),
    '高开红、低开绿，收盘价与高低价按同一基准区分，紧跟「低」');
  assert.ok(pane.includes('tone: vr != null ? toneUpDown(vr - 1) : undefined'), '量比以 1 为界着色');
  assert.ok(pane.includes('const side = b.close - b.open') && pane.includes('tone: toneUpDown(side)'),
    '量 / 额随本根阴阳着色');
  assert.ok(!/\{ label: '换'[^\n]*tone:/.test(pane), '换手率无明确涨跌基准，保持中性');
  // 分时：高 / 低 / 均相对交易日昨收，量额随现价方向
  assert.ok(pane.includes('const iBase = baseForDate(pointDate) || m.preClose')
    && pane.includes('tone: toneUpDown(((today as Bar).low ?? m.close) - iBase)')
    && pane.includes('const dir = (p.price ?? m.close) - iBase') && pane.includes('tone: toneUpDown(dir)'));
  assert.ok(pane.includes("{ label: '涨停', value: lim.up.toFixed(2), tone: 'up'")
    && pane.includes("{ label: '跌停', value: lim.down.toFixed(2), tone: 'down'"), '涨跌停保持原色');
  // DOM 与样式：tone 写入 className，默认态仅弱化中性项
  assert.ok(head.includes("vals[i].className = m.tone ?? ''"));
  assert.ok(tpl.includes('.metrics .metric b.up, .limit-values .metric b.up { color: var(--sw-up')
    && tpl.includes('.metrics .metric b.down, .limit-values .metric b.down { color: var(--sw-down')
    && tpl.includes('.head-line2.muted .metric b:not(.up):not(.down):not(.avg)')
    && tpl.includes('.metrics .metric b.avg, .limit-values .metric b.avg { color: var(--sw-avg')
    && pane.includes("{ label: '均', value: (p.avgPrice ?? m.close).toFixed(2), tone: 'avg' }")
    && src('src/workspace/historical-summary.ts').includes("toFixed(2), tone: 'avg' }"),
    '分时与历史分时「均」恒用均价线色，muted 态不弱化');;
  assert.ok(!pane.includes('width: priceW') && !pane.includes('width: 6.5')
    && pane.includes("vr != null ? vr.toFixed(2) : '-'")
    && src('src/algorithms/format.ts').includes("return Number.isFinite(v) ? `${v.toFixed(dec)}%` : '-'"),
    '数值槽统一走样式表固定宽度；无效换手率 / 量比显示 - 不出现 Infinity');
  assert.ok(tpl.includes('width: 76px;') && tpl.includes('text-align: right;'),
    '数值槽放宽到 76px 且保持右对齐，长成交量不再截断');
  assert.ok(tpl.includes('margin-left: auto;'),
    '同列标签字数不同时数值仍推到列右端，上下两行严格右对齐');
  assert.ok(pane.includes('if (!shown) return [];'),
    '序列为空 / 视口未对齐时不渲染页头明细，避免读取 undefined.preClose');
  assert.ok(src('README.md').includes('### 页头明细着色'));
});
