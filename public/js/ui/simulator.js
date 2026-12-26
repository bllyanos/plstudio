import { $, fill, h, tabKeys } from './dom.js';
import { copyText } from './files.js';
import { toast } from './toast.js';
import { undoAction } from './topbar.js';
import { createEditor } from './editor.js';
import { createConsole } from './console.js';
import { highlightEbnf } from './highlight.js';
import { SAMPLES, fileName, samplesFor } from '../core/programs.js';
import { astDocument } from '../core/ast.js';
import { grammarText } from '../core/grammar.js';
import { fieldOf, labelOf } from '../core/schema.js';
import { cousins, pipelineStages, recommendedStack, scorecard } from '../core/analysis.js';
import { commands, formatFile, lockFile, manifestFile } from '../core/packages.js';
import { VIEWS, codeOf, buildOf, editCode, getState, isEdited, resetCode, setSample, setTab, subscribe } from '../store.js';

const TAB_LABELS = { code: 'Code', project: 'Project', lexer: 'Tokens & tree', grammar: 'Grammar', score: 'Scorecard' };
const TOKEN_TYPES = ['keyword', 'type', 'string', 'bytes', 'html', 'number', 'comment', 'operator', 'ident', 'punct'];
const TOKENS_SHOWN = 45;

// ---- Code -----------------------------------------------------------------
function codePanel(runNow) {
  const editor = createEditor({ onInput: editCode, onRun: runNow });
  const edited = h('button.link.reset', { type: 'button', onclick: () => { resetCode(); toast('Sample restored', { action: undoAction }); } }, 'Reset');
  const files = SAMPLES.map((s) => h('button.file', { type: 'button', dataset: { id: s.id }, onclick: () => setSample(s.id) }, s.label));
  return {
    el: h('div.panel-code', null,
      h('div.panel-bar', null,
        h('div.files', { role: 'group', 'aria-label': 'Sample program' }, files),
        h('div.panel-tools', null, edited, h('button.link', { type: 'button', 'aria-label': 'Copy Code', onclick: () => copyText(codeOf(), 'Code copied') }, 'Copy'))),
      editor.el),
    render(changed) {
      const { config, sample } = getState();
      const build = buildOf();
      const shown = samplesFor(config).map((s) => s.id);
      for (const f of files) { f.hidden = !shown.includes(f.dataset.id); f.title = fileName(f.dataset.id, config); f.setAttribute('aria-pressed', f.dataset.id === sample); }
      edited.hidden = !isEdited();
      editor.render(build.source, build.tokens, build.errors[0] ?? build.warnings[0], { minor: !build.errors.length, indentUnit: config.blocks === 'indent' ? '    ' : '  ', flash: Boolean(changed?.has('config') && !changed.has('load') && !changed.has('sample')), headers: build.files.filter((f) => f.marked).map((f) => f.line) });
    },
    goTo: editor.goTo,
    usesCode: true,
  };
}

// ---- Project ---------------------------------------------------------------
const SETTINGS = { run: 'Run', test: 'Test', format: 'Format', docs: 'Write the manual', add: 'Add a package', editor: 'Editor' };

/** The several-file sample from outside: its files, how imports were found, and what the tools write. */
function projectPanel({ open, runTests }) {
  const files = h('ul.file-list'), trace = h('ol.trace'), made = h('div.made-files'), shell = h('dl.commands');
  const testButton = h('button.button', { type: 'button', onclick: runTests }, 'Run tests');
  const render = () => {
    const { config } = getState();
    const build = buildOf('project');
    const { program } = build;
    fill(files, build.files.map((f) => h('li', null, h('button.link.code', { type: 'button', onclick: () => open(f.line) }, f.path))));
    fill(trace, program
      ? program.trace.map((t) => h('li', null,
        h('p', null, h('code', null, t.ref), h('span', null, ` in ${t.from}`)),
        h('ul', null, t.looked.map((l) => h('li', { class: l.found ? 'found' : '' }, h('code', null, l.path), l.found ? ' found' : ' not there')))))
      : h('li.empty', null, build.errors[0].message));
    const written = [manifestFile(config), lockFile(config, program?.solution), formatFile(config)].filter(Boolean);
    fill(made, written.length ? written.map((f) => h('div', null, h('h4.code', null, f.path), h('pre', null, f.text))) : h('p.empty', null, 'None. Imports carry their own versions, and no tool writes anything.'));
    const { run, ...rest } = commands(config);
    fill(shell, Object.entries({ run: run(fileName('project', config)), ...rest }).map(([id, text]) => h('div', null, h('dt', null, SETTINGS[id]), h('dd', null, text ? h('code', null, text) : 'No tool for this'))));
    testButton.hidden = config.testing === 'none';
  };
  return {
    el: h('div.panel-scroll', null,
      h('section', null, h('header', null, h('h3', null, 'Files')), files),
      h('section', null, h('header', null, h('h3', null, 'How each import is found')), trace),
      h('section', null, h('header', null, h('h3', null, 'Files the tools read and write')), made),
      h('section', null, h('header', null, h('h3', null, 'Commands'), h('div.panel-tools', null, testButton)), shell)),
    render,
    usesCode: true,
  };
}

