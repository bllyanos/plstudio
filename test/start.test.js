import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, prints } from './helpers.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { DEFAULT_CONFIG, applies, normalizeConfig } from '../public/js/core/schema.js';
import { markdownSpec } from '../public/js/core/spec.js';

/** `on Start`: what a server does before its first message. */
const cfg = (over = {}) => ({ ...LIBRARY_DESIGN, ...over });
const code = (body, main = 'spawn A()') => `import actors\nimport io\nimport time\n${body}\nfn main() do\n  ${main}\nend\n`;

test('on Start runs once, before the first message', () => {
  prints(cfg(), code(`server A(name: String) do
  state count: Int = 10
  on Start do
    io.print(name, "starts at", count)
    cast Soon on self after 1
    next with (count: count + 1)
  end
  on Soon, do: io.print("soon")
  on Count Int, do: count
end
server Slow() do
  state steps: List[String] = []
  on Start do
    time.sleep(20)
    next with (steps: ["start"])
  end
  on Step(what: String), do: next with (steps: steps + [what])
  on Steps List[String], do: steps
end
server Short() do
  on Start, do: stop
end`, `a = spawn A("ada")
  io.print(call Count on a)
  time.sleep(5)
  slow = spawn Slow()
  cast Step("early") on slow
  io.print(call Steps on slow)
  short = spawn Short()
  monitor short
  receive do
    Down(_, why) -> io.print("short:", why)
  end`), 'ada starts at 10', '11', 'soon', '["start", "early"]', 'short: normal');
});

test('on Start runs again after a restart, and a crash in it is one of the server', () => {
  prints(cfg(), code(`registry workers: Worker
server Worker() do
  state count: Int = 0
  on Start do
    io.print("starts")
    next with (count: count + 1)
  end
  on Count Int, do: count
  on Break, do: panic("broken")
end
supervisor Team do
  restart one
  child Worker() as workers("w")
end
server Broken() do
  on Start, do: panic("no luck")
end
supervisor Unlucky do
  restart one
  limit 2 per 60_000
  child Broken()
end`, `spawn Team()
  io.print(call Count on workers("w"))
  cast Break on workers("w")
  time.sleep(5)
  io.print(call Count on workers("w"))
  spawn Unlucky()
  time.sleep(5)`),
  'starts', '1', '[Worker crashed: broken. Team restarted it]', 'starts', '1',
  '[Broken crashed: no luck. Unlucky restarted it]', '[Broken crashed: no luck. Unlucky restarted it]', '[Broken crashed: no luck. Unlucky gives up]', '[Unlucky crashed: its actors ended more than 2 times in 5000 ms. Stopped]'.replace('5000', '60000'));
});

test('nobody can send Start, and it is no message', () => {
  const bad = (body, message, main) => fails(cfg(), code(body, main), 'check', message);
  bad('server A do\n on Start(n: Int), do: io.print(n)\nend', /^`on Start` takes nothing and replies nothing/);
  bad('server A do\n on Start Int, do: 1\nend', /^`on Start` takes nothing and replies nothing/);
  bad('server A do\n on Start from who, do: actors.reply(who)\nend', /^nobody waits for a reply to Start/);
  bad('server A do\n on Start, do: stop\n on B, do: stop\nend', /^nobody sends Start: `on Start` of A runs by itself when it starts\. It accepts B/, 'a = spawn A()\n cast Start on a');
  bad('server A do\n on B, do: stop\nend', /^A does not accept Start\. It accepts B/, 'a = spawn A()\n cast Start on a');
  bad('server A do\n on B, do: stop\nend\nprotocol P do\n on Start\nend', /^Start runs by itself when a server starts/);
});

test('without the option, Start is a message like any other', () => {
  prints(cfg({ startHandler: 'none' }), code('server A do\n on Start(n: Int) Int, do: n + 1\nend', 'io.print(call Start(1) on (spawn A()))'), '2');
  const { startHandler, ...old } = LIBRARY_DESIGN;
  assert.equal(normalizeConfig(old).startHandler, 'none');
  assert.equal(DEFAULT_CONFIG.startHandler, 'none');
  assert.ok(!applies('startHandler', { ...LIBRARY_DESIGN, handlers: 'split' }));
  assert.match(markdownSpec(cfg()), /`on Start` of a server is no message/);
  assert.doesNotMatch(markdownSpec(cfg({ startHandler: 'none' })), /on Start/);
});
