import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../public/js/core/engine.js';
import { normalizeConfig } from '../public/js/core/schema.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';

/** What needs no package: calculating, tables as text, addresses, sets and queues. All of it is what Eciton itself prints. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const go = (imports, body, before = '') => run(`${imports.split(' ').map((m) => `import ${m}`).join('\n')}\n\n${before}\nfn main() do\n${body.map((l) => `  io.print(${l})`).join('\n')}\nend\n`, cfg);
const says = (imports, rows, before) => {
  const { error, output } = go(imports, rows.map((r) => r[0]), before);
  assert.equal(error, null, error?.message);
  assert.deepEqual(output, rows.map((r) => r[1]));
};
const fails = (imports, line, message, before) => assert.match(go(imports, [line], before).error?.message ?? '', message);

test('numbers are rounded, raised and written', () => {
  says('io math', [
    ['math.PI, math.round(math.E, 4), math.is_nan(math.sqrt(-1.0))', '3.141592653589793 2.7183 true'],
    ['math.floor(-2.2), math.floor(Decimal("-2.2")), math.ceil(2.2), math.ceil(Decimal("2.0")), math.floor(7)', '-3 -3 3 2 7'],
    ['math.round(2.675, 2), math.round(-0.125, 2), math.round(1e300, 2) == 1e300, math.round(Decimal("2.5"), 3)', '2.68 -0.12 true 2.500'],
    ['math.pow(2, 62), math.pow(-1, 9223372036854775807), math.pow(2, 0.5), math.pow(2.0, -1), math.pow(Decimal("1.05"), 10), math.pow(Decimal(2), -2), math.pow(U8(3), 5)', '4611686018427387904 -1 1.4142135623730951 0.5 1.62889462677744140625 0.25 243'],
    ['math.format(3, 2), math.format(-0.001, 2), math.format(1e21, 0), math.format(-1234.5, 2, ".", ",")', '3.00 0.00 1000000000000000000000 -1.234,50'],
    ['math.mod(-7, 3), math.clamp(-3, 0, 10), math.to_base(-255, 16)', '2 0 -ff'],
  ]);
  fails('io math', 'math.pow(2, 63)', /does not fit in an Int/);
  fails('io math', 'math.pow(2, -1)', /a negative power of an integer/);
  fails('io math', 'math.pow(Decimal("1.1"), 1000000000000)', /more than 10000 digits/);
  fails('io math', 'math.pow(2, "a")', /the exponent of `math.pow` is an Int or a Float, not String/);
  fails('io math', 'math.round(1.5, 9000000)', /0 up to 1000 decimals/);
});

test('bits keep the width of their type', () => {
  says('io math', [
    ['math.bit_and(12, 10), math.bit_or(12, 10), math.bit_xor(12, 10), math.bit_not(U8(1)), math.bit_not(I8(1))', '8 14 6 254 -2'],
    ['math.shift_left(1, 63), math.shift_left(1, 64), math.shift_left(U8(255), 4), math.shift_right(-1, 99), math.shift_right(math.bit_not(U64(0)), 63)', '-9223372036854775808 0 240 -1 1'],
    ['math.bit_count(-1), math.bit_count(I8(-1))', '64 8'],
  ]);
  fails('io math', 'math.shift_left(1, -1)', /use the other direction/);
});

test('texts are taken apart', () => says('io strings', [
  ['strings.words(" green\\u{a0}tea\\n"), strings.find_last("ünü ünü", "ü"), strings.code_points("Aë😀")', '["green", "tea"] Some(6) [65, 235, 128512]'],
  ['strings.from_code_points([84, 128512]), strings.from_code_points([55296]), strings.from_code_points([-1])', 'Some("T😀") None None'],
  ['strings.parse_int("ff", 16), strings.parse_int(" -101 ", 2), strings.parse_int("12", 2), strings.parse_int("zzzzzzzzzzzzzzzz", 36), strings.distance("kitten", "sitting")', 'Some(255) Some(-5) None None 3'],
]));

test('CSV becomes structs and goes back', () => {
  const order = 'type Kind =\n  | Food\n  | @csv.Name("hot drink") Drink\n\nstruct Order do\n  item: String\n  @csv.Name("unit price")\n  price: Decimal\n  kind: Kind = Food\n  is_paid: Bool\n  note: Option[String]\nend\n\nstruct Bad do\n  tags: List[String]\nend\n\nfn orders(text: String) Result[List[Order], String], do: csv.read(text)\n\nfn rows(text: String) List[(Int, Bool)] do\n  rows: List[(Int, Result[Order, String])] = results.unwrap(csv.read_each(text))\n  lists.map(rows, (line, row) -> (line, results.is_ok(row)))\nend\n';
  const text = '"is_paid,item, unit price ,kind,note\\r\\nTRUE,tea,2.50,hot drink,\\r\\nfalse,\\"jam, red\\",3,Food,x\\n"';
  says('io csv lists results', [
    [`orders(${text})`, 'Ok([Order { item: "tea", price: 2.50, kind: Drink, is_paid: true, note: None }, Order { item: "jam, red", price: 3, kind: Food, is_paid: false, note: Some("x") }])'],
    ['orders("item,unit price,is_paid\\ntea,x,true")', 'Err("line 2, unit price: expected a number, got \\"x\\"")'],
    ['csv.write([Order(item: "a,b", price: Decimal(1), kind: Food, is_paid: true, note: None)]) == "item,unit price,kind,is_paid,note\\r\\n\\"a,b\\",1,Food,true,\\r\\n"', 'true'],
    ['csv.parse("a,b\\n1,\\"2\\n")', 'Err("line 2: this quote has no end")'],
    ['rows("item,unit price,is_paid\\ntea,1,true\\njam,x,true\\nbun,2,false\\n")', '[(2, true), (3, false), (4, true)]'],
  ], order);
  fails('io csv lists results', 'csv.write([Bad(tags: ["a"])])', /`tags` in Bad is List\[String\], and a cell of CSV holds a single value/, order);
});

test('addresses, sets, queues and UUIDs', () => {
  says('io urls results', [
    ['urls.parse("HTTPS://ada:p%40w@A.b:8443/x y?q=green+tea#top") |> results.map(u -> (u.host, u.port, u.path, u.query, u.password))', 'Ok(("a.b", Some(8443), "/x%20y", [("q", "green tea")], Some("p@w")))'],
    ['urls.parse("shop.example"), urls.parse("http://a:0")', 'Err("an address starts with a scheme, like https://") Err("there is no port 0")'],
    ['urls.join("http://a/b/c/d;p?q", "../../../g"), urls.join("http://a/b", "?y"), urls.join("http://a/", "//g"), urls.join("http://a/", "javascript:alert(1)") |> results.is_ok', 'Ok("http://a/g") Ok("http://a/b?y") Ok("http://g/") false'],
  ]);
  says('io sets queues ids strings', [
    ['sets.from([2, 1, 2]) |> sets.to_list, sets.from([1, 2]) == sets.from([2, 1])', '[2, 1] true'],
    ['queues.new() |> queues.put(5, "b") |> queues.put(1, "a") |> queues.put(5, "c") |> queues.to_list', '["a", "b", "c"]'],
    ['ids.parse("F47AC10B-58CC-4372-A567-0E02B2C3D479"), ids.parse("x"), strings.length(ids.v7().value)', 'Some(Uuid("f47ac10b-58cc-4372-a567-0e02b2c3d479")) None 36'],
  ]);
});

test('files are copied, moved, found and deleted', () => {
  const body = ['files.make_folder("/a/b") |> results.is_ok, files.write("/a/x.txt", "one"), files.write_atomic("/a/b/y.txt", "two"), files.write_atomic("/none/y", "")',
    'files.info("/a/x.txt") |> results.map(i -> (i.kind, i.size, i.mode)), files.info("/no")',
    'files.copy("/a", "/c"), files.copy("/a/x.txt", "/a/x.txt"), files.copy_all("/a", "/a/b/new"), files.copy_all("/a", "/c")',
    'files.walk("/c") |> results.map(all -> lists.map(all, i -> i.path)), files.glob("/{a,c}/**/*.txt")',
    'files.rename("/c", "/d"), files.exists("/c"), files.read("/d/b/y.txt"), files.rename("/d", "/a")',
    'files.delete_all("/d"), files.exists("/d/b"), files.delete_all("/d"), files.delete_all("/a/.."), files.exists("/a/x.txt")',
    'tasks.async(() -> results.unwrap(files.temp_folder())) |> tasks.await |> results.map(files.exists)'];
  says('io files lists results tasks', [
    [body[0], 'true Ok() Ok() Err("there is no folder for /none/y")'],
    [body[1], 'Ok((File, 3, "644")) Err("there is no file /no")'],
    [body[2], 'Err("/a is a folder, and `files.copy_all` copies those") Err("/a/x.txt and /a/x.txt are the same file") Err("/a/b/new is inside of /a, so copying it would never end") Ok()'],
    [body[3], 'Ok(["/c/b", "/c/b/y.txt", "/c/x.txt"]) ["/a/b/y.txt", "/a/x.txt", "/c/b/y.txt", "/c/x.txt"]'],
    [body[4], 'Ok() false Ok("two") Err("/a: directory not empty")'],
    [body[5], 'Ok() false Ok() Err("`/a/..` is not deleted with everything in it, as this is more likely a mistake") true'],
    [body[6], 'Ok(false)'],
  ]);
});

