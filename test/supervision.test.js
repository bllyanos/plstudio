import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../public/js/core/engine.js';
import { build, finishProgram } from '../public/js/core/nodes.js';
import { printFile } from '../public/js/core/printer.js';
import { helpers } from '../public/js/core/programs.js';
import { hasDownHandler } from '../public/js/core/lexer.js';
import { configurations, fails, preset, prints } from './helpers.js';

const actors = (over = {}) => preset('aether', { concurrency: 'actors', ...over });
const registry = (over = {}) => actors({ actorAddress: 'registry', addressForm: 'at', ...over });

/** Three workers that say when they start, under a supervisor with the given rules. */
const family = (rules, [a, b, c] = ['', '', '']) => `server Worker(name: String) {
  state hello: String = greet(name)
  cast Crash() { panic("boom") }
  cast Finish() { stop }
  call Ping() -> String { name }
}
fn greet(name: String) -> String { print("start", name)\n  name }
supervisor App {
  ${rules}
  child Worker("a") as a ${a}
  child Worker("b") as b ${b}
  child Worker("c") as c ${c}
}
let app = spawn App()
sleep(1)
print("--")
`;
const after = (code, cfg = actors()) => {
  const { output, error } = run(code, cfg);
  assert.equal(error, null, error?.message);
  return output.slice(output.indexOf('--') + 1);
};

test('the strategy decides who restarts along with a crashed actor', () => {
  const crash = 'app.b ! Crash()\nsleep(1)\nprint(app.a !? Ping(), app.b !? Ping(), app.c !? Ping())';
  const says = (who) => `[Worker crashed: boom. App restarted ${who}]`;
  assert.deepEqual(after(family('strategy one_for_one') + crash), [says('it'), 'start b', 'a b c']);
  assert.deepEqual(after(family('strategy one_for_all') + crash), [says('Worker, Worker, Worker'), 'start a', 'start b', 'start c', 'a b c']);
  assert.deepEqual(after(family('strategy rest_for_one') + crash), [says('Worker, Worker'), 'start b', 'start c', 'a b c']);
  assert.deepEqual(after(family('restart rest') + crash, actors({ superviseStyle: 'plain' })), [says('Worker, Worker'), 'start b', 'start c', 'a b c']);
});

test('each child says when it is worth restarting', () => {
  const kinds = ['permanent', 'transient', 'temporary'];
  const alive = 'sleep(1)\nprint(alive(app.a), alive(app.b), alive(app.c))';
  const each = (message) => ['a', 'b', 'c'].map((x) => `app.${x} ! ${message}()\n`).join('');
  assert.equal(after(family('strategy one_for_one', kinds) + each('Finish') + alive).at(-1), 'true false false');
  assert.equal(after(family('strategy one_for_one', kinds) + each('Crash') + alive).at(-1), 'true true false');
  assert.equal(after(family('restart one', ['always', 'onCrash', 'never']) + each('Crash') + alive, actors({ superviseStyle: 'plain' })).at(-1), 'true true false');
});

test('a supervisor gives up when restarts do not help, and its own supervisor takes over', () => {
  const crashes = 'for i in 1..3 {\n  app.b ! Crash()\n  sleep(1)\n}\nprint(alive(app), alive(app.a))';
  const lines = after(family('intensity 2 per 1000') + crashes);
  assert.match(lines.join('\n'), /App gives up\]\n\[App crashed: its actors ended more than 2 times in 1000 ms\. Stopped\]\nfalse false/);
  // Restarts long ago do not count.
  assert.equal(after(family('intensity 2 per 10') + crashes.replace('sleep(1)', 'sleep(50)')).at(-1), 'true true');

  const nested = `${family('intensity 1 per 1000').replace('let app = spawn App()', 'supervisor Root { child App() as app }\nlet root = spawn Root()\nlet app = root.app')}`;
  const { output, error } = run(`${nested}for i in 1..2 {\n  app.b ! Crash()\n  sleep(1)\n}\nprint(app.a !? Ping())`, actors());
  assert.equal(error, null, error?.message);
  assert.match(output.join('\n'), /App crashed: .* Root restarted it\]\nstart a\nstart b\nstart c\na$/);
});

