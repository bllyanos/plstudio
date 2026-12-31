import { test } from 'node:test';
import { fails, preset, prints } from './helpers.js';

/** Typed messages, addresses and registries: `protocol: checked`. */
const servers = (over = {}) => preset('aether', { concurrency: 'actors', actorAddress: 'registry', addressForm: 'at', handlers: 'shared', onCrash: 'stop', ...over });
const processes = (over = {}) => servers({ actorForm: 'process', actorAddress: 'ref', ...over });

const USERS = `registry users: User
registry mailers: Mailer
server User(id: Int) {
  state name: String = "user " + str(id)
  on Rename(to: String) { next name = to }
  on Name() -> String { name }
}
server Mailer { on Send(text: String) { print("mail:", text) } }
spawn User(1) as "user:1@users"
spawn Mailer() as "main@mailers"
`;
const wrong = (code, message, cfg = servers()) => fails(cfg, USERS + code, 'check', message);

test('a message is checked where it is sent', () => {
  prints(servers(), `${USERS}"user:1@users" ! Rename("Ada")\nprint("user:1@users" !? Name())`, 'Ada');
  wrong('"user:1@users" ! Renam("Ada")', /User does not accept Renam. It accepts Rename, Name/);
  wrong('"user:1@users" ! Rename(5)', /`to` in `Rename` expects String, got Int/);
  wrong('"user:1@users" ! Rename()', /`Rename` takes 1 argument, got 0/);
  wrong('"main@mailers" ! Rename("Ada")', /Mailer does not accept Rename. It accepts Send/);
  wrong('let n: Int = "user:1@users" !? Name()', /`n` expects Int, got String/);
  wrong('"user:1@users" ! "Ada"', /write the message to User where it is sent/);
});

test('an address is a string whose registry the compiler can see', () => {
  const rename = ' ! Rename("Ada")\nprint("user:1@users" !? Name())';
  prints(servers(), `${USERS}let id = 1\n"user:" + str(id) + "@users"${rename}`.replace('"user:" + str(id) + "@users" !', 'let who = "user:" + str(id) + "@users"\nwho !'), 'Ada');
  prints(servers({ interpolation: 'dollar' }), `${USERS}let id = 1\nlet who = "user:\${id}@users"\nwho${rename}`, 'Ada');
  prints(servers({ addressForm: 'path' }), `${USERS.replace('user:1@users', 'users/user:1').replace('main@mailers', 'mailers/main')}let who = "users/" + "user:" + str(1)\nprint(who !? Name())`, 'user 1');
  // It can be handed on with its type, and it is still a text.
  prints(servers(), `${USERS}fn user(id: Int) -> Address<User> { "user:" + str(id) + "@users" }\nfn greet(who: Address<User>) -> String { who !? Name() }\nprint(greet(user(1)), split(user(1), "@"), length(user(1)))`, 'user 1 ["user:1", "users"] 12');
  wrong('fn greet(who: String) { who ! Rename("Ada") }', /a String, which may lead anywhere. .*have the type Address<User>/);
  wrong('let name = "user:1@" + "x"\nname ! Rename("Ada")', /a String, which may lead anywhere/);
  wrong('fn greet(who: Address<User>) { who ! Rename("Ada") }\ngreet("main@mailers")', /expects Address<User>, got Address<Mailer>/);
  wrong('fn greet(who: Address<User>) { who ! Rename("Ada") }\nlet where: String = "user:1@users"\ngreet(where)', /expects Address<User>, got String/);
  wrong('"user:" + str(1) + "@usres" ! Rename("Ada")'.replace('"user:"', 'let who = "user:"').replace(' ! ', '\nwho ! '), /a String, which may lead anywhere/);
});

test('a registry holds one kind of actor', () => {
  wrong('spawn Mailer() as "user:2@users"', /the registry `users` holds User, not Mailer/);
  fails(servers(), 'registry users', 'check', /`users` needs a type: the actor it holds/);
  fails(servers(), 'registry users: Usr', 'check', /there is no type called `Usr`/);
  wrong('for who in registered("users") { print(who !? Name(), alive(who)) }\nfor who in registered("users") { who ! Send("hi") }', /User does not accept Send/);
  prints(servers(), `${USERS}for who in registered("users") { print(who, who !? Name(), alive(who)) }`, 'user:1@users user 1 true');
  wrong('print(registered("usres"))', /no registry called `usres`/);
  // Without written types, the first actor decides.
  const inferred = USERS.replace('users: User', 'users').replace('mailers: Mailer', 'mailers').replace(/: (Int|String)/g, '').replace(' -> String', '');
  fails(servers({ typeSyntax: 'none', inference: 'full' }), `${inferred}"user:1@users" ! Send("hi")`, 'check', /User does not accept Send/);
  fails(servers({ typeSyntax: 'none', inference: 'full' }), `${inferred}spawn Mailer() as "b@users"`, 'check', /`users` holds User, not Mailer/);
});

