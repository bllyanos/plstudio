import { PLError } from '../errors.js';
import { NONE, dict, tuple, variant } from '../values.js';

/**
 * Patterns for texts. All ways through a pattern are walked at the same time, character by character,
 * so a search takes time in proportion to the text, and no pattern can stop the page. What cannot be
 * done that way, like `\1` and `(?=...)`, does not exist in the language either.
 */

const MOST_STEPS = 20_000, DEEPEST = 100, MOST_TIMES = 1000;
const isWord = (c) => c !== undefined && /^\w$/.test(c);
const fold = (c) => { const l = c.toLowerCase(); return [...l].length === 1 ? l : c; };
const raise = (c) => { const u = c.toUpperCase(); return [...u].length === 1 ? u : c; };
const KINDS = { '{L}': /\p{Alphabetic}/u, '{Lu}': /\p{Uppercase}/u, '{Ll}': /\p{Lowercase}/u, '{N}': /\p{N}/u };

/** A pattern as a tree. A mistake says at which character it is. */
function parse(text) {
  const all = [...text], groups = [null];
  let at = 0, folds = false, lines = false, dots = false;
  const fail = (where, why) => { throw new PLError(`\`${text}\` is no pattern, at character ${where + 1}: ${why}`, null); };
  const take = (c) => { if (all[at] !== c) return false; at++; return true; };
  const one = (c) => ({ from: c, to: c });

  function either(depth) {
    if (depth > DEEPEST) fail(at, 'the groups are too deep');
    const before = [folds, lines, dots];
    const parts = [row(depth)];
    while (take('|')) parts.push(row(depth));
    [folds, lines, dots] = before;
    return parts.length === 1 ? parts[0] : { k: 'either', parts };
  }
  function row(depth) {
    const parts = [];
    while (at < all.length && all[at] !== '|' && all[at] !== ')') {
      const start = at, node = piece(depth);
      const times = { '*': [0, null], '+': [1, null], '?': [0, 1] }[all[at]] ?? (all[at] === '{' ? timesHere() : null);
      if (!times) { parts.push(node); continue; }
      at++;
      if (node.k === 'empty' || node.k === 'look') fail(start, 'there is nothing here to repeat');
      const isGreedy = !take('?');
      if (['*', '+', '?'].includes(all[at])) fail(at, `a second \`${all[at]}\` makes no sense here`);
      parts.push({ k: 'times', node, least: times[0], most: times[1], isGreedy });
    }
    return parts.length === 1 ? parts[0] : { k: parts.length ? 'all' : 'empty', parts };
  }
  /** `{2}`, `{2,}` or `{2,5}`, up to its last character. Nothing if it is only a bracket. */
  function timesHere() {
    const start = at, end = all.indexOf('}', at);
    const m = end === -1 ? null : /^(\d+)(,(\d*))?$/.exec(all.slice(at + 1, end).join(''));
    if (!m) return null;
    const least = Number(m[1]), most = m[2] === undefined ? least : m[3] === '' ? null : Number(m[3]);
    if (least > MOST_TIMES || most > MOST_TIMES) fail(start, `at most ${MOST_TIMES} times can be asked for`);
    if (most !== null && most < least) fail(start, `there is no number from ${least} to ${most}`);
    at = end;
    return [least, most];
  }
  function piece(depth) {
    const start = at, c = all[at++];
    const look = (what) => ({ k: 'look', what });
    if (c === '.') return { k: 'one', fits: dots ? () => true : (x) => x !== '\n' };
    if (c === '^') return look(lines ? 'lineStart' : 'start');
    if (c === '$') return look(lines ? 'lineEnd' : 'end');
    if (c === '[') return { k: 'one', fits: charClass(start) };
    if (c === '(') return group(start, depth);
    if (['*', '+', '?'].includes(c)) fail(start, 'there is nothing here to repeat');
    if (c === '\\') {
      const what = { b: 'edge', B: 'noEdge', A: 'start', z: 'end' }[all[at]];
      if (what) { at++; return look(what); }
      if (/^[1-9]$/.test(all[at] ?? '')) fail(start, 'a pattern cannot look back at what a group found');
      const item = escaped(start);
      return typeof item === 'function' ? { k: 'one', fits: item } : letter(item.from);
    }
    return letter(c);
  }
  const letter = (c) => { if (!folds) return { k: 'one', fits: (x) => x === c }; const low = fold(c); return { k: 'one', fits: (x) => fold(x) === low }; };

  function group(start, depth) {
    const before = [folds, lines, dots];
    let number = null;
    if (take('?')) {
      const isP = take('P');
      if (take('<')) {
        if (all[at] === '=' || all[at] === '!') fail(start, 'a pattern cannot look around, only at what it takes');
        const from = at;
        while (isWord(all[at])) at++;
        const name = all.slice(from, at).join('');
        if (!take('>') || !name || /^\d/.test(name)) fail(from, 'a group is named like `(?<year>...)`');
        if (groups.includes(name)) fail(from, `there are two groups with the name \`${name}\``);
        number = groups.push(name) - 1;
      } else if (isP) fail(start, 'a group is named like `(?<year>...)`');
      else if (all[at] === '=' || all[at] === '!') fail(start, 'a pattern cannot look around, only at what it takes');
      else {
        for (let isOn = true; ;) {
          const where = at, c = all[at++];
          if (c === undefined) fail(start, 'this group has no `)`');
          if (c === 'i') folds = isOn;
          else if (c === 'm') lines = isOn;
          else if (c === 's') dots = isOn;
          else if (c === '-' && isOn) isOn = false;
          else if (c === ':') break;
          else if (c === ')' && where > start + 2) return { k: 'empty' }; // for the rest of the group around it
          else fail(where, 'after `(?` there can be `:`, a name in `<>`, or the letters i, m and s');
        }
      }
    } else number = groups.push(null) - 1;
    const node = either(depth + 1);
    if (!take(')')) fail(start, 'this group has no `)`');
    [folds, lines, dots] = before;
    return number === null ? node : { k: 'group', number, node };
  }

  /** What stands behind a `\`: one character, or a check for several. */
  function escaped(start) {
    const c = all[at++];
    if (c === undefined) fail(start, 'after a `\\` there has to be something. The character itself is `\\\\`');
    const several = { d: /[0-9]/, w: /\w/, s: /[\s\x85]/ }[c.toLowerCase()];
    if (several) return c >= 'a' ? (x) => several.test(x) : (x) => !several.test(x);
    const simple = { n: '\n', r: '\r', t: '\t', 0: '\0' }[c];
    if (simple !== undefined) return one(simple);
    if (c === 'p' || c === 'P') {
      const name = /^\{(L|Lu|Ll|N)\}/.exec(all.slice(at, at + 4).join(''))?.[0];
      if (!name) fail(start, 'there is \\p{L} for letters, \\p{Lu} for capitals, \\p{Ll} for small letters and \\p{N} for numbers');
      at += name.length;
      return (x) => KINDS[name].test(x) === (c === 'p');
    }
    if (c === 'x' || c === 'u') {
      let digits;
      if (take('{')) { const end = all.indexOf('}', at); digits = all.slice(at, end === -1 ? undefined : end).join(''); at += [...digits].length + 1; } else { const n = c === 'x' ? 2 : 4; digits = all.slice(at, at + n).join(''); if (digits.length < n) digits = ''; at += n; }
      const code = /^[\da-fA-F]+$/.test(digits) ? parseInt(digits, 16) : -1;
      if (code < 0 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) fail(start, `\`\\${c}\` needs the number of a character, like \\x41 or \\u{1f600}`);
      return one(String.fromCodePoint(code));
    }
    if (/^[a-zA-Z0-9]$/.test(c)) fail(start, `\`\\${c}\` means nothing`);
    return one(c);
  }

  /** What stands behind a `[`. */
  function charClass(start) {
    const isNot = take('^'), items = [], first = at, isFolded = folds;
    for (;;) {
      const where = at, c = all[at++];
      if (c === undefined) fail(start, 'this `[` has no `]`');
      if (c === ']' && where > first) break;
      if (c === '[' && all[at] === ':') fail(where, 'classes like `[:alpha:]` do not exist here. Letters are \\p{L}');
      const item = c === '\\' ? escaped(where) : one(c);
      // A `-` at the end is only that.
      if (typeof item === 'function' || all[at] !== '-' || (all[at + 1] ?? ']') === ']') { items.push(item); continue; }
      const end = ++at, d = all[at++], to = d === '\\' ? escaped(end) : one(d);
      if (typeof to === 'function') fail(end, 'a range goes from one character to another');
      if (to.from.codePointAt(0) < item.from.codePointAt(0)) fail(end, `there is nothing from \`${item.from}\` to \`${to.from}\``);
      items.push({ from: item.from, to: to.from });
    }
    const has = (x) => items.some((i) => (typeof i === 'function' ? i(x) : x.codePointAt(0) >= i.from.codePointAt(0) && x.codePointAt(0) <= i.to.codePointAt(0)));
    return (x) => (has(x) || (isFolded && (has(fold(x)) || has(raise(x))))) !== isNot;
  }

  const tree = either(0);
  if (at < all.length) fail(at, 'this `)` closes nothing. The character itself is `\\)`');
  return { tree, groups, fail };
}

