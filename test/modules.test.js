import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTests } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { fails, preset, prints } from './helpers.js';

const terium = (over) => ({ ...LIBRARY_DESIGN, ...over });
const files = (map) => Object.entries(map).map(([path, text]) => `# file: ${path}\n${text}\n`).join('\n');
const users = {
  'src/accounts.terium': `
pub type SignUpError =
  | Taken
  | Failed(reason: String)

pub fn add(name: String) Result[Int, SignUpError], do: if name == "" do Err(Failed(reason: "no name")) else Err(Taken) end

pub struct Row do
  name: String
end

pub actor Keeper(row: Row) do
  on Get() Row, do: row
end`,
  'src/sessions.terium': `
pub type Refused =
  | Wrong
  | Failed(code: Int)

pub fn start(id: Int) Result[String, Refused], do: if id == 1 do Err(Failed(code: 7)) else Err(Wrong) end

pub struct Row do
  code: Int
end

pub actor Keeper(row: Row) do
  on Get() Row, do: row
end`,
};
const project = (main, more = {}) => files({ 'src/main.terium': `import io\nimport shop.accounts\nimport shop.sessions\n${main}`, ...users, ...more });

test('modules can have types, servers and shapes with the same name', () => {
  prints(terium(), project(`
type Job =
  | Done
  | Failed(tries: Int)

fn sign_up(name: String) String do
  match accounts.add(name) do
    Ok(_) -> "in"
    Err(Taken) -> "taken"
    Err(Failed(reason:)) -> reason
  end
end

fn log_in(id: Int) String do
  match sessions.start(id) do
    Ok(token) -> token
    Err(sessions.Failed(code:)) -> "code #{code}"
    Err(Wrong) -> "wrong"
  end
end

fn about(job: Job) String
fn about(Done), do: "done"
fn about(Failed(tries:)), do: "after #{tries}"

fn kept(by: Address[accounts.Keeper], change: fn(accounts.Row) sessions.Row) sessions.Row, do: change(call Get on by)

fn main() do
  io.print(sign_up(""), sign_up("bob"), log_in(1), log_in(2), about(Failed(tries: 3)))
  row: accounts.Row = accounts.Row(name: "ada")
  io.print(row, sessions.Failed(code: 1))
  io.print(kept(spawn accounts.Keeper(row), r -> sessions.Row(code: 5)))
end`), 'no name taken code 7 wrong after 3', 'Row { name: "ada" } Failed(1)', 'Row { code: 5 }');
});

test('a type has its module in front where its name is not enough', () => {
  const main = (type) => project(`fn show(row: ${type}) String, do: row.name\nfn main() do\n  io.print(show(accounts.Row(name: "x")))\nend`);
  prints(terium(), main('accounts.Row'), 'x');
  fails(terium(), main('Row'), 'link', /`Row` is in `accounts` and in `sessions`: say which one is meant, as in `accounts.Row`/);
  fails(terium(), main('sessions.Row'), 'check', /Row has no field `name`|expected|Row/);
  // One that is declared here comes first.
  prints(terium(), project('struct Row do\n  size: Int\nend\nfn main() do\n  io.print(Row(size: 1), accounts.Row(name: "x"))\nend'), 'Row { size: 1 } Row { name: "x" }');
});

test('a pattern never means a shape of another type', () => {
  fails(terium(), project('fn main() do\n  match sessions.start(1) do\n    Ok(_) -> io.print("ok")\n    Err(Taken) -> io.print("no")\n    Err(_) -> io.print("other")\n  end\nend'), 'check', /Taken belongs to SignUpError, not to Refused/);
  fails(terium(), project('fn main() do\n  match sessions.start(1) do\n    Ok(_) -> io.print("ok")\n    Err(Failed(reason:)) -> io.print(reason)\n    Err(_) -> io.print("other")\n  end\nend'), 'check', /belongs to|has no field `reason`/);
});

test('tests use the names of their modules as well', () => {
  const code = project('fn main() do\n  io.print("-")\nend', { 'tests/shop_test.terium': 'import assert\nimport shop.accounts\nimport shop.sessions\ntest "each keeps its own" do\n  assert.equal(accounts.add(""), Err(accounts.Failed(reason: "no name")))\n  assert.equal(sessions.start(1), Err(sessions.Failed(code: 7)))\nend' });
  const { results, error } = runTests(code, terium());
  assert.equal(error, null, error?.message);
  assert.deepEqual(results.map((r) => r.error), [null]);
});

test('traits stay the only one with their name', () => {
  const ae = preset('aether', { traits: 'impl' });
  const trait = 'pub trait Named { fn named(x: Self) -> String }';
  fails(ae, `// file: src/main.ae\nimport "./a"\nimport "./b"\nprint(1)\n// file: src/a.ae\n${trait}\n// file: src/b.ae\n${trait}`, 'link', /two modules declare `Named`/);
});
