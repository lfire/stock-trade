// 副图布局：数量可为 0、首个副图类型可编辑、主 / 副图高度比例可拖动编辑。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { MainCanvasLayout } from '../../dist/architecture/main-canvas-layout.js';
import { parseWorkspaceConfig } from '../../dist/workspace/url-config.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');
const panes = (visible) => [
  { kind: 'price', height: 0, indicator: '', hidden: false, drawable: true, subIndex: -1 },
  ...[0, 1, 2, 3, 4].map((i) => ({
    kind: 'indicator', height: 20, indicator: 'VOL', hidden: i >= visible, drawable: true, subIndex: i,
  })),
];
const compute = (visible, hints = {}) => new MainCanvasLayout().compute({
  size: { w: 1000, h: 600 },
  hints: { auctionWidth: 150, chipWidth: 170, sideWidth: 210, ...hints },
  state: {
    mode: 'intraday', auctionEnabled: false, chipsEnabled: false, isMultiDay: false,
    openAuctionCount: 0, closeAuctionCount: 0, panes: panes(visible),
  },
});

test('布局层：0 个副图主图占满、右侧栏仍全高；比例可拖动且钳制在 0.15–0.85', () => {
  const base = compute(3);
  assert.equal(base.metrics.mainH, 300, '默认 50% / 50% 不变');
  assert.equal(base.metrics.infoBars.length, 3);
  assert.equal(base.metrics.sideRect.h, 600);
  const zero = compute(0);
  assert.equal(zero.metrics.mainH, 600, '0 个副图时主图占满可用高度');
  assert.equal(zero.metrics.infoBars.length, 0);
  assert.equal(zero.metrics.firstSubPaneIndex, -1);
  assert.equal(zero.metrics.sideRect.h, 600, '右侧栏不受影响');
  assert.equal(compute(0, { subplotRatio: 0.7 }).metrics.mainH, 600, '0 副图时比例不生效');
  assert.equal(compute(3, { subplotRatio: 0.3 }).metrics.mainH, 420);
  assert.equal(compute(3, { subplotRatio: 0.7 }).metrics.mainH, 180);
  assert.equal(compute(3, { subplotRatio: 0.01 }).metrics.mainH, 510, '下界 0.15');
  assert.equal(compute(3, { subplotRatio: 0.99 }).metrics.mainH, 90, '上界 0.85');
});

test('配置契约：数量下限 0、首个副图解锁、高度比例 API 与分隔条', () => {
  const tpl = src('src/workspace/template.ts');
  const cc = src('src/core/chart-context.ts');
  const sc = src('src/elements/stock-chart.ts');
  assert.ok(tpl.includes('<option value="0">0 个</option>'), '工具栏提供 0 个副图选项');
  assert.ok(src('src/workspace/url-config.ts').includes("Math.max(0, Math.min(5, int(get('panes'), 3)))")
    && src('src/workspace/detail.ts').includes('Math.max(0, Math.min(5, cfg.subplotCount ?? 3))'),
    'URL 与历史分时 mini 的数量下限同步为 0');
  assert.equal(parseWorkspaceConfig(new URLSearchParams('panes=0')).subplotCount, 0);
  assert.equal(parseWorkspaceConfig(new URLSearchParams('panes=-3')).subplotCount, 0);
  assert.equal(parseWorkspaceConfig(new URLSearchParams('panes=9')).subplotCount, 5);
  assert.ok(src('src/types.ts').includes('subplotRatio?: number'), 'LayoutHints 声明比例');
  assert.ok(!cc.includes('index === 0 && upper !==') && !cc.includes('visibleSubs')
    && !cc.includes('防御性校正'), '首个副图锁定与「强制显示第一个」兜底均已移除');
  assert.ok(cc.includes('setSubplotRatio(ratio: number)') && cc.includes('getSubplotRatio()'));
  assert.ok(!sc.includes('const locked = i === 0') && !sc.includes('第一个副图固定为成交量'),
    '首个副图下拉不再 disabled');
  assert.ok(sc.includes('.sc-pane-resizer') && sc.includes('bindPaneResizer')
    && sc.includes('subplotRatio: this.ctx?.subplotRatio ?? 0.5')
    && sc.includes('setSubplotRatio(r: number)'), '组件提供分隔条、hints 与公开 API');
  assert.ok(sc.includes('startRatio - (e.clientY - startY) / plotH'),
    '分隔条与指针同向：向下拖减小副图占比（主图变高）');
  assert.ok(src('README.md').includes('0–5') && src('README.md').includes('分隔条'));
  assert.ok(src('src/workspace/module-io.ts').includes("'stock-chart.setSubplotRatio'"));
});

test('0 副图 + 竞价开启：预留下部量柱区并铺同款底色，竞价关闭后主图占满', () => {
  const base = { size: { w: 1000, h: 600 }, hints: { auctionWidth: 150, chipWidth: 170, sideWidth: 210 } };
  const state = {
    mode: 'intraday', auctionEnabled: true, chipsEnabled: false, isMultiDay: false,
    openAuctionCount: 69, closeAuctionCount: 21, panes: panes(0),
  };
  const on = new MainCanvasLayout().compute({ ...base, state });
  assert.equal(on.metrics.mainH, 450, '主图让出 25% 高度给竞价量柱区');
  assert.equal(on.metrics.auctionVolumeRect?.y, 450);
  assert.equal(on.metrics.auctionVolumeRect?.h, 150, '量柱区与预留带等高');
  assert.equal(on.metrics.infoBars.length, 0, '仍不产生任何副图信息栏');
  assert.equal(on.metrics.sideRect?.h, 600, '右侧栏仍全高');
  const off = new MainCanvasLayout().compute({ ...base, state: { ...state, auctionEnabled: false } });
  assert.equal(off.metrics.mainH, 600, '竞价关闭后主图占满');
  assert.equal(off.metrics.auctionVolumeRect, null);
  const withSubs = new MainCanvasLayout().compute({ ...base, state: { ...state, panes: panes(3) } });
  assert.equal(withSubs.metrics.mainH, 300, '有副图时保持原 50% 划分');
  assert.ok((withSubs.metrics.auctionVolumeRect?.h ?? 0) > 0
    && (withSubs.metrics.auctionVolumeRect?.h ?? 0) < 150, '有副图时量柱区仍与第一个副图槽位等高');
  assert.ok(src('src/architecture/canvas-decoration.ts').includes('!ctx.hasSubplots')
    && src('src/architecture/canvas-decoration.ts').includes('rgba(PALETTE.band)')
    && src('src/core/chart-context.ts').includes('hasSubplots: this.getSubplotLayout().length > 0'),
    '0 副图预留带与竞价列同款灰底，避免中列白色断层');
  assert.ok(src('README.md').includes('竞价开启') && src('README.md').includes('挂单量 / 成交量柱'));
  assert.ok(src('src/elements/pane-base.ts').includes('export function subplotRows')
    && src('src/elements/pane-base.ts').includes('gridRows?: number')
    && src('src/elements/indicator-pane.ts').includes('gridRows: rows, valueAt')
    && src('src/elements/indicator-pane.ts').includes('count: rows,'),
    '所有副图刻度与水平网格线同源：按线反算数值、文字中心落在线上');
});
