import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { grammarText } from '../public/js/core/grammar.js';
import { fixedRules } from '../public/js/core/rules.js';
import { hasNotes, readsTypes } from '../public/js/core/schema.js';

/** Data as text, and notes about types: the step `formats`. */
const cfg = (over = {}) => preset('aether', {
  decoding: 'types', annotations: 'typed', stdlibNames: 'modules', errors: 'result', nullSafety: 'option', dataModel: 'adt', productForm: 'struct', variants: 'type',
  construct: 'names', intSizes: 'sized', decimals: 'builtin', sets: 'builtin', maps: 'braces', libraryCalls: 'function', typeAlias: 'both', stdlibImport: 'always', inference: 'local', interpolation: 'none', ...over,
});
const TYPES = `newtype Id = Int
type Role = Admin | @json.Name("member") Member(since: Int, @json.Name("invitedBy") by: Option<String>)
struct Home { street: String }
struct User {
  id: Id
  @json.Name("userName")
  name: String
  role: Role = Admin
  tags: List<String> = []
  home: Option<Home>
  small: U8 = 3
  price: Decimal = 0
}
`;
const read = (json, over, type = 'User') => [cfg(over), `${TYPES}let got: Result<${type}, String> = json.read("""${json}""")\nmatch got {\n  Ok(x) => io.print(json.write(x))\n  Err(e) => io.print(e)\n}`];

test('JSON is read right into a type, and written again', () => {
  const all = '{"id":7,"userName":"Ada","role":{"type":"member","since":2024,"invitedBy":"Linus"},"tags":["a","b"],"home":{"street":"Main"},"small":255,"price":12345678901234567890.10}';
  prints(...read(all), all);
  prints(...read('{"id": 7, "userName": "x", "more": [1, {"a": null}]}'), '{"id":7,"userName":"x","role":"Admin","tags":[],"home":null,"small":3,"price":0}');
  prints(...read('{"id": 7, "id": 8, "userName": "\\\\u00e9"}'), '{"id":8,"userName":"é","role":"Admin","tags":[],"home":null,"small":3,"price":0}');
  prints(...read('[[1, true], [2, false]]', {}, 'List<(Int, Bool)>'), '[[1,true],[2,false]]');
  prints(...read(' {"1": 2, "-3": 2.5} ', {}, 'Map<Int, Float>'), '{"1":2.0,"-3":2.5}');
  prints(...read('18446744073709551615', {}, 'U64'), '18446744073709551615');
});

test('what does not fit is an error that says where', () => {
  const says = (json, message, type) => prints(...read(json, {}, type), message);
  says('{"id": 7}', '`userName` is missing');
  says('{"id": 7, "userName": 5}', 'userName: expected a text, got 5');
  says('{"id": 7, "userName": "x", "home": {}}', 'home: `street` is missing');
  says('{"id": 7, "userName": "x", "small": 256}', 'small: 256 does not fit in U8, which goes from 0 to 255');
  says('{"id": 7, "userName": "x", "tags": ["a", 2]}', 'tags[1]: expected a text, got 2');
  says('{"id": 7, "userName": "x", "role": "Guest"}', 'role: "Guest" is no shape of Role, which has Admin, member');
  says('{"id": 7, "userName": "x", "role": "member"}', 'role: expected an object with the fields of member, got "member"');
  says('{"id": 7, "userName": "x", "role": {"since": 1}}', 'role: `type` is missing, which says the shape of Role');
  says('[]', 'expected User, got a list');
  says('{', 'line 1, column 2: expected a key in double quotes, but the text ends here');
  says('[1,]', 'line 1, column 4: expected a value, found "]"', 'List<Int>');
  says('[1] 2', 'line 1, column 5: expected nothing more, found "2"', 'List<Int>');
  says('1.5', 'expected a whole number, got 1.5', 'Int');
  says('9223372036854775808', '9223372036854775808 does not fit in an Int, which has 64 bits', 'Int');
  says(`${'['.repeat(200)}`, 'line 1, column 102: expected no more than 100 levels, found "["', 'List<Int>');
});

test('the options change what fits', () => {
  prints(...read('{"id": 7, "userName": "x"}', { missingField: 'error' }), '`role` is missing');
  prints(...read('{"id": 7, "userName": "x", "nme": 1}', { extraField: 'error' }), '`nme` is no field of User');
  prints(...read('{"id": 7, "userName": "x", "role": {"member": {"since": 1}}}', { shapeTag: 'outer' }), '{"id":7,"userName":"x","role":{"member":{"since":1,"invitedBy":null}},"tags":[],"home":null,"small":3,"price":0}');
  const spelled = (fieldSpelling, json) => prints(cfg({ fieldSpelling }), `struct Visit { lastSeen: Int }\nlet v: Result<Visit, String> = json.read("""${json}""")\nmatch v {\n  Ok(x) => io.print(json.write(x))\n  Err(e) => io.print(e)\n}`, json);
  spelled('snake', '{"last_seen":3}');
  spelled('camel', '{"lastSeen":3}');
});

