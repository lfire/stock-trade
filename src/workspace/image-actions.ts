/**
 * 图表右键动作（独立 lifecycle 模块）：整体界面图片复制 / 下载，以及工作台状态快照的
 * 导出（文件或剪贴板）与导入（本地文件或弹窗粘贴 JSON）。
 *
 * 与 mountControls / mountDetail 同构：mount 挂持久事件并返回 cleanup，
 * 菜单 / 弹窗状态按 workspace 实例隔离（WeakMap），根组件只负责挂载与卸载。
 * 浏览器对 canvas 的原生「复制图片」只会复制裸 WebGL 位图，这里接管图表区域右键，
 * 让图片复制 / 下载都走整体界面合成；页头 / 工具栏保留原生菜单。
 */
import { IMAGE_MENU_ROLE, STATE_JSON_DIALOG_ROLE } from '../core/dom-contract';
import { emitEvent } from '../events';
import { showNotice } from './notice';
import { exportWorkspaceState, serializeWorkspaceState, parseWorkspaceState, applyWorkspaceState } from './state-snapshot';
import type { WorkspaceContext } from './types';
import { WORKSPACE_EVENTS } from './types';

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

interface MenuAction { label: string; run: () => void | Promise<void> }

const menus = new WeakMap<HTMLElement, HTMLDivElement>();
const dialogs = new WeakMap<HTMLElement, HTMLDivElement>();

