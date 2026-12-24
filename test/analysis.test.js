import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHOICE_FIELDS, FIELDS, STEPS, fieldOf, normalizeConfig, DEFAULT_CONFIG } from '../public/js/core/schema.js';
import { PRESETS } from '../public/js/core/presets.js';
import { cousins, insights, pipelineStages, recommendedStack, roadmap, scorecard } from '../public/js/core/analysis.js';
import { grammarSections, grammarText } from '../public/js/core/grammar.js';
import { jsonBlueprint, markdownSpec } from '../public/js/core/spec.js';
import { specimensFor } from '../public/js/core/specimens.js';
import { configurations, preset } from './helpers.js';

const has = (cfg, level, field) => insights(cfg).some((n) => n.level === level && n.fields.includes(field));

test('the wizard has its steps, in order, and valid presets', () => {
  assert.deepEqual(STEPS.map((s) => s.id), ['identity', 'syntax', 'variables', 'types', 'values', 'functions', 'control', 'iteration', 'data', 'collections', 'modules', 'runtime', 'concurrency', 'packages', 'tooling', 'docs', 'formats', 'library', 'blueprint']);
  assert.equal(PRESETS.length, 8);
  assert.equal(new Set(FIELDS.map((f) => f.key)).size, FIELDS.length);
});

test('normalizeConfig repairs anything', () => {
  for (const junk of [null, 5, 'x', [], {}, { blocks: 'nope', name: '\u0000', ext: '../../etc' }]) {
    const cfg = normalizeConfig(junk);
    assert.equal(cfg.blocks, DEFAULT_CONFIG.blocks);
    assert.match(cfg.ext, /^[a-z0-9]{1,8}$/);
    assert.ok(cfg.name);
  }
  assert.equal(Object.hasOwn(normalizeConfig({ extra: 1 }), 'extra'), false);
});

test('required insights fire on their combinations and nowhere else', () => {
  assert.ok(has(preset('aether', { blocks: 'indent', semicolons: 'required' }), 'warn', 'semicolons'));
  assert.ok(!has(preset('aether', { blocks: 'indent' }), 'warn', 'semicolons'));
  assert.ok(has(preset('sema', { memory: 'manual' }), 'warn', 'memory'));
  assert.ok(has(preset('aether', { execution: 'interpreted', domain: 'systems' }), 'warn', 'execution'));
  assert.ok(has(preset('ferro'), 'info', 'memory'));
  assert.ok(has(preset('aether'), 'good', 'nullSafety'));
  assert.ok(has(preset('sema'), 'good', 'blocks'));
  assert.ok(has(preset('lambda'), 'good', 'generics'));
});

test('presets land next to the languages that inspired them', () => {
  const top = (id) => cousins(preset(id))[0].name;
  assert.equal(top('ferro'), 'Rust');
  assert.equal(top('pyra'), 'Python');
  assert.equal(top('lambda'), 'Haskell');
  assert.equal(top('gopher'), 'Go');
  assert.ok(['Clojure', 'Racket'].includes(top('sema')));
  assert.ok(['Java', 'C#', 'TypeScript'].includes(top('apex')));
  assert.equal(top('relay'), 'Elixir');
});

test('the native backend shows in the pipeline, the advice and the scores, and only where there is one', () => {
  const about = (cfg) => JSON.stringify([pipelineStages(cfg), recommendedStack(cfg), roadmap(cfg), scorecard(cfg).map((s) => s.score)]);
  const { options } = fieldOf('backend');
  assert.equal(new Set(options.map((o) => about(preset('aether', { backend: o.value })))).size, options.length);
  assert.equal(new Set(options.map((o) => about(preset('sema', { backend: o.value })))).size, 1);
  assert.match(about(preset('aether', { backend: 'cranelift' })), /Cranelift/);
  assert.doesNotMatch(about(preset('aether', { backend: 'cranelift' })), /LLVM/);
});

