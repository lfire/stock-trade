/**
 * 组件内轻提示（如「无数据 · 日期」）：absolute 浮层挂在 .chart-card 上，不占文档流、不挤动界面，
 * 3 秒后自动消失。状态按组件根隔离；同一条提示在显示期间不重复弹出。
 */
import type { WorkspaceContext } from './types';

interface NoticeState { key: string | null; node: HTMLElement | null }
const states = new WeakMap<HTMLElement, NoticeState>();
const stateOf = (ctx: WorkspaceContext): NoticeState => {
  let s = states.get(ctx.root);
  if (!s) { s = { key: null, node: null }; states.set(ctx.root, s); }
  return s;
};

/** 显示提示；force = true 时即使同一条正在显示也重新弹出（用户主动触发） */
export function showNotice(ctx: WorkspaceContext, key: string, text: string, force = false): void {
  const s = stateOf(ctx);
  if (!force && s.key === key && s.node) return;
  clearNotice(ctx);
  const card = ctx.root.querySelector('.chart-card');
  if (!card) return;
  const doc = ctx.root.ownerDocument;
  const node = doc.createElement('div');
  node.className = 'hist-no-data';
  node.textContent = text;
  card.appendChild(node);
  s.key = key;
  s.node = node;
  doc.defaultView?.setTimeout?.(() => {
    node.remove();
    if (s.node === node) { s.node = null; s.key = null; }
  }, 3000);
}

export function clearNotice(ctx: WorkspaceContext): void {
  const s = stateOf(ctx);
  s.node?.remove();
  s.node = null;
  s.key = null;
}

/** 某交易日无历史分时数据 */
export function notifyNoHistoricalData(ctx: WorkspaceContext, date: string, force = false): void {
  showNotice(ctx, `no-hist:${date}`, `无数据 · ${date}`, force);
}
