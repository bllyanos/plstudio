import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCode, run, runTests } from '../public/js/core/engine.js';
import { REQUIRES, commands, lockFile, manifestFile, solve } from '../public/js/core/packages.js';
import { configurations, fails, preset, prints } from './helpers.js';

const aether = (over) => preset('aether', over);
const files = (map) => Object.entries(map).map(([path, text]) => `// file: ${path}\n${text}`).join('\n');
const versions = (over, requires) => solve(aether(over), requires).packages.map((p) => `${p.name} ${p.version}`);

test('imports resolve by the configured rule and explain a miss', () => {
  const b = 'pub fn hi() { print("hi") }';
  prints(aether(), files({ 'src/main.ae': 'import "./b"\nb.hi()', 'src/b.ae': b }), 'hi');
  prints(aether({ resolution: 'root' }), files({ 'src/main.ae': 'import hello.b\nb.hi()', 'src/b.ae': b }), 'hi');
  prints(aether({ resolution: 'search' }), files({ 'src/main.ae': 'import b\nb.hi()', 'lib/b.ae': b }), 'hi');
  fails(aether(), files({ 'src/main.ae': 'import "./nope"' }), 'link', /cannot find `\.\/nope`. Looked for src\/nope\.ae/, 2);
  fails(aether({ resolution: 'root' }), files({ 'src/main.ae': 'import "./b"', 'src/b.ae': b }), 'link', /write `hello\.b`/);
});

test('private names stay private and equal names stay apart', () => {
  const main = (use) => ({ 'src/main.ae': `import "./b"\nfn same() { print("main") }\nsame()\n${use}`, 'src/b.ae': 'pub fn same() { print("b") }\nfn hidden() { print("no") }' });
  prints(aether(), files(main('b.same()')), 'main', 'b');
  fails(aether(), files(main('b.hidden()')), 'link', /hidden/);
});

test('a supervisor starts servers of another module', () => {
  const main = (child) => files({ 'src/main.ae': `import "./b"\nsupervisor App {\n  strategy one_for_one\n  child ${child}\n}\nspawn App()\nprint("up")`, 'src/b.ae': 'pub server Sum(n: Int) {\n  call Total() -> Int { n }\n}\npub fn sum() { }' });
  const cfg = aether({ concurrency: 'actors', onCrash: 'supervisor' });
  prints(cfg, main('b.Sum(1)'), 'up');
  fails(cfg, main('b.sum()'), 'syntax', /`child` needs a call, like child Worker\(\)/);
});

test('cycles are refused or allowed', () => {
  const code = files({ 'src/main.ae': 'import "./a"\nprint(a.even(4))', 'src/a.ae': 'import "./b"\npub fn even(n: Int) -> Bool { if n == 0 { true } else { b.odd(n - 1) } }', 'src/b.ae': 'import "./a"\npub fn odd(n: Int) -> Bool { if n == 0 { false } else { a.even(n - 1) } }' });
  fails(aether(), code, 'link', /import cycle: a -> b -> a/);
  prints(aether({ cycles: 'allow' }), code, 'true');
});

test('version policies pick different versions of the same packages', () => {
  assert.deepEqual(versions({ versioning: 'newest' }), ['greetings 1.5.1', 'shouting 2.3.4']);
  assert.deepEqual(versions({ versioning: 'minimal' }), ['greetings 1.4.0', 'shouting 2.1.0']);
  assert.deepEqual(versions({ versioning: 'exact' }), ['greetings 1.4.0', 'shouting 2.0.0', 'shouting 2.1.0']);
  assert.deepEqual(versions({ versioning: 'newest' }, { ...REQUIRES, greetings: { shouting: '3.0.0' } }), ['greetings 1.5.1', 'shouting 2.3.4', 'shouting 3.0.0'], 'major versions never mix');
});

test('tests run, and a failing one says why', () => {
  for (const cfg of configurations(100, 4)) {
    const { results, error } = runTests(generateCode('project', cfg), cfg);
    assert.equal(error, null, error?.message);
    assert.equal(results.length, cfg.testing === 'none' ? 0 : 1);
  }
  const { results } = runTests('test "good" { assert(true) }\ntest "bad" { assertEqual(1, 2) }', aether());
  assert.equal(results[0].error, null);
  assert.match(results[1].error.message, /1.*2|2.*1/);
  assert.deepEqual(run('test "bad" { assertEqual(1, 2) }\nprint("runs")', aether()).output, ['runs'], 'a run skips tests');
});

test('tool files and commands follow the design', () => {
  assert.equal(manifestFile(aether({ manifest: 'json' })).path, 'aether.json');
  assert.equal(JSON.parse(manifestFile(aether({ manifest: 'json' })).text).dependencies.shouting, '2.0.0');
  assert.equal(manifestFile(aether({ manifest: 'none' })), null);
  assert.equal(lockFile(aether({ lockfile: 'none' })), null);
  assert.equal(commands(aether()).test, 'aether test');
  assert.equal(commands(aether({ toolchain: 'separate' })).test, 'aether-test src');
});
