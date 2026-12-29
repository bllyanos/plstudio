import test from 'node:test';
import assert from 'node:assert/strict';
import { fails, prints } from './helpers.js';
import { run } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { applies, normalizeConfig } from '../public/js/core/schema.js';
import { markdownSpec } from '../public/js/core/spec.js';

/** `User.age`: a field on its own, as a value that knows its type. */
const cfg = normalizeConfig({ ...LIBRARY_DESIGN, services: 'built' });
const start = `import io
import jobs
import reflection
struct User do
  name: String
  age: Option[Int]
end
struct Dog do
  name: String
end
struct Box[A] do
  item: A
end
type Form =
  | Dot
  | Round(r: Int)
alias Person = User
alias Case[A] = Box[A]
newtype Id = Int
TOP = Dog(name: "a")
AGE = User.age
fn is[A, B](_: FieldOf[A, B], _: B) List[A], do: []
`;
const main = (body) => `${start}fn main() do\n  ${body}\nend\n`;

test('a field on its own is a value that knows its type', () => {
  prints(cfg, main('io.print(is(User.name, "a") + is(Person.age, 1) + is(AGE, 2), TOP.name, is(Box.item, 1), is(Case.item, 1))'), '[] a [] []');
  prints(cfg, main('io.print(User.age.name, User.age.kind, Box.item.kind, User.name == Person.name)'), 'age Option[Int] Void true');
  prints(cfg, main('io.print(is(reflection.Field.name, "a"))'), '[]');
  prints(cfg, `import io\nimport reflection\nannotation Column(name: String)\nstruct User do\n  ## What to call them.\n  @Column("n")\n  name: String = "x"\nend\nfn main() do\n  io.print(User.name.docs, User.name.default, reflection.note(User.name, Column))\nend\n`, 'What to call them. Some("x") Some("n")');
  // From another module, with its name in front.
  prints({ ...cfg, resolution: 'search' }, '# file: src/users.terium\npub struct User do\n  name: String\nend\n# file: src/main.terium\nimport io\nimport users\nfn main() do\n  io.print(users.User.name.kind)\nend\n', 'String');
});

test('what is no field is explained', () => {
  const bad = (body, message, phase = 'check') => fails(cfg, main(body), phase, message);
  bad('io.print(User.age |> is("a"))', /expects Int, got String/);
  bad('io.print(is(User.name, "a") + is(Dog.name, "a"))', /List\[User\], got List\[Dog\]/);
  bad('io.print(User.nmae)', /^User has no field `nmae`/);
  bad('io.print(Form.r)', /^`Form` is no struct, so there is no field `Form\.r`/);
  bad('io.print(Id.r)', /^`Id` is no struct, so there is no field `Id\.r`/);
  bad('io.print(Nobody.r)', /^`Nobody` is not defined/);
  bad('io.print(jobs.Taken.id)', /^`Taken` is private to module `jobs`/, 'link');
  bad('io.print(jobs.Nobody.id)', /^module `jobs` has no `Nobody`/, 'link');
  fails(cfg, `${start}fn any[A](x: A) A do\n  io.print(A.name)\n  x\nend\nfn main() do\n  _ = any(1)\nend\n`, 'check', /^`A` can be any type, so nobody knows whether it has a field `name`/);
});

test('only a design that asks for it has them', () => {
  const { fieldValues, ...old } = cfg;
  assert.equal(normalizeConfig(old).fieldValues, 'none');
  assert.ok(run(main('io.print(User.name)'), { ...cfg, fieldValues: 'none' }).error);
  assert.ok(!applies('fieldValues', { ...cfg, services: 'none' }));
  assert.match(markdownSpec(cfg), /`User\.age` is a reference to the field, a `FieldOf\[User, Int\]`/);
  assert.doesNotMatch(markdownSpec({ ...cfg, fieldValues: 'none' }), /is a reference to the field/);
});
