import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCode, run } from '../public/js/core/engine.js';
import { expectedOutput } from '../public/js/core/programs.js';
import { grammarSections } from '../public/js/core/grammar.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { configurations, fails, preset, prints } from './helpers.js';

/** The settings about basic types and about the types a program declares. */
const a = (over = {}) => preset('aether', { interpolation: 'none', textUnit: 'codepoint', callStyle: 'positional', ...over });
const POINT = 'struct Point {\n  x: Int\n  y: Int\n}\n';
const SHAPE = 'enum Shape {\n  Circle(r: Int)\n  Rect(w: Int, h: Int)\n  Dot\n}\n';

// ---- numbers --------------------------------------------------------------
test('shapes can go without the names of their fields, and structs cannot', () => {
  const c = (over) => a({ construct: 'names', fieldNames: 'shapes', variants: 'type', ...over });
  const type = 'type Shape = Rect(w: Int, h: Int) | Dot\nfn area(s: Shape) -> Int {\n  match s {\n    Rect(w, h) => w * h\n    Dot => 0\n  }\n}\n';
  prints(c(), `${type}print(area(Rect(3, 4)), area(Rect(h: 2, w: 1)), area(Dot))`, '12 2 0');
  prints(c({ construct: 'braces' }), `${type}print(area(Rect(3, 4)))`, '12');
  fails(c(), `${type}print(area(Rect(3)))`, 'check', /Rect/);
  fails(c(), `${type.replace('Rect(w, h) => w * h', 'Rect(w) => w')}print(area(Dot))`, 'check', /`Rect` has 2 fields, got 1/);
  fails(c(), 'struct One { x: Int }\nprint(One(1).x)', 'check', /the fields of `One` are given by name/);
  fails(c({ fieldNames: 'always' }), `${type}print(1)`, 'check', /`Rect` is taken apart by name/);
});

test('Int and Float in one calculation', () => {
  const explicit = a({ numberMix: 'explicit' });
  prints(a(), 'let n = 3\nprint(n * 1.5, n == 3.0, max(n, 2.5))', '4.5 true 3.0');
  prints(explicit, 'let n = 3\nlet x = 1.5\nprint(x * 2, 2 * x, toFloat(n) * x, x > 1, -1 + x)', '3.0 3.0 4.5 true 0.5');
  fails(explicit, 'let n = 3\nprint(n * 1.5)', 'check', /Int and Float do not mix by themselves. Convert one of them, as in toFloat\(...\)/);
  fails(explicit, 'let n = 3\nprint(n == 3.0)', 'check', /do not mix/);
  fails(explicit, 'fn half(x: Float) -> Float { x / 2 }\nlet n = 3\nprint(half(n))', 'check', /expects Float, got Int/);
  prints(explicit, 'fn half(x: Float) -> Float { x / 2 }\nlet all: List<Float> = [1, 2.5]\nprint(half(3), all)', '1.5 [1.0, 2.5]');
  fails(preset('relay', { numberMix: 'explicit' }), 'n = 3\nprint(n * 1.5)', 'runtime', /to_float/);
});

test('numbers with a size', () => {
  const sized = a({ intSizes: 'sized' });
  prints(sized, 'let n: U8 = 250\nprint(n + 5, div(U8(7), 2), max(n, 9), toInt(n) + 100, I16(-3))\nlet m: List<U8> = [1, 2]\nprint(m)', '255 3 250 350 -3', '[1, 2]');
  fails(sized, 'let n: U8 = 250\nprint(n + 6)', 'runtime', /256 does not fit in a U8, which goes from 0 to 255/);
  prints(a({ intSizes: 'sized', intOverflow: 'wrap' }), 'let n: U8 = 250\nlet m: I8 = 127\nprint(n + 6, m + 1)', '0 -128');
  fails(sized, 'let n: U8 = 300', 'check', /300 does not fit in a U8/);
  fails(sized, 'let n: I16 = 1\nlet m = 5\nprint(n + m)', 'check', /I16 and Int do not mix/);
  fails(sized, 'let n: I16 = 1\nlet m: I32 = 5\nprint(n + m)', 'check', /I16 and I32 do not mix/);
  fails(sized, 'print(U8(-1))', 'runtime', /-1 does not fit in a U8/);
  fails(a(), 'let n: U8 = 1', 'check', /U8/);
});

