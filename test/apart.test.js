import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { grammarText } from '../public/js/core/grammar.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { parse } from '../public/js/core/parser.js';
import { printProgram } from '../public/js/core/printer.js';
import { normalizeConfig, takesTuples } from '../public/js/core/schema.js';

/** `(name, (first, last)) -> ...`: functions without a name and loops take tuples apart, to any depth. */
const cfg = { ...LIBRARY_DESIGN, unusedMark: 'comment' };
const main = (body) => `import io\nimport lists\nimport strings\nfn main() do\n ${body}\nend\n`;
const says = (body, ...lines) => prints(cfg, main(body), ...lines);
const bad = (body, message, phase = 'check') => fails(cfg, main(body), phase, message);

test('several names where one tuple comes take it apart', () => {
  says('io.print(lists.map([(1, "a")], (n, text) -> "#{text}#{n}"))', '["a1"]');
  says('io.print(lists.map([(1, "a")], (_, _) -> 1))', '[1]');
  says('io.print(lists.reduce([("a", 1), ("b", 2)], 0, (sum, (_, n)) -> sum + n))', '3');
  says('io.print(lists.map([(1, (2, (3, "a")))], (a, (b, (c, d))) -> "#{a + b + c}#{d}"))', '["6a"]');
  says('io.print(lists.map([((1, 2), (3, 4))], ((a, b), (c, d)) -> do\n x = a + b\n x + c + d\n end))', '[10]');
  says('f: fn((Int, Int)) Int = (a, b) -> a + b\n io.print(f((1, 2)))', '3');
  says('add = ((a, b)) -> [a, b]\n io.print(add((2, 3)))', '[2, 3]');
  says('io.print(lists.reduce([(1, 2)], 0, (sum, n) -> 1))', '1');
  says('for i, (a, (b, c)) in [(1, (2, 3))] do\n io.print(i, a, b, c)\n end', '0 1 2 3');
  says('for (a, b) in [(1, 2)] do\n f = n -> n + a\n io.print(f(b))\n end', '3');
});

test('names that do not fit are explained', () => {
  bad('io.print(lists.reduce([1], 0, (sum, (a, b)) -> sum + a + b))', /^there are 2 names for one value of the type Int/);
  bad('io.print(lists.reduce([(1, 2, 3)], 0, (sum, (a, b)) -> sum + a + b))', /^there are 2 names for 3 values/);
  bad('io.print(lists.map([(1, 2, 3)], (a, b) -> a + b))', /^this function has 2 names for the 3 values of \(Int, Int, Int\)\. Write `_` for what it does not need/);
  bad('io.print(lists.map([1], (a, b) -> a + b))', /^this function takes 2 arguments, but it is called with one, which is Int/);
  bad('io.print(lists.reduce([(1, 2)], 0, (a, b, c) -> a + b + c))', /^this function takes 3 arguments, but it is called with 2/);
  bad('io.print(lists.map([(1, 2)], () -> 1))', /^this function takes 0 arguments, but it is called with 1/);
  bad('io.print(lists.map([(1, "a")], (n, text) -> n + text))', /Int and String/);
  bad('for (a, b) in [1] do\n io.print(a, b)\n end', /^there are 2 names for one value of the type Int/);
  bad('io.print(lists.reduce([1], 0, (sum, (a)) -> sum + a))', /^a tuple has at least two parts, as in `\(a, b\)`/, 'syntax');
  bad('for (a, b), c in [1] do\n io.print(a, b, c)\n end', /^only the last loop variable is destructured/, 'syntax');
});

test('a part that nobody uses is a mistake, and a parameter is not', () => {
  bad('io.print(lists.reduce([(1, 2)], 0, (sum, (a, b)) -> sum + a))', /^`b` is never used/);
  bad('io.print(lists.map([(1, 2)], (a, b) -> a))', /^`b` is never used/);
  bad('for (a, (b, c)) in [(1, (2, 3))] do\n io.print(a, b)\n end', /^`c` is never used/);
  says('io.print(lists.map([(1, 2)], (a, b) -> a)) # --ignore', '[1]');
});

test('what was read is written the same', () => {
  for (const line of ['  for i, (a, (b, _)) in pairs do\n    io.print(i, a, b)\n  end', '  x = lists.map(pairs, ((a, b)) -> a + b)', '  x = lists.reduce(pairs, 0, (sum, (_, (a, b))) -> sum + a + b)']) {
    const code = `fn main() do\n${line}\nend\n`;
    const ast = parse(code, cfg);
    assert.equal(printProgram(ast, cfg).trim(), code.trim());
  }
});

test('every kind of function without a name can do it, and only where it is chosen', () => {
  const pairs = '[("a", 1), ("b", 2)]';
  for (const [lambda, both, inner] of [['fat', '(name, n) => name', '(sum, (_, n)) => sum + n'], ['thin', '(name, n) -> name', '(sum, (_, n)) -> sum + n'], ['bars', '|name, n| name', '|sum, (_, n)| sum + n'], ['named', 'fn(name, n) { name }', 'fn(sum, (_, n)) { sum + n }']]) {
    const c = preset('aether', { lambda, lambdaParts: 'tuple', stdlibNames: 'global' });
    const { error, output } = run(`print(map(${pairs}, ${both}))\nprint(reduce(${pairs}, 0, ${inner}))`, c);
    assert.equal(error, null, `${lambda}: ${error?.message}`);
    assert.deepEqual(output, ['["a", "b"]', '3']);
    assert.ok(run(`print(map(${pairs}, ${both}))`, { ...c, lambdaParts: 'none' }).error);
    assert.ok(run(`print(reduce(${pairs}, 0, ${inner}))`, { ...c, lambdaParts: 'none' }).error);
  }
  prints(preset('aether', { typing: 'dynamic', lambdaParts: 'tuple', stdlibNames: 'global' }), `print(map(${pairs}, (name, n) => n))`, '[1, 2]');
  // The names that stand for whole tuples are no names of the program, so one loop in another has them again.
  prints(preset('aether', { rebinding: 'forbid', loopParts: 'tuple', lambdaParts: 'tuple' }), 'for (a, b) in [(1, 2)] {\n for (c, d) in [(a, b)] { print(c + d) }\n}', '3');
  const { lambdaParts, ...old } = LIBRARY_DESIGN;
  assert.equal(normalizeConfig(old).lambdaParts, 'none');
  assert.ok(run(main('for (a, (b, c)) in [(1, (2, 3))] do\n io.print(a, b, c)\n end'), { ...cfg, lambdaParts: 'none' }).error);
  let seen = 0;
  for (const c of configurations(40, 5)) assert.equal(/^names +=/m.test(grammarText(c)), takesTuples(c) && Boolean(++seen));
  assert.ok(seen > 10);
});
