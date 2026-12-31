import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { parse } from '../public/js/core/parser.js';
import { printFile } from '../public/js/core/printer.js';
import { hasPatterns, normalizeConfig, splitsPatterns } from '../public/js/core/schema.js';
import { markdownSpec } from '../public/js/core/spec.js';

/** One branch for several patterns: `orPattern`. And what else was found when somebody wrote programs with it. */
const own = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const cfg = (over = {}) => preset('aether', { matching: 'match', matchArrow: 'thin', fnClauses: 'clauses', wholePattern: 'as', orPattern: 'or', entryPoint: 'top', callStyle: 'positional', dataModel: 'adt', listPattern: 'bar', armGuard: 'when', ...over });
const main = (text) => `import io\nimport lists\nfn main() do\n  ${text.replaceAll('\n', '\n  ')}\nend\n`;
const wrong = (text, where, message, line) => fails(own, main(text), where, message, line);
const good = (text, ...lines) => prints(own, main(text), ...lines);

const SHAPES = `type Shape = Circle(radius: Int, name: String) | Ball(name: String, weight: Int) | Dot | Line(to: (Int, Int))
fn title(shape: Shape) -> String
fn title(Circle(name: n, radius: _) or Ball(name: n, weight: _)) { n }
fn title(Dot or Line(to: _)) { "nothing" }
`;

test('one branch takes several patterns, at any depth', () => {
  prints(cfg(), `${SHAPES}print(title(Circle(radius: 1, name: "c")), title(Ball(name: "b", weight: 2)), title(Dot), title(Line(to: (1, 2))))
fn small(n: Int) -> Bool
fn small(1 or 2 or -3) { true }
fn small(_) { false }
print(small(1), small(-3), small(3))
fn first(list: List<Option<Int>>) -> Int {
  match list {
    [None or Some(0), Some(n)] or [Some(n), None or Some(0)] -> n
    [Some(1 or 2), Some(1 || 2)] as all -> len(all)
    _ -> -1
  }
}
print(first([None, Some(4)]), first([Some(5), Some(0)]), first([Some(1), Some(2)]), first([]))
`, 'c b nothing nothing', 'true true false', '4 5 2 -1');
});

test('the condition is asked again for the other side', () => {
  good(`match (Some("ab"), Some("long")) do
  (Some(t), _) or (_, Some(t)) when t == "long" -> io.print(t)
  _ -> io.print("none")
end`, 'long');
});

test('a binding can have one if its sides leave nothing out', () => {
  good('r: Result[Int, Int] = Err(2)\nOk(n) or Err(n) = r\nio.print(n)', '2');
  wrong('r = Some(Some(1))\nSome(None) or Some(Some(_)) = r', 'check', /may not fit/);
  const loose = cfg({ typing: 'dynamic' });
  prints(loose, 'let Ok(n) or Err(n) = Err(3)\nprint(n)', '3');
  fails(loose, 'let Ok(Some(n)) or Err(n) = Err(3)\nprint(n)', 'check', /may not fit/);
});

test('it covers what its sides cover', () => {
  good('match true do\n  true or false -> io.print(1)\nend', '1');
  wrong('match Some(1) do\n  Some(1 or 2) or None as x -> io.print(x)\nend', 'check', /^match is not exhaustive: `Some` not covered/);
  wrong('match true do\n  true or false -> io.print(1)\n  _ -> io.print(2)\nend', 'check', /^this never runs, because what stands above covers it already/, 6);
  wrong('match 1 do\n  1 or 2 -> io.print(1)\n  2 or 3 -> io.print(3)\n  _ -> io.print(2)\nend', 'check', /^a part of this never fits, because what stands before it covers it already/, 6);
  wrong('match 1 do\n  1 or 1 -> io.print(1)\n  _ -> io.print(2)\nend', 'check', /^a part of this never fits/);
  wrong('match (1, 2) do\n  (1, _) or (_, 1) when true -> io.print(1)\nend', 'check', /^match is not exhaustive/);
  const many = Array(10).fill('(1 or 2)').join(', ').replace(/[()]/g, '');
  wrong(`match (${Array(10).fill(1).join(', ')}) do\n  (${many}) -> io.print(1)\n  _ -> io.print(2)\nend`, 'check', /this stands for more than 1000 patterns/);
});

