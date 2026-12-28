import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../public/js/core/engine.js';
import { fails, preset, prints } from './helpers.js';

const actors = (over = {}) => preset('aether', { concurrency: 'actors', ...over });
const COUNTER = `server Counter(start: Int) {
  state count: Int = start
  cast Add(n: Int) { next count = count + n }
  cast Crash() { throwUp() }
  call Total() -> Int { count }
}
fn throwUp() { print([1][5]) }
`;
const RESTARTED = /^\[Counter crashed: .*Restarted\]$/;

test('servers keep state, take casts and answer calls', () => {
  prints(actors(), `${COUNTER}let c = spawn Counter(10)\nc ! Add(1)\nc ! Add(2)\nprint(c !? Total())`, '13');
  prints(actors({ messageSyntax: 'method' }), `${COUNTER}let c = spawn Counter(0)\nc.cast(Add(4))\nprint(c.call(Total()))`, '4');
  prints(actors({ messageSyntax: 'function' }), `${COUNTER}let c = spawn Counter(0)\ncast(c, Add(4))\nprint(call(c, Total()))`, '4');
});

test('the next state only applies after the message, assignment applies at once', () => {
  const code = (change) => `server S {\n  state n: Int = 0\n  call Bump() -> Int {\n    ${change}\n    n\n  }\n}\nlet s = spawn S()\nprint(s !? Bump(), s !? Bump())`;
  prints(actors(), code('next n = n + 1'), '0 1');
  prints(actors({ actorState: 'assign' }), code('n = n + 1'), '1 2');
  fails(actors(), code('n = n + 1'), 'check', /state is never reassigned in Aether: write `next n = ...`/);
});

test('messages are written in one way, and other ways are explained', () => {
  fails(actors(), `${COUNTER}let c = spawn Counter(0)\nc.cast(Add(1))`, 'check', /./);
  fails(actors({ messageSyntax: 'method' }), `${COUNTER}let c = spawn Counter(0)\nc ! Add(1)`, 'syntax', /actor\.cast\(Message\(\)\)/);
});

test('typed references reject what a server cannot handle, before running', () => {
  const start = `${COUNTER}let c = spawn Counter(0)\n`;
  fails(actors(), `${start}c ! Reset()`, 'check', /Counter does not accept Reset. It accepts Add, Crash, Total/);
  fails(actors(), `${start}c ! Add("x")`, 'check', /Int, got String/);
  fails(actors(), `${start}print(c !? Add(1))`, 'check', /Add is a cast/);
  fails(actors(), `${start}c ! Total()`, 'check', /Total is a call/);
  fails(actors({ actorAddress: 'pid', protocol: 'open' }), `${start}print(c !? Reset())`, 'runtime', /no handler for Reset/);
});

test('after a crash, references and names reach the new actor and ids do not', () => {
  const after = (address, code) => run(`${COUNTER}${code}`, actors({ onCrash: 'restart', actorAddress: address }));
  const code = 'let c = spawn Counter(5)\nc ! Add(1)\nc ! Crash()\nsleep(1)\nprint(c !? Total())';
  const ref = after('ref', code);
  assert.equal(ref.error, null, ref.error?.message);
  assert.match(ref.output[0], RESTARTED);
  assert.equal(ref.output[1], '5', 'it starts over with its first state');
  const name = after('name', 'spawn Counter(5) as c\nc ! Crash()\nsleep(1)\nprint(c !? Total())');
  assert.equal(name.error, null, name.error?.message);
  assert.equal(name.output[1], '5');
  assert.match(after('pid', code).error.message, /process id is stale/);
});

test('crashes follow the chosen policy', () => {
  const crash = `${COUNTER}let c = spawn Counter(0)\nc ! Crash()\nsleep(1)\nprint("still here")`;
  assert.match(run(crash, actors({ onCrash: 'stop' })).output.join('\n'), /Stopped\]\nstill here/);
  fails(actors({ onCrash: 'escalate' }), crash, 'runtime', /./);
  const often = `${COUNTER}let c = spawn Counter(0)\nfor i in 1..5 {\n  c ! Crash()\n  sleep(1)\n}\nprint("done")`;
  const { output } = run(often, actors({ onCrash: 'restart' }));
  assert.equal(output.filter((l) => RESTARTED.test(l)).length, 3);
  assert.match(output.join('\n'), /Too many restarts/);
});

test('a caller hears about a crash instead of waiting forever', () => {
  const code = 'server S {\n  call Get() -> Int { [1][9] }\n}\nlet s = spawn S()\nprint(s !? Get())';
  fails(actors(), code, 'runtime', /S crashed while answering/);
});

test('an explicit reply answers early, once, and must not be forgotten', () => {
  const cfg = actors({ replyStyle: 'explicit' });
  const server = (body) => `server S {\n  call Get() -> Int {\n    ${body}\n  }\n}\nlet s = spawn S()\nprint(s !? Get())\nsleep(1)`;
  prints(cfg, server('reply 1\n    print("more work")'), 'more work', '1');
  fails(cfg, server('print("nothing")'), 'check', /does not reply on every way through its handler/);
});

test('mailboxes: a bounded one makes senders wait, and servers that wait for each other are reported', () => {
  const many = `server S {\n  state n: Int = 0\n  cast Add() { next n = n + 1 }\n  call Get() -> Int { n }\n}\nlet s = spawn S()\nfor i in 1..50 { s ! Add() }\nprint(s !? Get())`;
  for (const mailbox of ['bounded', 'unbounded']) prints(actors({ mailbox }), many, '50');
  fails(actors(), 'server A {\n  call Go() -> Int { self !? Go() }\n}\nlet a = spawn A()\nprint(a !? Go())', 'runtime', /its own reply would wait forever/);
});

test('messages may be called like a built-in function', () => {
  prints(actors(), 'server S {\n  call Join(x: Int) -> Int { x + 1 }\n}\nlet s = spawn S()\nprint(s !? Join(1))', '2');
});

test('names are unique while their actor lives', () => {
  fails(actors({ actorAddress: 'name' }), `${COUNTER}spawn Counter(0) as c\nspawn Counter(0) as c`, 'runtime', /already registered as `c`/);
});

test('an actor is declared with the keyword of the design', () => {
  const cfg = { ...actors(), actorWord: 'actor' };
  prints(cfg, COUNTER.replace('server Counter', 'actor Counter') + '\nlet c = spawn Counter(1)\nprint("up")', 'up');
  fails(cfg, COUNTER, 'syntax', /`server` is not a word in .*Keyword is set to “actor Counter”/);
  fails(actors(), COUNTER.replace('server Counter', 'actor Counter'), 'syntax', /`actor` is not a word in .*Keyword is set to “server Counter”/);
  fails(cfg, 'actor A {\n  oops\n}', 'syntax', /an actor holds `state`/);
});
