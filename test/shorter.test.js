import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, run, runTests } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { fixedRules } from '../public/js/core/rules.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { preset } from './helpers.js';

/** Shorter tests, types of a module without its name, and messages that point at the right place. All of it is what Eciton itself says. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const joined = (files) => Object.entries(files).map(([path, text]) => `# file: ${path}\n${text}`).join('\n');
/** The first mistake, with its place in the file that it is in. */
function mistake(files) {
  const { errors: [e], files: all } = compile(typeof files === 'string' ? files : joined(files), cfg);
  if (!e) return null;
  const file = all.findLast((f) => f.line <= e.line);
  return `${file.marked ? `${file.path}:` : ''}${e.line - (file.marked ? file.line : 0)}:${e.col}: ${e.message}`;
}

const TOO_MANY = 'this `end` seems to be one too many, as no block begins above it in this column';
const LEFT = 'as the lines after it stand further left';
const lacks = (what, why) => `this ${what} seems to have no \`end\`, ${why}`;
const keyword = (word) => `\`${word}\` is a keyword in Eciton, so nothing can have it as its name`;
const OR = '`or` stands between two patterns: `1 or 2 -> ...`';
for (const [code, message] of [
  ['x = map([1], n -> do n)', `1:19: ${lacks('`do`', 'as the `)` on line 1 comes before it')}`],
  ['fn f() do\n  each(xs, x -> do\n    g(x)\n  )\nend', `2:17: ${lacks('`do`', 'as the `)` on line 4 comes before it')}`],
  ['fn f() do\n  each(xs, x -> do\n    if x do\n      g(x)\n  end)\nend', `3:5: ${lacks('`if`', LEFT)}`],
  ['fn f() do\n  g([1, 2, n -> do\n    3\n  ])\nend', `2:17: ${lacks('`do`', 'as the `]` on line 4 comes before it')}`],
  ['actor A do\n  on X do\n    g()\n\n  on Y, do: 1\nend', `2:3: ${lacks('`on`', 'as `on` on line 5 begins something new')}`],
  ['fn main() do\n  x = 1\n\nfn f() do\n  1\nend\n', `1:1: ${lacks('`fn`', 'as `fn` on line 4 begins something new')}`],
  // An odd line does not make a block that has its `end` guilty.
  ['fn f() do\n    if a do\n  g()\n    end\n  for x in y do\n      g(x)\nend\n', `5:3: ${lacks('`for`', LEFT)}`],
  ['actor A do\n  on X do\n    if a do\n      g()\n    end\n    end\n  end\n  on Y, do: 1\nend', `6:5: ${TOO_MANY}`],
  ['fn f() do\n  if a do\n    1\n  end\n  end\n  3\nend', `5:3: ${TOO_MANY}`],
  ['fn f() do\n  1\nend\nend\n', '4:1: unexpected `end`'],
  // The `do` of an `elsif` needs no `end`.
  ['fn f() do\n  if a do\n    1\n  elsif b do\n    2\n  end\n  g(1))\nend', '7:7: unexpected `)`'],
  ['struct A do\n  type: String\nend', `2:3: ${keyword('type')}`],
  ['f = (state, n) -> n', `1:6: ${keyword('state')}`],
  ['fn f() do\n  g(state: 1)\nend\n', `2:5: ${keyword('state')}`],
  ['actor A do\n  on X(type: Int), do: 1\nend\n', `2:8: ${keyword('type')}`],
  ['fn f(n: Int) Int\nfn f(_ as n), do: n', '2:6: this stands for the whole value already, so one name is enough'],
  ['fn f(x: Int) Int do\n  match x do\n    Some(1 | 2) -> 1\n  end\nend', `3:12: ${OR}`],
  ['fn f(x: Int) Int do\n  match x do\n    ("a" | "b") -> 1\n  end\nend', `3:10: ${OR}`],
  ['fn f(x: Int) Int do\n  match x do\n    Some(a: 1 | 2) -> 3\n  end\nend', `3:15: ${OR}`],
]) test(`says of ${JSON.stringify(code)} what is wrong`, () => assert.equal(mistake(code), message));

