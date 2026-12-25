import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, finishProgram } from '../public/js/core/nodes.js';
import { printFile } from '../public/js/core/printer.js';
import { parse } from '../public/js/core/parser.js';
import { randomConfig } from '../public/js/core/presets.js';
import { run } from '../public/js/core/engine.js';
import { fails, preset, prints, seeded } from './helpers.js';

const { N, T, id, num, str, list, tuple, call, bin, print, letb, param, fn, versions, pBind, pLit, pWild, pList } = build;
const aether = (over = {}) => preset('aether', { protocol: 'checked', interpolation: 'none', ...over });
const elixir = { blocks: 'keywords', returnArrow: 'space', generics: 'square', matchArrow: 'thin' };

const FIB = `fn fib(n: Int) -> Int
fn fib(0) { 0 }
fn fib(1) { 1 }
fn fib(n) { fib(n - 1) + fib(n - 2) }
`;

test('a function has one version per case', () => {
  prints(aether(), `${FIB}print(fib(10))`, '55');
  prints(aether(), `fn sum(items: List<Int>) -> Int
fn sum([]) { 0 }
fn sum([first | rest]) { first + sum(rest) }
print(sum([1, 2, 3]), sum([]))`, '6 0');
  prints(aether(), `fn sign(n: Int) -> String
fn sign(n) when n > 0 { "+" }
fn sign(0) { "0" }
fn sign(_) { "-" }
print(sign(5), sign(0), sign(-5))`, '+ 0 -');
  prints(aether(), `fn swap(pair: (Int, String)) -> (String, Int)
fn swap((a, b)) { (b, a) }
print(swap((1, "x")))`, '("x", 1)');
  // Several arguments, and a body over several lines.
  prints(aether(), `fn join(items: List<String>, between: String) -> String
fn join([], _) { "" }
fn join([last], _) { last }
fn join([first | rest], between) {
  let more = join(rest, between)
  first + between + more
}
print(join(["a", "b", "c"], "-"))`, 'a-b-c');
});

test('versions work with everything else a function can do', () => {
  prints(aether(), `fn first<T>(items: List<T>) -> Option<T>
fn first([]) { None }
fn first([x | _]) { Some(x) }
print(first([7]), first(["a"]))`, 'Some(7) Some("a")');
  prints(aether(), `fn greet(name: String, sign: String = "!") -> String
fn greet("", _) { "nobody" }
fn greet(name, sign) { name + sign }
print(greet("Ada"), greet(""), greet(sign: "?", name: "Linus"))`, 'Ada! nobody Linus?');
  prints(aether(), `${FIB}print([5, 6] |> map(fib))`, '[5, 8]');
  prints(aether(), `async fn load(id: Int) -> String
fn load(0) { "none" }
fn load(id) { sleep(1)
 str(id) }
print(await load(0), await load(4))`, 'none 4');
  prints(aether(), `struct Box { size: Int }
impl Box {
  fn plus(self, n: Int) -> Int
  fn plus(self, 0) { self.size }
  fn plus(self, n) { self.size + n }
}
print(Box { size: 3 }.plus(0), Box { size: 3 }.plus(2))`, '3 5');
  prints(aether(), `fn outer(n: Int) -> Int {
  fn twice(n: Int) -> Int
  fn twice(0) { 0 }
  fn twice(n) { n * 2 }
  twice(n) + twice(0)
}
print(outer(4))`, '8');
  // Numbers become Float where the types say so, before a version is chosen.
  prints(aether(), `fn half(x: Float) -> Float
fn half(0.0) { 0.0 }
fn half(x) { x / 2 }
print(half(3), half(0))`, '1.5 0.0');
});

test('another number of parameters is another function', () => {
  const code = `fn total(items: List<Int>) -> Int { total(items, 0) }
fn total(items: List<Int>, sum: Int) -> Int
fn total([], sum) { sum }
fn total([n | rest], sum) { total(rest, sum + n) }
`;
  prints(aether(), `${code}print(total([1, 2, 3]), [1, 2] |> total(10), [1, 2] |> total)`, '6 13 3');
  prints(aether(), `${code}print(map([[1], [2, 3]], total))`, '[1, 5]');
  fails(aether(), `${code}print(total([1], 2, 3))`, 'check', /`total` takes 1 or 2 arguments, got 3/);
  fails(aether(), `${code}print(total([1], "a"))`, 'check', /`sum` in `total` expects Int, got String/);
  fails(aether(), 'fn a(x: Int) -> Int { x }\nfn a(x: Int, y: Int = 1) -> Int { y }\nprint(a(1))', 'check', /`a` is defined twice, and some calls would fit both/);
  const relay = preset('relay');
  prints(relay, 'def total(items), do: total(items, 0)\ndef total([], sum), do: sum\ndef total([n | rest], sum), do: total(rest, sum + n)\nprint(total([1, 2, 3]))', '6');
  fails(relay, 'def a(x), do: x\ndef a(x, y), do: y\nprint(a(1, 2, 3))', 'runtime', /a takes 1 or 2 arguments, got 3/);
});

