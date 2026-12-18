const SVG_DOWNLOAD = `
<svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16" fill="currentColor">
  <path d="M12 17.59 6.7 12.3l1.4-1.42 2.9 2.9V3h2v10.78l2.9-2.9 1.4 1.42L12 17.59zM4 20h16v-2H4v2z"></path>
</svg>
`.trim();

const SVG_SPINNER = `
<svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16" fill="currentColor">
  <path d="M12 4V2a10 10 0 0 1 10 10h-2a8 8 0 0 0-8-8z"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.9s" repeatCount="indefinite"/></path>
</svg>
`.trim();

const SVG_CHECK = `
<svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16" fill="currentColor">
  <path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"></path>
</svg>
`.trim();

export type ButtonState = 'idle' | 'loading' | 'ok' | 'error';

export interface ButtonLabels {
  idle: string;
  loading: string;
  ok: string;
  error: string;
}

const labelsByButton = new WeakMap<HTMLButtonElement, ButtonLabels>();

export function createDownloadButton(tooltip: string, labels: ButtonLabels, compact = false): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = compact ? 'rdt-btn rdt-btn--compact' : 'rdt-btn';
  btn.setAttribute('aria-label', tooltip);
  btn.title = tooltip;
  labelsByButton.set(btn, labels);
  setButtonState(btn, 'idle');
  return btn;
}

function render(btn: HTMLButtonElement, icon: string, text: string): void {
  btn.innerHTML = icon;
  if (btn.classList.contains('rdt-btn--compact')) return;
  const label = document.createElement('span');
  label.className = 'rdt-btn-label';
  label.textContent = text;
  btn.appendChild(label);
}

export function setButtonState(btn: HTMLButtonElement, state: ButtonState): void {
  const labels = labelsByButton.get(btn) ?? { idle: '', loading: '', ok: '', error: '' };
  btn.title = btn.getAttribute('aria-label') ?? '';
  btn.classList.remove('rdt-btn--loading', 'rdt-btn--ok', 'rdt-btn--error');
  btn.setAttribute('aria-busy', String(state === 'loading'));
  if (state === 'loading') {
    btn.classList.add('rdt-btn--loading');
    render(btn, SVG_SPINNER, labels.loading);
    return;
  }
  if (state === 'ok') {
    btn.classList.add('rdt-btn--ok');
    render(btn, SVG_CHECK, labels.ok);
    return;
  }
  if (state === 'error') {
    btn.classList.add('rdt-btn--error');
    render(btn, SVG_DOWNLOAD, labels.error);
    return;
  }
  render(btn, SVG_DOWNLOAD, labels.idle);
}

// Videos are combined in memory before the file is saved, so show how far
// along they are instead of an indefinite spinner.
export function setButtonProgress(btn: HTMLButtonElement, fraction: number): void {
  if (!btn.classList.contains('rdt-btn--loading')) return;
  const percent = `${Math.min(99, Math.max(0, Math.floor(fraction * 100)))}%`;
  let label = btn.querySelector<HTMLSpanElement>('.rdt-btn-progress');
  if (!label) {
    label = document.createElement('span');
    label.className = 'rdt-btn-progress';
    btn.appendChild(label);
  }
  label.textContent = percent;
  btn.title = percent;
}

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastHandle {
  update(message: string, kind?: ToastKind): void;
  dismiss(): void;
}

function toastHost(): HTMLElement {
  let host = document.querySelector<HTMLElement>('.rdt-toasts');
  if (!host) {
    host = document.createElement('div');
    host.className = 'rdt-toasts';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  return host;
}

/**
 * Non-blocking message in the corner of the page, replacing alert().
 * A duration of 0 keeps it until dismissed (used for bulk progress).
 */
export function showToast(
  message: string,
  kind: ToastKind = 'info',
  durationMs = kind === 'error' ? 8000 : 3500,
): ToastHandle {
  const toast = document.createElement('div');
  toast.className = `rdt-toast rdt-toast--${kind}`;

  const text = document.createElement('div');
  text.className = 'rdt-toast-text';
  text.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'rdt-toast-close';
  close.setAttribute('aria-label', 'Close');
  close.textContent = '×';

  toast.append(text, close);
  toastHost().appendChild(toast);

  let timer = 0;
  let duration = durationMs;
  const dismiss = () => {
    window.clearTimeout(timer);
    toast.classList.add('rdt-toast--leaving');
    window.setTimeout(() => toast.remove(), 200);
  };
  const schedule = (ms: number) => {
    window.clearTimeout(timer);
    if (ms > 0) timer = window.setTimeout(dismiss, ms);
  };
  close.addEventListener('click', dismiss);
  // Keep it while the pointer is over it, so long error lists can be read.
  toast.addEventListener('mouseenter', () => window.clearTimeout(timer));
  toast.addEventListener('mouseleave', () => duration > 0 && schedule(2000));
  schedule(duration);

  return {
    update(next, nextKind) {
      text.textContent = next;
      if (nextKind) {
        toast.className = `rdt-toast rdt-toast--${nextKind}`;
        duration = nextKind === 'error' ? 8000 : 3500;
        schedule(duration);
      }
    },
    dismiss,
  };
}

export interface MenuEntry {
  label: string;
  thumbnailUrl?: string;
  onSelect: () => void;
}

let openMenu: { element: HTMLElement; close: () => void } | null = null;

/** Small popover under `anchor` listing the given entries. */
export function showMenu(anchor: HTMLElement, entries: MenuEntry[]): void {
  openMenu?.close();

  const menu = document.createElement('div');
  menu.className = 'rdt-menu';
  menu.setAttribute('role', 'menu');

  for (const entry of entries) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'rdt-menu-item';
    item.setAttribute('role', 'menuitem');
    if (entry.thumbnailUrl) {
      const thumb = document.createElement('img');
      thumb.className = 'rdt-menu-thumb';
      thumb.src = entry.thumbnailUrl;
      thumb.alt = '';
      thumb.referrerPolicy = 'no-referrer';
      item.appendChild(thumb);
    }
    const label = document.createElement('span');
    label.textContent = entry.label;
    item.appendChild(label);
    item.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      close();
      entry.onSelect();
    });
    menu.appendChild(item);
  }

  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const top = rect.bottom + 4 + menuRect.height > window.innerHeight ? rect.top - menuRect.height - 4 : rect.bottom + 4;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - menuRect.width - 8);
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, left)}px`;
  menu.querySelector<HTMLButtonElement>('.rdt-menu-item')?.focus();

  const onPointer = (event: Event) => {
    if (!menu.contains(event.target as Node)) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      close();
      anchor.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('.rdt-menu-item'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    items[(next + items.length) % items.length]?.focus();
  };
  function close() {
    menu.remove();
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    if (openMenu?.element === menu) openMenu = null;
  }
  // Scrolling inside the menu itself must not close it.
  const onScroll = (event: Event) => {
    if (!menu.contains(event.target as Node)) close();
  };
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  openMenu = { element: menu, close };
}