test('decimal numbers keep every digit', () => {
  const money = a({ decimals: 'builtin' });
  prints(money, 'let p = Decimal("0.10")\nprint(p + Decimal("0.2"), p * 3, p == Decimal("0.1"), p < 1)\nprint(Decimal("1") / 3, round(Decimal("2.5")), toFloat(p), Decimal(4))', '0.30 0.30 true true', '0.3333333333333333333333333333 3 0.1 4');
  prints(money, 'let p: Decimal = 5\nprint(p / 2)', '2.5');
  fails(money, 'print(Decimal("1") + 1.5)', 'check', /Decimal and Float do not mix/);
  fails(money, 'print(Decimal("a lot"))', 'runtime', /"a lot" is no decimal number/);
  fails(money, 'print(Decimal("1") / 0)', 'runtime', /division by zero/);
  prints(a(), 'print(0.1 + 0.2)', '0.30000000000000004');
});

test('dividing, below zero and by zero', () => {
  prints(a({ division: 'int' }), 'print(-7 / 2, -7 % 2, 7 % -2)', '-3 -1 1');
  prints(a({ division: 'int', intRounding: 'down' }), 'print(-7 / 2, -7 % 2, 7 % -2, 7 / 2)', '-4 1 -1 3');
  prints(a({ division: 'float', intRounding: 'down' }), 'print(-7 / 2, div(-7, 2), -7.5 % 2)', '-3.5 -4 0.5');
  fails(a(), 'print(1.0 / 0)', 'runtime', /division by zero/);
  const ieee = a({ floatZero: 'infinity' });
  prints(ieee, 'let bad = 0.0 / 0.0\nprint(1.0 / 0.0, -1.0 / 0.0, bad, bad == bad, bad < 1, bad > 1)', 'inf -inf nan false false false');
  fails(a({ floatZero: 'infinity', division: 'int' }), 'print(1 / 0)', 'runtime', /division by zero/);
});

// ---- text -----------------------------------------------------------------
test('joining texts and lists', () => {
  for (const [concat, sign] of [['plus', '+'], ['angle', '<>'], ['double', '++']]) {
    prints(a({ concat }), `print("a" ${sign} "b" ${sign} "c", [1] ${sign} [2])`, 'abc [1, 2]');
    prints(preset('sema', { concat, entryPoint: 'top' }), `(print (${sign} "a" "b"))`, 'ab');
  }
  fails(a({ concat: 'angle' }), 'print("a" + "b")', 'check', /`\+` only adds numbers: `<>` joins/);
  fails(a({ concat: 'angle' }), 'print("a" <> 1)', 'check', /convert with str/);
  fails(a({ concat: 'double' }), 'print(1 ++ 2)', 'check', /cannot apply `\+\+` to Int and Int/);
});

test('characters', () => {
  const chars = a({ charType: 'char' });
  prints(chars, "let c = \"tea\"[0]\nprint(c, c == 't', c < 'u', ['a', '\\''], str(c) + \"!\", toInt('a'), char(98))", "t true true ['a', '\\''] t! 97 b");
  prints(chars, "let kind = match 'x' {\n  'a' => 1\n  _ => 2\n}\nprint(kind)", '2');
  fails(chars, "print('ab')", 'syntax', /one character/);
  fails(chars, "print('a' == \"a\")", 'check', /are never equal/);
  fails(chars, "print('a' + \"b\")", 'check', /cannot apply `\+` to Char and String/);
  prints(a(), "print('ab', 'a' == \"a\")", 'ab true');
});

