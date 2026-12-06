// 历史分时播放：播放头状态、绘制裁剪、控制条与退出清理。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { HIST_PLAY_SPEEDS, HIST_PLAY_TOTAL_SECONDS } from '../../dist/workspace/hist-playback.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('播放时间轴：4 小时交易时段、6 档倍速、按分时点数映射下标', () => {
  assert.equal(HIST_PLAY_TOTAL_SECONDS, 4 * 3600);
  assert.deepEqual([...HIST_PLAY_SPEEDS], [1, 3, 10, 30, 60, 120]);
  const pb = src('src/workspace/hist-playback.ts');
  assert.ok(pb.includes('timeOf: (index: number, step: number) => string') && pb.includes('o.timeOf(index, step)')
    && pb.includes('speed / 60'), '按分时点时间推进（序列自身跳过午休），60 倍速每秒一个点');
  assert.ok(pb.includes('HIST_PLAY_STEPS_PER_MINUTE = 20') && pb.includes('const posAt = (v: number)')
    && pb.includes('o.mini()?.setPlayhead(index, partial, step < steps)') && pb.includes('o.onFrame?.(index, step)'),
    '每分钟 20 帧（每 3 秒一帧），帧变化才重绘并带分钟内快照');
  assert.ok(pb.includes('(speed / 60)') && pb.includes('speed = Number(b.dataset.speed)')
    && pb.includes('if (!playing && !finished()) resume()'),
    '倍速直接进入推进公式，暂停态切换后立即恢复播放');
  assert.ok(pb.includes("o.mini()?.setPlayhead(null)"), '退出播放清除播放头');
});

test('播放头单一真源：受控状态 + 曲线裁剪 + 光标独占 + 视图挂载', () => {
  const ctx = src('src/core/chart-context.ts');
  const price = src('src/elements/price-pane.ts');
  const ind = src('src/elements/indicator-pane.ts');
  const sc = src('src/elements/stock-chart.ts');
  const det = src('src/workspace/detail.ts');
  const tpl = src('src/workspace/template.ts');
  assert.ok(ctx.includes('declare playhead: number | null') && ctx.includes('setPlayhead(index: number | null, partial')
    && ctx.includes('declare playheadPartial: IntradayPoint | null') && ctx.includes('pointAt(index: number)')
    && ctx.includes('this.renderNow();')
    && ctx.includes('if (this.playhead != null && index !== this.playhead) return;'),
    '播放期间光标由播放头独占，hover 不覆盖');
  assert.ok(price.includes('ctx!.playhead') && price.includes('> ph) return'),
    '分时价格 / 均价线只绘制到播放头，纵轴仍按全日计算');
  assert.ok(ind.includes('const shown = (i: number)')
    && (ind.match(/if \(!shown\(i\)\) return;/g) || []).length >= 8,
    '各副图绘制循环按播放头跳过，x 轴缩放不变');
  assert.ok(sc.includes('setPlayhead(index: number | null, partial') && sc.includes('getPlayhead()'));
  assert.ok(price.includes('ctx!.pointAt(gi)') && price.includes('ctx!.pointAt(idx)'),
    '价格线末端与页头取分钟内快照');
  assert.ok(ind.includes('const liveBar = isIntraday') && ind.includes('ctx.pointAt(i)!'),
    '量额柱逐帧增长，其余指标只画已完成分钟');
  assert.ok(det.includes('hist-play-btn') && det.includes('createHistPlayback(')
    && det.includes('s.histPlayback?.destroy()'), '控制条挂载且在切离视图时销毁');
  assert.ok(tpl.includes('.detail-cover .hist-play {') && tpl.includes('.detail-cover .hist-play .hp-speeds {'));
  assert.ok(det.includes("if (ctx.config().historicalTapeExpanded) ctx.patchConfig({ historicalTapeExpanded: false });")
    && tpl.includes('.cover-intraday.hist-tape-expanded .hist-play { display: none; }'),
    '历史明细展开态点播放先收起明细，避免播放条仍被隐藏');
  assert.ok(src('README.md').includes('历史分时播放'));
});

