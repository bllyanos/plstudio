import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fails } from './helpers.js';
import { run, runTests } from '../public/js/core/engine.js';
import { applies, hasServices, normalizeConfig } from '../public/js/core/schema.js';
import { fixedRules, standardLibrary } from '../public/js/core/rules.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { PRESETS } from '../public/js/core/presets.js';
import { Bytes } from '../public/js/core/values.js';
import { FILES } from '../public/js/core/library.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { missingIn, sourceModule, sourceNames } from '../public/js/core/library/index.js';
import { CRYPTO, hmac, isSigned, pbkdf2, publicKey, sha256, sha512, sign } from '../public/js/core/library/crypto.js';
import { Frames, Refusal, Requests, masked, sha1, textFrame, utf8 } from '../public/js/core/library/wire.js';
import { compare } from '../scripts/library-compare.js';
import { SOURCES } from '../public/js/core/library/sources.js';

const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const main = (body, before = '', imports = 'io') => `${imports.split(' ').map((m) => `import ${m}`).join('\n')}\n\n${before}\nfn main() do\n${body.split('\n').map((l) => `  ${l}`).join('\n')}\nend\n`;
const says = (body, lines, before, imports) => {
  const code = main(body, before, imports), { error, output } = run(code, cfg);
  assert.equal(error, null, `${error?.message}, line ${error?.line}\n${code}`);
  assert.equal(output.join('\n'), lines.join('\n'));
};

test('only a design that asks for it has the library for services', () => {
  assert.ok(hasServices(cfg));
  assert.equal(normalizeConfig({ ...LIBRARY_DESIGN, services: undefined }).services, 'none');
  for (const { config } of PRESETS) {
    const c = normalizeConfig({ ...config, services: 'built' });
    if (applies('services', c)) continue;
    assert.ok(!hasServices(c), c.name);
    assert.equal(markdownSpec(c), markdownSpec({ ...c, services: 'none' }), c.name);
  }
  fails({ ...cfg, services: 'none' }, main('io.print(yaml.write(1))', '', 'io yaml'), 'link', /yaml/);
});

test('the simulator has everything that the library asks for', () => {
  for (const name of sourceNames()) assert.deepEqual(missingIn(sourceModule(name)).map((n) => `${name}.${n.name}`), []);
  const say = console.log, lines = [];
  console.log = (line) => lines.push(line);
  try {
    assert.equal(compare(SOURCES), 0);
    const other = { ...SOURCES, brand_new: 'pub fn one() Int, do: 1\n', math: SOURCES.math.replace('pub extern fn', 'pub extern fn other(x: Int) Int\npub extern fn') };
    delete other.yaml;
    assert.equal(compare(other), 1);
  } finally { console.log = say; }
  const said = lines.join('\n');
  for (const part of [/gone +yaml/, /new +brand_new/, /new +math\.other\/1/, /not run +math\.other\/1/]) assert.match(said, part);
});

