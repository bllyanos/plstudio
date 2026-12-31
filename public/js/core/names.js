import { patternSizes, versionsOf } from './patterns.js';
import { PLError } from './errors.js';
import { commentPrefix } from './lexer.js';

/**
 * Finds names that get a value nobody reads. Most are leftovers, but one kind is a mistake: in a
 * language without a word for declaring, `total = total + n` inside a loop makes a second `total`.
 * This only looks at the tree, so it works without types as well.
 */
class Block {
  constructor(parent, isFunction = false) { this.names = new Map(); this.parent = parent; this.isFunction = isFunction; }
  find(name) { for (let b = this; b; b = b.parent) { const found = b.names.get(name); if (found) return found; } return null; }
  /** Assigning never reaches out of a function. */
  findLocal(name) { for (let b = this; b; b = b.parent) { const found = b.names.get(name); if (found || b.isFunction) return found ?? null; } return null; }
}

const BLOCKS = new Set(['body', 'then', 'else', 'handler']);
const bindings = (p) => (p.type === 'PBind' ? [p] : p.type === 'POr' ? bindings(p.items[0]) : p.type === 'PWhole' ? [...bindings(p.pattern), { name: p.name, loc: p.nameLoc ?? p.loc }] : [...(p.args ?? []), ...(p.fields ?? []).map((f) => f.pattern), ...(p.items ?? []), ...(p.rest ? [p.rest] : [])].flatMap(bindings));

/** Whether a comment at the end of a line allows a name nobody uses, instead of `_` before the name. */
export const ignoresByComment = (cfg) => cfg.unusedName === 'error' && cfg.unusedMark === 'comment';
/** That comment, which a reason can follow. */
export const ignoreMark = (cfg) => `${commentPrefix(cfg)} --ignore`;
const ignoredLines = (tokens) => new Set(tokens.filter((t) => t.type === 'comment' && /(^|[^\w-])--ignore(?![\w-])/.test(t.value)).map((t) => t.line));

