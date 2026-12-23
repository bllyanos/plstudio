import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { callsMessages } from '../public/js/core/schema.js';

/** `actors.cast` and `actors.call` beside the operators: `messageCalls: module`. */
const cfg = (over = {}) => preset('aether', { concurrency: 'actors', actorAddress: 'ref', onCrash: 'stop', stdlibNames: 'modules', libraryCalls: 'function', messageCalls: 'module', ...over });

const SUM = `server Sum(first: Int) {
  state total: Int = first
  cast Add(n: Int) { next total = total + n }
  call Total() -> Int { total }
}
let sum = spawn Sum(1)
`;
const works = (code, ...lines) => prints(cfg(), SUM + code, ...lines);
const wrong = (code, message, over) => fails(cfg(over), SUM + code, 'check', message);

test('messages stand in a chain, and beside the operators', () => {
  works('sum |> actors.cast(Add(2)) |> actors.cast(Add(3)) |> actors.call(Total()) |> io.print', '6');
  works('actors.cast(sum, Add(2))\nio.print(actors.call(sum, Total()), actors.call(sum, Total(), 100))', '3 3');
  works('sum |> actors.cast(Add(2), 10)\nio.print(sum !? Total())\ntime.sleep(30)\nio.print(sum |> actors.call(Total()))', '1', '3');
  works('sum ! Add(4)\nio.print(sum !? Total())', '5');
});

test('they are checked like the operators', () => {
  wrong('actors.call(sum, Add(1))', /Add is a cast: it never replies/);
  wrong('sum |> actors.cast(Total())', /Total is a call: wait for its reply/);
  wrong('sum |> actors.cast(Sub(1))', /Sum does not accept Sub. It accepts Add, Total/);
  wrong('sum |> actors.cast(Add("x"))', /Int, got String/);
  wrong('let m = 1\nsum |> actors.cast(m)', /write the message to Sum where it is sent/);
  wrong('1 |> actors.cast(Add(1))', /messages go to/);
  fails(cfg({ messageCalls: 'none' }), `${SUM}sum |> actors.cast(Add(1))`, 'link', /module `actors` has no `cast`/);
});

test('every language that has them writes, reads and runs them', () => {
  let seen = 0;
  for (const base of configurations(400, 11)) {
    const c = { ...base, concurrency: 'actors', actorForm: 'server', messageSyntax: 'operator', stdlibNames: 'modules', messageCalls: 'module' };
    if (!callsMessages(c)) continue;
    seen++;
    for (const sample of ['async', 'crash']) {
    const [code, old] = [c, { ...c, messageCalls: 'none' }].map((x) => generateCode(sample, x));
    const [now, before] = [run(code, c), run(old, { ...c, messageCalls: 'none' })];
    assert.equal(now.error?.message, before.error?.message, code);
    assert.deepEqual(now.output, before.output);
    assert.match(code, /actors\.ca/);
    }
    if (seen % 40 === 0) assert.match(markdownSpec(c), /`actors.call/);
  }
  assert.ok(seen > 100, String(seen));
});
