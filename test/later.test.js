import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, preset, prints } from './helpers.js';
import { grammarText } from '../public/js/core/grammar.js';

/** `on Take() -> Int from caller`: a server keeps who waits, and replies later. */
const cfg = (over = {}) => preset('aether', {
  concurrency: 'actors', actorForm: 'server', handlers: 'shared', actorState: 'reply', dataModel: 'adt', productForm: 'struct', construct: 'names', update: 'with', errors: 'result',
  stdlibNames: 'modules', tasks: 'module', laterReplies: 'from', delegation: 'delegate', onCrash: 'stop', actorAddress: 'ref', askResult: 'crash', askTimeout: 'limit', ...over,
});
const code = (then) => `struct Item { id: Int }
server Pool(items: List<Item>) {
  state free: List<Item> = items
  state waiting: List<Caller<Item>> = []
  on Take() -> Item from caller {
    if lists.length(free) > 0 { reply free[0] with { free: [] } } else { next with { waiting: waiting + [caller] } }
  }
  on Give(item: Item) {
    let still = lists.filter(waiting, w => actors.alive(actors.address(w)))
    if lists.length(still) > 0 && actors.reply(still[0], item) { next with { waiting: [] } } else { next with { free: [item], waiting: [] } }
  }
}
server Gate {
  state waiting: List<Caller<Unit>> = []
  on Pass() from who { next with { waiting: [who] } }
  on Open() -> Int { lists.length(lists.filter(waiting, w => actors.reply(w))) }
  on Lose() -> Int from who { io.print(who); next }
  on Twice() -> Int from who {
    io.print(actors.reply(who, 1), actors.reply(who, 2))
    next
  }
  on Now(n: Int) -> Int from who { io.print(who == who); n }
  on Bad() -> Int from who { io.print(who); panic("oh") }
}
${then}`;

test('a server replies when something else has happened', () => {
  prints(cfg(), code(`let pool = spawn Pool([Item(id: 1)])
let item = pool !? Take()
let next_one = tasks.async(() => pool !? Take())
time.sleep(1)
pool ! Give(item)
io.print(tasks.await(next_one))
let gate = spawn Gate()
let passing = tasks.async(() => gate !? Pass())
time.sleep(1)
io.print(gate !? Open(), gate !? Open())
io.print(tasks.await(passing))
io.print(gate !? Twice(), gate !? Now(3))
gate ! Pass()
io.print(gate !? Open())`), 'Ok(Item { id: 1 })', '1 0', 'Ok(())', 'true false', 'true', '1 3', '0');
});

test('whoever waits hears that no reply comes', () => {
  fails(cfg(), code('let gate = spawn Gate()\nio.print(gate !? Lose())'), 'runtime', /Gate did not answer Lose within 5000 ms/);
  fails(cfg(), code('let gate = spawn Gate()\nio.print(gate !? Bad())'), 'runtime', /Gate crashed while answering: oh/);
});

test('a Caller has the type of the reply', () => {
  const server = (handler) => `server A {\n  state n: Int = 0\n  ${handler}\n}`;
  fails(cfg(), server('on B() -> Int from who { actors.reply(who, "a"); next }'), 'check', /Int, got String/);
  fails(cfg(), server('on B() -> Int from who { actors.reply(who); next }'), 'check', /also needs the reply, which is Int/);
  fails(cfg(), server('on B() from who { actors.reply(who, 1); next }'), 'check', /nobody waits for a value here/);
  fails(cfg(), server('on B() -> Int { next }'), 'check', /`next` also says how the state changes/);
  fails(cfg(), server('on B() -> Int from who { delegate 1 }'), 'check', /`delegate` hands over whoever waits/);
  fails(cfg(), server('on B(who: Int) -> Int from who { who }'), 'check', /is a value of the message already/);
  fails(cfg(), server('on B(n: Int) -> Int\n  on B(0) from who { 1 }\n  on B(n) { n }'), 'syntax', /`from` stands once/);
  fails(cfg({ laterReplies: 'none' }), server('on B() -> Int from who { next }'), 'syntax', /./);
  assert.match(grammarText(cfg()), /"from" ,\s+identifier/);
});
