import { CHOICE_FIELDS, DEFAULT_CONFIG, normalizeConfig } from './schema.js';

const preset = (id, tagline, overrides) => ({ id, tagline, config: normalizeConfig({ ...DEFAULT_CONFIG, ...overrides }) });

export const PRESETS = [
  preset('aether', 'Modern hybrid', { callStyle: 'named', interpolation: 'braces', textUnit: 'grapheme', maps: 'brackets', sets: 'builtin', typeAlias: 'both' }),
  preset('ferro', 'Rust-like systems', {
    name: 'Ferro', ext: 'fr', domain: 'systems', lambda: 'bars', fnClauses: 'one', shortFn: 'none', armGuard: 'if', listPattern: 'spread', semicolons: 'required', naming: 'snake',
    pipeOp: 'disabled', memory: 'ownership', concurrency: 'csp_channels', channelOps: 'method',
    rangeSyntax: 'exclusive', indexed: 'enumerate', loopExit: 'labeled', importStyle: 'named', resolution: 'root', cycles: 'allow',
    depStore: 'cache', testing: 'functions', testPlace: 'beside', formatter: 'configurable', docExamples: 'tested',
    bounds: 'named', division: 'int', cleanup: 'scope', stdlib: 'small', metaprogramming: 'macros', sharing: 'move', scheduling: 'threads', programEnd: 'exit',
    intSizes: 'sized', numberMix: 'explicit', floatZero: 'infinity', charType: 'char', textAccess: 'functions', fieldDefaults: 'off', ordering: 'fields', typeAlias: 'both', fieldPrivacy: 'each', sets: 'builtin',
  }),
  preset('pyra', 'Pythonic script', {
    name: 'Pyra', ext: 'pya', execution: 'interpreted', fnClauses: 'one', armGuard: 'if', domain: 'data', blocks: 'indent', comments: 'hash', naming: 'snake',
    varKeyword: 'none', mutability: 'mutable_default', nullSafety: 'classic_null', typing: 'gradual', compatibility: 'structural',
    generics: 'square', fnKeyword: 'def', returnStyle: 'explicit', pipeOp: 'disabled', matching: 'if_only',
    elseIf: 'elif', conditional: 'postfix', rangeSyntax: 'call', indexed: 'enumerate', comprehension: 'for', forever: 'while_true',
    dataModel: 'class_oop', visibility: 'underscore', errors: 'exceptions',
    importStyle: 'named', resolution: 'search', cycles: 'allow', depStore: 'cache', toolchain: 'separate', testing: 'functions', testPlace: 'folder', unusedName: 'allow', docParams: 'sections', docExamples: 'tested',
    intOverflow: 'big', interpolation: 'braces', callStyle: 'named', maps: 'braces', cleanup: 'block', evolution: 'semver', programEnd: 'exit',
    intRounding: 'down', bytesType: 'own', newWord: 'none', construct: 'names', variants: 'none', sets: 'builtin',
  }),
  preset('lambda', 'Pure functional', {
    name: 'Lambda', ext: 'lm', lambda: 'thin', shortFn: 'equals', paradigm: 'functional', blocks: 'indent', comments: 'dash', mutability: 'pure_immutable',
    inference: 'full', generics: 'square', matchArrow: 'thin', loops: 'functional', comprehension: 'bar', dataModel: 'adt', concurrency: 'actors',
    moduleUnit: 'declared', importStyle: 'open', resolution: 'root', depStore: 'cache', toolchain: 'separate', testing: 'functions', testPlace: 'folder',
    bounds: 'named', division: 'int', maps: 'call', update: 'with', cleanup: 'block', ffi: 'none', stdlib: 'small',
    intRounding: 'down', numberMix: 'explicit', floatZero: 'infinity', concat: 'double', charType: 'char', construct: 'order', fieldDefaults: 'off', ordering: 'fields', typeAlias: 'both', fieldPrivacy: 'type', sets: 'builtin',
  }),
  preset('sema', 'Lisp / S-expressions', {
    name: 'Sema', ext: 'sm', paradigm: 'functional', execution: 'vm', blocks: 'sexpr', comments: 'semi', naming: 'kebab',
    nullSafety: 'classic_null', typing: 'dynamic', typeSyntax: 'none', compatibility: 'structural', generics: 'none',
    fnKeyword: 'defn', returnArrow: 'none', loops: 'functional', dataModel: 'adt', visibility: 'underscore',
    errors: 'exceptions', concurrency: 'csp_channels', rangeSyntax: 'call', comprehension: 'for',
    moduleUnit: 'declared', resolution: 'root', manifest: 'code', depStore: 'cache', toolchain: 'separate', testing: 'functions', testPlace: 'folder', formatter: 'none',
    intOverflow: 'big', metaprogramming: 'macros', callStyle: 'named', cleanup: 'block', evolution: 'stable', stdlib: 'small', sharing: 'share',
    productForm: 'short', construct: 'names', sets: 'builtin',
  }),
  preset('gopher', 'Go-like minimal', {
    name: 'Gopher', ext: 'gp', lambda: 'named', fnClauses: 'one', shortFn: 'none', armGuard: 'none', paradigm: 'imperative', backend: 'own', varKeyword: 'none', assignOp: ':=', mutability: 'mutable_default',
    nullSafety: 'classic_null', typeSyntax: 'prefix', compatibility: 'structural', generics: 'square', fnKeyword: 'func',
    returnStyle: 'explicit', returnArrow: 'space', pipeOp: 'disabled', matching: 'switch', loops: 'c_for',
    loopExit: 'labeled', visibility: 'capitalized', errors: 'multi_return', concurrency: 'csp_channels',
    moduleUnit: 'directory', resolution: 'root', registry: 'git', versioning: 'minimal', lockfile: 'none', depStore: 'cache', testing: 'functions', testPlace: 'file', unusedName: 'error',
    intOverflow: 'wrap', division: 'int', textUnit: 'byte', maps: 'braces', cleanup: 'defer', evolution: 'stable', sharing: 'share', programEnd: 'exit', docComments: 'none',
    intSizes: 'sized', numberMix: 'explicit', floatZero: 'infinity', variants: 'none', fieldShorthand: 'off', fieldRest: 'free', fieldDefaults: 'off', copying: 'copy', typeAlias: 'both', fieldPrivacy: 'each',
  }),
  preset('apex', 'Java / TypeScript-like OOP', {
    name: 'Apex', ext: 'apx', paradigm: 'oop', fnClauses: 'one', shortFn: 'arrow', execution: 'vm', domain: 'web', semicolons: 'required', varKeyword: 'var',
    mutability: 'mutable_default', nullSafety: 'nullable', fnKeyword: 'function', returnStyle: 'explicit', returnArrow: 'colon',
    pipeOp: 'disabled', matching: 'switch', loops: 'c_for', dataModel: 'class_oop', visibility: 'access_modifiers', errors: 'exceptions',
    conditional: 'ternary', loopExit: 'labeled', forever: 'while_true', importStyle: 'named', cycles: 'allow', manifest: 'json',
    toolchain: 'separate', testing: 'none', unusedName: 'allow', formatter: 'configurable',
    intOverflow: 'wrap', division: 'int', interpolation: 'dollar', textUnit: 'codepoint', cleanup: 'block', evolution: 'stable', docComments: 'block', docParams: 'tags',
    floatZero: 'infinity', construct: 'order', variants: 'type', shapeForm: 'types', equality: 'identity', fieldPrivacy: 'each', sets: 'builtin',
  }),
  preset('relay', 'Elixir-like services', {
    name: 'Relay', ext: 'rly', lambda: 'named', paradigm: 'functional', execution: 'vm', domain: 'web', blocks: 'keywords', comments: 'hash', naming: 'snake',
    varKeyword: 'none', mutability: 'pure_immutable', nullSafety: 'classic_null', typing: 'dynamic', typeSyntax: 'none', compatibility: 'structural',
    generics: 'none', fnKeyword: 'def', returnArrow: 'none', matchArrow: 'thin', guards: 'unless', loops: 'functional', rangeSyntax: 'inclusive',
    comprehension: 'for', concurrency: 'actors', messageSyntax: 'function', actorAddress: 'name', resolution: 'root', manifest: 'code', testing: 'blocks', testPlace: 'folder', programEnd: 'exit',
    intOverflow: 'big', interpolation: 'hash', textUnit: 'grapheme', maps: 'braces', update: 'with', cleanup: 'manual', metaprogramming: 'macros', evolution: 'semver', docComments: 'attribute', docExamples: 'tested', unknownMessage: 'crash',
    concat: 'angle', textAccess: 'functions', bytesType: 'own', variants: 'none', methodPlace: 'inside', fieldShorthand: 'off', fieldRest: 'free', ordering: 'fields', sets: 'builtin',
  }),
];

