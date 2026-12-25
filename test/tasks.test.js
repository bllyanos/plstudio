import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { givesTasks } from '../public/js/core/schema.js';

/** `tasks.async` and what goes with it: `tasks: module`. */
const cfg = (over = {}) => preset('aether', { concurrency: 'actors', actorAddress: 'ref', onCrash: 'stop', stdlibNames: 'modules', libraryCalls: 'function', messageCalls: 'module', errors: 'result', tasks: 'module', ...over });
const arrow = cfg().lambda === 'thin' ? '->' : '=>';
const written = (code) => code.replaceAll('~>', arrow);
const works = (code, ...lines) => prints(cfg(), written(code), ...lines);
const wrong = (code, stage, message, over) => fails(cfg(over), written(code), stage, message);

test('tasks run at the same time and give a value back', () => {
  works('let t = tasks.async(() ~> 6 * 7)\nio.print(tasks.await(t))', 'Ok(42)');
  works('fn slow(n: Int) -> Int {\n  time.sleep(100 - n * 20)\n  io.print("done", n)\n  n * n\n}\nio.print([1, 2, 3] |> tasks.map(slow))', 'done 3', 'done 2', 'done 1', 'Ok([1, 4, 9])');
  works('io.print([2, 0, 1] |> tasks.map(n ~> 6 / n))', '[a task crashed: division by zero. Stopped]', 'Err("a task crashed: division by zero")');
  works('fn deep(n: Int) -> Result<Int, String> {\n  if n == 0 { return Ok(1) }\n  let below = tasks.await(tasks.async(() ~> deep(n - 1)))?\n  Ok(below? + 1)\n}\nio.print(deep(5))', 'Ok(6)');
  works('fn twice(t: Task<Int>) -> Result<Int, String> { Ok(tasks.await(t)? * 2) }\nio.print(twice(tasks.async(() ~> 4)))', 'Ok(8)');
});

test('a crash stays in the task and await says so', () => {
  works('let t = tasks.async(() ~> 1 / 0)\nio.print(tasks.await(t))', '[a task crashed: division by zero. Stopped]', 'Err("a task crashed: division by zero")');
  prints(cfg({ errors: 'exceptions' }), written('fn f() {\n  try {\n    io.print(tasks.await(tasks.async(() ~> 1 / 0)))\n  } catch e {\n    io.print(e.message)\n  }\n}\nf()\nio.print(tasks.await(tasks.async(() ~> 2)) + 1)'), '[a task crashed: division by zero. Stopped]', 'a task crashed: division by zero', '3');
});

test('waiting has a limit, and works once', () => {
  works('fn late() -> Int {\n  time.sleep(50)\n  7\n}\nlet t = tasks.async(late)\nio.print(tasks.await(t, 10))\nio.print(tasks.await(t, time.infinity))\nio.print(tasks.await(t))',
    'Err("the task is not done after 10 ms")', 'Ok(7)', 'Err("only the actor that started a task can wait for it, and once")');
  works('fn never() -> Int {\n  time.sleep(time.infinity)\n  7\n}\nio.print(tasks.await(tasks.async(never)))', 'Err("the task is not done after 5000 ms")');
  works('let mine = tasks.async(() ~> 1)\nlet other = tasks.async(() ~> tasks.await(mine))\nio.print(tasks.await(other), tasks.await(mine))', 'Ok(Err("only the actor that started a task can wait for it, and once")) Ok(1)');
});

test('tasks end with the actor that started them', () => {
  works(`fn late() -> Int {
  time.sleep(20)
  io.print("nobody reads this")
  1
}
server Starter() {
  state n: Int = 0
  cast Go() {
    let t = tasks.async(late)
    stop
  }
}
let s = spawn Starter()
s ! Go()
time.sleep(60)
io.print(actors.alive(s))`, 'false');
});

test('they are checked', () => {
  wrong('let t = tasks.async(() ~> 1)\nio.print(tasks.await(t) + 1)', 'check', /Result/);
  wrong('io.print(tasks.await(1))', 'check', /Task/);
  wrong('io.print(tasks.async(5))', 'check', /Int/);
  works('struct Task { n: Int }\nlet t = Task { n: 3 }\nio.print(t.n)', '3');
  fails(cfg({ tasks: 'none' }), written('tasks.async(() ~> 1)'), 'check', /tasks/);
});

test('every language that has them reads and describes them', () => {
  let seen = 0;
  for (const base of configurations(400, 12)) {
    const c = { ...base, concurrency: 'actors', actorForm: 'server', stdlibNames: 'modules', tasks: 'module' };
    if (!givesTasks(c)) continue;
    seen++;
    if (seen % 40 === 0) assert.match(markdownSpec(c), /tasks.await/);
  }
  assert.ok(seen > 100, String(seen));
  assert.equal(run('', cfg()).error, null);
});

test('among actors, a page that cannot be fetched is a value', () => {
  const cfg = preset('aether', { concurrency: 'actors', errors: 'result', nullSafety: 'option', stdlibNames: 'global' });
  prints(cfg, 'print(httpGet("/api/x"))', 'Ok(Response { status: 200, url: "/api/x", body: "healthy" })');
  prints(cfg, 'print(httpGet("https://nowhere.invalid/x"))', 'Err("cannot fetch https://nowhere.invalid/x: there is no such host")');
});

test('an actor sets its own limits, and a server hears that the program should end', () => {
  works('actors.limit_memory(1_000_000)\nactors.limit_time(time.infinity)\nactors.limit_time(500)\nio.print("fine")', 'fine');
  wrong('actors.limit_memory(0)', 'runtime', /cannot do with 0 bytes/);
  wrong('actors.limit_time("a")', 'check', /Int/);
  wrong('server Counter() {\n  cast Shutdown(n: Int) {\n    io.print(n)\n  }\n}\nspawn Counter()', 'check', /`Shutdown` takes nothing/);
});
