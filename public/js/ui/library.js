import { $, fill, h } from './dom.js';
import { swatch } from './tint.js';
import { closeButton, lightDismiss } from './export.js';
import { toast } from './toast.js';
import { undoAction } from './topbar.js';
import { api } from '../api.js';
import { OUTDATED, holdsAll } from '../autosave.js';
import { CHOICE_FIELDS, labelOf, normalizeConfig } from '../core/schema.js';
import { SAMPLES } from '../core/programs.js';
import { forgetLanguage, getState, isSaved, loadDesign, markSaved } from '../store.js';

const OFFLINE = 'The database is not reachable. Start the app with “npm start” to save your work.';
const problem = (e) => toast(e.status ? e.message : OFFLINE, { kind: 'warn', ms: 6000 });

function ago(iso) {
  const seconds = (Date.now() - Date.parse(iso)) / 1000;
  if (seconds < 60) return 'just now';
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (seconds >= size) return seconds > 30 * 86400 ? new Date(iso).toLocaleDateString('en', { dateStyle: 'medium' }) : new Intl.RelativeTimeFormat('en').format(-Math.floor(seconds / size), unit);
  }
  return 'just now';
}

/** What a revision changed compared with the one before it. */
function describeChange(revision, previous) {
  if (!previous) return 'First version';
  // Older versions lack settings that were added since.
  const [rev, before] = [revision, previous].map((r) => ({ ...r, config: normalizeConfig(r.config) }));
  const parts = [];
  if (rev.config.name !== before.config.name) parts.push(`Renamed from ${before.config.name}`);
  if (rev.config.ext !== before.config.ext) parts.push(`Extension .${before.config.ext} → .${rev.config.ext}`);
  if (rev.config.command !== before.config.command) parts.push(rev.config.command ? `Command ${rev.config.command}` : 'Command from the name');
  if (rev.config.color !== before.config.color) parts.push(rev.config.color ? `Color ${rev.config.color}` : 'Color from the design');
  for (const f of CHOICE_FIELDS) if (rev.config[f.key] !== before.config[f.key]) parts.push(`${f.label}: ${labelOf(f.key, before.config)} → ${labelOf(f.key, rev.config)}`);
  for (const s of SAMPLES) if (rev.code[s.id] !== before.code[s.id]) parts.push(`${s.label} sample edited`);
  return parts.length > 3 ? `${parts.slice(0, 3).join('; ')}; and ${parts.length - 3} more` : parts.join('; ') || 'No visible change';
}

let saving = false;
/** Saves over the open library entry, or creates one. */
export async function saveCurrent() {
  if (saving) return;
  const { config, code, languageId } = getState();
  if (isSaved()) { toast(`${config.name} is already saved`, { kind: 'info' }); return; }
  saving = true;
  try {
    let entry = null;
    if (languageId) entry = await api.update(languageId, { config, code }).catch((e) => { if (e.status === 404) return null; throw e; });
    entry ??= await api.create({ config, code });
    // What counts as saved is what the database has, not what was sent to it.
    const complete = holdsAll(entry, { config, code });
    markSaved(entry.id, normalizeConfig(entry.config), entry.code);
    if (complete) toast(`Saved ${config.name} to your library`);
    else toast(`${OUTDATED} Then save again.`, { kind: 'warn', ms: 10_000 });
  } catch (e) {
    problem(e);
  } finally {
    saving = false;
  }
}

/** Accepts an exported blueprint or a bare config object. */
async function importFile(file, done) {
  try {
    if (file.size > 1_000_000) throw new Error('That file is too large to be a blueprint.');
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error('That file is not valid JSON.'); }
    const config = data?.config ?? data;
    if (!config || typeof config !== 'object' || !CHOICE_FIELDS.some((f) => typeof config[f.key] === 'string')) throw new Error('No language design found in that file.');
    const code = Object.fromEntries(SAMPLES.filter((s) => typeof data.editedSamples?.[s.id] === 'string').map((s) => [s.id, data.editedSamples[s.id]]));
    loadDesign(config, { code });
    done();
    toast(`Imported ${getState().config.name}`, { action: undoAction });
  } catch (e) {
    toast(e.message, { kind: 'warn' });
  }
}

