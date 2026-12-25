import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { bareMessages, callsMessages, saysMessages } from '../public/js/core/schema.js';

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
    const c = { ...base, concurrency: 'actors', actorForm: 'server', messageSyntax: 'operator', stdlibNames: 'modules', messageCalls: 'module', messageWords: 'none' };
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

/** `call Total() on sum` beside the operators: `messageWords: on`. */
const said = (over = {}) => cfg({ messageCalls: 'none', messageWords: 'on', ...over });

test('messages are said with words', () => {
  const ok = (code, ...lines) => prints(said({ errors: 'result' }), SUM + code, ...lines);
  ok('cast Add(2) on sum\nio.print(call Total() on sum, sum !? Total())', '3 3');
  ok('let n = call Total() on sum + 1\nio.print(n * 2, (call Total() on sum within 500) + n)', '4 3');
  ok('cast Add(2) on sum after 10\nio.print(call Total() on sum)\ntime.sleep(30)\nif call Total() on sum > 2 { io.print("more") }', '1', 'more');
  ok('sum |> cast Add(2) |> cast Add(3) |> call Total() within 100 |> io.print', '6');
  ok('sum\n  |> cast Add(2) after 10\n  |> call Total()\n  |> io.print\nlet same = sum |> cast Add(1)\nio.print(same == sum)', '1', 'true');
  ok('let SOON = 10\ncast Add(2) on sum after SOON\ntime.sleep(30)\nio.print(call Total() on sum within SOON)', '3');
  // `on`, `call` and `cast` are names everywhere else.
  ok('let on = 4\nlet call = 1\ncast Add(on) on sum\nio.print(call Total() on sum + call, on)', '6 4');
  const shop = `server Shop { call Price(n: Int) -> Result<Int, String> { if n > 5 { Err("too much") } else { Ok(n * 2) } } }
fn open(n: Int) -> Result<Address<Shop>, String> { if n > 0 { Ok(spawn Shop()) } else { Err("closed") } }
fn ask(o: Int, n: Int) -> Result<Int, String> { Ok(call Price(n) on (open(o)?)? + 1) }
fn slow(o: Int, n: Int) -> Result<Int, String> { let shop = open(o)?; Ok(call Price(n) on shop within 500? + 1) }
fn chain(n: Int) -> Result<Int, String> { let p = spawn Shop() |> call Price(n)?; Ok(p + 1) }
`;
  prints(said({ errors: 'result', actorAddress: 'registry', addressForm: 'call' }), `${shop}io.print(ask(1, 2), ask(1, 9), ask(0, 2), slow(1, 2), slow(1, 9), chain(2), chain(9))`, 'Ok(5) Err("too much") Err("closed") Ok(5) Err("too much") Ok(5) Err("too much")');
});

test('what is said wrong is explained', () => {
  const no = (code, stage, message, over) => fails(said(over), SUM + code, stage, message);
  no('call Add(1) on sum', 'check', /Add is a cast: it never replies/);
  no('cast Total() on sum', 'check', /Total is a call: wait for its reply/);
  no('call Total()', 'syntax', /expected `on` and an address, as in `call Total on actor`/);
  no('sum |> cast Add(1) on sum', 'syntax', /the address comes from/);
  no('sum |> cast Add(1) within 5', 'syntax', /nobody waits for a cast/);
  no('call Total() on sum after 5', 'syntax', /a call is sent at once/);
  no('sum |> call Total()', 'syntax', /sent with `actor !\? Message\(\)`/, { messageWords: 'none' });
  no('call Total() on sum', 'syntax', /sent with `actor !\? Message\(\)`/, { messageWords: 'none' });
});

test('every language that says messages writes, reads and runs them', () => {
  let seen = 0;
  for (const base of configurations(400, 12)) {
    const c = { ...base, concurrency: 'actors', actorForm: 'server', messageSyntax: 'operator', messageWords: 'on' };
    if (!saysMessages(c)) continue;
    seen++;
    for (const sample of ['async', 'crash']) {
      const old = { ...c, messageWords: 'none' };
      const code = generateCode(sample, c);
      const [now, before] = [run(code, c), run(generateCode(sample, old), old)];
      assert.equal(now.error?.message, before.error?.message, code);
      assert.deepEqual(now.output, before.output);
      assert.match(code, /ca(ll|st) .* on /);
    }
    if (seen % 40 === 0) assert.match(markdownSpec(c), /`cast Add\(1\) on counter`/);
  }
  assert.ok(seen > 100, String(seen));
});

test('a message that carries nothing needs no parentheses', () => {
  const bare = SUM.replace('Total()', 'Total');
  prints(said({ messageCalls: 'module', errors: 'result' }), `${bare}sum |> cast Add(2) |> call Total |> io.print
io.print(call Total on sum + 1, sum !? Total, call Total on sum within 50, sum |> call Total within 50, sum |> actors.call(Total))`, '3', '4 3 3 3 3');
  prints(cfg({ messageSyntax: 'method' }), `${bare}io.print(sum.call(Total))`, '1');
  let seen = 0;
  for (const base of configurations(400, 13)) {
    const c = { ...base, concurrency: 'actors', actorForm: 'server', emptyMessage: 'bare' };
    if (!bareMessages(c)) continue;
    seen++;
    for (const sample of ['async', 'crash']) {
      const old = { ...c, emptyMessage: 'parens' };
      const code = generateCode(sample, c);
      const [now, before] = [run(code, c), run(generateCode(sample, old), old)];
      assert.equal(now.error?.message, before.error?.message, code);
      assert.deepEqual(now.output, before.output);
      assert.doesNotMatch(code, /\b(Report|Total)\(\)/);
    }
  }
  assert.ok(seen > 100, String(seen));
});

test('whoever sends a message decides whether to wait', () => {
  const c = said({ handlers: 'shared', emptyMessage: 'bare', errors: 'result' });
  const box = `server Box {
  state saved: Int = 0
  on Save(n: Int) -> Int { next saved = saved + n; n * 2 }
  on Saved -> Int { saved }
  on Clear { next saved = 0 }
}
let on = spawn Box()
`;
  prints(c, `${box}cast Save(2) on on\nio.print(call Save(3) on on, call Saved on on)\ncall Clear on on\non |> cast Save(1) |> cast Saved |> call Saved |> io.print\nio.print(on !? Saved)`, '6 5', '1', '1');
  fails(c, 'server Box {\n  call Saved -> Int { 1 }\n}', 'syntax', /declared with `on Saved`/);
  assert.match(markdownSpec(c), /Whoever sends a message decides/);
});
