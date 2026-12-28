import { applies, packsBytes, checksMessages, delegates, givesTasks, sharesTables, hasNotes, hasPatterns, hasProtocols, hasServices, hasTraits, saysMessages, wholeSign, writesHtml } from './schema.js';
import { canonicalName } from './naming.js';
import { Float } from './values.js';

/**
 * A real single-pass character scanner. The same token stream feeds the syntax
 * highlighter, the token badges and the parser, so what you see is what is parsed.
 */

const COMMENT_PREFIX = { slash: '//', hash: '#', dash: '--', semi: ';;' };
export const commentPrefix = (cfg) => COMMENT_PREFIX[cfg.comments] ?? '//';

/** The literal that means "no value" in this language. */
export function nullLiteral(cfg) {
  if (cfg.nullSafety === 'option') return 'None';
  return cfg.fnKeyword === 'func' || cfg.blocks === 'keywords' || cfg.blocks === 'sexpr' ? 'nil' : 'null';
}

/** How a mutable binding is spelled, or null when bindings can never change. */
export function mutableKeyword(cfg) {
  if (cfg.mutability !== 'immutable_default') return null;
  return cfg.varKeyword === 'val' ? 'var' : 'mut';
}

/** Words for raising and handling errors follow the block style's family. */
export function errorWords(cfg) {
  if (cfg.blocks === 'indent') return { raise: 'raise', handle: 'except' };
  if (cfg.blocks === 'keywords') return { raise: 'raise', handle: 'rescue' };
  return { raise: 'throw', handle: 'catch' };
}

/** Channels fall back to methods where `<-` already means assignment. */
export const usesArrows = (cfg) => cfg.channelOps === 'arrow' && (cfg.assignOp !== '<-' || cfg.blocks === 'sexpr');

/** What stands between a pattern and its result. */
export const ARM_SEPARATORS = { fat: '=>', thin: '->', colon: ':' };
export const armSeparator = (cfg) => ARM_SEPARATORS[cfg.matchArrow];

/** How a function without a name looks in this language. S-expressions have a form of their own. */
export function lambdaExample(cfg) {
  if (cfg.lambda !== 'named') return { fat: 'n => n * 2', thin: 'n -> n * 2', bars: '|n| n * 2' }[cfg.lambda];
  const value = cfg.returnStyle === 'explicit' ? 'return n * 2' : 'n * 2';
  return `${cfg.fnKeyword}(n)${{ equals: ` ${cfg.assignOp} n * 2`, arrow: ' => n * 2' }[cfg.shortFn] ?? { braces: ` { ${value}${cfg.semicolons === 'required' && cfg.returnStyle === 'explicit' ? ';' : ''} }`, keywords: ` do ${value} end`, indent: `: ${value}` }[cfg.blocks]}`;
}

/** How `else if` is spelled when it is one word, or null. */
export const elseIfWord = (cfg) => (cfg.elseIf === 'else_if' ? null : cfg.elseIf);

/** Whether a handler ends by saying the next state together with its reply: `reply left with (count: left)`. */
export const endsWithState = (cfg) => cfg.actorState === 'reply';
/** With nothing reassignable, a server can only set its next state. */
export const setsNextState = (cfg) => cfg.actorState !== 'assign' || cfg.mutability === 'pure_immutable';
/** Whether `reply` is a statement of its own, and the handler goes on after it. */
export const repliesAnytime = (cfg) => cfg.replyStyle === 'explicit' && !endsWithState(cfg);

