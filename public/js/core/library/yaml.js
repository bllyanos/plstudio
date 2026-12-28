import { Digits, TOO_DEEP, tooBig, wrongAt } from '../formats.js';
import { float, format } from '../values.js';

/**
 * YAML 1.2 with its core schema, so `no` is a text and `0o14` is 12. Tags of programs and keys that
 * are no simple values have no place in a Json, and are mistakes. It says the same about a mistake as
 * the language itself.
 */

const DEEPEST = 128;
/** How many values aliases may add. A few lines could stand for billions otherwise. */
const MOST_COPIES = 1_000_000;

const isBlank = (c) => c === undefined || c === ' ' || c === '\t' || c === '\n';
const isIn = (c, all) => c !== undefined && all.includes(c);
const NO_TYPE = "this is not what `%` says";
const TAGS = ['str', 'map', 'seq', 'null', 'bool', 'int', 'float'];
const kindOf = (v) => (v === null ? 'null' : typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? 'str' : Array.isArray(v) ? 'seq' : v instanceof Map ? 'map' : /^-?\d+$/.test(v.text) ? 'int' : 'float');
const size = (v) => 1 + (Array.isArray(v) ? v.reduce((n, x) => n + size(x), 0) : v instanceof Map ? [...v.values()].reduce((n, x) => n + size(x), 0) : 0);
const numberOf = (x) => new Digits(Number.isNaN(x) ? 'nan' : x === Infinity ? 'inf' : x === -Infinity ? '-inf' : format(float(x)));

/** What a text without quotes stands for. `bad` is called with a number that is too large. */
function meaning(s, bad) {
  if (['', '~', 'null', 'Null', 'NULL'].includes(s)) return null;
  if (['true', 'True', 'TRUE'].includes(s)) return true;
  if (['false', 'False', 'FALSE'].includes(s)) return false;
  if (['.nan', '.NaN', '.NAN'].includes(s)) return new Digits('nan');
  const whole = (n) => (BigInt.asIntN(64, n) === n ? new Digits(String(n)) : bad(tooBig(s)));
  if (/^(0x[\da-fA-F]+|0o[0-7]+)$/.test(s)) return whole(BigInt(s));
  if (/^[+-]?\.(inf|Inf|INF)$/.test(s)) return new Digits(s.startsWith('-') ? '-inf' : 'inf');
  if (/^[+-]?\d+$/.test(s)) return whole(s.startsWith('-') ? -BigInt(s.slice(1)) : BigInt(s.replace('+', '')));
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return s;
  return Number.isFinite(Number(s)) ? numberOf(Number(s)) : bad(`${s} does not fit in a Float`);
}

/** The position after a text in quotes, if it ends on this line. */
function afterQuoted(line, start) {
  const mark = line[start];
  for (let i = start + 1; i < line.length; i++) {
    if (line[i] === '\\' && mark === '"') i++;
    else if (line[i] === mark && mark === "'" && line[i + 1] === mark) i++;
    else if (line[i] === mark) return i + 1;
  }
  return null;
}

