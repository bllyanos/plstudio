import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCode, run, runTests } from '../public/js/core/engine.js';
import { samplesFor } from '../public/js/core/programs.js';
import { commands } from '../public/js/core/packages.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { configurations, fails, preset, prints } from './helpers.js';

/** Which values a name can get, and what happens to those nobody uses. */
const a = (over = {}) => preset('aether', { callStyle: 'positional', interpolation: 'none', ...over });
/** Like Elixir: no word for declaring, and nothing ever changes. */
const terium = (over = {}) => preset('relay', { typing: 'static', typeSyntax: 'colon_suffix', nullSafety: 'option', loops: 'for_in', matching: 'match', ...over });
const warnings = (code, cfg) => { const { error, warnings: found } = run(code, cfg); assert.equal(error, null, error?.message); return found.map((w) => `${w.line}: ${w.message}`); };
const TOTAL = 'total = 0\nfor n in 1..3 do\n  total = total + n\nend\nprint(total)';

test('hiding a name anywhere, in its block, or nowhere', () => {
  prints(terium({ rebinding: 'shadow' }), TOTAL, '0');
  fails(terium({ rebinding: 'block' }), TOTAL, 'check', /`total` is bound outside this block/, 3);
  fails(terium({ rebinding: 'forbid' }), TOTAL, 'check', /cannot reassign `total`/, 3);
  const steps = 'def grow(n: Int) do\n  n = n + 1\n  n = n * 2\n  n\nend\nprint(grow(1))';
  prints(terium({ rebinding: 'block' }), steps, '4');
  fails(terium({ rebinding: 'forbid' }), steps, 'check', /`n`/, 2);
});

test('a comment can allow a value nobody uses', () => {
  const c = terium({ unusedName: 'error', unusedMark: 'comment' });
  const bad = (code, line = 1) => fails(c, code, 'check', /is never used/, line);
  bad('x = 1');
  fails(c, 'x = 1', 'check', /end the line with `# --ignore`/);
  prints(c, 'x = 1 # --ignore\nprint(2)', '2');
  prints(c, 'x = 1 # one # --ignore: for later\nprint(2)', '2');
  prints(c, '_ = 1\nprint(2)', '2');
  bad('_x = 1');
  bad('x = 1 # --ignored');
  bad('x = "# --ignore"');
  bad('# --ignore\nx = 1', 2);
  // The other way knows no such comment.
  fails(terium({ unusedName: 'error' }), 'x = 1 # --ignore', 'check', /start the name with it/);
});

test('every kind of block counts', () => {
  const block = a({ rebinding: 'block' });
  fails(block, 'let n = 1\nif true { let n = 2\n print(n) }', 'check', /outside this block/);
  fails(block, 'let n = 1\nfor n in [1] { print(n) }', 'check', /outside this block/);
  fails(block, 'let n = 1\nlet m = match Some(2) {\n  Some(n) => n\n  None => 0\n}\nprint(n, m)', 'check', /outside this block/);
  fails(block, 'let n = 1\nprint([1] |> map(n => n + 1), n)', 'check', /outside this block/);
  prints(block, 'for n in [1] { let n = n + 1\n print(n) }\nif true { let k = 1\n print(k) }\nlet k = 5\nprint(k)', '2', '1', '5');
  // A function has names of its own.
  prints(block, 'let n = 1\nfn f() -> Int { let n = 2\n n }\nprint(f(), n)', '2 1');
  // Without types the same mistake shows while running.
  fails(preset('relay', { rebinding: 'block', loops: 'for_in' }), TOTAL, 'runtime', /outside this block/, 3);
});

test('a value nobody uses', () => {
  const [hidden, ...others] = warnings(TOTAL, terium());
  assert.equal(hidden, '3: `total` is never used. It shadows the `total` of line 1, which keeps its value');
  assert.deepEqual(others, []);
  fails(terium({ unusedName: 'error' }), TOTAL, 'check', /`total` is never used/, 3);
  assert.deepEqual(warnings(TOTAL, terium({ unusedName: 'allow' })), []);
  assert.equal(warnings(TOTAL, preset('relay', { loops: 'for_in' })).length, 1, 'also without types');
  // The program runs all the same.
  prints(a(), 'let spare = 1\nprint("runs")', 'runs');
});

test('what counts as a use', () => {
  const lines = (code, over) => warnings(code, a(over)).map((w) => Number(w.split(':')[0]));
  assert.deepEqual(lines('let x = 1\nlet x = 2\nprint(x)'), [1], 'replaced before anybody looked');
  assert.deepEqual(lines('let x = 1\nlet x = x + 1\nprint(x)'), []);
  assert.deepEqual(lines('let mut n = 0\nn = 5'), [1], 'only written');
  assert.deepEqual(lines('let n = 1\nlet f = () => n\nprint(f())'), []);
  assert.deepEqual(lines('fn f(unused: Int) -> Int { 1 }\nprint(f(2), [1] |> map(x => 2))'), [], 'parameters');
  assert.deepEqual(lines('let _spare = 1\nfor _ in [1] { print("x") }'), []);
  assert.deepEqual(lines('for i in [1] { print("x") }'), [1]);
  assert.deepEqual(lines('let n = match (1, 2) {\n  (a, b) => a\n}\nprint(n)'), [2]);
  assert.deepEqual(lines('let a, b = (1, 2)\nprint(a)'), [1]);
  assert.deepEqual(lines('fn f() -> Int {\n  let n = 1\n  2\n}\nprint(f())'), [2]);
});

