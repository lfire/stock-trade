/**
 * workspace 生命周期模块共用的上下文小工具（无状态、无副作用）。
 * 各模块只经 WorkspaceContext 访问组件，不直接持有元素引用；这里收口两类重复写法：
 * 按 id 在组件根内取元素、判断某功能模块是否启用（与 <stock-workspace> 装载同口径）。
 */
import type { WorkspaceContext } from './types';
import { resolveModules } from './module-catalog';

/** 在组件根（light DOM）内按 id 取元素，替代页面级 document.getElementById */
export function el<T extends Element = HTMLElement>(ctx: WorkspaceContext, id: string): T | null {
  return ctx.root.querySelector<T>(`#${id}`);
}

/** 当前启用的模块 id（显式 modules 优先，否则按 preset） */
export function enabledModules(ctx: WorkspaceContext): string[] {
  const c = ctx.config();
  return resolveModules(c.modules?.length ? { modules: c.modules } : { preset: c.preset });
}

/** 某功能模块是否启用 */
export function moduleOn(ctx: WorkspaceContext, id: string): boolean {
  return enabledModules(ctx).includes(id);
}
