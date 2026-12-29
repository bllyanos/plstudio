import { CHOICE_FIELDS, DEFAULT_CONFIG, STEPS, cleanCommand, cleanExt, cleanName, normalizeConfig } from './core/schema.js';
import { SAMPLES, samplesFor } from './core/programs.js';
import { compile, generateCode } from './core/engine.js';

/**
 * All application state. Views subscribe and re-read what they need; `changed`
 * names the parts that differ: config, load, code, step, sample, tab, pane, saved.
 */
const state = {
  config: normalizeConfig(DEFAULT_CONFIG),
  code: {}, // samples the user has edited, by sample id
  step: 0,
  sample: 'user',
  tab: 'code',
  pane: 'wizard',
  languageId: null,
  savedKey: null,
};
export const VIEWS = ['code', 'project', 'lexer', 'grammar', 'score'];
const listeners = new Set();

/** Settings a saved design did not have yet. They count as new until their step was open once. */
let fresh = new Set();
export const isNew = (key) => fresh.has(key);
export const newSettings = () => [...fresh];
const missingIn = (config, before = []) => new Set(config && Object.keys(config).length ? CHOICE_FIELDS.map((f) => f.key).filter((key) => before.includes(key) || !(key in config)) : []);
const past = [];

export const getState = () => state;
export const subscribe = (fn) => { listeners.add(fn); };
const emit = (...changed) => { const set = new Set(changed); for (const fn of listeners) fn(state, set); };

const designKey = () => JSON.stringify([state.config, state.code]);
export const isSaved = () => state.savedKey === designKey();
const snapshot = () => ({ config: state.config, code: state.code, languageId: state.languageId, savedKey: state.savedKey });

let typing = null;
/** Records an undo point. Keystrokes in one field share a single point. */
function remember(field = null) {
  if (field && field === typing) return;
  typing = field;
  past.push(snapshot());
  if (past.length > 100) past.shift();
}

/** Edited samples, without any this version does not have. */
const knownCode = (code) => Object.fromEntries(SAMPLES.filter((s) => typeof code?.[s.id] === 'string').map((s) => [s.id, code[s.id]]));

/** Drops edits whose generated source changed: they were written in the old syntax. */
function rebaseEdits(next) {
  const kept = {}, dropped = [];
  for (const [id, text] of Object.entries(state.code)) {
    if (generateCode(id, state.config) === generateCode(id, next)) kept[id] = text;
    else dropped.push(SAMPLES.find((s) => s.id === id).label);
  }
  return { kept, dropped };
}

/** Some samples only exist in some designs. Moves to one that does, and says whether it had to. */
function keepSample() {
  if (samplesFor(state.config).some((s) => s.id === state.sample)) return [];
  state.sample = 'async';
  return ['sample'];
}

/** @returns {string[]} labels of samples whose edits were replaced */
export function setOption(key, value) {
  if (state.config[key] === value) return [];
  remember();
  const next = { ...state.config, [key]: value };
  const { kept, dropped } = rebaseEdits(next);
  Object.assign(state, { config: next, code: kept });
  emit('config', ...(dropped.length ? ['code'] : []), ...keepSample());
  return dropped;
}

/** An empty one goes back to the color that follows from the design. */
export function setColor(color) {
  if ((state.config.color ?? '') === color) return;
  remember('color');
  state.config = normalizeConfig({ ...state.config, color });
  emit('config');
}

/** Without a command of its own, it follows from the name. */
export function setCommand(raw) {
  const command = cleanCommand(raw);
  if ((state.config.command ?? '') === command) return;
  remember('command');
  state.config = normalizeConfig({ ...state.config, command });
  emit('config');
}

export function setIdentity(key, raw) {
  const value = key === 'name' ? cleanName(raw) || 'Untitled' : cleanExt(raw) || 'src';
  if (state.config[key] === value) return;
  remember(key);
  state.config = { ...state.config, [key]: value };
  emit('config');
}

