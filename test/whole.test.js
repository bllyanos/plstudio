import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { wholeSign } from '../public/js/core/schema.js';

/** A name for a whole value next to the pattern that takes it apart: `wholePattern`. */
const cfg = (over = {}) => preset('aether', { matching: 'match', matchArrow: 'thin', fnClauses: 'clauses', wholePattern: 'as', entryPoint: 'top', callStyle: 'positional', dataModel: 'adt', listPattern: 'bar', armGuard: 'when', ...over });

const SHAPES = `type Shape = Circle(radius: Int) | Square(side: Int) | Dot
fn grown(shape: Shape) -> Shape
fn grown(Circle(radius: r) as old) when r > 9 { old }
fn grown(Circle(radius: r)) { Circle(radius: r * 2) }
fn grown(other) { other }
`;
const equals = (text) => text.replaceAll(' as ', ' = ');

test('a name for the whole value, next to its parts', () => {
  const text = `${SHAPES}print(grown(Circle(radius: 2)), grown(Circle(radius: 10)), grown(Dot))
match [1, 2, 3] {
  [a | [b | _] as rest] as all -> print(a, b, rest, all)
  _ -> print("else")
}`;
  const out = ['Circle(4) Circle(10) Dot', '1 2 [2, 3] [1, 2, 3]'];
  const plain = (c, code) => prints(c, code, ...out);
  plain(cfg(), text);
  plain(cfg({ wholePattern: 'equals' }), equals(text));
});

test('a binding can have one with `as`, and `=` keeps its meaning there', () => {
  const start = 'struct Point { x: Int, y: Int }\nlet p = Point(x: 1, y: 2)\n';
  const c = { dataModel: 'struct_trait' };
  prints(cfg(c), `${start}let Point(x: a, y: b) as q = p\nprint(a + b, q == p)`, '3 true');
  prints(cfg({ ...c, wholePattern: 'equals' }), `${start}let Point(x: a, y: b) = p\nprint(a + b)`, '3');
});

test('it is checked like the pattern in it', () => {
  const wrong = (text, where, message, over) => fails(cfg(over), SHAPES + text, where, message);
  wrong('match grown(Dot) {\n  Circle(radius: r) as c -> print(r, c)\n  Dot -> print("dot")\n}', 'check', /Square/);
  wrong('match grown(Dot) {\n  Dot as d -> print(d)\n  Dot -> print("dot")\n  other -> print(other)\n}', 'check', /never runs/);
  wrong('match grown(Dot) {\n  Circle(radius: r) as c -> print(r + c)\n  other -> print(other)\n}', 'check', /Shape/);
  wrong('match 1 {\n  n as m -> print(n, m)\n}', 'syntax', /one name is enough/);
  wrong('match Some(1) {\n  Some(n) as n -> print(n)\n  None -> print(0)\n}', 'syntax', /`n` stands for two parts/);
  wrong('match Some(1) {\n  Some(n) = m -> print(n, m)\n  None -> print(0)\n}', 'syntax', /stands after `as`/);
  fails(cfg({ wholePattern: 'none' }), 'match Some(1) {\n  Some(n) as m -> print(n, m)\n  None -> print(0)\n}', 'syntax', /have no name for the whole value/);
});

test('every language that has it describes it', () => {
  let seen = 0;
  for (const base of configurations(200, 17)) {
    for (const wholePattern of ['as', 'equals']) {
      const c = { ...base, wholePattern };
      if (!wholeSign(c)) continue;
      if (++seen % 20 === 0) assert.match(markdownSpec(c), /also names the whole value/);
    }
  }
  assert.ok(seen > 100, String(seen));
});
