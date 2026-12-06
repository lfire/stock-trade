/**
 * 工具栏溢出收纳（独立 workspace 模块）。
 *
 * 控件多、容器窄时不再让 .chart-tools 换行成多行：按可用宽度把放不下的尾部控件
 * 移入「更多」下拉浮层，宽度恢复后按原顺序放回；不改变控件节点（事件绑定与 hidden
 * 显隐照常生效），也不丢功能入口。分隔线整理由 controls 传入，保持单一真源。
 */
import { TOOLBAR_OVERFLOW_ROLE } from '../core/dom-contract';
import type { WorkspaceContext } from './types';

interface Unit {
  node: HTMLElement;
  parent: HTMLElement;
  next: ChildNode | null;
}
const states = new WeakMap<HTMLElement, () => void>();

/** 按 DOM 顺序收集可收纳的叶子控件（按钮 / 下拉 / 标签 / 分隔线） */
function collectUnits(tools: HTMLElement): Unit[] {
  const units: Unit[] = [];
  for (const child of Array.from(tools.children)) {
    const el = child as HTMLElement;
    if (el.dataset.role === TOOLBAR_OVERFLOW_ROLE || el.id === 'btn-tools-more') continue;
    if (el.classList.contains('tool-group')) {
      for (const inner of Array.from(el.children)) {
        const n = inner as HTMLElement;
        if (n.id === 'ma-panel') continue;      // 均线设置面板不参与收纳
        units.push({ node: n, parent: el, next: n.nextSibling });
      }
    } else {
      units.push({ node: el, parent: tools, next: el.nextSibling });
    }
  }
  return units;
}

const businessVisible = (n: HTMLElement, root: HTMLElement): boolean => {
  let cur: HTMLElement | null = n;
  while (cur && cur !== root) {
    if (cur.hidden) return false;
    if (cur.ownerDocument.defaultView?.getComputedStyle(cur).display === 'none') return false;
    cur = cur.parentElement;
  }
  return true;
};

/** 挂载溢出收纳；返回 cleanup，与 lifecycle 同构 */
export function mountToolbarOverflow(
  ctx: WorkspaceContext, signal: AbortSignal, normalize: (root: HTMLElement) => void,
): () => void {
  const tools = ctx.root.querySelector<HTMLElement>('.chart-tools');
  if (!tools) return () => {};
  const doc = ctx.root.ownerDocument;
  const view = doc.defaultView;

  const more = doc.createElement('button');
  more.type = 'button';
  more.id = 'btn-tools-more';
  more.textContent = '更多';
  more.setAttribute('aria-haspopup', 'true');
  more.setAttribute('aria-expanded', 'false');
  const menu = doc.createElement('div');
  menu.dataset.role = TOOLBAR_OVERFLOW_ROLE;
  menu.hidden = true;
  tools.append(more, menu);
  // 收纳模式下工具栏保持单行，换行交给浮层
  tools.style.flexWrap = 'nowrap';

  const units = collectUnits(tools);
  const restore = (): void => {
    for (let i = units.length - 1; i >= 0; i -= 1) {
      const u = units[i];
      if (u.node.parentElement !== u.parent) u.parent.insertBefore(u.node, u.next);
    }
    menu.replaceChildren();
    menu.hidden = true;
    more.hidden = true;
    more.setAttribute('aria-expanded', 'false');
  };

  const gap = 8;
  const reflow = (): void => {
    restore();
    normalize(tools);
    const visible = units.filter((u) => businessVisible(u.node, tools));
    if (!visible.length) return;
    // 闭环测量：按当前实际子元素宽度累加（含 sep 的 margin、每个元素的 gap、
    // 「更多」按钮本身），避免按单元宽度估算漏项后向左溢出盖住页头左侧行情。
    more.hidden = false;
    const contentWidth = (): number => {
      const kids = Array.from(tools.children).filter((c) =>
        c !== menu && c !== more && getComputedStyle(c).display !== 'none');
      let sum = more.getBoundingClientRect().width + gap * Math.max(0, kids.length + 1);
      for (const c of kids) {
        const cs = getComputedStyle(c);
        sum += c.getBoundingClientRect().width
          + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
      }
      return sum;
    };
    let next = visible.length - 1;
    while (contentWidth() > tools.clientWidth && next >= 0) {
      menu.prepend(visible[next].node);
      next -= 1;
    }
    menu.querySelectorAll<HTMLElement>('.sep').forEach((s) => { s.hidden = true; });
    normalize(tools);
    more.hidden = menu.children.length === 0;
    if (more.hidden) close();
  };
  states.set(ctx.root, reflow);

  const close = (): void => { menu.hidden = true; more.setAttribute('aria-expanded', 'false'); };
  more.addEventListener('click', () => {
    menu.hidden = !menu.hidden;
    more.setAttribute('aria-expanded', String(!menu.hidden));
  });
  menu.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button')) close();
  });
  doc.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !menu.contains(e.target as Node) && e.target !== more) close();
  }, { signal });
  doc.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape') close();
  }, { signal });

  const RO = view?.ResizeObserver;
  let lastW = -1;
  let raf: number | null = null;
  const ro = RO && tools ? new RO(() => {
    const w = Math.round(tools.clientWidth);
    if (w === lastW) return;
    lastW = w;
    if (raf != null) view?.cancelAnimationFrame?.(raf);
    raf = view?.requestAnimationFrame?.(() => { raf = null; reflow(); }) ?? null;
  }) : null;
  ro?.observe(tools);
  reflow();

  return () => {
    ro?.disconnect();
    if (raf != null) view?.cancelAnimationFrame?.(raf);
    restore();
    tools.style.flexWrap = '';
    more.remove();
    menu.remove();
    states.delete(ctx.root);
  };
}

/** 控件显隐变化后由 syncControls 调用，重新计算收纳 */
export function syncToolbarOverflow(ctx: WorkspaceContext): void {
  states.get(ctx.root)?.();
}