test('both sides have the same names, with the same types', () => {
  wrong('match Some(1) do\n  Some(a) or None -> io.print(a)\nend', 'syntax', /^`a` stands on one side of `or` only/, 5);
  wrong('match (Some(1), Some("a")) do\n  (Some(x), _) or (_, Some(x)) -> io.print(x)\n  _ -> io.print(2)\nend', 'check', /^`x` is Int on one side of `or`, and String on another/);
  wrong('match 1 do\n  1 or 2 -> io.print(1)\n  n or n -> io.print(2)\nend', 'check', /^a part of this never fits/);
  wrong('match (1, 2) do\n  (a, a) or (a, _) -> io.print(a)\nend', 'syntax', /`a` stands for two parts/);
  wrong('match Some(1) do\n  Some(n) or Some(n) -> 1\n  None -> 2\nend', 'check', /./);
});

test('an actor can take several messages in one branch', () => {
  const c = cfg({ concurrency: 'actors', actorForm: 'process', messageSyntax: 'operator' });
  const actor = (arm) => `actor Printer {\n  message Text(s: String)\n  message Line(s: String)\n  message Other(n: Int)\n  receive {\n    ${arm}\n  }\n}\nlet p = spawn Printer()\np ! Line("a")\nsleep(1)`;
  prints(c, actor('Text(s) or Line(s) -> print(s)\n    Other(n) -> print(n)'), 'a');
  fails(c, actor('Text(s) or Other(s) -> print(s)\n    Line(s) -> print(s)'), 'check', /`s` is String on one side of `or`, and Int on another/);
  fails(c, actor('Text(s) or Line(s) -> print(s)'), 'check', /`Other` can arrive as well/);
});

test('languages without it say so, and every other one reads what it writes', () => {
  fails(cfg({ orPattern: 'none' }), 'match 1 {\n  1 or 2 -> print(1)\n  _ -> print(2)\n}', 'syntax', /have no `or`: write a branch for each/);
  assert.equal(normalizeConfig({ ...own, orPattern: undefined }).orPattern, 'none');
  const either = (...items) => ({ type: 'POr', items });
  const one = { type: 'PLiteral', value: 1 }, two = { type: 'PLiteral', value: 2 }, some = (p) => ({ type: 'PCtor', name: 'Some', args: [p] });
  let seen = 0;
  for (const base of configurations(150, 23)) {
    const c = { ...base, orPattern: 'or' };
    if (!splitsPatterns(c)) { assert.ok(!hasPatterns(c)); continue; }
    if (c.matching === 'if_only') continue;
    const tree = { type: 'Program', body: [{ type: 'Match', subject: { type: 'Ident', name: 'x' }, arms: [{ pattern: either(some(either(one, two)), { type: 'PWild' }), body: [{ type: 'Ident', name: 'x' }] }] }] };
    const text = printFile(tree, c);
    const strip = (n) => JSON.parse(JSON.stringify(n, (k, v) => (['loc', 'when'].includes(k) ? undefined : v)));
    const back = parse(text, c).body[0];
    assert.deepEqual(strip(back.arms[0].pattern), strip(tree.body[0].arms[0].pattern), text);
    if (++seen % 40 === 0) assert.match(markdownSpec(c), /is an or-pattern/);
  }
  assert.ok(seen > 100, String(seen));
});

test('in brackets it is `(or 1 2)`', () => {
  const c = cfg({ blocks: 'sexpr' });
  prints(c, '(match 2 [(or 1 2) (print "few")] [_ (print "many")])', 'few');
  prints(c, '(match (Some 2) [(as (or (Some 1) (Some 2)) x) (print x)] [_ (print "many")])', 'Some(2)');
  fails(c, '(match (Some 2) [(or (Some n) None) (print n)])', 'syntax', /`n` stands on one side/);
  fails(c, '(match 2 [(or 1) (print 1)] [_ (print 2)])', 'syntax', /at least two/);
});

test('after `as`, the variant is known', () => {
  const code = (body) => `import io
type S =
  | A(n: Int, all: List[Int])
  | B(n: Int)
  | C

fn f(s: S) S
${body}
fn f(s), do: s

fn main(), do: io.print(f(A(1, [])), f(B(1)))
`;
  prints(own, code('fn f(A(..) as a), do: a with (all: [a.n], n: 2)'), 'A(2, [1]) B(1)');
  fails(own, code('fn f(A(..) as a), do: a.x'), 'check', /^S has no field `x`/);
  fails(own, code('fn f(A(..) or B(..) as s) when s.all == [], do: s'), 'check', /^only A has `all`, so look first which S it is/);
  fails(own, code('fn f(B(..) as b) when b.all == [], do: b'), 'check', /^only A has `all`/);
  fails(own, code('fn f((A(..) as s) or (B(..) as s)) when s.all == [], do: s'), 'check', /^only A has `all`/);
});