test('播放体验：竞价自动关闭 / 恢复、进度条对齐时间轴、行情条时间槽定宽', () => {
  const pb = src('src/workspace/hist-playback.ts');
  const det = src('src/workspace/detail.ts');
  const sc = src('src/elements/stock-chart.ts');
  const tpl = src('src/workspace/template.ts');
  const hs = src('src/workspace/historical-summary.ts');
  assert.ok(det.includes('auctionBeforePlay = ctx.config().historicalAuctionEnabled !== false')
    && det.includes('ctx.patchConfig({ historicalAuctionEnabled: false })')
    && det.includes('auctionBtn.disabled = true') && det.includes('restoreAuction()')
    && pb.includes('if (active) o.onDestroy?.()'),
    '开始播放关闭竞价并禁用按钮，退出或播放中销毁视图时恢复');
  assert.ok(sc.includes('getTimeAxisRect(): { left: number; width: number } | null')
    && det.includes('getTimeAxisRect?.()') && det.includes('CHART_EVENTS.LAYOUT_CHANGE'),
    '进度条取主图时间轴范围，布局变化时重新对齐');
  assert.ok(pb.includes('const THUMB = 12') && pb.includes('inner.style.left = `${a.left - box.left}px`')
    && pb.includes('inner.style.width = `${a.width}px`')
    && tpl.includes('left: -6px; width: calc(100% + 12px)')
    && tpl.includes('calc(6px + (100% - 12px) * var(--hp-p, 0))'),
    '.hp-inner 与时间轴左右端对齐；range 两侧外扩半个 thumb，thumb 中心行程恰为时间轴宽度');
  assert.ok(pb.includes('{ ...snap, time: o.timeOf(index, step) }') && pb.includes('step < steps')
    && src('src/core/chart-context.ts').includes('declare playheadLive: boolean')
    && src('src/elements/indicator-pane.ts').includes('!ctx.playheadLive || liveBar'),
    '每帧时间都带秒，走完的分钟仍按完整数据绘制');
  assert.ok(hs.includes("item('价格', q.price, 8, tone)") && !hs.includes("const time = (d.datetime"),
    '历史行情条不再显示时间槽，价格起头且仍按 ch 定宽');
});

test('控制条只占左侧主副图列：布局层左列底部预留，右侧栏保持全高；控件两端对齐', async () => {
  const { MainCanvasLayout } = await import('../../dist/architecture/main-canvas-layout.js');
  const panes = [
    { kind: 'price', height: 0, indicator: '', hidden: false, drawable: true, subIndex: -1 },
    { kind: 'indicator', height: 50, indicator: 'VOL', hidden: false, drawable: true, subIndex: 0 },
    { kind: 'indicator', height: 50, indicator: 'MACD', hidden: false, drawable: true, subIndex: 1 },
  ];
  const run = (bottomInset) => new MainCanvasLayout().compute({
    size: { w: 1000, h: 600 },
    hints: { auctionWidth: 150, chipWidth: 170, sideWidth: 210, bottomInset },
    state: { mode: 'intraday', auctionEnabled: false, chipsEnabled: false, isMultiDay: false,
      openAuctionCount: 0, closeAuctionCount: 0, panes },
  });
  const base = run(0), inset = run(64);
  const bottom = (snap) => Math.max(...snap.paneRects.filter(Boolean).map((r) => r.y + r.h));
  assert.equal(bottom(base), 600);
  assert.equal(bottom(inset), 536, '左列主副图止于预留区上沿');
  assert.equal(inset.metrics.sideRect.h, 600, '右侧栏仍占满全高');
  assert.equal(inset.metrics.sideRect.y, 0);
  assert.deepEqual(base.metrics.sideRect, run(undefined).metrics.sideRect, '未预留时布局逐字段不变');
  const sc = src('src/elements/stock-chart.ts');
  const pb = src('src/workspace/hist-playback.ts');
  const det = src('src/workspace/detail.ts');
  const tpl = src('src/workspace/template.ts');
  assert.ok(sc.includes('setBottomInset(px: number)') && sc.includes('getBottomInsetRect()')
    && sc.includes('bottomInset: this._bottomInset'), '组件公开预留 API，经 LayoutHints 传入布局层');
  assert.ok(pb.includes('HIST_PLAY_BAR_H = 64') && pb.includes('o.reserve?.(HIST_PLAY_BAR_H)')
    && pb.includes('o.reserve?.(0)') && pb.includes('el.style.width = `${area.width}px`'),
    '开始播放预留、退出 / 销毁取消，控制条宽度止于右侧栏左缘');
  assert.ok(det.includes('setBottomInset?.(px)') && det.includes('getBottomInsetRect?.()')
    && det.includes('body.appendChild(playback.el)'));
  assert.ok(pb.includes("class=\"hp-speeds\"") && pb.includes('hp-tip') && pb.includes('ICON_REPLAY')
    && tpl.includes('@container (max-width: 560px)'),
    '倍速分段按钮、悬停时间提示、播完重播图标、窄宽度自适应');
});