test('waiting messages follow an actor to its next life, except with process ids', () => {
  const code = `${family('strategy one_for_one')}let b = app.b\nb ! Crash()\nprint(b !? Ping())`;
  assert.equal(after(code).at(-1), 'b');
  fails(actors({ actorAddress: 'pid' }), code, 'runtime', /Worker crashed while answering: boom/);
  assert.equal(after(code.replace('print(b !?', 'sleep(1)\nprint(app.b !?'), actors({ actorAddress: 'pid' })).at(-1), 'b');
});

const ECHO = `server Echo {
  cast Crash() { panic("boom") }
  cast Finish() { stop }
  call Ping() -> Int { 1 }
}
`;
const HEAR = 'receive { Down(who, reason) => print(reason, who == e) }';

test('monitors are told once, how it ended and who it was', () => {
  const cfg = actors({ onCrash: 'stop' });
  const start = `${ECHO}let e = spawn Echo()\n`;
  prints(cfg, `${start}monitor e\ne ! Crash()\n${HEAR}`, '[Echo crashed: boom. Stopped]', 'boom true');
  prints(cfg, `${start}monitor e\ne ! Finish()\n${HEAR}`, 'normal true');
  prints(cfg, `${start}e ! Finish()\nsleep(1)\nmonitor e\n${HEAR}`, 'normal true');
  fails(cfg, `${start}e ! Finish()\nmonitor e\n${HEAR}\n${HEAR}`, 'runtime', /deadlock/);
  fails(cfg, `${ECHO}let n = 5\nmonitor n`, 'check', /`monitor` works on actors, not Int/);
});

test('links end together, unless one simply finished', () => {
  const both = (message) => `${ECHO}server Friend {\n  cast Join(e: Ref<Echo>) { link e }\n}\nlet e = spawn Echo()\nlet f = spawn Friend()\nf ! Join(e)\nsleep(1)\ne ! ${message}()\nsleep(1)\nprint(alive(f))`;
  const cfg = actors({ onCrash: 'stop' });
  prints(cfg, both('Crash'), '[Echo crashed: boom. Stopped]', '[Friend crashed: its link Echo crashed: boom. Stopped]', 'false');
  prints(cfg, both('Finish'), 'true');
  fails(cfg, `${ECHO}let e = spawn Echo()\nlink e\ne ! Crash()\nsleep(5)\nprint("never")`, 'runtime', /its link Echo crashed: boom/);
  fails(actors({ monitoring: 'monitor' }), `${ECHO}let e = spawn Echo()\nlink e`, 'syntax', /`link` is not a word in Aether/);
});

test('a server hears the news as a message or in its own handler', () => {
  const watcher = (handler) => `${ECHO}server Watcher {\n  cast Watch(e: Ref<Echo>) { monitor e }\n${handler}}\nlet e = spawn Echo()\nlet w = spawn Watcher()\nw ! Watch(e)\nsleep(1)\ne ! Finish()\nsleep(1)`;
  prints(actors(), watcher('  cast Down(who, reason: String) { print("gone:", reason) }\n'), 'gone: normal');
  prints(actors({ downStyle: 'handler' }), watcher('  down(who, reason) { print("gone:", reason) }\n'), 'gone: normal');
  fails(actors(), watcher(''), 'check', /Watcher monitors an actor but never hears about it: add a handler for `Down\(who, reason\)`/);
  fails(actors({ downStyle: 'handler' }), watcher('  cast Down(who, reason) { stop }\n'), 'syntax', /its own handler: `down\(who, reason\)`/);
});

const USERS = `registry users: User
server User(id: Int) {
  state name: String = "user " + str(id)
  cast Rename(to: String) { next name = to }
  cast Leave() { stop }
  cast Crash() { panic("boom") }
  call Name() -> String { name }
}
`;

test('addresses in a registry are strings that programs build and take apart', () => {
  prints(registry(), `${USERS}for i in 1..3 { spawn User(i) as "user:" + str(i) + "@users" }
let who = "user:" + str(2) + "@users"
who ! Rename("Linus")
print(who !? Name(), "user:3@users" !? Name())
"user:1@users" ! Leave()
sleep(1)
print(registered("users"), alive("user:1@users"), alive("user:9@users"))
print(split(who, "@")[0])`, 'Linus user 3', '["user:2@users", "user:3@users"] false false', 'user:2');
  prints(registry({ addressForm: 'path' }), `${USERS}let who = spawn User(7) as "users/user:7"\nprint(who, who !? Name())`, 'users/user:7 user 7');
});