const NAMES = [
  ['Nova', 'nv'], ['Quill', 'ql'], ['Onyx', 'nyx'], ['Zephyr', 'zph'], ['Cinder', 'cdr'], ['Vesper', 'vsp'], ['Kestrel', 'kst'],
  ['Mica', 'mca'], ['Orbit', 'orb'], ['Talon', 'tln'], ['Lumen', 'lum'], ['Basalt', 'bst'], ['Helix', 'hlx'], ['Juniper', 'jnp'],
  ['Sable', 'sbl'], ['Tundra', 'tnd'], ['Vela', 'vla'], ['Osprey', 'osp'], ['Marrow', 'mrw'], ['Fjord', 'fjd'], ['Cobalt', 'cbt'],
  ['Thistle', 'tsl'], ['Argon', 'arg'], ['Wren', 'wrn'], ['Pylon', 'pln'], ['Solace', 'slc'],
];

const pick = (list, rnd) => list[Math.floor(rnd() * list.length)];

/** Every choice is random; the name differs from the current one so a click always visibly does something. */
export function randomConfig(currentName = '', rnd = Math.random) {
  const [name, ext] = pick(NAMES.filter(([n]) => n !== currentName), rnd);
  const cfg = { name, ext };
  for (const f of CHOICE_FIELDS) cfg[f.key] = pick(f.options, rnd).value;
  return normalizeConfig(cfg);
}
