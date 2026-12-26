import { test } from 'node:test';
import { fails, preset, prints } from './helpers.js';

const aether = (over) => preset('aether', over);
const MATCH = (sep) => `match 1 {\n  1 ${sep} print("one")\n  _ ${sep} print("other")\n}`;

test('match arms use the chosen separator', () => {
  for (const [matchArrow, sep] of [['fat', '=>'], ['thin', '->'], ['colon', ':']]) {
    prints(aether({ matchArrow }), MATCH(sep), 'one');
    const wrong = sep === '=>' ? '->' : '=>';
    fails(aether({ matchArrow }), MATCH(wrong), 'syntax', new RegExp(`expected \`${sep}\` after the pattern`), 2);
  }
  // Results on their own lines, in every kind of block.
  for (const [matchArrow, sep] of [['fat', '=>'], ['thin', '->'], ['colon', ':']]) {
    prints(aether({ matchArrow, blocks: 'indent' }), `match 1:\n  1 ${sep}\n    print("a")\n    print("b")\n  _ ${sep} print("c")`, 'a', 'b');
    prints(aether({ matchArrow, blocks: 'braces' }), `match 1 {\n  1 ${sep}\n    print("a")\n  _ ${sep} print("c")\n}`, 'a');
  }
});

test('else if has one spelling', () => {
  const code = (word) => `let n = 5\nif n > 9 { print("a") } ${word} n > 4 { print("b") } else { print("c") }`;
  for (const [elseIf, word] of [['else_if', 'else if'], ['elif', 'elif'], ['elsif', 'elsif']]) prints(aether({ elseIf }), code(word), 'b');
  fails(aether({ elseIf: 'elif' }), code('else if'), 'syntax', /writes `elif` instead of `else if`/);
  fails(aether({}), code('elif'), 'syntax', /./);
});

test('values are chosen in the configured way', () => {
  prints(aether({}), 'print(if true { 1 } else { 2 })', '1');
  prints(aether({ conditional: 'ternary' }), 'print(false ? 1 : true ? 2 : 3)', '2');
  prints(aether({ conditional: 'postfix' }), 'print(1 if false else 2)', '2');
  fails(aether({ conditional: 'ternary' }), 'let x = if true { 1 } else { 2 }', 'syntax', /`if` has no value in Aether: write `c \? a : b`/);
  prints(aether({ conditional: 'ternary' }), 'fn f(ok: Bool) -> Result<Int, String> { ok ? Ok(1) : Err("no") }\nfn g() -> Result<Int, String> { let n = f(true)?\n  Ok(n + 1) }\nmatch g() { Ok(n) => print(n), Err(e) => print(e) }', '2');
});

test('a guard has to leave', () => {
  prints(aether({ guards: 'guard' }), 'fn f(n: Int) -> String {\n  guard n > 0 else { return "no" }\n  "yes"\n}\nprint(f(1), f(0))', 'yes no');
  prints(aether({ guards: 'unless' }), 'unless false { print("ran") }', 'ran');
  fails(aether({ guards: 'guard' }), 'fn f(n: Int) {\n  guard n > 0 else { print("no") }\n}\nf(1)', 'check', /has to leave/, 2);
});

test('ranges include what they say', () => {
  prints(aether({}), 'print(1..3)', '[1, 2, 3]');
  prints(aether({ rangeSyntax: 'exclusive' }), 'print(1..<3)', '[1, 2]');
  prints(aether({ rangeSyntax: 'call' }), 'print(range(1, 3))', '[1, 2]');
  prints(aether({}), 'print(3..1)', '[]');
  fails(aether({}), 'print(1..<3)', 'syntax', /ranges in Aether look like `1\.\.3`/);
  fails(aether({}), 'print(1.."a")', 'check', /a range needs Int, got String/);
});

test('loops count, build lists and can be left from inside', () => {
  prints(aether({}), 'for i, x in ["a", "b"] { print(i, x) }', '0 a', '1 b');
  prints(aether({ indexed: 'enumerate' }), 'for i, x in enumerate(["a", "b"]) { print(i, x) }', '0 a', '1 b');
  fails(aether({ indexed: 'enumerate' }), 'for i, x in ["a"] { print(i, x) }', 'check', /two loop variables need pairs/);
  prints(aether({ comprehension: 'for' }), 'print([x * x for x in 1..4 if x > 2])', '[9, 16]');
  prints(aether({ comprehension: 'bar' }), 'print([x * x | x <- 1..4, x > 2])', '[9, 16]');
  prints(aether({ loopExit: 'labeled' }), 'outer: for a in 1..3 {\n  for b in 1..3 {\n    if b == 2 { continue outer }\n    if a == 3 { break outer }\n    print(a, b)\n  }\n}', '1 1', '2 1');
  fails(aether({}), 'outer: for a in 1..3 { print(a) }', 'syntax', /have no labels/);
  prints(aether({}), 'let mut n = 0\nloop {\n  n = n + 1\n  if n == 3 { break }\n}\nprint(n)', '3');
  fails(aether({ forever: 'while_true' }), 'loop { break }', 'syntax', /./);
});

test('the end of a range can be a name', () => {
  prints(aether(), 'fn upTo(count: Int) {\n  for n in 1..count { print(n) }\n}\nupTo(2)', '1', '2');
});