test('versions have to cover every case, and each has to be reachable', () => {
  const bad = (code, message, over) => fails(aether(over), code, 'check', message);
  bad('fn f(n: Int) -> Int\nfn f(0) { 0 }\nfn f(1) { 1 }', /`f` is not exhaustive: `f\(_\)` not covered/);
  bad('fn f(n: Int) -> Int\nfn f(n) when n > 0 { n }', /`f\(_\)` not covered/);
  bad('fn f(a: List<Int>, b: Bool) -> Int\nfn f([], _) { 0 }\nfn f([_ | _], true) { 1 }', /`f\(\[_ \| _\], false\)` not covered/);
  bad('fn f(a: List<Int>) -> Int\nfn f([]) { 0 }\nfn f([_, _ | _]) { 1 }', /`f\(\[_\]\)` not covered/);
  bad('fn f(a: Option<Option<Int>>) -> Int\nfn f(None) { 0 }\nfn f(Some(None)) { 1 }', /`f\(Some\(Some\)\)` not covered/);
  bad('fn f(n: Int) -> Int\nfn f(n) { n }\nfn f(1) { 1 }', /this never runs/);
  bad('fn f(b: Bool) -> Int\nfn f(true) { 1 }\nfn f(false) { 0 }\nfn f(_) { 2 }', /this never runs/);
  bad('fn f(n: Int) -> Int\nfn f("a") { 0 }\nfn f(_) { 1 }', /this is Int, which is never String/);
  bad('fn f(n: Int) -> Int\nfn f([]) { 0 }\nfn f(_) { 1 }', /this is Int, which is never a list/);
  bad('fn f(n: Int) -> Int\nfn f((a, b)) { 0 }\nfn f(_) { 1 }', /this is Int, which is never a tuple/);
  bad('fn f(n: Int) -> Int\nfn f(Some(x)) { 0 }\nfn f(_) { 1 }', /this is Int, which is never Some/);
  bad('fn f(n: Int) -> Int\nfn f(0) { "a" }\nfn f(_) { 1 }', /`f` expects Int, got String/);
  bad('fn f(n: Int) -> Int\nfn f(n) when n { 1 }\nfn f(_) { 1 }', /condition must be Bool, got Int/);
  bad('fn f(p: (Bool, Bool)) -> Int\nfn f((true, _)) { 1 }\nfn f((_, true)) { 1 }', /`f\(\(false, false\)\)` not covered/);
  bad('fn f(0) { 0 }\nfn f(n) { n }', /`f` needs its types in a line above its versions/);
  bad('fn f(n) { n }', /`n` in `f` needs a type/);
  prints(aether({ inference: 'full' }), 'fn f(0) { 0 }\nfn f(n) { n }\nprint(f(3))', '3');
  // The same rules hold for match.
  bad('let a = match Some(2) {\n  Some(n) when n > 5 => 1\n  None => 0\n}', /`Some` not covered/);
  bad('let a = match [1] {\n  [] => 1\n  [_] => 0\n}', /`\[_, _ \| _\]` not covered/);
  prints(aether(), 'let a = match Ok(Some(1)) {\n  Ok(Some(n)) => n\n  Ok(None) => 0\n  Err(_) => 2\n}\nprint(a)', '1');
  // Without types the same mistakes show while running.
  fails(preset('relay'), 'def f(0), do: 0\nprint(f("a", 1))', 'runtime', /f takes 1 argument, got 2/);
  fails(preset('relay'), 'def f(0), do: 0\nprint(f([1]))', 'runtime', /no version of `f` takes \(\[1\]\)/);
});

