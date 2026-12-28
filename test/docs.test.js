import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCode } from '../public/js/core/engine.js';
import { expectedOutput } from '../public/js/core/programs.js';
import { grammarText } from '../public/js/core/grammar.js';
import { commands } from '../public/js/core/packages.js';
import { fixedRules } from '../public/js/core/rules.js';
import { configurations, fails, preset, prints } from './helpers.js';

const top = (over, base = 'aether') => generateCode('docs', preset(base, over)).split(/\n(?:pub )?(?:fn|def|\(def)/)[0];

test('every form of description prints, and runs', () => {
  for (const base of configurations(40, 9)) {
    for (const docComments of ['lines', 'block', 'attribute', 'none']) {
      const cfg = { ...base, docComments };
      prints(cfg, generateCode('docs', cfg), ...expectedOutput('docs', cfg));
    }
  }
});

test('descriptions look like the design', () => {
  assert.equal(top({ comments: 'hash' }), '# Prices, in whole cents.\n# Nothing is rounded before the end.\n\n## What several of the same cost.\n## `price` is what one costs, in cents.\n## `count` is how many there are.\n## Returns the sum.\n##\n## ```\n## total(10, 3)\n## ```');
  assert.equal(top({ docComments: 'block', docParams: 'tags', docModule: 'none', docFormat: 'plain' }), '/**\n * What several of the same cost.\n *\n * @param price what one costs, in cents\n * @param count how many there are\n * @returns the sum\n *\n * @example\n *   total(10, 3)\n */');
  assert.match(top({ docComments: 'attribute', docExamples: 'tested' }), /^@moduledoc """\nPrices.*\n"""\n\n@doc """\nWhat.*total\(10, 3\)  \/\/ => 30\n```\n"""$/s);
  assert.match(top({ docParams: 'sections' }), /\/\/\/ # Arguments\n\/\/\/ - `price`: what/);
});

test('a description that never ends is found', () => {
  fails(preset('aether', { docComments: 'block' }), '/** Hello\nprint(1)', 'syntax', /`\*\/` is missing/, 1);
  fails(preset('aether', { docComments: 'attribute' }), '@doc "Hello', 'syntax', /unterminated/, 1);
});

test('grammar, commands and rules follow', () => {
  assert.match(grammarText(preset('aether', { docComments: 'block' })), /doc_comment.*"\/\*\*"/);
  assert.match(grammarText(preset('aether', { docComments: 'attribute' })), /"@moduledoc"/);
  assert.equal(commands(preset('aether', { docOutput: 'editor' })).docs, null);
  const about = (over) => fixedRules(preset('aether', over)).find((g) => g.title === 'Documentation')?.rules.length ?? 0;
  assert.equal(about({ docComments: 'none' }), 0);
  assert.ok(about({ docExamples: 'tested' }) > about({}));
});
