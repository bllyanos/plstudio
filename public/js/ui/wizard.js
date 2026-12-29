import { $, fill, h } from './dom.js';
import { highlightLines } from './highlight.js';
import { toast } from './toast.js';
import { hexOf } from './tint.js';
import { undoAction } from './topbar.js';
import { STEPS, applies, fieldOf, inactiveReason, labelOf, remarkOn } from '../core/schema.js';
import { cliName } from '../core/packages.js';
import { insights, roadmap } from '../core/analysis.js';
import { tokenize } from '../core/lexer.js';
import { specimensFor } from '../core/specimens.js';
import { getState, isNew, setColor, setCommand, setIdentity, setOption, setPane, setStep, subscribe } from '../store.js';

/** Options whose label is itself a piece of syntax. */
const CODE_LABELS = new Set(['comments', 'naming', 'varKeyword', 'assignOp', 'typeSyntax', 'fnKeyword', 'returnArrow', 'matchArrow', 'armGuard', 'listPattern', 'elseIf', 'conditional', 'rangeSyntax', 'indexed', 'awaitStyle', 'channelOps', 'addressForm', 'superviseStyle', 'concat', 'newWord', 'variants']);
/** Of those, the options described in words. */
const WORDED = new Set(['none', 'if_expr']);
const LEVELS = { warn: 'Conflict', info: 'Trade-off', good: 'Works well' };
const isLast = (step) => step === STEPS.length - 1;
const valueOf = (field, config) => ({ ext: `.${config.ext}`, command: cliName(config), color: config.color ?? 'From the design' })[field.key] ?? labelOf(field.key, config);

function goTo(step) {
  setPane('wizard');
  setStep(step);
  $('step').querySelector('h2')?.focus({ preventScroll: true });
  if ($('wizard').getBoundingClientRect().top < 0) $('wizard').scrollIntoView({ block: 'start' });
}

export function jumpToField(key) {
  setPane('wizard'); // on small screens the wizard may be hidden behind the simulator
  setStep(STEPS.findIndex((s) => s.fields.some((f) => f.key === key)));
  const target = document.querySelector(`fieldset[data-key="${key}"]`) ?? $(`field-${key}`);
  target?.scrollIntoView({ block: 'center' });
  (target?.querySelector('input:checked') ?? target)?.focus({ preventScroll: true });
}

