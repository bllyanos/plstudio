import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { generateCode, run } from '../public/js/core/engine.js';
import { grammarText } from '../public/js/core/grammar.js';

/** Handlers that end by saying the next state together with the reply: `actorState: 'reply'`. */
const cfg = (over = {}) => preset('aether', { concurrency: 'actors', actorForm: 'server', handlers: 'split', actorState: 'reply', dataModel: 'adt', productForm: 'struct', construct: 'names', update: 'with', errors: 'result', stdlibNames: 'global', ...over });
const server = (handlers, then) => `struct Pair { left: Int, right: Int }
server S {
  state count: Int = 0
  state step: Int = 1
  call Both() -> (Int, Int) { (count, step) }
  ${handlers}
}
let s = spawn S()
${then}`;

test('a handler ends with its reply and the next state', () => {
  const both = 'print(s !? Both())';
  prints(cfg(), server('call Take(n: Int) -> Int { reply count - n with { count: count - n } }', `print(s !? Take(3), s !? Take(3))\n${both}`), '-3 -6', '(-6, 1)');
  prints(cfg(), server('cast Swap() { next with { count: step, step: count } }', `s ! Swap()\n${both}`), '(1, 0)');
  prints(cfg(), server('call UpTo(n: Int) -> Int {\n    for i in 1..100 {\n      if i * i > n { reply i with { count: i } }\n    }\n    0\n  }', `print(s !? UpTo(30))\n${both}`), '6', '(6, 1)');
  // Leaving with an error changes nothing, also if a part before it was fine.
  prints(cfg(), server('call Read(r: Result<Int, String>) -> Result<Int, String> { reply Ok(count) with { count: 50, step: r? } }', `print(s !? Read(Err("no")))\n${both}\nprint(s !? Read(Ok(7)))\n${both}`), 'Err("no")', '(0, 1)', 'Ok(0)', '(50, 7)');
  // The first `with` changes the pair, the second one the state.
  prints(cfg(), server('call Split(p: Pair) -> Pair { reply (p with { left: 9 }) with { step: p.right } }', `print((s !? Split(Pair(left: 1, right: 2))).left)\n${both}`), '9', '(0, 2)');
  // Everything else still does what it did.
  prints(cfg({ update: 'copy' }), server('cast Set(n: Int) { next with { count: n } }', `s ! Set(4)\n${both}`), '(4, 1)');
});

test('what does not fit at the end of a handler is explained', () => {
  const bad = (handler, phase, message, over) => fails(cfg(over), server(handler, ''), phase, message);
  bad('cast Add(n: Int) { next count = count + n }', 'syntax', /write `next with { count: ... }`, or `reply ... with { count: ... }` in a call/);
  bad('cast Add(n: Int) { count = count + n }', 'check', /write `next with { count: ... }`/);
  bad('cast Add(n: Int) { reply n with { count: n } }', 'check', /nobody waits for a reply to Add/);
  bad('call Take() -> Int { next with { count: 1 } }', 'check', /Take has to reply with Int/);
  bad('call Take() -> Int { reply "a" with { count: 1 } }', 'check', /Int, got String/);
  bad('call Take() -> Int { reply 1 }', 'syntax', /`reply` also says how the state changes/);
  bad('call Take() -> Int { reply with { count: 1 } }', 'syntax', /needs a value before `with`/);
  bad('cast Add() { next with { total: 1 } }', 'check', /`total` is not part of the state of S/);
  bad('cast Add() { next with { count: 1, count: 2 } }', 'check', /`count` is given twice/);
  bad('cast Add() { next with { count: "a" } }', 'check', /Int, got String/);
  bad('cast Add() { defer next with { count: 1 } }', 'check', /only works inside a message handler/, { cleanup: 'defer' });
});

