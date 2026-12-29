import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, run } from '../public/js/core/engine.js';
import { grammarText } from '../public/js/core/grammar.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { build, finishProgram } from '../public/js/core/nodes.js';
import { printProgram } from '../public/js/core/printer.js';
import { fixedRules } from '../public/js/core/rules.js';
import { hasCLibraries, hasServices, inactiveReason, normalizeConfig } from '../public/js/core/schema.js';
import { specimensFor } from '../public/js/core/specimens.js';
import { configurations, fails, prints } from './helpers.js';

/** Blocks for C libraries. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, ffi: 'library' });
const { N, T, call, param, print, str, num } = build;
const LIBC = `extern "libc.so.6" do
  type Stream
  type Text

  fn strlen(text: String) Int
  fn getpid() I32
  fn tmpfile() Option[Stream]
  fn fputs(text: String, to: Stream) I32
  fn fclose(stream: Stream) I32
  fn realpath(path: String, to: Option[Bytes]) Option[Text]
  fn length(text: Text) Int as "strlen"
  fn copy(to: Out[Bytes], from: Text, size: Int) as "memcpy"
  fn free(text: Text)
end
`;
const program = (blocks, body, imports = 'io') => `${imports.split(' ').map((m) => `import ${m}`).join('\n')}\n\n${blocks}\nfn main() do\n${body.split('\n').map((l) => `  ${l}`).join('\n')}\nend\n`;
const says = (blocks, body, lines, imports, over = {}) => prints({ ...cfg, ...over }, program(blocks, body, imports), ...lines);
const refuses = (blocks, body, phase, message, over = {}) => fails({ ...cfg, ...over }, program(blocks, body), phase, message);
const block = (inner, library = 'libc.so.6', on = '') => `extern "${library}"${on} do\n  ${inner.replaceAll('\n', '\n  ')}\nend\n`;

test('a function of a C library is called like any other, and gives what C writes', () => {
  const math = block('fn cos(x: Float) Float\nfn split(x: Float, exponent: Out[I32]) Float as "frexp"\nfn again(x: Float, exponent: InOut[I32]) Float as "frexp"\nfn only(x: Float, exponent: Out[I32]) as "frexp"\nfn low(x: F32) F32 as "sqrtf"\nfn high(x: Float) Float as "sqrt"', 'libm.so.6', ' on one thread');
  says(math, 'io.print(cos(0), split(10.0), again(-0.75, 7), only(8.0), split(0.0))\nio.print(low(2.0) == high(2.0), low(4.0), [0.0] |> lists.map(cos), 0.0 |> cos)', ['1.0 (0.625, 4) (-0.75, 0) 4 (0.0, 0)', 'false 2.0 [1.0] 1.0'], 'io lists');
  says(LIBC + block('fn abs(n: I32) I32\nfn clock_gettime(clock: I32, time: Out[Bytes]) I32', 'libc.so.6', ' on other threads'),
    'io.print(strlen("häuser"), getpid() > 0, abs(-3))\nmatch clock_gettime(0, 16) do\n  (0, <<seconds: Little(I64), _: Little(I64)>>) -> io.print(seconds > 1_600_000_000)\n  _ -> io.print("no")\nend', ['7 true 3', 'true']);
});

test('only C makes the values of its types', () => {
  const body = `fn write_it() Option[Bool] do
  stream = tmpfile()?
  defer fclose(stream)
  Some(fputs("hello", stream) >= 0)
end

fn full(path: String) Option[Bytes] do
  text = realpath(path, None)?
  defer free(text)
  size = length(text)
  Some(copy(size, text, size))
end
`;
  says(LIBC + body, 'io.print(write_it(), full("/usr/../"))\nmatch (tmpfile(), tmpfile()) do\n  (Some(a), Some(b)) -> io.print(a, a == a, a == b, maps.get(maps.from([(a, 1), (b, 2)]), b))\n  _ -> io.print("none")\nend', ['Some(true) Some(b"/")', '<Stream> true false Some(2)'], 'io maps');
  const opened = 'match tmpfile() do\n  Some(s) -> USE\n  None -> io.print("none")\nend';
  refuses(LIBC, opened.replace('USE', 'io.print(s < s)'), 'check', /cannot compare Stream with Stream/);
  refuses(LIBC, 'io.print(length("tea"))', 'check', /expects Text, got String/);
  refuses(LIBC, 'io.print(Stream(1))', 'check', /`Stream` is not defined/);
  refuses(LIBC, opened.replace('USE', 'do\n    _ = fclose(s)\n    io.print(fclose(s))\n  end'), 'runtime', /`fclose` got a file that is closed already/);
  fails(cfg, program(LIBC, 'made: Result[Text, String] = json.read("1")\nio.print(made)', 'io json'), 'check', /Text cannot be read from data/);
});

test('what goes over is looked at on its way', () => {
  refuses(LIBC, 'io.print(strlen("a\\0b"))', 'runtime', /^`text` for `strlen` has a `\\0` in it, which is the end of a string for C$/);
  refuses(LIBC, 'match realpath("/x", None) do\n  Some(t) -> io.print(copy(-1, t, 0))\n  None -> io.print("none")\nend', 'runtime', /^`to` for `copy` cannot have room for -1 bytes$/);
  refuses(LIBC, 'match realpath("/x", None) do\n  Some(t) -> io.print(copy(1, t, 2))\n  None -> io.print("none")\nend', 'runtime', /`copy` writes 2 bytes, and there is room for 1/);
  refuses(LIBC, 'match realpath("/x", None) do\n  Some(t) -> io.print(copy(1_000_000_000, t, 2))\n  None -> io.print("none")\nend', 'runtime', /the simulator only has 10 MB for that/);
  refuses(block('fn strlen(data: Bytes) Int'), 'io.print(strlen(b"ab"))', 'runtime', /`strlen` got bytes with no `\\0` at their end/);
  says(`newtype Path = String\nnewtype Size = Int\nalias Word = String\n\n${block('fn strlen(path: Path) Size\nfn length(word: Word) U8 as "strlen"')}`, 'io.print(strlen(Path("/tmp")), length("tea"), length("tea") == U8(3))', ['Size(4) 3 true']);
});

test('the checker knows what C can take', () => {
  const wrong = (inner, message, library) => refuses(block(inner, library), 'io.print(1)', 'check', message);
  wrong('fn strlen[T](text: T) Int', /^`strlen` is a function of C, which has no generics$/);
  wrong('fn strlen(text) Int', /^`text` in `strlen` needs a type$/);
  wrong('fn f(a: Int, a: Int)', /^two parameters are called `a`$/);
  wrong('fn f(a: List[Int])', /^List\[Int\] does not go over to C\. What does is/);
  wrong('fn f(a: Void)', /^Void is only what a function gives/);
  wrong('fn f(a: Out[String])', /Tetramorium does not know how.* take `Out\[Option\[Text\]\]`$/);
  wrong('type S\nfn f(a: InOut[S])', /^C may leave NULL there.*write `Option\[S\]` in it$/);
  wrong('fn f(a: Option[Int])', /^Int is never NULL for C, so it cannot be missing/);
  wrong('fn f(a: Out[Option[Bytes]])', /but there has to be room for what C writes$/);
  wrong('fn f(a: Option[Out[Int]])', /there is no type called `Out`/);
  wrong('fn say(text: String) I32 as "printf"', /^`printf` takes any number of values at its end, and Tetramorium cannot/);
  wrong('fn f() as ""', /^`` is no name of a function in C$/);
  wrong('fn f()', /^`lib\/x\.so` is no name of a C library/, 'lib/x.so');
  wrong('fn crc32(before: U64, data: Bytes, size: U32) U64', /^the simulator has no `crc32` of `libz\.so\.1`\. It loads no C library, and only knows cos, .* of `libm\.so\.6`, and strlen/, 'libz.so.1');
  wrong('fn cos(x: Float) Float', /has no `cos` of `libc\.so\.6`/);
  wrong('fn getpid(x: Int) I32', /^`getpid` is another function in C: it takes nothing, and gives an integer$/);
  wrong('fn frexp(x: Float) Float', /takes a Float, a place for an integer, and gives a Float$/, 'libm.so.6');
  wrong('fn abs(n: I32) I32\nfn abs(n: I64) I64', /`abs` is defined twice/);
  refuses('fn f(x: F32) Float, do: x\n', 'io.print(1)', 'check', /there is no type called `F32`/);
});

test('blocks say what they need', () => {
  const syntax = (text, message, over) => refuses(text, 'io.print(1)', 'syntax', message, over);
  syntax('extern fn strlen(text: String) Int\n', /^`extern` names a C library and its functions: extern "libz\.so\.1"/);
  syntax(`pub ${LIBC}`, /stay in this file/);
  syntax(block('pub fn getpid() I32'), /stay in this file/);
  syntax(block('type Stream'), /^nothing of `libc\.so\.6` is used here/);
  syntax(block('type Stream = Int\nfn getpid() I32'), /^only C knows what is in this type/);
  syntax(block('fn getpid() I32, do: 1'), /^a function of C has its body in the library$/);
  syntax(block('fn getpid() I32 as get'), /is a string: `as "compressBound"`$/);
  syntax(block('fn getpid() I32', 'libc.so.6', ' on two threads'), /`on one thread` or `on other threads`/);
  syntax(block('fn abs(n: I32 = 1) I32'), /cannot have a default value/, { callStyle: 'named' });
  syntax(block('struct S'), /^a C library has `fn` and `type`, found/);
});

test('functions stay in their file, and a public type goes further', () => {
  const file = (name, text) => `# file: ${name}\n${text}\n`;
  const notes = `extern "libc.so.6" do\n  pub type Stream\n  type Hidden\n  fn tmpfile() Option[Stream]\n  fn getpid() I32\nend\n\npub fn open() Option[Stream], do: tmpfile()\n`;
  const main = (body, sign) => `import io\nimport app.notes\n\nfn look(${sign}) Bool, do: x == x\n\nfn main(), do: io.print(${body})\n`;
  const both = (body, sign = 'x: Option[notes.Stream]') => file('src/main.terium', main(body, sign)) + file('src/notes.terium', notes);
  prints(cfg, both('look(notes.open())'), 'true');
  fails(cfg, both('notes.getpid()'), 'link', /`getpid` is private to module `notes`/);
  fails(cfg, both('look(None)', 'x: Option[notes.Hidden]'), 'link', /`Hidden` is private to module `notes`/);
});

test('every design with types can have them, however it is written', () => {
  const styles = new Set();
  for (const base of configurations(400, 11)) {
    const c = normalizeConfig({ ...base, ffi: 'library', entryPoint: 'top', stdlibImport: 'always', unusedName: 'allow' });
    if (!hasCLibraries(c)) { assert.ok(c.ffi !== 'library' || inactiveReason('ffi', c), c.name); continue; }
    const maybe = c.nullSafety === 'option' ? T('Option', T('Stream')) : { ...T('Stream'), nullable: c.nullSafety === 'nullable' };
    const code = printProgram(finishProgram([
      N('CLibraryDecl', { library: 'libm.so.6', runs: 'one', types: [], functions: [{ name: 'takeApart', symbol: 'frexp', params: [param('x', T('Float')), param('theExponent', T('Out', T('I32')))], ret: T('Float') }] }),
      N('CLibraryDecl', { library: 'libc.so.6', runs: 'others', types: [{ name: 'Stream', vis: 'pub' }], functions: [{ name: 'strlen', params: [param('t', T('String'))], ret: T('U64') }, { name: 'tmpfile', params: [], ret: maybe }, { name: 'drop', symbol: 'fclose', params: [param('stream', T('Stream'))], ret: null }] }),
      print(call('takeApart', num({ k: 'float', v: 10 }))), print(call('strlen', str('tea'))),
    ], c), c);
    const { ast, errors, output, error } = run(code, c);
    assert.deepEqual(errors, [], `${errors[0]?.message}\n${JSON.stringify(c)}\n${code}`);
    assert.equal(error, null, `${error?.message}\n${code}`);
    assert.deepEqual(output, ['(0.625, 4)', '3'], code);
    assert.equal(printProgram(ast, c), code);
    assert.match(grammarText(c), /c_function/);
    assert.match(specimensFor('ffi', c).get('library').code, /extern "libm\.so\.6"/);
    styles.add(`${c.blocks} ${c.typeSyntax} ${c.returnArrow}`);
  }
  assert.ok(styles.size >= 12, [...styles].join('\n'));
});

test('the other values of the option stay as they are, and services work with this one', () => {
  assert.ok(hasServices({ ...cfg, services: 'built' }));
  prints({ ...cfg, services: 'built' }, program(LIBC, 'io.print(yaml.write([strlen("tea")]))', 'io yaml'), '- 3', '');
  assert.ok(fixedRules(cfg).some((g) => g.title === 'Calling C'));
  assert.ok(!fixedRules({ ...cfg, ffi: 'extern' }).some((g) => g.title === 'Calling C'));
  assert.deepEqual(compile(program('extern fn strlen(text: String) Int\n', 'io.print(strlen("tea"))'), { ...cfg, ffi: 'extern' }).errors, []);
});
