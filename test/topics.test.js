import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';

/** Topics: whoever listens hears what others publish. */
const cfg = { ...LIBRARY_DESIGN, services: 'built' };
const code = (main, more = '') => `import cluster
import io
import lists
import tables
import time
import topics

struct Order do
  id: Int
  is_paid: Bool = false
end

ORDERS: Topic[Order] = topics.topic("orders")
WIDE: Topic[Int] = topics.across_nodes("wide")

server Page(name: String) do
  state watch: Address[Watch] = follow(self)
  on Changed(order: Order), do: io.print(name, order.id, order.is_paid)
  on Name String, do: name
  on Close(), do: stop
  on Deaf(), do: cast Close on watch
end

fn follow(page: Address[Page]) Address[Watch] do
  topics.watch(ORDERS, order -> page |> cast Changed(order))
end
${more}
fn main() do
  ${main}
end
`;

test('everybody who listens hears it in order, until they end or close', () => {
  prints(cfg, code(`topics.publish(ORDERS, Order(id: 0))
  a = spawn Page("a")
  b = spawn Page("b")
  io.print(call Name on a, call Name on b)
  topics.publish(ORDERS, Order(id: 1))
  time.sleep(10)
  topics.publish(ORDERS, Order(id: 2, is_paid: true))
  time.sleep(10)
  cast Close on a
  time.sleep(10)
  topics.publish(ORDERS, Order(id: 3))
  time.sleep(10)
  cast Deaf on b
  time.sleep(10)
  topics.publish(ORDERS, Order(id: 4))
  time.sleep(10)
  io.print("over")`), 'a b', 'a 1 false', 'b 1 false', 'a 2 true', 'b 2 true', 'b 3 false', 'over');
});

test('one that hangs keeps nobody waiting, and loses the oldest', () => {
  prints(cfg, code(`heard: Table[Int, Bool] = tables.new()
  topics.watch(WIDE, n -> do
    if n == 1 do
      time.sleep(100)
    end
    tables.put(heard, n, true)
  end)
  topics.publish(WIDE, 1)
  time.sleep(10)
  for n in 2..1500 do
    topics.publish(WIDE, n)
  end
  time.sleep(200)
  io.print(tables.length(heard), tables.has_key(heard, 500), tables.has_key(heard, 501), tables.has_key(heard, 1500))`), '1001 false true true');
});

test('a topic of all nodes reaches them, and another one does not', () => {
  const { error, output } = run(code(`cluster.join(cluster.Settings(find: cluster.dns("chat:7000"), secret: "a secret with many letters"))
  _ = cluster.wait_for(3, 1_000)
  me = cluster.node().name
  page = spawn Page(me)
  topics.watch(WIDE, n -> io.print("wide", n))
  io.print(call Name on page)
  time.sleep(100)
  if me == "node-2" do
    topics.publish(WIDE, 7)
    topics.publish(ORDERS, Order(id: 7))
  end
  time.sleep(100)`), cfg);
  assert.equal(error, null, error?.message);
  assert.deepEqual(output.filter((l) => l.includes('wide')).sort(), ['node-1 | wide 7', 'node-2 | wide 7', 'node-3 | wide 7']);
  assert.deepEqual(output.filter((l) => l.includes('false')), ['node-2 | node-2 7 false']);
});

test('what only means something where it is cannot be in a topic', () => {
  fails(cfg, code('io.print(WORK.name)', '\nstruct Work do\n  run: fn() Int\nend\n\nWORK: Topic[List[Work]] = topics.topic("work")\n'), 'check', /cannot be in a topic, as it only means something where it is/);
  fails(cfg, code('topics.publish(WIDE, "a")'), 'check', /Int/);
});
