import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { DEFAULT_CONFIG, applies, normalizeConfig } from '../public/js/core/schema.js';
import { markdownSpec } from '../public/js/core/spec.js';

/** Names on several nodes. In the simulator, a program that joins a cluster runs as three nodes. */
const cfg = (over = {}) => ({ ...LIBRARY_DESIGN, services: 'built', ...over });
const code = (body, main, more = '') => `import actors\nimport cluster\nimport io\nimport time\n${more}${body}\nfn main() do\n  ${main}\nend\n`;
const ROOM = `registry rooms: Room across nodes
registry own: Room
server Room(name: String) do
  state said: List[String] = []
  on Say(text: String), do: next with (said: said + [text])
  on Said Int, do: lists.length(said)
end`;
const JOIN = `cluster.join(cluster.Settings(find: cluster.dns("chat:7000"), secret: "a secret with many letters"))`;

test('unless taken starts an actor once, and gives its address either way', () => {
  prints(cfg(), code(ROOM, `a = spawn Room("a") as rooms("tea") unless taken
  cast Say("one") on a
  b = spawn Room("b") as rooms("tea") unless taken
  io.print(a == b, call Said on b)
  taken = 1
  unless = taken + 1
  io.print(unless)`, 'import lists\n'), 'true 1', '2');
  fails(cfg({ takenNames: 'crash' }), code(ROOM, 'spawn Room("a") as rooms("tea") unless taken', 'import lists\n'), 'syntax', /unless/);
});

test('three nodes share the names of one registry, and not those of others', () => {
  const { error, output } = run(code(ROOM, `${JOIN}
  me = cluster.node().name
  io.print("ready:", cluster.wait_for(3, 1_000))
  room = spawn Room(me) as rooms("tea") unless taken
  mine = spawn Room(me) as own("tea")
  call Say(me) on room
  call Say(me) on mine
  time.sleep(100)
  io.print(call Said on rooms("tea"), call Said on own("tea"))
  io.print(match cluster.node_of(room) do
    Some(node) -> node.name
    None -> "nowhere"
  end)
  time.sleep(100)`, 'import lists\n'), cfg());
  assert.equal(error, null, error?.message);
  for (const n of [1, 2, 3]) assert.deepEqual(output.filter((l) => l.startsWith(`node-${n} | `)).map((l) => l.slice(9)), ['ready: Ok()', '3 1', 'node-1']);
});

test('who monitors an actor hears when its node is gone, and the name is free', () => {
  const { error, output } = run(code(`${ROOM}
server Watcher() do
  on Start, do: cluster.watch(self)
  on NodeUp(node: cluster.Node), do: io.print("up", node.name)
  on NodeDown(node: cluster.Node), do: io.print("down", node.name)
end`, `${JOIN}
  _ = cluster.wait_for(3, 1_000)
  match cluster.node().name do
    "node-2" -> do
      spawn Room("x") as rooms("tea")
      time.sleep(200)
    end
    "node-1" -> do
      spawn Watcher()
      time.sleep(100)
      monitor rooms("tea")
      receive do
        Down(_, why) -> io.print(why)
      end
      again = spawn Room("y") as rooms("tea") unless taken
      io.print(call Said on again)
      time.sleep(10)
    end
    _ -> time.sleep(1_000)
  end`, 'import lists\n'), cfg());
  assert.equal(error, null, error?.message);
  // News of the actor and of its node come in any order.
  assert.deepEqual(output.slice(0, 2), ['node-1 | up node-2', 'node-1 | up node-3']);
  assert.deepEqual(output.slice(2).sort(), ['node-1 | 0', 'node-1 | down node-2', 'node-1 | its node is gone']);
});

test('what only means something on its node cannot be in a message', () => {
  const bad = (on, name) => fails(cfg(), code(`struct Work do\n  run: fn() Int\nend\nregistry rooms: Room across nodes\nserver Room() do\n  ${on}\nend`, 'spawn Room() as rooms("a")'), 'check', new RegExp(`Room is in \`rooms\`, which is \`across nodes\`, and ${name}`));
  bad('on Do(work: fn() Int) Int, do: work()', 'fn');
  bad('on Do(all: List[Work]), do: io.print("x")', 'fn');
  fails(cfg(), code(ROOM, 'cluster.join(cluster.Settings(find: cluster.fixed([]), secret: "short"))', 'import lists\n'), 'runtime', /cannot join a cluster: `secret` needs at least 16 letters/);
});

test('both are choices, and old designs do not change', () => {
  const { takenNames, nodeNames, ...old } = LIBRARY_DESIGN;
  assert.equal(normalizeConfig(old).takenNames, 'crash');
  assert.equal(DEFAULT_CONFIG.nodeNames, 'own');
  assert.ok(!applies('nodeNames', { ...LIBRARY_DESIGN, actorAddress: 'pid' }));
  assert.match(markdownSpec(cfg()), /across nodes/);
  assert.doesNotMatch(markdownSpec({ ...LIBRARY_DESIGN, nodeNames: 'own', takenNames: 'crash' }), /across nodes`|unless taken/);
});

test('every node reports what it is at while somebody listens', () => {
  const { error, output } = run(code(`${ROOM}
fn show(report: Report) do
  for kind in report.kinds do
    if kind.name == "Room" do
      io.print("#{report.node.name} has #{kind.alive}")
    end
  end
end`, `${JOIN}
  _ = cluster.wait_for(3, 1_000)
  spawn Room("tea") as rooms("tea") unless taken
  if cluster.node().name == "node-2" do
    cluster.watch_reports(show)
  end
  time.sleep(2_500)`, 'import lists\n'), cfg());
  assert.equal(error, null, error?.message);
  assert.deepEqual([...new Set(output)], ['node-2 | node-1 has 1']);
});

test('who observes is no node for others', () => {
  const { error, output } = run(code('', `cluster.join(cluster.Settings(find: cluster.dns("chat:7000"), secret: "a secret with many letters", observer: true))
  time.sleep(100)
  io.print(cluster.wait_for(2, 100) == Ok())
  time.sleep(500)`), cfg());
  assert.equal(error, null, error?.message);
  assert.deepEqual(output.map((l) => l.slice(9)), ['false', 'false', 'false']);
});
