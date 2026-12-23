import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLES, expectedOutput, samplesFor } from '../public/js/core/programs.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { tokenize } from '../public/js/core/lexer.js';
import { configurations, preset } from './helpers.js';

for (const sample of SAMPLES) {
  test(`${sample.id}: generated code lexes, parses, checks and runs in every language`, () => {
    for (const cfg of configurations(1500, sample.id.length)) {
      if (!samplesFor(cfg).includes(sample)) continue;
      const code = generateCode(sample.id, cfg);
      const context = () => `${JSON.stringify(cfg)}\n${code}`;
      const result = run(code, cfg);
      assert.equal(result.error, null, `${result.error?.message} (line ${result.error?.line})\n${context()}`);
      assert.deepEqual(result.output, expectedOutput(sample.id, cfg), context());
      assert.equal(result.tokens.map((t) => t.value).join(''), code, `tokens must reproduce the source\n${context()}`);
    }
  });
}

test('options that shape the user sample show up in it', () => {
  const code = (over) => generateCode('user', preset('aether', over));
  assert.match(code({ dataModel: 'struct_trait' }), /pub struct User/);
  assert.match(code({ dataModel: 'class_oop' }), /class User extends Person/);
  assert.match(code({ dataModel: 'adt' }), /type User =/);
  assert.match(code({ memory: 'ownership' }), /greeting: &String/);
  assert.match(code({ errors: 'multi_return' }), /let found, err = findUser\(id\)/);
  assert.match(code({ errors: 'exceptions' }), /catch \(e\)/);
  assert.match(code({ errors: 'exceptions', blocks: 'indent' }), /except Error as e:/);
  assert.match(code({ errors: 'exceptions', blocks: 'keywords' }), /rescue e/);
  assert.match(code({ matching: 'switch' }), /switch id/);
  assert.match(code({ visibility: 'capitalized' }), /GreetUser/);
  assert.match(code({ visibility: 'underscore' }), /_findUser/);
  assert.match(code({ naming: 'snake' }), /greet_user/);
  assert.match(code({ naming: 'kebab' }), /greet-user/);
  assert.match(code({ nullSafety: 'nullable' }), /String\?[\s\S]*\?\? "no email"/);
  assert.match(code({ blocks: 'sexpr' }), /\(defstruct User|\(pub defstruct User/);
});

test('the pipeline sample follows pipe, loop and mutability choices', () => {
  const code = (over) => generateCode('pipeline', preset('aether', over));
  assert.match(code({}), /\|> filter\(score => score >= 70\)/);
  assert.match(code({ pipeOp: 'disabled', loops: 'functional' }), /\.filter\([\s\S]*\.map\([\s\S]*\.reduce\(/);
  assert.match(code({ pipeOp: 'disabled', loops: 'for_in' }), /let mut total = 0\n\s*for score in scores/);
  assert.match(code({ pipeOp: 'disabled', loops: 'c_for' }), /for \(let mut i = 0; i < scores\.length\(\); i = i \+ 1\)/);
  assert.doesNotMatch(code({ pipeOp: 'disabled', loops: 'c_for', mutability: 'pure_immutable' }), /for \(/);
});

test('the concurrency sample follows the model, and manual memory frees', () => {
  const code = (over) => generateCode('async', preset('aether', over));
  assert.match(code({}), /async fn[\s\S]*await httpGet/);
  assert.match(code({ concurrency: 'csp_channels' }), /spawn fetchHealth[\s\S]*<-health/);
  assert.match(code({ concurrency: 'csp_channels', assignOp: '<-' }), /\.recv\(\)/);
  assert.match(code({ concurrency: 'actors' }), /server HealthChecker[\s\S]*cast Watch[\s\S]*checker !\? Report/);
  assert.match(code({ concurrency: 'actors', actorForm: 'process' }), /actor HealthChecker[\s\S]*receive[\s\S]*checker ! Check/);
  assert.match(code({ memory: 'manual' }), /free\(res\)/);
});

test('the lexer classifies tokens and reads multi-character operators whole', () => {
  const kinds = (code, cfg = preset('aether')) => tokenize(code, cfg).filter((t) => t.type !== 'whitespace').map((t) => `${t.type}:${t.value}`);
  assert.deepEqual(kinds('let x: Int = 1_000.5 // hi'), ['keyword:let', 'ident:x', 'punct::', 'type:Int', 'operator:=', 'number:1_000.5', 'comment:// hi']);
  for (const op of ['|>', '->', '=>', ':=', '<-', '==', '!=', '<=', '>=', '?.', '??']) assert.deepEqual(kinds(`a ${op} b`), ['ident:a', `operator:${op}`, 'ident:b']);
  assert.deepEqual(kinds(`"a\\"b" 'c'`), ['string:"a\\"b"', `string:'c'`]);
  assert.deepEqual(kinds('get-user - 1', preset('aether', { naming: 'kebab' })), ['ident:get-user', 'operator:-', 'number:1']);
  assert.deepEqual(kinds('a-b'), ['ident:a', 'operator:-', 'ident:b']);
  assert.equal(tokenize('"open', preset('aether'))[0].error, 'unterminated string');
});