test('constants of a program with `main` may wait for their use', () => {
  assert.deepEqual(warnings('let limit = 3\nfn main() { print(1) }', a({ entryPoint: 'main' })), []);
  assert.equal(warnings('fn main() {\n  let limit = 3\n  print(1)\n}', a({ entryPoint: 'main' })).length, 1);
});

test('no sample leaves a value unused', () => {
  for (const base of configurations(60, 12)) {
    const cfg = { ...base, unusedName: 'error' };
    for (const { id } of samplesFor(cfg)) {
      const code = generateCode(id, cfg);
      const { error } = run(code, cfg);
      assert.equal(error, null, `${id}: ${error?.message}\n${code}`);
    }
  }
});

// ---- waiting forever ------------------------------------------------------
const LOG = 'registry logs: Log\nserver Log do\n  state n: Int = 0\n  cast Add(k: Int) do\n    print("got", k)\n    next n = n + k\n  end\n  call Total() Int, do: n\nend\n';
const actors = (over = {}) => terium({ actorForm: 'server', handlers: 'split', actorState: 'next', replyStyle: 'value', actorAddress: 'registry', addressForm: 'call', protocol: 'checked', messageSyntax: 'operator', returnArrow: 'space', programEnd: 'exit', ...over });

test('a program that sleeps forever keeps its actors running', () => {
  const ends = `${LOG}spawn Log() as logs("a")\nlogs("a") ! Add(1)`;
  prints(actors(), `${ends}\nprint("done")`, 'done');
  const { output, error, asleep } = run(`${ends}\nsleep(infinity)\nprint("never")`, actors());
  assert.deepEqual([error, output, asleep], [null, ['got 1'], true]);
  prints(actors(), `${ends}\nprint(logs("a") !? Total() within infinity)`, 'got 1', '1');
  assert.equal(run('await sleep(infinity)\nprint("never")', a()).asleep, true);
  assert.equal(run('sleep(infinity)', preset('gopher')).asleep, true);
  // Waiting for something that cannot happen is still a mistake.
  fails(actors(), 'receive do\n  Down(_, reason) -> print(reason)\nend', 'runtime', /deadlock/);
});

test('infinity is a time and no number', () => {
  fails(actors(), 'print(infinity + 1)', 'check', /cannot apply `\+` to Infinity and Int/);
  fails(actors(), 'sleep(infinity())', 'check', /`infinity` is no function/);
  fails(actors(), 'def wait(ms: Int) do\n  sleep(ms)\nend\nwait(infinity)', 'check', /expects Int, got Infinity/);
  prints(actors(), 'infinity = 3\nprint(infinity)', '3');
});

test('a test that never ends fails', () => {
  const { results } = runTests('test "waits" { await sleep(infinity) }', a());
  assert.match(results[0].error.message, /sleeps forever/);
});

// ---- where tests stand ----------------------------------------------------
test('tests stand where the design says', () => {
  const paths = { beside: 'src/users.ae', file: 'src/users_test.ae', folder: 'tests/users_test.ae' };
  for (const testing of ['blocks', 'functions']) {
    for (const resolution of ['relative', 'root', 'search']) {
      for (const [testPlace, path] of Object.entries(paths)) {
        const cfg = a({ testing, testPlace, resolution, entryPoint: 'main' });
        const code = generateCode('project', cfg);
        const file = code.split('// file: ').find((f) => /^test |^fn test/m.test(f));
        assert.ok(file.startsWith(`${path}\n`), `${testing} ${testPlace}: ${file}`);
        const { results, error } = runTests(code, cfg);
        assert.deepEqual([error, results.length], [null, 1], error?.message);
      }
    }
  }
});

test('a test in the wrong file says where it goes', () => {
  const code = '// file: src/main.ae\nfn main() { print(1) }\ntest "one" { assert(true) }';
  const cfg = (testPlace) => a({ testPlace, entryPoint: 'main' });
  prints(cfg('beside'), code, '1');
  fails(cfg('file'), code, 'link', /this one goes into src\/main_test\.ae/, 3);
  fails(cfg('folder'), code, 'link', /this one goes into tests\/main_test\.ae/, 3);
});

test('test files see what is public, and never run with the program', () => {
  const code = '// file: src/main.ae\nimport "./users"\nfn main() { print(users.shown()) }\n// file: src/users.ae\npub fn shown() -> Int { hidden() }\nfn hidden() -> Int { 1 }\n// file: tests/users_test.ae\nimport "../src/users"\ntest "it" { assertEqual(users.shown(), 1) }';
  const cfg = a({ testPlace: 'folder', entryPoint: 'main' });
  prints(cfg, code, '1');
  assert.equal(runTests(code, cfg).error, null);
  fails(cfg, code.replace('users.shown(), 1)', 'users.hidden(), 1)'), 'link', /`hidden` is private to module `users`/);
  assert.equal(commands(a({ toolchain: 'separate', testPlace: 'folder' })).test, 'aether-test tests');
});

test('designs from before keep their tests where they were', () => {
  assert.equal(normalizeConfig({ testing: 'functions' }).testPlace, 'file');
  assert.equal(normalizeConfig({ testing: 'blocks' }).testPlace, 'beside');
  assert.equal(normalizeConfig({ testing: 'functions', testPlace: 'folder' }).testPlace, 'folder');
});
