import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, preset, prints } from './helpers.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { samplesFor } from '../public/js/core/programs.js';
import { PRESETS } from '../public/js/core/presets.js';
import { applies } from '../public/js/core/schema.js';
import { fixedRules, standardLibrary } from '../public/js/core/rules.js';

const inModules = (id = 'aether', more = {}) => preset(id, { stdlibNames: 'modules', naming: 'snake', maps: 'braces', ...more });

test('functions stand in modules', () => {
  const cfg = inModules();
  prints(cfg, 'io.print(lists.length([1, 2]), strings.length("abc"), maps.length({"a": 1}))', '2 3 1');
  prints(cfg, '[2, 1] |> lists.sort |> lists.map(x => x * 2) |> io.print', '[2, 4]');
  prints(cfg, 'io.print([2, 1].sort().length(), math.max(1, 2), Some(1).unwrap(), strings.from(1) + "x")', '2 2 1 1x');
  prints(cfg, '[1, 2] |> lists.for_each(io.print)', '1', '2');
  prints(cfg, 'fn print(x: Int) Int { x + 1 }\nio.print(print(1))'.replace(') Int {', ') -> Int {'), '2');
});

test('a name without its module says where it is', () => {
  const cfg = inModules();
  fails(cfg, 'print(1)', 'link', /`print` belongs to the module `io`: write `io\.print`/);
  fails(cfg, 'io.print(length([1]))', 'link', /modules `lists`, `maps`.*`lists\.length`, for example/);
  fails(cfg, 'io.shout(1)', 'link', /module `io` has no `shout`/);
  fails(cfg, 'io.print(lists.length("abc"))', 'check', /`lists\.length` works on lists/);
  fails(cfg, 'import lists', 'link', /always there/);
  fails(inModules('pyra', { typing: 'dynamic' }), 'io.print(lists.length("abc"))', 'runtime', /lists\.length works on lists, not String/);
  fails(preset('aether'), 'print(io.print(1))', 'check', /`io` is not defined/);
});

test('samples do the same with and without modules', () => {
  for (const { config } of PRESETS) {
    const cfg = { ...config, stdlibNames: 'modules' };
    if (!applies('stdlibNames', cfg)) continue;
    for (const { id } of samplesFor(cfg)) {
      const [plain, moved] = [config, cfg].map((c) => run(generateCode(id, c), c));
      assert.equal(moved.error?.message ?? null, plain.error?.message ?? null, `${cfg.name} ${id}\n${generateCode(id, cfg)}`);
      assert.deepEqual(moved.output, plain.output, `${cfg.name} ${id}`);
      assert.match(generateCode(id, cfg), /io\.print/);
    }
  }
});

test('the export lists the modules', () => {
  const cfg = inModules();
  const groups = standardLibrary(cfg);
  assert.equal(groups[0].title, 'Without a module');
  assert.ok(groups.find((g) => g.title === 'strings').rows.some((r) => r.text.startsWith('strings.starts_with(')));
  assert.match(JSON.stringify(fixedRules(cfg)), /lists\.sort_by/);
  assert.doesNotMatch(JSON.stringify(standardLibrary(preset('aether'))), /io\.print/);
});

test('functions of the library can be no methods', () => {
  const cfg = inModules('aether', { libraryCalls: 'function' });
  prints(cfg, '[2, 1] |> lists.sort |> lists.length |> io.print', '2');
  fails(cfg, 'io.print([1].length())', 'check', /List<Int> has no method `length`\. The functions of the library are no methods: write `lists\.length\(\.\.\.\)`/);
  fails(cfg, 'io.print(Ok(1).unwrap())', 'check', /write `results\.unwrap\(\.\.\.\)`/);
  fails({ ...cfg, stdlibNames: 'global' }, 'print([1].length())', 'check', /write `length\(\.\.\.\)`/);
  fails(inModules('pyra', { libraryCalls: 'function', typing: 'dynamic' }), 'items = [1]\nio.print(items.length())', 'runtime', /write `lists\.length\(\.\.\.\)`/);
  prints(inModules(), 'io.print([1].length())', '1');
});

test('samples do the same without such methods', () => {
  for (const { config } of PRESETS) {
    for (const stdlibNames of ['global', 'modules']) {
      const cfg = { ...config, stdlibNames, libraryCalls: 'function' };
      if (!applies('libraryCalls', cfg)) continue;
      for (const { id } of samplesFor(cfg)) {
        const [plain, moved] = [config, cfg].map((c) => run(generateCode(id, c), c));
        assert.equal(moved.error?.message ?? null, plain.error?.message ?? null, `${cfg.name} ${id}\n${generateCode(id, cfg)}`);
        assert.deepEqual(moved.output, plain.output, `${cfg.name} ${id}`);
      }
    }
  }
});