export const isServerLanguage = (cfg) => cfg.concurrency === 'actors' && cfg.actorForm === 'server';
/** What an actor is declared with. */
export const actorKeyword = (cfg) => (isServerLanguage(cfg) ? cfg.actorWord : 'actor');
export const hasSupervisors = (cfg) => cfg.concurrency === 'actors' && cfg.onCrash === 'supervisor';
/** A bare process says up front what it accepts. A server says so with its handlers. */
export const declaresMessages = (cfg) => checksMessages(cfg) && cfg.actorForm === 'process';
export const hasRegistries = (cfg) => cfg.concurrency === 'actors' && cfg.actorAddress === 'registry';
/** `users("user:1")`: a registry is a function from names to addresses. Otherwise an address is one text. */
export const callsRegistries = (cfg) => hasRegistries(cfg) && cfg.addressForm === 'call';
export const canMonitor = (cfg) => cfg.concurrency === 'actors' && cfg.monitoring !== 'none';
export const canLink = (cfg) => cfg.concurrency === 'actors' && cfg.monitoring === 'both';
/** True when servers hear about ended actors in `down` instead of an ordinary handler. */
export const hasDownHandler = (cfg) => isServerLanguage(cfg) && canMonitor(cfg) && cfg.downStyle === 'handler';

/** What supervisors are made of, as OTP says it or in everyday words. Longer words follow the naming convention. */
export const supervisorWords = (cfg) => (cfg.superviseStyle === 'otp'
  ? { strategy: 'strategy', strategies: { one: 'oneForOne', all: 'oneForAll', rest: 'restForOne' }, limit: 'intensity', restarts: { permanent: 'permanent', transient: 'transient', temporary: 'temporary' } }
  : { strategy: 'restart', strategies: { one: 'one', all: 'all', rest: 'rest' }, limit: 'limit', restarts: { permanent: 'always', transient: 'onCrash', temporary: 'never' } });

/** Addresses are plain strings: a name and the registry it belongs to. */
export const joinAddress = (name, registry, cfg) => (cfg.addressForm === 'path' ? `${registry}/${name}` : `${name}@${registry}`);
export function splitAddress(address, cfg) {
  const at = cfg.addressForm === 'path' ? address.indexOf('/') : address.lastIndexOf('@');
  if (at < 1 || at === address.length - 1) return null;
  const [first, second] = [address.slice(0, at), address.slice(at + 1)];
  return cfg.addressForm === 'path' ? { registry: first, name: second } : { registry: second, name: first };
}

/** What opens a value inside text, or null where text is only text. A brace always closes it. */
export const templateMark = (cfg) => ({ dollar: '${', hash: '#{', braces: '{' })[cfg.interpolation] ?? null;

/** Comments that end up in the manual repeat the last sign of an ordinary one: `///`, `##`. */
export const docPrefix = (cfg) => (cfg.docComments === 'lines' ? commentPrefix(cfg) + commentPrefix(cfg).at(-1) : commentPrefix(cfg));
/** The signs around a doc block, and what its lines start with. */
export const docBlock = (cfg) => ({
  slash: { open: '/**', line: ' * ', close: '*/' }, hash: { open: '##[', line: '  ', close: ']##' },
  dash: { open: '{-|', line: '  ', close: '-}' }, semi: { open: '#|', line: '  ', close: '|#' },
})[cfg.comments];

/** Values that never change need a way to make a changed copy. */
export const canUpdate = (cfg) => cfg.mutability !== 'mutable_default';

/** What joins two texts or two lists. */
export const concatSign = (cfg) => ({ plus: '+', angle: '<>', double: '++' })[cfg.concat];
/** The same in a syntax tree, where joining is `<>` unless the sign for adding does it. */
export const concatOp = (cfg) => (cfg.concat === 'plus' ? '+' : '<>');

/** `'a'` is a character of its own type, and not a short text. */
export const hasChars = (cfg) => cfg.charType === 'char' && applies('charType', cfg);

/** The word that declares a type with one shape, or null where that is `type` itself. */
export const recordWord = (cfg) => ({ struct_trait: 'struct', class_oop: 'class', adt: cfg.productForm === 'struct' ? 'struct' : null })[cfg.dataModel];
/** The word that declares a type with several shapes, or null. */
export const variantWord = (cfg) => (cfg.dataModel === 'adt' ? 'type' : { type: 'type', enum: 'enum', none: null }[cfg.variants]);
/** `type Shape = Circle | Square` can list types that exist. */
export const listsTypes = (cfg) => cfg.shapeForm === 'types' && applies('shapeForm', cfg);
/** What types have in common: a trait, or an interface where there are classes. */
export const traitWord = (cfg) => ({ struct_trait: 'trait', class_oop: 'interface', adt: hasTraits(cfg) ? 'trait' : null })[cfg.dataModel] ?? null;
/** Functions of a type stand inside its declaration, along with the traits it has. */
export const methodsInside = (cfg) => cfg.dataModel === 'class_oop' || (cfg.dataModel === 'struct_trait' && cfg.methodPlace === 'inside');

