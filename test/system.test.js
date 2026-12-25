import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, preset, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';

/** What a program finds around it: files, clocks, chance, arguments, and how it ends. */
const cfg = (over = {}) => preset('aether', { stdlibNames: 'modules', stdlibImport: 'always', naming: 'snake', errors: 'result', nullSafety: 'option', cleanup: 'defer', bytesType: 'own', ...over });

test('files can be written, and every run has a disk of its own', () => {
  const code = 'fn go() -> Result<Unit, String> {\n  files.write("a.txt", "one\\n")?\n  files.append("a.txt", "two")?\n  io.print(files.lines("a.txt")?, files.exists("a.txt"))\n  files.delete("a.txt")?\n  files.delete("a.txt")?\n  Ok(io.print("never"))\n}\nio.print(files.exists("a.txt"), go())';
  prints(cfg(), code, '["one", "two"] true', 'false Err("there is no file a.txt")');
  prints(cfg(), 'io.print(files.write("prices.txt", ""), files.read("prices.txt"))', 'Ok(()) Ok("")');
  prints(cfg(), 'io.print(files.lines("prices.txt"))', 'Ok(["tea 4", "jam 7"])');
});

test('moments and dates', () => {
  const iso = (text, want) => prints(cfg(), `io.print(time.parse_iso("${text}") |> options.unwrap |> time.to_iso)`, want);
  iso('2026-12-24', '2026-12-24T00:00:00.000Z');
  iso('2026-12-24 07:27', '2026-12-24T07:27:00.000Z');
  iso('2026-12-24T07:27:35.599987Z', '2026-12-24T07:27:35.599Z');
  iso('2026-12-24T07:27:00-0130', '2026-12-24T08:57:00.000Z');
  for (const text of ['', '2026', '2026-13-01', '2026-02-29', '2026-12-24T', '2026-12-24T24:00', '2026-12-24Z']) prints(cfg(), `io.print(time.parse_iso("${text}"))`, 'None');
  prints(cfg({ concurrency: 'actors' }), 'let t = time.ticks()\ntime.sleep(30)\nio.print(time.ticks() - t, time.now() > 1_700_000_000_000, time.weekday(0), time.weekday(-1))', '30 true 4 3');
});

test('chance stays within what was asked for', () => {
  prints(cfg(), 'let dice = [1, 2, 3, 4, 5, 6, 7, 8, 9] |> lists.map(_ => random.int(1, 6))\nio.print(dice |> lists.filter(n => n < 1 or n > 6) |> lists.length, random.int(-5, -5), random.float() < 1.0)', '0 -5 true');
  prints(cfg(), 'let mixed = random.shuffle([3, 1, 2])\nio.print(lists.sort(mixed), random.pick(["a"]), bytes.length(random.bytes(7)))', '[1, 2, 3] Some("a") 7');
  fails(cfg(), 'io.print(random.int(2, 1))', 'runtime', /there is no number from 2 to 1/);
});

test('a program can end itself, and write without ending the line', () => {
  const { output, error, exitCode } = run('fn f() {\n  defer io.print("put off")\n  io.write("a")\n  io.write("b\\n\\nc")\n  system.exit(3)\n}\nf()\nio.print("never")', cfg());
  assert.deepEqual([error, output, exitCode], [null, ['ab', '', 'c'], 3]);
  fails(cfg(), 'system.exit(300)', 'runtime', /from 0 to 255, not 300/);
  prints(cfg(), 'io.write("a")\nio.print("b")\nio.print(system.args(), system.env("HOME"), io.read_line())', 'ab', '[] None None');
});

test('these names only exist in modules', () => {
  fails(preset('aether', { stdlibNames: 'global' }), 'print(now())', 'check', /`now` is not defined/);
});

test('logs have a message and values with names', () => {
  prints(cfg(), 'log.debug("nobody sees this")\nlog.info("link added", ["code": "abc", "note": "two words"])\nlog.warn("odd", 3)\nlog.error("one\\ntwo")',
    'info  link added code=abc note="two words"', 'warn  odd value=3', 'error one\\ntwo');
  fails(cfg(), 'log.info(3)', 'check', /String/);
});
