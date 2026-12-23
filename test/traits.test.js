import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { hasTraits } from '../public/js/core/schema.js';

/** Functions that many types have, for languages whose values have no methods: `traits: impl`. */
const cfg = (over = {}) => preset('aether', { dataModel: 'adt', productForm: 'struct', construct: 'names', traits: 'impl', callStyle: 'positional', libraryCalls: 'function', ...over });

const SHAPES = `trait Shape {
  fn area(shape: Self) -> Int
  fn label(shape: Self) -> String
}
struct Circle { r: Int }
struct Square { side: Int }
struct Dot { x: Int }
impl Shape for Circle {
  fn area(circle) { 3 * circle.r * circle.r }
  fn label(_) { "circle" }
}
impl Shape for Square {
  fn area(Square(side:)) { side * side }
  fn label(_) { "square" }
}
fn describe<T: Shape>(shape: T) -> String { Shape.label(shape) + " " + toString(Shape.area(shape)) }
`;
const works = (code, ...lines) => prints(cfg(), SHAPES + code, ...lines);
const wrong = (code, message, over) => fails(cfg(over), SHAPES + code, 'check', message);

test('the type of the value decides which impl runs', () => {
  works('print(Shape.area(Circle(r: 2)), Shape.area(Square(side: 3)))', '12 9');
  works('Circle(r: 1) |> Shape.label |> print', 'circle');
  works('print(describe(Square(side: 4)))', 'square 16');
  works('print([Circle(r: 1), Circle(r: 2)] |> map(Shape.area))', '[3, 12]');
});

test('types that come with the language, and those that hold others', () => {
  const more = `impl Shape for Int {
  fn area(n) { n }
  fn label(_) { "number" }
}
impl Shape for List<T: Shape> {
  fn area(items) { items |> map(Shape.area) |> sum }
  fn label(items) { "list of " + toString(length(items)) }
}
`;
  works(`${more}print(describe(5), describe([1, 2]), describe([[Circle(r: 1)], []]))`, 'number 5 list of 2 3 list of 2 3');
  wrong(`${more}describe([Dot(x: 1)])`, /`describe` does not work with List<Dot>: there is no `impl Shape for Dot`/);
  wrong(`${more}describe("x")`, /no `impl Shape for String`/);
});

test('versions, self in other places and types that are written twice', () => {
  prints(cfg(), `trait Grow {
  fn grow(by: Int, value: Self) -> Self
  fn all(value: Self) -> List<Self>
}
type Size = Small | Large(n: Int)
impl Grow for Size {
  fn grow(by: Int, value: Size) -> Size
  fn grow(by, Small) { Large(n: by) }
  fn grow(by, Large(n:)) { Large(n: n + by) }
  fn all(value: Self) -> List<Self> { [value, Grow.grow(1, value)] }
}
print(Grow.all(Grow.grow(2, Small)))`, '[Large(2), Large(3)]');
});

test('an impl has what the trait lists, and nothing else', () => {
  wrong('impl Shape for Dot { fn area(d) { 1 } }', /`Dot` is no `Shape` yet: it has no `label`/);
  wrong('impl Shape for Dot { fn area(d) { 1 }\n fn label(d) { "" }\n fn more(d) { 1 } }', /`Shape` has no `more`. It lists `area`, `label`/);
  wrong('impl Shape for Dot { fn area(d, e) { 1 }\n fn label(d) { "" } }', /`area` takes 1 argument in `Shape`, and 2 in `Dot`/);
  wrong('impl Shape for Dot { fn area(d) { "no" }\n fn label(d) { "" } }', /`area`.*Int, got String/);
  wrong('impl Shape for Dot { fn area(d: Circle) { 1 }\n fn label(d) { "" } }', /`shape` is Dot in `Shape`, not Circle/);
  wrong('impl Shape for Dot { fn area(d) -> String { "" }\n fn label(d) { "" } }', /what `area` gives is Int in `Shape`, not String/);
  wrong('impl Shape for Circle { fn area(d) { 1 }\n fn label(d) { "" } }', /`Circle` has two impls of `Shape`/);
  wrong('impl Sharp for Dot { fn area(d) { 1 } }', /no trait called `Sharp`/);
  wrong('impl Shape for Nope { fn area(d) { 1 }\n fn label(d) { "" } }', /no type called `Nope`/);
  wrong('impl Shape for List<Int> { fn area(d) { 1 }\n fn label(d) { "" } }', /`Int` is a type/);
  wrong('impl Shape for List { fn area(d) { 1 }\n fn label(d) { "" } }', /`List` takes 1 type, not 0/);
  wrong('impl Dot { fn area(d) { 1 } }', /An impl belongs to a trait/);
});

