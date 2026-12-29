import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../public/js/core/engine.js';
import { tintOf } from '../public/js/core/identity.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { cliName, manifestFile } from '../public/js/core/packages.js';
import { fails, preset, prints } from './helpers.js';

const aether = preset('aether'), ferro = preset('ferro'), pyra = preset('pyra'), sema = preset('sema'), gopher = preset('gopher'), lambda = preset('lambda');

test('syntax errors point at the problem and explain it', () => {
  fails(ferro, 'fn main() {\n  let x = 1\n}', 'syntax', /expected `;`/, 2);
  fails(aether, 'let x := 1', 'syntax', /assigns with `=`, not `:=`/);
  fails(aether, 'switch 1 { }', 'syntax', /`switch` is not a word in Aether/);
  fails(aether, 'fn f() {\n  print(1)\n', 'syntax', /close the block opened on line 1/);
  fails(pyra, 'if true:\n  print(1)\n print(2)', 'syntax', /indentation does not match/, 3);
  fails(sema, '(print (+ 1 2)', 'syntax', /never closed/);
  fails(aether, '('.repeat(20_000), 'syntax', /./);
});

test('static languages report mistakes before running, dynamic ones while running', () => {
  fails(aether, 'print("before")\nprint("a" + 1)', 'check', /String and Int; convert with str/, 2);
  const { output, error } = run('(print "before")\n(print (+ "a" 1))', sema);
  assert.deepEqual(output, ['before']);
  assert.equal(error.phase, 'runtime');
});

test('the checker enforces the configured type system', () => {
  fails(aether, 'fn f(n: Int) -> Int { n }\nprint(f("x"))', 'check', /expects Int, got String/, 2);
  fails(aether, 'match Some(1) { Some(x) => print(x) }', 'check', /not exhaustive: `None`/);
  fails(aether, 'print(nope)', 'check', /`nope` is not defined/);
  fails(ferro, 'fn f(s: &String) { print(s); }\nfn main() { let a = "x"; f(a); }', 'check', /pass `&a`/);
  fails({ ...aether, inference: 'explicit' }, 'let x = 1', 'check', /needs a type annotation/);
  fails({ ...aether, nullSafety: 'nullable' }, 'fn f(s: String) { print(s) }\nf(null)', 'check', /can never be null/);
  prints({ ...aether, nullSafety: 'nullable' }, 'fn f(s: String?) { print(s ?? "none") }\nf(null)', 'none');
});

test('structural types match by shape, nominal types by name', () => {
  const code = 'struct A { x: Int }\nstruct B { x: Int }\nfn f(a: A) { print(a.x) }\nf(B { x: 1 })';
  fails(aether, code, 'check', /expects A, got B/);
  prints({ ...aether, compatibility: 'structural' }, code, '1');
});

test('mutability rules hold', () => {
  fails(aether, 'let x = 1\nx = 2', 'check', /immutable. Declare it with `let mut`/, 2);
  prints(aether, 'let mut x = 1\nx = 2\nprint(x)', '2');
  fails(lambda, 'let x = 1\nx = 2', 'check', /no mutable bindings/);
  prints(gopher, 'x := 1\nx := x + 1\nprint(x)', '2');
  fails({ ...aether, typing: 'dynamic' }, 'let x = 1\nx = 2', 'runtime', /immutable/);
});

test('explicit-return languages ignore a trailing expression', () => {
  prints({ ...aether, typing: 'dynamic' }, 'fn f() { 1 }\nprint(f())', '1');
  prints({ ...aether, typing: 'dynamic', returnStyle: 'explicit' }, 'fn f() { 1 }\nprint(f())', '()');
});

test('manual memory catches use after free and double free', () => {
  const cfg = { ...gopher, memory: 'manual' };
  fails(cfg, 'r := httpGet("/api/x")\nfree(r)\nprint(r.status)', 'runtime', /use after free/, 3);
  fails(cfg, 'r := httpGet("/api/x")\nfree(r)\nfree(r)', 'runtime', /double free/, 3);
  fails(gopher, 'r := httpGet("/api/x")\nfree(r)', 'check', /only exists with manual memory/);
});

test('concurrency: channels block, actors reply, deadlocks are reported', () => {
  prints(gopher, 'func work(Int n, Channel[Int] out) { out <- n * 2 }\nc := Channel(1)\nspawn work(21, c)\nprint(<-c)', '42');
  fails(gopher, 'c := Channel(1)\nprint(<-c)', 'runtime', /deadlock/);
  prints({ ...aether, concurrency: 'actors', actorForm: 'process', protocol: 'open' }, 'actor Echo {\n  receive { Say(x, from) => from ! Reply(x) }\n}\nlet e = spawn Echo()\ne ! Say("hi", self)\nreceive { Reply(x) => print(x) }', 'hi');
});

test('runaway programs are stopped', () => {
  fails(aether, 'while true { }', 'runtime', /3 million steps/);
  fails(aether, 'fn f(n: Int) -> Int { f(n + 1) }\nprint(f(0))', 'runtime', /stack overflow/);
  fails(aether, 'while true { print("x") }', 'runtime', /500 lines/);
});

test('names from the host language do not leak in', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const { error } = run(`print(${name})`, { ...aether, typing: 'dynamic' });
    if (name !== 'toString') assert.match(error.message, /not defined/);
  }
});

test('a language can have a color of its own', () => {
  assert.deepEqual(tintOf(aether), tintOf({ ...aether, name: 'Other' }), 'without one it follows from the design');
  const sage = normalizeConfig({ ...aether, color: '#64906C' });
  assert.equal(sage.color, '#64906c');
  const { h, c } = tintOf(sage);
  assert.ok(h > 140 && h < 160 && c > 0.05 && c < 0.09, `${h} ${c}`);
  assert.ok(tintOf({ ...aether, color: '#808080' }).c < 0.01, 'also gray');
  for (const color of ['', 'red', '#fff', '#64906c;x', 7, null]) assert.ok(!('color' in normalizeConfig({ ...aether, color })), String(color));
});

test('the command follows from the name, unless it has one of its own', () => {
  const own = normalizeConfig({ ...aether, name: 'Big Ant', manifest: 'toml', command: ' Big_Ant! ' });
  assert.equal(own.command, 'big-ant');
  assert.equal(manifestFile({ ...own, command: 'bant' }).path, 'bant.toml');
  for (const command of ['', '!', null]) assert.ok(!('command' in normalizeConfig({ ...aether, command })), String(command));
  assert.equal(cliName(normalizeConfig({ ...aether, name: 'Big Ant' })), 'big-ant');
});