/** How an object is made: `new Point(1)`, `Point.new(1)`, or like any other value. */
export const newWord = (cfg) => (cfg.dataModel === 'class_oop' && cfg.blocks !== 'sexpr' ? cfg.newWord : 'none');
/** How fields are given: in `order`, by `names`, or by name in `braces`. */
export const constructStyle = (cfg) => (cfg.construct === 'braces' && (cfg.blocks === 'sexpr' || newWord(cfg) === 'method') ? 'names' : cfg.construct);

/** Every field says for itself whether it can get a new value. */
export const marksFields = (cfg) => cfg.fieldChange === 'field' && applies('fieldChange', cfg);

const SIZES = ['I8', 'I16', 'I32', 'I64', 'U8', 'U16', 'U32', 'U64'];
/** Whole numbers with a fixed size. */
export const sizedTypes = (cfg) => (cfg.intSizes === 'sized' ? SIZES : []);

export const hasMacros = (cfg) => cfg.metaprogramming === 'macros';

export function keywordsFor(cfg) {
  const lisp = cfg.blocks === 'sexpr';
  const kw = new Set(['if', 'else', 'return', 'true', 'false', 'and', 'or', 'not', 'self', nullLiteral(cfg), cfg.fnKeyword]);
  const add = (...words) => words.forEach((w) => kw.add(w));

  if (cfg.varKeyword !== 'none') add(cfg.varKeyword);
  else if (lisp) add('let');
  if (mutableKeyword(cfg)) add(mutableKeyword(cfg));
  if (cfg.loops !== 'functional') {
    add('for', 'while', 'break', 'continue');
    if (cfg.forever === 'loop') add('loop');
    if (lisp && cfg.loopExit === 'labeled') add('label');
  }
  if (cfg.loops === 'for_in' && !lisp) add('in');
  if (cfg.comprehension !== 'none' && lisp) add('collect');
  if (cfg.comprehension === 'for' && !lisp) add('for', 'in');
  if (cfg.guards !== 'none') add(cfg.guards);
  if (elseIfWord(cfg) && !lisp) add(elseIfWord(cfg));
  if (cfg.matching === 'match') add('match');
  if (cfg.matching === 'switch') add(...(lisp ? ['case'] : ['switch', 'case', 'default']));
  for (const word of [recordWord(cfg), variantWord(cfg), traitWord(cfg)]) if (word) add(!lisp ? word : word === 'enum' ? 'deftype' : `def${word}`);
  if ((cfg.dataModel === 'struct_trait' && cfg.methodPlace === 'apart') || hasTraits(cfg)) add('impl', 'for');
  if (methodsInside(cfg)) add('implements');
  if (cfg.dataModel === 'class_oop') {
    if (cfg.inheritance !== 'none') add('extends');
    if (!lisp && cfg.blocks === 'braces') add('this');
    if (newWord(cfg) === 'word') add('new');
  }
  if (cfg.visibility === 'pub_keyword') add('pub');
  if (cfg.visibility === 'access_modifiers') add('public', 'private');
  if (cfg.errors === 'exceptions') {
    const w = errorWords(cfg);
    add('try', w.raise, w.handle);
    if (cfg.blocks === 'indent') add('as');
  }
  if (wholeSign(cfg) === 'as') add('as');
  if (cfg.concurrency === 'async_await') add('async', 'await');
  if (cfg.concurrency === 'csp_channels') add('spawn');
  if (cfg.concurrency === 'actors') {
    add('spawn', 'receive', actorKeyword(cfg));
    add('stop');
    if (cfg.actorAddress === 'name' || hasRegistries(cfg) || hasSupervisors(cfg)) add('as');
    if (hasRegistries(cfg)) add('registry');
    if (hasSupervisors(cfg)) add('supervisor', 'under');
    if (hasDownHandler(cfg)) add('down');
  }
  if (isServerLanguage(cfg)) {
    add('state');
    if (cfg.handlers === 'shared' && !saysMessages(cfg)) add('on');
    if (hasProtocols(cfg)) add('protocol');
    if (setsNextState(cfg)) add('next');
    if (repliesAnytime(cfg)) add('reply');
    if (delegates(cfg)) add('delegate');
    if (endsWithState(cfg)) add('reply', ...(cfg.blocks === 'sexpr' ? [] : ['with']));
  }
  if (cfg.blocks === 'keywords') add('do', 'end');
  add('import');
  if (cfg.importStyle !== 'qualified') add('from');
  if (cfg.moduleUnit === 'declared') add('module');
  if (cfg.testing === 'blocks') add('test');
  if (cfg.cleanup === 'defer') add('defer');
  if (cfg.cleanup === 'block') add('using');
  if (cfg.update === 'with' && cfg.mutability !== 'mutable_default' && !lisp) add('with');
  if (cfg.ffi !== 'none') add('extern');
  if (hasMacros(cfg)) add(lisp ? 'defmacro' : 'macro');
  if (cfg.metaprogramming === 'comptime') add('comptime');
  if (lisp) {
    add('do', 'fn', 'cond', 'set!', 'values');
    if (cfg.loops === 'c_for') add('dotimes');
  }
  return kw;
}

