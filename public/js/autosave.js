import { api } from './api.js';
import { newSettings, restore, subscribe, workspaceState } from './store.js';
import { toast } from './ui/toast.js';

/**
 * Keeps the workspace: every choice, edited sample and open view. The browser holds a
 * copy as well, so nothing is lost while the server is away or cannot store all of it.
 */
const KEY = 'plstudio.workspace';
const RETRY = 5000;
export const OUTDATED = 'The running server is older than this page and does not store every choice. Stop it and run “npm start” again.';
const PROBLEMS = {
  offline: 'The server is not reachable. Your choices stay in this browser and are saved once it is back.',
  outdated: `${OUTDATED} Until then, this browser keeps them.`,
  large: 'Your edited samples are too large to save.',
};

function readCopy() {
  try {
    const copy = JSON.parse(localStorage.getItem(KEY));
    return copy?.config ? copy : null;
  } catch { return null; }
}
function writeCopy(state) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...state, fresh: newSettings() })); } catch { /* storage blocked or full: the database still has it */ }
}

/** Picks up where the last visit ended, from whichever side saw the latest change. False if neither can be read. */
export async function restoreWorkspace() {
  const copy = readCopy();
  try {
    const [saved, library] = await Promise.all([api.loadWorkspace(), api.list()]);
    const latest = copy && !(saved?.savedAt >= copy.savedAt) ? copy : saved;
    if (latest) restore({ ...latest, fresh: copy?.fresh }, library);
    return true;
  } catch {
    if (copy) restore(copy, null);
    return Boolean(copy);
  }
}

export function autosave() {
  const current = () => JSON.stringify(workspaceState());
  // What was restored may have come from the browser alone, so the first save always runs.
  let timer = null, busy = false, problem = null, stored = null;
  const plan = (ms) => { clearTimeout(timer); timer = setTimeout(save, ms); };
  const report = (kind) => {
    if (kind && kind !== problem) toast(PROBLEMS[kind], { kind: 'warn', ms: 10_000 });
    if (!kind && problem === 'offline') toast('The server is back, and everything is saved');
    problem = kind;
  };

  async function save() {
    const text = current();
    if (busy || text === stored) return;
    const state = { ...workspaceState(), savedAt: Date.now() };
    writeCopy(state);
    busy = true;
    try {
      const kept = await api.saveWorkspace(state);
      report(kept?.savedAt === state.savedAt ? null : 'outdated');
      stored = text;
    } catch (e) {
      report(e.status === 413 ? 'large' : 'offline');
      if (e.status !== 413) plan(RETRY);
    }
    busy = false;
    if (current() !== text) plan(0);
  }

  plan(0);
  subscribe(() => plan(500));
  addEventListener('pagehide', () => {
    if (current() === stored) return;
    const state = { ...workspaceState(), savedAt: Date.now() };
    writeCopy(state);
    api.saveWorkspace(state, true).catch(() => { /* the copy is read next time */ });
  });
}

/** True if the library entry holds the whole design that was sent. */
export function holdsAll(entry, { config, code }) {
  return Object.keys(config).every((k) => entry.config[k] === config[k]) && Object.keys(code).every((k) => entry.code[k] === code[k]);
}