const ROOMS = 'pub struct Seat do\n  row: Int\nend\nstruct Secret do\n  n: Int\nend\npub type Kind = Big(size: Int) | Small\npub actor Room(size: Int) do\n  on Size Int, do: size\nend\nactor Closet do\n  on Size Int, do: 1\nend\n';
const main = (body, { imports = ['hello.rooms'], before = '', ...files } = {}) => ({ 'src/main.etn': `${[...imports, 'io'].map((m) => `import ${m}`).join('\n')}\n${before}fn main() do\n  ${body}\nend\n`, 'src/rooms.etn': ROOMS, ...files });
const BOTH = { imports: ['hello.halls', 'hello.rooms'], 'src/halls.etn': ROOMS };

test('structs and actors of an imported module need no module in front', () => {
  const { error, output } = run(joined(main('room = spawn Room(2)\n  _ = spawn App()\n  Seat(row:) = Seat(row: 4)\n  io.print(call Size on room, Seat(row: 1) with (row: 3), rooms.Seat(row: 2), row, Seat.row == rooms.Seat.row)', { before: 'supervisor App do\n  child Room(1)\nend\n' })), cfg);
  assert.equal(error, null, error?.message);
  assert.deepEqual(output, ['2 Seat { row: 3 } Seat { row: 2 } 4 true']);
  assert.equal(mistake(main('io.print(Seat(col: 1))', { before: 'struct Seat do\n  col: Int\nend\n' })), null); // the own one comes first
  assert.equal(mistake(main('io.print(Seat(row: 1))', { ...BOTH, 'src/halls.etn': 'struct Seat do\n  row: Int\nend\n' })), null); // and a private one does not count
});

test('the compiler asks if two imported modules have the name', () => {
  const asks = (name, of = ['halls', 'rooms']) => `more than one module has a \`${name}\`: write \`${of[0]}.${name}\` or \`${of[1]}.${name}\``;
  assert.equal(mistake(main('_ = Seat(row: 1)', BOTH)), `src/main.etn:5:7: ${asks('Seat')}`);
  assert.equal(mistake(main('_ = spawn Room(1)', BOTH)), `src/main.etn:5:13: ${asks('Room')}`);
  assert.equal(mistake(main('_ = spawn App()', { ...BOTH, before: 'supervisor App do\n  child Room(1)\nend\n' })), `src/main.etn:5:9: ${asks('Room')}`);
  assert.equal(mistake(main('io.print(Big(1))', BOTH)), `src/main.etn:5:12: ${asks('Big')}`);
  assert.equal(mistake(main('io.print(1)', { ...BOTH, before: 'fn f(a: Seat) Int, do: a.row\n' })), `src/main.etn:4:6: ${asks('Seat')}`);
  assert.equal(mistake(main('_ = halls.Seat(row: 1)\n  _ = spawn rooms.Room(1)', BOTH)), null);
  // Two of the library too, but only if both are imported.
  const settings = (...imports) => mistake(main('io.print(Settings(full_screen: true).full_screen)', { imports }));
  assert.equal(settings('cluster', 'terminal'), `src/main.etn:5:12: ${asks('Settings', ['cluster', 'terminal'])}`);
  assert.equal(settings('terminal'), null);
  assert.equal(mistake(main('io.print(terminal.Settings(full_screen: true).full_screen)', { imports: ['cluster', 'terminal'] })), null);
});

test('what is private or not imported stays out of reach', () => {
  assert.equal(mistake(main('io.print(Secret(n: 1))')), 'src/main.etn:4:12: `Secret` is private to module `rooms`');
  assert.equal(mistake(main('_ = spawn Closet()')), 'src/main.etn:4:13: `Closet` is private to module `rooms`');
  assert.equal(mistake(main('io.print(1)', { before: 'fn f(a: Secret) Int, do: 1\n' })), 'src/main.etn:3:6: `Secret` is private to module `rooms`');
  const through = { imports: ['hello.other'], 'src/other.etn': 'import hello.rooms\npub fn a() Seat, do: Seat(row: 1)\n' };
  assert.match(mistake(main('io.print(Seat(row: 1), other.a())', through)), /^src\/main\.etn:4:12: `Seat` belongs to module `rooms` and is not imported here/);
});

