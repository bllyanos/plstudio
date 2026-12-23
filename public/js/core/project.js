import { asText, build, finishProgram, importing } from './nodes.js';
import { helpers } from './programs.js';
import { functionVisibility } from './naming.js';
import { commentPrefix } from './lexer.js';
import { printProgram } from './printer.js';
import { fileMarker } from './modules.js';
import { PROJECT, packageRef, solve } from './packages.js';

/** A sample in several files that uses two packages, laid out the way the design asks. */

const { N, T, id, num, str, call, print, param, fn, text } = build;
const Int = T('Int'), Str = T('String');

/** How a file in src/ refers to a module next to it. */
export const localRef = (cfg, module) => ({ relative: `./${module}`, root: `${PROJECT}.${module}`, search: module })[cfg.resolution];

function projectFiles(cfg) {
  const h = helpers(cfg);
  const folders = cfg.moduleUnit === 'directory';
  const file = (path, body) => ({ path: `${path}.${cfg.ext}`, body: [cfg.moduleUnit === 'declared' && N('Module', { name: path.split('/').at(-1) }), ...body].filter(Boolean) });
  const fromPackage = (by, name, ...names) => importing(cfg, packageRef(cfg, by, name), name, ...names);

  const users = importing(cfg, localRef(cfg, 'users'), 'users', 'nameOf');
  const greetings = fromPackage(PROJECT, 'greetings', 'greet');
  const shouting = fromPackage(PROJECT, 'shouting', 'exclaim');
  const inner = fromPackage('greetings', 'shouting', 'exclaim');

  const expectStranger = (nameOf) => [call('assertEqual', nameOf(num(3)), str('stranger'))];
  const direct = (...args) => call('nameOf', ...args);
  const check = (nameOf) => (cfg.testing === 'blocks' ? N('Test', { name: 'unknown ids are strangers', body: expectStranger(nameOf) }) : fn('testUnknownId', [], null, expectStranger(nameOf), { vis: 'plain' }));
  const usersAt = folders ? 'src/users/users' : 'src/users';
  const files = [
    file('src/main', [
      users.node, greetings.node, shouting.node,
      ...h.entry([
        ...[1, 2, 3].map((n) => print(greetings.use('greet', users.use('nameOf', num(n))))),
        print(shouting.use('exclaim', str('Done'))),
      ]),
    ]),
    file(usersAt, [
      fn('nameOf', [param('id', Int)], Str, [h.branch(id('id'), [[1, str('Ada')], [2, str('Linus')]], [call('fallback')])], { vis: 'pub' }),
      fn('fallback', [], Str, [str('stranger')]),
      cfg.testing !== 'none' && cfg.testPlace === 'beside' && check(direct),
    ]),
  ];
  if (cfg.testing !== 'none' && cfg.testPlace !== 'beside') {
    const apart = cfg.testPlace === 'folder';
    // In a folder module the test file next to it belongs to the module and needs no import.
    const inside = folders && !apart;
    const from = apart && cfg.resolution === 'relative' ? importing(cfg, '../src/users', 'users', 'nameOf') : users;
    files.push(file(apart ? 'tests/users_test' : `${usersAt}_test`, [!inside && from.node, check(inside ? direct : (...a) => from.use('nameOf', ...a))]));
  }
  const sources = {
    greetings: [inner.node, fn('greet', [param('name', Str)], Str, [inner.use('exclaim', text('Hello, ', asText(id('name'))))], { vis: 'pub' })],
    shouting: [fn('exclaim', [param('line', Str)], Str, [text(asText(id('line')), '!')], { vis: 'pub' })],
  };
  for (const p of solve(cfg).packages) files.push(file(`${p.dir}/${p.name}`, sources[p.name]));
  return files;
}

/** All files in one text, each under a comment that names it. */
export function projectSource(cfg) {
  const files = projectFiles(cfg).map((f) => ({ path: f.path, program: finishProgram(f.body, cfg) }));
  const vis = functionVisibility({ body: files.flatMap((f) => f.program.body) });
  return files.map((f) => `${commentPrefix(cfg)} ${fileMarker(f.path)}\n${printProgram(f.program, cfg, vis)}`).join('\n');
}