test('variants without fields are values, and names in a pattern are unique', () => {
  const cfg = aether({ dataModel: 'adt', construct: 'order' });
  const shapes = 'type Shape =\n  | Circle(r: Int)\n  | Dot\n';
  prints(cfg, `${shapes}fn size(s: Shape) -> Int\nfn size(Circle(r)) { r }\nfn size(Dot) { 0 }\nprint(size(Circle(4)), size(Dot), size(Dot()), Dot == Dot)`, '4 0 0 true');
  prints(cfg, `${shapes}let n = match Dot {\n  Dot => 1\n  Circle(r) => r\n}\nprint(n, Dot)`, '1 Dot');
  fails(cfg, `${shapes}fn size(s: Shape) -> Int\nfn size(Circle(r)) { r }`, 'check', /`size\(Dot\)` not covered/);
  fails(cfg, 'fn f(a: Int, b: Int) -> Bool\nfn f(x, x) { true }', 'syntax', /`x` stands for two parts of this pattern/);
  fails(cfg, 'let n = match (1, 2) {\n  (a, a) => 1\n}', 'syntax', /`a` stands for two parts/);
  fails(preset('sema'), '(print (match [1 2] [[a a] 1] [_ 0]))', 'syntax', /`a` stands for two parts/);
});

test('the types of versions are written once', () => {
  const bad = (code, message, over) => fails(aether(over), code, 'syntax', message);
  bad('fn f(0: Int) -> Int { 0 }', /types go in a line of their own above/);
  bad('fn f(n: Int) -> Int { 0 }\nfn f(n: Int) -> Int { n }', /`f` has several versions, so its types go in a line of their own above/);
  bad('fn f(n: Int) -> Int\nfn f(0) { 0 }\nfn f(n: Int) { n }', /`f` has its types in the line above/);
  bad('fn f(0) { 0 }\nfn f(n: Int) -> Int\nfn f(n) { n }', /goes above its first version/);
  bad('fn f(n: Int) -> Int\nprint(1)', /`f` only has a line with its types/);
  bad('fn f(0) { 0 }\nfn g() { 1 }\nfn f(n) { n }', /the versions of `f` have to stand together/);
  bad('pub fn f(0) { 0 }\nfn f(n) { n }', /every version of `f` has to start the same way/);
  bad('fn f(n) if n > 0 { 0 }\nfn f(n) { n }', /conditions on a pattern start with `when`/);
  bad('fn f([a, ..b]) { 0 }\nfn f(_) { 1 }', /a list with a rest looks like `\[first \| rest\]`/);
  bad('fn f(0) { 0 }\nfn f(_) { 1 }', /parameters in Aether have names/, { fnClauses: 'one' });
  bad('fn f(n) when n > 0 { 0 }', /functions in Aether have one body/, { fnClauses: 'one' });
  bad('let a = match 1 {\n  n when n > 0 => 1\n  _ => 0\n}', /patterns in Aether have no conditions/, { armGuard: 'none' });
});

test('a function fits on one line in the way of its language', () => {
  prints(aether(elixir), 'fn double(n: Int) Int, do: n * 2\nprint(double(4))', '8');
  prints(aether({ ...elixir, blocks: 'indent' }), 'fn double(n: Int) Int: n * 2\nprint(double(4))', '8');
  prints(aether({ blocks: 'indent', returnArrow: 'colon' }), 'fn double(n: Int): Int: n * 2\nfn wrap(n: Int): Some(n)\nprint(double(4), wrap(1))', '8 Some(1)');
  prints(aether({ shortFn: 'equals' }), 'fn double(n: Int) -> Int = n * 2\nprint(double(4))', '8');
  prints(aether({ shortFn: 'equals', assignOp: ':=' }), 'fn double(n: Int) -> Int := n * 2\nprint(double(4))', '8');
  prints(aether({ shortFn: 'arrow' }), 'fn double(n: Int) -> Int => n * 2\nprint(double(4))', '8');
  // The expression is the result, so an explicit language needs no return either.
  prints(aether({ shortFn: 'equals', returnStyle: 'explicit' }), 'fn double(n: Int) -> Int = n * 2\nprint(double(4))', '8');
  prints(aether({ ...elixir, returnStyle: 'explicit' }), 'fn double(n: Int) Int, do: return n * 2\nprint(double(4))', '8');
  prints(aether({ shortFn: 'equals' }), 'fn name(n: Int) -> String = match n {\n  0 => "none"\n  _ => "some"\n}\nprint(name(0))', 'none');
  const bad = (code, message, over) => fails(aether(over), code, 'syntax', message);
  bad('fn double(n: Int) Int = n * 2', /fit on one line as `fn double\(n\), do: n \* 2`/, elixir);
  bad('fn double(n: Int) -> Int => n * 2', /fit on one line as `fn double\(n\) = n \* 2`/, { shortFn: 'equals' });
  bad('fn double(n: Int) -> Int = n * 2', /always have a block/, { shortFn: 'none' });
  bad('fn a() -> Int = 1 fn b() -> Int = 2', /unexpected `fn`/, { shortFn: 'equals' });
});