test('what a trait can list', () => {
  const bad = (body, message) => fails(cfg(), `trait A { ${body} }`, 'check', message);
  bad('fn a(n: Int) -> Int', /`A.a` needs a parameter of type `Self`/);
  bad('fn a(self) -> Int', /values have no methods/);
  bad('fn a(n) -> Int', /`n` in `A.a` needs a type/);
  bad('fn a<U>(n: Self, u: U) -> Int', /no type parameters/);
  bad('fn a(n: Self)\n fn a(n: Self)', /lists `a` twice/);
  fails(cfg(), 'trait Ord { fn a(n: Self) }', 'check', /built into/);
});

test('mistakes where a trait is used', () => {
  wrong('print(Shape.area(Dot(x: 1)))', /`Shape.area` does not work with Dot: there is no `impl Shape for Dot`/);
  wrong('fn f<T>(x: T) -> Int { Shape.area(x) }', /T: Shape/);
  wrong('print([Dot(x: 1)] |> map(Shape.area))', /does not work with Dot/);
  wrong('fn f(x: Shape) -> Int { 1 }', /`Shape` is a trait, and not a type of a value.*T: Shape/);
  wrong('print(area(Circle(r: 1)))', /`area` belongs to the trait `Shape`: write `Shape.area`/);
  fails(cfg(), `${SHAPES}print(Shape.size(Circle(r: 1)))`, 'link', /trait `Shape` has no `size`. It lists `area`, `label`/);
  fails(cfg(), `${SHAPES}print(Circle(r: 1).area())`, 'check', /./);
  fails(cfg({ traits: 'none' }), 'trait A { fn a(n: Self) }', 'syntax', /One function for many types/);
});

test('a shape that is a type of its own has one impl', () => {
  const start = 'trait A { fn a(x: Self) -> Int }\nstruct P { n: Int }\nstruct Q { n: Int }\ntype PQ = P | Q\nimpl A for PQ { fn a(x) { x.n } }\n';
  const listed = cfg({ shapeForm: 'types' });
  prints(listed, `${start}print(A.a(P(n: 4)))`, '4');
  fails(listed, `${start}impl A for P { fn a(x) { 1 } }`, 'check', /`P` is a shape of `PQ`, and both/);
});

test('traits in several files', () => {
  const file = (name, text) => `// file: src/${name}.ae\n${text}\n`;
  const shapes = file('shapes', 'pub trait Shape { fn area(x: Self) -> Int }\ntrait Hidden { fn h(x: Self) -> Int }\npub struct Dot { n: Int }\npub fn twice<T: Shape>(x: T) -> Int { Shape.area(x) * 2 }');
  const rooms = file('rooms', 'import "./shapes"\npub struct Room { n: Int }\nimpl Shape for Room { fn area(r) { r.n } }');
  const main = (text) => file('main', `import "./rooms"\nimport "./shapes"\n${text}`);
  prints(cfg(), shapes + rooms + main('let r = rooms.Room(n: 4)\nprint(Shape.area(r), shapes.twice(r))'), '4 8');
  const bad = (code, message) => fails(cfg(), code, 'link', message);
  bad(shapes + rooms + main('print(shapes.Shape.area(rooms.Room(n: 4)))'), /goes by its own name, as in `Shape.area`/);
  bad(shapes + rooms + main('print(Hidden.h(1))'), /`Hidden` is private to module `shapes`/);
  bad(shapes + rooms + main('impl Shape for Dot { fn area(r) { 1 } }'), /stands with its trait or with its type: in module `shapes`/);
  bad(shapes + rooms + file('main', 'import "./rooms"\nprint(Shape.area(1))'), /belongs to module `shapes` and is not imported here/);
});

test('every language that has traits writes, reads and runs them', () => {
  let seen = 0;
  for (const base of configurations(150, 5)) {
    const c = { ...base, dataModel: 'adt', traits: 'impl' };
    if (!hasTraits(c)) continue;
    seen++;
    const code = generateCode('data', c);
    const { error, output } = run(code, c);
    assert.equal(error, null, `${error?.message} on line ${error?.line}\n${code}`);
    assert.match(output.at(-1), /^Titles: .*Visa$/);
    if (seen % 20 === 0) assert.match(markdownSpec(c), /which impl runs/);
  }
  assert.ok(seen > 100, String(seen));
});
