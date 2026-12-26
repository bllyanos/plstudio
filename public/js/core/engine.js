import { tokenize } from './lexer.js';
import { describedIn } from './library/index.js';
import { hasServices } from './schema.js';
import { parse } from './parser.js';
import { link, splitFiles } from './modules.js';
import { check } from './checker.js';
import { unusedNames } from './names.js';
import { execute } from './interpreter.js';
import { printFile } from './printer.js';
import { buildProgram } from './programs.js';
import { projectSource } from './project.js';
import { countNodes } from './ast.js';
import { PLError } from './errors.js';

/** Sample source for a configuration. The project sample is several files in one text. */
export const generateCode = (sampleId, cfg) => (sampleId === 'project' ? projectSource(cfg) : printFile(buildProgram(sampleId, cfg), cfg));

/** Front end: tokens, tree, linked program and every problem that can be found without running. */
export function compile(code, cfg) {
  const tokens = tokenize(code, cfg);
  const build = { tokens, significant: tokens.filter((t) => t.type !== 'whitespace'), files: splitFiles(tokens, cfg), ast: null, nodes: 0, program: null, errors: [], warnings: [] };
  try {
    const files = build.files.map((f) => ({ ...f, body: parse(code, cfg, f.tokens).body }));
    build.ast = { type: 'Program', body: files[0].marked ? files.map((f) => ({ type: 'File', path: f.path, body: f.body })) : files[0].body };
    build.nodes = countNodes(build.ast);
    build.program = link(files, cfg);
    // A program can ask what stands above its own types.
    if (hasServices(cfg)) build.program.docs = describedIn(tokens, cfg);
    build.errors = check(build.program, cfg);
    if (cfg.unusedName === 'error') build.errors.push(...unusedNames(build.program, cfg, tokens));
    if (cfg.unusedName === 'warn' && !build.errors.length) build.warnings = unusedNames(build.program, cfg);
  } catch (e) {
    if (e instanceof PLError) build.errors = [e];
    else if (e instanceof RangeError) build.errors = [new PLError('this program is nested too deeply', null, 'syntax')];
    else throw e;
  }
  return build;
}

/** Compiles and runs. A program with compile errors never starts. */
export function run(code, cfg, maxSteps) {
  const build = compile(code, cfg);
  if (build.errors.length) return { ...build, output: [], error: build.errors[0], clock: 0 };
  return { ...build, ...execute(build.program, cfg, null, maxSteps) };
}

/** Compiles and runs the tests, each in a fresh program. */
export function runTests(code, cfg) {
  const build = compile(code, cfg);
  const results = build.errors.length ? [] : build.program.tests.map((t) => {
    const { error, asleep } = execute(build.program, cfg, t);
    return { name: t.name, error: error ?? (asleep ? new PLError('this test sleeps forever, so it never ends', t.loc) : null) };
  });
  return { ...build, results, error: build.errors[0] ?? results.find((r) => r.error)?.error ?? null };
}
