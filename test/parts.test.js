import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { expectedOutput } from '../public/js/core/programs.js';
import { joinsInPatterns, packsBytes } from '../public/js/core/schema.js';
import { markdownSpec } from '../public/js/core/spec.js';

/** Texts and bytes taken apart: `joinPattern` and `bytesPattern`. */
const cfg = (over = {}) => preset('aether', {
  bytesType: 'own', joinPattern: 'join', bytesPattern: 'typed', matching: 'match', matchArrow: 'thin', fnClauses: 'clauses', wholePattern: 'as', listPattern: 'bar',
  armGuard: 'when', concat: 'plus', intSizes: 'sized', entryPoint: 'top', nullSafety: 'option', errors: 'result', ...over,
});
const asked = (rows, calls, type = 'String') => `fn f(x: ${type}) -> String\n${rows.map(([p, v]) => `fn f(${p}) { ${v} }`).join('\n')}\nprint(${calls.map((c) => `f(${c})`).join(', ')})`;
/** What one pattern makes of some bytes. */
const took = (pattern, value, bytes, over) => [cfg(over), `match ${bytes} {\n  ${pattern} -> print(${value})\n  _ -> print("no")\n}`];

test('a string is taken apart around what is known', () => {
  prints(cfg(), asked([['"/users/" + id + ".json"', '"user " + id'], ['"GET " + path', 'path'], ['name + ".md"', '"file " + name'], ['other', '"else " + other']],
    ['"/users/7.json"', '"GET /a"', '"GET "', '"a.md"', '"GET"', '"/users/.jso"']), 'user 7 /a  file a else GET else /users/.jso');
  prints(cfg({ concat: 'angle' }), 'match "ab" {\n  "a" <> rest -> print(rest)\n  _ -> print("no")\n}', 'b');
  prints(cfg(), 'match "aba" {\n  "ab" + x + "ba" -> print("both", x)\n  "a" + "b" + rest as all -> print(rest, all)\n  _ -> print("no")\n}', 'a aba');
  prints(cfg(), 'match Some("id: 7") {\n  Some("id: " + n) when n != "8" -> print(n)\n  _ -> print("no")\n}', '7');
  prints(cfg(), 'match b"\\x89PNG..." {\n  b"\\x89PNG" + rest -> print(rest)\n  _ -> print("no")\n}', 'b"..."');
});

test('joins in patterns say what is wrong', () => {
  const wrong = (rows, message, where = 'syntax', type) => fails(cfg(), asked([...rows.map((p) => [p, '"x"']), ['_', '"y"']], ['"a"'], type), where, message);
  wrong(['a + b'], /only one part can be open/);
  wrong(['"a" + b + c'], /only one part can be open/);
  wrong(['"a" + "b"'], /everything here is known/);
  wrong(['"" + a'], /nothing is known/);
  wrong(['"a" + 1'], /joins strings or bytes with one name/);
  wrong(['"a" + x + b"b"'], /a string and bytes/);
  wrong(['"a" + rest', '"ab" + rest'], /never runs/, 'check');
  wrong(['"a" + rest', '"abc"'], /never runs/, 'check');
  wrong(['"a" + rest', '"a" + other'], /never runs/, 'check');
  wrong(['"a" + rest'], /never String/, 'check', 'Int');
  fails(cfg(), 'fn f(x: String) -> String\nfn f("a" + rest) { rest }\nprint(f("a"))', 'check', /not exhaustive/);
  prints(cfg(), asked([['"ab" + rest', 'rest'], ['"a" + rest', 'rest'], ['"b"', '"b"'], ['_', '"none"']], ['"abc"', '"ac"', '"b"']), 'c c b');
  fails(cfg({ joinPattern: 'none' }), 'match "a" {\n  "a" + b -> print(b)\n  _ -> print(1)\n}', 'syntax', /cannot join/);
});

test('bytes are taken apart by how their parts are stored', () => {
  prints(...took('<<size: U16, text: Bytes(size) | rest>>', 'size, text, rest', 'b"\\x00\\x02hey"'), '2 b"he" b"y"');
  prints(...took('<<size: Little(U16), text: Bytes(size - 1)>>', 'text', 'b"\\x02\\x00h"'), 'b"h"');
  prints(...took('<<last: Bits(1), _: Bits(3), kind: Bits(4), masked: Bits(1), size: Bits(7) | _>>', 'last, kind, masked, size', 'b"\\x81\\x85abc"'), '1 1 1 5');
  prints(...took('<<b"\\x89PNG", a: I8, b: U32, c: I64>>', 'a, b, c', 'b"\\x89PNG\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xfe"'), '-1 4294967295 -2');
  prints(...took('<<n: U8, data: Bytes(n * 4)>>', 'bytesLength(data)'.replace('bytesLength', 'length'), 'bytesJoin'.replace('bytesJoin', '<<200: U8, bytesFromList([U8(7) for i in range(0, 800)]): Bytes>>'), { comprehension: 'for', rangeSyntax: 'call' }), '800');
  prints(...took('<<size: U16, text: Bytes(size)>>', 'text', 'b"\\x00\\x02h"'), 'no');
  prints(...took('<<size: U16, text: Bytes(size)>>', 'text', 'b"\\x00\\x02hey"'), 'no');
  prints(...took('<<size: U8, text: Bytes(size - 2) | _>>', 'text', 'b"\\x01hey"'), 'no');
  prints(...took('<<1: U8, x: U8>>', 'x + 1, typeOf(x)', 'b"\\x01\\x05"'), '6 U8');
  prints(...took('<<a: U8, ..rest>>', 'a, rest', 'b"\\x01\\x05"', { listPattern: 'spread', intSizes: 'one' }), '1 b"\\x05"');
});