// ---- Lexer & AST ----------------------------------------------------------
/** A JSON tree built from <details>, so it folds without any extra code. */
function jsonTree(value, key, depth, openDepth) {
  const label = key === null ? null : [h('span.tok-type', null, typeof key === 'number' ? String(key) : `"${key}"`), ': '];
  if (value === null || typeof value !== 'object') {
    const cls = typeof value === 'string' ? 'tok-string' : 'tok-number';
    return h('div.leaf', null, label, h('span', { class: cls }, JSON.stringify(value)));
  }
  const entries = Array.isArray(value) ? value.map((v, i) => [i, v]) : Object.entries(value);
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  if (!entries.length) return h('div.leaf', null, label, open + close);
  const hint = Array.isArray(value) ? `${entries.length} ${entries.length === 1 ? 'item' : 'items'}` : [value.type, value.name ?? value.op].filter((x) => typeof x === 'string').join(' ');
  return h('details', { open: depth < openDepth },
    h('summary', null, label, open, h('span.tree-hint', null, hint)),
    h('div.branch', null, entries.map(([k, v]) => jsonTree(v, k, depth + 1, openDepth))), h('div.leaf', null, close));
}

function lexerPanel() {
  const stages = h('ol.stages'), legend = h('ul.token-legend'), stream = h('ul.token-stream'), total = h('span.count');
  const tree = h('div.tree'), treeTitle = h('span.count');
  let openDepth = 4;
  const toggle = h('button.link', { type: 'button', onclick: () => { openDepth = openDepth === 4 ? 99 : 4; render(); } });

  const render = () => {
    const { config } = getState();
    const build = buildOf();
    fill(stages, pipelineStages(config).map((s) => h('li', null, h('strong', null, s.name), h('span', null, s.detail))));
    fill(total, `${build.significant.length} tokens`);
    fill(legend, TOKEN_TYPES.filter((t) => !['bytes', 'html'].includes(t) || build.significant.some((x) => x.type === t)).map((t) => h('li', null, h('span', { class: `tok-${t}` }, t), ' ', build.significant.filter((x) => x.type === t).length)));
    const shown = build.significant.slice(0, TOKENS_SHOWN);
    const rest = build.significant.length - shown.length;
    fill(stream, shown.map((t) => h('li.token', { class: `tok-${t.type}`, title: `${t.type}, line ${t.line}, column ${t.col}` }, t.value)), rest > 0 && h('li.token-rest', null, `+${rest} more`));
    fill(toggle, openDepth === 4 ? 'Expand all' : 'Collapse');
    toggle.hidden = !build.ast;
    fill(treeTitle, build.ast ? `${build.nodes} nodes` : '');
    fill(tree, build.ast ? jsonTree(astDocument(build.ast, config), null, 0, openDepth) : h('p.empty', null, `No tree: line ${build.errors[0].line ?? 1}, ${build.errors[0].message}`));
  };

  const copyAst = () => { const b = buildOf(); if (b.ast) copyText(JSON.stringify(astDocument(b.ast, getState().config), null, 2), 'AST copied'); else toast('Fix the syntax error first', { kind: 'warn' }); };
  return {
    el: h('div.panel-scroll', null,
      h('section', null, h('header', null, h('h3', null, 'From source to result')), stages),
      h('section', null, h('header', null, h('h3', null, 'Token stream'), total), stream, legend),
      h('section', null, h('header', null, h('h3', null, 'Syntax tree'), treeTitle, h('div.panel-tools', null, toggle, h('button.link', { type: 'button', 'aria-label': 'Copy AST', onclick: copyAst }, 'Copy'))), tree)),
    render,
    usesCode: true,
  };
}

// ---- EBNF -----------------------------------------------------------------
function grammarPanel() {
  const view = h('pre.ebnf', { tabIndex: 0, 'aria-label': 'Grammar' });
  return {
    el: h('div.panel-scroll.panel-grammar', null,
      h('section', null, h('header', null, h('h3', null, 'EBNF grammar'), h('div.panel-tools', null, h('button.link', { type: 'button', 'aria-label': 'Copy EBNF', onclick: () => copyText(grammarText(getState().config), 'EBNF copied') }, 'Copy'))), view)),
    render: () => fill(view, highlightEbnf(grammarText(getState().config))),
  };
}