test('what only a real system can do says so', () => {
  says('io processes dns system', [
    ['processes.output("git", ["log"])', 'Err("cannot run git: the simulator cannot start other programs")'],
    ['dns.addresses("localhost"), system.cores()', 'Ok(["127.0.0.1"]) 1'],
  ]);
  fails('io archives', 'archives.zip({"a": b"b"})', /does not pack or unpack archives/);
  fails('io files', 'files.link("a", "b")', /has no links/);
});

const program = (imports, lines, before = '') => run(`${imports.split(' ').map((m) => `import ${m}`).join('\n')}\n\n${before}\nfn main() do\n${lines.map((l) => `  ${l}`).join('\n')}\nend\n`, cfg);

test('a value that nobody uses is a mistake, if the line surely does nothing', () => {
  const other = 'fn other() Int do\n  io.print(0)\n  1\nend\n';
  for (const [line, isLost] of [
    ['lists.append([1], 2)', true], ['[1] |> lists.append(2)', true], ['1 == 2', true], ['"a"', true], ['strings.upper("a")', true], ['[1, 2]', true], ['lists.map([1], n -> n + 1)', true],
    ['_ = lists.append([1], 2)', false], ['lists.map([1], n -> io.print(n))', false], ['results.unwrap(json.parse("1"))', false], ['other()', false], ['lists.append([1], other())', false], ['io.inspect(1)', false], ['[1] |> lists.for_each(io.print)', false],
  ]) {
    const { error } = program('io json lists results strings', [line, 'io.print(other())', 'io.print(lists.length([1]), strings.length(""), results.is_ok(json.parse("1")))'], other);
    if (isLost) assert.match(error?.message ?? `nothing about ${line}`, /^nobody uses this value/);
    else assert.equal(error, null, `${line}: ${error?.message}`);
  }
});

