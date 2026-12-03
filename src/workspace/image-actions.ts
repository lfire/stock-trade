/**
 * 图片导出右键菜单 / 复制（独立 lifecycle 模块）。
 *
 * 与 mountControls / mountDetail 同构：mount 挂持久事件并返回 cleanup，
 * 状态按 workspace 实例隔离（WeakMap），根组件只负责挂载与卸载。
 * 浏览器对 canvas 的原生「复制图片」只会复制裸 WebGL 位图，这里接管图表区域右键，
 * 让复制 / 下载都走整体界面合成；页头 / 工具栏保留原生菜单。
 */
import { IMAGE_MENU_ROLE } from '../core/dom-contract';

/** 只声明本模块需要的宿主能力，避免与 <stock-workspace> 的完整类型互相耦合 */
export interface ImageActionsHost {
  readonly ownerDocument: Document;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions): void;
  contains(node: Node | null): boolean;
  querySelector<E extends Element = Element>(selectors: string): E | null;
  copyImage(options?: { scale?: number }): Promise<boolean>;
  downloadImage(filename?: string, options?: { scale?: number }): Promise<string>;
}

const menus = new WeakMap<HTMLElement, HTMLDivElement>();

/** 挂载右键菜单与复制拦截；返回 cleanup（abort 监听 + 移除菜单 + 清状态） */
export function mountImageActions(host: ImageActionsHost): () => void {
  const root = host as unknown as HTMLElement;
  const doc = host.ownerDocument;
  const ac = new AbortController();
  const sig = { signal: ac.signal };

  const hideMenu = (): void => {
    const menu = menus.get(root);
    if (menu) { menu.remove(); menus.delete(root); }
  };
  const showMenu = (clientX: number, clientY: number): void => {
    hideMenu();
    const menu = doc.createElement('div');
    menu.dataset.role = IMAGE_MENU_ROLE;
    menu.style.cssText = `position:fixed;left:${clientX}px;top:${clientY}px;z-index:2147483647;min-width:196px;padding:6px;`
      + 'border:1px solid var(--sw-line,#ECEEF1);border-radius:6px;background:var(--sw-panel,#FAFBFC);'
      + 'box-shadow:0 6px 20px rgba(0,0,0,.16);font:12px/1.4 system-ui,-apple-system,sans-serif;color:var(--sw-text,#1F2329)';
    const item = (label: string, run: () => Promise<void>): HTMLButtonElement => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.action = label;
      b.style.cssText = 'display:block;width:100%;text-align:left;padding:6px 10px;border:0;border-radius:4px;'
        + 'background:transparent;color:inherit;font:inherit;cursor:pointer';
      b.onmouseenter = () => { b.style.background = 'var(--sw-band,#F2F4F7)'; };
      b.onmouseleave = () => { b.style.background = 'transparent'; };
      b.addEventListener('click', () => { hideMenu(); void run(); });
      return b;
    };
    const chart = host.querySelector<HTMLElement & { downloadImage?: (f?: string) => Promise<string> }>('#chart');
    menu.append(
      item('复制完整界面图片', async () => {
        const ok = await host.copyImage();
        if (!ok) await host.downloadImage();   // 剪贴板不可用时降级为下载
      }),
      item('下载完整界面图片', async () => { await host.downloadImage(); }),
      item('下载图形画布', async () => { await chart?.downloadImage?.(); }),
    );
    doc.body.append(menu);
    menus.set(root, menu);
    const r = menu.getBoundingClientRect();
    const view = doc.defaultView;
    if (r.right > (view?.innerWidth ?? 1e4)) menu.style.left = `${Math.max(0, clientX - r.width)}px`;
    if (r.bottom > (view?.innerHeight ?? 1e4)) menu.style.top = `${Math.max(0, clientY - r.height)}px`;
  };

  host.addEventListener('contextmenu', (e: Event) => {
    const me = e as MouseEvent;
    const chart = host.querySelector('#chart');
    const target = me.target as HTMLElement | null;
    if (!chart || !target || !chart.contains(target)) return;   // 页头 / 工具栏保留原生菜单
    me.preventDefault();
    showMenu(me.clientX, me.clientY);
  }, sig);
  doc.addEventListener('pointerdown', (e: Event) => {
    const menu = menus.get(root);
    if (menu && !menu.contains(e.target as Node)) hideMenu();
  }, sig);
  doc.addEventListener('keydown', (e: Event) => {
    if ((e as KeyboardEvent).key === 'Escape') hideMenu();
  }, sig);
  // Ctrl+C / 系统「复制」：组件内且无文本选区时复制整体界面 PNG（选区非空放行文本复制）
  doc.addEventListener('copy', (e: Event) => {
    const ce = e as ClipboardEvent;
    const sel = doc.defaultView?.getSelection?.()?.toString?.() ?? '';
    if (sel) return;
    const active = doc.activeElement;
    const inside = !!active && (active === root || host.contains(active));
    if (!inside && !menus.has(root)) return;
    ce.preventDefault();
    void host.copyImage().then((ok) => { if (!ok) void host.downloadImage(); });
  }, sig);

  return () => { ac.abort(); hideMenu(); };
}
