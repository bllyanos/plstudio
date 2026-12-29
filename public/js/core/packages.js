import { build, finishProgram } from './nodes.js';
import { printProgram } from './printer.js';

/**
 * Package management for the sample project: a tiny registry, a version solver
 * that follows the configured policy, and the files such a tool would write.
 */

/** The language's name as a command or file name. */
export const cliName = (cfg) => cfg.command || cfg.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'lang';

export const PROJECT = 'hello';
/** What a new project says about the language it is written for. */
export const EDITION = '2026', LANGUAGE_VERSION = '1.0';
const writtenFor = (cfg) => ({ edition: ['edition', EDITION], semver: ['language', LANGUAGE_VERSION], stable: null }[cfg.evolution]);
/** Who needs what: the project and one of its packages want different versions of `shouting`. */
export const REQUIRES = { [PROJECT]: { greetings: '1.4.0', shouting: '2.0.0' }, greetings: { shouting: '2.1.0' } };
export const PUBLISHED = { greetings: ['1.4.0', '1.4.2', '1.5.1', '2.0.0'], shouting: ['2.0.0', '2.1.0', '2.3.4', '3.0.0'] };
const HOST = { greetings: 'github.com/ana/greetings', shouting: 'github.com/ito/shouting', http: 'github.com/core/http', files: 'github.com/core/files' };
const address = (name, cfg) => (cfg.registry === 'git' ? HOST[name] : name);

const parts = (v) => v.split('.').map(Number);
const compare = (a, b) => { const [x, y] = [parts(a), parts(b)]; const i = x.findIndex((n, k) => n !== y[k]); return i === -1 ? 0 : x[i] - y[i]; };
const highest = (list) => [...list].sort(compare).at(-1);
const sameMajor = (a, b) => parts(a)[0] === parts(b)[0];

/**
 * Picks one version for each package and dependent. Requirements that share a major
 * version are compatible and end up with one copy:
 * newest takes the latest release, minimal the lowest one that satisfies everybody.
 * With exact, every dependent gets precisely what it asked for.
 */
export function solve(cfg, requires = REQUIRES) {
  const wanted = Object.entries(requires).flatMap(([by, deps]) => Object.entries(deps).map(([name, min]) => ({ by, name, min })));
  const versionOf = (by, name) => {
    const own = requires[by]?.[name];
    if (!own || cfg.versioning === 'exact') return own ?? null;
    const enough = highest(wanted.filter((w) => w.name === name && sameMajor(w.min, own)).map((w) => w.min));
    if (cfg.versioning === 'minimal') return enough;
    return highest((PUBLISHED[name] ?? []).filter((v) => sameMajor(v, own) && compare(v, enough) >= 0)) ?? enough;
  };
  /** The folder a package is unpacked in, for the package that needs it. */
  const dirOf = (by, name) => {
    const version = versionOf(by, name);
    if (cfg.depStore === 'cache') return `~/.pkg/${name}${version ? `@${version}` : ''}`;
    const root = cfg.depStore === 'vendor' ? 'vendor' : 'packages';
    const shared = versionOf(PROJECT, name);
    // Only one version fits at the top, so another one goes inside the package that wants it.
    const nested = by !== PROJECT && shared && version && version !== shared;
    return `${nested ? `${dirOf(PROJECT, by)}/` : ''}${root}/${name}`;
  };
  const packages = new Map();
  for (const { by, name, min } of wanted) {
    const version = versionOf(by, name);
    const key = `${name} ${version}`;
    if (!packages.has(key)) packages.set(key, { name, version, dir: dirOf(by, name), wanted: [] });
    packages.get(key).wanted.push({ by, min });
  }
  return { packages: [...packages.values()], versionOf, dirOf };
}

/** How `by` names a package in an import. Without a manifest the version goes here. */
export const packageRef = (cfg, by, name) => (cfg.manifest === 'none' ? `${address(name, cfg)}@${REQUIRES[by][name] ?? '1.0.0'}` : name);

// ---- files ----------------------------------------------------------------
export function manifestFile(cfg) {
  const deps = Object.entries(REQUIRES[PROJECT]);
  const base = cliName(cfg);
  const target = writtenFor(cfg);
  switch (cfg.manifest) {
    case 'none': return null;
    case 'json': return { path: `${base}.json`, text: JSON.stringify({ name: PROJECT, version: '0.1.0', ...(target && { [target[0]]: target[1] }), dependencies: Object.fromEntries(deps.map(([n, v]) => [address(n, cfg), v])) }, null, 2) };
    case 'code': {
      const { call, str } = build;
      const body = [call('package', str(PROJECT), str('0.1.0')), ...(target ? [call(target[0], str(target[1]))] : []), ...deps.map(([n, v]) => call('depend', str(address(n, cfg)), str(v)))];
      return { path: `build.${cfg.ext}`, text: printProgram(finishProgram(body, cfg), cfg).trim() };
    }
    default: {
      const line = ([n, v]) => (cfg.registry === 'git' ? `${n} = { git = "${HOST[n]}", version = "${v}" }` : `${n} = "${v}"`);
      return { path: `${base}.toml`, text: `[package]\nname = "${PROJECT}"\nversion = "0.1.0"\n${target ? `${target[0]} = "${target[1]}"\n` : ''}\n[dependencies]\n${deps.map(line).join('\n')}` };
    }
  }
}

/** A stand-in checksum: always the same for one release, different for every other. */
const checksum = (text) => [0x811c9dc5, 0x01234567].map((seed) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, seed).toString(16).padStart(8, '0')).join('');

export function lockFile(cfg, solution = solve(cfg)) {
  if (cfg.lockfile === 'none') return null;
  return { path: `${cliName(cfg)}.lock`, text: solution.packages.map((p) => `${p.name} ${p.version} ${checksum(`${p.name}@${p.version}`)}`).join('\n') };
}

/** Settings a configurable formatter would read. */
export const formatFile = (cfg) => (cfg.formatter === 'configurable' ? { path: '.format.toml', text: `indent = ${cfg.blocks === 'indent' ? 4 : 2}\nline_width = 100` } : null);

// ---- commands -------------------------------------------------------------
/** What people type, by task. A task the language has no tool for is null. */
export function commands(cfg) {
  const cli = cliName(cfg);
  const single = cfg.toolchain === 'single';
  const compiled = cfg.execution === 'aot' || cfg.execution === 'transpiled';
  return {
    run: (path) => (single ? `${cli} run ${path}` : compiled ? `${cli}c ${path} -o app && ./app` : `${cli} ${path}`),
    test: cfg.testing === 'none' ? null : single ? `${cli} test` : `${cli}-test ${cfg.testPlace === 'folder' ? 'tests' : 'src'}`,
    format: cfg.formatter === 'none' ? null : single ? `${cli} fmt` : `${cli}-fmt src`,
    docs: cfg.docComments === 'none' || cfg.docOutput === 'editor' ? null : single ? `${cli} doc` : `${cli}-doc src`,
    add: cfg.manifest === 'none' ? null : `${single ? cli : `${cli}-pkg`} add ${address('greetings', cfg)}`,
    editor: cfg.editor === 'lsp' ? (single ? `${cli} lsp` : `${cli}-lsp`) : null,
  };
}
