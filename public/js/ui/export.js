import { $, fill, h, tabKeys } from './dom.js';
import { copyText, downloadText } from './files.js';
import { highlightJson } from './highlight.js';
import { jsonBlueprint, markdownSpec } from '../core/spec.js';
import { getState } from '../store.js';

const slug = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'language';
const FORMATS = {
  md: { label: 'Markdown', type: 'text/markdown', build: markdownSpec, file: (n) => `${n}-spec.md` },
  json: { label: 'JSON', type: 'application/json', build: jsonBlueprint, file: (n) => `${n}-blueprint.json` },
};

export function closeButton(dialog) {
  return h('button.link', { type: 'button', onclick: () => dialog.close() }, 'Close');
}

/** Clicking the backdrop closes the dialog, as long as the press also started there. */
export function lightDismiss(dialog) {
  let pressed = false;
  dialog.addEventListener('pointerdown', (e) => { pressed = e.target === dialog; });
  dialog.addEventListener('click', (e) => { if (pressed && e.target === dialog) dialog.close(); });
}

export function mountExport() {
  const dialog = $('export-dialog');
  const preview = h('pre.preview', { tabIndex: 0, id: 'export-preview', role: 'tabpanel' });
  const file = h('span.file-name');
  let format = 'md', text = '';

  const tabs = Object.entries(FORMATS).map(([id, f]) => h('button', { type: 'button', role: 'tab', 'aria-controls': 'export-preview', dataset: { id }, onclick: () => { format = id; render(); } }, f.label));
  const strip = h('div.tabs', { role: 'tablist', 'aria-label': 'Export format' }, tabs);
  tabKeys(strip);
  const name = () => FORMATS[format].file(slug(getState().config.name));

  function render() {
    const { config, code } = getState();
    text = FORMATS[format].build(config, code);
    for (const t of tabs) { const on = t.dataset.id === format; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
    fill(preview, format === 'json' ? highlightJson(text) : text);
    preview.scrollTop = 0;
    fill(file, name());
  }

  fill(dialog, h('div.modal-body', null,
    h('header.modal-head', null, h('h2#export-title', null, 'Export'), closeButton(dialog)),
    h('div.modal-tabs', null, strip, file),
    preview,
    h('footer.modal-foot', null,
      h('button.button', { type: 'button', onclick: () => copyText(text, 'Copied to clipboard') }, 'Copy to Clipboard'),
      h('button.button.primary', { type: 'button', onclick: () => downloadText(name(), text, FORMATS[format].type) }, 'Download File'))));
  lightDismiss(dialog);
  return () => { render(); dialog.showModal(); };
}
