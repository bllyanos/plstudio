import { builtin } from '../builtins.js';
import { canonicalName } from '../naming.js';
import { commentPrefix, docPrefix, tokenize } from '../lexer.js';
import { parse } from '../parser.js';
import { LIBRARY_DESIGN } from './design.js';
import { ONLY_HTTP2 } from './http.js';
import { NATIVES } from './natives.js';
import { SOURCES } from './sources.js';

/**
 * The part of the library that is written in the language itself: its own sources are parsed and linked
 * like files of the program. What they declare as `extern` is in `natives.js`, or is one of the functions
 * that every design has.
 */

/** Types that the checker and the simulator know without a declaration. */
const KNOWN = new Set(['Table', 'View', 'Caller', 'Task']);
/** These have functions of the same name that know less, so they are always taken from here. */
const WHOLE = new Set(['http', 'files']);
/** The simulator starts, looks at and waits for tasks itself. */
const IN_SIMULATOR = new Set(['tasks', 'tables', 'actors']);
/** But not these parts of them. */
const WRITTEN = new Set(['tasks.retry', 'tasks.LONGEST_WAIT']);

const isUpper = (name) => typeof name === 'string' && /^\p{Lu}/u.test(name);

/** Every `##` in a text, with the line and the name of what it describes. Lines of an example that only help it to run are left out. */
export function describedIn(tokens, cfg) {
  const out = [];
  const [plain, sign] = [commentPrefix(cfg), docPrefix(cfg)];
  let text = null, last = 0;
  for (const [i, t] of tokens.entries()) {
    if (t.type === 'comment' && t.value.startsWith(sign) && tokens.slice(0, i).findLast((x) => x.type !== 'whitespace')?.line !== t.line) {
      if (text && t.line > last + 1) text = null;
      text = [...(text ?? []), t.value.slice(sign.length).replace(/^ /, '')];
      last = t.line;
    } else if (t.type !== 'whitespace' && t.type !== 'comment' && text) {
      if (t.line > last + 1) { text = null; continue; }
      // Notes and `pub` stand between the text and the name.
      let at = i;
      while (tokens[at]?.value === '@') {
        const line = tokens[at].line;
        while (tokens[at] && (tokens[at].line === line || tokens[at].type === 'whitespace' || tokens[at].type === 'comment' || tokens[at].type === 'NEWLINE')) at++;
      }
      const names = tokens.slice(at).filter((x) => x.type !== 'whitespace').slice(0, 5);
      const words = new Set(['|', 'pub', 'extern', 'on', cfg.fnKeyword, 'struct', 'type', 'actor', 'server', 'protocol', 'annotation', 'newtype', 'alias', 'supervisor', 'state']);
      out.push({ line: names[0]?.line ?? t.line, name: names.find((x) => !words.has(x.value))?.value, text: text.filter((l) => !l.startsWith(`${plain}|`)).join('\n') });
      text = null;
    }
  }
  return out;
}

/** The sources can use everything that comes with the library. */
const SOURCE_DESIGN = { ...LIBRARY_DESIGN, services: 'built' };
/** What a module of the library says: its declarations, each with the text above it. */
export function readModule(name, text) {
  const tokens = tokenize(text, SOURCE_DESIGN);
  const { body } = parse(text, SOURCE_DESIGN, tokens);
  const docs = describedIn(tokens, LIBRARY_DESIGN);
  for (const node of body) if (node.loc) node.docs = docs.find((d) => d.line === node.loc.line)?.text ?? '';
  return { name, body, docs };
}
const parsed = new Map();
export function sourceModule(name) {
  if (!parsed.has(name)) parsed.set(name, readModule(name, SOURCES[name]));
  return parsed.get(name);
}
export const sourceNames = () => Object.keys(SOURCES);

const arities = (list) => list.map((n) => { const p = n.params; return [p.findLastIndex((x) => !x.default) + 1, p.length]; });
/** Whether the simulator has a function of its own for this one, with every number of arguments. */
export function isCovered(module, name) {
  if (WHOLE.has(module) || Object.keys(NATIVES).some((key) => key.split('/')[0] === `${module}.${name}`)) return false;
  const b = builtin(canonicalName(`${module}.${name}`), LIBRARY_DESIGN);
  if (!b) return false;
  const all = sourceModule(module).body.filter((n) => (n.type === 'Fn' || n.type === 'ExternDecl') && n.name === name);
  return all.length > 0 && arities(all).every(([least, most]) => b.constant || (least >= b.min && most <= (b.max ?? Infinity)));
}

/** What `##` says above a type, its shapes and their fields. The type itself has no name there. */
function textsOf({ body, docs }, node) {
  const next = Math.min(...body.map((n) => n.loc?.line).filter((l) => l > node.loc.line));
  return [{ name: null, text: node.docs }, ...docs.filter((d) => d.line > node.loc.line && d.line < next)];
}

