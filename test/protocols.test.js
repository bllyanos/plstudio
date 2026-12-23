import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { printProgram } from '../public/js/core/printer.js';
import { build, finishProgram } from '../public/js/core/nodes.js';
import { hasProtocols } from '../public/js/core/schema.js';

/** A name for some messages, which every server fits that accepts them: `protocols: shape`. */
const cfg = (over = {}) => preset('aether', { concurrency: 'actors', actorAddress: 'registry', addressForm: 'call', onCrash: 'stop', protocols: 'shape', ...over });

const ROOMS = `protocol Listener {
  cast Heard(text: String)
  call Count() -> Int
}
registry printers: Printer
registry silent: Silent
registry all: Listener
server Printer(name: String) {
  state heard: Int = 0
  cast Heard(text: String) { print(name, text)
    next heard = heard + 1 }
  call Count() -> Int { heard }
  cast Rename(to: String) { print(to) }
}
server Silent { call Count() -> Int { 0 } }
fn tell(to: Address<Listener>, text: String) { to ! Heard(text) }
`;
const wrong = (code, message, over) => fails(cfg(over), ROOMS + code, 'check', message);

test('a server keeps a protocol by accepting its messages', () => {
  prints(cfg(), `${ROOMS}let ada = spawn Printer("ada") as printers("ada")\ntell(ada, "hi")\ntell(ada, "again")\nlet any: Address<Listener> = ada\nprint(any !? Count())`, 'ada hi', 'ada again', '2');
  prints(cfg(), `${ROOMS}spawn Printer("bob") as all("bob")\ntell(all("bob"), "hi")\nprint(all("bob") !? Count())`, 'bob hi', '1');
  prints(cfg({ actorAddress: 'ref' }), `${ROOMS.replace(/^registry.*\n/gm, '').replace('Address<', 'Ref<')}let ada = spawn Printer("ada")\ntell(ada, "hi")\nprint(ada !? Count())`, 'ada hi', '1');
});

test('only the messages of the protocol go through it', () => {
  wrong('all("x") ! Rename("y")', /Listener does not accept Rename\. It accepts Heard, Count/);
  wrong('all("x") ! Count()', /Count is a call/);
  wrong('all("x") ! Heard(1)', /`text` in `Heard` expects String, got Int/);
});

test('what is missing is said', () => {
  wrong('tell(silent("x"), "hi")', /expects Address<Listener>, got Address<Silent>\. Silent does not accept Heard/);
  wrong('spawn Silent() as all("x")', /holds what keeps the protocol Listener\. Silent does not accept Heard/);
  wrong('spawn Listener()', /Listener is a protocol, which nothing can start/);
  const other = (body, message) => wrong(`server Other { ${body} }\nregistry others: Other\ntell(others("x"), "hi")`, message);
  other('cast Heard(text: Int) { print(text) }\n call Count() -> Int { 1 }', /Heard carries \(Int\) in Other, not \(String\)/);
  other('cast Heard(text: String) { print(text) }\n cast Count() { print(1) }', /Count is a cast in Other, not a call/);
  other('cast Heard(text: String) { print(text) }\n call Count() -> String { "1" }', /Other answers Count with String, not Int/);
  // The way back is closed: whoever keeps the protocol can be any server.
  wrong('fn rename(to: Address<Printer>) { to ! Rename("x") }\nrename(all("x"))', /expects Address<Printer>, got Address<Listener>/);
});

test('mistakes in a protocol', () => {
  fails(cfg(), 'protocol A { cast X(n: Int)\n cast X(n: Int) }', 'check', /A lists X twice/);
  fails(cfg(), 'protocol A { cast X(n) }', 'check', /`n` in `X` needs a type/);
  fails(cfg(), 'protocol A { cast X(n: Nope) }', 'check', /no type called `Nope`/);
  fails(cfg(), 'protocol A { state n: Int = 1 }', 'syntax', /a protocol lists messages with `call` \/ `cast`/);
  fails(cfg({ protocols: 'none' }), 'protocol A { cast X(n: Int) }', 'syntax', /./);
});

test('protocols can mention each other', () => {
  prints(cfg(), `protocol A { cast Go(to: Address<A>) }
protocol B { cast Go(to: Address<B>) }
server S { cast Go(to: Address<A>) { print("went") } }
registry some: S
fn first(to: Address<A>) { second(to) }
fn second(to: Address<B>) { to ! Go(to) }
spawn S() as some("x")
first(some("x"))`, 'went');
});

test('functions that take a protocol fit where a server is given', () => {
  const start = `${ROOMS}fn use(f: fn(Address<Printer>) -> Int) -> Int { f(printers("ada")) }\nspawn Printer("ada") as printers("ada")\n`;
  prints(cfg(), `${start}fn count(who: Address<Listener>) -> Int { who !? Count() }\nprint(use(count))`, '0');
});

test('what was started without a name has an address as well', () => {
  prints(cfg(), `${ROOMS}let ada = spawn Printer("ada")\ntell(ada, "hi")\nprint(ada !? Count())\nlet a: Address<Printer> = ada\nprint(a.name == "")`, 'ada hi', '1', 'true');
});

test('protocols are written, read and kept in every language that has them', () => {
  const { N, T, id, str, call, param, fn, num, letb, spawn, tell, handler, print, leadsTo, addressIn } = build;
  const text = T('String');
  let seen = 0;
  for (const base of configurations(150, 11)) {
    const c = { ...base, concurrency: 'actors', actorForm: 'server', protocol: 'checked', protocols: 'shape', entryPoint: 'top' };
    if (!hasProtocols(c)) continue;
    seen++;
    const kind = c.handlers === 'split' ? 'cast' : 'on';
    const filed = c.actorAddress === 'registry';
    const program = finishProgram([
      N('ProtocolDecl', { name: 'Receiver', vis: 'plain', messages: [{ kind, name: 'Received', params: [param('data', text)], ret: null }] }),
      filed && N('RegistryDecl', { name: 'echoes', ann: T('Echo') }),
      N('ServerDecl', { name: 'Echo', vis: 'plain', params: [], state: [], handlers: [handler(kind, 'Received', [param('data', text)], null, [print(id('data'))])] }),
      fn('greet', [param('to', leadsTo(c, 'Receiver'))], null, [tell(id('to'), call('Received', str('hello')))]),
      ...(c.actorAddress === 'name' ? [spawn(call('Echo'), 'echo')] : [letb('echo', spawn(call('Echo'), filed ? addressIn(c, 'echoes', 'a') : null), leadsTo(c, 'Echo'))]),
      call('greet', id('echo')), call('sleep', num(5)),
    ].filter(Boolean), c);
    const code = printProgram(program, c);
    const { error, output } = run(code, c);
    assert.equal(error, null, `${error?.message}\n${code}`);
    assert.deepEqual(output, ['hello'], code);
  }
  assert.ok(seen > 100, String(seen));
});