// ---- contents -------------------------------------------------------------
function contents() {
  const steps = STEPS.map((s, i) => h('button.step-pill', { type: 'button', onclick: () => goTo(i) }, h('span', null, s.short), h('span.new-tag', null, 'New')));
  const render = () => steps.forEach((el, i) => {
    el.lastChild.hidden = !STEPS[i].fields.some((f) => isNew(f.key) && applies(f.key, getState().config));
    if (i === getState().step) { el.setAttribute('aria-current', 'step'); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else el.removeAttribute('aria-current');
  });
  return { el: h('nav.contents', { 'aria-label': 'Wizard steps' }, steps), render };
}

// ---- controls -------------------------------------------------------------
function textField(field) {
  const { config } = getState();
  const input = h('input', {
    id: `field-${field.key}`, type: 'text', value: config[field.key] ?? '', placeholder: field.placeholder, maxLength: field.maxLength, autocomplete: 'off', spellcheck: false,
    oninput: () => (field.key === 'command' ? setCommand(input.value) : setIdentity(field.key, input.value)),
    onblur: () => { input.value = getState().config[field.key] ?? ''; },
  });
  return h('div.field-text', { class: `field-${field.key}` }, h('label', { for: input.id }, field.label), h('div.text-input', null, field.prefix && h('span', null, field.prefix), input));
}

/** The language's own color. The picker starts at the one that follows from the design. */
function colorField(field) {
  const input = h('input', { id: `field-${field.key}`, type: 'color', oninput: () => { setColor(input.value); show(); } });
  const reset = h('button.button.quiet', { type: 'button', title: 'Use the color that follows from the design', onclick: () => { setColor(''); show(); input.focus(); } }, 'Reset');
  const show = () => {
    const { config } = getState();
    input.value = hexOf(config);
    reset.hidden = !config.color;
  };
  show();
  return h('div.field-text.field-color', null, h('label', { for: input.id }, field.label), h('div.color-input', null, input, reset));
}

const isCode = (field, option) => CODE_LABELS.has(field.key) && !WORDED.has(option.value);

function choose(field, value) {
  const dropped = setOption(field.key, value);
  if (dropped.length) toast(`Your edits to ${dropped.join(' and ')} used the old syntax, so the sample was regenerated.`, { kind: 'info', action: undoAction });
}

const radio = (field, option) => h('input', { type: 'radio', name: field.key, value: option.value, checked: getState().config[field.key] === option.value, onchange: () => choose(field, option.value) });

/** Marks a setting that did not exist yet when this design was saved. */
const legend = (field) => h('legend', null, field.label, isNew(field.key) && h('span.new-tag', null, 'New'));

/** A detail of one option, right under it, or of the whole field. The option's example shows its effect. */
function subField(field) {
  const note = h('p.field-note');
  const el = h('fieldset.subfield', { class: field.under[1] ? '' : 'of-field', dataset: { key: field.key } },
    legend(field),
    // Short ones fit side by side. Anything that needs explaining gets a line of its own.
    h('div.chips', { class: field.options.some((o) => o.desc.length > 30) ? 'rows' : '' }, field.options.map((o) => h('label.chip', null, radio(field, o), h('span', { class: isCode(field, o) ? 'code' : '' }, o.label), h('small', null, o.desc)))), note);
  const refresh = () => {
    const { config } = getState();
    const reason = inactiveReason(field.key, config);
    el.hidden = !applies(field.key, config);
    el.classList.toggle('inactive', Boolean(reason));
    fill(note, reason);
    note.hidden = !reason;
  };
  return { el, refresh, option: field.under[1] };
}

function choiceField(field, details) {
  const note = h('p.field-note');
  const previews = new Map(field.options.map((o) => [o.value, h('pre.specimen')]));
  const el = h('fieldset.field', { dataset: { key: field.key } },
    legend(field), note,
    h('div.options', null, field.options.map((o) => [h('label.option', null,
      radio(field, o),
      h('span.option-text', null, h('span.option-label', { class: isCode(field, o) ? 'code' : '' }, o.label), h('span.option-desc', null, o.desc)),
      previews.get(o.value)), details.filter((d) => d.option === o.value).map((d) => d.el)]), details.filter((d) => !d.option).map((d) => d.el)));
  const refresh = () => {
    const { config } = getState();
    el.hidden = !applies(field.key, config);
    for (const d of details) d.refresh();
    const reason = inactiveReason(field.key, config);
    const conflict = insights(config).find((n) => n.level === 'warn' && n.fields.includes(field.key));
    const specimens = specimensFor(field.key, config);
    el.classList.toggle('inactive', Boolean(reason));
    el.classList.toggle('with-code', Boolean(specimens));
    const remark = remarkOn(field.key, config);
    note.classList.toggle('conflict', !reason && Boolean(conflict));
    fill(note, reason ?? (conflict ? `Conflict: ${conflict.title}. ${conflict.text}` : remark));
    note.hidden = !reason && !conflict && !remark;
    for (const [value, view] of previews) {
      const { code, plain } = specimens?.get(value) ?? {};
      view.hidden = !code && !plain;
      if (!view.hidden) fill(view, plain ?? highlightLines(tokenize(code, { ...config, [field.key]: value })));
    }
  };
  return { el, refresh };
}

// ---- blueprint ------------------------------------------------------------
function blueprint(openExport) {
  const { config } = getState();
  return [
    STEPS.slice(0, -1).map((s, i) => h('section.summary', null,
      h('header', null, h('h3', null, s.short), h('button.link', { type: 'button', onclick: () => goTo(i), 'aria-label': `Edit ${s.short}` }, 'Edit')),
      h('dl', null, s.fields.filter((f) => !f.options || applies(f.key, config)).map((f) => h('div', null, h('dt', null, f.label), h('dd', null, valueOf(f, config))))))),
    h('section.roadmap', null,
      h('h3', null, 'Roadmap'),
      h('ol', null, roadmap(config).map((r) => h('li', null, h('div', null, h('h4', null, r.title, h('span', null, r.time)), h('p', null, r.text)))))),
    h('p.export-note', null, 'The export has all of this, plus the grammar, the sample programs and the scores. ', h('button.link', { type: 'button', onclick: openExport }, 'Export it')),
  ];
}

/** Long steps come in groups. A group disappears along with its last setting. */
function grouped(fields) {
  const out = [];
  let group = null;
  for (const f of fields) {
    if (f.group && f.group !== group?.name) {
      const el = h('h3.group', null, f.group);
      const own = [];
      group = { name: f.group, own, el, refresh: () => { el.hidden = own.every((x) => x.el.hidden); } };
      out.push(group);
    }
    if (f.group) group.own.push(f);
    out.push(f);
  }
  return out;
}

function stepView(openExport) {
  const root = h('div.step');
  let fields = [];
  const refresh = () => { fields.filter((f) => !f.own).forEach((f) => f.refresh()); fields.filter((f) => f.own).forEach((f) => f.refresh()); };
  const render = () => {
    const { step } = getState();
    const s = STEPS[step];
    fields = grouped(s.fields.filter((f) => f.options && !f.under).map((f) => ({ ...choiceField(f, s.fields.filter((d) => d.under?.[0] === f.key).map(subField)), group: f.group })));
    const texts = s.fields.filter((f) => f.kind).map((f) => (f.kind === 'color' ? colorField : textField)(f));
    refresh();
    fill(root,
      h('header.step-head', null, h('h2', { tabIndex: -1 }, s.title), h('p', null, s.desc)),
      texts.length > 0 && h('div.text-fields', null, texts), fields.map((f) => f.el), isLast(step) && blueprint(openExport),
      h('footer.step-foot', null,
        step > 0 && h('button.button', { type: 'button', onclick: () => goTo(step - 1) }, 'Previous'),
        isLast(step)
          ? h('button.button.primary', { type: 'button', onclick: openExport }, 'Export Spec')
          : h('button.button.primary.next', { type: 'button', onclick: () => goTo(step + 1) }, `Next: ${STEPS[step + 1].short}`)));
  };
  return { el: root, render, refresh };
}

// ---- insights -------------------------------------------------------------
function insightsView() {
  const count = h('span.count');
  const list = h('ul');
  const render = () => {
    const notes = insights(getState().config);
    fill(count, notes.length);
    fill(list, notes.length
      ? notes.map((n) => h('li', { class: `insight-${n.level}` },
        h('h3', null, h('span.insight-level', null, `${LEVELS[n.level]}:`), n.title), h('p', null, n.text),
        h('p.insight-fields', null, n.fields.map((k) => h('button.link', { type: 'button', onclick: () => jumpToField(k) }, fieldOf(k).label)))))
      : h('li.empty', null, 'No conflicts and no special synergies. This is a balanced design.'));
  };
  return { el: h('section.insights', { 'aria-labelledby': 'insights-title' }, h('h2#insights-title', null, 'Design notes ', count), list), render };
}

export function mountWizard({ openExport }) {
  const index = contents(), step = stepView(openExport), notes = insightsView();
  fill($('progress'), index.el);
  fill($('step'), step.el);
  fill($('insights'), notes.el);
  subscribe((state, changed) => {
    if (changed.has('step') || changed.has('load') || changed.has('config')) index.render();
    // Radios keep their own state, so a full redraw is only needed when the step or whole design changes.
    if (changed.has('step') || changed.has('load')) step.render();
    else if (changed.has('config')) step.refresh();
    if (changed.has('config')) notes.render();
  });
  index.render(); step.render(); notes.render();
}