test('every kind of address knows its actor', () => {
  const plain = (as) => `server User { on Rename(to: String) { print(to) } }\n${as}\n`;
  for (const [actorAddress, start] of [['ref', 'let user = spawn User()'], ['pid', 'let user = spawn User()'], ['name', 'spawn User() as user']]) {
    prints(servers({ actorAddress }), `${plain(start)}user ! Rename("Ada")\nsleep(1)`, 'Ada');
    fails(servers({ actorAddress }), `${plain(start)}user ! Renam("Ada")`, 'check', /User does not accept Renam/);
  }
  const typed = 'fn greet(who: Pid<User>) { who ! Rename("Ada") }\ngreet(user)\nsleep(1)';
  prints(servers({ actorAddress: 'pid' }), plain('let user = spawn User()') + typed, 'Ada');
  prints(servers({ actorAddress: 'pid', generics: 'none' }), plain('let user = spawn User()') + typed.replace('Pid<User>', 'User'), 'Ada');
  fails(servers({ actorAddress: 'pid' }), plain('let user = spawn User()') + typed.replace('Pid<User>', 'Pid'), 'check', /can be any actor, so nobody can say what it accepts/);
});

const JOBS = `actor Worker {
  message Job(n: Int, back: Ref<Boss>)
  message Close
  receive {
    Job(n, back) => back ! Done(n * 2)
    Close => stop
  }
}
actor Boss {
  message Done(n: Int)
  receive { Done(n) => print("done", n) }
}
let boss = spawn Boss()
let worker = spawn Worker()
`;

test('an actor declares its messages, and receive covers all of them', () => {
  prints(processes(), `${JOBS}worker ! Job(4, boss)\nsleep(1)\nworker ! Close\nmonitor worker\nreceive { Down(who, reason) => print(reason, who == worker) }\nsleep(1)`, 'done 8', 'normal true');
  const bad = (from, to, message) => fails(processes(), JOBS.replace(from, to), 'check', message);
  bad('    Close => stop\n', '', /receive is not exhaustive: `Close` can arrive as well/);
  prints(processes(), `${JOBS.replace('Close => stop', '_ => stop')}worker ! Close\nmonitor worker\nreceive { Down(who, reason) => print(reason) }`, 'normal');
});

test('mistakes around receive', () => {
  const bad = (from, to, message) => fails(processes(), JOBS.replace(from, to), 'check', message);
  bad('Close => stop', 'Cloze => stop', /Cloze never arrives here. Worker accepts Job, Close/);
  bad('Job(n, back) => back ! Done(n * 2)', 'Job(n) => print(n)', /Job carries 2 values, not 1/);
  bad('Done(n * 2)', 'Done("x")', /`n` in `Done` expects Int, got String/);
  bad('Done(n * 2)', 'Job(n, back)', /Boss does not accept Job. It accepts Done/);
  bad('  message Close\n', '  message Job(n: Int)\n  message Close\n', /Worker declares Job twice/);
  bad('  message Close\n', '  message Close\n  message Down(n: Int)\n', /no actor has to declare it/);
  const after = (code, message) => fails(processes(), JOBS + code, 'check', message);
  after('worker ! Job(1)', /`Job` takes 2 arguments, got 1/);
  after('receive { Done(n) => print(n) }', /Done never arrives here. Only actors accept messages, and others just hear Down/);
  after('fn wait() { receive { Down(who, reason) => print(reason) } }', /In `wait` nobody can say which messages may arrive/);
  after('fn watch(who: Ref<Worker>) { monitor who }', /`monitor` brings news to whoever runs it/);
  bad('let boss', 'actor Watcher {\n  message Watch(who: Ref<Boss>)\n  receive { Watch(who) => monitor who }\n}\nlet boss', /receive is not exhaustive: `Down` can arrive as well/);
});

test('a server that answers by hand answers on every way through a handler', () => {
  const server = (body) => `server Shop { on Price(n: Int) -> Int { ${body} } }\nlet shop = spawn Shop()\nprint(shop !? Price(2))`;
  const cfg = servers({ actorAddress: 'ref', replyStyle: 'explicit' });
  prints(cfg, server('if n > 1 { reply 10 } else { reply 20 }'), '10');
  prints(cfg, server('if n < 1 { panic("no") }\n reply 20'), '20');
  fails(cfg, server('if n > 1 { reply 10 }'), 'check', /Price does not reply on every way through its handler/);
  fails(cfg, 'server Log { on Add(n: Int) { print(n) } }\nlet log = spawn Log()\nprint(log !? Add(1))', 'check', /Add never replies/);
});

test('open protocols find mistakes when a message arrives', () => {
  const open = servers({ protocol: 'open', actorAddress: 'ref' });
  const user = 'server User { on Rename(to: String) { print(to) } }\nlet user = spawn User()\nuser ! Renam("Ada")\nsleep(1)';
  prints({ ...open, unknownMessage: 'skip' }, user, '[User skipped Renam("Ada")]');
  fails(servers({ protocol: 'open' }), 'registry users: User', 'syntax', /unexpected `:`/);
  fails(servers({ protocol: 'open' }), 'fn f(who: Address<Int>) { print(1) }', 'check', /no type called `Address`/);
});

