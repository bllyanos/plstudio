import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, preset, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { markdownSpec } from '../public/js/core/spec.js';

/** The type of nothing, tuples in loops and with an order, and constants for other modules. */
const cfg = (over = {}) => preset('aether', { errors: 'result', nothing: 'void', loopParts: 'tuple', ordering: 'tuples', stdlibNames: 'global', ...over });
const wrong = (code, message, over) => fails(cfg(over), code, 'check', message);
const SAVE = 'fn save(n: Int) -> Result<Void, String> {\n  if n > 3 { return Err("too much") }\n  Ok()\n}\n';

test('Ok() is a result that carries nothing', () => {
  prints(cfg(), `${SAVE}print(save(1), save(9), save(1) == Ok())\nmatch save(2) {\n  Ok() => print("saved")\n  Err(why) => print(why)\n}`, 'Ok() Err("too much") true', 'saved');
  wrong('fn f() -> Result<Int, String> { Ok() }', /expects Result<Int, String>, got Result<Void/);
  wrong('fn f(x: Result<Int, String>) -> Int {\n  match x {\n    Ok() => 1\n    Err(_) => 2\n  }\n}', /this Ok carries Int: write `Ok\(_\)`/);
  wrong('let x = Ok()', /takes 1 argument, got 0/, { nothing: 'unit' });
  assert.match(run('fn f(x: Unit) { }', cfg()).error.message, /calls it `Void`/);
});

test('a loop names the parts of a tuple', () => {
  prints(cfg(), 'for (a, b) in [(1, "x"), (2, "y")] { print(a, b) }\nfor i, (_, b) in [(1, "x")] { print(i, b) }\nlet m = ["n": (1, 2)]\nfor k, (a, b) in m { print(k, a + b) }', '1 x', '2 y', '0 x', 'n 3');
  wrong('for (a, b) in [(1, 2, 3)] { print(a, b) }', /2 names for 3 values/);
  assert.match(run('for (a) in [1] { print(a) }', cfg()).error.message, /at least two parts/);
  assert.match(run('for (a, b), c in [1] { print(a) }', cfg()).error.message, /only the last/);
  assert.ok(run('for (a, b) in [(1, 2)] { print(a) }', cfg({ loopParts: 'name' })).error);
});

test('tuples have an order, part by part', () => {
  prints(cfg(), 'print((1, "b") < (2, "a"), (1, "b") < (1, "a"), (1, (2, "x")) >= (1, (2, "x")))', 'true false true');
  wrong('print([1] < [2])', /./);
  wrong('print((1, [1]) < (2, [2]))', /./);
  wrong('print((1, 2) < (2, 1))', /./, { ordering: 'none' });
});

test('a constant is private unless it is pub', () => {
  const two = (vis) => `// file: src/main.ae\nimport "./limits"\nprint(limits.MOST)\n// file: src/limits.ae\n${vis}let MOST = 3\n`;
  prints(cfg(), two('pub '), '3');
  fails(cfg(), two(''), 'link', /`MOST` is private to module `limits`/);
});

test('the specification says it', () => {
  const spec = markdownSpec(cfg());
  assert.match(spec, /loop_variable/);
  assert.match(spec, /`Ok\(\)` is a success without a value/);
  assert.match(spec, /A tuple has a lexicographic ordering/);
  assert.doesNotMatch(spec, /\bUnit\b/);
});
