import assert from 'node:assert/strict';
import { CHOICE_FIELDS } from '../public/js/core/schema.js';
import { PRESETS, randomConfig } from '../public/js/core/presets.js';
import { run } from '../public/js/core/engine.js';

/** Small seeded generator, so a failing configuration can be reproduced. */
export function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Test programs are single statements, so they start at the top of the file unless they say otherwise. */
export const preset = (id, overrides = {}) => ({ ...PRESETS.find((p) => p.id === id).config, entryPoint: 'top', ...overrides });

/** Every preset, every single-option change to every preset, and random designs. */
export function* configurations(randomCount, seed = 1) {
  for (const { config } of PRESETS) {
    yield config;
    for (const f of CHOICE_FIELDS) for (const o of f.options) if (o.value !== config[f.key]) yield { ...config, [f.key]: o.value };
  }
  const rnd = seeded(seed);
  for (let i = 0; i < randomCount; i++) yield randomConfig('', rnd);
}

/** Running `code` stops with an error in `phase` whose message matches. */
export const fails = (cfg, code, phase, message, line) => {
  const { error } = run(code, cfg);
  assert.ok(error, `expected an error from:\n${code}`);
  assert.equal(error.phase, phase, error.message);
  assert.match(error.message, message);
  if (line) assert.equal(error.line, line);
};

export const prints = (cfg, code, ...lines) => {
  const { error, output } = run(code, cfg);
  assert.equal(error, null, error?.message);
  assert.deepEqual(output, lines);
};