/** The names of types and of the values in them that come with the language. */
export const builtinTypes = (cfg) => new Set([
  ...(hasServices(cfg) ? ['Type'] : []),
  'Int', 'Float', 'String', 'Bool', 'Unit', 'Void', 'Any', 'List', 'Tuple', 'Option', 'Result', 'Error', 'Future',
  'Channel', 'Pid', 'Ref', 'Address', 'Response', 'Map', 'File', 'Some', 'Ok', 'Err',
  ...sizedTypes(cfg), ...(cfg.decimals === 'builtin' ? ['Decimal'] : []), ...(hasChars(cfg) ? ['Char'] : []), ...(cfg.bytesType === 'own' ? ['Bytes'] : []), ...(cfg.sets === 'builtin' ? ['Set'] : []), ...(givesTasks(cfg) ? ['Task'] : []), ...(sharesTables(cfg) ? ['Table', 'View'] : []),
]);

const DECLARES_TYPE = new Set(['struct', 'class', 'trait', 'interface', 'type', 'enum', 'alias', 'newtype', 'annotation', 'actor', 'server', 'supervisor', 'protocol', 'extends', 'implements', 'impl', 'defstruct', 'defclass', 'deftrait', 'definterface', 'deftype']);
const MULTI_OPS = ['..<', '..', '!?', '|>', '->', '=>', ':=', '<-', '==', '!=', '<=', '>=', '?.', '??', '&&', '||'];
const SINGLE_OPS = '+-*/%=<>!?&|^';
const PUNCT = '(){}[],;:.';

const isDigit = (c) => c >= '0' && c <= '9';
const isIdentStart = (c) => /[\p{L}_]/u.test(c);
const isIdentPart = (c) => /[\p{L}\p{N}_]/u.test(c);

/**
 * Words that only mean something in one position and are ordinary names elsewhere:
 * `call Report()` declares a handler, while `call(pid, ...)` and `pid.call(...)` use a function.
 */
