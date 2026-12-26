// What is different between the library of the language and what PL Studio has of it.
import { SOURCES } from '../public/js/core/library/sources.js';
import { missingIn, readModule } from '../public/js/core/library/index.js';
import { LIBRARY_DESIGN } from '../public/js/core/library/design.js';
import { signatureOf } from '../public/js/core/library/reference.js';
import { isKnown } from '../public/js/core/library/store.js';

const arity = (n) => (n.params ? `/${n.params.length}` : '');
/** Every declaration of a module by its name, with how it is used and what the text above it says. */
const declared = (module) => new Map(module.body.filter((n) => n.name && n.type !== 'Import').map((n) => [`${n.name}${n.type === 'Fn' || n.type === 'ExternDecl' ? arity(n) : ''}`, { node: n, signature: signatureOf(n, LIBRARY_DESIGN), docs: [n.docs, ...module.docs.filter((d) => d.line > n.loc?.line && d.line < nextLine(module, n)).map((d) => d.text)].join('\n') }]));
const nextLine = (module, n) => Math.min(Infinity, ...module.body.map((x) => x.loc?.line).filter((l) => l > n.loc?.line));

/** The statements in a module, with the constants in them filled in. */
function statements(text) {
  const constants = Object.fromEntries([...text.matchAll(/^([A-Z_]+) = (?:"(.*)"|([\d_]+))$/gm)].map(([, name, words, number]) => [name, words ?? number.replaceAll('_', '')]));
  return [...text.matchAll(/\b(?:Run|First|Query)\(\s*("""[\s\S]*?"""|"(?:[^"\\]|\\.)*")/g)].map(([, s]) => s.replace(/^"+|"+$/g, '').replace(/#\{([A-Z_]+)\}/g, (_, name) => constants[name] ?? _).replace(/\s+/g, ' ').trim());
}

/** Says all of it, and gives 1 if there is anything. */
export function compare(theirs) {
  let count = 0;
  const say = (what, name, more = '') => { count++; console.log(`${what.padEnd(12)}${name}${more && `\n            ${more.replaceAll('\n', '\n            ')}`}`); };
  for (const name of Object.keys(SOURCES)) if (!theirs[name]) say('gone', name);
  for (const [name, text] of Object.entries(theirs)) {
    let module;
    try { module = readModule(name, text); } catch (e) { say('unreadable', name, `line ${e.line}: ${e.message}`); continue; }
    if (!SOURCES[name]) say('new', name);
    else if (SOURCES[name] !== text) {
      const [ours, now] = [declared(readModule(name, SOURCES[name])), declared(module)];
      const before = count;
      let inside = 0;
      for (const key of ours.keys()) if (!now.has(key)) if (ours.get(key).node.vis === 'pub') say('gone', `${name}.${key}`); else inside++;
      for (const [key, d] of now) {
        const old = ours.get(key);
        if (d.node.vis !== 'pub') { if (old?.signature !== d.signature) inside++; } else if (!old) say('new', `${name}.${key}`, d.signature);
        else if (old.signature !== d.signature) say('changed', `${name}.${key}`, `${old.signature}\n${d.signature}`);
        else if (old.docs !== d.docs) say('described', `${name}.${key}`, 'the text above it is another one');
      }
      if (inside || count === before) say('inside', name, inside ? `${inside} declarations that only the module itself uses` : 'only how it works');
    }
    // What the simulator would have to do itself.
    for (const n of missingIn(module)) say('not run', `${name}.${n.name}${arity(n)}`, 'the simulator has no function for this `extern`');
    if (name === 'kv' || name === 'jobs') for (const sql of statements(text)) if (!isKnown(sql)) say('not run', name, `the simulator does not know this statement: ${sql}`);
  }
  console.log(count ? `\n${count} differences. \`update\` takes the sources over, and what is not run belongs into public/js/core/library/` : 'Everything is the same, and the simulator runs all of it.');
  return count ? 1 : 0;
}