test('registries are global, and every address names one', () => {
  fails(registry(), `${USERS}spawn User(1) as "user:1@usres"`, 'check', /no registry called `usres`, only users/);
  fails(registry(), `${USERS}"user:1" ! Leave()`, 'check', /"user:1" is not an address: write "name@registry"/);
  fails(registry(), `${USERS}let where = "usres"\nspawn User(1) as "user:1@" + where`, 'check', /a String, which may lead anywhere/);
  fails(registry({ protocol: 'open' }), `${USERS.replace(': User', '')}let where = "usres"\nspawn User(1) as "user:1@" + where`, 'runtime', /no registry called `usres`/);
  fails(registry(), `${USERS}registry users: User`, 'check', /declared twice/);
  fails(registry(), `${USERS}print("user:1@users" !? Name())`, 'runtime', /nobody is registered as "user:1@users"/);
  fails(registry({ lostMessage: 'crash' }), `${USERS}"user:1@users" ! Leave()`, 'runtime', /nobody is registered as "user:1@users"/);
  prints(registry(), `${USERS}"user:1@users" ! Leave()\nprint("on")`, 'on');
  const twice = (between) => `${USERS}spawn User(1) as "user:1@users"\n${between}spawn User(2) as "user:1@users"\nprint("user:1@users" !? Name())`;
  fails(registry(), twice(''), 'runtime', /already registered as "user:1@users"/);
  prints(registry(), twice('"user:1@users" ! Leave()\nsleep(1)\n'), 'user 2');
  fails(actors(), 'registry users', 'syntax', /`registry` is not a word in Aether/);
});

test('actors started later can join a supervisor, and keep their address', () => {
  const start = `${USERS}supervisor Sessions { strategy one_for_one }\nlet sessions = spawn Sessions()\nfor i in 1..2 { spawn User(i) as "user:" + str(i) + "@users" under sessions }\n`;
  prints(registry(), `${start}"user:2@users" ! Rename("Ada")\n"user:2@users" ! Crash()\nprint("user:2@users" !? Name())`, '[User crashed: boom. Sessions restarted it]', 'user 2');
  prints(registry(), `${start}"user:1@users" ! Leave()\nsleep(1)\nprint(registered("users"))`, '["user:2@users"]');
  fails(registry(), `${USERS}let u = spawn User(1)\nspawn User(2) under u`, 'check', /User is not a supervisor/);
});

test('mistakes in a supervisor are found before running', () => {
  fails(actors(), 'fn f() { 1 }\nsupervisor App { child f() }', 'check', /`f` is not one/);
  fails(actors(), `${ECHO}supervisor App { child Ecko() as e }`, 'check', /a supervisor starts actors, and `Ecko` is not one/);
  fails(actors(), `${ECHO}supervisor App { child Echo(1) as e }`, 'check', /`Echo` takes 0 arguments/);
  fails(actors(), `${ECHO}supervisor App { child Echo() as e\n child Echo() as e }`, 'check', /two children called `e`/);
  fails(actors(), `${ECHO}supervisor App { strategy one_for_two }`, 'syntax', /expected a strategy \(oneForOne, oneForAll, restForOne\)/);
  fails(actors(), `${ECHO}supervisor App { child Echo() as e }\nlet app = spawn App()\nprint(app.x)`, 'check', /App has no child called `x`/);
  fails(actors(), `${ECHO}supervisor App { child Echo() as e }\nlet app = spawn App()\napp ! Ping()`, 'check', /App is a supervisor and takes no messages/);
  fails(actors(), 'supervisor App { child App() }\nspawn App()', 'runtime', /App supervises itself/);
  fails(actors({ onCrash: 'restart' }), `${ECHO}supervisor App { child Echo() }`, 'syntax', /`supervisor` is not a word in Aether/);
});

test('the new words are still free as names', () => {
  prints(actors(), 'let link = 1\nlet monitor = 2\nlet child = 3\nlet limit = 4\nlet per = 5\nlet strategy = 6\nprint(link + monitor, child, limit, per, strategy)\nif link == 1 { print("ok") }', '3 3 4 5 6', 'ok');
  prints(preset('relay'), 'link = 1\nif link == 1 do\n  print("ok")\nend', 'ok');
});

