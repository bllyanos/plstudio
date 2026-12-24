import test from 'node:test';
import assert from 'node:assert/strict';
import { configurations, fails, preset, prints } from './helpers.js';
import { markdownSpec } from '../public/js/core/spec.js';
import { sharesTables } from '../public/js/core/schema.js';

/** Tables that many actors look at: `sharedTables: module`. */
const cfg = (over = {}) => preset('aether', { concurrency: 'actors', actorAddress: 'ref', onCrash: 'stop', stdlibNames: 'modules', libraryCalls: 'function', messageCalls: 'module', errors: 'result', nullSafety: 'option', tasks: 'module', sharedTables: 'module', ...over });
const works = (code, ...lines) => prints(cfg(), code, ...lines);
const wrong = (code, message, over) => fails(cfg(over), code, 'check', message);
const NEW = 'let t: Table<String, Int> = tables.new()\n';

test('everybody sees the same table', () => {
  works(`${NEW}let v = tables.view(t)
io.print(tables.get(v, "a"), tables.length(v))
tables.put(t, "a", 1)
tables.put(t, "a", 2)
io.print(tables.get(v, "a"), tables.length(v), tables.has_key(v, "b"))
io.print(tables.add(t, "a", 3), tables.add(t, "b", 4), tables.get(t, "b"))
tables.remove(t, "a")
tables.remove(t, "x")
io.print(tables.get(v, "a"), t == v, t)`, 'None 0', 'Some(2) 1 false', '5 4 Some(4)', 'None true <Table>');
});

test('it stays when the server that writes is gone', () => {
  works(`server Rates(table: Table<String, Int>) {
  call Save(code: String, rate: Int) -> Int {
    tables.put(table, code, rate)
    tables.length(table)
  }
  cast Break() { panic("on purpose") }
}
${NEW}let s = spawn Rates(t)
io.print(s !? Save("USD", 7))
s ! Break()
time.sleep(5)
io.print(tables.get(t, "USD"))`, '1', '[Rates crashed: on purpose. Stopped]', 'Some(7)');
});

test('who looks cannot write, and what is in there has one type', () => {
  wrong(`${NEW}tables.put(tables.view(t), "a", 1)`, /Table.*View/);
  wrong(`${NEW}tables.put(t, 1, 1)`, /String/);
  wrong(`${NEW}tables.put(t, "a", "b")`, /Int/);
  wrong(`${NEW}let n: Int = tables.get(t, "a")`, /Option/);
  wrong('let t: Table<Int, String> = tables.new()\nio.print(tables.add(t, 1, "a"))', /calculated/);
  works(`fn look(v: View<String, Int>) -> Option<Int> { tables.get(v, "a") }\n${NEW}io.print(look(t))`, 'None');
  works('struct Table { n: Int }\nlet t = Table { n: 3 }\nio.print(t.n)', '3');
  fails(cfg({ typing: 'dynamic' }), 'let t = tables.new()\ntables.put(tables.view(t), "a", 1)', 'runtime', /only be read/);
  wrong('let t = tables.new()', /tables/, { sharedTables: 'none' });
});

test('every language that has them describes them', () => {
  let seen = 0;
  for (const base of configurations(400, 13)) {
    const c = { ...base, concurrency: 'actors', actorForm: 'server', stdlibNames: 'modules', sharedTables: 'module' };
    if (!sharesTables(c)) continue;
    seen++;
    if (seen % 40 === 0) assert.match(markdownSpec(c), /tables.get/);
  }
  assert.ok(seen > 100, String(seen));
});
