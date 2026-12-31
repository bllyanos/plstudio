import test from 'node:test';
import assert from 'node:assert/strict';
import { run, runTests } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { fails, prints } from './helpers.js';

/** What the library says about its own errors, the clock of a test, and fields that tell missing from null. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const program = (imports, body, before = '') => `${imports.split(' ').map((m) => `import ${m}`).join('\n')}\n${before}\nfn main() do\n  ${body.trim().replaceAll('\n', '\n  ')}\nend\n`;
const tested = (text) => runTests(`# file: src/main.etn\nimport io\nfn main(), do: io.print(1)\n# file: tests/main_test.etn\n${text}`, cfg);

test('errors of files say what they are about, whatever a path is called', () => prints(cfg, program('files results io', `
shown(files.read("nope: permission denied"))
shown(files.write("nope/a", ""))
shown(files.list("nope"))
_ = files.make_folder("there is no file x")
shown(files.read("there is no file x"))
io.print(files.is_denied("a: permission denied"), files.is_denied("a: operation not permitted"), files.is_missing("a: permission denied"))
`, 'fn shown[A](found: Result[A, String]) do\n  why = results.unwrap_err(found)\n  io.print(why, files.is_missing(why), files.is_denied(why))\nend'),
'there is no file nope: permission denied true false', 'there is no folder for nope/a true false', 'there is no folder nope true false', './there is no file x is a folder false false', 'true true false'));

test('a request says whether a server can have seen it', () => {
  const { error, output } = run(program('http io results time', `
shown(http.get("http://localhost:1/: it took too long"))
shown(http.get("cannot connect to you"))
server = spawn HttpServer(0, answer)
port = call Port() on server
shown(http.send(http.Outgoing(method: "POST", url: "http://localhost:#{port}/slow", timeout: 100)))
shown(http.get("http://localhost:#{port}/on"))
shown(http.connect("ws://localhost:1/", _ -> spawn Quiet()))
shown(http.connect("ws://localhost:#{port}/no", _ -> spawn Quiet()))
shown(http.connect("ftp://localhost", _ -> spawn Quiet()))
`, `fn shown[A](found: Result[A, String]) do
  why = results.unwrap_err(found)
  io.print(why, http.is_timeout(why), http.is_unreachable(why))
end
actor Quiet do
  on Received(_: String), do: stop
end
fn answer(request: Request) Response do
  match request.path do
    ["slow"] -> do
      time.sleep(2_000)
      http.status(204)
    end
    ["on"] -> http.redirect("http://localhost:1/")
    _ -> http.status(404)
  end
end`), cfg);
  assert.equal(error, null, error?.message);
  assert.deepEqual(output.map((l) => l.replace(/:\d{5}\//g, ':PORT/')), [
    'cannot connect to http://localhost:1/: it took too long: connection refused false true',
    'cannot fetch cannot connect to you: an address starts with http:// or https:// false false',
    'cannot fetch http://localhost:PORT/slow: it took too long true false',
    'cannot fetch http://localhost:PORT/on: connection refused false false',
    'cannot connect to ws://localhost:1/: connection refused false true',
    'cannot open a WebSocket at ws://localhost:PORT/no: the server answers 404 Not Found false false',
    'cannot open a WebSocket at ftp://localhost: an address starts with ws:// or wss:// false false',
  ]);
});

test('errors of a database are told apart by how they begin', () => prints(cfg, program('sqlite io', `
for why in ["UNIQUE constraint failed: users.email", "CHECK constraint failed: age > 0", "the database is busy: after 5 ms", "database is locked: another program is writing", "the database says: database is locked: x"] do
  io.print(sqlite.is_conflict(why), sqlite.is_busy(why))
end`), 'true false', 'false false', 'false true', 'false true', 'false false'));

const LATER = `import assert
import tables
import time
actor Later(all: Table[String, Int], ms: Int) do
  on Start, do: cast Put on self after ms
  on Put(), do: tables.put(all, "a", 1)
end
`;
test('a test pauses the clock and waits until something is true', () => {
  const { results, error } = tested(`${LATER}
test "a day" do
  time.pause()
  start = time.now()
  time.sleep(86_400_000)
  assert.equal(time.now() - start, 86_400_000)
end
test "arrives" do
  all: Table[String, Int] = tables.new()
  _ = spawn Later(all, 1_000)
  assert.eventually(() -> tables.get(all, "a") == Some(1))
end
test "arrives within an hour" do
  time.pause()
  all: Table[String, Int] = tables.new()
  _ = spawn Later(all, 3_000_000)
  assert.eventually(() -> tables.get(all, "a") == Some(1), 3_600_000)
end
`);
  assert.equal(error, null, error?.message);
  assert.equal(results.length, 3);
  assert.match(tested(`${LATER}test "never" do\n  assert.eventually(() -> false, 50)\nend\n`).results[0].error.message, /this was still not true after 50 ms/);
  fails(cfg, program('time', 'time.pause()'), 'runtime', /`time\.pause` only works in tests/);
});

const CHANGES = `struct Changes do
  name: Option[String]
  email: Option[Option[String]]
end
newtype Note = Option[Option[Int]]
struct Box[A] do
  value: Option[A]
  note: Note = Note(None)
end`;
test('a field tells what is missing from what is null', () => prints(cfg, program('json yaml io results', `
for text in ["{}", "{\\"name\\": null, \\"email\\": null}", "{\\"email\\": \\"a\\"}"] do
  read: Result[Changes, String] = json.read(text)
  same: Result[Changes, String] = yaml.read(text)
  changes = results.unwrap(read)
  back: Result[Changes, String] = yaml.read(yaml.write(changes))
  io.print(changes, read == same, read == back, json.write(changes), json.write(json.from(changes)) == json.write(changes))
end
`, CHANGES),
'Changes { name: None, email: None } true true {"name":null} true',
'Changes { name: None, email: Some(None) } true true {"name":null,"email":null} true',
'Changes { name: None, email: Some(Some("a")) } true true {"name":null,"email":"a"} true'));

test('the same goes for newtypes and type parameters, but not for lists', () => prints(cfg, program('json io', `
plain: Box[Int] = Box(value: None)
double: Box[Option[Int]] = Box(value: None)
empty: Box[Option[Int]] = Box(value: Some(None), note: Note(Some(None)))
io.print(json.write(plain), json.write(double), json.write(empty), json.write([double, empty]))
back: Result[Box[Option[Int]], String] = json.read("{\\"value\\": null, \\"note\\": null}")
io.print(back == Ok(empty))
all: List[Option[Option[Int]]] = [None, Some(Some(1))]
io.print(json.write(all))
`, CHANGES), '{"value":null} {} {"value":null,"note":null} [{},{"value":null,"note":null}]', 'true', '[null,1]'));
