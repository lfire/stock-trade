/**
 * 页头第二行指标溢出收纳（独立 workspace 模块）。
 *
 * 涨停 / 跌停由 head.ts 固定在第二行左侧，其余指标由本模块排成右侧两行并右对齐：
 * 按实际宽度平衡分配到两个 .metric-row，放不下的尾部指标进「+N」浮层，宽度恢复后按原顺序放回。
 * 指标由 renderHead 动态重建，因此单元每次重算都从当前 DOM 收集；浮层挂在
 * #head-metric-list 内，保证 renderHead 更新数值时仍能覆盖浮层里的项。
 */
import { METRICS_OVERFLOW_ROLE } from '../core/dom-contract';
import type { WorkspaceContext } from './types';

const states = new WeakMap<HTMLElement, () => void>();
const GAP = 8;

export function mountMetricsOverflow(ctx: WorkspaceContext, signal: AbortSignal): () => void {
  const box = ctx.root.querySelector<HTMLElement>('#head-metric-list');
  if (!box) return () => {};
  const doc = ctx.root.ownerDocument;
  const view = doc.defaultView;
  let more: HTMLButtonElement | null = null;
  let menu: HTMLElement | null = null;
  const ensure = () => {
    if (!more || !more.isConnected) {
      more = doc.createElement('button');
      more.type = 'button';
      more.id = 'btn-metrics-more';
      more.setAttribute('aria-haspopup', 'true');
      more.setAttribute('aria-expanded', 'false');
      box.append(more);   // 收纳按钮占网格最后一列，不额外占一行
    }
    if (!menu || !menu.isConnected) {
      menu = doc.createElement('div');
      menu.dataset.role = METRICS_OVERFLOW_ROLE;
      menu.hidden = true;
      box.append(menu);
    }
    return { more, menu };
  };
  const close = (m: HTMLButtonElement, p: HTMLElement): void => {
    p.hidden = true;
    m.setAttribute('aria-expanded', 'false');
  };

  const reflow = (): void => {
    const { more: m, menu: p } = ensure();
    // querySelectorAll 按文档序遍历，浮层在末尾，天然保持原顺序
    const ordered = Array.from(box.querySelectorAll<HTMLElement>('.metric'));
    // 临时切到横向 flex 测宽，避免 grid 列宽拉伸影响测量
    box.style.display = 'flex';
    box.style.flexWrap = 'nowrap';
    const widths = ordered.map((n) => n.getBoundingClientRect().width);
    box.style.display = '';
    box.style.flexWrap = '';
    for (const n of Array.from(p.children)) box.append(n);   // 先放回被收纳的项，避免清空浮层时丢失
    for (const n of Array.from(p.children)) box.append(n);   // 先放回被收纳的项，避免清空浮层时丢失
    p.replaceChildren();
    p.hidden = true;
    m.hidden = true;
    ordered.forEach((n) => { n.style.gridRow = ''; n.style.gridColumn = ''; });
    if (!ordered.length) { close(m, p); box.style.gridTemplateColumns = ''; return; }
    const line = box.closest<HTMLElement>('.head-line2');
    const ma = box.closest<HTMLElement>('.hdr-row')?.querySelector<HTMLElement>('.ma-values');
    let available = (line?.clientWidth ?? 0) - GAP;
    const moreW = m.getBoundingClientRect().width;
    let end = ordered.length;
    let cut = 0, cols = 0, totalW = Infinity;
    const layout = (): void => {
      // 按总宽一半平衡两行
      const sum = widths.slice(0, end).reduce((a, v) => a + v + GAP, 0);
      cut = 0; let acc = 0;
      while (cut < end && acc + widths[cut] + GAP <= sum / 2) { acc += widths[cut] + GAP; cut += 1; }
      cols = Math.max(cut, end - cut);
      // 右对齐到末尾列：第一行的项落在 [cols-cut+1..cols]，第二行落在 [cols-(end-cut)+1..cols]
      const colW = new Array<number>(cols).fill(0);
      for (let i = 0; i < end; i += 1) {
        const row = i < cut ? 1 : 2;
        const startCol = row === 1 ? cols - cut + 1 : cols - (end - cut) + 1;
        const off = row === 1 ? i : i - cut;
        const c = startCol + off - 1;
        colW[c] = Math.max(colW[c], widths[i]);
      }
      totalW = colW.reduce((a, v) => a + v, 0) + (cols - 1) * GAP;
    };
    layout();
    // MA 实时值按实际空间让位：先假定全部指标都显示，只有确实放不下才隐藏
    if (ma) {
      ma.style.display = '';
      available = (line?.clientWidth ?? 0) - GAP;
      if (totalW > available) {
        ma.style.display = 'none';
        available = (line?.clientWidth ?? 0) - GAP;
      }
    }
    while (totalW > available && end > 0) {
      end -= 1;
      layout();
    }
    // 收纳尾部（按原顺序 prepend）
    for (let i = ordered.length - 1; i >= end; i -= 1) p.prepend(ordered[i]);
    // 显式格位：两行共享同一套列宽，指标上下对齐
    box.style.gridTemplateColumns = `repeat(${cols}, max-content) auto`;
    for (let i = 0; i < end; i += 1) {
      const row = i < cut ? 1 : 2;
      const startCol = row === 1 ? cols - cut + 1 : cols - (end - cut) + 1;
      const off = row === 1 ? i : i - cut;
      ordered[i].style.gridRow = String(row);
      ordered[i].style.gridColumn = String(startCol + off);
    }
    m.style.gridRow = '2';
    m.style.gridColumn = String(cols + 1);
    m.hidden = p.children.length === 0;
    m.textContent = `+${p.children.length}`;
    if (!m.hidden) totalW += moreW + GAP;
    if (m.hidden) close(m, p);
  };
  states.set(ctx.root, reflow);

  const onMore = (): void => {
    const { more: m, menu: p } = ensure();
    p.hidden = !p.hidden;
    m.setAttribute('aria-expanded', String(!p.hidden));
  };
  const onPointer = (e: Event): void => {
    const { more: m, menu: p } = ensure();
    if (!p.hidden && !p.contains(e.target as Node) && e.target !== m) close(m, p);
  };
  const onKey = (e: Event): void => {
    if ((e as KeyboardEvent).key === 'Escape') { const { more: m, menu: p } = ensure(); close(m, p); }
  };
  box.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('#btn-metrics-more')) onMore(); });
  doc.addEventListener('pointerdown', onPointer, { signal });
  doc.addEventListener('keydown', onKey, { signal });

  const RO = view?.ResizeObserver;
  let lastW = -1;
  let raf: number | null = null;
  const ro = RO ? new RO(() => {
    const w = Math.round(box.clientWidth);
    if (w === lastW) return;
    lastW = w;
    if (raf != null) view?.cancelAnimationFrame?.(raf);
    raf = view?.requestAnimationFrame?.(() => { raf = null; reflow(); }) ?? null;
  }) : null;
  ro?.observe(box);
  reflow();

  return () => {
    ro?.disconnect();
    if (raf != null) view?.cancelAnimationFrame?.(raf);
    if (menu) {
      for (const n of Array.from(menu.children)) box.append(n);
    }
    more?.remove();
    menu?.remove();
    box.style.gridTemplateColumns = '';
    states.delete(ctx.root);
  };
}

/** renderHead 重建 / 更新指标后调用，重新计算收纳 */
export function syncMetricsOverflow(ctx: WorkspaceContext): void {
  states.get(ctx.root)?.();
}