test('one sign takes a list apart and puts it together', () => {
  const doubled = (open) => `fn double(items: List<Int>) -> List<Int>\nfn double([]) { [] }\nfn double([n${open}rest]) { [n * 2${open}double(rest)] }\nprint(double([1, 2]), [0${open}[1]])`;
  prints(aether(), doubled(' | '), '[2, 4] [0, 1]');
  prints(aether({ listPattern: 'spread' }), doubled(', ..'), '[2, 4] [0, 1]');
  prints(aether({ comprehension: 'bar' }), `${doubled(' | ')}\nprint([n | n <- [1, 2]])`, '[2, 4] [0, 1]', '[1, 2]');
  fails(aether(), 'print([1 | 2])', 'check', /the rest of a list has to be a list, not Int/);
  fails(preset('relay'), 'print([1 | 2])', 'runtime', /the rest of a list has to be a list, not Int/);
});

test('versions with types in front, and with parentheses', () => {
  prints(aether({ typeSyntax: 'prefix' }), 'fn size(Option<Int> n) -> Int\nfn size(None) { 0 }\nfn size(Some(n)) { n }\nfn twice(Int n) -> Int { n * 2 }\nprint(size(None), size(Some(4)), twice(2))', '0 4 4');
  const lisp = preset('sema', { fnClauses: 'clauses' });
  prints(lisp, '(defn sum [[]] 0)\n(defn sum [[first | rest]] (+ first (sum rest)))\n(print (sum [1 2 3]))', '6');
  prints(lisp, '(defn sign [n] when (> n 0) "+")\n(defn sign [_] "-")\n(print (sign 1) (sign -1))', '+ -');
  prints(lisp, '(defn swap [(values a b)] (values b a))\n(print (swap (values 1 2)) [1 | [2]])', '(2, 1) [1, 2]');
  prints(preset('sema', { listPattern: 'spread', armGuard: 'if' }), '(print (match [1 2] [[a ..more] if (> a 0) more] [_ []]))', '[2]');
  fails(lisp, '(defn f [0] 0)\n(print (f 1))', 'runtime', /no version of `f` takes \(1\)/);
});

test('modules share functions with versions', () => {
  const files = (use) => `// file: src/main.ae\nimport "./numbers"\n\nfn main() {\n  ${use}\n}\n\n// file: src/numbers.ae\npub fn sum(items: List<Int>) -> Int { sum(items, zero()) }\npub fn sum(items: List<Int>, start: Int) -> Int\nfn sum([], start) { start }\nfn sum([items | rest], start) when items > zero() { sum(rest, start + items) }\nfn sum([_ | rest], start) { sum(rest, start) }\n\nfn zero() -> Int { 0 }\n`;
  const cfg = aether({ entryPoint: 'main' });
  prints(cfg, files('print(numbers.sum([1, -5, 2]), numbers.sum([1], 9))'), '3 10');
  fails(cfg, files('print(numbers.sum())'), 'check', /`sum` takes 1 or 2 arguments, got 0/);
});