test('the same form makes them', () => {
  prints(cfg(), 'let name = b"Ada"\nprint(<<1: U8, length(name): U16, name: Bytes | b"!">>, <<b"a", 258: Little(U16)>>, <<8: Bits(4), 1: Bits(4), -1: I16>>, << -1: I8>>)', 'b"\\x01\\x00\\x03Ada!" b"a\\x02\\x01" b"\\x81\\xff\\xff" b"\\xff"');
  prints(cfg(), 'print(<<-1: I8, 18446744073709551615: U64>>)', 'b"\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xff\\xff"');
  fails(cfg(), 'let n = 300\nprint(<<n: U8>>)', 'runtime', /300 does not fit in U8, which goes from 0 to 255/);
  fails(cfg(), 'let n = 4\nprint(<<n: Bits(2), 0: Bits(6)>>)', 'runtime', /4 does not fit in 2 bits/);
  fails(cfg(), 'print(<<300: U8>>)', 'check', /does not fit in a U8/);
  fails(cfg(), 'print(<<4: Bits(2), 0: Bits(6)>>)', 'check', /does not fit in 2 bits/);
  fails(cfg(), 'print(<<"a": U8>>)', 'check', /an integer, stored as U8/);
  fails(cfg(), 'print(<<"a": Bytes>>)', 'check', /expects Bytes, got String/);
});

test('a line goes on behind the end of a long text', () => {
  prints(cfg(), 'let b = "b"\nlet t = """\n  a\n  """ + b\nlet u = """\n  c\n  """\nprint(t)\nprint(u)', 'ab', 'c');
});

test('floats have four or eight bytes', () => {
  prints(cfg(), 'let whole = 3\nprint(<<1.5: F32, 1.5: Little(F32), whole: F64>>)', 'b"?\\xc0\\x00\\x00\\x00\\x00\\xc0?@\\x08\\x00\\x00\\x00\\x00\\x00\\x00"');
  prints(...took('<<a: F32, b: Little(F64) | rest>>', 'a, b, rest', '<<0.5: F32, -2.25: Little(F64), b"z">>'), '0.5 -2.25 b"z"');
  prints(...took('<<a: F32>>', 'a', 'b"abc"'), 'no');
  fails(cfg(), 'print(<<"a": F32>>)', 'check', /expects Float, got String/);
  fails(cfg(), 'match b"a" {\n  <<1.5: F32>> -> print(1)\n  _ -> print(2)\n}', 'syntax', /taken out with a name/);
});

test('parts of bytes say what is wrong', () => {
  const wrong = (pattern, message, where = 'syntax') => fails(cfg(), `match b"a" {\n  ${pattern} -> print(1)\n  _ -> print(2)\n}`, where, message);
  wrong('<<_: Bits(3), _: U8>>', /these make 3|make 3, and a byte has 8/);
  wrong('<<_: Bits(3)>>', /make 3, and a byte has 8/);
  wrong('<<_: Int>>', /does not say how many bytes/);
  wrong('<<_: Bytes>>', /say how many/);
  wrong('<<_: Bytes(size)>>', /no part that stands before/);
  wrong('<<_: Little(U8)>>', /no order/);
  wrong('<<_: Bits(64)>>', /from 1 to 63/);
  wrong('<<a>>', /how this is stored/);
  wrong('<<| rest>>', /expected|nothing is taken off/);
  wrong('<<a: U8, a: U8>>', /stands for two parts/);
  wrong('<<_: U8', /close the bytes/);
  wrong('<<300: U8>>', /does not fit in a U8/, 'check');
  wrong('<<a: Bytes(1), _: Bytes(a)>>', /a size is an integer/, 'check');
  fails(cfg(), 'match b"a" {\n  <<_: U8 | _>> -> print(1)\n  <<_: U8 | _>> -> print(3)\n  _ -> print(2)\n}', 'check', /never runs/);
  fails(cfg(), 'match "a" {\n  <<_: U8>> -> print(1)\n  _ -> print(2)\n}', 'check', /never Bytes/);
  fails(cfg(), 'match b"a" {\n  <<_: U8>> -> print(1)\n}', 'check', /not exhaustive/);
  fails(cfg({ bytesPattern: 'none' }), 'print(<<1: U8>>)', 'syntax', /has no `<<...>>`/);
});

test('sizes count as used, and names nobody reads do not', () => {
  const { warnings } = run('match b"\\x01a" {\n  <<n: U8, d: Bytes(n)>> -> print(d)\n  _ -> print(0)\n}', cfg({ unusedName: 'error' }));
  assert.deepEqual(warnings ?? [], []);
  fails(cfg({ unusedName: 'error' }), 'match b"\\x01a" {\n  <<n: U8, d: Bytes(n)>> -> print(1)\n  _ -> print(0)\n}', 'check', /`d` is never used/);
});

test('every language that has them prints, runs and describes them', () => {
  const seen = { join: 0, packs: 0 };
  [...configurations(160, 23)].forEach((base, i) => {
    const c = { ...base, joinPattern: 'join', bytesPattern: 'typed', bytesType: 'own' };
    if (!joinsInPatterns(c) || (c.matching === 'if_only' && c.fnClauses !== 'clauses')) return;
    seen.join++;
    if (packsBytes(c)) seen.packs++;
    const code = generateCode('bytes', c);
    const { output, error } = run(code, c);
    assert.equal(error ?? null, null, `${c.name}: ${error?.message}\n${code}`);
    assert.deepEqual(output, expectedOutput('bytes', c), code);
    if (i % 20 === 0) { const spec = markdownSpec(c); assert.match(spec, /matches a string with this prefix/); assert.match(spec, /is a binary pattern/); }
  });
  assert.ok(seen.packs > 60, JSON.stringify(seen));
});
