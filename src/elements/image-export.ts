/**
 * 图形图片导出：把 WebGL 画布与 DOM 文字浮层合成到一张 2D 位图。
 *
 * 组件的价格刻度 / 时间轴 / 竞价与缺口标签都是 overlay 里的 DOM span，
 * 不在 WebGL 画布上；这里按元素的实际包围盒与计算样式绘制文字与浅色背景条，
 * 避免引入 html2canvas 之类的重依赖，也不使用 foreignObject（跨浏览器字体 / CSS 变量不可靠）。
 */
import { CHART_OVERLAY_ROLE, CHART_HOVER_ROLE, SCROLL_FREEZE_SELECTORS, SHADOW_SCROLL_SELECTORS } from '../core/dom-contract';
export interface ImageExportOptions {
  /** 导出倍率（相对 CSS 尺寸），默认 2；1–4 之间 */
  scale?: number;
  /** 额外底色；默认 null 表示使用画布自身的主题背景 */
  background?: string | null;
  /** 是否合成 DOM 浮层文字，默认 true */
  includeOverlay?: boolean;
  /** 输出格式，默认 'png' */
  format?: 'png' | 'jpeg';
  /** JPEG 质量 0–1，默认 0.92 */
  quality?: number;
  /** workspace 导出范围：'workspace'（默认，整体界面）| 'chart'（仅图形画布） */
  scope?: 'workspace' | 'chart';
}

export interface ImageExportResult {
  dataUrl: string;
  width: number;
  height: number;
  /** 合成后的 2D 画布，可再调用 toBlob 自行上传 */
  canvas: HTMLCanvasElement;
}

