/**
 * 画线持久化扩展点（基础设施，非算法单元）：可插拔存储接口与适配器骨架。
 * 组件只依赖接口，默认 memory 适配器不落盘；由接入方显式注入后才会生效。
 */
import type { ChartMode, Drawing } from '../types';

/* ---------------------------------------------------------------- 持久化扩展点（当前默认不启用）
 * 画线组件只依赖 DrawingStorage 接口：当前用 memory 适配器（仅当前实例内存、不落盘）。
 * 以下适配器是给「当前进程共享 / 本地缓存 / 接口逻辑持久化」预留的实现骨架，
 * 由接入方显式注入并打开 autoSave / autoLoad 才会生效，组件默认不会写任何外部存储。
 */

/** 分区键：按标的 + 图表模式隔离；scope 可承载账户 / 工作区 / 周期等额外维度 */
export interface DrawingStoreKey {
  symbol: string;
  mode: ChartMode;
  scope?: string;
}
export const drawingStoreKey = (key: DrawingStoreKey): string =>
  `${key.symbol}|${key.mode}|${key.scope ?? ''}`;

export type MaybePromise<T> = T | Promise<T>;

/** 可插拔存储适配器：load / save 允许同步或异步（接口持久化通常是异步） */
export interface DrawingStorage {
  readonly kind: string;
  load(key: string): MaybePromise<Drawing[] | null>;
  save(key: string, drawings: readonly Drawing[]): void | Promise<void>;
  remove?(key: string): void | Promise<void>;
}

/** 注入选项：默认 autoSave / autoLoad 均为 false，即当前只使用内存态 */
export interface DrawingStorageOptions {
  autoSave?: boolean;
  autoLoad?: boolean;
  scope?: string;
}

const copyDrawings = (list: readonly Drawing[]): Drawing[] =>
  list.map((d) => ({ ...d, anchors: d.anchors.map((a) => ({ ...a })) }));

/** 默认：仅当前实例内存，load 恒返回 null、save 无副作用 */
export const createMemoryDrawingStorage = (): DrawingStorage => ({
  kind: 'memory',
  load: () => null,
  save: () => {},
});

/** 预留：当前进程内共享；多个图表实例注入同一 map 即可共享画线 */
export const createProcessDrawingStorage = (
  map: Map<string, Drawing[]> = new Map<string, Drawing[]>(),
): DrawingStorage => ({
  kind: 'process',
  load: (key) => { const v = map.get(key); return v ? copyDrawings(v) : null; },
  save: (key, list) => { map.set(key, copyDrawings(list)); },
  remove: (key) => { map.delete(key); },
});

/** 预留：本地缓存；StorageLike 由调用方注入，模块本身不触碰全局 localStorage（SSR 安全） */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export const createLocalCacheDrawingStorage = (
  store: StorageLike, prefix = 'sc-drawings',
): DrawingStorage => ({
  kind: 'local',
  load: (key) => {
    const raw = store.getItem(`${prefix}:${key}`);
    if (!raw) return null;
    try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? copyDrawings(v as Drawing[]) : null; }
    catch { return null; }
  },
  save: (key, list) => { store.setItem(`${prefix}:${key}`, JSON.stringify(list)); },
  remove: (key) => { store.removeItem(`${prefix}:${key}`); },
});

/** 预留：接口逻辑持久化（远端 API / IndexedDB / 业务服务），委托给调用方实现 */
export interface DrawingRemoteIO {
  load(key: string): MaybePromise<Drawing[] | null>;
  save(key: string, drawings: readonly Drawing[]): void | Promise<void>;
  remove?(key: string): void | Promise<void>;
}
export const createRemoteDrawingStorage = (io: DrawingRemoteIO): DrawingStorage => ({
  kind: 'remote',
  load: (key) => io.load(key),
  save: (key, list) => io.save(key, list),
  remove: (key) => io.remove?.(key),
});
