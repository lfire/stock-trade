/**
 * 分时右侧栏数据可用性（纯函数、SSR 安全、单一真源）。
 * 逐笔成交 / 挂单数据都可能缺省：缺数据的功能区留白；两者都缺时整个右侧栏隐藏。
 * 判定基于「实际有内容」而非字段是否存在：deriveDataset 对未派生的字段返回 undefined，
 * stock-chart.setDataset 又会归一化成空数组 / 空对象，故一律按长度 / 档位内容判断。
 */
export interface SideDataAvailability {
  hasTrades: boolean;
  hasDepth: boolean;
}

/** 挂单快照：数组取首个，也接受直接传入的快照对象；买卖任一档有档位才算有数据 */
export function hasDepthSnapshot(depth: unknown): boolean {
  const first = Array.isArray(depth) ? depth[0] : depth;
  if (!first || typeof first !== 'object') return false;
  const s = first as { bids?: unknown; asks?: unknown };
  return (Array.isArray(s.bids) && s.bids.length > 0)
    || (Array.isArray(s.asks) && s.asks.length > 0);
}

export function sideDataAvailability(
  data: { trades?: unknown; depth?: unknown } | null | undefined,
): SideDataAvailability {
  return {
    hasTrades: Array.isArray(data?.trades) && (data.trades as unknown[]).length > 0,
    hasDepth: hasDepthSnapshot(data?.depth),
  };
}
