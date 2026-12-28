import { applies, fieldOf, labelOf } from './schema.js';
import { canLink, canMonitor } from './lexer.js';

/** Any problem in a user's program. `phase` is syntax, link, check or runtime. */
export class PLError extends Error {
  constructor(message, loc, phase = 'runtime') {
    super(message);
    this.name = 'PLError';
    this.phase = phase;
    this.line = loc?.line ?? null;
    this.col = loc?.col ?? null;
  }
}

const FOREIGN = {
  match: 'matching', switch: 'matching', case: 'matching',
  try: 'errors', catch: 'errors', throw: 'errors', raise: 'errors', except: 'errors', rescue: 'errors',
  async: 'concurrency', await: 'concurrency', spawn: 'concurrency', actor: ['actorWord', 'concurrency'], receive: 'concurrency',
  struct: 'dataModel', class: 'dataModel', trait: ['traits', 'dataModel'], interface: 'dataModel', impl: ['traits', 'methodPlace', 'dataModel'], implements: ['methodPlace', 'dataModel'], extends: ['inheritance', 'dataModel'],
  type: ['variants', 'dataModel'], enum: ['variants', 'dataModel'], new: ['newWord', 'dataModel'], alias: 'typeAlias', newtype: 'typeAlias', opaque: 'fieldPrivacy', open: 'inheritance',
  let: 'varKeyword', var: 'varKeyword', val: 'varKeyword', const: 'varKeyword', mut: 'mutability',
  fn: 'fnKeyword', func: 'fnKeyword', function: 'fnKeyword', defn: 'fnKeyword', def: 'fnKeyword',
  pub: 'visibility', public: 'visibility', private: 'visibility',
  for: 'loops', while: 'loops', do: 'blocks', end: 'blocks', null: 'nullSafety', nil: 'nullSafety', None: 'nullSafety',
  from: 'importStyle', module: 'moduleUnit', test: 'testing',
  elif: 'elseIf', elsif: 'elseIf', guard: 'guards', unless: 'guards', loop: 'forever',
  defer: 'cleanup', using: 'cleanup', with: 'update', extern: 'ffi', macro: 'metaprogramming', defmacro: 'metaprogramming', comptime: 'metaprogramming',
  server: ['actorWord', 'actorForm'], supervisor: 'onCrash', registry: 'actorAddress', monitor: 'monitoring', link: 'monitoring', down: 'downStyle', reply: 'replyStyle', cast: 'messageSyntax', call: 'messageSyntax',
};

/** A word borrowed from another language deserves a better message than "unexpected token". */
export function foreignWordHint(word, cfg) {
  if (word === 'range' && cfg.rangeSyntax !== 'call') return `ranges in ${cfg.name} look like \`${cfg.blocks === 'sexpr' ? { inclusive: '(.. 1 3)', exclusive: '(..< 1 4)' }[cfg.rangeSyntax] : { inclusive: '1..3', exclusive: '1..<4' }[cfg.rangeSyntax]}\``;
  const key = Object.hasOwn(FOREIGN, word) ? [FOREIGN[word]].flat().find((k) => applies(k, cfg)) : null;
  if (!key) return null;
  // These two are words here as well, only not where this one stands.
  if ((word === 'monitor' && canMonitor(cfg)) || (word === 'link' && canLink(cfg))) return null;
  return `\`${word}\` is not a word in ${cfg.name}. ${fieldOf(key).label} is set to “${labelOf(key, cfg)}”`;
}