test('looking into a text', () => {
  prints(a(), 'for c in "hi" { print(c) }\nprint("hi"[1])', 'h', 'i', 'i');
  const apart = a({ textAccess: 'functions' });
  prints(apart, 'for c in chars("hi") { print(c) }\nprint(chars("hi")[1], length("hi"))', 'h', 'i', 'i 2');
  fails(apart, 'print("hi"[1])', 'check', /a String has no positions in Aether. chars\(text\) makes a list of its characters/);
  fails(apart, 'for c in "hi" { print(c) }', 'check', /has no positions/);
  fails(preset('relay', { textAccess: 'functions' }), 'print("hi"[1])', 'runtime', /has no positions/);
});

test('bytes', () => {
  const own = a({ bytesType: 'own' });
  prints(own, 'let b = b"hi\\xff"\nprint(b, length(b), b[2], b == b"hi\\xff", b"a" + b"b")\nprint(bytes("é"), fromBytes(bytes("é")))', 'b"hi\\xff" 3 255 true b"ab"', 'b"\\xc3\\xa9" Ok("é")');
  prints(a(), 'print(bytes("é"), fromBytes([104, 105]))', '[195, 169] hi');
  prints(own, 'print(fromBytes(b"\\xff"))', 'Err("these bytes are no text in UTF-8")');
  fails(a({ bytesType: 'list' }), 'print(fromBytes([255]))', 'runtime', /no text in UTF-8/);
});

// ---- collections ----------------------------------------------------------
test('sets', () => {
  prints(a(), 'let s = set([3, 1, 3])\nprint(s, length(s), contains(s, 1), add(s, 5), remove(s, 3))\nprint(union(s, set([7])), intersection(s, set([1])), difference(s, set([1])), s == set([1, 3]))\nfor x in s { print(x) }\nprint(items(s))',
    'set([3, 1]) 2 true set([3, 1, 5]) set([1])', 'set([3, 1, 7]) set([1]) set([3]) true', '3', '1', '[3, 1]');
  fails(a(), 'print(add(set([1]), "a"))', 'check', /expects Int, got String/);
  fails(a({ sets: 'none' }), 'print(set([1]))', 'check', /`set` is not defined/);
});

test('one list holds one type', () => {
  fails(a(), 'let xs = [1, "a"]', 'check', /a list holds values of one type, and this one has Int and String/);
  fails(a(), 'let m = [1: "a", 2: 3]', 'check', /a map holds values of one type/);
  fails(a(), 'print([1, "a"])', 'check', /holds values of one type/);
  prints(a(), 'print([1, 2.5], [Some(1), None])', '[1.0, 2.5] [Some(1), None]');
  prints(preset('relay'), 'print([1, "a"])', '[1, "a"]');
});

test('a key is the same if it is equal', () => {
  prints(a(), 'let m = [1.0: "one"]\nprint(hasKey(m, 1.0), m[1.0])', 'true one');
  prints(preset('relay'), 'm = dict([(1, "one")])\nprint(1 == 1.0, has_key(m, 1.0))', 'true true');
});

// ---- second names ---------------------------------------------------------
test('another name, and a type of its own', () => {
  const both = a({ typeAlias: 'both' });
  prints(both, 'alias Names = List<String>\nfn first(all: Names) -> String { all[0] }\nprint(first(["a"]))', 'a');
  prints(both, 'alias Pair<T> = (T, T)\nfn swap(p: Pair<Int>) -> Pair<Int> { (p[1], p[0]) }\nprint(swap((1, 2)))', '(2, 1)');
  prints(both, 'newtype UserId = Int\nfn show(id: UserId) -> String { "user " + str(id.value) }\nlet id = UserId(5)\nlet UserId(n) = id\nprint(show(id), n, id, id == UserId(5))', 'user 5 5 UserId(5) true');
  fails(both, 'newtype UserId = Int\nfn show(id: UserId) -> Int { id.value }\nprint(show(5))', 'check', /expects UserId, got Int/);
  fails(both, 'newtype UserId = Int\nprint(UserId(5) + 1)', 'check', /cannot apply `\+` to UserId and Int/);
  fails(both, 'newtype UserId = Int\nprint(UserId("a"))', 'check', /expects Int, got String/);
  fails(both, 'alias A = B\nalias B = A\nlet x: A = 1', 'check', /`[AB]` stands for itself/);
  fails(a({ typeAlias: 'alias' }), 'newtype UserId = Int', 'syntax', /`newtype` is not a word in Aether. A new name for a type is set to/);
});