test('handlers have versions as well', () => {
  const cfg = aether({ concurrency: 'actors', actorForm: 'server', handlers: 'split', actorAddress: 'ref', onCrash: 'stop', downStyle: 'handler' });
  const counter = (more = '') => `server Counter {
  state count: Int = 0

  cast Add(n: Int)
  cast Add(0) { print("nothing") }
  cast Add(n) when n < 0 { print("less") }
  cast Add(n) { next count = count + n }

  call Total(unit: Option<String>) -> String
  call Total(None) { str(count) }
  call Total(Some(unit)) { str(count) + unit }
${more}}
let c = spawn Counter()
`;
  prints(cfg, `${counter()}c ! Add(0)\nc ! Add(-1)\nc ! Add(4)\nprint(c !? Total(None), c !? Total(Some(" km")))`, 'nothing', 'less', '4 4 km');
  fails(cfg, `${counter()}c ! Add("a")`, 'check', /expects Int, got String/);
  fails(cfg, counter().replace('  cast Add(n) { next count = count + n }\n', ''), 'check', /`Add` is not exhaustive: `Add\(_\)` not covered/);
  fails(cfg, counter('  cast Add(a, b) { print(1) }\n'), 'check', /`a` in `Add` needs a type/);
  prints(cfg, `server Job { cast Go() { panic("boom") } }
server Boss {
  cast Start() { let job = spawn Job()
    monitor job
    job ! Go() }
  down(_, "normal") { print("done") }
  down(_, reason) { print("failed:", reason) }
}
let boss = spawn Boss()
boss ! Start()
sleep(5)`, '[Job crashed: boom. Stopped]', 'failed: boom');
  // Messages that arrive are chosen by condition too.
  const bare = aether({ concurrency: 'actors', actorForm: 'process', actorAddress: 'ref', onCrash: 'stop', monitoring: 'none' });
  const actor = (arms) => `actor Gate {\n  message Pass(n: Int)\n  receive {\n${arms}\n  }\n}\nlet gate = spawn Gate()\ngate ! Pass(5)\nsleep(1)`;
  prints(bare, actor('    Pass(n) when n > 3 => print("high")\n    Pass(_) => print("low")'), 'high');
  fails(bare, actor('    Pass(n) when n > 3 => print("high")'), 'check', /receive is not exhaustive: `Pass`/);
});

test('every way to write functions survives printing and parsing in every language', () => {
  const rnd = seeded(11);
  const Int = T('Int'), Ints = T('List', Int), Str = T('String');
  for (let round = 0; round < 60; round++) {
    const base = randomConfig('', rnd);
    for (const blocks of ['braces', 'indent', 'keywords', 'sexpr']) for (const shortFn of ['block', 'equals', 'arrow', 'none']) {
      const cfg = { ...base, blocks, shortFn, fnClauses: 'clauses' };
      const guarded = cfg.armGuard !== 'none';
      const program = finishProgram([
        versions('count', [param('items', Ints)], Int, [[[pList([])], num(0)], [[pList([pWild()], pBind('rest'))], bin('+', num(1), call('count', id('rest')))]], { vis: 'pub' }),
        versions('pick', [param('pair', T('Tuple', Int, Str)), param('other', Int)], Int, [
          [[N('PTuple', { items: [pLit(0), pWild()] }), pBind('other')], id('other')],
          ...(guarded ? [[[N('PTuple', { items: [pBind('n'), pLit('x')] }), pBind('other')], bin('+', id('n'), id('other')), bin('>', id('n'), id('other'))]] : []),
          [[N('PTuple', { items: [pBind('n'), pWild()] }), pWild()], id('n')],
        ]),
        versions('size', [param('items', Ints)], Str, [[[pList([])], str('none')], [[pList([pWild()])], str('one')], [[pWild()], str('many')]]),
        fn('put', [param('n', Int), param('items', Ints)], Ints, [N('List', { items: [id('n'), num(0)], rest: id('items') })], { vis: 'pub' }),
        ...(cfg.entryPoint === 'main' ? [fn('main', [], null, body(), { vis: 'plain' })] : body()),
      ], cfg);
      const code = printFile(program, cfg);
      const { error, output } = run(code, cfg);
      const context = `${error?.message} (line ${error?.line})\n${JSON.stringify(cfg)}\n${code}`;
      assert.equal(error, null, context);
      assert.deepEqual(output, ['3 0', `5 ${guarded ? 11 : 8} 2`, 'none one many', '[7, 0, 1]'], context);
    }
  }
  function body() {
    return [
      letb('three', call('count', list(num(1), num(2), num(3))), Int),
      print(id('three'), call('count', list())),
      print(call('pick', tuple(num(0), str('x')), num(5)), call('pick', tuple(num(8), str('x')), num(3)), call('pick', tuple(num(2), str('y')), num(1))),
      print(call('size', list()), call('size', list(num(1))), call('size', list(num(1), num(2)))),
      print(call('put', num(7), list(num(1)))),
    ];
  }
});

test('a field with a capital after `:` is a value, and not a type of a module', () => {
  const c = preset('pyra', { typing: 'static', typeSyntax: 'prefix', returnArrow: 'colon', shortFn: 'block', visibility: 'capitalized', dataModel: 'struct_trait', fnClauses: 'clauses', matching: 'match' });
  const program = parse('def f(card): card.Name\n', c);
  assert.ok(program.body[0].body, 'it has a body');
});