function softKeywords(cfg) {
  const lisp = cfg.blocks === 'sexpr';
  const keywords = keywordsFor(cfg);
  const words = supervisorWords(cfg);
  const strategies = new Set(Object.values(words.strategies).map(canonicalName));
  const startsName = /^[ \t]+([\p{Ll}_][\p{L}\p{N}_]*)/u;
  const starts = {};
  const beforeType = (after, _, behind) => (lisp ? /\((?:(?:pub|public|private)\s+)?$/.test(behind) && /^[ \t]+\(?\p{Lu}/u.test(after) : /^[ \t]+\p{Lu}/u.test(after));
  if (applies('typeAlias', cfg)) {
    if (['alias', 'both'].includes(cfg.typeAlias)) starts.alias = beforeType;
    if (['distinct', 'both'].includes(cfg.typeAlias)) starts.newtype = beforeType;
  }
  if (hasNotes(cfg)) starts.annotation = beforeType;
  const beforeWord = (...words) => { const gap = lisp ? '\\s+' : '[ \\t]+', next = new RegExp(`^${gap}(?:opaque${gap}|open${gap})?(?:def)?(?:${words.join('|')})\\b`); return (after) => next.test(after); };
  if (cfg.fieldPrivacy === 'type') starts.opaque = beforeWord('struct', 'class', 'type', 'enum', 'newtype');
  if (cfg.dataModel === 'class_oop' && cfg.inheritance === 'marked') starts.open = beforeWord('class');
  if (isServerLanguage(cfg) && (cfg.handlers === 'split' || saysMessages(cfg))) starts.call = starts.cast = (after) => /^[ \t]+\p{Lu}/u.test(after);
  // It declares a message, or stands after one, so `on` can be a name anywhere else.
  if (saysMessages(cfg)) {
    starts.on = (after, _, behind) => {
      if (cfg.handlers === 'shared' && /(?:^|[\n{};])[ \t]*$/.test(behind) && /^[ \t]+\p{Lu}/u.test(after)) return true;
      const name = /^[ \t]+([\p{L}_][\p{L}\p{N}_]*)/u.exec(after)?.[1];
      return /(?:\)|(?:^|[^\p{L}\p{N}_])\p{Lu}[\p{L}\p{N}_]*)[ \t]+$/u.test(behind) && (/^[ \t]+["(]/.test(after) || (name !== undefined && (name === 'self' || !keywords.has(name))));
    };
  }
  const watch = (after, before) => {
    if (lisp) return before === '(';
    const name = startsName.exec(after)?.[1];
    return /^[ \t]+"/.test(after) || (name !== undefined && (name === 'self' || !keywords.has(name)));
  };
  if (cfg.concurrency === 'actors') {
    // `receive` gives up `after 100`, a message leaves `after 100`, a call waits `within 100`.
    const duration = (after, before) => (before === undefined || /[\s[]/.test(before)) && (/^[ \t]+[\d(\p{Lu}]/u.test(after) || (startsName.test(after) && !keywords.has(startsName.exec(after)[1])));
    starts.after = duration;
    if (isServerLanguage(cfg) && cfg.askTimeout === 'limit') starts.within = duration;
  }
  // `n when n > 0` after a pattern.
  if (hasPatterns(cfg) && cfg.armGuard === 'when') starts.when = (after, before) => (before === undefined || /\s/.test(before)) && /^[ \t]+[^\s=:,;.)\]}]/.test(after);
  if (declaresMessages(cfg)) starts.message = (after, before) => (!lisp || before === '(') && /^[ \t]+\p{Lu}/u.test(after);
  if (canMonitor(cfg)) starts.monitor = watch;
  if (canLink(cfg)) starts.link = watch;
  if (hasSupervisors(cfg)) {
    starts.child = (after) => /^[ \t]+\(?\p{Lu}/u.test(after);
    starts[words.strategy] = (after) => strategies.has(canonicalName(/^[ \t]+([\w-]+)/.exec(after)?.[1] ?? ''));
    starts[words.limit] = (after) => /^[ \t]+\d/.test(after);
    starts.per = (after, before) => before === ' ' && /^[ \t]+\d/.test(after);
  }
  return (word, after, before, behind) => Object.hasOwn(starts, word) && before !== '.' && starts[word](after, before, behind);
}

/** Where `r"..."` ends. Nothing in there is special but its quotes. */
function rawEnd(code, i) {
  const quote = code.startsWith('"""', i + 1) ? '"""' : '"';
  const from = i + 1 + quote.length, end = code.indexOf(quote, from), line = code.indexOf('\n', from);
  if (end === -1 || (quote === '"' && line !== -1 && line < end)) return { end: quote === '"' && line !== -1 ? line : code.length, closed: false };
  return { end: end + quote.length, closed: true };
}

const isRaw = (code, i) => code[i] === 'r' && code[i + 1] === '"' && !isIdentPart(code[i - 1] ?? ' ');

/** The first escape between two places that stands for nothing, like `\d`. */
function wrongEscape(code, from, to, mark) {
  for (let j = from; j < to;) {
    if (code[j] === '\\') {
      if (/[\p{L}\p{N}]/u.test(code[j + 1]) && !/^(?:[ntr0]|u\{[\da-fA-F]{1,6}\})/.test(code.slice(j + 1, j + 10))) return code.slice(j, j + 2);
      j += 2;
    } else if (mark && code[from] !== "'" && code.startsWith(mark, j)) j = holeEnd(code, j + mark.length, mark);
    else j++;
  }
  return null;
}

/** Where the text that starts at `i` ends. Quotes inside a `${...}` belong to the value, not to the text around it. */
function stringEnd(code, i, mark) {
  const quote = code.startsWith('"""', i) ? '"""' : code[i];
  let j = i + quote.length;
  while (j < code.length && !code.startsWith(quote, j)) {
    if (code[j] === '\n' && quote.length === 1) return { end: j, closed: false };
    if (code[j] === '\\' && code[j + 1] !== '\n') j += 2;
    else if (mark && quote !== "'" && code.startsWith(mark, j)) j = holeEnd(code, j + mark.length, mark);
    else j++;
  }
  return j < code.length ? { end: j + quote.length, closed: true } : { end: code.length, closed: false };
}

function holeEnd(code, start, mark) {
  let j = start;
  for (let depth = 1; j < code.length && depth && code[j] !== '\n';) {
    if (isRaw(code, j)) { j = rawEnd(code, j).end; continue; }
    if (code[j] === '"' || code[j] === "'") { j = stringEnd(code, j, mark).end; continue; }
    if (code[j] === '{') depth++;
    if (code[j] === '}') depth--;
    j++;
  }
  return j;
}

const NUMBER = /0x[\da-f][\da-f_]*|0b[01][01_]*|\d[\d_]*(?:\.\d[\d_]*)?(?:e[+-]?\d+)?/iy;

/**
 * @returns {{type:string,value:string,start:number,end:number,line:number,col:number,error?:string}[]}
 * Joining every `value` always reproduces the input exactly.
 */
export function tokenize(code, cfg) {
  const tokens = [];
  const keywords = keywordsFor(cfg);
  const comment = commentPrefix(cfg);
  const lisp = cfg.blocks === 'sexpr';
  const kebab = cfg.naming === 'kebab' || lisp;
  const types = builtinTypes(cfg);
  const operators = cfg.concat === 'plus' ? MULTI_OPS : [concatSign(cfg), ...MULTI_OPS];
  const mark = templateMark(cfg), pages = writesHtml(cfg);
  const declared = new Set(canMonitor(cfg) ? ['Down'] : []);
  const isSoftKeyword = softKeywords(cfg);
  let i = 0, line = 1, lineStart = 0, lastWord = '';

  const push = (type, end, error) => {
    const value = code.slice(i, end);
    const token = { type, value, start: i, end, line, col: i - lineStart + 1 };
    if (error) token.error = error;
    tokens.push(token);
    for (let k = i; k < end; k++) if (code[k] === '\n') { line++; lineStart = k + 1; }
    i = end;
  };

  while (i < code.length) {
    const c = code[i];

    if (/\s/.test(c)) {
      let j = i + 1;
      while (j < code.length && /\s/.test(code[j])) j++;
      push('whitespace', j);
      continue;
    }

    if (cfg.docComments === 'block' && code.startsWith(docBlock(cfg).open, i)) {
      const { open, close } = docBlock(cfg);
      const j = code.indexOf(close, i + open.length);
      if (j === -1) push('string', code.length, `this description never ends: \`${close}\` is missing`);
      else push('comment', j + close.length);
      continue;
    }

    const attribute = cfg.docComments === 'attribute' && c === '@' && /^@(module)?doc\s*(?=")/.exec(code.slice(i, i + 80));
    if (attribute) {
      const { end, closed } = stringEnd(code, i + attribute[0].length, null);
      push(closed ? 'comment' : 'string', end, closed ? undefined : 'unterminated string');
      continue;
    }

    if (code.startsWith(comment, i)) {
      let j = code.indexOf('\n', i);
      if (j === -1) j = code.length;
      push('comment', j);
      continue;
    }

    if (c === '"' || c === "'") {
      const { end, closed } = stringEnd(code, i, mark);
      const wrong = closed && cfg.rawText === 'prefix' ? wrongEscape(code, i, end, mark) : null;
      push('string', end, !closed ? 'unterminated string' : wrong ? `there is no escape \`${wrong}\`. A backslash is \`\\\\\`, and in \`r"..."\` it stands for itself` : undefined);
      continue;
    }

    if (cfg.rawText === 'prefix' && isRaw(code, i)) {
      const { end, closed } = rawEnd(code, i);
      push('string', end, closed ? undefined : 'unterminated string');
      continue;
    }

    if (pages && code.startsWith('html"', i) && code[i - 1] !== '.') {
      const { end, closed } = stringEnd(code, i + 4, mark);
      const wrong = closed ? wrongEscape(code, i + 4, end, mark) : null;
      push('html', end, !closed ? 'unterminated HTML' : wrong ? `there is no escape \`${wrong}\`. A backslash is \`\\\\\`` : undefined);
      tokens.at(-1).holes = holesIn(tokens.at(-1).value, mark);
      continue;
    }

    if (c === 'b' && code[i + 1] === '"' && cfg.bytesType === 'own') {
      const { end, closed } = stringEnd(code, i + 1, null);
      push('bytes', end, closed ? undefined : 'unterminated bytes');
      continue;
    }

    const lispNegative = lisp && c === '-' && isDigit(code[i + 1] ?? '') && (i === 0 || /[\s([]/.test(code[i - 1]));
    if (isDigit(c) || lispNegative) {
      NUMBER.lastIndex = lispNegative ? i + 1 : i;
      NUMBER.test(code);
      push('number', NUMBER.lastIndex);
      continue;
    }

    const ch = String.fromCodePoint(code.codePointAt(i));
    if (isIdentStart(ch)) {
      let j = i + ch.length;
      while (j < code.length) {
        const p = String.fromCodePoint(code.codePointAt(j));
        if (isIdentPart(p)) j += p.length;
        else if (kebab && p === '-' && isIdentStart(code[j + 1] ?? ' ')) j++;
        else break;
      }
      if (lisp && code.slice(i, j) === 'set' && code[j] === '!') j++;
      const word = code.slice(i, j);
      if (DECLARES_TYPE.has(lastWord)) declared.add(word);
      const type = keywords.has(word) || isSoftKeyword(word, code.slice(j, j + 40), code[i - 1], code.slice(Math.max(0, i - 40), i)) ? 'keyword' : types.has(word) || declared.has(word) ? 'type' : 'ident';
      push(type, j);
      lastWord = word;
      continue;
    }

    // `<<-1: I8>>` holds a number, and no arrow.
    const isPacked = packsBytes(cfg) && code[i - 1] === '<' && code[i] === '<';
    const multi = !isPacked && operators.find((op) => code.startsWith(op, i));
    if (multi) push('operator', i + multi.length);
    else if (SINGLE_OPS.includes(c)) push('operator', i + 1);
    else if (PUNCT.includes(c) || (c === '@' && hasNotes(cfg))) push('punct', i + 1);
    else push('punct', i + ch.length, `unexpected character ${JSON.stringify(ch)}`);
    lastWord = '';
  }
  return tokens;
}

export const isTrivia = (t) => t.type === 'whitespace' || t.type === 'comment';

/** The value of a number token: a Float if it is written like one, otherwise a whole number of any size. */
export function numberValue({ value }) {
  const text = value.replaceAll('_', '');
  if (!/^-?0[xb]/i.test(text) && /[.e]/i.test(text)) return new Float(Number(text));
  const n = Number(text);
  if (Number.isSafeInteger(n)) return n;
  return text.startsWith('-') ? -BigInt(text.slice(1)) : BigInt(text);
}

const ESCAPES = { n: '\n', t: '\t', r: '\r', 0: '\0' };
const unescape = (raw) => raw.replace(/\\(?:u\{([\da-fA-F]{1,6})\}|([\s\S]))/g, (_, hex, c) => {
  if (hex === undefined) return ESCAPES[c] ?? c;
  const point = parseInt(hex, 16);
  return point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd';
});

/** What stands between the quotes. Text over several lines starts below its quotes and loses the indentation they share. */
function contents({ value: written }) {
  const value = written.replace(/^(?:r|html)(?=")/, '');
  if (!value.startsWith('"""')) return value.slice(1, -1);
  const lines = value.slice(3, -3).split('\n');
  if (lines.length === 1) return lines[0];
  if (!lines[0].trim()) lines.shift();
  const margin = Math.min(...lines.filter((l, i) => l.trim() || i === lines.length - 1).map((l) => /^[ \t]*/.exec(l)[0].length));
  if (!lines.at(-1).trim()) lines.pop();
  return lines.map((l) => l.slice(margin)).join('\n');
}

export const stringValue = (tok) => (tok.value[0] === 'r' ? contents(tok) : unescape(contents(tok)));

/** The numbers in `b"..."`. `\xff` is one of them, and any other character is as many as it needs. */
export function bytesValue({ value }) {
  const raw = value.slice(2, -1);
  const out = [];
  const add = (text) => out.push(...new TextEncoder().encode(text));
  let from = 0;
  for (const m of raw.matchAll(/\\x([\da-fA-F]{2})/g)) { add(unescape(raw.slice(from, m.index))); out.push(parseInt(m[1], 16)); from = m.index + m[0].length; }
  add(unescape(raw.slice(from)));
  return out;
}

/** The one character in `'a'`. Everything else in single quotes is a mistake where characters have a type. */
export const isChar = (tok, cfg) => hasChars(cfg) && tok.value[0] === "'";

/** Where the values stand in a page, as places in its token. */
export function holesIn(value, mark) {
  const holes = [];
  for (let i = 0; mark && i < value.length;) {
    if (value[i] === '\\') i += 2;
    else if (value.startsWith(mark, i)) { const end = holeEnd(value, i + mark.length, mark); holes.push([i, end]); i = end; } else i++;
  }
  return holes;
}

/** Text with values in it, cut into `{ text }` and `{ code, line, col }`. Null when there are none. */
export function templateParts(tok, cfg) {
  const mark = templateMark(cfg);
  const before = /^(?:html)?(?=")/.exec(tok.value)?.[0].length;
  if (!mark || before === undefined) return null;
  const raw = contents(tok);
  const parts = [];
  let from = 0;
  for (let i = 0; i < raw.length;) {
    if (raw[i] === '\\') i += 2;
    else if (!raw.startsWith(mark, i)) i++;
    else {
      const start = i + mark.length, end = holeEnd(raw, start, mark);
      const above = raw.slice(0, start).split('\n');
      if (i > from) parts.push({ text: unescape(raw.slice(from, i)) });
      parts.push({ code: raw.slice(start, end - 1), line: tok.line + above.length - 1 + (tok.value.startsWith('"""\n', before) ? 1 : 0), col: above.length > 1 ? above.at(-1).length + 1 : tok.col + before + 1 + start });
      from = i = end;
    }
  }
  if (!parts.length) return null;
  if (from < raw.length) parts.push({ text: unescape(raw.slice(from)) });
  return parts;
}
