// Keeps the library in PL Studio and the one of the language itself together:
//   npm run library -- compare ../tetramorium-lang   what is different, or not known here
//   npm run library -- update ../tetramorium-lang    takes the sources of the library over
//   npm run library -- run ../tetramorium-lang [names...]   its programs in the simulator, next to what they really print
import fs from 'node:fs';
import path from 'node:path';

const FILE = path.join(import.meta.dirname, '../public/js/core/library/sources.js');
const HEAD = `/**
 * The library of Tetramorium, as it stands in the language itself. It is not edited here:
 * \`npm run library -- update <folder>\` takes it over from there, and \`compare\` says what is new.
 */
export const SOURCES = {
`;

const [command, folder, ...names] = process.argv.slice(2);
if (!['compare', 'update', 'run'].includes(command) || !folder) {
  console.error('usage: npm run library -- compare|update|run <folder of the language> [names of programs...]');
  process.exit(2);
}

const own = path.join(folder, 'src/library');
/** The modules of the language, by name. */
const theirs = () => Object.fromEntries(fs.readdirSync(own).filter((f) => f.endsWith('.terium')).sort().map((f) => [f.slice(0, -'.terium'.length), fs.readFileSync(path.join(own, f), 'utf8')]));

if (command === 'update') {
  const quoted = (text) => `\`${text.replace(/[\\`]|\$\{/g, '\\$&')}\``;
  fs.writeFileSync(FILE, `${HEAD}${Object.entries(theirs()).map(([name, text]) => `  ${name}: ${quoted(text)},\n`).join('\n')}};\n`);
  console.log('written   ', FILE);
} else if (command === 'compare') {
  const { compare } = await import('./library-compare.js');
  process.exitCode = compare(theirs());
} else {
  const { runAll } = await import('./library-run.js');
  process.exitCode = runAll(folder, names);
}