test('every language that ends handlers like this can write, read and run its own programs', () => {
  let [seen, turn] = [0, 0];
  for (const base of configurations(60, 11)) {
    if (turn++ % 23) continue;
    const c = { ...base, concurrency: 'actors', actorForm: 'server', actorState: 'reply' };
    for (const sample of ['async', 'crash']) {
      const code = generateCode(sample, c);
      if (!code) continue;
      assert.match(code, /next (with|:)/, code);
      const { error } = run(code, c);
      assert.ok(!error || error.phase === 'runtime', `${error?.message}\n${code}`);
      seen++;
    }
    assert.match(grammarText(c), /"next" , (\[ )?(state_changes|":")/);
  }
  assert.ok(seen > 50);
});

test('another process works out what was delegated', () => {
  const c = { delegation: 'delegate', handlers: 'shared', onCrash: 'stop', actorAddress: 'ref' };
  const code = (then) => `server Shop {
  state asked: Int = 0
  on Slow(n: Int) -> Int { delegate slow(n, asked) with { asked: asked + 1 } }
  on Read(r: Result<Int, String>) -> Result<Int, String> { delegate Ok(r? + 1) }
  on Bad() -> Int { delegate panic("oh") }
  on Asked() -> Int { asked }
  on Back() -> Int { delegate self !? Asked() }
  on Quiet() { delegate print("quiet") }
}
fn slow(n: Int, was: Int) -> Int { sleep(n); print("done", n, was); n }
let shop = spawn Shop()
${then}`;
  // The server answers while it works, and replies come when they are done.
  prints(cfg(c), code('shop ! Slow(20)\nshop ! Slow(10)\nprint(shop !? Asked())\nsleep(50)'), '2', 'done 10 1', 'done 20 0');
  prints(cfg(c), code('print(shop !? Slow(5))\nprint(shop !? Read(Ok(1)), shop !? Read(Err("no")))\nprint(shop !? Back())\nshop !? Quiet()'), 'done 5 0', '5', 'Ok(2) Err("no")', '1', 'quiet');
  // A crash is only one of the process.
  prints(cfg(c), code('shop ! Bad()\nsleep(1)\nprint(shop !? Asked())'), '[Shop.Bad crashed: oh. Stopped]', '0');
  fails(cfg(c), code('print(shop !? Bad())'), 'runtime', /Shop.Bad crashed while answering: oh/);
  fails(cfg(c), 'server A { on B() -> Int { delegate "a" } }', 'check', /Int, got String/);
  fails(cfg(c), 'fn f() -> Int { delegate 1 }\nprint(f())', 'check', /`delegate` only works inside a message handler/);
  fails(cfg(c), 'server A {\n  state n: Int = 0\n  on B() -> Int { delegate if n > 0 { reply 1 with { n: 1 } } else { 2 } }\n}', 'check', /`reply` only works inside a message handler/);
  assert.match(grammarText(cfg(c)), /"delegate" , expression/);
});

test('whoever sends a message settles the types it leaves open', () => {
  const c = { messageTypes: 'generic', handlers: 'shared', protocols: 'shape', actorAddress: 'ref', askResult: 'crash', generics: 'square', bounds: 'named' };
  const code = (then) => `protocol Store {
  on First[X](of: List[X], other: X) -> X
}
server Shop {
  state seen: Int = 0
  on First[A](of: List[A], other: A) -> A { reply (if len(of) > 0 { of[0] } else { other }) with { seen: seen + 1 } }
  on Most[A: Ord](a: A, b: A) -> A { if a > b { a } else { b } }
  on Show[A](what: A) { print(what) }
  on Seen() -> Int { seen }
}
fn ask(s: Ref[Store]) -> Int { s !? First([4], 1) }
let shop = spawn Shop()
${then}`;
  prints(cfg(c), code('let word: String = shop !? First(["a"], "b")\nlet n: Int = shop !? First([], 7)\nprint(word, n, ask(shop), shop !? Most("a", "b"), shop !? Seen())\nshop !? Show([1])'), 'a 7 4 b 3', '[1]');
  fails(cfg(c), code('let n: Int = shop !? First(["a"], "b")'), 'check', /Int, got String/);
  fails(cfg(c), code('shop !? First(["a"], 1)'), 'check', /String, got Int/);
  fails(cfg(c), code('shop !? Most([1], [2])'), 'check', /needs a type that can/);
  fails(cfg(c), 'server S { on A[T](a: T, b: T) -> Bool { a > b } }', 'check', /Ord/);
  fails(cfg(c), 'server S {\n state last: Int = 0\n on Keep[T](a: T) { next with { last: a } } }', 'check', /expects Int, got T/);
  fails(cfg(c), 'protocol P { on A[T](a: T) }\nserver S { on A(a: Int) { print(a) } }\nlet p: Ref[P] = spawn S()', 'check', /A leaves no types open in S, not 1/);
  fails(cfg(c), 'protocol P { on A[T](a: T) }\nserver S { on A[T: Ord](a: T) { print(a) } }\nlet p: Ref[P] = spawn S()', 'check', /A asks for Ord in S, which P does not promise/);
  fails(cfg({ ...c, messageTypes: 'fixed' }), 'server S { on A[T](a: T) { print(a) } }', 'syntax', /carry the types they are declared with/);
  // The same message with another number of values is one of its own.
  const two = 'server Db {\n  on Find(a: String) -> String { a }\n  on Find[A](a: String, b: A) -> List[A] { [b] }\n}\nlet db = spawn Db()\n';
  prints(cfg(c), `${two}print(db !? Find("x"), db !? Find("x", 2))`, 'x [2]');
  fails(cfg(c), `${two}print(db !? Find())`, 'check', /Find carries 1 or 2 values, got 0/);
  fails(cfg(c), 'server Db {\n  on Find(a: String) { print(a) }\n  on Find(b: Int) { print(b) }\n}', 'syntax', /twice|stand together|types/);
  prints(cfg(c), `protocol One { on Find(a: String) -> String }\n${two}let one: Ref[One] = db\nprint(one !? Find("x"))`, 'x');
  assert.match(grammarText(cfg(c)), /"on" , type_name , \[ type_params \]/);
});
