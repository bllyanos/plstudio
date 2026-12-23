import { $, fill, h, tabKeys } from './dom.js';
import { paintStudio, swatch } from './tint.js';
import { toast } from './toast.js';
import { PRESETS, randomConfig } from '../core/presets.js';
import { DNA_KEYS, fieldOf, labelOf } from '../core/schema.js';
import { getState, isSaved, loadDesign, setPane, subscribe, undo } from '../store.js';

export const undoAction = { label: 'Undo', run: undo };

export function applyPreset(preset) {
  loadDesign(preset.config);
  toast(`Loaded ${preset.config.name}`, { action: undoAction });
}

export function randomize() {
  loadDesign(randomConfig(getState().config.name));
  toast(`Rolled a new language: ${getState().config.name}`, { action: undoAction });
}

// ---- theme ----------------------------------------------------------------
function toggleTheme() {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('plstudio.theme', theme); } catch { /* storage blocked: lasts until reload */ }
  renderTheme();
}

const themeButton = h('button.button.quiet.theme-toggle', { type: 'button', onclick: toggleTheme });
function renderTheme() {
  const other = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  themeButton.setAttribute('aria-label', `Switch to ${other} mode`);
  fill(themeButton, other === 'light' ? 'Light mode' : 'Dark mode');
}

// ---- presets --------------------------------------------------------------
function presetMenu() {
  const items = PRESETS.map((p) => h('button.menu-item', { type: 'button', role: 'menuitem', tabIndex: -1, onclick: () => { close(true); applyPreset(p); } },
    swatch(p.config),
    h('span.menu-text', null, h('span.menu-name', null, p.config.name, h('code', null, `.${p.config.ext}`)), h('span.menu-note', null, p.tagline))));
  const menu = h('div.menu', { role: 'menu', 'aria-label': 'Presets', hidden: true }, items);
  const button = h('button.button.quiet', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => (menu.hidden ? open() : close(true)) }, 'Presets');
  const wrap = h('div.menu-wrap', null, button, menu);

  const open = () => {
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    items[0].focus();
  };
  const close = (refocus) => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); if (refocus) button.focus(); };
  wrap.addEventListener('focusout', (e) => { if (!menu.hidden && !wrap.contains(e.relatedTarget)) close(false); });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !wrap.contains(e.target)) close(false); });
  menu.addEventListener('keydown', (e) => {
    const i = items.indexOf(document.activeElement);
    const to = { ArrowDown: (i + 1) % items.length, ArrowUp: (i - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[e.key];
    if (e.key === 'Escape') { e.stopPropagation(); close(true); } else if (to !== undefined) { e.preventDefault(); items[to].focus(); }
  });
  return wrap;
}

// ---- DNA ------------------------------------------------------------------
/** The eight decisions that define the language. Each one leads to its setting. */
function dnaList(jumpTo) {
  const values = new Map(DNA_KEYS.map((key) => [key, h('strong')]));
  const render = () => { for (const [key, el] of values) fill(el, labelOf(key, getState().config)); };
  const rows = [...values].map(([key, value]) => h('li', null, h('button', { type: 'button', dataset: { key }, onclick: () => jumpTo(key) }, h('span', null, fieldOf(key).label), value)));
  return { el: [h('h2#dna-title', null, 'Language DNA'), h('ul', null, rows)], render };
}

export function mountTopbar({ save, openLibrary, openExport, jumpTo }) {
  const action = (label, onclick, title = '') => h('button.button.quiet', { type: 'button', title: title || undefined, onclick }, label);
  fill($('actions'), presetMenu(), action('Randomize', randomize), action('Library', openLibrary), themeButton, action('Save', save, 'Save to library (Ctrl+S)'),
    h('button.button.primary', { type: 'button', onclick: () => openExport() }, 'Export'));
  renderTheme();

  const dna = dnaList(jumpTo);
  fill($('dna'), dna.el);

  const name = h('button.badge-name', { type: 'button', title: 'Rename', onclick: () => jumpTo('name') });
  const ext = h('span.badge-ext'), saveState = h('span.save-state');
  fill($('language-badge'), h('span.swatch', { 'aria-hidden': 'true' }), name, ext, saveState);
  const renderBadge = () => {
    const { config, languageId } = getState();
    fill(name, config.name);
    fill(ext, `.${config.ext}`);
    fill(saveState, isSaved() ? 'Saved' : languageId ? 'Unsaved changes' : 'Draft');
    saveState.title = isSaved() ? 'This version is in your library' : 'Your choices are kept automatically. Save puts this version in your library.';
  };

  const switcher = $('pane-switch');
  const panes = [['wizard', 'Design'], ['simulator', 'Run']];
  const tabs = panes.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-controls': id, dataset: { pane: id }, onclick: () => setPane(id) }, label));
  fill(switcher, tabs);
  tabKeys(switcher);
  const renderPane = () => {
    const { pane } = getState();
    $('workspace').dataset.pane = pane;
    for (const t of tabs) { const on = t.dataset.pane === pane; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
  };

  subscribe((_, changed) => {
    if (changed.has('config') || changed.has('code') || changed.has('saved')) renderBadge();
    if (changed.has('config')) { dna.render(); paintStudio(getState().config); }
    if (changed.has('pane')) { renderPane(); if (switcher.getBoundingClientRect().top <= 0) switcher.scrollIntoView(); }
  });
  dna.render();
  renderBadge();
  renderPane();
  paintStudio(getState().config);
}
