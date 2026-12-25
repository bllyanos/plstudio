import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedOutput } from '../public/js/core/programs.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { run } from '../public/js/core/engine.js';
import { fails, preset, prints } from './helpers.js';

/** The settings about numbers, text, data, calls, clean-up and the language around them. */
const a = (over = {}) => preset('aether', { callStyle: 'positional', interpolation: 'none', textUnit: 'codepoint', maps: 'call', ...over });
const MAX = '9223372036854775807';

test('whole numbers and decimals', () => {
  prints(a(), 'print(1 + 2.5, 1 == 1.0, 3 - 0.5, 2.0 * 2, -1.5)\nprint(0xff, 0b101, 1e3, 1_000)', '3.5 true 2.5 4.0 -1.5', '255 5 1000.0 1000');
  prints(a(), 'let x: Float = 2\nfn half(n: Float) -> Float { n / 2 }\nprint(x, half(3))', '2.0 1.5');
  fails(a(), 'fn half(n: Int) -> Int { n / 2 }', 'check', /`half` expects Int, got Float/);
  prints(a({ division: 'int' }), 'print(7 / 2, 7.0 / 2)', '3 3.5');
  prints(a(), 'print(div(7, 2), round(2.5), toInt(2.9), toFloat(2))', '3 3 2 2.0');
  fails(a(), 'print(1 / 0)', 'runtime', /division by zero/);
});

test('when a whole number gets too big', () => {
  fails(a({ intOverflow: 'checked' }), `let n = ${MAX}\nprint(n + 1)`, 'runtime', /does not fit in an Int/);
  prints(a({ intOverflow: 'wrap' }), `let n = ${MAX}\nprint(n + 1)`, `-${BigInt(MAX) + 1n}`);
  prints(a({ intOverflow: 'big' }), `let n = ${MAX}\nprint(n + 1, n * n)`, `${BigInt(MAX) + 1n} ${BigInt(MAX) ** 2n}`);
});

test('text: units, escapes and values inside', () => {
  const wave = 'let t = "a\u{1F44B}\u{1F3FD}b"\nprint(length(t), t[3])';
  prints(a({ textUnit: 'grapheme' }), 'print(length("a\u{1F44B}\u{1F3FD}b"))', '3');
  prints(a({ textUnit: 'codepoint' }), wave, '4 b');
  prints(a({ textUnit: 'byte' }), 'print(length("a\u{1F44B}\u{1F3FD}b"))', '10');
  prints(a(), 'print("\\u{41}\\n\\"")', 'A', '"');
  for (const [interpolation, hole] of [['dollar', '${n + 1}'], ['hash', '#{n + 1}'], ['braces', '{n + 1}']]) prints(a({ interpolation }), `let n = 1\nprint("n is ${hole}!")`, 'n is 2!');
  prints(a(), 'let n = 1\nprint("n is {n} ${n}")', 'n is {n} ${n}');
  prints(a(), 'print("""\n  one\n    two\n  """)', 'one', '  two');
});

test('a second value for the same name', () => {
  prints(a({ rebinding: 'shadow' }), 'let n = 1\nlet n = n + 1\nif true { let n = 9\n print(n) }\nprint(n)', '9', '2');
  fails(a({ rebinding: 'forbid' }), 'let n = 1\nlet n = 2', 'check', /`n`/);
});

test('maps and missing items', () => {
  const use = 'print(m["a"], length(m), hasKey(m, "z"), keys(put(m, "z", 3)))';
  prints(a({ maps: 'brackets' }), `let m = ["a": 1, "b": 2]\n${use}`, '1 2 false ["a", "b", "z"]');
  prints(a({ maps: 'braces' }), `let m = {"a": 1, "b": 2}\n${use}`, '1 2 false ["a", "b", "z"]');
  prints(a({ maps: 'call' }), `let m = dict([("a", 1), ("b", 2)])\n${use}`, '1 2 false ["a", "b", "z"]');
  fails(a({ indexing: 'crash' }), 'print([1][5])', 'runtime', /out of range/);
  prints(a({ indexing: 'optional' }), 'print([1][5], [1][0], dict([("a", 1)])["z"])', 'None Some(1) None');
  prints(a(), 'print(get([1], 5), get(dict([("a", 1)]), "a"))', 'None Some(1)');
});

