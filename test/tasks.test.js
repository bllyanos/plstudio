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
  works('let t = tasks.async(() ~> 6 * 7)\nio.print(tasks.await(t) + 1)', '43');
  works('fn slow(n: Int) -> Int {\n  time.sleep(100 - n * 20)\n  io.print("done", n)\n  n * n\n}\nio.print([1, 2, 3] |> tasks.map(slow))', 'done 3', 'done 2', 'done 1', '[1, 4, 9]');
  works('fn deep(n: Int) -> Int { if n == 0 { 1 } else { tasks.await(tasks.async(() ~> deep(n - 1))) + 1 } }\nio.print(deep(5))', '6');
  works('fn twice(t: Task<Int>) -> Int { tasks.await(t) * 2 }\nio.print(twice(tasks.async(() ~> 4)))', '8');
});

test('a crash stays in the task until somebody waits with await', () => {
  works('let t = tasks.async(() ~> 1 / 0)\nio.print(tasks.result(t))', '[a task crashed: division by zero. Stopped]', 'Err("a task crashed: division by zero")');
  wrong('let t = tasks.async(() ~> 1 / 0)\nio.print(tasks.await(t))', 'runtime', /a task crashed: division by zero/);
});

test('waiting has a limit, and works once', () => {
  works('fn late() -> Int {\n  time.sleep(50)\n  7\n}\nlet t = tasks.async(late)\nio.print(tasks.result(t, 10))\nio.print(tasks.result(t, time.infinity))\nio.print(tasks.result(t))',
    'Err("the task is not done after 10 ms")', 'Ok(7)', 'Err("only the actor that started a task can wait for it, and once")');
  wrong('fn never() -> Int {\n  time.sleep(time.infinity)\n  7\n}\nio.print(tasks.await(tasks.async(never)))', 'runtime', /not done after 5000 ms/);
  works('let mine = tasks.async(() ~> 1)\nlet other = tasks.async(() ~> tasks.result(mine))\nio.print(tasks.await(other), tasks.await(mine))', 'Err("only the actor that started a task can wait for it, and once") 1');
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
  wrong('let t = tasks.async(() ~> 1)\nio.print(tasks.await(t) + "x")', 'check', /String/);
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