test('a registry with the name of a function or a constant says where that is', () => {
  const files = (other) => main('io.print(other.b())', { imports: ['hello.rooms', 'hello.other'], 'src/rooms.etn': `${ROOMS}registry all: Room\n`, 'src/other.etn': `pub fn b() Int, do: 1\n${other}\n` });
  const clash = (what) => `src/rooms.etn:14:1: \`all\` is a registry, and also a ${what} in src/other.etn:2. One of them needs another name`;
  assert.equal(mistake(files('pub fn all() Int, do: 1')), clash('function'));
  assert.equal(mistake(files('all = 3')), clash('constant'));
  assert.equal(mistake(files('fn every() Int, do: 1')), null);
});

const TESTS = `import assert
import cron
import files
import jobs
import lists
import results
import sqlite
import strings
import time

test "fine" do
  assert.equal(strings.parse_int("1")? + Ok(2)?, 3)
  files.make_folder("/tmp/x")?
end
test "an error" do
  _ = files.read("nowhere")?
end
test "nothing" do
  for word in ["1", "x"] do
    _ = strings.parse_int(word)?
  end
end
test "inside of a function without a name it returns" do
  f = x -> Some(strings.parse_int(x)?)
  assert.equal(f("x"), None)
end
test "never equal" do
  time.pause()
  assert.eventually_equal(() -> [1], [2])
end
actor Notes do
  state all: List[String] = []
  on Note(text: String), do: next with (all: all + [text])
  on All List[String], do: all
end
test "equal at some time" do
  notes = spawn Notes()
  cast Note("a") on notes after 100
  assert.eventually_equal(() -> call All on notes, ["a"])
end
test "a week of jobs" do
  time.pause()
  db = sqlite.open(":memory:")?
  notes = spawn Notes()
  mails: Queue[String] = jobs.queue(db, "mails")?
  _ = spawn Worker(jobs.work(mails, to -> do
    cast Note(to) on notes
    Ok()
  end), 2)
  jobs.schedule(mails, "daily", cron.parse("0 8 * * *")?, time.zone("UTC")?, "day")?
  jobs.add(mails, "now")?
  time.sleep(10)
  assert.equal(call All on notes, ["now"])
  time.sleep(7 * 24 * 3_600_000)
  assert.equal(lists.length(call All on notes), 8)
end
`;
test('`?` fails a test, and a worker sleeps until the next job', () => {
  const start = `# file: src/main.etn\nimport io\nfn main(), do: io.print(1)\n# file: tests/a_test.etn\n`;
  const { errors, results } = runTests(start + TESTS, cfg);
  assert.deepEqual(errors.map((e) => `${e.line}: ${e.message}`), []);
  assert.deepEqual(results.map((t) => (t.error ? `${t.name}, ${t.error.line - 4}: ${t.error.message}` : t.name)), [
    'fine', 'an error, 16: this failed: there is no file nowhere', 'nothing, 20: this was None', 'inside of a function without a name it returns',
    'never equal, 29: expected [2], got [1]', 'equal at some time', 'a week of jobs',
  ]);
});

test('other languages explain it in their own words', () => {
  const aether = preset('aether');
  const all = (c) => fixedRules(c).flatMap((g) => g.rules).join('\n');
  assert.match(all(cfg), /`\?` works in a test/);
  assert.match(all(cfg), /Types, their variants and actors need no module in front/);
  assert.equal(compile('fn f(match: Int) { 1 }', aether).errors[0].message, `\`match\` is a keyword in ${aether.name}, so nothing can have it as its name`);
  assert.match(runTests('test "a" { \n  let n = Err("no")?\n  print(n)\n}', preset('aether', { errors: 'result' })).results[0]?.error.message ?? '', /^this failed: no$/);
});
