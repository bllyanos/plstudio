/** Helpers for walking and presenting syntax trees. */

export function countNodes(value) {
  if (Array.isArray(value)) return value.reduce((n, v) => n + countNodes(v), 0);
  if (!value || typeof value !== 'object') return 0;
  return (value.type ? 1 : 0) + Object.values(value).reduce((n, v) => n + countNodes(v), 0);
}

export function typeToString(t) {
  if (!t) return 'unknown';
  const args = (t.args ?? []).map(typeToString);
  if (t.name === 'Function' && args.length) return `fn(${args.slice(0, -1).join(', ')}) -> ${args.at(-1)}`;
  const base = t.name === 'Tuple' ? `(${args.join(', ')})` : args.length ? `${t.name}<${args.join(', ')}>` : t.name;
  return `${t.borrow ? '&' : ''}${base}${t.nullable ? '?' : ''}`;
}

const HIDDEN = new Set(['loc', 'implicit']);

/** Whether a type stands here, and nothing with a value. The `to` of a range is a value. */
export const holdsType = (node, key) => key === 'ann' || key === 'ret' || (key === 'to' && node.type === 'AliasDecl');

/** The tree as people want to read it: no positions, types as text, no empty noise. */
export function presentAst(value, key = '', parent = {}) {
  if (Array.isArray(value)) return value.map((v) => presentAst(v));
  if (typeof value === 'bigint') return String(value);
  if (value?.k === 'float' || value?.k === 'char') return value.v;
  if (value?.k === 'bytes') return [...value.data];
  if (!value || typeof value !== 'object') return value;
  if (holdsType(parent, key) && value.name) return typeToString(value);
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (HIDDEN.has(k) || v === null || v === undefined || (k === 'mutable' && !v) || (k === 'async' && !v) || (k === 'borrow' && !v)) continue;
    out[{ ann: 'annotation', ret: 'returns', vis: 'visibility' }[k] ?? k] = presentAst(v, k, value);
  }
  return out;
}

/** Root object for the AST panel: the program plus the decisions that shaped it. */
export function astDocument(program, cfg) {
  return {
    type: 'Program',
    language: cfg.name,
    typeSystem: `${cfg.typing}, ${cfg.compatibility}`,
    memory: cfg.memory,
    body: presentAst(program.body),
  };
}

/** `x |> f()?` is `f(x)?`: the value goes in first. Gives nothing if there is no `?`. */
export const failingStep = (pipe) => (pipe.right.type === 'Propagate' ? { ...pipe.right, value: { ...pipe, right: pipe.right.value } } : null);
