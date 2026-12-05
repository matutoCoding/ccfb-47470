/** 极简 DOM 构建工具与表单控件，避免引入框架。 */

export type Child = Node | string | null | undefined | false;

export interface HProps {
  class?: string | string[];
  id?: string;
  text?: string;
  html?: string;
  title?: string;
  style?: Record<string, string | number> | string;
  attrs?: Record<string, string | number | boolean>;
  dataset?: Record<string, string>;
  on?: Record<string, EventListenerOrEventListenerObject>;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  type?: string;
  accept?: string;
  placeholder?: string;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  rows?: number;
  cols?: number;
  href?: string;
  target?: string;
  download?: string;
  role?: string;
  tabindex?: number;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: HProps | null = null,
  children: Child | Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    if (props.class) {
      const cls = Array.isArray(props.class) ? props.class.join(' ') : props.class;
      if (cls) node.className = cls;
    }
    if (props.id) node.id = props.id;
    if (props.text !== undefined) node.textContent = props.text;
    if (props.html !== undefined) node.innerHTML = props.html;
    if (props.title) node.title = props.title;
    if (props.style) {
      if (typeof props.style === 'string') node.setAttribute('style', props.style);
      else Object.assign(node.style, props.style);
    }
    if (props.attrs) for (const [k, val] of Object.entries(props.attrs)) node.setAttribute(k, String(val));
    if (props.dataset) for (const [k, val] of Object.entries(props.dataset)) node.dataset[k] = val;
    if (props.on) for (const [ev, fn] of Object.entries(props.on)) node.addEventListener(ev, fn);
    if (props.value !== undefined && 'value' in node) (node as HTMLInputElement).value = props.value;
    if (props.checked !== undefined && 'checked' in node) (node as HTMLInputElement).checked = props.checked;
    if (props.disabled) (node as HTMLInputElement).disabled = true;
    const inputish = node as HTMLInputElement;
    if (props.type) inputish.type = props.type;
    if (props.accept) inputish.accept = props.accept;
    if (props.placeholder) inputish.placeholder = props.placeholder;
    if (props.min !== undefined) inputish.min = String(props.min);
    if (props.max !== undefined) inputish.max = String(props.max);
    if (props.step !== undefined) inputish.step = String(props.step);
    if (props.rows !== undefined && 'rows' in node) (node as HTMLTextAreaElement).rows = props.rows;
    if (props.cols !== undefined && 'cols' in node) (node as HTMLTextAreaElement).cols = props.cols;
    if (props.href) (node as HTMLAnchorElement).href = props.href;
    if (props.target) (node as HTMLAnchorElement).target = props.target;
    if (props.download !== undefined) (node as HTMLAnchorElement).download = props.download;
    if (props.role) node.setAttribute('role', props.role);
    if (props.tabindex !== undefined) node.tabIndex = props.tabindex;
  }
  const list = Array.isArray(children) ? children : [children];
  for (const c of list) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