test('the type comes from wherever it is known', () => {
  const type = 'struct P { x: Int }\n';
  prints(cfg(), `${type}fn load(t: String) -> Result<P, String> { json.read(t) }\nfn twice(t: String) -> Result<Int, String> {\n  let p: P = json.read(t)?\n  Ok(p.x * 2)\n}\nfn show(r: Result<P, String>) { io.print(r) }\nio.print(load("""{"x": 1}"""), twice("""{"x": 2}"""))\nshow("""{"x": 3}""" |> json.read())\nio.print(json.write((1, Some("a"), 'b')))`,
    'Ok(P { x: 1 }) Ok(4)', 'Ok(P { x: 3 })', '[1,"a","b"]');
  prints(cfg(), 'fn pick(n: Int) -> Result<Int, String> {\n  if n == 1 { json.read("1") } else if n == 2 { json.read("2") } else { match n {\n    3 => json.read("[]")\n    _ => Err("none")\n  } }\n}\nio.print(pick(1), pick(2), pick(3), pick(4))',
    'Ok(1) Ok(2) Err("expected a whole number, got a list") Err("none")');
  fails(cfg(), 'let x = json.read("1")\nio.print(x)', 'check', /nothing says what to read here/);
  fails(cfg(), 'fn load<T>(t: String) -> Result<T, String> { json.read(t) }\nio.print(1)', 'check', /T cannot be read from data/);
  fails(cfg(), 'struct F { f: fn(Int) -> Int }\nlet x: Result<F, String> = json.read("1")\nio.print(x)', 'check', /cannot be read from data/);
  fails(cfg(), 'let x: Result<Map<Bool, Int>, String> = json.read("1")\nio.print(x)', 'check', /keys are neither texts nor whole numbers/);
  fails(cfg(), 'fn now() -> Int { 1 }\nstruct F { at: Int = now() }\nlet x: Result<F, String> = json.read("1")\nio.print(x)', 'check', /worked out each time/);
});

test('annotations are declared and checked', () => {
  const wrong = (code, message, where = 'check') => fails(cfg(), `annotation Column(name: String, width: Int)\n${code}\nio.print(1)`, where, message);
  prints(cfg(), 'annotation Column(name: String, width: Int)\nannotation Key\n@Column("p", -3) @Key\nstruct P { @Key x: Int }\nio.print(P(x: 1))', 'P { x: 1 }');
  wrong('@Column("a")\nstruct P { x: Int }', /takes 2 arguments, got 1/);
  wrong('@Column(1, 2)\nstruct P { x: Int }', /expects String, got Int/);
  wrong('@Column("a", 1 + 2)\nstruct P { x: Int }', /written out here/, 'syntax');
  wrong('@Colum("a", 1)\nstruct P { x: Int }', /no annotation called `Colum`/, 'link');
  wrong('@Name("a")\nstruct P { x: Int }', /write `@json.Name`/, 'link');
  wrong('@json.Nam("a")\nstruct P { x: Int }', /module `json` has no annotation called `Nam`/, 'link');
  wrong('@Column("a", 1) @Column("b", 1)\nstruct P { x: Int }', /stands here twice/);
  wrong('@Column("a", 1)\nfn f() {}', /stands before a type, a shape or a field/, 'syntax');
  wrong('struct P { @json.Name("y") x: Int, y: Int }', /`x` and `y` have the same name in JSON: `y`/);
  wrong('type S = A(@json.Name("type") kind: Int) | B', /cannot be called `type` in JSON/);
  fails(cfg({ annotations: 'none' }), '@Column("a")\nstruct P { x: Int }\nio.print(1)', 'syntax', /unexpected character/);
  prints(cfg(), 'let annotation = 1\nio.print(annotation)', '1');
});

test('types that are shapes of another one say which they are', () => {
  const c = cfg({ shapeForm: 'types' });
  const { error, output } = run('struct Card { n: Int }\nstruct Cash { sum: Int }\ntype Pay = Card | Cash\nlet p: Result<Pay, String> = json.read("""{"type": "Cash", "sum": 2}""")\nmatch p {\n  Ok(x) => io.print(json.write(x))\n  Err(e) => io.print(e)\n}', c);
  if (!error) assert.deepEqual(output, ['{"type":"Cash","sum":2}']);
  else assert.fail(error.message);
});

test('annotations are taken along from other modules', () => {
  const c = cfg({ importStyle: 'qualified', entryPoint: 'main', moduleUnit: 'file', resolution: 'search', visibility: 'pub_keyword' });
  const files = (vis) => `// file: src/main.ae\nimport db\n@db.Table("p")\nstruct P { x: Int }\nfn main() { io.print(P(x: 1)) }\n\n// file: src/db.ae\n${vis}annotation Table(name: String)`;
  prints(c, files('pub '), 'P { x: 1 }');
  fails(c, files(''), 'link', /`@Table` is private to module `db`/);
});

test('every design prints its sample, and only some have one', () => {
  // Few designs have all that this needs, so the others get it.
  const needs = { decoding: 'types', stdlibNames: 'modules', errors: 'result', nullSafety: 'option', typing: 'static' };
  let count = 0;
  for (const some of configurations(400, 11)) {
    const c = { ...some, ...needs };
    if (!readsTypes(c)) continue;
    count++;
    const code = generateCode('formats', c);
    const { error } = run(code, c);
    assert.equal(error, null, `${error?.message}\n${JSON.stringify(c)}\n${code}`);
    assert.equal(/@json\.Name/.test(code), hasNotes(c));
  }
  assert.ok(count > 400, `${count}`);
  assert.match(grammarText(cfg()), /note +=.*"@"/);
  assert.doesNotMatch(grammarText(preset('aether')), /"@"/);
  assert.ok(fixedRules(cfg()).some((g) => g.title === 'Data as text'));
});