const FILED = USERS.replace('"user:1@users"', 'users("user:1")').replace('"main@mailers"', 'mailers("main")');
const calls = (over = {}) => servers({ addressForm: 'call', ...over });

test('a registry is a function from names to addresses', () => {
  prints(calls(), `${FILED}users("user:1") ! Rename("Ada")\nprint(users("user:1") !? Name())`, 'Ada');
  // The name can come from anywhere, as the registry stands next to it.
  prints(calls(), `${FILED}fn greet(name: String) -> String { users(name) !? Name() }\nlet parts = split("x/user:1", "/")\nprint(greet(parts[1]), greet("user:" + str(1)))`, 'user 1 user 1');
  prints(calls(), `${FILED}fn user(id: Int) -> Address<User> { users("user:" + str(id)) }\nlet who = user(1)\nprint(who, who.name, who == users("user:1"), who == user(2), alive(who), alive(user(2)))`, 'users("user:1") user:1 true false true false');
  prints(calls(), `${FILED}for who in ["user:1"] |> map(users) { print(who !? Name()) }\nfor who in registered(users) { print(who) }`, 'user 1', 'users("user:1")');
  prints(calls(), `${FILED}let seen = dict([(users("user:1"), 5)])\nprint(seen[users("user:1")])`, '5');
  prints(calls(), `${FILED}monitor users("user:1")\nlet users2 = users("user:1")\nprint(users2 == users("user:1"))`, 'true');
});

test('mistakes with registries as functions', () => {
  const bad = (code, message, cfg = calls()) => fails(cfg, FILED + code, 'check', message);
  bad('users("user:1") ! Renam("Ada")', /User does not accept Renam/);
  bad('spawn Mailer() as users("x")', /the registry `users` holds User, not Mailer/);
  bad('spawn User(2) as "user:2"', /a String is no address. Ask a registry for an address, as in users\(name\)/);
  bad('let who = "user:1@users"\nwho ! Rename("Ada")', /a String is no address/);
  bad('users(1) ! Rename("Ada")', /`name` in `users` expects String, got Int/);
  bad('usres("user:1") ! Rename("Ada")', /`usres` is not defined/);
  bad('print(length(users("user:1")))', /has no length/);
  bad('print("to " + users("user:1"))', /cannot apply `\+` to String and Address<User>/);
  bad('fn greet(who: Address<User>) { who ! Rename("Ada") }\ngreet(mailers("main"))', /expects Address<User>, got Address<Mailer>/);
  bad('print(registered("users"))', /`registered` needs a registry, like users/);
  bad('fn users() { print(1) }', /`users` is a registry, and also a function in \S+:\d+\. One of them needs another name/);
  bad('print(users("user:1").id)', /nothing but a `name`/);
  fails(calls(), `${FILED}print(users("user:9") !? Name())`, 'runtime', /nobody is registered as users\("user:9"\)/);
  fails(calls(), `${FILED}spawn User(2) as users("user:1")`, 'runtime', /already registered as users\("user:1"\)/);
  fails(calls(), `${FILED}users("") ! Rename("Ada")`, 'runtime', /cannot be empty/);
});

test('registries as functions in open and dynamic languages', () => {
  const open = calls({ protocol: 'open' });
  const free = FILED.replace('users: User', 'users').replace('mailers: Mailer', 'mailers');
  prints(open, `${free}users("user:1") ! Rename("Ada")\nprint(users("user:1") !? Name())`, 'Ada');
  const relay = preset('relay', { actorAddress: 'registry', addressForm: 'call', onCrash: 'stop' });
  fails(relay, 'registry users\ncast(users("a"), Go())\ncast("a", Go())', 'runtime', /"a" is no address: ask a registry for one, like users\("name"\)/);
  fails(relay, 'registry users\nprint(registered("users"))', 'runtime', /registered needs a registry, not users/);
});

test('`?` after a message is about its reply', () => {
  const shop = `server Shop { on Price(n: Int) -> Result<Int, String> { if n > 5 { Err("too much") } else { Ok(n * 2) } } }
let shop = spawn Shop()
fn both(a: Int, b: Int) -> Result<Int, String> { Ok(shop !? Price(a)? + 1 + (shop !? Price(b)?)) }
fn old(a: Int) -> Result<Int, String> { Ok((shop !? Price(a))? + 1) }
fn first(n: Int) -> Result<Int, String> { let x = shop !? Price(n)?; Ok(x) }
`;
  prints(servers(), `${shop}print(both(1, 2), both(1, 9), old(3), first(4), first(6))`, 'Ok(7) Err("too much") Ok(7) Ok(8) Err("too much")');
  fails(servers(), `${shop}fn no(n: Int) -> Result<Int, String> { Ok(shop !? Price(n) + 1) }`, 'check', /./);
});
