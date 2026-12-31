import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCode, run } from '../public/js/core/engine.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { DEFAULT_CONFIG, normalizeConfig } from '../public/js/core/schema.js';
import { specimensFor } from '../public/js/core/specimens.js';
import { fails, preset, prints } from './helpers.js';

/** Functions without a name, and the small functions around absence, bytes and ranges. */
const a = (over = {}) => preset('aether', { callStyle: 'positional', interpolation: 'none', ...over });
const words = (over = {}) => preset('relay', { loops: 'for_in', matching: 'match', lambda: 'fat', entryPoint: 'top', ...over });
const lines = (over = {}) => preset('lambda', { entryPoint: 'top', lambda: 'thin', ...over });

test('four ways to write a function without a name', () => {
  const example = (cfg) => [...specimensFor('lambda', cfg)].map(([, { code }]) => code.split('\n')[0]);
  assert.deepEqual(example(a()), ['let inc = n => n + 1', 'let inc = n -> n + 1', 'let inc = |n| n + 1', 'let inc = fn(n) { n + 1 }']);
  assert.equal(example(words()).at(-1), 'inc = def(n) do n + 1 end');
  assert.equal(example(a({ shortFn: 'equals' })).at(-1), 'let inc = fn(n) = n + 1');
  assert.equal(example(preset('pyra', {})).at(-1), 'inc = def(n): return n + 1');
  assert.equal(specimensFor('lambda', preset('sema', {})), null, 'S-expressions have one way');
});

test('they work with no, one and several parameters', () => {
  for (const [lambda, none, one, two] of [['fat', '() => 5', 'x => x + 1', '(x, y) => x * y'], ['thin', '() -> 5', 'x -> x + 1', '(x, y) -> x * y'], ['bars', '|| 5', '|x| x + 1', '|x, y| x * y'], ['named', 'fn() { 5 }', 'fn(x) { x + 1 }', 'fn(x, y) { x * y }']]) {
    prints(a({ lambda }), `let f = ${none}\nlet g = ${one}\nlet h = ${two}\nprint(f(), g(1), h(2, 3), true || false)`, '5 2 6 true');
  }
  fails(a(), 'let f = x -> x', 'syntax', /functions without a name look like `n => n \* 2` in Aether/);
  fails(a({ lambda: 'named' }), 'let f = x => x', 'syntax', /look like `fn\(n\) \{ n \* 2 \}`/);
});

test('a block inside parentheses, in every block style', () => {
  prints(a(), 'print([1, 2] |> map(x => {\n  let y = x + 1\n  y * 2\n}))', '[4, 6]');
  prints(words(), 'print([1, 2, 3] |> map(x => do\n  y = if x > 2 do\n    x * 10\n  else if x > 1 do\n    0\n  else\n    1\n  end\n  y + 1\nend), 7)', '[2, 1, 31] 7');
  prints(words({ elseIf: 'elsif' }), 'print([1, 2] |> map(x => do\n  if x > 2 do\n    0\n  elsif x > 1 do\n    5\n  else\n    1\n  end\nend))', '[1, 5]');
  prints(lines(), 'print([1, 2] |> map(x ->\n    let y = x + 1\n    y * 2\n), 7)', '[4, 6] 7');
  prints(lines(), 'print([1, 2] |> map(x ->\n    if x > 1:\n        9\n    else:\n        x))', '[1, 9]');
  prints(lines({ lambda: 'bars' }), 'print([1] |> map(|x|\n    let y = x + 1\n    y\n))', '[2]');
  prints(lines({ lambda: 'named', maps: 'braces' }), 'print({"a":\n  1}, [1] |> map(fn(x):\n    let y = x + 1\n    y\n))', '{"a": 1} [2]');
  prints(preset('sema', { entryPoint: 'top' }), '(print (map [1 2] (fn [x] (let y (+ x 1)) (* y 2))))', '[4, 6]');
});

test('`return` and `?` leave the function they stand in', () => {
  const r = { lambda: 'fat', errors: 'result', nullSafety: 'option' };
  prints(a(r), 'fn f(n: Int) -> Int {\n  let g = x => {\n    if x > 1 { return 100 }\n    x\n  }\n  g(n) + g(1)\n}\nprint(f(5))', '101');
  prints(a(r), 'print(["1", "x"] |> map(s => {\n  let n = okOr(parseInt(s), "bad")?\n  Ok(n + 1)\n}))', '[Ok(2), Err("bad")]');
  fails(a(r), 'print(["1"] |> map(s => okOr(parseInt(s), "bad")? + 1))', 'check', /`\?` leaves this function with the error, so this function has to return a Result, not Int/);
  fails(a(r), 'let g = x => {\n  if x > 1 { return "a" }\n  3\n}\nprint(g(1))', 'check', /has one return type, and this one returns Int and String/);
  fails(a(r), 'for i in [1] {\n  [i] |> forEach(x => { break })\n}', 'runtime', /`break` outside a loop/);
  fails(a(r), 'fn stops() { break }\nfor i in [1] { stops()\n print(i) }', 'runtime', /`break` outside a loop/);
});

