import { $, h } from './dom.js';

/** @param {{kind?: 'good'|'info'|'warn', action?: {label: string, run: () => void}, ms?: number}} options */
export function toast(message, { kind = 'good', action, ms = action ? 7000 : 3200 } = {}) {
  const host = $('toasts');
  // Re-entering the top layer keeps toasts above an open dialog.
  if (host.matches(':popover-open')) host.hidePopover();
  host.showPopover?.();

  let timer;
  const dismiss = () => {
    clearTimeout(timer);
    el.classList.add('leaving');
    setTimeout(() => { el.remove(); if (!host.childElementCount && host.matches(':popover-open')) host.hidePopover(); }, 180);
  };
  const start = () => { timer = setTimeout(dismiss, ms); };
  const el = h('div.toast', { class: `toast-${kind}`, onmouseenter: () => clearTimeout(timer), onmouseleave: start },
    h('span', null, message),
    action && h('button.toast-action', { type: 'button', onclick: () => { action.run(); dismiss(); } }, action.label),
    h('button.toast-close', { type: 'button', 'aria-label': 'Dismiss', onclick: dismiss }, '×'));
  while (host.childElementCount >= 2) host.firstElementChild.remove();
  host.append(el);
  start();
}