/** 同步合成；调用方需保证 WebGL 已渲染完一帧且启用 preserveDrawingBuffer */
export function composeChartImage(
  glCanvas: HTMLCanvasElement,
  overlayRoots: HTMLElement[] = [],
  options: ImageExportOptions = {},
): ImageExportResult {
  const doc = glCanvas.ownerDocument;
  const view = doc.defaultView;
  const dpr = view?.devicePixelRatio || 1;
  const cssW = glCanvas.clientWidth || glCanvas.width / dpr;
  const cssH = glCanvas.clientHeight || glCanvas.height / dpr;
  const scale = Math.max(1, Math.min(4, Number(options.scale) || 2));
  const out = doc.createElement('canvas');
  out.width = Math.max(1, Math.round(cssW * scale));
  out.height = Math.max(1, Math.round(cssH * scale));
  const ctx = out.getContext('2d');
  if (!ctx) return { dataUrl: '', width: out.width, height: out.height, canvas: out };
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (options.background) {
    ctx.fillStyle = options.background;
    ctx.fillRect(0, 0, cssW, cssH);
  }
  ctx.drawImage(glCanvas, 0, 0, cssW, cssH);

  if (options.includeOverlay !== false) {
    const base = glCanvas.getBoundingClientRect();
    for (const root of overlayRoots) {
      if (!root) continue;
      for (const el of Array.from(root.querySelectorAll<HTMLElement>('span'))) {
        const text = el.textContent ?? '';
        if (!text.trim()) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const x = r.left - base.left;
        const y = r.top - base.top;
        if (x + r.width < 0 || y + r.height < 0 || x > cssW || y > cssH) continue;
        const cs = view?.getComputedStyle(el);
        const bg = cs?.backgroundColor || '';
        if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
          ctx.fillStyle = bg;
          ctx.fillRect(x, y, r.width, r.height);
        }
        ctx.fillStyle = cs?.color || '#1F2329';
        ctx.font = cs
          ? `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
          : '11px system-ui, sans-serif';
        ctx.textBaseline = 'top';
        const rightAligned = el.style.transform.includes('translateX(-100%)');
        ctx.textAlign = rightAligned ? 'right' : 'left';
        ctx.fillText(text, rightAligned ? x + r.width : x, y);
      }
    }
  }
  const format = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const quality = options.format === 'jpeg' ? (options.quality ?? 0.92) : undefined;
  return {
    dataUrl: out.toDataURL(format, quality),
    width: out.width,
    height: out.height,
    canvas: out,
  };
}


/**
 * 整体界面导出：把 <stock-workspace> 的页头 / 工具栏 / 右侧栏等 DOM 用 SVG foreignObject
 * 渲染成界面底图，再把已合成好的图形位图按实际坐标贴回 chart 区域。
 *
 * 关键点：
 * - 图形画布（WebGL）在 foreignObject 中不会渲染内容，故主 canvas 换成透明占位，
 *   由 composeChartImage 生成的位图（含浮层文字）覆盖，避免图形缺失或浮层文字重复；
 * - 其它 canvas（覆盖视图里的历史分时 mini）换成 dataURL <img>；
 * - <select> 在 SVG 中不渲染当前值，替换为同尺寸文本 span；
 * - CSS 从页面 <style> 收集并转义后内联，CSS 变量随克隆节点的 style 属性保留。
 * 不使用外链资源，也不引入 html2canvas 等第三方库。
 */
export interface DomOverlayRect {
  x: number; y: number; w: number; h: number;
  /** 选区 / 画线这类覆盖整个图表区的层：贴回时把浅色背景透明化，避免盖掉图形曲线 */
  transparentBg?: boolean;
}

function freezeScroll(sourceEl: HTMLElement, targetEl: HTMLElement, doc: Document): void {
  const top = sourceEl.scrollTop;
  if (!(top > 0) || sourceEl.scrollHeight <= sourceEl.clientHeight + 2) return;
  // cloneNode 不复制 scrollTop：把内容整体上移，让静态 foreignObject 显示当前可见窗口
  targetEl.style.overflow = 'hidden';
  const inner = doc.createElement('div');
  inner.style.transform = `translateY(${-top}px)`;
  while (targetEl.firstChild) inner.appendChild(targetEl.firstChild);
  targetEl.appendChild(inner);
}

function scopeShadowCss(cssText: string, host: string): string {
  return cssText
    .replace(/:host\(([^)]*)\)/g, `${host}$1`)
    .replace(/:host/g, host)
    // 两个 shadow 的 .row / .num 等类名会互相污染，合并到全局 <style> 前加宿主前缀
    .replace(/([^{}]+)\{([^{}]*)\}/g, (_m, sel: string, body: string) => {
      const scoped = sel.split(',').map((part) => {
        const t = part.trim();
        if (!t || t.startsWith('@') || t.startsWith(host) || t.includes(':root')) return t;
        return `${host} ${t}`;
      }).join(', ');
      return `${scoped}{${body}}`;
    });
}

function inlineShadowRoots(source: HTMLElement, clone: HTMLElement, doc: Document): string {
  const sourceEls: HTMLElement[] = [source, ...Array.from(source.querySelectorAll<HTMLElement>('*'))];
  const cloneEls: HTMLElement[] = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>('*'))];
  let extraCss = '';
  sourceEls.forEach((el, i) => {
    const sr = (el as HTMLElement & { shadowRoot?: ShadowRoot }).shadowRoot;
    const target = cloneEls[i];
    if (!sr || !target) return;
    const tag = el.tagName.toLowerCase();
    // Shadow DOM 的 <style> 与内容不在 cloneNode 里，需显式内联；:host 换成宿主标签选择器
    sr.querySelectorAll('style').forEach((st) => {
      extraCss += scopeShadowCss(String(st.textContent || ''), tag) + '\n';
    });
    // 内联后 :host 的 height:100% 失去参照，用原元素实际矩形固定宿主尺寸，避免列表塌陷 / 重叠
    const box = el.getBoundingClientRect();
    target.style.width = `${box.width}px`;
    target.style.height = `${box.height}px`;
    target.style.display = 'block';
    target.style.boxSizing = 'border-box';
    target.style.overflow = 'hidden';
    const light = Array.from(target.childNodes);
    const holder = doc.createElement('div');
    Array.from(sr.childNodes).forEach((node) => {
      if (String(node.nodeName).toUpperCase() === 'STYLE') return;
      holder.appendChild(node.cloneNode(true));
    });
    holder.querySelectorAll('slot').forEach((slot) => {
      const box = doc.createElement('div');
      light.forEach((n) => box.appendChild(n.cloneNode(true)));
      slot.replaceWith(box);
    });
    for (const sel of SHADOW_SCROLL_SELECTORS) {
      const srcView = sr.querySelector<HTMLElement>(sel);
      const cloneView = holder.querySelector<HTMLElement>(sel);
      if (srcView && cloneView) freezeScroll(srcView, cloneView, doc);
    }
    target.innerHTML = '';
    while (holder.firstChild) target.appendChild(holder.firstChild);
  });
  return extraCss;
}

export async function composeWorkspaceImage(
  workspace: HTMLElement,
  glCanvas: HTMLCanvasElement,
  chartBitmap: HTMLCanvasElement,
  options: ImageExportOptions = {},
  /** 叠在画布之上的 DOM 区域（右侧栏 / 覆盖视图），相对 workspace 左上角 */
  domOverlayRects: DomOverlayRect[] = [],
): Promise<ImageExportResult> {
  const doc = workspace.ownerDocument;
  const view = doc.defaultView;
  const wsRect = workspace.getBoundingClientRect();
  const chartRect = glCanvas.getBoundingClientRect();
  const wsW = wsRect.width || workspace.clientWidth;
  const wsH = wsRect.height || workspace.clientHeight;
  const scale = Math.max(1, Math.min(4, Number(options.scale) || 2));
  const out = doc.createElement('canvas');
  out.width = Math.max(1, Math.round(wsW * scale));
  out.height = Math.max(1, Math.round(wsH * scale));
  const ctx = out.getContext('2d');
  const mk = (dataUrl: string): ImageExportResult => ({ dataUrl, width: out.width, height: out.height, canvas: out });
  if (!ctx) return mk('');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (options.background) { ctx.fillStyle = options.background; ctx.fillRect(0, 0, wsW, wsH); }

  const clone = workspace.cloneNode(true) as HTMLElement;
  // 0) Shadow DOM（盘口 / 逐笔明细）不在 cloneNode 里：必须在任何结构改动之前按索引内联，
  //    否则清空浮层后克隆树元素数变化，source / clone 索引会错位。
  const shadowCss = inlineShadowRoots(workspace, clone, doc);
  // 覆盖视图的虚拟列表（大单透视 .bo-list 等）滚动位置是运行时状态，cloneNode 不带；
  // 按选择器配对冻结，否则「区间」模式下命中的红色行会滚出可见窗口而消失。
  for (const sel of SCROLL_FREEZE_SELECTORS) {
    const src = Array.from(workspace.querySelectorAll<HTMLElement>(sel));
    const dst = Array.from(clone.querySelectorAll<HTMLElement>(sel));
    src.forEach((el, i) => { if (dst[i]) freezeScroll(el, dst[i], doc); });
  }
  // 1) canvas：主图留透明占位，其它换成位图 <img>
  const sourceCanvas = Array.from(workspace.querySelectorAll('canvas'));
  const cloneCanvas = Array.from(clone.querySelectorAll('canvas'));
  for (let i = 0; i < sourceCanvas.length; i += 1) {
    const cv = sourceCanvas[i];
    const target = cloneCanvas[i];
    if (!target) continue;
    const style = target.getAttribute('style') || '';
    if (cv === glCanvas) {
      const holder = doc.createElement('div');
      holder.setAttribute('style', style);
      holder.style.background = 'transparent';
      target.replaceWith(holder);
    } else {
      // 覆盖视图里的 <stock-chart>（历史分时 mini）也用自身的浮层合成位图，
      // 否则只有 WebGL 几何、坐标刻度等 DOM 浮层文字会在第 2 步被清空后丢失。
      let url = cv.toDataURL('image/png');
      const mini = cv.closest('stock-chart') as
        (HTMLElement & { exportImageResult?: (o?: ImageExportOptions) => Promise<ImageExportResult> }) | null;
      if (mini && typeof mini.exportImageResult === 'function') {
        try {
          const res = await mini.exportImageResult({ ...options, scope: 'chart' });
          if (res.dataUrl) url = res.dataUrl;
        } catch { /* 合成失败时退回原始位图 */ }
      }
      const img = doc.createElement('img');
      img.setAttribute('src', url);
      img.setAttribute('style', `${style};object-fit:fill`);
      target.replaceWith(img);
    }
  }
  // 2) 浮层文字已包含在图形位图中，清空克隆里的浮层避免重复绘制
  clone.querySelectorAll(`[data-role="${CHART_OVERLAY_ROLE}"], [data-role="${CHART_HOVER_ROLE}"]`)
    .forEach((el) => { el.innerHTML = ''; });
  // 3) select → 同尺寸文本 span
  const sourceSelects = Array.from(workspace.querySelectorAll('select'));
  const cloneSelects = Array.from(clone.querySelectorAll('select'));
  cloneSelects.forEach((sel, i) => {
    const orig = sourceSelects[i];
    const cs = orig && view ? view.getComputedStyle(orig) : null;
    const span = doc.createElement('span');
    span.textContent = orig?.selectedOptions?.[0]?.textContent?.trim() || sel.getAttribute('value') || '';
    span.setAttribute('style', [
      'display:inline-flex', 'align-items:center', 'box-sizing:border-box',
      `width:${cs?.width || 'auto'}`, `height:${cs?.height || 'auto'}`,
      `font:${cs?.fontStyle || 'normal'} ${cs?.fontWeight || '500'} ${cs?.fontSize || '11px'} ${cs?.fontFamily || 'system-ui'}`,
      `color:${cs?.color || 'inherit'}`, `background:${cs?.backgroundColor || 'transparent'}`,
      // 工具栏 / 副图的下拉箭头是 CSS 渐变背景图，computed 值需一并复制到文本 span
      `background-image:${cs?.backgroundImage || 'none'}`,
      `background-position:${cs?.backgroundPosition || '0 0'}`,
      `background-size:${cs?.backgroundSize || 'auto'}`,
      `background-repeat:${cs?.backgroundRepeat || 'repeat'}`,
      `border:${cs?.border || 'none'}`, `padding:${cs?.padding || '0'}`,
    ].join(';'));
    sel.replaceWith(span);
  });

  const css = (Array.from(doc.querySelectorAll('style'))
    .map((st) => st.textContent || '').join('\n') + '\n' + shadowCss)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const xhtml = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${out.width}" height="${out.height}" viewBox="0 0 ${wsW} ${wsH}">`
    + `<foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" `
    + `style="width:${wsW}px;height:${wsH}px;overflow:hidden;box-sizing:border-box">`
    + `<style>${css}</style>${xhtml}</div></foreignObject></svg>`;
  // 必须用 data URL 而非 blob URL：Chrome 会把「blob: 加载的含 foreignObject 的 SVG」
  // 视为不可信来源，drawImage 后 canvas 被 taint，toDataURL 抛 SecurityError。
  const svgData = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try {
    const img = new Image();
    img.src = svgData;
    await img.decode();
    // 先渲染到独立图层：图形位图会覆盖整个 chart 区域，之后需要把叠在画布上方的
    // DOM（右侧栏盘口 / 筹码统计 / 覆盖视图）按原坐标贴回，避免被图形位图盖掉。
    const domLayer = doc.createElement('canvas');
    domLayer.width = out.width; domLayer.height = out.height;
    const dctx = domLayer.getContext('2d');
    if (!dctx) return mk('');
    dctx.drawImage(img, 0, 0, domLayer.width, domLayer.height);
    ctx.drawImage(domLayer, 0, 0, wsW, wsH);
    // 覆盖层副本：把接近中性浅色的背景像素 alpha 置 0。选区 / 画线层覆盖整个图表区，
    // 若整块不透明贴回会盖掉图形曲线；透明化后只让文字、彩色线条与边框叠回图形上。
    // 暗色主题：中性深色也要透明化，否则整块贴回会盖掉 WebGL 图形；
    // 浅色主题下同样的深色是黑色文字，必须保留，故按 --sw-bg 判定主题。
    const themeBg = view?.getComputedStyle(workspace).getPropertyValue('--sw-bg')?.trim() || '';
    const hex = /^#([0-9a-f]{6})$/i.exec(themeBg);
    const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(themeBg);
    const bgRgb = hex
      ? [parseInt(hex[1].slice(0, 2), 16), parseInt(hex[1].slice(2, 4), 16), parseInt(hex[1].slice(4, 6), 16)]
      : rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
    const isDark = !!bgRgb && (bgRgb[0] + bgRgb[1] + bgRgb[2]) / 3 < 110;
    const overlayLayer = doc.createElement('canvas');
    overlayLayer.width = out.width; overlayLayer.height = out.height;
    const octx = overlayLayer.getContext('2d', { willReadFrequently: true });
    if (octx) {
      octx.drawImage(domLayer, 0, 0);
      const id = octx.getImageData(0, 0, overlayLayer.width, overlayLayer.height);
      const d = id.data;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]);
        const mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const chroma = mx - mn;
        if (d[i + 3] === 0) continue;
        const neutralDark = isDark && mx <= 80 && chroma <= 24;
        if ((mn >= 232 && chroma <= 5) || neutralDark) {
          d[i + 3] = 0;                                   // 中性浅色（或暗色主题深色）背景：完全透明
        } else if (mn >= 218 && chroma > 5 && chroma <= 40) {
          d[i + 3] = Math.round(d[i + 3] * 0.4);          // 淡红等选区底色：半透明叠回，曲线仍可见
        }
        // 其余（深色文字、红色边框 / 手柄、蓝色画线、彩色数值）保持不透明
      }
      octx.putImageData(id, 0, 0);
    }
    // 4) 图形位图按实际坐标贴回（含 WebGL 画面与浮层文字）
    ctx.drawImage(chartBitmap, chartRect.left - wsRect.left, chartRect.top - wsRect.top,
      chartRect.width, chartRect.height);
    // 5) 复原画布上方的 DOM 区域（源 / 目标都按 scale 换算）
    for (const r of domOverlayRects) {
      const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y);
      const x1 = Math.min(wsW, r.x + r.w), y1 = Math.min(wsH, r.y + r.h);
      if (!(x1 > x0 && y1 > y0)) continue;   // 钳制到画布内，避免源矩形越界
      const src = r.transparentBg && overlayLayer.width ? overlayLayer : domLayer;
      ctx.drawImage(src,
        Math.round(x0 * scale), Math.round(y0 * scale),
        Math.round((x1 - x0) * scale), Math.round((y1 - y0) * scale),
        x0, y0, x1 - x0, y1 - y0);
    }
  } catch {
    return mk('');   // foreignObject 不可用时由 workspace 层降级为图形导出
  }
  const format = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const quality = options.format === 'jpeg' ? (options.quality ?? 0.92) : undefined;
  return mk(out.toDataURL(format, quality));
}
