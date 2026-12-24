import { PLError } from './errors.js';

/**
 * Macros work on syntax trees: a call is replaced by the body of the macro, with the
 * arguments put in unevaluated. Names the body introduces get a mark of their own, so
 * they never clash with names around the call.
 */
const MAX_DEPTH = 50;

export function expandMacros(program) {
  const macros = new Map();
  for (const node of program.body) {
    if (node.type !== 'MacroDecl') continue;
    if (macros.has(node.name)) throw new PLError(`the macro \`${node.name}\` is defined twice`, node.loc, 'syntax');
    macros.set(node.name, node);
  }
  let uses = 0;

  /** The macro a node calls. In S-expressions a use looks like any other call. */
  const calledBy = (node) => (node.type === 'MacroCall' ? node.name : node.type === 'Call' && node.callee.type === 'Ident' && macros.has(node.callee.name) ? node.callee.name : null);

  function visit(node, depth) {
    if (Array.isArray(node)) return node.map((n) => visit(n, depth));
    if (!node || typeof node !== 'object' || node.k) return node;
    const name = calledBy(node);
    if (!name) return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === 'loc' ? value : visit(value, depth)]));
    const macro = macros.get(name);
    if (!macro) throw new PLError(`there is no macro called \`${name}\` in this file`, node.loc, 'syntax');
    if (node.args.length !== macro.params.length) throw new PLError(`the macro \`${name}\` takes ${macro.params.length} argument${macro.params.length === 1 ? '' : 's'}, got ${node.args.length}`, node.loc, 'syntax');
    if (depth > MAX_DEPTH) throw new PLError(`the macro \`${name}\` keeps expanding into itself`, node.loc, 'syntax');
    const body = fill(macro, node.args, node.loc, ++uses);
    return visit(body.length === 1 && body[0].type !== 'Let' ? body[0] : { type: 'Block', body, loc: node.loc }, depth + 1);
  }

  return { ...program, body: program.body.filter((n) => n.type !== 'MacroDecl').map((n) => visit(n, 0)) };
}

/** The names a macro body introduces itself. */
function introduced(node, out = new Set()) {
  if (Array.isArray(node)) node.forEach((n) => introduced(n, out));
  else if (node && typeof node === 'object') {
    if (node.type === 'Let') node.names.forEach((n) => out.add(n));
    if (node.type === 'Lambda') node.params.forEach((n) => out.add(n));
    if (['ForIn', 'Collect', 'PBind', 'PWhole', 'Using', 'Try'].includes(node.type)) [node.name, node.index].filter(Boolean).forEach((n) => out.add(n));
    Object.values(node).forEach((v) => introduced(v, out));
  }
  return out;
}

function fill(macro, args, loc, use) {
  const own = introduced(macro.body);
  const values = new Map(macro.params.map((p, i) => [p, args[i]]));
  const fresh = (name) => (own.has(name) && !values.has(name) ? `${name}\u00b7${use}` : name);
  const copy = (node) => {
    if (Array.isArray(node)) return node.map((n) => (typeof n === 'string' ? fresh(n) : copy(n)));
    if (!node || typeof node !== 'object' || node.k) return node;
    if (node.type === 'Ident' && values.has(node.name)) return values.get(node.name);
    const out = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === 'loc' ? loc : copy(value)]));
    if (['Ident', 'ForIn', 'Collect', 'PBind', 'PWhole', 'Using', 'Try'].includes(node.type)) for (const key of ['name', 'index']) if (typeof node[key] === 'string') out[key] = fresh(node[key]);
    return out;
  };
  return copy(macro.body);
}