// ---- Scorecard ------------------------------------------------------------
function scorePanel() {
  const scores = h('ul.scores'), family = h('ul.cousins'), stack = h('dl.stack');
  const meters = new Map();
  const render = () => {
    const { config } = getState();
    for (const s of scorecard(config)) {
      if (!meters.has(s.id)) {
        const value = h('span.score-value'), why = h('p.score-why');
        const bar = h('div.meter', { role: 'meter', 'aria-label': s.label, 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span'));
        meters.set(s.id, { value, why, bar });
        scores.append(h('li', null, h('h4', null, s.label, s.inverted && h('small', null, 'lower is easier'), value), bar, why));
      }
      const m = meters.get(s.id);
      fill(m.value, s.score);
      m.bar.setAttribute('aria-valuenow', s.score);
      m.bar.style.setProperty('--value', `${s.score}%`);
      fill(m.why, s.factors.slice(0, 3).map((f) => h('span', { title: fieldOf(f.key).label }, `${f.delta > 0 ? '+' : '−'}${Math.abs(f.delta)} ${labelOf(f.key, config)}`)));
    }
    fill(family, cousins(config).map((c) => h('li', null, c.name, h('span', null, `${c.similarity}%`))));
    fill(stack, recommendedStack(config).map((s) => h('div', null, h('dt', null, s.role), h('dd', null, h('strong', null, s.choice), h('span', null, s.why)))));
  };
  return {
    el: h('div.panel-scroll', null,
      h('section', null, h('header', null, h('h3', null, 'How it scores')), scores),
      h('section', null, h('header', null, h('h3', null, 'Closest relatives')), family),
      h('section', null, h('header', null, h('h3', null, 'What to build it with')), stack)),
    render,
  };
}

// ---- shell ----------------------------------------------------------------
/** What the compiler thinks of the current source, next to the button that runs it. */
function verdict(build, config) {
  const [first] = build.errors;
  const [warning] = build.warnings;
  if (!first && warning) return `Warning, line ${warning.line}: ${warning.message}${build.warnings.length > 1 ? ` (+${build.warnings.length - 1} more)` : ''}`;
  if (!first) return config.typing === 'dynamic' ? 'Parses cleanly. Types are checked as it runs.' : 'Parses and type-checks cleanly.';
  return `${first.line ? `Line ${first.line}: ` : ''}${first.message}${build.errors.length > 1 ? ` (+${build.errors.length - 1} more)` : ''}`;
}

export function mountSimulator() {
  const output = createConsole();
  const runNow = () => { const { config, sample } = getState(); output.run(config, sample, codeOf()); };
  const testNow = () => output.test(getState().config, codeOf('project'));
  const openLine = (line) => { setSample('project'); setTab('code'); panels.code.goTo(line); };
  const panels = { code: codePanel(runNow), project: projectPanel({ open: openLine, runTests: testNow }), lexer: lexerPanel(), grammar: grammarPanel(), score: scorePanel() };
  const tabs = VIEWS.map((id) => h('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'aria-controls': `panel-${id}`, dataset: { tab: id }, onclick: () => setTab(id) }, TAB_LABELS[id]));
  const strip = h('div.tabs', { role: 'tablist', 'aria-label': 'Simulator views' }, tabs);
  tabKeys(strip);
  for (const [id, p] of Object.entries(panels)) { p.el.id = `panel-${id}`; p.el.setAttribute('role', 'tabpanel'); p.el.setAttribute('aria-labelledby', `tab-${id}`); }

  const problems = h('p.problems', { role: 'status' });
  fill($('simulator'), h('div.simulator', null,
    strip,
    Object.values(panels).map((p) => p.el),
    h('div.run-bar', null, h('button.button.primary.run', { type: 'button', 'aria-label': 'Run Simulation', title: 'Ctrl+Enter', onclick: runNow }, 'Run'), problems, output.status),
    output.el));

  const stale = new Set(Object.keys(panels));
  /** Hidden panels are only marked stale; they draw when their tab opens. */
  const show = (changed) => {
    const { tab } = getState();
    for (const t of tabs) { const on = t.dataset.tab === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
    for (const [id, p] of Object.entries(panels)) p.el.hidden = id !== tab;
    if (stale.delete(tab)) panels[tab].render(changed);
  };
  const judge = () => {
    const build = buildOf();
    problems.classList.toggle('bad', build.errors.length > 0);
    problems.classList.toggle('unsure', !build.errors.length && build.warnings.length > 0);
    fill(problems, verdict(build, getState().config));
  };
  subscribe((_, changed) => {
    const design = changed.has('config'), code = changed.has('code') || changed.has('sample');
    for (const [id, p] of Object.entries(panels)) if (design || (code && p.usesCode)) stale.add(id);
    if (design || code) { output.reset(); judge(); }
    if (design || code || changed.has('tab')) show(changed);
  });
  show();
  judge();
  return { run: runNow };
}