export function mountLibrary() {
  const dialog = $('library-dialog');
  const body = h('div.library-list');
  const picker = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => { if (picker.files[0]) importFile(picker.files[0], () => dialog.close()); picker.value = ''; } });

  const load = (entry, version = entry, saved = true) => {
    loadDesign(version.config, { code: version.code, languageId: entry.id, saved });
    dialog.close();
    toast(saved ? `Opened ${entry.name}` : `Restored a version from ${ago(version.createdAt)}. Save to keep it.`, { action: undoAction });
  };

  function row(entry) {
    const history = h('ol.revisions', { hidden: true });
    const config = normalizeConfig(entry.config);
    const toggle = h('button.link', { type: 'button', 'aria-expanded': 'false', onclick: async () => {
      if (!history.hidden) { history.hidden = true; toggle.setAttribute('aria-expanded', 'false'); return; }
      try {
        const revisions = await api.revisions(entry.id);
        fill(history, revisions.map((r, i) => h('li', null,
          h('div', null, h('time', { datetime: r.createdAt, title: new Date(r.createdAt).toLocaleString('en') }, ago(r.createdAt)), h('p', null, describeChange(r, revisions[i + 1]))),
          i === 0 ? h('span', null, 'Latest') : h('button.link', { type: 'button', onclick: () => load(entry, r, false) }, 'Restore'))));
        history.hidden = false;
        toggle.setAttribute('aria-expanded', 'true');
      } catch (e) { problem(e); }
    } }, `History (${entry.revisions})`);

    let armed = null;
    const remove = h('button.link.danger', { type: 'button', onclick: async () => {
      if (!armed) {
        fill(remove, 'Delete for good?');
        armed = setTimeout(() => { armed = null; fill(remove, 'Delete'); }, 3000);
        return;
      }
      clearTimeout(armed);
      try { await api.remove(entry.id); forgetLanguage(entry.id); toast(`Deleted ${entry.name}`); await refresh(); } catch (e) { problem(e); }
    } }, 'Delete');

    const duplicate = async () => {
      try { await api.create({ config: { ...config, name: `${config.name.slice(0, 27)} copy` }, code: entry.code }); await refresh(); } catch (e) { problem(e); }
    };

    return h('article.library-item', null,
      swatch(config),
      h('div.library-main', null,
        h('h3', null, entry.name, ' ', h('code', null, `.${entry.ext}`)),
        h('p', null, ['paradigm', 'execution', 'typing', 'memory'].map((k) => labelOf(k, config)).join(', ')),
        h('p', null, h('time', { datetime: entry.updatedAt }, `Saved ${ago(entry.updatedAt)}`), entry.id === getState().languageId && ', open now'),
        h('div.library-actions', null, h('button.link', { type: 'button', onclick: () => load(entry) }, 'Open'), h('button.link', { type: 'button', onclick: duplicate }, 'Duplicate'), toggle, remove)),
      history);
  }

  async function refresh() {
    try {
      const entries = await api.list();
      fill(body, entries.length ? entries.map(row) : h('p.empty', null, 'Nothing saved yet. Save the current design and it shows up here.'));
    } catch (e) {
      fill(body, h('p.empty', null, e.status ? e.message : OFFLINE));
    }
  }

  fill(dialog, h('div.modal-body', null,
    h('header.modal-head', null, h('h2#library-title', null, 'Your languages'), closeButton(dialog)),
    body,
    h('footer.modal-foot', null, picker,
      h('button.button', { type: 'button', onclick: () => picker.click() }, 'Import JSON'),
      h('button.button.primary', { type: 'button', onclick: async () => { await saveCurrent(); await refresh(); } }, 'Save current design'))));
  lightDismiss(dialog);
  return () => { fill(body, h('p.empty', null, 'Loading...')); dialog.showModal(); refresh(); };
}