test('the specification says what the library says about itself', () => {
  const groups = new Map(standardLibrary(cfg).map((g) => [g.title, g]));
  for (const name of sourceNames()) for (const n of sourceModule(name).body.filter((x) => x.vis === 'pub' && x.docs)) {
    const g = groups.get(name);
    assert.ok([...g.rows, ...g.types].some((r) => r.about.startsWith(n.docs.trim()) && r.text.includes(n.name ?? n.names[0])), `${name}.${n.name}`);
  }
  const text = markdownSpec(cfg);
  assert.match(text, /### kv\n\nA persistent key-value store/);
  assert.match(text, /`fn within\[K, V\]\(store: Store\[K, V\], tx: Address\[Database\]\) Store\[K, V\]` \| Returns the store as part of a transaction/);
  assert.match(text, /actor Listener\(port: Int, .*\n {2}on Port Int\n/);
  assert.ok(!text.includes('#|'), 'lines that only help an example to run stay out');
  assert.ok(fixedRules(cfg).some((g) => g.title === 'The library for services'));
  assert.ok(!fixedRules({ ...cfg, services: 'none' }).some((g) => g.title === 'The library for services'));
});

test('data without a type, as JSON and YAML', () => {
  says(`io.print(json.parse("""{"a": [1, 2.5, null, true]}"""))
io.print(json.parse("[1,]"))
io.print(json.write(json.from((1, Some("x")))))
io.print(yaml.write({"a": [1, 2], "b": []}))
found: Result[Map[String, List[Int]], String] = yaml.read("a: [1, 2]\\nb:\\n  - 3\\n")
io.print(found)
io.print(results.is_err(yaml.parse("a: 1\\na: 2")))`,
  ['Ok(Object({"a": Array([Whole(1), Number(2.5), Null, Flag(true)])}))', 'Err("line 1, column 4: there is a comma too many before this")', '[1,"x"]', 'a:\n  - 1\n  - 2\nb: []\n', 'Ok({"a": [1, 2], "b": [3]})', 'true'], '', 'io json yaml results');
});

test('rules for data, command lines and types that are looked at', () => {
  const options = `struct Options do
  @args.Positional
  file: String
  ## How many.
  @args.Short("n")
  @validations.Min(Fixed(1))
  top: Int = 10
end
`;
  says(`io.print(args.parse(Options, ["a.txt", "-n", "3"]))
io.print(results.is_err(args.parse(Options, ["a.txt", "-n", "0"])))
found: Result[Options, List[Problem]] = validations.json("""{"file": "a", "top": 0}""")
match found do
  Ok(_) -> io.print("ok")
  Err(problems) -> for p in problems do
    io.print(p.path, "-", p.message)
  end
end
io.print(lists.map(reflection.fields(Options), f -> (f.name, f.kind, f.docs)))`,
  ['Ok(Options { file: "a.txt", top: 3 })', 'true', 'top - has to be at least 1', '[("file", "String", ""), ("top", "Int", "How many.")]'], options, 'io args lists reflection results validations');
});

test('hashes and signatures are the real ones', () => {
  const same = (mine, real) => assert.equal(Buffer.from(mine).toString('hex'), Buffer.from(real).toString('hex'));
  for (const size of [0, 3, 55, 56, 64, 111, 112, 300]) {
    const data = Array.from({ length: size }, (_, i) => (i * 7) % 256), real = Buffer.from(data);
    same(sha1(data), crypto.createHash('sha1').update(real).digest());
    same(sha256(data), crypto.createHash('sha256').update(real).digest());
    same(sha512(data), crypto.createHash('sha512').update(real).digest());
    same(hmac(data, data), crypto.createHmac('sha256', real).update(real).digest());
  }
  same(pbkdf2([1, 2], [3, 4], 100, 40), crypto.pbkdf2Sync(Buffer.from([1, 2]), Buffer.from([3, 4]), 100, 40, 'sha256'));
  // The second example of RFC 8032.
  const seed = [...Buffer.from('4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb', 'hex')];
  same(publicKey(seed), Buffer.from('3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c', 'hex'));
  const signature = sign(seed, [0x72]);
  same(signature, Buffer.from('92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00', 'hex'));
  assert.ok(isSigned(publicKey(seed), [0x72], signature) && !isSigned(publicKey(seed), [0x73], signature));
  const one = [1, ...Array(31).fill(0)];
  assert.ok(!isSigned(one, [0x72], [...one, ...Array(32).fill(0)]));
  const key = Array(32).fill(5), sealed = CRYPTO['crypto.seal'](null, [new Bytes(key), new Bytes([1, 2, 3])]).args[0].data;
  const open = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(sealed.slice(0, 12)));
  open.setAuthTag(Buffer.from(sealed.slice(-16)));
  same(Buffer.concat([open.update(Buffer.from(sealed.slice(12, -16))), open.final()]), [1, 2, 3]);
  says(`hash = crypto.hash_password("a b")
io.print(crypto.is_password("a b", hash), crypto.is_password("a", hash), crypto.is_outdated(hash))
key = strings.bytes("12345678901234567890123456789012")
sealed = results.unwrap(crypto.seal(key, b"secret"))
io.print(crypto.open(key, sealed), crypto.open(key, sealed + b"x"))`,
  ['true false false', 'Ok(b"secret") Err("this was not sealed with this key, or somebody changed it")'], '', 'io crypto results strings');
});

test('a store and jobs run in memory, and other SQL is refused', () => {
  says(`db = results.unwrap(sqlite.open(":memory:"))
visits: Store[(String, Int), Visit] = results.unwrap(kv.store(db, "visits"))
io.print(kv.put(visits, ("b", 1), Visit(count: 2)), kv.put(visits, ("a", 2), Visit(count: 3)))
io.print(kv.get(visits, ("b", 1)), kv.get(visits, ("b", 2)))
io.print(kv.list(visits))
io.print(kv.put_for(visits, ("c", 1), Visit(count: 1), 50))
time.sleep(60)
io.print(kv.has_key(visits, ("c", 1)))`,
  ['Ok() Ok()', 'Ok(Some(Visit { count: 2 })) Ok(None)', 'Ok([(("a", 2), Visit { count: 3 }), (("b", 1), Visit { count: 2 })])', 'Ok()', 'Ok(false)'], 'struct Visit do\n  count: Int\nend\n', 'io kv results sqlite time');
  fails(cfg, main('db = results.unwrap(sqlite.open(":memory:"))\nio.print(call Run("create table a (b text)") on db)', '', 'io results sqlite'), 'runtime', /the simulator has no SQL/);
});

const ROUTE = `fn route(request: Request) Response
fn route(Request(path: ["old"], ..)), do: http.redirect("/new")
fn route(Request(path: ["events"], ..)), do: http.events(out -> do
  cast Send(http.event("one")) on out
  cast Send(http.event("two")) on out
end)
fn route(Request(path: ["crash"], ..)), do: panic("oh")
fn route(Request(path: ["echo"], ..)), do: http.websocket(socket -> spawn Echo(socket))
fn route(request), do: http.text("#{request.method} #{request.path} #{results.unwrap(http.body_text(request))}")

actor Echo(socket: Address[WebSocket]) do
  on Received(text: String), do: cast Send(strings.upper(text)) on socket
end

actor Client(to: Address[Ear]) do
  on Received(text: String), do: cast Heard(text) on to
end

actor Ear do
  state heard: String = ""
  on Heard(text: String), do: next with (heard: text)
  on Last() String, do: heard
end
`;

test('a program reaches its own web server, and nobody else', () => {
  says(`web = spawn HttpServer(0, route)
at = "http://localhost:#{call Port on web}"
text = answer -> results.unwrap(strings.from_bytes(results.unwrap(answer).body))
io.print(text(http.get(at + "/a/b")))
io.print(text(http.post_json(at + "/c", [1, 2])))
io.print(results.unwrap(http.get(at + "/old")).url == at + "/new")
io.print(text(http.get(at + "/events")))
io.print(results.unwrap(http.get(at + "/crash")).status)
io.print(text(http.send(http.with_pieces(http.Outgoing(method: "PUT", url: at + "/pieces"), out -> do
  cast Send(b"in ") on out
  cast Send(b"pieces") on out
  Ok()
end))))
io.print(http.get("http://localhost:1/"))
io.print(http.get("https://example.com/"))
io.print(http.get("http://nowhere.invalid/"))`,
  ['GET ["a", "b"] ', 'POST ["c"] [1,2]', 'true', 'data: one\n\ndata: two\n\n', '[HttpRequest crashed: oh. Stopped]', '500', 'PUT ["pieces"] in pieces', 'Err("cannot connect to http://localhost:1/: connection refused")', 'Err("cannot connect to https://example.com/: the simulator has no network, and only reaches what this program starts itself")', 'Err("cannot connect to http://nowhere.invalid/: there is no such host")'], ROUTE, 'io http results strings');
});

test('both sides of a WebSocket', () => {
  says(`web = spawn HttpServer(0, route)
ear = spawn Ear()
socket = results.unwrap(http.connect("ws://localhost:#{call Port on web}/echo", _ -> spawn Client(ear)))
cast Send("hello") on socket
time.sleep(5)
io.print(call Last on ear)
cast Close on socket
time.sleep(5)
io.print(actors.alive(socket))`, ['HELLO', 'false'], ROUTE, 'actors io http results strings time');
});

/** What comes of these bytes, in pieces of any size. */
function requests(text, size = 1000) {
  const reader = new Requests('me'), all = utf8(text), out = [];
  for (let at = 0; at < all.length; at += size) {
    reader.add(all.slice(at, at + size));
    try { for (let r; (r = reader.next());) { out.push(r); reader.answer(200, [], []); } } catch (e) { if (e instanceof Refusal) return e.status; throw e; }
  }
  return out;
}

test('requests are read strictly, however they are cut', () => {
  const two = 'POST /a%20b?x=1+2 HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\nhiPUT / HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n';
  for (const size of [1, 2, 7, 1000]) assert.deepEqual(requests(two, size).map((r) => [r.method, r.path, r.query, r.body.length]), [['POST', ['a b'], [['x', '1 2']], 2], ['PUT', [], [], 3]]);
  const get = (more) => `GET / HTTP/1.1\r\nhost: x\r\n${more}\r\n\r\n`;
  assert.equal(requests(get('content-length: 1\r\ncontent-length: 1')), 400);
  assert.equal(requests(get('content-length: 1\r\ntransfer-encoding: chunked')), 400);
  assert.equal(requests(get('transfer-encoding: gzip, chunked')), 501);
  assert.equal(requests(get('a : b')), 400);
  assert.equal(requests('GET /../a HTTP/1.1\r\nhost: x\r\n\r\n'), 400);
  assert.equal(requests('GET / HTTP/1.1\r\n\r\n'), 400);
  assert.equal(requests('GET / HTTP/2.0\r\nhost: x\r\n\r\n'), 505);
  assert.equal(requests(get(`a: ${'x'.repeat(70_000)}`)), 431);
  assert.equal(requests(`GET /${'x'.repeat(70_000)}`), 414);
  assert.equal(requests(get(Array.from({ length: 101 }, (_, i) => `a${i}: b`).join('\r\n'))), 431);
});

test('frames are read strictly too', () => {
  const server = new Frames(masked(textFrame('hé'.repeat(200))), false);
  assert.equal(server.next().text, 'hé'.repeat(200));
  assert.equal(new Frames(textFrame('a'), false).next().over, 'mistake', 'a client has to mask');
  assert.equal(new Frames(masked(textFrame('a')), true).next().over, 'mistake', 'a server does not');
  const long = masked([0x81, 127, 0, 0, 0, 0, 0xff, 0, 0, 0]);
  assert.equal(new Frames(long, false).next().over, 'mistake', 'nobody waits for so much');
});

test('connections of bytes, and a file that is read in parts', () => {
  says(`listener = spawn Listener(0, socket -> spawn Shout(socket))
shop = results.unwrap(tcp.open("localhost", call Port on listener))
io.print(call Write(b"tea") on shop, call Read on shop)
io.print(call Read(20) on shop)
io.print(call Write(b"bye") on shop, call Read on shop, call Read on shop)
_ = files.write("/tmp/a.txt", "one\\ntwo")
file = results.unwrap(files.open("/tmp/a.txt", Reading))
io.print(call ReadLine on file, call ReadLine on file, call ReadLine on file)`,
  ['Ok() Ok(Some(b"tea!"))', 'Err("nothing came for 20 ms")', 'Ok() Ok(Some(b"bye")) Ok(None)', 'Ok(Some("one")) Ok(Some("two")) Ok(None)'], `actor Shout(socket: Address[Socket]) do
  on Received(data: Bytes)
  on Received(b"bye") do
    cast Send(b"bye") on socket
    cast Close on socket
  end
  on Received(data), do: cast Send(data + b"!") on socket
end
`, 'io files results tcp');
});

test('a call at the end takes no room', () => {
  says('io.print(down(100_000), is_even(50_001))', ['0 false'], 'fn down(n: Int) Int, do: if n == 0 do 0 else down(n - 1) end\nfn is_even(n: Int) Bool, do: if n == 0 do true else is_odd(n - 1) end\nfn is_odd(n: Int) Bool, do: if n == 0 do false else is_even(n - 1) end\n');
});

test('what is too large is an error, and not the end of the page', () => {
  const { error } = run(main('io.print(strings.length(grow("aaaaaaaa")))', 'fn grow(s: String) String, do: grow(s + s)\n', 'io strings'), cfg);
  assert.match(error.message, /more than 20 million parts/);
});

test('what was put off can wait for others, also when its task is ended', () => {
  says(`t = tasks.async(() -> do
  _ = tasks.async(() -> late())
  time.sleep(10)
  1
end)
io.print(tasks.await(t))
time.sleep(10)
io.print(call Last on ears("ear"))`, ['Ok(1)', 'put off'], `registry ears: Ear
actor Ear do
  state heard: String = ""
  on Heard(text: String) Bool, do: reply true with (heard: text)
  on Last() String, do: heard
end
fn tell(ear: Address[Ear]) do
  _ = call Heard("put off") on ear
end
fn late() do
  spawn Ear() as ears("ear")
  defer tell(ears("ear"))
  time.sleep(time.infinity)
end
`, 'io tasks time');
});

test('tests run with the library too', () => {
  const code = `# file: main.etn\n${main('io.print(1)')}\n# file: tests/main_test.etn\nimport assert\nimport yaml\n\ntest "a" do\n  assert.is_true(yaml.write(1) == "1\\n")\nend\n`;
  assert.deepEqual(runTests(code, cfg).results.map((r) => r.error), [null]);
});

test('files become a part of the program', () => {
  says('_ = files.write("prices.txt", "x")\nio.print(PRICES, assets.bytes("notes.txt"), "notes.txt" |> assets.text)\nask = path -> http.asset(http.Request(method: "GET", path:, query: {}, headers: {}, peer: ""), PUBLIC, path)\nio.print(maps.keys(PUBLIC), lists.first(ask([]).headers), ask(["app.css"]).body, ask(["x"]).status)',
    ['tea 4\njam 7 b"Buy tea" Buy tea', '["app.css", "index.html"] Some(("content-type", "text/html; charset=utf-8")) b"h1 { color: green }\\n" 404'],
    'PRICES = assets.text("prices.txt")\nPUBLIC = assets.folder("public")\n', 'io assets files http lists maps');
  const wrong = (call, message) => fails(cfg, main(`io.print(${call})`, 'PATH = "notes.txt"\n', 'io assets lists'), 'check', message);
  wrong('assets.text(PATH)', /^`assets\.text` needs a path that is written out here/);
  wrong('["notes.txt"] |> lists.map(assets.bytes)', /^`assets\.bytes` needs a path that is written out here/);
  for (const path of ['/notes.txt', 'public/../notes.txt', '', 'a\\\\b']) wrong(`assets.text("${path}")`, /is no path for `assets`/);
  wrong('assets.text("gone.txt")', /^there is no gone\.txt\. A path in `assets` starts at the folder of the project$/);
  wrong('assets.folder("notes.txt")', /^notes\.txt is a file, and no folder/);
  wrong('assets.text("public")', /^public is a folder/);
  const before = { ...FILES };
  try {
    Object.assign(FILES, { 'public/.secret': 'x', 'public/.git/config': 'x', 'public/a/b.txt': 'x', 'hidden/.x': 'x', 'raw.bin': new Bytes([255]) });
    says('io.print(maps.keys(assets.folder("public")), assets.bytes("raw.bin"))', ['["a/b.txt", "app.css", "index.html"] b"\\xff"'], '', 'io assets maps');
    wrong('assets.folder("hidden")', /^there are no files in the folder hidden$/);
    wrong('assets.text("raw.bin")', /^raw\.bin is no text in UTF-8/);
  } finally { for (const name of Object.keys(FILES)) if (!Object.hasOwn(before, name)) delete FILES[name]; }
});