test('a loop has to be able to come round', () => {
  const says = (word) => new RegExp(`^this loop ends after its first round, because \`${word}\``);
  wrong('for n in [1, 2] do\n  io.print(n)\n  return\nend', 'check', says('return'), 4);
  wrong('loop do\n  io.print(1)\n  break\nend', 'check', says('break'), 4);
  wrong('while true do\n  if 1 > 2 do return else break end\nend', 'check', says('return'));
  good('for n in [1, 2] do\n  if n > 1 do return end\n  io.print(n)\nend', '1');
  good('for n in [1, 2] do\n  if n == 1 do continue end\n  io.print(n)\n  return\nend', '2');
  good('loop do\n  for n in [1, 2] do\n    if n == 2 do break end\n    io.print(n)\n  end\n  if 1 < 2 do break end\nend', '1');
  fails(own, main('for n in [1, 2] do\n  panic("#{n}")\nend'), 'runtime', /1/);
  const sum = (body) => `import io\nactor Sum() do\n  state count: Int = 0\n  on Add(all: List[Int]) do\n    ${body}\n  end\nend\nfn main(), do: io.print(1)\n`;
  fails(own, sum('for n in all do\n      match n do\n        1 -> next with (count: 1)\n        _ -> next with (count: count + n)\n      end\n    end'), 'check', /^this loop ends after its first round, because `next` ends the whole handler\. Compute the new state first, for example with `lists\.reduce`, and write `next with \(\.\.\.\)` once, after it$/);
  fails(own, sum('next'), 'check', /^`next` also says how the state changes, as in `next with \(count: 1\)`\. If nothing changes, write `return`\. Only a handler with `from` can leave that out$/);
});

test('main can fail', () => {
  const { output, error, exitCode } = run('import io\ntype E = Bad(code: Int)\nfn main() Result[Void, E] do\n  io.print("a")\n  Err(Bad(3))\nend\n', own);
  assert.deepEqual([output, error.message, exitCode], [['a'], 'Bad(3)', 1]);
  assert.equal(run('fn main() Result[Void, String], do: Err("it ends here")\n', own).error.message, 'it ends here');
  prints(own, 'import io\nfn main() Result[Void, String] do\n  io.print(1)\n  Ok()\nend\n', '1');
  fails(own, 'fn main() Int, do: 1\n', 'check', /^`main` returns nothing, or `Result\[Void, String\]` if it can fail\. Nobody is there to look at Int$/);
  fails(own, 'fn main() Result[Int, String], do: Ok(1)\n', 'check', /Nobody is there to look at Result\[Int, String\]$/);
  fails(own, 'import files\nfn main() do\n  text = files.read("a")?\n  panic(text)\nend\n', 'check', /^`\?` leaves `main` with the error, so `main` has to return a Result, not nothing$/);
});

test('mistakes that many make are explained', () => {
  wrong('x = if true do 1 end\nio.print(x)', 'check', /^this `if` has no value if its condition is false, so it needs an `else`$/);
  wrong('io.print(if true do 1 end)', 'check', /needs an `else`$/);
  fails(own, 'fn f() Int, do: if true do 1 end\nfn main(), do: panic("#{f()}")\n', 'check', /needs an `else`$/);
  good('lists.for_each([1], n -> if n > 0 do io.print(n) end)', '1');
  wrong('match 1 do\n  1 | 2 -> 3\nend', 'syntax', /^`or` stands between two patterns: `1 or 2 -> \.\.\.`$/);
  fails(own, 'fn main() do\n  if a do\n    b\n  c\nend\n\nfn f() do\n  1\nend\n', 'syntax', /^this `if` seems to have no `end`, as the lines after it stand further left$/, 2);
  fails(own, 'fn main() do\n  x = 1\n\nfn f() do\n  1\nend\n', 'syntax', /^this `fn` seems to have no `end`/, 1);
  fails(own, 'fn main() do\n  x = 1\n', 'syntax', /to close the block opened on line 1/);
  const several = /^a branch with several lines needs a block: `\.\.\. -> do`, and `end` below its last line$/;
  wrong('match 1 do\n  1 ->\n    a = 2\n    a\n  _ -> 3\nend', 'syntax', several, 7);
  wrong('match 1 do\n  1 -> a = 2\n    f(a)\n  _ -> 3\nend', 'syntax', several, 6);
  fails(cfg(), 'match 1 {\n  1 -> print(1)\n    print(2)\n  _ -> print(3)\n}', 'syntax', /needs a block: `\.\.\. -> \{`, and `\}` below/);
  fails(own, 'type E = Num(Float)\nfn main(), do: 1\n', 'check', /^a field needs a name in front of its type: `Num\(value: Float\)`$/);
  fails(own, 'actor A() do\n  on Hi, do: return\nend\nregistry c: A\nfn main() do\n  spawn A() under b as c(1)\nend\n', 'syntax', /^the name comes before the supervisor: `spawn Room\(\) as rooms\("lobby"\) under pool`$/);
});
