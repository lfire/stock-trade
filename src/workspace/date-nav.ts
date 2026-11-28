/**
 * 共享日期控件：icon 前后切换 + 日期触发器 + 自绘月历（只有可选日期可点，其余置灰）。
 * 历史分时与大单透视共用同一套 DOM 结构与 CSS（dateNav 段），各自提供数据源与回调。
 * 只依赖 DOM 标准 API，不读组件状态；事件绑定在调用方传入的 AbortSignal 上，随视图一起解绑。
 */

export interface DateNavSource {
  /** 可选日期（YYYY-MM-DD，升序） */
  dates(): string[];
  /** 当前日期（无选中时返回空串） */
  current(): string;
  /** 选中日期 */
  pick(date: string): void;
  /** DOM id 前缀：'hist' → #hist-date-prev / #hist-date-trigger / #hist-date-label / #hist-date-panel / #hist-date-next */
  idPrefix: string;
}

export interface DateNav {
  el: HTMLElement;
  /** 同步显示值、前后按钮边界与（打开中的）月历 */
  sync(): void;
}

export const CAL_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M2 6h12"/></svg>';
export const LEFT_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 2.5 5.5 8l4.5 5.5"/></svg>';
export const RIGHT_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5 10.5 8 6 13.5"/></svg>';

/** 自绘月历：只有 dates 中存在的日期可点，其余一律置灰禁用 */
export function renderHistDatePanel(panel: HTMLElement, dates: readonly string[], cur: string): void {
  const ym = panel.dataset.ym || (cur ? cur.slice(0, 7) : new Date().toISOString().slice(0, 7));
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return;
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 周一为首列
  const days = new Date(y, m, 0).getDate();
  const iso = (d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const cells: string[] = [];
  for (let i = 0; i < lead; i += 1) cells.push('<span class="hist-cal-cell empty"></span>');
  for (let d = 1; d <= days; d += 1) {
    const v = iso(d);
    cells.push(dates.includes(v)
      ? `<button type="button" class="hist-cal-cell${v === cur ? ' sel' : ''}" data-date="${v}">${d}</button>`
      : `<span class="hist-cal-cell disabled" aria-disabled="true">${d}</span>`);
  }
  panel.innerHTML = [
    '<div class="hist-cal-head">',
    `<button type="button" class="hist-cal-icon" data-month-step="-1" aria-label="上个月">${LEFT_ICON}</button>`,
    `<span class="hist-cal-title">${y} 年 ${m} 月</span>`,
    `<button type="button" class="hist-cal-icon" data-month-step="1" aria-label="下个月">${RIGHT_ICON}</button>`,
    '</div>',
    '<div class="hist-cal-week"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>',
    `<div class="hist-cal-grid">${cells.join('')}</div>`,
  ].join('');
}

/** 创建日期控件；返回根元素与同步函数 */
export function createDateNav(doc: Document, src: DateNavSource, signal?: AbortSignal): DateNav {
  const p = src.idPrefix;
  const nav = doc.createElement('div');
  nav.className = 'hist-date-nav';
  const goDate = (delta: number) => () => {
    const dates = src.dates();
    const next = dates[dates.indexOf(src.current()) + delta];
    if (next) src.pick(next);
  };
  const iconBtn = (id: string, svg: string, label: string): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.id = id;
    b.className = 'hist-date-icon';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.innerHTML = svg;
    return b;
  };
  const prevBtn = iconBtn(`${p}-date-prev`, LEFT_ICON, '上一交易日');
  prevBtn.addEventListener('click', goDate(-1), { signal });
  const nextBtn = iconBtn(`${p}-date-next`, RIGHT_ICON, '下一交易日');
  nextBtn.addEventListener('click', goDate(1), { signal });
  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.id = `${p}-date-trigger`;
  trigger.className = 'hist-date-trigger';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.innerHTML = `${CAL_ICON}<span id="${p}-date-label"></span>`;
  const label = trigger.querySelector('span') as HTMLElement;
  const datePanel = doc.createElement('div');
  datePanel.id = `${p}-date-panel`;
  datePanel.className = 'hist-date-panel';
  datePanel.hidden = true;
  datePanel.setAttribute('role', 'dialog');
  const setOpen = (open: boolean): void => {
    datePanel.hidden = !open;
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      const cur = src.current();
      datePanel.dataset.ym = cur ? cur.slice(0, 7) : new Date().toISOString().slice(0, 7);
      renderHistDatePanel(datePanel, src.dates(), cur);
    }
  };
  trigger.addEventListener('click', () => setOpen(datePanel.hidden), { signal });
  datePanel.addEventListener('click', (e: Event) => {
    const t = e.target as HTMLElement;
    const day = t.closest<HTMLElement>('[data-date]');
    if (day?.dataset.date) {
      src.pick(day.dataset.date);
      setOpen(false);
      return;
    }
    const step = t.closest<HTMLElement>('[data-month-step]');
    if (step?.dataset.monthStep) {
      const [y, m] = (datePanel.dataset.ym || '').split('-').map(Number);
      const d = new Date(y, m - 1 + Number(step.dataset.monthStep), 1);
      datePanel.dataset.ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      renderHistDatePanel(datePanel, src.dates(), src.current());
    }
  }, { signal });
  doc.addEventListener('pointerdown', (e: Event) => {
    if (!datePanel.hidden && !nav.contains(e.target as Node)) setOpen(false);
  }, { signal });
  doc.addEventListener('keydown', (e: Event) => {
    if (!datePanel.hidden && (e as KeyboardEvent).key === 'Escape') setOpen(false);
  }, { signal });
  const group = doc.createElement('div');
  group.className = 'hist-date-group';
  group.append(prevBtn, trigger, nextBtn);
  nav.append(group, datePanel);

  const sync = (): void => {
    const dates = src.dates();
    const cur = src.current();
    label.textContent = cur || '选择日期';
    const i = dates.indexOf(cur);
    prevBtn.disabled = i <= 0;
    nextBtn.disabled = i < 0 || i >= dates.length - 1;
    if (!datePanel.hidden) renderHistDatePanel(datePanel, dates, cur);
  };
  sync();
  return { el: nav, sync };
}
