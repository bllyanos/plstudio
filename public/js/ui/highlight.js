import { h } from './dom.js';

/** Splits a token stream into rendered lines, colored by the lexer's own classification. */
export function highlightLines(tokens) {
  const lines = [h('span.line')];
  tokens.forEach((t, i) => {
    if (t.type === 'whitespace') {
      t.value.split('\n').forEach((part, k) => {
        if (k > 0) lines.push(h('span.line'));
        if (part) lines.at(-1).append(part);
      });
      return;
    }
    const isCall = t.type === 'ident' && tokens[i + 1]?.value === '(';
    lines.at(-1).append(h('span', { class: `tok-${t.type}${isCall ? ' tok-call' : ''}${t.error ? ' tok-error' : ''}` }, t.value));
  });
  return lines;
}

/** Colors for the grammar view: rule names, terminals, comments and operators. */
export function highlightEbnf(text) {
  const out = [];
  const pattern = /(\(\*[\s\S]*?\*\))|("[^"]*"|'[^']*')|^([a-z_]+)(?=\s*=)|([A-Za-z_]+)|([^\sA-Za-z_"']+)|(\s+)/gm;
  for (const [, note, terminal, rule, name, symbol, space] of text.matchAll(pattern)) {
    if (space) out.push(space);
    else out.push(h('span', { class: note ? 'tok-comment' : terminal ? 'tok-string' : rule ? 'tok-keyword' : name ? 'tok-ident' : 'tok-operator' }, note ?? terminal ?? rule ?? name ?? symbol));
  }
  return out;
}

export function highlightJson(text) {
  const out = [];
  for (const [part, key, string, literal] of text.matchAll(/("(?:\\.|[^"\\])*")(?=\s*:)|("(?:\\.|[^"\\])*")|\b(true|false|null|-?\d+(?:\.\d+)?)\b|[^"\w]+|\w+/g)) {
    out.push(key ? h('span.tok-type', null, key) : string ? h('span.tok-string', null, string) : literal ? h('span.tok-number', null, literal) : part);
  }
  return out;
}