export function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function fmt(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

/** 状态徽章 */
export function badge(status: 'safe' | 'warning' | 'collision' | 'neutral' | 'ok' | 'bad' | 'accent' | 'warn', text?: string): HTMLElement {
  const map = {
    safe: ['badge badge-safe', text ?? '安全'],
    ok: ['badge badge-safe', text ?? '通过'],
    warning: ['badge badge-warn', text ?? '接近警告'],
    warn: ['badge badge-warn', text ?? '接近警告'],
    collision: ['badge badge-bad', text ?? '接触'],
    bad: ['badge badge-bad', text ?? '不合格'],
    accent: ['badge badge-accent', text ?? '信息'],
    neutral: ['badge badge-neutral', text ?? '—'],
  } as const;
  const [cls, t] = map[status];
  return h('span', { class: cls, text: t });
}

/** 数字输入字段：commit 在 change/回车时触发，返回输入元素以便外部取值 */
export function numberField(opts: {
  label?: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  digits?: number;
  onCommit: (v: number) => void;
  onInput?: (v: number) => void;
  width?: string;
}): HTMLElement {
  const input = h('input', {
    type: 'number',
    class: 'input input-num',
    value: Number.isFinite(opts.value) ? opts.value.toFixed(opts.digits ?? 3).replace(/\.?0+$/, (m) => (m.includes('.') ? '' : m)) : '0',
    step: opts.step ?? 0.01,
    min: opts.min,
    max: opts.max,
    style: { width: opts.width ?? '96px' },
    on: {
      change: () => {
        const v = parseFloat(input.value);
        if (Number.isFinite(v)) opts.onCommit(v);
        else input.value = String(opts.value);
      },
      keydown: ((e: KeyboardEvent) => {
        if (e.key === 'Enter') input.blur();
      }) as EventListener,
      input: () => {
        if (opts.onInput) {
          const v = parseFloat(input.value);
          if (Number.isFinite(v)) opts.onInput(v);
        }
      },
    },
  }) as HTMLInputElement;
  const wrap = h('label', { class: 'field' }, [
    opts.label ? h('span', { class: 'field-label', text: opts.label }) : null,
    h('span', { class: 'field-control' }, [
      input,
      opts.unit ? h('span', { class: 'field-unit', text: opts.unit }) : null,
    ]),
  ]);
  return wrap;
}

export function textField(opts: {
  label?: string;
  value: string;
  placeholder?: string;
  onCommit: (v: string) => void;
}): HTMLElement {
  const input = h('input', {
    type: 'text', class: 'input', value: opts.value, placeholder: opts.placeholder,
    on: {
      change: () => opts.onCommit(input.value),
      keydown: ((e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }) as EventListener,
    },
  }) as HTMLInputElement;
  return h('label', { class: 'field' }, [
    opts.label ? h('span', { class: 'field-label', text: opts.label }) : null,
    input,
  ]);
}

export function selectField<T extends string>(opts: {
  label?: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onCommit: (v: T) => void;
}): HTMLElement {
  const sel = h('select', {
    class: 'input',
    on: { change: () => opts.onCommit(sel.value as T) },
  }, opts.options.map((o) => h('option', { value: o.value, text: o.label })));
  sel.value = opts.value;
  return h('label', { class: 'field' }, [
    opts.label ? h('span', { class: 'field-label', text: opts.label }) : null,
    sel,
  ]);
}

export function card(title: string | HTMLElement, body: Child | Child[], opts: { class?: string; actions?: Child[]; collapsible?: boolean } = {}): HTMLElement {
  const head = h('div', { class: 'card-head' }, [
    h('h3', { class: 'card-title', ...(typeof title === 'string' ? { text: title } : {}) }),
    typeof title === 'object' ? title : null,
    opts.actions ? h('div', { class: 'card-actions' }, opts.actions) : null,
  ]);
  const bodyNode = h('div', { class: 'card-body' }, Array.isArray(body) ? body : [body]);
  const c = h('section', { class: `card ${opts.class ?? ''}` }, [head, bodyNode]);
  if (opts.collapsible) {
    head.style.cursor = 'pointer';
    head.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button,a,input,select')) return;
      c.classList.toggle('collapsed');
    });
  }
  return c;
}

export interface Column<T> {
  key?: string;
  title: string;
  width?: string;
  align?: 'left' | 'right' | 'center';
  render?: (row: T, index: number) => Child;
}

export function dataTable<T>(columns: Array<Column<T>>, rows: T[], rowKey?: (r: T, i: number) => string): HTMLElement {
  const thead = h('thead', {}, [h('tr', {}, columns.map((c) =>
    h('th', { style: { width: c.width ?? '', textAlign: c.align ?? 'left' }, text: c.title })))]);
  const tbody = h('tbody', {}, rows.map((r, i) =>
    h('tr', { dataset: rowKey ? { row: rowKey(r, i) } : undefined },
      columns.map((c) => {
        const content = c.render ? c.render(r, i) : (c.key ? String((r as Record<string, unknown>)[c.key] ?? '') : '');
        return h('td', { style: { textAlign: c.align ?? 'left' } }, Array.isArray(content) ? content : [content as Child]);
      }))));
  return h('div', { class: 'table-wrap' }, [h('table', { class: 'data-table' }, [thead, tbody])]);
}

export function button(label: string, onClick: () => void, opts: { kind?: 'primary' | 'ghost' | 'danger' | 'sm' | 'ok'; disabled?: boolean; title?: string; icon?: string } = {}): HTMLButtonElement {
  return h('button', {
    class: `btn btn-${opts.kind ?? 'ghost'}${opts.kind === 'sm' ? ' btn-sm' : ''}`,
    text: (opts.icon ? `${opts.icon} ` : '') + label,
    disabled: opts.disabled,
    title: opts.title,
    on: { click: (e) => { e.preventDefault(); onClick(); } },
  }) as HTMLButtonElement;
}

/** 模态对话框（轻量） */
export function modal(title: string, content: HTMLElement, actions: HTMLElement[] = []): { close: () => void; root: HTMLElement } {
  const overlay = h('div', { class: 'modal-overlay' });
  const closeBtn = button('✕', close, { kind: 'sm', title: '关闭' });
  closeBtn.classList.add('modal-close');
  const dialog = h('div', { class: 'modal', role: 'dialog', attrs: { 'aria-modal': 'true' } }, [
    h('div', { class: 'modal-head' }, [h('h3', { text: title }), closeBtn]),
    h('div', { class: 'modal-body' }, [content]),
    actions.length ? h('div', { class: 'modal-foot' }, actions) : null,
  ]);
  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.appendChild(overlay);
  function close() { overlay.remove(); }
  return { close, root: overlay };
}
