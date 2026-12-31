import fs from 'node:fs';
import path from 'node:path';
import { run, runTests } from '../public/js/core/engine.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { FILES } from '../public/js/core/library.js';
import { Bytes } from '../public/js/core/values.js';

/** Without `STEPS=…` a program may take as many as in the page. */
const STEPS = Number(process.env.STEPS) || undefined;
const cfg = { ...LIBRARY_DESIGN, services: 'built', ffi: 'library' };
const sources = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.etn')).sort();
/** A text, or bytes that are none. */
const contentOf = (data) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { return new Bytes([...data]); } };
/** All files of a project, as the simulator takes them. */
const project = (dir) => sources(dir).map((f) => `# file: ${f.replace(/^(packages\/[^/]+)\/src\//, '$1/')}\n${fs.readFileSync(path.join(dir, f), 'utf8')}`).join('\n');
const where = (code, e) => `${e.phase}${e.line ? `, line ${e.line}` : ''}: ${e.message}${e.line ? `\n      ${code.split('\n')[e.line - 1]?.trim()}` : ''}`;

/** What a program really prints, without what goes to the error output. */
const expectedOf = (folder, name) => {
  const file = path.join(folder, 'tests/expected', `${name}.txt`);
  if (!fs.existsSync(file)) return null;
  const [said, wrong = ''] = fs.readFileSync(file, 'utf8').split(/^--- errors$/m);
  return { said: said.trimEnd(), crash: /^main (?:crashed: )?(.*)$/m.exec(wrong)?.[1] ?? (wrong.trim() || null) }; // `main` can also return its error
};
/** News about crashes and what goes to the log stand between the lines here, and in the error output there. */
const plain = (output) => output.filter((l) => !/^\[.*( (crashed: |stopped\b|skipped |closed|was left open)).*\]$/.test(l) && !/^(debug|info |warn |error) /.test(l)).join('\n').trimEnd();

/** Runs every program and says where the simulator differs. Gives how many do. */
export function runAll(folder, names) {
  const wanted = (name) => !names.length || names.includes(name);
  const verbose = names.length > 0;
  let differ = 0, total = 0;
  const say = (name, code, problem) => { total++; if (problem) differ++; console.log(problem ? `differs   ${name}: ${problem}` : `the same  ${name}`); };
  const compare = (name, code) => {
    const began = Date.now();
    const { output, error, exitCode } = run(code, cfg, STEPS);
    const want = expectedOf(folder, name), got = plain(output);
    if (verbose) console.log(output.join('\n'));
    // Some of them end with a crash, and that is what they are for.
    if (error && !(want?.crash && error.message.includes(want.crash.replace(/^its /, '')))) return say(name, code, where(code, error));
    if (want === null || got === want.said) return say(name, code, null);
    const [a, b] = [got.split('\n'), want.said.split('\n')];
    const at = b.findIndex((l, i) => l !== a[i]);
    return say(name, code, `line ${at + 1} is \`${a[at === -1 ? b.length : at] ?? ''}\` and not \`${b[at] ?? ''}\`${exitCode ? ` (ends with ${exitCode})` : ''}, ${Date.now() - began} ms`);
  };
  const programs = path.join(folder, 'programs');
  // The disk of the simulator has what these programs find on the real one.
  for (const name of Object.keys(FILES)) delete FILES[name];
  // A project finds its own files too, as they can become a part of the program. There is one disk for it and its packages.
  const withFiles = (dir) => {
    for (const f of fs.readdirSync(dir, { recursive: true })) if (!f.endsWith('.etn') && fs.statSync(path.join(dir, f)).isFile()) FILES[f.replace(/^packages\/[^/]+\//, '')] = contentOf(fs.readFileSync(path.join(dir, f)));
    return project(dir);
  };
  for (const f of fs.readdirSync(path.join(programs, 'files'))) FILES[`programs/files/${f}`] = contentOf(fs.readFileSync(path.join(programs, 'files', f)));
  for (const f of fs.readdirSync(programs).sort()) {
    const full = path.join(programs, f), name = path.basename(f, '.etn');
    if (!wanted(name)) continue;
    if (f.endsWith('.etn')) compare(name, fs.readFileSync(full, 'utf8'));
    else if (fs.statSync(full).isDirectory() && sources(full).length) compare(name, withFiles(full));
  }
  const examples = path.join(folder, 'examples');
  for (const name of fs.readdirSync(examples).sort()) {
    const dir = path.join(examples, name);
    if (!wanted(name) || !fs.statSync(dir).isDirectory() || !sources(dir).length) continue;
    const code = withFiles(dir);
    const { output, error } = run(code, cfg, STEPS);
    if (verbose) console.log(output.join('\n'));
    say(`examples/${name}`, code, error && where(code, error));
    for (const t of error?.phase && error.phase !== 'runtime' ? [] : runTests(code, cfg).results) say(`examples/${name}, test "${t.name}"`, code, t.error && where(code, t.error));
  }
  console.log(`\n${total - differ} of ${total} are the same`);
  return differ ? 1 : 0;
}