const linked = new Map();
/** The declarations of a module that go along with a program. They have no lines there, so a mistake is shown where the program calls them. */
function partOf(name) {
  if (!linked.has(name)) {
    const strip = (x) => (Array.isArray(x) ? x.map(strip) : !x || typeof x !== 'object' || x.k ? x : Object.fromEntries(Object.entries(x).filter(([key]) => key !== 'loc' && key !== 'docs').map(([key, v]) => [key, strip(v)])));
    const body = sourceModule(name).body.filter((n) => WRITTEN.has(`${name}.${n.name ?? n.names?.[0]}`) || n.type !== 'Import'
      && !(n.type === 'TypeDecl' && KNOWN.has(n.name))
      && !((n.type === 'Fn' || n.type === 'ExternDecl') && (isCovered(name, n.name) || IN_SIMULATOR.has(name)))
      && !(IN_SIMULATOR.has(name)));
    linked.set(name, body.map((n) => ({ ...strip(n), loc: null, inLibrary: true, ...(n.type === 'TypeDecl' && { texts: textsOf(sourceModule(name), n) }) })));
  }
  return linked.get(name);
}

/** The modules and the names of types that are mentioned in there. */
function mentioned(value, mods = new Set(), names = new Set(), found = { fields: false, pages: false }) {
  if (Array.isArray(value)) value.forEach((v) => mentioned(v, mods, names, found));
  else if (value && typeof value === 'object' && !value.k) {
    if (isUpper(value.name)) names.add(value.name);
    if (value.type === 'ImplDecl' && isUpper(value.trait)) names.add(value.trait);
    if (value.type === 'Ident' && Object.hasOwn(SOURCES, value.name)) mods.add(value.name);
    if (typeof value.module === 'string' && Object.hasOwn(SOURCES, value.module)) mods.add(value.module);
    if (value.type === 'Field' && isUpper(value.object.name)) found.fields = true;
    if (value.type === 'Html') found.pages = true;
    for (const [key, v] of Object.entries(value)) if (key !== 'loc') mentioned(v, mods, names, found);
  }
  return { mods, names, ...found };
}

let homes = null;
/** Which modules have a type, a server or a protocol with this name for everybody. */
function homesOfType(name) {
  if (!homes) {
    homes = new Map();
    for (const module of sourceNames()) for (const n of partOf(module)) if (n.vis === 'pub' && /^(Type|Server|Protocol|Trait)Decl$/.test(n.type)) homes.set(n.name, [...(homes.get(n.name) ?? []), module]);
  }
  return homes.get(name) ?? [];
}

/** The modules that these files need, each like one that `link` has read from a file. `User.age` needs the type of a field, and a page the one of pages. */
export function libraryFor(files, imported, hasFields = false) {
  const own = new Set(files.flatMap((f) => f.body).filter((n) => n.name).map((n) => n.name));
  const { names, mods, fields, pages } = mentioned(files.map((f) => f.body));
  const wanted = [...(fields && hasFields ? ['reflection'] : []), ...(pages ? ['html'] : []), ...imported(mods), ...[...names].filter((n) => !own.has(n)).flatMap(homesOfType)];
  const found = new Map();
  while (wanted.length) {
    const name = wanted.pop();
    if (found.has(name) || !Object.hasOwn(SOURCES, name)) continue;
    const body = partOf(name);
    found.set(name, { base: `library/${name}`, name, library: true, files: [{ path: `library/${name}.etn`, body }], decls: new Map(), imports: [] });
    const more = mentioned(body);
    wanted.push(...(more.pages ? ['html'] : []), ...more.mods, ...[...more.names].flatMap(homesOfType));
  }
  return [...found.values()].filter((m) => m.files[0].body.length);
}

/** Whether a module has something with this name, that everybody can use. */
export const libraryHas = (module, name) => Object.hasOwn(SOURCES, module) && sourceModule(module).body.some((n) => (n.name === name || (n.type === 'Let' && n.names.includes(name))) && n.vis === 'pub');

/** What the simulator does where the sources say `extern`. */
export function nativeFor(name, count, hasBody) {
  const own = NATIVES[`${name}/${count}`] ?? NATIVES[name];
  if (own || hasBody) return own ?? null;
  const b = builtin(canonicalName(name), LIBRARY_DESIGN) ?? null;
  return b && !b.constant && (!(count < b.min) && count <= (b.max ?? Infinity)) ? b.fn : null;
}

/** The `extern` functions of a module that a program can come to, and that the simulator does not have. */
export function missingIn({ name: module, body }) {
  if (IN_SIMULATOR.has(module)) return [];
  const isNative = (n) => Boolean(nativeFor(`${module}.${n.name}`, n.params.length, Boolean(n.body)));
  const names = called(body.filter((n) => n.type !== 'Fn' || !(isNative(n) || isCovered(module, n.name))));
  return body.filter((n) => n.type === 'ExternDecl' && n.name && !isNative(n) && !ONLY_HTTP2.has(`${module}.${n.name}`) && (n.vis === 'pub' || names.has(n.name)));
}
function called(value, names = new Set()) {
  if (Array.isArray(value)) value.forEach((v) => called(v, names));
  else if (value && typeof value === 'object') {
    if (value.type === 'Ident') names.add(value.name);
    Object.values(value).forEach((v) => called(v, names));
  }
  return names;
}