const ITEM = 'struct Item { name: String, price: Int }\nlet tea = Item { name: "tea", price: 4 }\n';

test('changing one field makes a new value', () => {
  prints(a({ update: 'spread' }), `${ITEM}let sale = Item { ..tea, price: 3 }\nprint(sale.price, tea.price, sale.name)`, '3 4 tea');
  prints(a({ update: 'with' }), `${ITEM}let sale = tea with { price: 3 }\nprint(sale.price, tea.price)`, '3 4');
  prints(a({ update: 'copy' }), `${ITEM}let sale = tea.copy(price: 3)\nprint(sale.price, tea.price)`, '3 4');
  fails(a({ update: 'spread' }), `${ITEM}print(Item { ..tea, prize: 3 })`, 'check', /no field `prize`/);
});

test('arguments by name, and defaults', () => {
  const area = 'fn area(w: Int, h: Int = 2) -> Int { w * h }\n';
  prints(a({ callStyle: 'named' }), `${area}print(area(h: 5, w: 3), area(3), area(3, h: 4))`, '15 6 12');
  fails(a({ callStyle: 'named' }), `${area}print(area(h: 5))`, 'check', /needs `w`/);
  fails(a({ callStyle: 'named' }), `${area}print(area(w: 1, d: 5))`, 'check', /no parameter `d`/);
  fails(a(), area, 'syntax', /no default values/);
});

test('generic code may do what its bounds say', () => {
  prints(a({ bounds: 'named' }), 'fn larger<T: Ord>(a: T, b: T) -> T { if a > b { a } else { b } }\nprint(larger(1, 2), larger("a", "b"))', '2 b');
  fails(a({ bounds: 'named' }), 'fn larger<T>(a: T, b: T) -> T { if a > b { a } else { b } }', 'check', /Ask for it in the signature: T: Ord/);
  fails(a({ bounds: 'named' }), 'fn larger<T: Ord>(a: T, b: T) -> T { if a > b { a } else { b } }\nprint(larger([1], [2]))', 'check', /cannot/);
  fails(a({ bounds: 'none' }), 'fn larger<T>(a: T, b: T) -> T { if a > b { a } else { b } }', 'check', /Take a function that does it/);
  const late = 'fn larger<T>(a: T, b: T) -> T { if a > b { a } else { b } }\n';
  prints(a({ bounds: 'late' }), `${late}print(larger(1, 2))`, '2');
  fails(a({ bounds: 'late' }), `${late}print(larger([1], [2]))`, 'check', /`larger` does not work with/);
});

test('files are closed on every way out', () => {
  const open = 'open("notes.txt").unwrap()';
  prints(a({ cleanup: 'defer' }), `fn f() { let x = ${open}\n defer close(x)\n defer print("last in, first out")\n print(length(readAll(x)) > 0) }\nf()\nprint("end")`, 'true', 'last in, first out', '[notes.txt closed]', 'end');
  prints(a({ cleanup: 'block' }), `using x = ${open} { print(length(readAll(x)) > 0) }\nprint("end")`, 'true', '[notes.txt closed]', 'end');
  const kept = run(`fn f() { let x = ${open}\n print(length(readAll(x)) > 0) }\nf()`, a({ cleanup: 'manual' }));
  assert.match(kept.output.join('|'), /left open/);
  assert.doesNotMatch(run(`fn f() { let x = ${open}\n print(length(readAll(x)) > 0) }\nf()`, a({ cleanup: 'scope' })).output.join('|'), /left open/);
});

test('a result nobody looks at', () => {
  const code = 'fn f() -> Result<Int, String> { Err("no") }\n';
  fails(a({ unusedResult: 'error' }), `${code}f()\nprint("on")`, 'check', /nobody looks at the result/);
  prints(a({ unusedResult: 'allow' }), `${code}f()\nprint("on")`, 'on');
  prints(a({ unusedResult: 'error' }), `${code}let _ = f()\nprint("on")`, 'on');
});