/** All documents in a text. A mistake is an error that `asResult` turns into a Result. */
export function parseYaml(text) {
  const src = text.replace(/\r\n?/g, '\n');
  const top = src.startsWith('\ufeff') ? 1 : 0;
  let at = top, depth = 0, copies = 0, anchors = new Map();

  const bad = (why, where = at) => { throw wrongAt(src, where, why); };
  const lineStart = (i) => (i === 0 ? 0 : Math.max(src.lastIndexOf('\n', i - 1) + 1, Math.min(top, i)));
  const lineEnd = (i) => { const end = src.indexOf('\n', i); return end === -1 ? src.length : end; };
  const column = () => at - lineStart(at);
  const isFirst = () => /^ *$/.test(src.slice(lineStart(at), at));
  /** Whether `---` or `...` stands at the start of a line here. */
  const isMarker = (i) => (src.startsWith('---', i) || src.startsWith('...', i)) && isBlank(src[i + 3]) && lineStart(i) === i;
  const isEnd = () => at >= src.length || isMarker(at);
  const isDash = () => src[at] === '-' && isBlank(src[at + 1]);
  const isQuestion = () => src[at] === '?' && isBlank(src[at + 1]);
  const spaces = () => { while (src[at] === ' ' || src[at] === '\t') at++; };
  /** How many spaces stand at the start of this line. Tabs do not count. */
  const lead = (i) => /^ */.exec(src.slice(lineStart(i), lineEnd(i)))[0].length;

  /** Goes to the next thing, over line ends and comments. Says whether that is on another line. */
  function skip() {
    for (let crossed = false; ;) {
      spaces();
      if (src[at] === '#') {
        if (at > 0 && !isBlank(src[at - 1]) && lineStart(at) !== at) bad('a comment needs a space before it');
        at = lineEnd(at);
      } else if (src[at] === '\n') { at++; crossed = true; } else return crossed;
    }
  }
  /** Checks that nothing but a comment is left on this line. */
  function endLine() {
    const start = at;
    spaces();
    if (at >= src.length || src[at] === '\n' || (src[at] === '#' && at > start)) return;
    if (src[at] === ':' && isBlank(src[at + 1])) bad('a key of several lines, or one after another on the same line, is not possible here');
    bad('this does not belong to the value before it');
  }

  function stream() {
    const all = [];
    let isClosed = true; // by `...`, or nothing came yet
    for (;;) {
      const from = at;
      skip();
      if (at >= src.length) return all;
      let hasDirectives = false;
      while (src[at] === '%' && lineStart(at) === at) {
        if (!isClosed) bad('a line with `%` needs `...` before it');
        const line = src.slice(at, lineEnd(at));
        if (/^%YAML(?![^ \t])/.test(line)) {
          if (hasDirectives || !/^%YAML[ \t]+1\.\d+[ \t]*(?:[ \t]#.*)?$/.test(line)) bad('this has to be `%YAML 1.2`, once');
          hasDirectives = true;
        }
        hasDirectives ||= line.startsWith('%TAG');
        at = lineEnd(at);
        skip();
      }
      const marked = isMarker(at);
      if (marked && src[at] === '.') {
        if (hasDirectives) bad('expected `---` after a line with `%`');
        at += 3;
        endLine();
        isClosed = true;
        continue;
      }
      if (marked) at += 3;
      else if (hasDirectives) bad('expected `---` after a line with `%`');
      else if (!isClosed) bad('this does not belong to the document before it');
      else at = from; // The value has to see how far its first line is from the edge.
      anchors = new Map();
      all.push(value(-1, marked ? 'marker' : 'start'));
      skip();
      isClosed = false;
      if (!isEnd()) bad('this does not belong to the value before it. Look at the spaces in front');
    }
  }

  // ---- values

  /**
   * Reads a value that belongs to something `indent` spaces from the edge. After `- ` or at the `start`
   * another block can begin on the same line, after a `key` or a `marker` only on a line of its own.
   */
  function value(indent, place) {
    if (depth === DEEPEST) bad(TOO_DEEP);
    depth++;
    const v = valueHere(indent, place);
    depth--;
    return v;
  }
  /** A tab cannot say how far something is from the edge. */
  function noTabs() {
    const start = lineStart(at), i = src.slice(start, at).indexOf('\t');
    if (i !== -1) bad('a tab cannot stand in front of a key or an item. Use spaces', start + i);
  }

  function valueHere(indent, place) {
    const before = at;
    const isOutside = () => isEnd() || (column() <= indent && !(place === 'key' && isDash() && column() === indent));
    let crossed = skip();
    if (place === 'start' && before === lineStart(before)) crossed = true;
    if (isEnd() || (crossed && isOutside())) return null;

    let props = {};
    if (!isKey() && isIn(src[at], '&!')) {
      props = readProps();
      let after = at;
      let nextLine = skip();
      // The other one of the two can stand on the next line.
      while (nextLine && isIn(src[at], '&!') && !isOutside() && !isKey()) {
        const more = readProps();
        if ((props.anchor && more.anchor) || (props.tag && more.tag)) bad('a value has one anchor and one tag at most');
        props = { ...props, ...more };
        after = at;
        nextLine = skip();
      }
      crossed ||= nextLine;
      if (isEnd() || (nextLine && isOutside())) {
        at = after;
        return finish(props, '', true);
      }
      if (!nextLine && isDash()) bad('a list starts on the line after its anchor or tag');
    }
    const canStart = crossed || (place === 'start' && !props.anchor && !props.tag);
    if (isDash()) {
      if (!canStart) bad('a list starts on a line of its own');
      noTabs();
      return finish(props, blockList(column()), false);
    }
    if (isQuestion() || isKey()) {
      if (!canStart) bad('a key cannot stand here. Put it on the next line, or the text in quotes');
      noTabs();
      return finish(props, blockMap(column()), false);
    }
    const start = at, c = src[at];
    if (c === '*') {
      if (props.anchor || props.tag) bad('an alias has no anchor or tag of its own');
      const v = alias();
      endLine();
      return v;
    }
    if (c === '|' || c === '>') return finish(props, blockText(indent), false);
    if (!isIn(c, '[{"\'')) {
      const s = plain(indent, false);
      endLine();
      return finish(props, s, true, start);
    }
    const v = c === '[' || c === '{' ? flow(indent) : quoted(indent);
    endLine();
    return finish(props, v, false);
  }

  /** Gives a value the type it has by its tag or by how it is written, and remembers it if it has an anchor. */
  function finish(props, v, isPlain, start = at) {
    const meant = (s) => meaning(s, (why) => bad(why, start));
    if (!props.tag) { if (isPlain) v = meant(v); } else if (props.tag !== '!') {
      const name = /^!!(.*)$/.exec(props.tag)?.[1] ?? /^!<tag:yaml\.org,2002:(.*)>$/.exec(props.tag)?.[1];
      if (!TAGS.includes(name)) bad(`the tag \`${props.tag}\` is not known. There is !!str, !!int, !!float, !!bool, !!null, !!seq and !!map`, props.tagAt);
      if (typeof v === 'string' && name !== 'str') {
        v = meant(v);
        if (name === 'float' && kindOf(v) === 'int') v = numberOf(Number(v.text));
      }
      if (kindOf(v) !== name) bad(NO_TYPE.replace('%', props.tag), props.tagAt);
    }
    if (props.anchor) anchors.set(props.anchor, { v, size: size(v) });
    return v;
  }

  /** Reads anchors and tags in front of a value. */
  function readProps() {
    const props = {};
    for (; ; spaces()) {
      if (src[at] === '&' && !props.anchor) props.anchor = nameHere();
      else if (src[at] === '!' && !props.tag) {
        props.tagAt = at;
        while (at < src.length && !isBlank(src[at]) && (src[props.tagAt + 1] === '<' || !isIn(src[at], ',[]{}'))) at++;
        if (!isBlank(src[at]) && src[at] !== ',') bad('a tag needs a space after it');
        props.tag = src.slice(props.tagAt, at);
      } else if (isIn(src[at], '&!')) bad('a value has one anchor and one tag at most');
      else return props;
    }
  }
  /** The name of an anchor or alias. */
  function nameHere() {
    const name = /^[^\s,[\]{}]*/.exec(src.slice(at + 1, lineEnd(at)))[0];
    if (!name) bad('an anchor needs a name');
    at += 1 + name.length;
    return name;
  }
  function alias() {
    const start = at, name = nameHere(), found = anchors.get(name);
    if (!found) bad(`there is no anchor \`&${name}\` before this`, start);
    copies += found.size;
    if (copies > MOST_COPIES) bad('the aliases in this text stand for too many values', start);
    return found.v;
  }

  // ---- lists and maps in lines

  /** Goes to the next item or key. Gives false if it belongs to something further out. */
  function next(col) {
    skip();
    if (isEnd() || column() < col) return false;
    noTabs();
    if (column() > col) bad('this stands further right than what it belongs to');
    return true;
  }
  function blockList(col) {
    const all = [];
    while (isDash()) {
      at++;
      noTabBlocks();
      all.push(value(col, 'start'));
      if (!next(col)) break;
    }
    return all;
  }
  /** After `-` and `?`, a tab cannot stand before another block on the same line. */
  function noTabBlocks() {
    const start = at;
    spaces();
    if (src.slice(start, at).includes('\t') && at < src.length && !isIn(src[at], '\n#') && (isDash() || isKey())) noTabs();
    at = start;
  }

  function blockMap(col) {
    const all = new Map(), merged = [];
    for (;;) {
      const start = at;
      let key, isMerge = false;
      if (isQuestion()) {
        at++;
        noTabBlocks();
        const k = value(col, 'start');
        skip();
        key = asKey(k, start);
      } else if (isKey()) [key, isMerge] = keyHere(col, false);
      else if (isDash()) break; // the next item of a list around this
      else bad('expected a key with `:` after it');
      spaces();
      let v = null;
      if (src[at] === ':' && isBlank(src[at + 1]) && (column() === col || !isFirst())) {
        const place = column() === col && start !== at ? 'start' : 'key';
        at++;
        if (place === 'start') noTabBlocks();
        v = value(col, place);
      }
      add(all, merged, key, v, isMerge, start);
      if (!next(col)) break;
    }
    return withMerged(all, merged);
  }
  function add(all, merged, key, v, isMerge, start) {
    if (isMerge) {
      for (const x of Array.isArray(v) ? v : [v]) {
        if (!(x instanceof Map)) bad('`<<` takes an object, or a list of them', start);
        merged.push(...x);
      }
    } else if (all.has(key)) bad(`the key \`${key}\` is there twice`, start);
    else all.set(key, v);
  }
  /** Adds what `<<` brought, without replacing anything. */
  function withMerged(all, merged) {
    for (const [k, v] of merged) if (!all.has(k)) all.set(k, v);
    return all;
  }
  function asKey(v, start) {
    if (Array.isArray(v) || v instanceof Map) bad('a key has to be a string or another simple value', start);
    return v instanceof Digits ? { nan: 'NaN' }[v.text] ?? v.text : String(v);
  }
  /** Reads a key on one line. Says also whether it is `<<`. The way it is written counts, so `1.0` stays "1.0". */
  function keyHere(indent, inFlow) {
    const start = at, props = readProps(), own = at;
    const hasProps = props.anchor || props.tag;
    if (src[at] === '*') {
      if (at > start) bad('an alias has no anchor or tag of its own');
      return [asKey(alias(), start), false];
    }
    if (isIn(src[at], '[{')) bad('a key has to be a string or another simple value');
    const isPlain = !isIn(src[at], '"\'');
    const s = !isPlain ? quoted(indent) : src[at] === ':' && isBlank(src[at + 1]) ? '' : plain(indent, inFlow);
    if (hasProps) finish(props, s, isPlain, own);
    return [isPlain && s === '' && !props.tag ? 'null' : s, isPlain && s === '<<' && !props.tag];
  }

  /** Whether a key with its `:` starts here. */
  function isKey() {
    const line = src.slice(at, lineEnd(at));
    let i = 0;
    const blanks = (n) => { while (line[n] === ' ' || line[n] === '\t') n++; return n; };
    const isColon = (n) => line[n] === ':' && isBlank(line[n + 1]);
    while (isIn(line[i], '&!')) { while (!isBlank(line[i])) i++; i = blanks(i); }
    const c = line[i];
    if (c === undefined) return false;
    if (c === '"' || c === "'") { const end = afterQuoted(line, i); return end !== null && isColon(blanks(end)); }
    if (c === '*') { while (!isBlank(line[i])) i++; return isColon(blanks(i)); }
    if (c === '[' || c === '{') {
      for (let open = 0; i < line.length;) {
        if (isIn(line[i], '[{')) open++;
        else if (isIn(line[i], ']}')) open--;
        else if (isIn(line[i], '"\'') && isIn(line[i - 1], ' ,[{:')) {
          i = afterQuoted(line, i);
          if (i === null) return false;
          continue;
        }
        i++;
        if (open === 0) return isColon(blanks(i));
      }
      return false;
    }
    if (isIn(c, '|>#%@`,]}') || (isIn(c, '-?') && isBlank(line[i + 1]))) return false;
    for (; i < line.length; i++) {
      if (isColon(i)) return true;
      if (line[i] === '#' && i > 0 && isIn(line[i - 1], ' \t')) return false;
    }
    return false;
  }

  // ---- lists and maps in brackets

  function skipFlow(indent) {
    const crossed = skip();
    if (at >= src.length) bad('a bracket is not closed');
    if (isMarker(at)) bad('a bracket is not closed before the document ends');
    if (crossed && lead(at) <= indent && !isIn(src[at], ']}')) bad('this has to stand further right, as the bracket is still open');
  }
  function flow(indent) {
    if (depth === DEEPEST) bad(TOO_DEEP);
    depth++;
    const v = src[at++] === '[' ? flowList(indent) : flowMap(indent);
    depth--;
    return v;
  }
  /** Goes on to the next item. Gives false at the end. */
  function more(first, end, indent) {
    skipFlow(indent);
    if (!first && src[at] === ',') { at++; skipFlow(indent); } else if (!first && src[at] !== end) bad(`expected \`,\` or \`${end}\``);
    if (src[at] === ',') bad('there is a comma too many');
    if (src[at] !== end) return true;
    at++;
    return false;
  }
  /** Whether a `:` before this position ends a text in brackets. */
  const endsPlain = (i) => isBlank(src[i]) || isIn(src[i], ',[]{}');

  function flowList(indent) {
    const all = [];
    const single = () => { const [key, v] = pair(indent); return new Map([[key, v]]); }; // `[a: 1]` holds an object with one key
    while (more(!all.length, ']', indent)) {
      const start = at;
      if (isQuestion()) {
        at++;
        skipFlow(indent);
        all.push(single());
        continue;
      }
      if (src[at] === ':' && isBlank(src[at + 1])) { all.push(single()); continue; }
      const isJson = isIn(src[at], '"\'[{');
      const v = flowValue(indent), end = at;
      spaces();
      if (src[at] !== ':' || !(isJson || endsPlain(at + 1))) { all.push(v); continue; }
      if (src.slice(start, end).includes('\n')) bad('a key in a list stands on one line');
      if (Array.isArray(v) || v instanceof Map) bad('a key has to be a string or another simple value', start);
      at = start;
      all.push(single());
    }
    return all;
  }
  function flowMap(indent) {
    const all = new Map(), merged = [];
    for (let first = true; more(first, '}', indent); first = false) {
      const start = at;
      if (isQuestion()) { at++; skipFlow(indent); }
      const [key, v, isMerge] = pair(indent);
      add(all, merged, key, v, isMerge, start);
    }
    return withMerged(all, merged);
  }
  /** Reads `key: value` in brackets, where both can be missing. */
  function pair(indent) {
    const isJson = isIn(src[at], '"\'');
    const [key, isMerge] = isIn(src[at], ',}]') || (src[at] === ':' && endsPlain(at + 1)) ? ['null', false] : keyHere(indent, true);
    skipFlow(indent);
    if (src[at] !== ':' || (!isJson && !endsPlain(at + 1))) return [key, null, isMerge];
    at++;
    skipFlow(indent);
    return [key, isIn(src[at], ',}]') ? null : flowValue(indent), isMerge];
  }
  function flowValue(indent) {
    const props = readProps();
    skipFlow(indent);
    const start = at, c = src[at];
    if (c === '[' || c === '{') return finish(props, flow(indent), false);
    if (c === '"' || c === "'") return finish(props, quoted(indent), false);
    if (c === '*') {
      if (props.anchor || props.tag) bad('an alias has no anchor or tag of its own');
      return alias();
    }
    if (isIn(c, ',]}') || (c === ':' && endsPlain(at + 1))) return finish(props, '', true);
    return finish(props, plain(indent, true), true, start);
  }

  // ---- texts

  /** Goes over a line end and the blank lines after it, and gives what they stand for: one is a space, and each more is a line end. */
  function foldLines(indent) {
    let lines = 0;
    while (src[at] === '\n') {
      lines++;
      at++;
      if (isMarker(at)) bad('a string is not closed before the document ends');
      spaces();
    }
    if (at < src.length && lead(at) <= indent) bad('this has to stand further right, as the text goes on');
    return lines === 1 ? ' ' : '\n'.repeat(lines - 1);
  }
  const cut = (s) => s.replace(/[ \t]+$/, '');

  function quoted(indent) {
    const open = at, mark = src[at++];
    let out = '', solid = 0; // what was written as an escape is not cut off at a line end
    for (;;) {
      const start = at;
      while (at < src.length && !isIn(src[at], '\n\\"\'')) at++;
      out += src.slice(start, at);
      const c = src[at];
      if (c === undefined) bad('this text has no closing quote', open);
      if (c === '\n') {
        out = out.slice(0, Math.max(cut(out).length, solid)) + foldLines(indent);
        solid = out.length;
      } else if (c === '\\' && mark === '"') {
        if (src[at + 1] === '\n') { at++; out += foldLines(indent).replace(/^ +/, ''); } else out += escaped();
        solid = out.length;
      } else if (c === mark) {
        at++;
        if (mark === '"' || src[at] !== "'") return out;
        out += "'";
        at++;
      } else { out += c; at++; }
    }
  }
  function escaped() {
    const c = src[at + 1];
    const simple = { 0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };
    if (c !== undefined && Object.hasOwn(simple, c)) { at += 2; return simple[c]; }
    const digits = { x: 2, u: 4, U: 8 }[c];
    if (!digits) bad('this is not known after a backslash in a string');
    const code = (i) => { const s = src.slice(i, i + digits); return s.length === digits && /^[\da-fA-F]+$/.test(s) ? parseInt(s, 16) : null; };
    const second = at + 2 + digits, first = code(at + 2);
    if (first === null) bad(`\`\\${c}\` needs ${digits} digits from 0 to f`);
    const isHalf = first >= 0xd800 && first < 0xdc00;
    const low = isHalf && src.startsWith('\\u', second) ? code(second + 2) : null;
    const found = isHalf ? (low >= 0xdc00 && low < 0xe000 ? 0x10000 + ((first - 0xd800) << 10) + (low - 0xdc00) : null) : first > 0x10ffff || (first >= 0xdc00 && first < 0xe000) ? null : first;
    if (found === null) bad('this number stands for no character');
    at = isHalf ? second + 6 : second;
    return String.fromCodePoint(found);
  }

  /** Reads a text without quotes, which can go on in the next lines. */
  function plain(indent, inFlow) {
    const c = String.fromCodePoint(src.codePointAt(at));
    const isText = isIn(c, '-?:') ? !(isBlank(src[at + 1]) || (inFlow && endsPlain(at + 1))) : !isIn(c, ',[]{}#&*!|>\'"%@`');
    if (!isText) bad(`a string that starts with \`${c}\` needs quotes`);
    for (let out = ''; ;) {
      const start = at;
      for (; at < src.length && src[at] !== '\n'; at++) {
        if (src[at] === ':' && (isBlank(src[at + 1]) || (inFlow && endsPlain(at + 1)))) break;
        if (src[at] === '#' && at > start && isIn(src[at - 1], ' \t')) break;
        if (inFlow && isIn(src[at], ',[]{}')) break;
      }
      const line = cut(src.slice(start, at));
      out += line;
      const end = start + line.length;
      let ahead = at;
      while (isIn(src[ahead], ' \t\n')) ahead++;
      const b = src[ahead];
      // Only a line that ends here can go on in the next one.
      const goesOn = src[at] === '\n' && b !== undefined && !(b === '#' || isMarker(ahead) || lead(ahead) <= indent
        || (inFlow && isIn(b, ',[]{}')) || (b === ':' && (isBlank(src[ahead + 1]) || (inFlow && endsPlain(ahead + 1)))));
      if (!goesOn) { at = end; return out; }
      out = cut(out) + foldLines(indent);
    }
  }

  /** Reads a text after `|` or `>`. */
  function blockText(indent) {
    const folds = src[at++] === '>';
    let ending = null, given = null;
    for (; ; at++) {
      if (ending === null && isIn(src[at], '+-')) ending = src[at];
      else if (given === null && /[1-9]/.test(src[at] ?? '')) given = Number(src[at]);
      else break;
    }
    const after = at;
    spaces();
    if (at < src.length && src[at] !== '\n' && !(src[at] === '#' && at > after)) bad('only `+`, `-`, a number and a comment can stand here. The text starts on the next line');
    at = Math.min(lineEnd(at) + 1, src.length);

    // The first line with something in it says where the text starts.
    let col = given === null ? 0 : Math.max(indent, 0) + given;
    if (given === null) {
      let most = 0, mostAt = at;
      for (let i = at; i < src.length; i = lineEnd(i) + 1) {
        const line = src.slice(i, lineEnd(i)), n = /^ */.exec(line)[0].length;
        if (n === line.length) {
          if (n > most) { most = n; mostAt = i; }
          col = Math.max(col, n);
          continue;
        }
        if (n > indent && !isMarker(i)) {
          if (most > n) bad('a blank line before the text has more spaces than the text', mostAt);
          col = n;
        }
        break;
      }
      col = Math.max(col, indent + 1);
    }

    const lines = [];
    while (at < src.length && !isMarker(at)) {
      const end = lineEnd(at), line = src.slice(at, end), n = /^ */.exec(line)[0].length;
      if (n < col && n < line.length) {
        if (line[n] === '\t' && n <= indent && (!lines.length || !/^\s*(#|$)/.test(line))) bad('a tab cannot stand in front of this text. Use spaces');
        break;
      }
      lines.push(line.slice(col));
      at = Math.min(end + 1, src.length);
      if (end === src.length) break;
    }
    const count = lines.findLastIndex((l) => l) + 1;
    const isLoose = (l) => /^[ \t]/.test(l);
    let out = '';
    for (let i = 0; i < count;) {
      out += lines[i];
      const following = lines.findIndex((l, j) => j > i && l);
      if (following === -1) break;
      const between = following - i - 1;
      // Lines that start with a space keep their line ends, and so does what is around them.
      if (!folds || !lines[i] || isLoose(lines[i]) || isLoose(lines[following])) out += '\n'.repeat(between + 1);
      else out += between ? '\n'.repeat(between) : ' ';
      i = following;
    }
    if (count && ending !== '-') out += '\n';
    return ending === '+' ? out + '\n'.repeat(lines.length - count) : out;
  }

  return stream();
}

// ---- writing

/** Whether a character can stand in a text as it is. */
const isShown = (s) => !/[\p{Cc}\u2028\u2029\ufeff\ufffe\uffff]/u.test(s);
/** Whether a text can stand without quotes, also for programs that know older versions of YAML, where `no` is false and `12:30` a number. */
function isPlain(s) {
  if (/^[\d.+-][\da-fA-F .:_+\-xotzTZ]*$/.test(s) || /^(y|n|yes|no|on|off|<<|=)$/i.test(s)) return false;
  return typeof meaning(s, () => null) === 'string' && !/^[-?:,[\]{}#&*!|>'"%@`\s]|\s$|: | #|:$|^\.\.\./.test(s) && isShown(s);
}
function simple(d) {
  if (d instanceof Digits) return { nan: '.nan', inf: '.inf', '-inf': '-.inf' }[d.text] ?? d.text;
  if (Array.isArray(d)) return '[]';
  if (d instanceof Map) return '{}';
  if (typeof d !== 'string' || isPlain(d)) return String(d);
  return JSON.stringify(d).replace(/[^ -~]/gu, (c) => (isShown(c) ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
}
const isFull = (d) => (Array.isArray(d) ? d.length > 0 : d instanceof Map && d.size > 0);

/** Writes data. What is inside of something goes `indent` spaces from the edge, and the first line of it can start after `- `. */
export function writeYaml(d, indent = 0) {
  const edge = ' '.repeat(indent), inner = ' '.repeat(indent + 2);
  if (Array.isArray(d) && d.length) return d.map((x) => `- ${writeYaml(x, indent + 2)}`).join(edge);
  if (isFull(d)) return [...d].map(([key, x]) => `${simple(key)}:${isFull(x) ? `\n${inner}` : ' '}${writeYaml(x, indent + 2)}`).join(edge);
  // A text with several lines is written with its lines under each other.
  if (typeof d === 'string' && d.replace(/\n+$/, '').includes('\n') && !/^[ \t\n]/.test(d) && isShown(d.replace(/[\n\t]/g, ''))) {
    const end = d.length - d.replace(/\n+$/, '').length;
    const lines = d.slice(0, d.length - Math.min(end, 1)).split('\n');
    return `${['|-', '|', '|+'][Math.min(end, 2)]}\n${lines.map((l) => (l ? `${' '.repeat(Math.max(indent, 1))}${l}\n` : '\n')).join('')}`;
  }
  return `${simple(d)}\n`;
}
