import { fill, h, reducedMotion } from './dom.js';
import { labelOf } from '../core/schema.js';
import { fileName } from '../core/programs.js';
import { estimatedLatency, pipelineStages } from '../core/analysis.js';
import { run, runTests } from '../core/engine.js';
import { commands } from '../core/packages.js';

const LINE_MS = 220;
const PACED_OUTPUT = 12; // beyond this many lines, output appears at once
const PHASES = { syntax: 'Syntax', link: 'Import', check: 'Type', runtime: 'Runtime' };
const warning = (w) => ({ kind: 'warn', text: `Warning: ${w.message}${where(w)}` });
const where = (e) => (e.line ? ` (line ${e.line}, column ${e.col})` : '');
const problem = (e) => ({ kind: 'err', text: `${PHASES[e.phase]} error: ${e.message}${where(e)}` });
const failedAt = { syntax: /Parser|Reader/, link: /Import resolver/, check: /checker|^Resolver/ };

/** The log for one run. The program really is compiled and executed; only the timing is an estimate. */
function script(cfg, sample, result) {
  const lines = [{ kind: 'cmd', text: `$ ${commands(cfg).run(fileName(sample, cfg))}` }];
  const stages = pipelineStages(cfg);
  const { error } = result;
  const compileError = error && error.phase !== 'runtime' ? error : null;
  const failsAt = compileError ? stages.findIndex((s) => failedAt[compileError.phase].test(s.name)) : -1;
  const facts = [`${result.significant.length} tokens`, `${result.nodes} nodes`];
  if (result.files.length > 1 && result.program) facts[stages.findIndex((s) => s.name === 'Import resolver')] = `${result.files.length} files, ${result.program.modules} modules`;

  for (const [i, s] of stages.entries()) {
    const failed = i === failsAt;
    lines.push({ kind: failed ? 'err' : 'stage', text: `[${i + 1}/${stages.length}] ${s.name}`, detail: failed ? 'failed' : facts[i] ?? s.detail });
    if (failed) {
      lines.push(problem(compileError));
      if (result.errors.length > 1) lines.push({ kind: 'err', text: `...and ${result.errors.length - 1} more` });
      lines.push({ kind: 'end', text: 'Build failed. The program did not run.' });
      return lines;
    }
  }
  lines.push({ kind: 'ok', text: `Types: ${labelOf('typing', cfg).toLowerCase()}, ${labelOf('compatibility', cfg).toLowerCase()}`, detail: cfg.typing === 'dynamic' ? 'checked at runtime' : 'OK' });
  lines.push({ kind: 'ok', text: `Memory: ${labelOf('memory', cfg)}`, detail: 'OK' });
  lines.push({ kind: 'ok', text: `Null safety: ${labelOf('nullSafety', cfg)}`, detail: cfg.nullSafety === 'classic_null' ? 'unchecked by design' : 'OK' });
  lines.push(...result.warnings.map(warning));
  lines.push({ kind: 'stage', text: 'Running', detail: labelOf('execution', cfg) });
  for (const text of result.output) lines.push({ kind: 'out', text });
  if (error) {
    lines.push(problem(error), { kind: 'end', text: 'Stopped with an error.' });
  } else if (result.asleep) lines.push({ kind: 'end', text: 'Still running', detail: 'main sleeps forever and nothing else is left to do, so the simulator stops here' });
  else lines.push({ kind: 'end', text: `Finished in ${estimatedLatency(cfg)}`, detail: `estimate for ${labelOf('execution', cfg)}` });
  return lines;
}

/** The log for a test run. */
function testScript(cfg, { results, error, errors, warnings }) {
  const lines = [{ kind: 'cmd', text: `$ ${commands(cfg).test}` }];
  if (errors.length) return [...lines, problem(error), { kind: 'end', text: 'Build failed. No test ran.' }];
  lines.push(...warnings.map(warning));
  for (const r of results) {
    lines.push(r.error ? { kind: 'err', text: `FAIL ${r.name}` } : { kind: 'ok', text: `ok   ${r.name}` });
    if (r.error) lines.push({ kind: 'err', text: `     ${r.error.message}${where(r.error)}` });
  }
  const failed = results.filter((r) => r.error).length;
  lines.push({ kind: 'end', text: !results.length ? 'No tests found.' : failed ? `${failed} of ${results.length} tests failed.` : `${results.length} ${results.length === 1 ? 'test' : 'tests'} passed.` });
  return lines;
}

const STATUS = { idle: '', running: 'Running', ok: 'Finished', error: 'Failed' };

export function createConsole() {
  const badge = h('span.status', { role: 'status' });
  const log = h('ol.console-log', { tabIndex: 0, 'aria-label': 'Program output', hidden: true });
  let timer = null;

  const status = (s, note = '') => { badge.dataset.status = s; fill(badge, STATUS[s], note && ` in ${note}`); };
  const stop = () => { clearTimeout(timer); timer = null; };
  const idle = () => { stop(); status('idle'); fill(log); log.hidden = true; };
  const print = (line) => {
    log.append(h('li', { class: `line-${line.kind}` }, h('span', null, line.text || '\u00a0'), line.detail && h('em', null, line.detail)));
    log.scrollTop = log.scrollHeight;
  };

  /** Prints a log line by line, the way a terminal would. */
  const play = (lines, finish) => {
    stop();
    fill(log);
    log.hidden = false;
    status('running');
    const done = () => { finish(); timer = null; };
    if (reducedMotion()) { lines.forEach(print); done(); return; }
    let i = 0, printed = 0;
    const step = () => {
      do {
        print(lines[i]);
        if (lines[i].kind === 'out') printed++;
        i++;
      } while (i < lines.length && lines[i].kind === 'out' && printed >= PACED_OUTPUT);
      if (i < lines.length) timer = setTimeout(step, LINE_MS);
      else done();
    };
    step();
  };

  idle();
  return {
    el: log,
    status: badge,
    reset: () => { if (badge.dataset.status !== 'idle') idle(); },
    run(cfg, sample, source) {
      const result = run(source, cfg);
      play(script(cfg, sample, result), () => status(result.error ? 'error' : 'ok', result.error || result.asleep ? '' : estimatedLatency(cfg)));
    },
    test(cfg, source) {
      const result = runTests(source, cfg);
      play(testScript(cfg, result), () => status(result.error ? 'error' : 'ok'));
    },
  };
}