test('`?` counts for a whole step of a pipeline', () => {
  const cfg = inModules('aether', { libraryCalls: 'function', division: 'int' });
  const half = 'fn half(x: Int, by: Int) -> Result<Int, String> {\n  if x % by == 0 { Ok(x / by) } else { Err("odd " + strings.from(x)) }\n}\n';
  const quarter = 'fn quarter(x: Int) -> Result<Int, String> {\n  y = x |> half(2)? |> half(2)?\n  Ok(y)\n}\n'.replace('y =', 'let y =');
  prints(cfg, `${half}${quarter}io.print(quarter(8), quarter(6), quarter(3))`, 'Ok(2) Err("odd 3") Err("odd 3")');
});

test('modules can ask to be imported', () => {
  const cfg = inModules('aether', { stdlibImport: 'import', importStyle: 'qualified' });
  prints(cfg, 'import io\nimport lists\nio.print(lists.length([1, 2]), Some(1))', '2 Some(1)');
  fails(cfg, 'import io\nio.print(lists.length([1, 2]))', 'link', /`lists` is not imported here: add `import lists`/);
  fails(cfg, 'print(1)', 'link', /write `io\.print`/);
  prints(cfg, 'import io\nlet lists = 3\nio.print(lists)', '3');
  assert.match(JSON.stringify(fixedRules(cfg)), /like `import io`/);
  // An import of one file does not count for another.
  const files = '// file: src/main.ae\nimport "./b"\nimport io\nio.print(b.f())\n// file: src/b.ae\npub fn f() -> Int { lists.length([1]) }\n';
  fails(cfg, files.replaceAll('.ae', `.${cfg.ext}`), 'link', /`lists` is not imported here/);
});

test('samples import what they use', () => {
  for (const { config } of PRESETS) {
    const cfg = { ...config, stdlibNames: 'modules', importStyle: 'qualified', stdlibImport: 'import' };
    if (!applies('stdlibImport', cfg)) continue;
    for (const { id } of samplesFor(cfg)) {
      const plain = { ...cfg, stdlibImport: 'always' };
      const [before, now] = [plain, cfg].map((c) => run(generateCode(id, c), c));
      assert.equal(now.error?.message ?? null, before.error?.message ?? null, `${cfg.name} ${id}\n${generateCode(id, cfg)}`);
      assert.deepEqual(now.output, before.output, `${cfg.name} ${id}`);
      assert.match(generateCode(id, cfg), /import "?io/);
    }
  }
});

test('whole files are read by their path', () => {
  const c = preset('aether', { errors: 'result', stdlibNames: 'modules', libraryCalls: 'function' });
  prints(c, 'io.print(files.read("notes.txt"), files.lines("prices.txt"))\nio.print(files.lines("gone.txt"))', 'Ok("Buy tea") Ok(["tea 4", "jam 7"])', 'Err("there is no file gone.txt")');
  prints({ ...c, errors: 'exceptions' }, 'io.print(lists.length(files.lines("prices.txt")))', '2');
  fails(c, 'io.print(files.read(1))', 'check', /String/);
});

test('more ways to look at a list', () => {
  const cfg = inModules('aether', { nullSafety: 'option' });
  const code = 'let all = [1, 2, 3]\nio.print(lists.first(all), lists.last(all), lists.first(lists.drop(all, 9)))\nio.print(lists.find(all, x => x > 1), lists.any(all, x => x > 2), lists.all(all, x => x > 2))\nio.print(lists.take(all, 2), lists.take(all, -1), lists.drop(all, 2), lists.drop(all, -1))';
  prints(cfg, code, 'Some(1) Some(3) None', 'Some(2) true false', '[1, 2] [] [3] [1, 2, 3]');
});

test('a pattern can say whose shape it means', () => {
  const cfg = preset('aether', { matching: 'match', nullSafety: 'option' });
  const files = (use) => `// file: src/main.ae\nimport "./b"\nlet out = match b.go() { ${use} => "yes", _ => "no" }\nprint(out)\n// file: src/b.ae\npub enum Problem { Gone, Late }\npub fn go() -> Problem { Late }`;
  prints(cfg, files('b.Late'), 'yes');
  prints(cfg, files('b.Gone'), 'no');
  fails(cfg, files('b.Nope'), 'link', /module `b` has no `Nope`/);
  fails(cfg, files('c.Late'), 'link', /there is no module `c` here/);
  fails(cfg, files('b.late'), 'syntax', /name of a variant after the module/);
});

test('a type can have its module in front', () => {
  const cfg = preset('aether', {});
  const files = (type) => `// file: src/main.ae\nimport "./b"\nfn f(row: ${type}, all: List<${type}>) -> ${type} { row }\nprint(f(b.row(), []).n)\n// file: src/b.ae\npub struct Row { n: Int }\nstruct Own { n: Int }\npub fn row() -> Row { Row { n: 1 } }`;
  prints(cfg, files('b.Row'), '1');
  fails(cfg, files('b.Own'), 'link', /`Own` is private to module `b`/);
  fails(cfg, files('b.Nope'), 'link', /module `b` has no `Nope`/);
  fails(cfg, files('c.Row'), 'link', /there is no module `c` here/);
});
