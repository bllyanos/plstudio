import test from 'node:test';
import { fails, preset, prints } from './helpers.js';

/** A type for bytes with the functions around it: `bytesType: own`. */
const cfg = (over = {}) => preset('aether', { bytesType: 'own', stdlibNames: 'modules', libraryCalls: 'function', naming: 'snake', textAccess: 'functions', intSizes: 'sized', matching: 'match', matchArrow: 'thin', fnClauses: 'clauses', nullSafety: 'option', errors: 'result', ...over });

test('bytes are looked at, cut and joined', () => {
  prints(cfg(), 'io.print(b"\\x89PNG\\r\\n", bytes.length(b"abc"), bytes.at(b"a", 0), bytes.at(b"a", 1))', 'b"\\x89PNG\\r\\n" 3 Some(97) None');
  prints(cfg(), 'io.print(bytes.slice(b"hello", 1, 3), bytes.slice(b"hello", -5, 99), bytes.slice(b"hello", 3, 1))', 'b"el" b"hello" b""');
  prints(cfg(), 'io.print(bytes.find(b"a, b", b", "), bytes.find(b"abc", b"x"), bytes.find(b"abc", b""), bytes.starts_with(b"abc", b"ab"))', 'Some(1) None Some(0) true');
  prints(cfg(), 'io.print(bytes.join([b"a", b"", b"bc"]), bytes.to_list(b"\\x00\\xff"), bytes.from_list([U8(104), U8(105)]))', 'b"abc" [0, 255] b"hi"');
});

test('they become texts, and come back', () => {
  prints(cfg(), 'io.print(strings.from_bytes(strings.bytes("é")), strings.from_bytes(b"\\xff"))', 'Ok("é") Err("these bytes are no text in UTF-8")');
  prints(cfg(), 'io.print(bytes.to_base64(b"\\xff\\xfe!"), bytes.from_base64("//4h"), bytes.from_base64("YR=="))', '//4h Ok(b"\\xff\\xfe!") Err("this is no Base64")');
  prints(cfg(), 'io.print(bytes.to_hex(b"\\xff\\x01"), bytes.from_hex("FF01"), bytes.from_hex("f"))', 'ff01 Ok(b"\\xff\\x01") Err("bytes have two digits each, from 0 to f")');
  prints(cfg(), 'io.print(files.read_bytes("nothing"))', 'Err("there is no file nothing")');
});

test('in JSON they are a text in base64', () => {
  const p = 'struct P {\n  data: Bytes\n  small: Option<Bytes>\n}\nfn read(s: String) -> Result<P, String> { json.read(s) }\n';
  const c = cfg({ decoding: 'types', interpolation: 'none' });
  prints(c, `${p}io.print(json.write(P(data: b"\\x00\\xffa", small: None)))`, '{"data":"AP9h","small":null}');
  prints(c, `${p}io.print(read("{\\"data\\": \\"AP9h\\", \\"small\\": \\"\\"}") == Ok(P(data: b"\\x00\\xffa", small: Some(b""))))`, 'true');
  prints(c, `${p}io.print(read("{\\"data\\": \\"?\\"}"), read("{\\"data\\": 1}"))`, 'Err("data: expected bytes in base64, got \\"?\\"") Err("data: expected bytes in base64, got 1")');
});

test('they can stand in patterns', () => {
  const kind = 'fn kind(data: Bytes) -> String\nfn kind(b"PING") { "ping" }\nfn kind(b"\\xff") { "odd" }\nfn kind(_) { "else" }\n';
  prints(cfg(), `${kind}io.print(kind(b"PING"), kind(b"\\xff"), kind(b""))`, 'ping odd else');
  fails(cfg(), 'match b"a" {\n  b"a" -> io.print(1)\n  b"\\x61" -> io.print(2)\n  _ -> io.print(3)\n}', 'check', /never runs/);
  fails(cfg(), 'match 1 {\n  b"a" -> io.print(1)\n  _ -> io.print(3)\n}', 'check', /never Bytes/);
});

test('they are no list where a text is none', () => {
  fails(cfg(), 'io.print(b"a"[0])', 'check', /`bytes\.at` gives the byte at a position, and `bytes\.to_list`/);
  fails(cfg(), 'for x in b"a" { io.print(x) }', 'check', /Bytes are no list/);
  prints(cfg({ textAccess: 'direct' }), 'io.print(b"a"[0])\nfor x in b"b" { io.print(x) }', '97', '98');
  fails(cfg({ bytesType: 'list' }), 'io.print(bytes.length([1]))', 'link', /`bytes` belongs to the module `strings`/);
});
