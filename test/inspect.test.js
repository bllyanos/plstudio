import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, preset, prints } from './helpers.js';
import { float, inspect, tuple } from '../public/js/core/values.js';

/** `io.inspect`: writes a value as it is made, and gives it back. */
const cfg = (over = {}) => preset('aether', { dataModel: 'adt', productForm: 'struct', construct: 'names', stdlibNames: 'modules', libraryCalls: 'function', ...over });
const START = 'struct Point { x: Int, label: String }\ntype Unit2 = Tower(dmg: Int, hp: Int) | Gone\n';

test('names of fields, quotes and labels', () => {
  prints(cfg(), `${START}io.inspect(Tower(dmg: 1, hp: 2))\nio.inspect(Gone)\nio.inspect("a", "text")`, 'Tower(dmg: 1, hp: 2)', 'Gone', 'text: "a"');
  prints(cfg(), `${START}io.inspect([Point(x: 1, label: "p")])`, '[Point(x: 1, label: "p")]');
  prints(cfg({ construct: 'braces' }), `${START}io.inspect(Point { x: 1, label: "p" })`, 'Point { x: 1, label: "p" }');
});

test('it stands in a chain', () => {
  prints(cfg(), '[3, 1] |> io.inspect("before") |> lists.sort |> io.inspect |> io.print', 'before: [3, 1]', '[1, 3]', '[1, 3]');
  prints(cfg(), 'io.print(io.inspect(4) + 1)', '4', '5');
  fails(cfg(), 'let x: Int = io.inspect("a")', 'check', /String/);
  fails(cfg(), 'io.inspect(1, 2)', 'check', /String/);
});

test('looking at a Result is no way to forget it, and no mistake', () => {
  const f = 'fn f() -> Result<Int, String> { Ok(1) }\n';
  prints(cfg({ unusedResult: 'error' }), `${f}io.inspect(f())\nf() |> io.inspect("f")`, 'Ok(1)', 'f: Ok(1)');
});

test('what is wide gets several lines', () => {
  const wide = 'x'.repeat(50);
  assert.equal(inspect([tuple([1, wide]), tuple([float(2), wide])]), `[\n  (1, "${wide}"),\n  (2.0, "${wide}")\n]`);
  const lines = inspect(Array.from({ length: 60 }, (_, i) => i + 100)).split('\n');
  assert.ok(lines.length < 8 && lines.every((l) => l.length <= 80), lines.join('\n'));
});
