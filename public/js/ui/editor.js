import { fill, h } from './dom.js';
import { highlightLines } from './highlight.js';

const count = (items) => items.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());
const take = (bag, x) => { const n = bag.get(x) ?? 0; if (n) bag.set(x, n - 1); return n > 0; };

/** Marks the tokens that are new, by pairing each new line with the old line it replaced. */
function markChanges(rows, before) {
  const old = count(before);
  const fresh = rows.filter((r) => !take(old, r.textContent) && r.textContent.trim());
  const gone = before.filter((t) => take(old, t));
  fresh.forEach((row, i) => {
    const had = count(gone[i]?.match(/[\w-]+|[^\s\w]+/g) ?? []);
    const tokens = [...row.children].filter((t) => !take(had, t.textContent));
    for (const t of tokens.length ? tokens : row.children) t.classList.add('changed');
  });
}

/**
 * A code editor made of a transparent textarea over highlighted lines. Both sit in
 * the same grid cell and share one scroll container, so they cannot drift apart.
 */
export function createEditor({ onInput, onRun }) {
  const lines = h('pre.code-lines', { 'aria-hidden': 'true' });
  const input = h('textarea.code-input', {
    'aria-label': 'Sample program. Press Escape to leave the editor.', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off',
    oninput: () => onInput(input.value),
    onkeydown: (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onRun(); return; }
      if (e.key === 'Escape') { input.blur(); return; }
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); insert(unit); return; }
      if (e.key === 'Enter' && !e.shiftKey) {
        const before = input.value.slice(0, input.selectionStart);
        const indent = /(?:^|\n)([ \t]*)[^\n]*$/.exec(before)[1];
        const deeper = /(?:[{(:[]|=>|\bdo)[ \t]*$/.test(before) ? unit : '';
        if (indent || deeper) { e.preventDefault(); insert(`\n${indent}${deeper}`); }
      }
    },
  });
  let unit = '  ', previous = [];

  /** execCommand keeps the browser's own undo history working. */
  const insert = (text) => {
    if (!document.execCommand('insertText', false, text)) { input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end'); onInput(input.value); }
  };

  const scroll = h('div.code-scroll', null, h('div.code-stack', null, lines, input));
  return {
    el: scroll,
    /** Scrolls a line to the top and puts the cursor there. */
    goTo(line) {
      const row = lines.children[line - 1];
      if (!row) return;
      scroll.scrollTo({ top: row.offsetTop - lines.offsetTop, left: 0 });
      const at = input.value.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
      input.focus({ preventScroll: true });
      input.setSelectionRange(at, at);
    },
    /** @param {{flash?: boolean, headers?: number[]}} options flash marks what differs from the last render; headers are the lines that name a file */
    render(source, tokens, error, { indentUnit, minor = false, flash = false, headers = [] }) {
      unit = indentUnit;
      const rows = highlightLines(tokens);
      if (flash) markChanges(rows, previous);
      previous = rows.map((r) => r.textContent);
      for (const line of headers) rows[line - 1]?.classList.add('file-header');
      if (error?.line) rows[Math.min(error.line, rows.length) - 1]?.classList.add(minor ? 'has-warning' : 'has-error');
      fill(lines, rows);
      if (input.value !== source) input.value = source;
    },
  };
}