test('大单净额副图随播放推进：0 轴折线按播放头裁剪，分钟内实时值与整分钟一致', async () => {
  const { getSubplotIndicator } = await import('../../dist/core/subplot-indicators.js');
  const { deriveDataset } = await import('../../dist/core/derive-dataset.js');
  const { deriveHistoricalDayView } = await import('../../dist/algorithms/historical-intraday.js');
  const m = JSON.parse(src('src/data/manifest.json'));
  const raw = { manifest: m };
  for (const [k, f] of Object.entries(m.files)) raw[k] = JSON.parse(src(`src/data/${f}`));
  const d = deriveDataset(raw, { preset: 'full' });
  const day = '2026-11-12';
  const s = d.historicalIntraday[day];
  const v = deriveHistoricalDayView(s, d.bars, d.manifest);
  const ds = { manifest: { ...v.manifest, tradeDate: day }, bars: v.dayBars, intraday: s.points, trades: v.trades };
  const ctx = { mode: 'intraday', period: '1d', dataset: ds, getSeries: () => s.points,
    playhead: null, playheadLive: false, playheadPartial: null };
  const def = getSubplotIndicator('BIGNET');
  assert.equal(typeof def.livePoint, 'function', '大单净额提供分钟内实时值');
  const full = def.series(ctx).values;
  s.points.forEach((p, i) => {
    const hm = p.time.slice(0, 5);
    assert.equal(def.livePoint(ctx, i, { ...p, time: `${hm}:59` }).value, full[i].value, `${hm} 末帧与整分钟一致`);
  });
  // 信息栏：播放中当前分钟未走完时显示实时值
  const i = 10, p = s.points[i];
  const live = def.livePoint(ctx, i, { ...p, time: `${p.time.slice(0, 5)}:30` }).value;
  Object.assign(ctx, { playhead: i, playheadLive: true, playheadPartial: { ...p, time: `${p.time.slice(0, 5)}:30` } });
  const text = def.valueText(ctx, i, { b: (x) => x, shortNum: (x) => String(Math.round(x)), item: null });
  assert.ok(text.includes(String(Math.round(Math.abs(live)))), '信息栏取实时累计值');
  const ind = src('src/elements/indicator-pane.ts');
  const sub = src('src/core/subplot-indicators.ts');
  assert.ok(ind.includes('if (!shown(i)) break;'), 'zero-line 折线循环按播放头裁剪');
  assert.ok(ind.includes('ext.livePoint(ctx, ph0, ctx.playheadPartial)') && ind.includes('liveExt'),
    '扩展副图可提供当前分钟实时值并逐帧推进');
  assert.ok(sub.includes('livePoint?(ctx: ChartContext, index: number, partial: IntradayPoint)')
    && sub.includes('livePoint: bigNetLivePoint'));
  const det = src('src/workspace/detail.ts');
  assert.ok(det.includes('tape.scrollToTime?.(newest.slice(0, 5))'), '播放帧逐笔回到最新一笔（往回拖动不停在旧位置）');
});

test('播放中控件可真实点击：每帧更新不得替换按钮节点（播放键图标、盘口标题栏）', () => {
  const pb = src('src/workspace/hist-playback.ts');
  const tpl = src('src/workspace/template.ts');
  const book = src('src/elements/depth-book.ts');
  // 播放键：只在状态变化时换图标（每帧重写 innerHTML 会让按下 / 抬起之间节点被替换，click 不触发）
  assert.ok(pb.includes("let toggleState = ''") && pb.includes('if (state !== toggleState)'),
    '播放键图标仅在 play / pause / replay 状态变化时更新');
  assert.equal((pb.match(/toggle\.innerHTML =/g) || []).length, 1, '播放键 innerHTML 只有状态变化这一处写入');
  assert.ok(tpl.includes('.detail-cover .hist-play .hp-toggle svg,') && tpl.includes('{ pointer-events: none; }'),
    '图标不接收指针事件，点击目标恒为按钮');
  // 盘口：数据变化只刷新档位行，外壳（标题栏五 / 十档、量 / 额按钮）保持同一节点
  assert.ok(book.includes('declare shellKey: string') && book.includes("querySelector<HTMLElement>('.db-rows')")
    && book.includes('rowsHost.innerHTML = rows.join') && book.includes('.db-rows{display:contents}'),
    '盘口数据更新不重建外壳');
});

test('播放时间显示：斜杠两侧间距对称，当前时间不固定 8ch 宽', () => {
  const pb = src('src/workspace/hist-playback.ts');
  const tpl = src('src/workspace/template.ts');
  assert.ok(pb.includes('<span class="hp-now">09:30:00</span><i>/</i><span class="hp-end">15:00:00</span>'),
    '斜杠独立成元素，终点时间不再带前导空格');
  assert.ok(tpl.includes('.hp-clock { display: inline-flex; align-items: baseline; gap: 6px;')
    && tpl.includes('.hp-clock i { font-style: normal;')
    && !tpl.includes('width: 8ch'),
    'flex gap 让两侧间距严格相等；去掉 8ch 固定宽度避免文本后约 10px 空白');
  assert.ok(tpl.includes('font-variant-numeric: tabular-nums')
    && tpl.includes('.hp-clock i,\n        .detail-cover .hist-play .hp-end { display: none; }'),
    '等宽数字保证时间宽度恒定不抖动；窄屏收起终点时间时同步隐藏斜杠');
});
