import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { fails, prints } from './helpers.js';
import { compile, run } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { BROKEN, SHORT, Unpacker, deflate, inflate, pack, packMore, unpack } from '../public/js/core/library/gzip.js';
import { acceptsGzip, canBePacked, visitorOf } from '../public/js/core/library/wire.js';
import { normalizeConfig } from '../public/js/core/schema.js';

/** What the library got for texts, lists, the web and databases, and what the simulator does for it. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const main = (body, modules, more = '') => `${modules.split(' ').map((m) => `import ${m}\n`).join('')}${more}\nfn main() do\n${body}\nend\n`;
const text = (s) => [...new TextEncoder().encode(s)];

test('texts are counted in characters', () => prints(cfg, main(`  name = "a🐈ëz"
  io.inspect([strings.slice(name, 1, 3), strings.slice(name, -5, 1), strings.slice(name, 3, 99), strings.slice(name, 3, 1)])
  io.inspect((strings.find(name, "z"), strings.find(name, "b"), strings.split_once("path=a=b", "=")))
  io.inspect((strings.pad_start("🐈", 4, "ab"), strings.pad_end("tea", 6, "."), strings.pad_end("tea", 2, "."), strings.repeat("ab", 3), strings.repeat("ab", -1)))
  io.inspect((strings.lines("tea\\r\\njam\\n"), strings.lines(""), strings.trim_start("  a "), strings.trim_end(" a\\n")))
  io.print(strings.parse_float(" 2.50 "), strings.parse_float(".5"), strings.parse_float("1e999"), strings.parse_decimal("0.10"), strings.parse_int("9223372036854775808"), strings.parse_int("-9223372036854775808"))
  io.print(lists.slice([1, 2, 3, 4], 1, 3), lists.slice([1, 2], -4, 9), lists.slice([1], 3, 1))
  io.print(lists.max(["a", "c", "b"]), lists.partition(1..5, n -> n > 2))`, 'io lists strings'),
'["🐈ë", "a", "z", ""]', '(Some(3), None, Some(("path", "a=b")))', '("aba🐈", "tea...", "tea", "ababab", "")', '(["tea", "jam"], [], "a ", " a")',
'Some(2.5) None None Some(0.10) None Some(-9223372036854775808)', '[2, 3] [1, 2] []', 'Some("c") ([3, 4, 5], [1, 2])'));

test('DEFLATE without a head, as in zlib', () => {
  const data = text('many words, many many words. '.repeat(50)), theirs = [...zlib.deflateRawSync(Buffer.from(data))];
  assert.deepEqual([...zlib.inflateRawSync(Buffer.from(deflate(data)))], data);
  assert.deepEqual(inflate([...theirs, 1, 2, 3], data.length), data);
  assert.equal(inflate(theirs, 10), 'there are more than 10 bytes in this data');
  assert.equal(inflate(theirs.slice(0, 5), 5000), 'the end of the compressed data is missing');
  assert.equal(inflate([255], 9), 'this data is not compressed with DEFLATE, or a part of it is broken');
  return prints(cfg, main('  io.print(bytes.inflate(bytes.deflate(b"many many many") + b"x", 20), bytes.inflate(b"", 1))', 'bytes io'),
    'Ok(b"many many many") Err("the end of the compressed data is missing")');
});

test('gzip packs what others can read, and reads what others packed', () => {
  for (const data of [[], [1], text('aaa'), Array(70_000).fill(97), text('many words, many many words. '.repeat(500)), Array.from({ length: 3000 }, (_, i) => (i * i * 7919) % 251)]) {
    const packed = pack(data);
    assert.deepEqual([...zlib.gunzipSync(Buffer.from(packed))], data);
    assert.deepEqual(unpack(packed, data.length), data);
    for (const level of [0, 1, 9]) assert.deepEqual(unpack([...zlib.gzipSync(Buffer.from(data), { level })], data.length), data);
    // Piece by piece, and every piece can be read as soon as it is there.
    const from = new Unpacker(), all = [];
    let known = [], out;
    for (let at = 0; at < data.length; at += 7000) {
      [known, out] = packMore(known, data.slice(at, at + 7000), false);
      all.push(...out);
      from.add(out);
      assert.deepEqual(from.next(), data.slice(at, at + 7000));
    }
    [known, out] = packMore(known, [], true);
    from.add(out);
    assert.ok(!from.next().length && from.isDone);
    assert.deepEqual([...zlib.gunzipSync(Buffer.from([...all, ...out]))], data);
  }
  const good = pack(text('hello hello hello, how are you?'));
  for (let n = 0; n < good.length; n++) assert.equal(unpack(good.slice(0, n), 100), SHORT);
  assert.equal(unpack([...good, 120], 100), BROKEN);
  for (const at of [0, 1, 3, 12, good.length - 6]) assert.equal(unpack(good.map((b, i) => (i === at ? b ^ 0xe5 : b)), 100), BROKEN, `byte ${at}`);
  assert.equal(unpack(good, 30), 'there are more than 30 bytes in this gzip');
  assert.equal(unpack([...good, ...good], 100).length, 62);
});

test('answers are only packed where that helps', () => {
  const long = text('a'.repeat(1024)), as = (kind) => [['Content-Type', kind]];
  for (const kind of ['text/html; charset=utf-8', 'TEXT/plain', 'application/problem+json', 'image/svg+xml']) assert.ok(canBePacked(200, as(kind), long, 1024) && !canBePacked(200, as(kind), long, 1023), kind);
  for (const kind of ['image/png', 'application/zip', 'font/woff2', '']) assert.ok(!canBePacked(200, as(kind), long, 1024), kind);
  assert.ok(canBePacked(200, [], long, 1024) && !canBePacked(200, [], Array(1024).fill(255), 1024) && canBePacked(200, as('text/event-stream'), null, null) && !canBePacked(200, [], null, null) && !canBePacked(206, as('text/html'), null, null));
  assert.ok(!canBePacked(200, [...as('text/html'), ['cache-control', 'private, No-Transform']], long, 1024));
  for (const all of ['gzip', 'br, GZIP;q=0.5, *;q=0', '*', 'deflate , gzip ; q=1.000']) assert.ok(acceptsGzip(all), all);
  for (const all of ['', 'br', 'gzip;q=0', 'gzip;q=0.000, *', 'x-gzip', 'gzip;q=x']) assert.ok(!acceptsGzip(all), all);
  for (const [peer, who] of [['1.2.3.4:50', '1.2.3.4'], ['1.2.3.4', '1.2.3.4'], ['[2001:db8:1:2:3:4:5:6]:80', '2001:db8:1:2::'], ['2001:db8:1:2:ffff::', '2001:db8:1:2::'], ['[::1]', '::'], ['::ffff:1.2.3.4', '1.2.3.4'], ['unknown', 'unknown'], ['', '']]) assert.equal(visitorOf(peer), who);
});

test('a server packs, sends parts, and says what has not changed', () => prints(cfg, main(`  results.unwrap(files.write("tea.txt", strings.repeat("tea ", 1000)))
  web = spawn HttpServer(0, route)
  at = "http://localhost:#{call Port on web}"
  ask = (path, headers) -> results.unwrap(http.send(http.Outgoing(url: at + path, headers:)))
  part = ask("/file", [("range", "bytes=4-6")])
  io.print(part.status, part.body, options.unwrap(lists.find(part.headers, (name, _) -> name == "content-range")))
  whole = ask("/file", [])
  _, tag = options.unwrap(lists.find(whole.headers, (name, _) -> name == "etag"))
  io.print(bytes.length(whole.body), ask("/file", [("if-none-match", tag)]).status, ask("/none", []).status)
  packed = ask("/page", [("accept-encoding", "gzip")])
  io.print(lists.contains(packed.headers, ("content-encoding", "gzip")), bytes.length(packed.body) < 200)
  io.print(ask("/page", []).body == results.unwrap(bytes.gunzip(packed.body, 10_000)), ask("/pieces", []).body)
  io.print(results.unwrap(http.send(http.Outgoing(method: "HEAD", url: at + "/page"))).status)`, 'bytes files html http io lists options results strings', `
fn route(request: Request) Response
fn route(Request(path: ["file"], ..) as request), do: http.file(request, "tea.txt")
fn route(Request(path: ["none"], ..) as request), do: http.file(request, "none.txt")
fn route(Request(method: "GET", path: ["page"], ..)), do: http.html(html"<p>#{strings.repeat("<tea> ", 500)}</p>")
fn route(Request(path: ["pieces"], ..)) do
  http.stream("text/plain", out -> do
    cast Send(b"one ") on out
    cast Send(b"two") on out
  end)
end
fn route(_), do: http.status(404)`),
'206 b"tea" ("content-range", "bytes 4-6/4000")', '4000 304 404', 'true true', 'true b"one two"', '200'));

test('a store tells who watches it, and jobs are done', () => prints(cfg, main(`  db = results.unwrap(sqlite.open(":memory:"))
  points: Store[String, Int] = results.unwrap(kv.store(db, "points"))
  seen = spawn Seen()
  _ = results.unwrap(kv.watch(points, "ada", change -> seen |> cast Changed(change.value)))
  _ = kv.put(points, "ada", 1)
  _ = kv.put(points, "bob", 2)
  _ = sqlite.transaction(db, tx -> do
    kv.put(kv.within(points, tx), "ada", 7)?
    nothing: Result[Void, String] = Err("not after all")
    nothing
  end)
  time.sleep(50)
  _ = kv.put_for(points, "ada", 3, 200)
  time.sleep(1000)
  io.print(call All on seen)
  queue: Queue[String] = results.unwrap(jobs.queue(db, "mails"))
  _ = jobs.add(queue, "one")
  _ = jobs.add_in(queue, "two", 500)
  spawn jobs.Worker(jobs.work(queue, job -> Ok(io.print("sent", job))), 2)
  time.sleep(2000)
  io.print(jobs.length(queue))`, 'io jobs kv results sqlite time', `
actor Seen do
  state all: List[Option[Int]] = []
  on Changed(value: Option[Int]), do: next with (all: all + [value])
  on All List[Option[Int]], do: all
end`), '[Some(1), Some(3), None]', 'sent one', 'sent two', 'Ok(0)'));

test('sessions and limits stand around a route', () => prints(cfg, main(`  db = results.unwrap(sqlite.open(":memory:"))
  all: Sessions[Int] = results.unwrap(sessions.open(db, "sessions"))
  request = http.Request(method: "GET", path: [], query: {}, headers: {}, peer: "10.0.0.1:4000")
  cookie = results.unwrap(sessions.start(all, request, 7))
  known = request with (headers: {"cookie": "session=#{cookie.value}"})
  io.print(sessions.find(all, request), sessions.find(all, known))
  _ = sessions.finish(all, known)
  io.print(sessions.find(all, known))
  route = http.limit(_ -> http.text("tea"), spawn Limiter(2, 60_000), http.visitor)
  io.print(lists.map(1..3, _ -> route(request).status))`, 'http io lists results sessions sqlite'), 'Ok(None) Ok(Some(7))', 'Ok(None)', '[200, 200, 429]'));

test('a schema has what the types say', () => prints(cfg, main(`  answer = openapi.gives_json(200, "teas", Page(items: [Tea(name: "Assam", kind: Black)]))
  io.print(json.write(answer.schema))`, 'io json openapi validations', `
struct Page[A] do
  items: List[A]
end
## What somebody can drink.
struct Tea do
  ## As it stands on the box.
  @validations.Max(Fixed(50))
  name: String
  @json.Name("grams")
  size: U8 = 100
  kind: Kind
  origin: Option[String] = None
end
type Kind = Black | Mix(parts: (Int, Float))`),
'{"schema":{"$ref":"#/components/schemas/Page_Tea"},"parts":{"Page_Tea":{"type":"object","properties":{"items":{"type":"array","items":{"$ref":"#/components/schemas/Tea"}}},"required":["items"]},"Tea":{"type":"object","properties":{"name":{"type":"string","maxLength":50,"description":"As it stands on the box."},"grams":{"type":"integer","minimum":0,"maximum":255,"default":100},"kind":{"$ref":"#/components/schemas/Kind"},"origin":{"anyOf":[{"type":"string"},{"type":"null"}]}},"required":["name","kind"],"description":"What somebody can drink."},"Kind":{"oneOf":[{"type":"string","enum":["Black"]},{"type":"object","properties":{"type":{"const":"Mix"},"parts":{"type":"array","prefixItems":[{"type":"integer","format":"int64"},{"type":"number"}],"minItems":2,"maxItems":2}},"required":["type","parts"]}]}}}'));

test('what a browser cannot do says so', () => {
  prints(cfg, main('  letter = mail.Mail(from: "a@example.com", to: ["b@example.com"], subject: "Hi", text: "Tea?")\n  io.print(mail.send(letter, mail.MailServer(host: "mail.example.com")))\n  io.print(mail.send(letter with (to: ["b"]), mail.MailServer(host: "mail.example.com")))', 'io mail'),
    'Err(NotNow("cannot connect to mail.example.com:587: the simulator has no network, and only reaches what this program starts itself"))', 'Err(Refused("`b` is no address for a mail, like `ada@example.com` or `Ada <ada@example.com>`"))');
  fails(cfg, main('  db = results.unwrap(sqlite.open(":memory:"))\n  count: Result[Option[Int], String] = call First("select 1") on db\n  io.print(count)', 'io results sqlite'), 'runtime', /the simulator has no SQL/);
});

test('a function that has to give nothing may give anything', () => {
  prints(cfg, main('  each(x -> x + 1)\n  each(x -> do\n    if x == 1 do\n      return\n    end\n    x\n  end)\n  io.print("done")', 'io', 'fn each(f: fn(Int)), do: f(1)'), 'done');
  assert.match(compile(main('  each(g)', 'io', 'fn each(f: fn(Int)), do: f(1)\nfn g(x: Int) Int, do: x'), cfg).errors[0].message, /expects fn\(Int\), got fn\(Int\) Int/);
  assert.equal(run(main('  io.print(1)', 'io'), cfg).error, null);
});