/** 挂载右键菜单与复制拦截；返回 cleanup（abort 监听 + 移除菜单 / 弹窗 + 清状态） */
export function mountImageActions(host: ImageActionsHost, ctx: WorkspaceContext): () => void {
  const root = host as unknown as HTMLElement;
  const doc = host.ownerDocument;
  const ac = new AbortController();
  const sig = { signal: ac.signal };

  const hideMenu = (): void => {
    const menu = menus.get(root);
    if (menu) { menu.remove(); menus.delete(root); }
  };
  const hideDialog = (): void => {
    const dialog = dialogs.get(root);
    if (dialog) { dialog.remove(); dialogs.delete(root); }
  };

  /** 通用右键菜单：主菜单与二级菜单共用渲染，data-level 区分层级 */
  const showMenu = (clientX: number, clientY: number, actions: readonly MenuAction[], level = 1): void => {
    hideMenu();
    const menu = doc.createElement('div');
    menu.dataset.role = IMAGE_MENU_ROLE;
    menu.dataset.level = String(level);
    menu.style.cssText = `position:fixed;left:${clientX}px;top:${clientY}px;z-index:2147483647;min-width:196px;padding:6px;`
      + 'border:1px solid var(--sw-line,#ECEEF1);border-radius:6px;background:var(--sw-panel,#FAFBFC);'
      + 'box-shadow:0 6px 20px rgba(0,0,0,.16);font:12px/1.4 system-ui,-apple-system,sans-serif;color:var(--sw-text,#1F2329)';
    for (const action of actions) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = action.label;
      b.dataset.action = action.label;
      b.style.cssText = 'display:block;width:100%;text-align:left;padding:6px 10px;border:0;border-radius:4px;'
        + 'background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:nowrap';
      b.onmouseenter = () => { b.style.background = 'var(--sw-band,#F2F4F7)'; };
      b.onmouseleave = () => { b.style.background = 'transparent'; };
      b.addEventListener('click', () => { hideMenu(); void action.run(); });
      menu.append(b);
    }
    doc.body.append(menu);
    menus.set(root, menu);
    const r = menu.getBoundingClientRect();
    const view = doc.defaultView;
    if (r.right > (view?.innerWidth ?? 1e4)) menu.style.left = `${Math.max(0, clientX - r.width)}px`;
    if (r.bottom > (view?.innerHeight ?? 1e4)) menu.style.top = `${Math.max(0, clientY - r.height)}px`;
  };

  /** 状态 JSON 文本（仅界面状态 + 股票代码，无详细数据） */
  const stateJson = (): string => serializeWorkspaceState(exportWorkspaceState(ctx));

  /** 下载为本地 JSON 文件 */
  const downloadStateJson = (): void => {
    const snap = exportWorkspaceState(ctx);
    const text = serializeWorkspaceState(snap);
    const view = doc.defaultView;
    const blob = new Blob([text], { type: 'application/json' });
    const url = view ? view.URL.createObjectURL(blob) : '';
    const a = doc.createElement('a');
    a.href = url || `data:application/json,${encodeURIComponent(text)}`;
    a.download = `stock-state-${snap.identity.symbol || 'chart'}-${new Date().toISOString().replace(/[:T]/g, '').slice(0, 12)}.json`;
    a.click();
    if (url) view?.setTimeout?.(() => view.URL.revokeObjectURL(url), 1000);
    showNotice(ctx, 'state-export', '状态已导出', true);
    emitEvent(ctx.root, WORKSPACE_EVENTS.STATE_SNAPSHOT,
      { action: 'export', mode: 'file', ok: true, symbol: snap.identity.symbol });
  };

  /** 复制 JSON 字符串：优先异步剪贴板，失败降级 textarea + execCommand */
  const copyStateJson = async (): Promise<void> => {
    const text = stateJson();
    const view = doc.defaultView;
    let ok = false;
    try {
      await view?.navigator?.clipboard?.writeText?.(text);
      ok = true;
    } catch { /* 无权限时走降级 */ }
    if (!ok) {
      const ta = doc.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      doc.body.append(ta);
      ta.select();
      try { ok = doc.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    const symbol = exportWorkspaceState(ctx).identity.symbol;
    if (!ok) showCopyDialog(text);   // 无剪贴板权限时仍可手动 Ctrl+C
    showNotice(ctx, 'state-copy', ok ? '状态 JSON 已复制' : '剪贴板不可用，请在弹窗中复制', true);
    emitEvent(ctx.root, WORKSPACE_EVENTS.STATE_SNAPSHOT,
      { action: 'export', mode: 'clipboard', ok, symbol });
  };

  /** 应用外部状态文本（文件 / 弹窗共用），统一派发事件与提示 */
  const applyStateText = (text: string, mode: 'file' | 'paste'): void => {
    try {
      const snap = parseWorkspaceState(text);
      const result = applyWorkspaceState(ctx, snap);
      showNotice(ctx, 'state-import', result.ok ? '状态已导入' : '状态导入失败', true);
      emitEvent(ctx.root, WORKSPACE_EVENTS.STATE_SNAPSHOT,
        { action: 'import', mode, ok: result.ok, symbol: snap.identity.symbol, warnings: result.warnings });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showNotice(ctx, 'state-import-error', `状态导入失败：${msg}`, true);
      emitEvent(ctx.root, WORKSPACE_EVENTS.STATE_SNAPSHOT, { action: 'import', mode, ok: false, error: msg });
    }
  };

  /** 选择本地 JSON 文件 */
  const pickStateFile = (): void => {
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    doc.body.append(input);
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (file) {
        const text = await file.text();
        showNotice(ctx, 'state-importing', '正在导入状态…', true);
        const view = doc.defaultView;
        if (view) view.requestAnimationFrame(() => applyStateText(text, 'file'));
        else applyStateText(text, 'file');
      }
      input.remove();
    });
    input.click();
  };

  /** 通用 JSON 文本弹窗：粘贴导入（带「导入」）与复制降级（只读全选）共用 */
  const showTextDialog = (
    titleText: string, initial: string, applyLabel: string | null, onApply?: (text: string) => void,
  ): void => {
    hideDialog();
    const overlay = doc.createElement('div');
    overlay.dataset.role = STATE_JSON_DIALOG_ROLE;
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;'
      + 'justify-content:center;background:rgba(0,0,0,.28);font:12px/1.4 system-ui,-apple-system,sans-serif';
    const box = doc.createElement('div');
    box.style.cssText = 'width:min(520px,88vw);padding:14px;border:1px solid var(--sw-line,#ECEEF1);'
      + 'border-radius:8px;background:var(--sw-panel,#FAFBFC);color:var(--sw-text,#1F2329);'
      + 'box-shadow:0 10px 32px rgba(0,0,0,.22)';
    const title = doc.createElement('div');
    title.textContent = titleText;
    title.style.cssText = 'font-weight:600;margin-bottom:8px';
    const ta = doc.createElement('textarea');
    ta.value = initial;
    ta.placeholder = '{ "version": 1, ... }';
    ta.style.cssText = 'width:100%;height:180px;box-sizing:border-box;resize:vertical;padding:8px;'
      + 'border:1px solid var(--sw-line,#ECEEF1);border-radius:4px;background:var(--sw-bg,#FFF);'
      + 'color:inherit;font:11px/1.4 ui-monospace,Menlo,monospace';
    const row = doc.createElement('div');
    row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:10px';
    const btn = (label: string, primary: boolean, run: () => void): HTMLButtonElement => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.action = label;
      b.style.cssText = `padding:5px 14px;border:1px solid var(--sw-line,#ECEEF1);border-radius:4px;`
        + `background:${primary ? 'var(--sw-link,#378ADD)' : 'transparent'};color:${primary ? '#fff' : 'inherit'};cursor:pointer`;
      b.addEventListener('click', run);
      return b;
    };
    if (applyLabel && onApply) {
      row.append(btn('取消', false, hideDialog), btn(applyLabel, true, () => {
        const text = ta.value;
        if (text.length < 2) return;
        // 大 JSON（数 MB）不能在点击回调里同步 trim / 移除：先清空文本框、关闭弹窗、
        // 提示「正在导入」，把解析与应用放到下一帧，避免界面长时间冻结。
        ta.value = '';
        hideDialog();
        showNotice(ctx, 'state-importing', '正在导入状态…', true);
        const view = doc.defaultView;
        if (view) view.requestAnimationFrame(() => onApply(text));
        else onApply(text);
      }));
    } else {
      row.append(btn('全选', false, () => { ta.focus(); ta.select(); }), btn('关闭', true, hideDialog));
    }
    box.append(title, ta, row);
    overlay.append(box);
    overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) hideDialog(); });
    doc.body.append(overlay);
    dialogs.set(root, overlay);
    ta.focus();
    if (initial) ta.select();
  };

  /** 弹窗粘贴状态 JSON 串 */
  const showJsonDialog = (): void => {
    showTextDialog('粘贴状态 JSON 串', '', '导入', (text) => applyStateText(text, 'paste'));
  };
  /** 剪贴板不可用时的兜底：弹出可全选的 JSON 文本框，用户 Ctrl+C 复制 */
  const showCopyDialog = (text: string): void => {
    showTextDialog('复制状态 JSON 串', text, null);
  };

  /** 主菜单：图片 3 项 + 状态导出 / 导入两个二级入口 */
  const showMainMenu = (x: number, y: number): void => {
    const chart = host.querySelector<HTMLElement & { downloadImage?: (f?: string) => Promise<string> }>('#chart');
    showMenu(x, y, [
      { label: '复制完整界面图片', run: async () => {
        const ok = await host.copyImage();
        if (!ok) await host.downloadImage();   // 剪贴板不可用时降级为下载
      } },
      { label: '下载完整界面图片', run: async () => { await host.downloadImage(); } },
      { label: '下载图形画布', run: async () => { await chart?.downloadImage?.(); } },
      { label: '导出当前状态', run: () => showMenu(x + 16, y + 8, [
        { label: '下载 JSON 文件', run: downloadStateJson },
        { label: '复制 JSON 字符串', run: copyStateJson },
      ], 2) },
      { label: '导入状态数据', run: () => showMenu(x + 16, y + 8, [
        { label: '选择本地 JSON 文件', run: pickStateFile },
        { label: '粘贴状态 JSON 串', run: showJsonDialog },
      ], 2) },
    ]);
  };

  host.addEventListener('contextmenu', (e: Event) => {
    const me = e as MouseEvent;
    const chart = host.querySelector('#chart');
    const target = me.target as HTMLElement | null;
    if (!chart || !target || !chart.contains(target)) return;   // 页头 / 工具栏保留原生菜单
    me.preventDefault();
    showMainMenu(me.clientX, me.clientY);
  }, sig);
  doc.addEventListener('pointerdown', (e: Event) => {
    const menu = menus.get(root);
    if (menu && !menu.contains(e.target as Node)) hideMenu();
  }, sig);
  doc.addEventListener('keydown', (e: Event) => {
    if ((e as KeyboardEvent).key === 'Escape') { hideMenu(); hideDialog(); }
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

  return () => { ac.abort(); hideMenu(); hideDialog(); };
}