test('the language that comes out shows in the pipeline, the advice, the notes and the scores, and only where there is one', () => {
  const about = (cfg) => JSON.stringify([pipelineStages(cfg), recommendedStack(cfg), roadmap(cfg), insights(cfg), scorecard(cfg).map((s) => s.score)]);
  const { options } = fieldOf('target');
  const relay = (target, more) => preset('relay', { execution: 'transpiled', target, ...more });
  assert.equal(new Set(options.map((o) => about(relay(o.value)))).size, options.length);
  assert.equal(new Set(options.map((o) => about(relay(o.value, { execution: 'vm' })))).size, 1);
  for (const o of options) for (const n of insights(relay(o.value, { memory: 'arc' }))) assert.equal(typeof n.text, 'string');
  const go = about(relay('go', { memory: 'arc' }));
  assert.match(go, /go build/);
  assert.doesNotMatch(go, /Cranelift|LLVM|JavaScript|retain/);
});

test('scores stay in range, and pipelines and cousins are never empty', () => {
  for (const cfg of configurations(400, 9)) {
    for (const s of scorecard(cfg)) assert.ok(s.score >= 0 && s.score <= 100 && Number.isInteger(s.score));
    assert.ok(cousins(cfg).length === 4 && cousins(cfg).every((c) => c.similarity <= 100));
    assert.ok(pipelineStages(cfg).length >= 3);
  }
});

test('every grammar is closed: all symbols defined once, none unreachable', () => {
  const terminals = new Set(['letter', 'digit', 'uppercase', 'hex', 'bit', 'any', 'except', 'quotes', 'and', 'newline', 'NEWLINE', 'INDENT', 'DEDENT']);
  const roots = new Set(['program', 'comment', 'doc_comment', 'exported', 'internal']);
  for (const cfg of configurations(400, 5)) {
    const rules = grammarSections(cfg).flatMap((s) => s.rules);
    const names = rules.map(([n]) => n);
    assert.equal(new Set(names).size, names.length, `duplicate rule in ${JSON.stringify(cfg)}`);
    const used = new Set();
    for (const [rule, body] of rules) {
      for (const word of body.replace(/\(\*.*?\*\)/g, '').replace(/"[^"]*"|'[^']*'/g, ' ').match(/[A-Za-z_]+/g) ?? []) {
        assert.ok(names.includes(word) || terminals.has(word), `${rule} uses undefined ${word}`);
        used.add(word);
      }
    }
    for (const n of names) assert.ok(used.has(n) || roots.has(n), `${n} is never used`);
  }
});

test('fields that refine an option point at one, and hidden fields leave the spec', () => {
  for (const f of CHOICE_FIELDS.filter((x) => x.under)) {
    const [parent, value] = f.under;
    assert.equal(fieldOf(parent).step, f.step, f.key);
    assert.ok(!fieldOf(parent).under, `${f.key} is a detail of a detail`);
    if (value) assert.ok(fieldOf(parent).options.some((o) => o.value === value), f.key);
  }
  assert.doesNotMatch(markdownSpec(preset('aether')), /Mailbox/);
  assert.match(markdownSpec(preset('relay')), /Mailbox/);
  assert.equal(Object.hasOwn(JSON.parse(jsonBlueprint(preset('aether'))).choices, 'mailbox'), false);
});

test('every field shows examples without failing, in any language', () => {
  for (const cfg of configurations(150, 3)) {
    for (const f of CHOICE_FIELDS) {
      const examples = specimensFor(f.key, cfg);
      if (examples) assert.deepEqual([...examples.keys()], f.options.map((o) => o.value));
    }
  }
});

test('the Markdown spec has all its sections and survives hostile names', () => {
  const md = markdownSpec(preset('aether', { name: '<b>|x|</b>' }), { user: '```\nescape' });
  for (let i = 1; i <= 12; i++) assert.match(md, new RegExp(`^## ${i}\\. `, 'm'));
  assert.ok(!/<b>/.test(md.split('## 1.')[0]));
  assert.match(md, /````ae\n```\nescape\n````/);
  assert.ok(md.includes(grammarText(preset('aether', { name: '<b>|x|</b>' }))));
});

test('the JSON blueprint round-trips', () => {
  const cfg = preset('gopher');
  const data = JSON.parse(jsonBlueprint(cfg, { fib: 'x' }));
  assert.deepEqual(normalizeConfig(data.config), cfg);
  assert.deepEqual(data.editedSamples, { fib: 'x' });
  assert.equal(Object.keys(data.samples).length, 8);
  assert.ok(Object.keys(data.project).includes('src/main.gp'));
});