test('a type is no shape by mistake', () => {
  const type = (over) => a({ dataModel: 'adt', productForm: 'struct', ...over });
  fails(type({ typeAlias: 'both' }), 'type UserId = Int', 'check', /`Int` is a type, and not a shape of `UserId`. To give it another name, write `alias UserId = Int` or `newtype UserId = Int`/);
  fails(type({ typeAlias: 'none' }), 'type UserId = Int', 'check', /Every type in Aether has one name/);
  fails(type(), 'type Id = Int | String', 'check', /`Int`, `String` are types, and not shapes/);
});

// ---- declaring ------------------------------------------------------------
test('a type with one shape', () => {
  const adt = (productForm) => a({ dataModel: 'adt', productForm, construct: 'order' });
  const use = 'let p = Point(1, 2)\nprint(p.x, p == Point(1, 2))';
  prints(adt('variant'), `type Point = Point(x: Int, y: Int)\n${use}`, '1 true');
  prints(adt('short'), `type Point(x: Int, y: Int)\n${use}`, '1 true');
  prints(adt('struct'), `${POINT}${use}`, '1 true');
  fails(adt('short'), 'type Point = Point(x: Int, y: Int)', 'syntax', /only one shape: write `type Point\(...\)`/);
  fails(adt('struct'), 'type Point = Point(x: Int, y: Int)', 'syntax', /only one shape: write `struct Point`/);
});

test('a type with several shapes', () => {
  const area = 'fn area(s: Shape) -> Int\nfn area(Circle { r }) { r * r * 3 }\nfn area(Rect { w, h }) { w * h }\nfn area(Dot) { 0 }\nprint(area(Circle { r: 2 }), area(Rect { w: 2, h: 3 }), area(Dot))';
  prints(a(), SHAPE + area, '12 6 0');
  prints(a({ variants: 'type' }), `type Shape =\n  | Circle(r: Int)\n  | Rect(w: Int, h: Int)\n  | Dot\n${area}`, '12 6 0');
  fails(a({ variants: 'none' }), SHAPE, 'syntax', /`enum` is not a word in Aether. Types with several shapes is set to/);
  fails(a(), `${SHAPE}fn area(s: Shape) -> Int\nfn area(Circle { r }) { r }\nfn area(Dot) { 0 }`, 'check', /`area\(Rect \{ \.\. \}\)` not covered/);
  fails(a(), 'enum A {\n  X\n  X\n}', 'check', /two shapes called `X`/);
  fails(a(), 'enum A {\n  X\n}\nenum B {\n  X\n}', 'check', /`X` is the name of a shape of `A` already/);
});