test('where a program starts', () => {
  prints(a({ entryPoint: 'main' }), 'let limit = 2\nfn main() { print(limit) }', '2');
  fails(a({ entryPoint: 'main' }), 'fn f() { print(1) }', 'check', /no `main` function/);
  fails(a({ entryPoint: 'main' }), 'print(1)\nfn main() { print(2) }', 'link', /Statements go in `main`/);
});

test('C, macros and code that runs while compiling', () => {
  prints(a({ ffi: 'extern' }), 'extern fn strlen(text: String) -> Int\nprint(strlen("tea"))', '3');
  fails(a({ ffi: 'none' }), 'extern fn strlen(text: String) -> Int', 'syntax', /./);
  prints(a({ metaprogramming: 'macros' }), 'macro twice(job) { job\n job }\ntwice!(print("hi"))', 'hi', 'hi');
  prints(a({ metaprogramming: 'comptime' }), 'fn sq(n: Int) -> Int { n * n }\nlet x = comptime sq(4)\nprint(x)', '16');
  fails(a(), 'defer close(x)'.replace('defer', 'comptime'), 'syntax', /./);
});

test('actors: waiting, losing and sharing', () => {
  const actors = (over) => a({ concurrency: 'actors', actorAddress: 'ref', onCrash: 'stop', handlers: 'split', ...over });
  const slow = 'server Slow { call Get() -> Int { sleep(9000)\n 1 } }\nlet s = spawn Slow()\n';
  fails(actors({ askTimeout: 'limit' }), `${slow}print(s !? Get())`, 'runtime', /did not answer within 5000 ms/);
  prints(actors({ askTimeout: 'none' }), `${slow}print(s !? Get())`, '1');
  prints(actors({ askResult: 'value' }), `${slow}match s !? Get() within 10 { Ok(n) => print(n), Err(e) => print("late") }`, 'late');
  const gone = 'server S { cast Go() { stop } }\nlet s = spawn S()\ns ! Go()\nsleep(1)\ns ! Go()\nprint("on")';
  prints(actors({ lostMessage: 'drop' }), gone, 'on');
  fails(actors({ lostMessage: 'crash' }), gone, 'runtime', /cannot be delivered/);
  const hands = 'server S { cast Take(items: List<Int>) { print(length(items)) } }\nlet s = spawn S()\nlet items = [1, 2]\ns ! Take(items)\nprint(length(items))';
  fails(actors({ sharing: 'move' }), hands, 'check', /`items`/);
  prints(actors({ sharing: 'copy' }), hands, '2', '2');
  const late = 'server S { cast Go() { sleep(5)\n print("late") } }\nlet s = spawn S()\ns ! Go()\nprint("main")';
  prints(actors({ programEnd: 'wait' }), late, 'main', 'late');
  prints(actors({ programEnd: 'exit' }), late, 'main');
});

test('an open file can be an actor, and then no function takes one', () => {
  const c = a({ cleanup: 'defer', concurrency: 'actors', stdlibNames: 'modules', openFiles: 'actor', errors: 'result' });
  assert.match(run('fn main() { files.close(1) }', c).error.message, /files/);
  assert.match(String(expectedOutput('values', c)), /Looked for notes\.txt/);
  assert.match(markdownSpec(c), /An open file is an actor/);
  assert.doesNotMatch(markdownSpec({ ...c, concurrency: 'async_await' }), /An open file is an actor/);
});

test('a raw text takes everything as it is', () => {
  const raw = preset('aether', { rawText: 'prefix', interpolation: 'hash' });
  prints(raw, String.raw`print(r"\d+#{x}\", "a\\d\u{41}\"")`, String.raw`\d+#{x}\ a\dA"`);
  prints(raw, 'let r = 1\nprint("#{r"\\}"}", r, r"""\n  a "b"\n    \\n\n  """)', '\\} 1 a "b"', '  \\n');
  fails(raw, String.raw`print("\d")`, 'syntax', /no escape `\\d`/);
  fails(raw, 'print(r"a\nb")', 'syntax', /unterminated/);
  fails(preset('aether'), 'print(r"a")', 'syntax', /./);
  prints(preset('aether'), String.raw`print("\d")`, 'd');
});