test('a number in a conversion never has to be an Int', () => says('io', [['U64(18446744073709551615), U8(255)', '18446744073709551615 255']]));

test('whoever monitors too late hears it too', () => {
  const { error, output } = program('io time', ['worker = spawn work()', 'time.sleep(20)', 'monitor worker', 'receive do', '  Down(who, _) -> io.print(who == worker)', 'end', 'monitor rooms("none")', 'receive do', '  Down(_, reason) -> io.print(reason)', 'end'],
    'actor Room do\n  on Get Int, do: 1\nend\nregistry rooms: Room\nfn work() do\nend\n');
  assert.deepEqual([error?.message, output], [undefined, ['true', 'nobody is registered as rooms("none")']]);
});

test('dates and money are written as in a country', () => {
  const locale = (tag) => `locales.Locale(tag: "${tag}")`;
  says('io locales results time', [
    [`locales.date(${locale('id-ID')}, 1798531200000, results.unwrap(time.zone("Asia/Jakarta")), Full)`, 'Selasa, 29 Desember 2026'],
    [`locales.date(${locale('th-TH')}, 1798531200000, results.unwrap(time.zone("UTC")), Long)`, '29 ธันวาคม 2569'],
    [`locales.money(${locale('id-ID')}, Decimal("15000"), "IDR"), locales.money(${locale('en-US')}, Decimal("-1.5"), "USD")`, 'Rp\u00a015.000 -$1.50'],
    [`locales.relative(${locale('en-GB')}, 0, 172_800_000), locales.choose("fr, ms;q=0.5", locales.all()).tag`, '2 days ago ms-MY'],
  ]);
});