test('a shape can be a type that exists', () => {
  const union = a({ dataModel: 'adt', productForm: 'struct', shapeForm: 'types' });
  const types = 'struct Circle {\n  r: Int\n}\nstruct Square {\n  w: Int\n}\ntype Shape = Circle | Square | Dot\n';
  const area = 'fn area(s: Shape) -> Int {\n  match s {\n    Circle { r } => r\n    Square { w } => w * w\n    Dot => 0\n  }\n}\n';
  prints(union, `${types}${area}let c = Circle { r: 7 }\nlet all: List<Shape> = [c, Square { w: 3 }, Dot]\nprint(area(c), all |> map(area), c.r)`, '7 [7, 9, 0] 7');
  prints(union, `${types}${area}print([Circle { r: 1 }, Square { w: 3 }] |> map(area))`, '[1, 9]');
  // One type in several others.
  prints(union, `${types}type Round = Circle | Ring\nfn round(s: Round) -> Bool { s == Ring }\nprint(round(Circle { r: 1 }), round(Ring))`, 'false true');
  fails(union, `${types}fn area(s: Shape) -> Int {\n  match s {\n    Circle { r } => r\n    Dot => 0\n  }\n}`, 'check', /not exhaustive: `Square \{ \.\. \}`/);
  fails(union, `${types}fn w(s: Square) -> Int { s.w }\nfn f(s: Shape) -> Int { w(s) }`, 'check', /expects Square, got Shape/);
  fails(union, `${types}struct Tri {\n  a: Int\n}\n${area}print(area(Tri { a: 1 }))`, 'check', /expects Shape, got Tri/);
  fails(union, `${types}fn f(s: Shape) -> Int {\n  let Circle { r } = s\n  r\n}`, 'check', /this may not fit, because it could be `Square/);
  fails(union, `${types}type More = Shape | Other`, 'check', /`Shape` has several shapes itself. List those in `More`/);
  fails(union, 'type Id = Int | Name', 'check', /only types you declare can be shapes/);
  fails(a({ dataModel: 'adt', productForm: 'struct' }), types.replace(' | Dot', ''), 'check', /are types, and not shapes of `Shape`/);
  // Classes, and a language without types.
  prints(preset('apex'), 'class Circle { r: Int; }\nclass Square { w: Int; }\ntype Shape = Circle | Square;\nfunction area(s: Shape): Int { switch s { case Circle(r): return r; case Square(w): return w * w; } }\nprint(area(new Circle(4)), area(new Square(3)));', '4 9');
  prints(preset('sema', { shapeForm: 'types', matching: 'match' }), '(deftype Circle [r])\n(deftype Square [w])\n(deftype Shape Circle Square)\n(defn area [s] (match s [(Circle :r) r] [(Square :w) (* w w)]))\n(print (area (Square :w 3)))', '9');
});

test('functions of a type', () => {
  const body = 'fn sum(self) -> Int { self.x + self.y }';
  prints(a(), `${POINT}impl Point {\n  ${body}\n}\nprint(Point { x: 1, y: 2 }.sum())`, '3');
  prints(a({ methodPlace: 'inside' }), `struct Point {\n  x: Int\n  y: Int\n\n  ${body}\n}\nprint(Point { x: 1, y: 2 }.sum())`, '3');
  fails(a(), `struct Point {\n  x: Int\n  y: Int\n\n  ${body}\n}`, 'syntax', /put functions in an `impl` block/);
  const trait = 'trait Sum {\n  fn sum(self) -> Int\n}\n';
  prints(a({ methodPlace: 'inside' }), `${trait}struct Point implements Sum {\n  x: Int\n  fn sum(self) -> Int { self.x }\n}\nfn show(s: Sum) -> Int { s.sum() }\nprint(show(Point { x: 4 }))`, '4');
  fails(a(), `${trait}${POINT}impl Sum for Point {\n  fn other(self) -> Int { 1 }\n}`, 'check', /`Point` is no `Sum` yet: it has no `sum`/);
  fails(a(), `${POINT}impl Sun for Point {\n  fn sum(self) -> Int { 1 }\n}`, 'check', /there is no trait called `Sun`/);
  fails(a(), `${trait}${POINT}impl Sum for Point {\n  fn sum(self, n: Int) -> Int { n }\n}`, 'check', /`sum` takes 0 arguments in `Sum`, and 1 in `Point`/);
});

test('classes', () => {
  const c = (over = {}) => preset('apex', { semicolons: 'optional', fieldPrivacy: 'all', ...over });
  const animals = 'class Animal { name: String }\nclass Dog extends Animal {\n  age: Int\n  function info(): String { return this.name + str(this.age) }\n}\n';
  prints(c(), `${animals}print(new Dog("Rex", 3).info())`, 'Rex3');
  // The order of declarations does not matter.
  prints(c(), 'class Dog extends Animal { age: Int }\nclass Animal { name: String }\nprint(new Dog("Rex", 3).name)', 'Rex');
  prints(c({ newWord: 'method' }), `${animals}print(Dog.new("Rex", 3).age)`, '3');
  prints(c({ newWord: 'none' }), `${animals}print(Dog("Rex", 3).age)`, '3');
  fails(c(), `${animals}print(Dog("Rex", 3).age)`, 'check', /objects of `Dog` are made with `new Dog\(..., ...\)`/);
  fails(c({ inheritance: 'marked' }), animals, 'check', /`Animal` cannot be extended: it is not marked `open`/);
  prints(c({ inheritance: 'marked' }), `open ${animals}print(new Dog("Rex", 3).age)`, '3');
  fails(c({ inheritance: 'none' }), animals, 'syntax', /`extends` is not a word in Apex. Which classes can be extended is set to/);
  const named = 'interface Named { function title(): String }\nclass Cat implements Named {\n  n: String\n  function title(): String { return this.n }\n}\nfunction show(x: Named): String { return x.title() }\n';
  prints(c({ inheritance: 'none' }), `${named}print(show(new Cat("Tom")))`, 'Tom');
  fails(c(), 'class A extends B { x: Int }', 'check', /extends `B`, which is not declared/);
  fails(c(), 'class A extends A { x: Int }', 'check', /extends itself/);
});

// ---- making and reading ---------------------------------------------------
test('making a value and taking it apart', () => {
  const show = 'print(p.x, x, y)';
  prints(a({ construct: 'braces' }), `${POINT}let p = Point { y: 2, x: 1 }\nlet Point { x, y } = p\n${show}`, '1 1 2');
  prints(a({ construct: 'names' }), `${POINT}let p = Point(y: 2, x: 1)\nlet Point(x:, y:) = p\n${show}`, '1 1 2');
  prints(a({ construct: 'order' }), `${POINT}let p = Point(1, 2)\nlet Point(x, y) = p\n${show}`, '1 1 2');
  prints(a({ construct: 'braces' }), `${POINT}let p = Point {\n  x: 1,\n  y: 2,\n}\nlet Point { x: left, .. } = p\nprint(left)`, '1');
  fails(a({ construct: 'braces' }), `${POINT}let p = Point(1, 2)`, 'check', /the fields of `Point` are given by name, like `Point \{ x: ..., y: ... \}`/);
  fails(a({ construct: 'order' }), `${POINT}let p = Point(x: 1, y: 2)`, 'check', /the fields of `Point` are given in order/);
  fails(a({ construct: 'names' }), `${POINT}let p = Point(x: 1)`, 'check', /`y`/);
  fails(a({ construct: 'names' }), `${POINT}let p = Point(x: 1, y: 2, z: 3)`, 'check', /has no field `z`/);
  fails(a(), `${POINT}let Point { z, .. } = Point { x: 1, y: 2 }`, 'check', /Point has no field `z`/);
  fails(a(), `${SHAPE}let Circle { r } = Circle { r: 1 }`, 'check', /`Circle` is one of 3 shapes of `Shape`, so this may not fit/);
  fails(a(), 'let Some(n) = Some(1)', 'check', /this may not fit/);
});

test('one word for a field and a variable', () => {
  const code = `${POINT}let x = 1\nlet y = 2\nlet p = Point { x, y }\nprint(p.x + p.y)`;
  prints(a({ fieldShorthand: 'on' }), code, '3');
  fails(a({ fieldShorthand: 'off' }), code, 'syntax', /write the field and its value: `x: x`/);
  prints(preset('sema', { fieldShorthand: 'on' }), '(deftype Point [x y])\n(let [x 1 y 2] (print (.y (Point :x :y))))', '2');
});

test('fields a pattern leaves out', () => {
  const some = (pattern) => `${POINT}let Point { ${pattern} } = Point { x: 1, y: 2 }\nprint(x)`;
  prints(a({ fieldRest: 'marked' }), some('x, ..'), '1');
  fails(a({ fieldRest: 'marked' }), some('x'), 'check', /this leaves out `y`: end with `..` if that is meant/);
  prints(a({ fieldRest: 'free' }), some('x'), '1');
  fails(a({ fieldRest: 'free' }), some('x, ..'), 'syntax', /simply leave out the other fields/);
  fails(a({ fieldRest: 'marked' }), `${SHAPE}let n = match Dot {\n  Circle => 1\n  _ => 2\n}`, 'check', /`Circle` has fields: write `Circle \{ .. \}`/);
});

test('default values of fields', () => {
  const type = 'struct Job {\n  name: String\n  tries: Int = 1 + 2\n}\n';
  prints(a({ fieldDefaults: 'on' }), `${type}print(Job { name: "a" }.tries, Job { name: "a", tries: 9 }.tries)`, '3 9');
  prints(a({ fieldDefaults: 'on', construct: 'order' }), `${type}print(Job("a").tries, Job("a", 9).tries)`, '3 9');
  fails(a({ fieldDefaults: 'off' }), type, 'syntax', /default/);
  fails(a({ fieldDefaults: 'on' }), 'struct Job {\n  tries: Int = "a"\n}', 'check', /`tries` expects Int, got String/);
  prints(preset('gopher', { fieldDefaults: 'on', fieldPrivacy: 'all', copying: 'share' }), 'struct Bag {\n  List[Int] items := []\n}\na := Bag {}\nb := Bag {}\na.items := [1]\nprint(length(b.items))', '0');
});

test('which fields can change', () => {
  prints(a({ fieldChange: 'variable' }), `${POINT}let mut p = Point { x: 1, y: 2 }\np.x = 5\nprint(p.x)`, '5');
  fails(a({ fieldChange: 'variable' }), `${POINT}let p = Point { x: 1, y: 2 }\np.x = 5`, 'check', /`p`/);
  const marked = 'struct Point {\n  mut x: Int\n  y: Int\n}\n';
  prints(a({ fieldChange: 'field' }), `${marked}let p = Point { x: 1, y: 2 }\np.x = 5\nprint(p.x)`, '5');
  fails(a({ fieldChange: 'field' }), `${marked}let p = Point { x: 1, y: 2 }\np.y = 5`, 'check', /`y` never changes: `Point` does not mark it with `mut`/);
  fails(a({ fieldChange: 'variable' }), marked, 'syntax', /./);
});

test('giving a value to another variable', () => {
  const code = `${POINT}let mut a = Point { x: 1, y: 2 }\nlet mut b = a\nb.x = 5\nprint(a.x, b.x)\nlet mut xs = [1, 2]\nlet mut ys = xs\nys[0] = 9\nprint(xs, ys)`;
  prints(a({ copying: 'share' }), code, '5 5', '[9, 2] [9, 2]');
  prints(a({ copying: 'copy' }), code, '1 5', '[1, 2] [9, 2]');
  const given = 'fn change(p) {\n  p.x = 5\n}\np = Point(1, 2)\nchange(p)\nprint(p.x)';
  const dynamic = { typing: 'dynamic', mutability: 'mutable_default', varKeyword: 'none', construct: 'order', fnClauses: 'one' };
  prints(a({ ...dynamic, copying: 'share' }), `struct Point {\n  x\n  y\n}\n${given}`, '5');
  prints(a({ ...dynamic, copying: 'copy' }), `struct Point {\n  x\n  y\n}\n${given}`, '1');
});

// ---- comparing ------------------------------------------------------------
test('when two values are equal', () => {
  const code = `${POINT}let p = Point { x: 1, y: 2 }\nprint(p == Point { x: 1, y: 2 }, p == p, [p] == [p], [1] == [1])`;
  prints(a({ equality: 'content' }), code, 'true true true true');
  prints(a({ equality: 'identity' }), code, 'false true true true');
  prints(a({ equality: 'identity' }), `${POINT}let p = Point { x: 1, y: 2 }\nlet m = [p: 1]\nprint(hasKey(m, p), hasKey(m, Point { x: 1, y: 2 }))`, 'true false');
});

test('which value is smaller', () => {
  const sorted = `${POINT}let ps = [Point { x: 2, y: 1 }, Point { x: 1, y: 9 }, Point { x: 1, y: 3 }]\nprint(sort(ps) |> map(p => p.y))`;
  prints(a({ ordering: 'fields' }), sorted, '[3, 9, 1]');
  fails(a({ ordering: 'none' }), sorted, 'check', /Point/);
  prints(a({ ordering: 'fields' }), `${SHAPE}print(Circle { r: 9 } < Rect { w: 1, h: 1 }, Dot > Circle { r: 1 }, (1, "b") < (1, "c"), [1, 2] < [1, 2, 0])`, 'true true true true');
  fails(a({ ordering: 'fields' }), 'struct Job {\n  run: fn(Int) -> Int\n}\nprint(Job { run: x => x } < Job { run: x => x })', 'check', /cannot compare/);
  prints(preset('relay', { ordering: 'fields', dataModel: 'struct_trait', construct: 'order' }), 'struct P do\n  x\nend\nprint(P(1) < P(2))', 'true');
});

// ---- what other modules see -----------------------------------------------
test('fields and other modules', () => {
  const files = (type, use) => `// file: src/main.ae\nimport "./users"\nfn main() {\n${use}\n}\n// file: src/users.ae\n${type}\npub fn make() -> User { User { name: "Ada", code: 7 } }\npub fn code(u: User) -> Int { u.code }`;
  const main = (over) => a({ entryPoint: 'main', ...over });
  const all = 'pub struct User {\n  name: String\n  code: Int\n}', each = 'pub struct User {\n  pub name: String\n  code: Int\n}', opaque = all.replace('struct', 'opaque struct');
  prints(main({ fieldPrivacy: 'all' }), files(all, 'let u = users.make()\nprint(u.name, u.code)'), 'Ada 7');
  prints(main({ fieldPrivacy: 'each' }), files(each, 'let u = users.make()\nprint(u.name, users.code(u))'), 'Ada 7');
  fails(main({ fieldPrivacy: 'each' }), files(each, 'print(users.make().code)'), 'check', /`code` is private to module `users`/);
  fails(main({ fieldPrivacy: 'each' }), files(each, 'let u = users.User { name: "x", code: 1 }'), 'check', /`code` is private to module `users`/);
  prints(main({ fieldPrivacy: 'type' }), files(opaque, 'let u = users.make()\nprint(users.code(u))'), '7');
  fails(main({ fieldPrivacy: 'type' }), files(opaque, 'print(users.make().name)'), 'check', /`User` is opaque: only module `users` knows what is in it/);
  prints(main({ fieldPrivacy: 'type' }), files(all, 'print(users.make().name)'), 'Ada');
  fails(main({ fieldPrivacy: 'all' }), files(opaque, 'print(1)'), 'syntax', /`opaque` is not a word in Aether/);
});

// ---- the whole ------------------------------------------------------------
test('designs from before these settings keep what they had', () => {
  const old = (dataModel, blocks) => normalizeConfig({ name: 'X', ext: 'x', dataModel, blocks });
  assert.equal(old('struct_trait', 'braces').construct, 'braces');
  assert.equal(old('struct_trait', 'indent').construct, 'names');
  assert.equal(old('class_oop', 'braces').construct, 'order');
  assert.deepEqual(['braces', 'keywords', 'indent'].map((b) => old('class_oop', b).newWord), ['word', 'method', 'none']);
  assert.equal(old('struct_trait', 'braces').variants, 'none');
  assert.equal(old('adt', 'braces').shapeForm, 'own');
});

test('the sample about data runs in every language', () => {
  for (const cfg of configurations(300, 21)) {
    const code = generateCode('data', cfg);
    const { error, output } = run(code, cfg);
    assert.equal(error, null, `${error?.message}\n${JSON.stringify(cfg)}\n${code}`);
    assert.deepEqual(output, expectedOutput('data', cfg), code);
  }
});

test('the grammar has every rule it uses', () => {
  const words = new Set(['NEWLINE', 'INDENT', 'DEDENT', 'letter', 'digit', 'any', 'newline', 'hex', 'bit', 'uppercase', 'except', 'quotes', 'and']);
  for (const cfg of configurations(100, 5)) {
    const rules = grammarSections(cfg).flatMap((s) => s.rules);
    const names = rules.map(([name]) => name);
    for (const [name, body] of rules) for (const word of body.replace(/\(\*.*?\*\)/g, '').replace(/"[^"]*"|'[^']*'/g, ' ').match(/[A-Za-z_]+/g) ?? []) assert.ok(names.includes(word) || words.has(word), `${name} uses ${word}`);
  }
});