/** The steps of a pattern. `split` has two ways, the better one first. */
function stepsOf({ tree, fail }, isWhole) {
  const steps = [];
  const push = (step) => steps.push(step) - 1;
  const add = (node) => {
    if (steps.length > MOST_STEPS) fail(0, 'this pattern is too large');
    if (node.k === 'one' || node.k === 'look') push(node);
    else if (node.k === 'all') node.parts.forEach(add);
    else if (node.k === 'group') { push({ k: 'save', i: node.number * 2 }); add(node.node); push({ k: 'save', i: node.number * 2 + 1 }); } else if (node.k === 'either') {
      const ends = [];
      node.parts.forEach((n, i) => {
        if (i + 1 === node.parts.length) return add(n);
        const split = push({ k: 'split' });
        add(n);
        ends.push(push({ k: 'split' }));
        Object.assign(steps[split], { to: [split + 1, steps.length] });
      });
      for (const e of ends) steps[e].to = [steps.length];
    } else if (node.k === 'times') {
      const ways = (go, on) => (node.isGreedy ? [go, on] : [on, go]);
      if (node.most === null) {
        for (let i = 1; i < node.least; i++) add(node.node);
        const first = node.least === 0 ? push({ k: 'split' }) : null, again = steps.length;
        add(node.node);
        push({ k: 'split', to: ways(again, steps.length + 1) });
        if (first !== null) steps[first].to = ways(again, steps.length);
        return;
      }
      for (let i = 0; i < node.least; i++) add(node.node);
      const ends = [];
      for (let i = node.least; i < node.most; i++) { ends.push(push({ k: 'split' })); add(node.node); }
      for (const e of ends) steps[e].to = ways(e + 1, steps.length);
    }
  };
  if (isWhole) push({ k: 'look', what: 'start' });
  add(tree);
  if (isWhole) push({ k: 'look', what: 'end' });
  push({ k: 'done' });
  return steps;
}