export function unusedNames(program, cfg, tokens = []) {
  const found = [];
  const byComment = ignoresByComment(cfg);
  const ignored = byComment ? ignoredLines(tokens) : new Set();
  const changes = cfg.mutability === 'mutable_default';

  const report = (name, entry) => {
    if (entry.used || (byComment ? name === '_' || ignored.has(entry.loc?.line) : name.startsWith('_')) || name.includes('\u00b7')) return;
    const hides = entry.hides?.loc ? `. It shadows the \`${name}\` of line ${entry.hides.loc.line}, which keeps its value` : '';
    found.push(new PLError(`\`${name}\` is never used${hides || (byComment ? `. Take it out, write \`_\` for it, or end the line with \`${ignoreMark(cfg)}\`` : '. If that is meant, write _ or start the name with it')}`, entry.loc, 'check'));
  };
  const declare = (block, name, loc, { used = false, mutable = changes, state = false } = {}) => {
    const before = block.names.get(name);
    if (before) report(name, before);
    block.names.set(name, { loc, used, mutable, state, hides: before ? null : block.findLocal(name) });
  };
  const close = (block) => { for (const [name, entry] of block.names) report(name, entry); };
  /** Runs `inside` with a block of its own, and looks at its names once it is over. */
  const within = (parent, inside, isFunction = false) => { const block = new Block(parent, isFunction); inside(block); close(block); };
  const given = (block, names) => { for (const name of names) declare(block, name, null, { used: true }); };
  const all = (list, block) => { for (const node of list) walk(node, block); };

  /** A handler reaches the state around it, so it is no function of its own. */
  function method(node, parent, isFunction = true) {
    for (const p of node.params ?? []) walk(p.default, parent);
    within(parent, (block) => {
      given(block, ['self', 'this', ...(versionsOf(node) ? [] : node.params ?? []).map((p) => p.name)]);
      all(node.body ?? [], block);
    }, isFunction);
  }

  function arm(node, parent) {
    within(parent, (block) => {
      // A name that stands for a whole argument is a parameter, and those may be there for others.
      for (const p of node.patterns ?? []) if (p.type === 'PBind') given(block, [p.name]);
      for (const p of [node.pattern ?? node.patterns.filter((x) => x.type !== 'PBind')].flat()) for (const b of bindings(p)) declare(block, b.name, b.loc ?? node.loc);
      for (const p of node.patterns ?? [node.pattern]) all(patternSizes(p), block);
      walk(node.when, block);
      if (Array.isArray(node.body)) all(node.body, block); else walk(node.body, block);
    });
  }

  function walk(node, block) {
    if (!node || typeof node !== 'object' || node.k) return;
    if (Array.isArray(node)) { all(node, block); return; }
    switch (node.type) {
      case 'Ident': { const entry = block.find(node.name); if (entry) entry.used = true; return; }
      case 'Let': {
        walk(node.value, block);
        if (node.pattern) { for (const b of bindings(node.pattern)) declare(block, b.name, b.loc ?? node.loc, { mutable: changes || Boolean(node.mutable) }); return; }
        for (const name of node.names) {
          const known = node.names.length === 1 ? block.findLocal(name) : null;
          if (known?.state || (known?.mutable && node.implicit)) continue; // this gives a new value to the name that exists
          declare(block, name, node.loc, { mutable: changes || Boolean(node.mutable) });
        }
        return;
      }
      case 'Assign': walk(node.value, block); if (node.target.type !== 'Ident') walk(node.target, block); return;
      case 'Construct': { const entry = block.find(node.name); if (entry) entry.used = true; walk(node.args, block); return; }
      case 'Fn': case 'Handler': given(block, node.type === 'Fn' && block.parent ? [node.name] : []); method(node, block); return;
      case 'ActorDecl': method({ ...node, params: [] }, block); return;
      case 'Lambda': within(block, (inner) => { if (node.isSplit) for (const p of node.params) declare(inner, p, node.loc); else given(inner, node.params); all(node.parts ?? [], inner); if (node.body.type === 'Block') all(node.body.body, inner); else walk(node.body, inner); }); return;
      case 'Versions': case 'Match': case 'Receive':
        walk(node.subject, block);
        for (const a of node.arms) arm(a, block);
        if (node.after) { walk(node.after.ms, block); within(block, (inner) => all(node.after.body, inner)); }
        return;
      case 'ForIn': walk(node.iter, block); within(block, (inner) => { for (const name of [node.index, node.name]) if (name) declare(inner, name, node.loc); all(node.body, inner); }); return;
      case 'Collect': walk(node.iter, block); within(block, (inner) => { declare(inner, node.name, node.loc); walk(node.cond, inner); walk(node.body, inner); }); return;
      case 'CFor': within(block, (inner) => { walk(node.init, inner); walk(node.cond, inner); within(inner, (body) => all(node.body, body)); walk(node.step, inner); }); return;
      case 'Using': walk(node.value, block); within(block, (inner) => { given(inner, [node.name]); all(node.body, inner); }); return;
      case 'Try': within(block, (inner) => all(node.body, inner)); within(block, (inner) => { given(inner, [node.name]); all(node.handler, inner); }); return;
      case 'ServerDecl': case 'SupervisorDecl':
        within(block, (inner) => {
          given(inner, node.params.map((p) => p.name));
          for (const s of node.state ?? []) declare(inner, s.name, null, { used: true, state: true });
          walk((node.state ?? []).map((s) => s.value), inner);
          for (const h of node.handlers ?? []) method(h, inner, false);
          for (const c of node.children ?? []) { walk(c.value, inner); walk(c.address, inner); }
        }, true);
        return;
      case 'TypeDecl': case 'ImplDecl':
        for (const f of node.fields ?? node.variants?.flatMap((v) => v.fields) ?? []) walk(f.default, block);
        for (const m of node.methods ?? []) method(m, block);
        return;
      case 'AliasDecl': case 'TraitDecl': case 'ProtocolDecl': case 'RegistryDecl': case 'ExternDecl': case 'AnnotationDecl': return;
      default:
        for (const [key, value] of Object.entries(node)) {
          if (key === 'loc' || key === 'ann' || key === 'pattern') continue;
          if (Array.isArray(value) && BLOCKS.has(key)) within(block, (inner) => all(value, inner));
          else if (value && typeof value === 'object') walk(value, block);
        }
    }
  }

  // Functions can stand above the values they use, so those are looked at last.
  const top = new Block(null, true);
  const own = program.all.filter((n) => !n.inLibrary);
  const later = (node) => node.type === 'Fn' || node.type.endsWith('Decl');
  for (const node of own.filter((n) => !later(n))) walk(node, top);
  for (const node of own.filter(later)) walk(node, top);
  for (const t of program.tests) within(top, (block) => all(t.body, block), true);
  // A constant may be there for later, or for another module. In a script it is a name like any other.
  if (cfg.entryPoint === 'top' && program.modules === 1) close(top);
  return found.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
}
