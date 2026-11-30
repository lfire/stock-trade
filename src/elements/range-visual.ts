/**
 * 区间选区共享视觉规范（单一真源）：K 线（.sc-range）与分时（.sc-irange）同源，
 * 统一红色（--sw-up）系：淡红底 + 2px 红色实线边框 + 红色手柄 / 起止标签 / 关闭按钮。
 * 两套选区只保留各自专属规则（K 线的裁切虚线、hover 反馈），颜色与线型改一处即同步。
 */
export function rangeVisualCSS(prefix: string): string {
  const p = `.${prefix}`;
  return `
${p}{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden}
${p}[hidden]{display:none}
${p} .band{position:absolute;box-sizing:border-box;background:color-mix(in srgb,var(--sw-up,#E24B4A) 7%,transparent);border-left:2px solid var(--sw-up,#E24B4A);border-right:2px solid var(--sw-up,#E24B4A)}
${p} .handle{position:absolute;width:12px;height:30px;margin-left:-6px;box-sizing:border-box;border-radius:4px;background:var(--sw-up,#E24B4A);box-shadow:0 1px 3px rgba(0,0,0,.25);cursor:ew-resize;pointer-events:auto;touch-action:none}
${p} .handle::before{content:"";position:absolute;left:4px;top:9px;width:1px;height:12px;background:#fff;box-shadow:3px 0 0 #fff}
${p} .pill{position:absolute;height:16px;padding:0 6px;box-sizing:border-box;border:1px solid color-mix(in srgb,var(--sw-up,#E24B4A) 60%,transparent);border-radius:3px;background:var(--sw-bg,#fff);color:var(--sw-up,#E24B4A);font:500 10px/14px system-ui,-apple-system,"PingFang SC",sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap}
${p} .count{position:absolute;height:16px;font:10px/16px system-ui,-apple-system,"PingFang SC",sans-serif;color:var(--sw-muted,#6B7280);white-space:nowrap;transform:translateX(-50%)}
${p} .close{position:absolute;width:16px;height:16px;padding:0;border:0;border-radius:3px;background:color-mix(in srgb,var(--sw-up,#E24B4A) 16%,var(--sw-bg,#fff));color:var(--sw-up,#E24B4A);font:12px/16px system-ui,sans-serif;cursor:pointer;pointer-events:auto}
${p} .close:hover{background:var(--sw-up,#E24B4A);color:#fff}
`;
}