/** Replaces the whole design: preset, randomize, library or import. */
export function loadDesign(config, { code = {}, languageId = null, saved = false } = {}) {
  remember();
  fresh = missingIn(config);
  Object.assign(state, { config: normalizeConfig(config), code: knownCode(code), languageId });
  state.savedKey = saved ? designKey() : null;
  emit('config', 'load', 'code', 'saved', ...keepSample());
}

export function undo() {
  const last = past.pop();
  if (!last) return false;
  typing = null;
  Object.assign(state, last);
  emit('config', 'load', 'code', 'saved', ...keepSample());
  return true;
}

export function markSaved(languageId, config, code) {
  state.languageId = languageId;
  state.savedKey = JSON.stringify([config, code]);
  emit('saved');
}

export function forgetLanguage(id) {
  if (state.languageId !== id) return;
  state.languageId = null;
  state.savedKey = null;
  emit('saved');
}

/** Opens a step, along with the sample that shows what it decides. */
export function setStep(step) {
  if (step !== state.step) STEPS[state.step].fields.forEach((f) => fresh.delete(f.key));
  state.step = Math.min(STEPS.length - 1, Math.max(0, step));
  const { sample } = STEPS[state.step];
  const other = sample && sample !== state.sample && samplesFor(state.config).some((s) => s.id === sample);
  if (other) state.sample = sample;
  emit('step', ...(other ? ['sample'] : []));
}
export const setSample = (sample) => { state.sample = sample; emit('sample'); };
export const setTab = (tab) => { state.tab = tab; emit('tab'); };
export const setPane = (pane) => { if (state.pane === pane) return; state.pane = pane; emit('pane'); };

// ---- source code ----------------------------------------------------------
export const isEdited = (id = state.sample) => Object.hasOwn(state.code, id);
export const codeOf = (id = state.sample) => state.code[id] ?? generateCode(id, state.config);

export function editCode(text) {
  remember(`code:${state.sample}`);
  const code = { ...state.code };
  if (text === generateCode(state.sample, state.config)) delete code[state.sample];
  else code[state.sample] = text;
  state.code = code;
  emit('code');
}

export function resetCode() {
  remember();
  const code = { ...state.code };
  delete code[state.sample];
  state.code = code;
  emit('code');
}

const builds = new Map();
/** A sample, compiled. Cached so every panel shares one result. */
export function buildOf(id = state.sample) {
  const source = codeOf(id);
  const key = JSON.stringify([state.config, source]);
  if (builds.get(id)?.key !== key) builds.set(id, { key, build: { source, ...compile(source, state.config) } });
  return builds.get(id).build;
}

// ---- persistence ----------------------------------------------------------
/** Everything a visitor chose. Steps go by name, as their numbers change when one is added. */
export const workspaceState = () => ({
  config: state.config, code: state.code, step: STEPS[state.step].id, sample: state.sample, tab: state.tab, pane: state.pane, languageId: state.languageId,
});

/** @param library saved designs, or null when they could not be read */
export function restore(saved, library) {
  fresh = missingIn(saved.config, saved.fresh);
  const step = typeof saved.step === 'number' ? saved.step : STEPS.findIndex((s) => s.id === saved.step);
  Object.assign(state, {
    config: normalizeConfig(saved.config), code: knownCode(saved.code), step: Math.min(STEPS.length - 1, Math.max(0, step)),
    sample: SAMPLES.some((s) => s.id === saved.sample) ? saved.sample : 'user', tab: VIEWS.includes(saved.tab) ? saved.tab : 'code', pane: saved.pane === 'simulator' ? 'simulator' : 'wizard',
  });
  keepSample();
  const entry = library?.find((l) => l.id === saved.languageId);
  state.languageId = library ? entry?.id ?? null : saved.languageId ?? null;
  state.savedKey = entry ? JSON.stringify([normalizeConfig(entry.config), knownCode(entry.code)]) : null;
}
