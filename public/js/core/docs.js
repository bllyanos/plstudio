import { applies } from './schema.js';
import { commentPrefix, docBlock, docPrefix } from './lexer.js';

/**
 * How a program is described: from what a comment says to the lines in the file.
 * A Comment node with `doc` describes the declaration below it, and one with `module` the
 * whole file. `params`, `returns` and `example` are what the design has a form for.
 */

const isFormatted = (cfg) => cfg.docComments !== 'none' && cfg.docFormat === 'markdown';

/** What the comment says, line by line. `write` prints an expression, `local` a name. */
function linesOf(node, cfg, { write, local }) {
  const out = node.text.split('\n');
  const { params = [], returns, example } = node;
  const code = (s) => (isFormatted(cfg) ? `\`${s}\`` : s);
  const style = applies('docParams', cfg) ? cfg.docParams : 'prose';
  if (params.length || returns) {
    if (style === 'prose') {
      out.push(...params.map((p) => `${code(local(p.name))} is ${p.about}.`));
      if (returns) out.push(`Returns ${returns}.`);
    } else if (style === 'tags') {
      out.push('', ...params.map((p) => `@param ${local(p.name)} ${p.about}`));
      if (returns) out.push(`@returns ${returns}`);
    } else {
      const title = (s) => (isFormatted(cfg) ? `# ${s}` : `${s}:`);
      const item = (s) => (isFormatted(cfg) ? `- ${s}` : `  ${s}`);
      if (params.length) out.push('', title('Arguments'), ...params.map((p) => item(`${code(local(p.name))}: ${p.about}`)));
      if (returns) out.push('', title('Returns'), item(returns));
    }
  }
  if (example) {
    const [call, result] = example.map(write);
    const lines = cfg.docExamples === 'tested' ? [`${call}  ${commentPrefix(cfg)} => ${result}`] : [call];
    out.push('');
    if (style === 'tags') out.push('@example');
    out.push(...(isFormatted(cfg) ? ['```', ...lines, '```'] : lines.map((l) => `  ${l}`)));
  }
  return out;
}

/** The comment as it stands in a file. */
export function printComment(node, cfg, printers) {
  const prefixed = (sign, lines) => lines.map((l) => `${sign} ${l}`.trimEnd()).join('\n');
  if (!node.doc && !node.module) return prefixed(commentPrefix(cfg), node.text.split('\n'));
  const lines = linesOf(node, cfg, printers);
  if (cfg.docComments === 'block') {
    const { open, line, close } = docBlock(cfg);
    return lines.length === 1 ? `${open} ${lines[0]} ${close}` : [open, ...lines.map((l) => `${line}${l}`.trimEnd()), close === '*/' ? ` ${close}` : close].join('\n');
  }
  if (cfg.docComments === 'attribute') {
    const word = node.module ? '@moduledoc' : '@doc';
    return lines.length === 1 && !/["\\]/.test(lines[0]) ? `${word} "${lines[0]}"` : `${word} """\n${lines.join('\n')}\n"""`;
  }
  return prefixed(node.module ? commentPrefix(cfg) : docPrefix(cfg), lines);
}