class Pattern {
  constructor(text, isWhole) {
    const parsed = parse(text);
    this.groups = parsed.groups;
    this.steps = stepsOf(parsed, isWhole);
  }

  /** The first match from there on: where each group begins and ends. */
  find(chars, from = 0) {
    const { steps } = this;
    const looks = {
      start: (at) => at === 0, end: (at) => at === chars.length,
      lineStart: (at) => at === 0 || chars[at - 1] === '\n', lineEnd: (at) => at === chars.length || chars[at] === '\n',
      edge: (at) => isWord(chars[at - 1]) !== isWord(chars[at]), noEdge: (at) => isWord(chars[at - 1]) === isWord(chars[at]),
    };
    /** Follows a way until it needs a character, and all that split off. */
    const walk = (list, seen, start, at, slots) => {
      const stack = [[start, slots]];
      while (stack.length) {
        const [i, now] = stack.pop(), step = steps[i];
        if (seen[i]) continue;
        seen[i] = 1;
        if (step.k === 'split') for (const to of [...step.to].reverse()) stack.push([to, now]);
        else if (step.k === 'look') { if (looks[step.what](at)) stack.push([i + 1, now]); } else if (step.k === 'save') { const next = [...now]; next[step.i] = at; stack.push([i + 1, next]); } else list.push([i, now]);
      }
    };
    let now = [], seen = new Uint8Array(steps.length), found = null;
    for (let at = from; ; at++) {
      if (!found) walk(now, seen, 0, at, [at]);
      else if (!now.length) return found;
      const then = [], seenThen = new Uint8Array(steps.length), c = chars[at];
      for (const [i, slots] of now) {
        if (steps[i].k === 'done') { found = [...slots]; found[1] = at; break; } // all others are worse
        if (c !== undefined && steps[i].fits(c)) walk(then, seenThen, i + 1, at + 1, slots);
      }
      if (c === undefined) return found;
      now = then;
      seen = seenThen;
    }
  }
  test(text) { return this.find([...text]) !== null; }