/** One program with every form, so each block style prints and parses all of them. */
test('every form of supervision survives printing and parsing in every language', () => {
  const { N, T, id, num, str, call, field, print, letb, param, spawn, tell, handler, child, supervisor, pCtor, pBind } = build;
  const receive = (...body) => N('Receive', { arms: [{ pattern: pCtor('Down', build.pWild(), pBind('reason')), body }] });
  for (const base of configurations(2500, 77)) {
    const cfg = { ...base, concurrency: 'actors', actorForm: 'server', onCrash: 'supervisor', monitoring: 'both' };
    const inRegistry = cfg.actorAddress === 'registry', named = cfg.actorAddress === 'name';
    const h = helpers(cfg);
    const kind = cfg.handlers === 'split' ? 'cast' : 'on';
    const address = (name) => build.addressIn(cfg, 'crew', name);
    const filed = (name) => (inRegistry ? address(name) : name);
    const reach = (name) => (inRegistry ? address(name) : named ? id(name) : field(id('app'), name));
    const program = finishProgram([
      inRegistry && N('RegistryDecl', { name: 'crew', ann: T('Worker') }),
      N('ServerDecl', {
        name: 'Worker', vis: 'pub', params: [param('size', T('Int'))], state: [], handlers: [
          handler(kind, 'Finish', [], null, [N('Stop')]),
          handler(kind, 'Join', [param('other', build.leadsTo(cfg, 'Worker'))], null, [N('Link', { value: id('other') })]),
          handler(kind, 'Crash', [], null, [call('panic', str('boom'))]),
          handler(hasDownHandler(cfg) ? 'down' : kind, 'Down', [param('who', null), param('reason', T('String'))], null, [print(id('reason'))]),
        ],
      }),
      supervisor('App', 'rest', [
        child(call('Worker', id('size')), filed('first')),
        child(call('Worker', num(2)), filed('second'), 'transient'),
        child(call('Worker', num(3)), filed('third'), 'temporary'),
      ], { params: [param('size', T('Int'))], limit: { count: 5, per: 200 } }),
      ...h.entry([
        letb('app', spawn(call('App', num(1))), T(cfg.actorAddress === 'pid' ? 'Pid' : 'Ref', T('App'))),
        spawn(call('Worker', num(4)), inRegistry ? cfg.addressForm === 'call' ? call('crew', build.joinTwo(cfg, str('la'), str('ter'))) : build.joinTwo(cfg, str(cfg.addressForm === 'path' ? 'crew/' : 'later'), str(cfg.addressForm === 'path' ? 'later' : '@crew')) : named ? 'later' : null, id('app')),
        N('Monitor', { value: reach('first') }),
        N('Monitor', { value: reach('second') }),
        tell(reach('third'), call('Join', reach('second'))),
        call('sleep', num(1)),
        tell(reach('first'), call('Finish')),
        receive(print(str('first'), id('reason'))),
        receive(print(str('second'), id('reason'))),
        print(call('alive', reach('first')), call('alive', reach('second')), call('alive', reach('third'))),
      ]),
    ].filter(Boolean), cfg);
    const code = printFile(program, cfg);
    const { error, output } = run(code, cfg);
    const context = () => `${error?.message} (line ${error?.line})\n${JSON.stringify(cfg)}\n${code}`;
    assert.equal(error, null, context());
    // The later worker stands after the first, so rest_for_one takes it along. Whoever ended first is named first.
    assert.deepEqual(output, ['[Worker stopped. App restarted Worker, Worker, Worker]', 'first normal', 'second shutdown', 'true true false'], context());
  }
});

test('what an actor sends itself ends with a crash, also when it is delayed', () => {
  const code = (crashes) => `server Clock() {
  state ticks: Int = begin()
  cast Tick() { self ! Tick() after 100\n  next ticks = ticks + 1 }
  cast Crash() { self ! Tick()\n  panic("boom") }
  call Ticks() -> Int { ticks }
}
fn begin() -> Int { 0 }
supervisor App {
  strategy one_for_one
  intensity 9 per 5000
  child Clock() as clock
}
let app = spawn App()
sleep(1)
${'app.clock ! Tick()\nsleep(10)\napp.clock ! Crash()\nsleep(1)\n'.repeat(crashes)}
print("--")
app.clock ! Tick()
sleep(950)
print(app.clock !? Ticks())
`;
  assert.deepEqual(after(code(0)), ['10']);
  assert.deepEqual(after(code(3)), ['10']);
});
