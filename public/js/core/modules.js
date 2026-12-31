import { mapPattern, patternNames, versionsOf } from './patterns.js';
import { canonicalName, convertName, isPublic } from './naming.js';
import { shapesOf } from './shapes.js';
import { PLError } from './errors.js';
import { declarationsOf } from './c.js';
import { builtin, homesOf, libraryModules, packageOf } from './builtins.js';
import { PACKAGES } from './library.js';
import { callsRegistries, commentPrefix, listsTypes, tokenize } from './lexer.js';
import { holdsType } from './ast.js';
import { checksMessages, hasFieldValues, hasServices, hasTraits, importsLibrary } from './schema.js';
import { libraryFor, libraryHas, sourceModule } from './library/index.js';
import { LIBRARY_DESIGN } from './library/design.js';
import { LIBRARY_NOTES } from './formats.js';
import { PROJECT, PUBLISHED, REQUIRES, manifestFile, solve } from './packages.js';

/**
 * Turns several files into one program. Imports are resolved to files by the
 * configured rules, private names stay private, and each module's names are
 * kept apart, so the checker and interpreter never need to know about files.
 */

const dirOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const stemOf = (path) => path.replace(/\.[^./]+$/, '');
const lastPart = (path) => path.slice(path.lastIndexOf('/') + 1);
/** Files that only hold tests are never part of the program. */
const isTestFile = (path, cfg) => (cfg.testing === 'none' ? false : cfg.testPlace === 'folder' ? /^tests\//.test(path) : cfg.testPlace === 'file' && /_test$/.test(stemOf(path)));
/** Where the tests of a file go, in the words of an error message. */
const testFileFor = (path, cfg) => (cfg.testPlace === 'folder' ? `tests/${lastPart(stemOf(path))}_test.${cfg.ext}` : `${stemOf(path)}_test.${cfg.ext}`);
const fail = (message, loc) => { throw new PLError(message, loc, 'link'); };

function join(dir, relative) {
  const out = dir.split('/').filter(Boolean);
  for (const part of relative.split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

export const fileMarker = (path) => `file: ${path}`;
const MARKER = /^\s*file:\s*(\S+)\s*$/;
export const markedPath = (comment, cfg) => MARKER.exec(comment.slice(commentPrefix(cfg).length))?.[1] ?? null;

/** Cuts a token stream at its `file:` comments. Source without any is a single unnamed file. */
export function splitFiles(tokens, cfg) {
  const files = [];
  for (const t of tokens) {
    const path = t.type === 'comment' && t.col === 1 ? markedPath(t.value, cfg) : null;
    if (path) files.push({ path, marked: true, line: t.line, tokens: [] });
    else if (files.length) files.at(-1).tokens.push(t);
    else if (t.type !== 'whitespace') files.push({ path: `main.${cfg.ext}`, marked: false, line: 1, tokens: [t] });
  }
  return files.length ? files : [{ path: `main.${cfg.ext}`, marked: false, line: 1, tokens: [] }];
}

/** The same, as text. */
export const filesOf = (code, cfg) => splitFiles(tokenize(code, cfg), cfg).map((f) => ({ path: f.path, line: f.line, text: f.tokens.map((t) => t.value).join('').trim() }));

// ---- resolution -----------------------------------------------------------
/** The package a file belongs to. The project itself lives in src. */
function ownerOf(path) {
  const m = /^(.*(?:^|\/)(?:packages|vendor|\.pkg)\/([^/@]+)(?:@[^/]*)?)\//.exec(path);
  return m ? { dir: m[1], name: m[2] } : { dir: 'src', name: PROJECT };
}

const splitRef = (ref) => { const [, path, version = null] = /^(.+?)(?:@([^@]*))?$/.exec(ref) ?? [null, ref]; return { path, version, name: lastPart(path) }; };

/** Without a manifest, the imports themselves say which versions are needed. */
function requirements(files, cfg) {
  if (cfg.manifest !== 'none') return REQUIRES;
  const out = {};
  for (const f of files) {
    for (const node of f.body) {
      const { name, version } = node.type === 'Import' ? splitRef(node.ref) : {};
      if (version) (out[ownerOf(f.path).name] ??= {})[name] = version;
    }
  }
  return out;
}

/** Every place an import may refer to, in the order they are tried. */
function candidates({ ref, loc }, from, cfg, solution) {
  const { path, version, name } = splitRef(ref);
  const owner = ownerOf(from);
  if (/^\.\.?\//.test(ref)) {
    const target = join(dirOf(from), ref);
    if (cfg.resolution === 'relative') return [target];
    const inside = target.replace(`${owner.dir}/`, '').replaceAll('/', '.');
    fail(`\`${ref}\` is a relative path, but imports in ${cfg.name} ${cfg.resolution === 'root' ? 'start at the project root' : 'use the search path'}: write \`${cfg.resolution === 'root' ? `${owner.name}.` : ''}${inside}\``, loc);
  }
  const dotted = path.replaceAll('.', '/');
  if (cfg.resolution === 'root' && path.startsWith(`${owner.name}.`)) return [dotted.replace(owner.name, owner.dir)];
  // A project can have a name of its own here. No package has a dot in its name.
  if (cfg.resolution === 'root' && owner.name === PROJECT && /^\w+(\.\w+)+$/.test(path)) return [dotted.replace(/^[^/]+/, owner.dir)];
  const local = cfg.resolution === 'search' && !path.includes('/') ? (owner.name === PROJECT ? [`src/${dotted}`, `lib/${dotted}`] : [`${owner.dir}/${dotted}`]) : [];

  if (cfg.manifest === 'none') {
    if (!version) { if (local.length) return local; fail(`\`${ref}\` needs a version, like \`${ref}@${PUBLISHED[name]?.[0] ?? '1.0.0'}\`: ${cfg.name} has no file that lists them`, loc); }
    if (PUBLISHED[name] && !PUBLISHED[name].includes(version)) fail(`\`${name}\` has no version ${version}. Published: ${PUBLISHED[name].join(', ')}`, loc);
  } else if (version) fail(`versions belong in ${manifestFile(cfg).path}, not in the import: write \`${path}\``, loc);
  const dir = solution.dirOf(owner.name, name);
  return [...local, cfg.moduleUnit === 'directory' ? dir : `${dir}/${name}`];
}

/** The names of all shapes that a module declares. */
const shapesIn = (mod) => new Set(mod.files.flatMap((f) => f.body).filter((n) => n.type === 'TypeDecl').flatMap((n) => [...(n.variants ?? []), ...(n.kind === 'adt' ? [] : [n])].map((v) => v.name)));
/** Whether it is a shape of a type that others can use. */
const isShapeOf = (mod, name) => mod.files.some((f) => f.body.some((n) => n.type === 'TypeDecl' && n.vis === 'pub' && n.variants?.some((v) => v.name === name)));
const isUpper = (name) => /^\p{Lu}/u.test(name ?? '');

/** Notes what a file declares, and whether others see it. */
function declareAll(mod, file, cfg) {
  for (const node of file.body) {
    for (const name of node.type === 'Let' ? node.names : /^Fn$|^(Type|Alias|Trait|Actor|Server|Supervisor|Protocol|Extern|Annotation)Decl$/.test(node.type) ? [node.name] : []) {
      mod.decls.set(name, { public: !node.c && isPublic(name, node.vis, cfg), type: node.type, ...(node.type === 'TraitDecl' && { lists: node.methods.map((m) => m.name) }) });
    }
  }
}

/**
 * @returns {{body: object[], library: object[], all: object[], tests: object[], trace: object[], solution: object, modules: number}}
 * `body` is what a run executes, `library` what a test can call, `all` what gets checked.
 */
export function link(sources, cfg) {
  const files = sources.map((f) => ({ ...f, body: f.body.flatMap((n) => (n.type === 'CLibraryDecl' ? declarationsOf(n, cfg) : [n])) }));
  const wholeDirs = cfg.moduleUnit === 'directory';
  const shown = (base) => (wholeDirs ? `${base}/` : `${base}.${cfg.ext}`);
  const baseOf = (f) => (wholeDirs ? dirOf(f.path) : stemOf(f.path));
  const solution = solve(cfg, requirements(files, cfg));
  const modules = new Map();
  const trace = [];
  const order = [];

  function checkHeader(file, expected) {
    const node = file.body.find((n) => n.type === 'Module');
    if (cfg.moduleUnit !== 'declared' || !file.marked) return;
    if (!node) fail(`${file.path} must start with \`module ${expected}\``, { line: file.line, col: 1 });
    if (node.name !== expected) fail(`this file declares module \`${node.name}\`, but its name is ${lastPart(file.path)}`, node.loc);
  }

  function load(base, path = [], loc = null) {
    if (modules.has(base)) {
      const at = path.indexOf(base);
      if (at !== -1 && cfg.cycles === 'forbid') fail(`import cycle: ${[...path.slice(at), base].map((b) => splitRef(b).name).join(' -> ')}. Modules in ${cfg.name} cannot import each other`, loc);
      return modules.get(base);
    }
    const own = files.filter((f) => baseOf(f) === base);
    const mod = { base, name: splitRef(base).name, files: own, decls: new Map(), imports: [] };
    modules.set(base, mod);
    for (const file of own) {
      checkHeader(file, lastPart(stemOf(file.path)));
      declareAll(mod, file, cfg);
      for (const node of file.body) {
        if (node.type !== 'Import') continue;
        const native = nativePackage(node.ref, cfg);
        if (!native && libraryModules(cfg).some((m) => m.module === node.ref)) {
          if (importsLibrary(cfg)) { mod.imports.push({ node, file, library: node.ref }); continue; }
          fail(`\`${node.ref}\` is always there and needs no import`, node.loc);
        }
        if (native) { mod.imports.push({ node, file, native }); continue; }
        const looked = candidates(node, file.path, cfg, solution);
        const hit = looked.findIndex((c) => files.some((f) => baseOf(f) === c));
        trace.push({ from: file.path, line: node.loc.line, ref: node.ref, looked: looked.slice(0, hit === -1 ? undefined : hit + 1).map((c, i) => ({ path: shown(c), found: i === hit })) });
        if (hit === -1) fail(`cannot find \`${node.ref}\`. Looked for ${looked.map(shown).join(', then ')}`, node.loc);
        mod.imports.push({ node, file, target: load(looked[hit], [...path, base], node.loc) });
      }
    }
    order.push(mod);
    return mod;
  }

  const entry = files.find((f) => lastPart(stemOf(f.path)) === 'main') ?? files[0];
  const main = load(baseOf(entry));
  const reachable = new Set(modules.keys());
  for (const f of files) if (isTestFile(f.path, cfg)) load(baseOf(f));

  // The parts of the library that stand in the language itself come before everything that uses them.
  const provided = hasServices(cfg) ? libraryFor([...modules.values()].flatMap((m) => m.files), (mentioned) => (importsLibrary(cfg) ? [...modules.values()].flatMap((m) => m.imports.flatMap((i) => i.library ?? [])) : [...mentioned]), hasFieldValues(cfg)) : [];
  for (const mod of provided) for (const file of mod.files) declareAll(mod, file, LIBRARY_DESIGN);
  order.unshift(...provided);

  /** A function or a constant with the name of a registry, which is called like a function everywhere in its package. */
  const clashOf = (mod, name) => {
    if (!callsRegistries(cfg)) return null;
    for (const m of order) for (const file of m.library || ownerOf(m.base).dir !== ownerOf(mod.base).dir ? [] : m.files) {
      const node = file.body.find((n) => (n.type === 'Fn' && n.name === name) || (n.type === 'Let' && n.names.includes(name)));
      if (node) return `${node.type === 'Fn' ? 'a function' : 'a constant'} in ${file.path}:${node.loc.line - (file.marked ? file.line : 0)}`;
    }
    return null;
  };

  // Names stay as written unless two modules use the same one. The entry module goes first, and the library last.
  const taken = new Set();
  for (const mod of [main, ...order.filter((m) => m !== main && !m.library), ...provided]) {
    mod.unique = new Map();
    for (const [name, decl] of mod.decls) {
      // What is no type is always called by its module there.
      if (mod.library && !/^(Type|Server|Protocol|Trait)Decl$/.test(decl.type)) { mod.unique.set(name, `${mod.name}.${name}`); continue; }
      // These are known everywhere by the name they have, without a module.
      if (!mod.library && (decl.type === 'TraitDecl' || decl.type === 'RegistryDecl') && taken.has(name)) fail(`two modules declare \`${name}\``, null);
      let unique = name;
      for (let n = 1; taken.has(unique); n++) unique = `${mod.name}${n > 1 ? n : ''}.${name}`;
      taken.add(unique);
      mod.unique.set(name, unique);
    }
    // Shapes are names like any other. One without fields can be a type that stands on its own.
    mod.types = new Map([...mod.unique].filter(([name]) => mod.decls.get(name).type.endsWith('Decl')));
    for (const node of mod.files.flatMap((f) => f.body)) {
      if (node.type !== 'TypeDecl' || node.kind !== 'adt') continue;
      for (const v of node.variants) {
        if (mod.types.has(v.name)) continue;
        const isType = !mod.library && listsTypes(cfg) && node.variants.length > 1 && !v.fields.length && order.some((m) => m.decls.get(v.name)?.type === 'TypeDecl');
        if (isType) continue;
        let unique = v.name;
        for (let n = 1; taken.has(unique); n++) unique = `${mod.name}${n > 1 ? n : ''}.${v.name}`;
        taken.add(unique);
        mod.types.set(v.name, unique);
      }
    }
  }

  const all = [], body = [], library = [], tests = [];
  for (const mod of order) {
    for (const file of mod.files) {
      const rewrite = rewriter(mod, file, order, cfg);
      for (const node of file.body) {
        if (node.type === 'Import' || node.type === 'Module') continue;
        if (node.type === 'Test') {
          if (cfg.testPlace !== 'beside' && !isTestFile(file.path, cfg)) fail(`tests in ${cfg.name} have files of their own: this one goes into ${testFileFor(file.path, cfg)}`, node.loc);
          tests.push({ name: node.name, body: rewrite.body(node.body), loc: node.loc });
          continue;
        }
        const declares = /^(Fn|Let)$|Decl$/.test(node.type);
        if (!declares && cfg.entryPoint === 'main') fail('only declarations and constants stand outside functions. Statements go in `main`', node.loc);
        if (!declares && file !== entry) fail('only the file that is started runs statements. This one is imported', node.loc);
        const clash = node.type === 'RegistryDecl' && !mod.library && clashOf(mod, node.name);
        const linked = clash ? { ...rewrite.top(node), clash } : rewrite.top(node);
        if (mod.library) { for (const list of [all, body, library]) list.push(linked); continue; }
        all.push(linked);
        if (reachable.has(mod.base) && !isTestFile(file.path, cfg)) body.push(linked);
        if (file !== entry || /^(Fn|Let)$|Decl$/.test(node.type)) library.push(linked);
        if (cfg.testing === 'functions' && (cfg.testPlace === 'beside' || isTestFile(file.path, cfg)) && node.type === 'Fn' && !node.params.length && /^_?[tT]est(?!\p{Ll})/u.test(node.name)) {
          tests.push({ name: node.name, body: [{ type: 'Call', callee: { type: 'Ident', name: linked.name, loc: node.loc }, args: [], loc: node.loc }], loc: node.loc });
        }
      }
    }
  }
  const { adapt } = shapesOf(all, cfg);
  const done = new Map(all.map((node) => [node, adapt(node)]));
  const adapted = (list) => list.map((node) => done.get(node));
  return { body: adapted(body), library: adapted(library), all: adapted(all), tests: adapt(tests), trace, solution, modules: modules.size, provided: provided.map((m) => m.name) };
}

/** Files and network come as packages where the standard library is small. */
function nativePackage(ref, cfg) {
  const { name, path } = splitRef(ref);
  return cfg.stdlib === 'small' && Object.hasOwn(PACKAGES, name) && !/^\.\.?\//.test(path) ? name : null;
}

// ---- names ----------------------------------------------------------------
const LEAVE = new Set(['loc', 'ann', 'ret', 'params', 'fields', 'variants', 'pattern', 'type', 'name', 'names']);

/** Rewrites one file's trees so that every name says which module it comes from. */
function rewriter(mod, file, order, cfg) {
  const names = new Map(); // what a bare name means here
  const isHere = (module) => !importsLibrary(cfg) || mod.library || mod.imports.some((i) => i.file === file && i.library === module);
  /** Every module of the library that a file uses has to be imported there. */
  const needs = (module, loc) => { if (!isHere(module)) fail(`\`${module}\` is not imported here: add \`import ${module}\``, loc); };
  const spaces = new Map(libraryModules(cfg).filter(({ module }) => isHere(module)).map(({ module }) => [module, { library: module, source: order.find((m) => m.library && m.name === module) }])); // module names usable as `users.nameOf`
  const traits = hasTraits(cfg);
  /** The module of a trait that can be used here. Like a type, it goes by its own name. */
  const traitHome = (name, loc) => {
    const has = (m) => m?.decls.get(name)?.type === 'TraitDecl';
    if (has(mod)) return mod;
    const home = order.find((m) => has(m) && !m.library) ?? order.find(has);
    if (!home) return null;
    if (!home.decls.get(name).public) fail(`\`${name}\` is private to module \`${home.name}\``, loc);
    if (!mod.library && !mod.imports.some((i) => i.file === file && (i.target === home || (home.library && i.library === home.name)) && (!i.node.names || i.node.names.includes(name)))) fail(`\`${name}\` belongs to module \`${home.name}\` and is not imported here`, loc);
    return home;
  };
  /** Which annotation is meant, and whether it can be used here. */
  const annotation = ({ module, name, loc }) => {
    const isOne = (m) => m.decls.get(name)?.type === 'AnnotationDecl';
    if (!module) {
      if (isOne(mod) || order.some((m) => isOne(m) && m.unique.get(name) === names.get(name))) return names.get(name);
      const home = LIBRARY_NOTES[`json.${name}`] && libraryModules(cfg).some((m) => m.module === 'json') ? 'json' : order.find((m) => isOne(m) && m.decls.get(name).public)?.name;
      return fail(`there is no annotation called \`${name}\` here${home ? `: write \`@${home}.${name}\`` : ''}`, loc);
    }
    if (!spaces.has(module) && libraryModules(cfg).some((m) => m.module === module)) needs(module, loc);
    const target = spaces.get(module);
    if (!target) fail(`there is no module \`${module}\` here, so \`@${module}.${name}\` is unknown`, loc);
    if (target.library && LIBRARY_NOTES[`${module}.${name}`]) return `${module}.${name}`;
    if (target.source && isOne(target.source) && target.source.decls.get(name).public) return target.source.unique.get(name);
    if (!target.decls || !isOne(target)) fail(`module \`${module}\` has no annotation called \`${name}\``, loc);
    if (!target.decls.get(name).public && target !== mod) fail(`\`@${name}\` is private to module \`${module}\``, loc);
    return target.unique.get(name);
  };
  const noted = (x) => (x.notes ? { ...x, notes: x.notes.map((n) => ({ ...n, of: annotation(n), args: n.args.map((a) => walk(a, null)) })) } : x);
  const asks = (node) => { if (traits) for (const p of node.typeParams ?? []) for (const b of p.bounds) traitHome(b, node.loc); };
  const reach = (target, name, loc) => {
    if (target.trait) return target.lists.includes(name) ? `${target.trait}.${name}` : fail(`trait \`${target.trait}\` has no \`${name}\`. It lists ${target.lists.map((n) => `\`${n}\``).join(', ')}`, loc);
    if (target.source && (target.source.types.has(name) || target.source.decls.has(name))) {
      if (!mod.library && !libraryHas(target.library, name) && !isShapeOf(target.source, name)) fail(`\`${name}\` is private to module \`${target.library}\``, loc);
      return target.source.types.get(name) ?? target.source.unique.get(name);
    }
    if (target.library) return builtin(canonicalName(`${target.library}.${name}`), cfg) ? `${target.library}.${name}` : fail(`module \`${target.library}\` has no \`${name}\``, loc);
    if (target.native) return target.known(name) ? name : fail(`package \`${target.native}\` has no \`${name}\``, loc);
    const decl = target.decls.get(name);
    if (!decl && shapesIn(target).has(name)) return target.types.get(name) ?? name;
    if (!decl) fail(`module \`${target.name}\` has no \`${name}\``, loc);
    if (!decl.public && target !== mod) fail(`\`${name}\` is private to module \`${target.name}\``, loc);
    return target.unique.get(name);
  };
  const natives = new Set(); // functions that come from an imported package of the language itself
  for (const { node, file: at, target, native, library } of mod.imports) {
    if (at !== file || library) continue;
    if (target && libraryModules(cfg).some((m) => m.module === target.name)) fail(`\`${target.name}\` is a module of ${cfg.name} itself, so this file needs another name`, node.loc);
    if (native) {
      const known = (name) => PACKAGES[native].some((n) => canonicalName(n) === canonicalName(name));
      for (const name of node.names ?? []) { if (!known(name)) fail(`package \`${native}\` has no \`${name}\``, node.loc); natives.add(canonicalName(name)); }
      if (node.open) PACKAGES[native].forEach((n) => natives.add(canonicalName(n)));
      if (!node.open && !node.names) spaces.set(native, { native, known });
      continue;
    }
    if (node.names) for (const name of node.names) names.set(name, reach(target, name, node.loc));
    else if (!node.open) spaces.set(target.name, target);
    else {
      for (const [name, decl] of target.decls) {
        if (!decl.public) continue;
        const unique = target.unique.get(name);
        if (names.has(name) && names.get(name) !== unique) fail(`\`${name}\` comes from more than one opened module`, node.loc);
        names.set(name, unique);
      }
    }
  }
  for (const [name, unique] of mod.unique) names.set(name, unique);

  /** Whether this file has imported the module, and this name of it if it takes only some. */
  const isNear = (m, name) => mod.imports.some((i) => i.file === file && (i.target === m || (m.library && i.library === m.name)) && (!i.node.names || i.node.names.includes(name)));
  /** Whether others can use this type, or the type that has this shape. */
  const isOpen = (m, name) => (m.library ? libraryHas(m.name, name) || isShapeOf(m, name) : m.decls.get(name)?.public ?? m.files.some((f) => f.body.some((n) => n.type === 'TypeDecl' && m.decls.get(n.name).public && n.variants?.some((v) => v.name === name))));
  /** The only one of these modules, as nobody can guess which one is meant. */
  const oneOf = (all, name, loc) => (all.length > 1 ? fail(`more than one module has a \`${name}\`: write ${all.map((m) => `\`${m.name}.${name}\``).sort().join(' or ')}`, loc) : all[0]);

  /**
   * What a type or a shape is called in the whole program. One of this file comes first, then those of
   * the modules it imports, and then those of the library, so a program can have a type with the name of one there.
   */
  const typeOf = (name, loc) => {
    if (mod.types.has(name)) return mod.types.get(name);
    const all = order.filter((m) => m.types.has(name) && (m.library || !mod.library));
    const [own, library] = [all.filter((m) => !m.library), all.filter((m) => m.library && isOpen(m, name))];
    const near = own.filter((m) => isNear(m, name));
    const found = oneOf(near.filter((m) => isOpen(m, name)), name, loc);
    if (found) return found.types.get(name);
    if (near.length) fail(`\`${name}\` is private to module \`${near[0].name}\``, loc);
    const best = oneOf(library.filter((m) => isNear(m, name)), name, loc) ?? library.find((m) => m.types.get(name) === name) ?? library[0];
    if (best) return best.types.get(name);
    if (own.length) fail(`\`${name}\` belongs to module \`${own[0].name}\`${isOpen(own[0], name) ? ' and is not imported here' : ', where it is private'}`, loc);
    return name;
  };
  /** Types written down in there, by the names they have in the whole program. */
  const typed = (x, open = [], loc = null) => {
    if (!order.some((m) => [...m.types].some(([name, unique]) => name !== unique))) return x;
    const own = (t) => (!t?.name ? t : { ...t, name: t.within && (spaces.get(t.within)?.source ?? spaces.get(t.within))?.types?.get(t.name) || (open.includes(t.name) ? t.name : typeOf(t.name, loc)), ...(t.args && { args: t.args.map(own) }) });
    if (Array.isArray(x)) return x.map((v) => typed(v, open, loc));
    if (!x || typeof x !== 'object' || x.k) return x;
    loc = x.loc ?? loc;
    open = [...open, ...(x.typeParams ?? []).map((p) => p.name)];
    return Object.fromEntries(Object.entries(x).map(([key, v]) => [key, key === 'loc' || !v || typeof v !== 'object' ? v : holdsType(x, key) && v.name ? own(v) : typed(v, open, loc)]));
  };

  /** `users.Row` in an annotation: the type has to be one of that module. */
  const annotated = (x, loc) => {
    if (!x || typeof x !== 'object') return;
    if (x.within) {
      const space = spaces.get(x.within);
      const target = space?.source ?? space;
      const decl = target?.decls?.get(x.name);
      if (!target && !libraryModules(cfg).some((m) => m.module === x.within)) fail(`there is no module \`${x.within}\` here`, loc);
      if (target?.decls && !decl) fail(`module \`${x.within}\` has no \`${x.name}\``, loc);
      if (decl && !decl.public && target !== mod) fail(`\`${x.name}\` is private to module \`${x.within}\``, loc);
    }
    for (const [key, v] of Object.entries(x)) if (key !== 'loc') annotated(v, x.loc ?? loc);
  };

  // Only where there are several modules can something be hidden from one of them.
  const here = order.length > 1 ? { from: mod.name } : {};
  /** `users.NotFound` in a pattern: the shape has to be one of that module. */
  const ofModule = ({ module, ...x }) => {
    const target = module && (spaces.get(module)?.source ?? spaces.get(module));
    if (module && !target?.decls) fail(`there is no module \`${module}\` here`, x.loc);
    if (module && !shapesIn(target).has(x.name)) fail(`module \`${module}\` has no \`${x.name}\``, x.loc);
    if (module) return { ...x, ...here, name: target.types.get(x.name) };
    // Several modules can have such a shape. The type of the value says which one is meant.
    const among = [...new Set(order.filter((m) => !mod.library || m.library).flatMap((m) => m.types.get(x.name) ?? []))];
    return { ...x, ...here, ...(among.length === 1 && { name: among[0] }), ...(among.length > 1 && { among }) };
  };
  const marked = (p) => mapPattern(p, (x) => (x.type === 'PCtor' ? ofModule(x) : x));
  /** What a message is called belongs to the server that takes it, and to no module. */
  const isMessage = (x) => checksMessages(cfg) && isUpper(x.type === 'Call' ? x.callee.name : ['Ident', 'Construct'].includes(x.type) ? x.name : '');
  const message = (x, scope) => (x.type === 'Call' ? { ...x, args: x.args.map((a) => walk(a, scope)) } : x.type === 'Construct' ? { ...x, ...here, args: x.args.map((a) => ({ ...a, value: walk(a.value, scope) })) } : x);
  const heard = (p) => (p.type === 'PCtor' && !p.module && checksMessages(cfg) ? { ...p, ...here, ...(p.args && { args: p.args.map(marked) }), ...(p.fields && { fields: p.fields.map((f) => ({ ...f, pattern: marked(f.pattern) })) }) } : p.type === 'PWhole' ? { ...p, pattern: heard(p.pattern) } : p.type === 'POr' ? { ...p, items: p.items.map(heard) } : marked(p));
  const defaults = (fields) => fields.map((f) => noted(f.default ? { ...f, default: walk(f.default, null) } : f));

  const child = (parent, own = []) => ({ own: new Set(own), parent });
  const isLocal = (scope, name) => { for (let s = scope; s; s = s.parent) if (s.own.has(name)) return true; return false; };
  const spaceOf = (node, scope) => {
    if (traits && node?.type === 'Field') {
      const target = spaceOf(node.object, scope);
      if (target?.decls?.get(node.name)?.type === 'TraitDecl') fail(`a trait goes by its own name, as in \`${node.name}.${target.decls.get(node.name).lists[0]}\``, node.loc);
    }
    if (node?.type !== 'Ident' || isLocal(scope, node.name)) return null;
    const home = traits && traitHome(node.name, node.loc);
    if (home) return { trait: node.name, lists: home.decls.get(node.name).lists };
    if (names.has(node.name)) return null;
    if (!spaces.has(node.name) && libraryModules(cfg).some((m) => m.module === node.name)) needs(node.name, node.loc);
    return spaces.get(node.name);
  };

  const lookup = (name, loc) => {
    if (names.has(name)) return names.get(name);
    if (!mod.library && isUpper(name) && order.some((m) => m.types.has(name))) return typeOf(name, loc);
    const homes = homesOf(name, cfg);
    // There, a function of the same module can be one that the simulator has itself.
    if (mod.library) return isUpper(name) ? typeOf(name, loc) : sourceModule(mod.name).body.some((n) => n.name === name) ? `${mod.name}.${name}` : name;
    const home = (homes.length || !builtin(canonicalName(name), cfg)) && order.find((m) => m !== mod && !m.library && m.decls.has(name));
    const pack = /^\p{Lu}/u.test(name) ? null : packageOf(canonicalName(name), cfg);
    if (pack && !natives.has(canonicalName(name)) && !home) fail(`\`${name}\` comes with the package \`${pack}\`, which is not imported here`, loc);
    if (homes.length && !home && !natives.has(canonicalName(name))) {
      const all = [...new Set(homes.map((x) => x.module))];
      fail(`\`${name}\` belongs to the module${all.length > 1 ? 's' : ''} ${all.map((m) => `\`${m}\``).join(', ')}: write \`${homes[0].module}.${convertName(homes[0].name, cfg.naming)}\`${all.length > 1 ? ', for example' : ''}`, loc);
    }
    if (home) fail(`\`${name}\` belongs to module \`${home.name}\`${home.decls.get(name).public ? ' and is not imported here' : ', where it is private'}`, loc);
    return isUpper(name) ? typeOf(name, loc) : name;
  };

  /** The type in `User.age` or `users.User.age`. A constant or a trait of that name is meant first. */
  const typeAlone = (x, scope) => {
    if (!hasFieldValues(cfg) || !isUpper(x.name) || isLocal(scope, x.name)) return null;
    const isType = (name) => (order.some((m) => [...m.unique].some(([own, unique]) => unique === name && /^(Type|Alias)Decl$/.test(m.decls.get(own).type))) ? name : null);
    if (x.type === 'Ident') return isType(names.get(x.name) ?? typeOf(x.name, x.loc));
    const space = x.type === 'Field' ? spaceOf(x.object, scope) : null;
    return space?.decls || space?.source ? isType(reach(space, x.name, x.loc)) : null;
  };

  const block = (list, scope, own) => { const inner = child(scope, own); return list.map((n) => walk(n, inner)); };
  const arms = (list, scope, take = marked) => list.map((a) => { const s = child(scope, (a.patterns ?? [a.pattern]).flatMap(patternNames)); return { ...a, ...(a.pattern && { pattern: take(a.pattern) }), ...(a.patterns && { patterns: a.patterns.map(marked) }), ...(a.when && { when: walk(a.when, s) }), body: block(a.body, s) }; });
  const method = (m, scope) => (asks(m), { ...m, params: m.params.map((p) => (p.default ? { ...p, default: walk(p.default, scope) } : p)), body: m.body && block(m.body, scope, versionsOf(m) ? ['self'] : m.params.map((p) => p.name)) });

  function walk(node, scope) {
    if (!node || typeof node !== 'object' || node.k) return node;
    if (node.through) needs(node.through, node.loc);
    switch (node.type) {
      case 'Import': case 'Module': case 'Test': return fail(`\`${node.type.toLowerCase()}\` only works at the top level of a file`, node.loc);
      case 'Ident': return isLocal(scope, node.name) ? node : { ...node, ...here, name: lookup(node.name, node.loc) };
      case 'Field': {
        const space = spaceOf(node.object, scope);
        if (space) return { type: 'Ident', name: reach(space, node.name, node.loc), loc: node.loc };
        const of = typeAlone(node.object, scope);
        return of ? { type: 'FieldAlone', ...here, of, name: node.name, loc: node.loc } : { ...node, ...here, object: walk(node.object, scope) };
      }
      case 'MethodCall': {
        const space = spaceOf(node.object, scope);
        const args = node.args.map((a) => walk(a, scope));
        return space ? { type: 'Call', callee: { type: 'Ident', ...here, name: reach(space, node.name, node.loc), loc: node.loc }, args, loc: node.loc } : { ...node, object: walk(node.object, scope), args };
      }
      case 'NamedCall': {
        const space = spaceOf(node.object, scope);
        const args = node.args.map((a) => ({ ...a, value: walk(a.value, scope) }));
        if (space) return { type: 'Construct', ...here, name: reach(space, node.name, node.loc), args, ...(node.made && { made: node.made }), loc: node.loc };
        // Languages with `User.new(name: "Ada")` end up here as well.
        return { type: 'MethodCall', object: walk(node.object, scope), name: node.name, args: args.map((a) => a.value), names: args.map((a) => a.name ?? null), loc: node.loc };
      }
      case 'Tell': case 'Ask': return { ...node, target: walk(node.target, scope), message: isMessage(node.message) ? message(node.message, scope) : walk(node.message, scope), ...(node.delay && { delay: walk(node.delay, scope) }), ...(node.limit && { limit: walk(node.limit, scope) }) };
      case 'Update': return { ...node, ...here, ...(node.ctor && { ctor: typeOf(node.ctor, node.loc) }), object: walk(node.object, scope), changes: node.changes.map((c) => ({ ...c, value: walk(c.value, scope) })) };
      case 'Construct': return { ...node, ...here, name: isLocal(scope, node.name) ? node.name : lookup(node.name, node.loc), args: node.args.map((a) => ({ ...a, value: walk(a.value, scope) })) };
      case 'ExternDecl': return { ...node, symbol: node.symbol ?? node.name, name: scope ? node.name : names.get(node.name) };
      case 'Using': return { ...node, value: walk(node.value, scope), body: block(node.body, scope, [node.name]) };
      case 'Fn':
        if (scope) scope.own.add(node.name);
        return { ...method(node, scope), name: scope ? node.name : names.get(node.name) };
      case 'ActorDecl': return { ...node, name: names.get(node.name) ?? node.name, body: block(node.body, scope) };
      case 'ServerDecl': {
        const inner = child(scope, [...node.params, ...node.state].map((x) => x.name));
        return { ...node, name: names.get(node.name) ?? node.name, state: node.state.map((v) => ({ ...v, value: walk(v.value, inner) })), handlers: node.handlers.map((m) => method(m, inner)) };
      }
      case 'SupervisorDecl': {
        const inner = child(scope, node.params.map((p) => p.name));
        return { ...node, name: names.get(node.name) ?? node.name, children: node.children.map((c) => ({ ...c, value: walk(c.value, inner), ...(c.address && { address: walk(c.address, inner) }) })) };
      }
      case 'AliasDecl': return { ...node, name: names.get(node.name) ?? node.name };
      case 'AnnotationDecl': return { ...node, name: names.get(node.name) ?? node.name };
      case 'ProtocolDecl': return { ...node, name: names.get(node.name) ?? node.name };
      case 'TypeDecl': return {
        ...noted(node), name: names.get(node.name) ?? node.name, ...(node.parent && { parent: typeOf(node.parent, node.loc) }), ...(order.length > 1 && { home: mod.name, hidden: !mod.decls.get(node.name)?.public }), ...(node.fields && { fields: defaults(node.fields) }),
        ...(node.variants && { variants: node.variants.map((v) => ({ ...noted(v), name: typeOf(v.name, node.loc), fields: defaults(v.fields) })) }), ...(node.methods && { methods: node.methods.map((m) => method(m, scope)) }),
      };
      case 'ImplDecl':
        asks(node);
        if (traits && node.trait) {
          const home = traitHome(node.trait, node.loc);
          if (home && home !== mod && !mod.decls.has(node.target)) fail(`an impl stands with its trait or with its type: in module \`${home.name}\`${order.some((m) => m.decls.has(node.target)) ? ` or \`${order.find((m) => m.decls.has(node.target)).name}\`` : ''}`, node.loc);
        }
        return { ...node, target: typeOf(node.target, node.loc), methods: node.methods.map((m) => method(m, scope)) };
      case 'TraitDecl': return { ...node, methods: node.methods.map((m) => method(m, scope)) };
      case 'Let': {
        const value = walk(node.value, scope);
        if (scope) for (const n of node.names) scope.own.add(n);
        const own = (n) => (scope ? n : names.get(n));
        return { ...node, value, names: node.names.map(own), ...(node.pattern && { pattern: mapPattern(marked(node.pattern), (p) => (p.type === 'PBind' || p.type === 'PWhole' ? { ...p, name: own(p.name) } : p)) }) };
      }
      case 'Lambda': { const s = child(scope, node.params); return { ...node, ...(node.parts && { parts: node.parts.map((p) => walk(p, s)) }), body: walk(node.body, s) }; }
      case 'ForIn': return { ...node, iter: walk(node.iter, scope), body: block(node.body, scope, [node.name, node.index]) };
      case 'Collect': { const s = child(scope, [node.name]); return { ...node, iter: walk(node.iter, scope), ...(node.cond && { cond: walk(node.cond, s) }), body: walk(node.body, s) }; }
      case 'CFor': { const s = child(scope); return { ...node, init: walk(node.init, s), cond: walk(node.cond, s), step: walk(node.step, s), body: block(node.body, s) }; }
      case 'Try': return { ...node, body: block(node.body, scope), handler: block(node.handler, scope, [node.name]) };
      case 'Match': case 'Receive':
        return { ...node, ...(node.subject && { subject: walk(node.subject, scope) }), ...(node.after && { after: { ms: walk(node.after.ms, scope), body: block(node.after.body, scope) } }), arms: arms(node.arms, scope, node.type === 'Receive' ? heard : marked) };
      case 'Versions': return { ...node, arms: arms(node.arms, scope) };
      default: {
        const out = { ...node };
        for (const [key, value] of Object.entries(node)) {
          if (LEAVE.has(key)) continue;
          if (!Array.isArray(value)) out[key] = walk(value, scope);
          else out[key] = ['body', 'then', 'else'].includes(key) ? block(value, scope) : value.map((v) => walk(v, scope));
        }
        return out;
      }
    }
  }
  return { top: (node) => { annotated(node); return typed(walk(node, null)); }, body: (list) => { annotated(list); return typed(block(list, null)); } };
}