  /** All matches, one after the other. An empty one does not stand right behind another. */
  all(chars) {
    const out = [];
    for (let at = 0, last = -1; at <= chars.length;) {
      const found = this.find(chars, at);
      if (!found) break;
      const [from, to] = found;
      at = from === to ? to + 1 : to;
      if (from === to && to === last) continue;
      last = to;
      out.push(found);
    }
    return out;
  }
}

const kept = new Map();
export function patternOf(text, isWhole = false) {
  const key = `${isWhole}${text}`;
  if (!kept.has(key)) {
    if (kept.size > 200) kept.clear();
    kept.set(key, new Pattern(text, isWhole));
  }
  return kept.get(key);
}

const part = (chars, found, g) => (found[g * 2 + 1] === undefined || found[g * 2] === undefined ? null : chars.slice(found[g * 2], found[g * 2 + 1]).join(''));
/** What stands instead of a match: `$1`, `${name}`, and `$$` for the sign itself. */
const filled = (p, chars, found, by) => by.replace(/\$(?:(\$)|\{([^}]*)\}|(\d*))/g, (_, sign, inside, digits) => {
  if (sign) return '$';
  const name = inside ?? digits;
  if (!name) throw new PLError('a `$` stands for a group, like `$1`. The sign itself is `$$`', null);
  const g = /^\d+$/.test(name) && Number(name) < p.groups.length ? Number(name) : p.groups.indexOf(name);
  if (g === -1) throw new PLError(`the pattern has no group \`${name}\``, null);
  return part(chars, found, g) ?? '';
});

/** What stands between the matches, and after them. */
function between(p, chars, make) {
  let at = 0;
  const all = p.all(chars).map((found) => { const before = chars.slice(at, found[0]).join(''); at = found[1]; return make(before, found); });
  return [all, chars.slice(at).join('')];
}

export const regexNatives = (made) => {
  const matched = (rt, p, chars, found, loc) => {
    const groups = p.groups.map((name, g) => [name, part(chars, found, g)]).slice(1);
    return made(rt, 'regex', 'Match', { text: part(chars, found, 0), groups: groups.map(([, s]) => (s === null ? NONE : variant('Some', s))), names: dict(groups.filter(([name, s]) => name && s !== null), rt.how) }, loc);
  };
  const on = (fn) => (rt, [text, pattern, by], loc) => fn(rt, patternOf(pattern), [...text], loc, by);
  return {
    'regex.matches': (rt, [text, pattern]) => { patternOf(pattern); return patternOf(pattern, true).test(text); },
    'regex.contains': (rt, [text, pattern]) => patternOf(pattern).test(text),
    'regex.find': on((rt, p, chars, loc) => { const found = p.find(chars); return found ? variant('Some', matched(rt, p, chars, found, loc)) : NONE; }),
    'regex.find_all': on((rt, p, chars, loc) => p.all(chars).map((f) => matched(rt, p, chars, f, loc))),
    'regex.replace': on((rt, p, chars, loc, by) => { const [all, rest] = between(p, chars, (before, f) => before + filled(p, chars, f, by)); return all.join('') + rest; }),
    'regex.parts': on((rt, p, chars, loc) => { const [all, rest] = between(p, chars, (before, f) => tuple([before, matched(rt, p, chars, f, loc)])); return tuple([all, rest]); }),
    'regex.split': on((rt, p, chars) => { const [all, rest] = between(p, chars, (before) => before); return [...all, rest]; }),
    'regex.escape': (rt, [text]) => text.replace(/[!-/:-@[-^`{-~]/g, '\\$&'),
    'regex.check': (rt, [text], loc) => { try { patternOf(text); return rt.outcome(null, undefined, loc); } catch (e) { if (e instanceof PLError) return variant('Err', e.message); throw e; } },
  };
};
