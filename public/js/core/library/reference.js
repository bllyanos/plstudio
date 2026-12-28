import { Printer } from '../printer.js';
import { actorKeyword } from '../lexer.js';
import { sourceModule, sourceNames } from './index.js';
import { SOURCES } from './sources.js';

/**
 * The library for services as the specification has it. It is made from the sources, so it says the same as
 * the comments in there, and it is spelled as the design wants it.
 */

/** How something is declared, without what stands inside a function or a server. */
export function signatureOf(n, cfg, isShown = () => true) {
  const p = new Printer(new Map(), cfg);
  if (n.type === 'Fn' || n.type === 'ExternDecl') return p.signature(n);
  if (n.type === 'ServerDecl') return [p.modified(n.vis, `${actorKeyword(cfg)} ${n.name}${p.inputs(n)}`), ...n.handlers.filter(isShown).map((m) => p.indent(p.accepts(m)))].join('\n');
  if (n.type === 'Let') return n.names.join(', ');
  return p.statement(n);
}

/** Lines of an example that only make it run are for tests. */
const shown = (lines) => lines.filter((l) => !l.startsWith('#|')).join('\n').trim();
/** What a file says about itself, before anything else. */
const introduction = (text) => { const lines = text.split('\n'); const end = lines.findIndex((l) => !/^#(?!#)/.test(l)); return shown(lines.slice(0, end === -1 ? undefined : end).map((l) => l.replace(/^# ?/, ''))); };

/** A version of a function that says nothing itself belongs to the one before it. */
const together = (rows) => rows.reduce((out, r) => { if (r.about || !out.length) out.push(r); else out.at(-1).text += `\n${r.text}`; return out; }, []);

/** Every module, with its types and servers, and its functions. */
export const referenceOf = (cfg) => sourceNames().map((name) => {
  const { body, docs } = sourceModule(name);
  const all = body.filter((n) => n.vis === 'pub');
  const inside = (n) => { const next = Math.min(Infinity, ...body.map((x) => x.loc?.line).filter((l) => l > n.loc.line)); return docs.filter((d) => d.line > n.loc.line && d.line < next); };
  const isFn = (n) => n.type === 'Fn' || n.type === 'ExternDecl' || n.type === 'Let';
  return {
    title: name, pack: null, about: introduction(SOURCES[name]),
    types: all.filter((n) => !isFn(n)).map((n) => {
      const parts = inside(n), lines = new Set(parts.map((d) => d.line));
      return { text: signatureOf(n, cfg, (m) => lines.has(m.loc.line)), about: [n.docs, ...parts.map((d) => `- \`${d.name}\`: ${d.text}`)].join('\n').trim() };
    }),
    rows: together(all.filter(isFn).map((n) => ({ text: signatureOf({ ...n, vis: null }, cfg), about: n.docs.trim() }))),
  };
});