test('names and results inside count like anywhere else', () => {
  prints(a({ rebinding: 'block' }), 'print([1] |> map(x => {\n  let x = x + 1\n  x * 2\n}))', '4'.replace('4', '[4]'));
  const { warnings } = run('print([1] |> map(x => {\n  let y = 3\n  x\n}))', a());
  assert.match(warnings[0].message, /`y` is never used/);
  fails(a({ unusedResult: 'error', errors: 'result', nullSafety: 'option' }), '[1] |> forEach(x => {\n  okOr(parseInt("1"), "no")\n  print(x)\n})', 'check', /nobody looks at the result/, 2);
});

test('from an Option to a Result', () => {
  const cfg = a({ errors: 'result', nullSafety: 'option' });
  const code = 'fn age(s: String) -> Result<Int, String> {\n  let n = parseInt(s).okOr("no number")?\n  Ok(n)\n}\nprint(age("7"), age("x"))';
  prints(cfg, code, 'Ok(7) Err("no number")');
  fails(cfg, code.replace('.okOr("no number")', ''), 'check', /`okOr` turns an Option into a Result/);
  fails(cfg, code.replace('"no number"', '3'), 'check', /`age` fails with String, but this fails with Int/);
  prints(a({ errors: 'result', nullSafety: 'nullable' }), 'print(parseInt("7").okOr("none"), okOr(parseInt("x"), "none"))', 'Ok(7) Err("none")');
});

test('bytes are U8 where the language has it', () => {
  const sized = a({ intSizes: 'sized', bytesType: 'list' });
  const first = (type) => `fn first(all: List<${type}>) -> ${type} { all[0] }\nprint(first(bytes("hi")), fromBytes(bytes("é")), fromBytes([104, 105]))`;
  prints(sized, first('U8'), '104 é hi');
  fails(sized, first('Int'), 'check', /expects List<Int>, got List<U8>/);
  prints(a({ intSizes: 'one', bytesType: 'list' }), first('Int'), '104 é hi');
  prints(a({ intSizes: 'sized', bytesType: 'own' }), 'let n: U8 = b"hi"[0]\nprint(n, typeOf(n))', '104 U8');
  prints(preset('gopher', { entryPoint: 'top' }), 'print(typeOf("hi"[0]))', 'U8');
});

test('there is one way to write a range', () => {
  fails(a(), 'print(range(1, 3))', 'check', /ranges in Aether look like `1\.\.3`/);
  assert.doesNotMatch(markdownSpec(a()), /`range\(/);
  assert.match(markdownSpec(a({ rangeSyntax: 'call' })), /`range\(/);
  prints(preset('sema', { entryPoint: 'top', rangeSyntax: 'inclusive', loops: 'c_for', mutability: 'mutable_default' }), '(dotimes [i 2] (print i))\n(print (.. 1 3))', '0', '1', '[1, 2, 3]');
});

test('the export says what sending means where nothing changes', () => {
  const spec = (mutability) => markdownSpec(preset('relay', { mutability, sharing: 'move' }));
  assert.doesNotMatch(spec('pure_immutable'), /the sender cannot use the data afterwards/);
  assert.match(spec('pure_immutable'), /Programs cannot tell, because all data is immutable/);
  assert.match(spec('mutable_default'), /the sender cannot use the data afterwards/);
});

test('older designs keep the arrow they had', () => {
  const { lambda, ...old } = DEFAULT_CONFIG;
  assert.equal(normalizeConfig(old).lambda, 'fat');
});

test('the pipeline sample gives the same result in every spelling', () => {
  for (const id of ['aether', 'pyra', 'lambda', 'relay', 'gopher', 'apex', 'sema']) {
    for (const lambda of ['fat', 'thin', 'bars', 'named']) {
      for (const shortFn of ['block', 'equals', 'arrow', 'none']) {
        const cfg = preset(id, { lambda, shortFn, pipeOp: 'enabled' });
        prints(cfg, generateCode('pipeline', cfg), '76', '93', '100', '84', 'Total: 353');
      }
    }
  }
});

test('a block that is still open inside parentheses is a mistake, and not an endless loop', () => {
  fails(words(), 'x = map([1], n => do n)', 'syntax', /^this `do` seems to have no `end`, as the `\)` on line 1 comes before it$/);
  fails(words(), 'print(do)', 'syntax', /unexpected `do`/);
});
