import { isFloatUnit } from './nodes.js';
import { eitherOf, joinVersions, namedOnce, patternNames } from './patterns.js';
import { sendsBehindArrow, sayActor, applies, asksWhetherTaken, namesNodes, callsMessages, saysMessages, checksMessages, repliesLater, genericMessages, hasNotes, hasPatterns, hasTraits, hasTypes, joinsInPatterns, packsBytes, splitsPatterns, wholeSign, loopsOverParts, takesTuples, saysVoid, LOOP_ITEM, hasCLibraries } from './schema.js';
import { isServerLanguage, endsWithState, armSeparator, bytesValue, callsRegistries, canUpdate, concatSign, constructStyle, elseIfWord, errorWords, hasDownHandler, hasMacros, hasRegistries, hasSupervisors, isChar, isTrivia, joinAddress, lambdaExample, marksFields, methodsInside, mutableKeyword, newWord, nullLiteral, numberValue, recordWord, setsNextState, stringValue, supervisorWords, templateParts, tokenize, traitWord, usesArrows, variantWord } from './lexer.js';
import { PLError, foreignWordHint } from './errors.js';
import { canonicalName, convertName } from './naming.js';
import { parseSexpr } from './parser-sexpr.js';
import { expandMacros } from './macros.js';
import { Bytes, Char, Float, characters, isWhole } from './values.js';
import { isWrittenOut } from './formats.js';

/** Source text to syntax tree, for whatever language the config describes. Throws PLError. */
export function parse(code, cfg, tokens = tokenize(code, cfg)) {
  const bad = tokens.find((t) => t.error);
  if (bad) throw new PLError(bad.error, bad, 'syntax');
  const significant = tokens.filter((t) => !isTrivia(t));
  const program = cfg.blocks === 'sexpr' ? parseSexpr(significant, cfg) : new Parser(layout(significant, cfg), cfg).program();
  return hasMacros(cfg) ? expandMacros(program) : program;
}

/** The value inside a text, which is code of its own. Its tokens get their real position back. */
export function holeTokens({ code, line, col }, cfg, at) {
  const tokens = tokenize(code, cfg).filter((t) => !isTrivia(t)).map((t) => ({ ...t, col: t.line === 1 ? t.col + col - 1 : t.col, line: t.line + line - 1 }));
  const bad = tokens.find((t) => t.error);
  if (bad) throw new PLError(bad.error, bad, 'syntax');
  if (!tokens.length) throw new PLError('nothing to insert here: write a value, or put a backslash before the brace', at, 'syntax');
  return tokens;
}

const BINARY = [['??'], ['||', 'or'], ['&&', 'and'], ['==', '!='], ['<', '>', '<=', '>='], ['..', '..<'], ['+', '-'], ['*', '/', '%']];
/** Where sums start, which hold no `>`. */
const SUM = BINARY.findIndex((level) => level.includes('+'));
const ALIASES = { or: '||', and: '&&' };
const OPEN_ENDED = new Set(['=', ':=', '<-', '|>', '->', '<>', '++', '+', '-', '*', '/', '%', '==', '!=', '<=', '>=', '??', '&&', '||', '|', '&', 'and', 'or', 'not', '..', '..<', '!?', '!']);
const CONTINUES = new Set(['|>', '.', '?.', '|', '??', '&&', '||']);
const BLOCKY = new Set(['MacroDecl', 'Using', 'Fn', 'Handler', 'TypeDecl', 'TraitDecl', 'ImplDecl', 'ActorDecl', 'ServerDecl', 'SupervisorDecl', 'ProtocolDecl', 'If', 'Guard', 'Match', 'ForIn', 'CFor', 'While', 'Try', 'Receive', 'Test', 'CLibraryDecl']);
const NON_VALUE = new Set(['ExternDecl', 'Defer', 'Import', 'Module', 'RegistryDecl', 'Child', 'Monitor', 'Link', 'Stop', 'Tell', 'Next', 'Reply', 'Finish', 'Let', 'Assign', 'Return', 'Throw', 'Break', 'Continue']);

/** Whether a value can end with this token, so that a sign after it stands between two values. */
const endsValue = (tok) => Boolean(tok) && (['ident', 'type', 'number', 'string', 'char', 'bytes', 'html'].includes(tok.type) || [')', ']', '}'].includes(tok.value));

/** Turns line breaks and indentation into explicit tokens where the grammar cares about them. */
function layout(tokens, cfg) {
  const offside = cfg.blocks === 'indent';
  const wantsNewlines = offside || cfg.semicolons === 'optional';
  const arrow = armSeparator(cfg);
  const out = [];
  const brackets = [];
  const indents = [tokens[0]?.col ?? 1];
  const opened = []; // where the brackets around this token stand
  let closed = -1; // where the last bracket that was closed had started
  const mark = (type, at) => out.push({ type, value: '', line: at.line, col: at.col });

  // Whether the head of a function without a name ends here, so that its body follows.
  const isHead = (i) => {
    const { value } = tokens[i];
    if (cfg.lambda === 'fat') return value === '=>';
    if (cfg.lambda === 'thin') return value === '->';
    if (cfg.lambda === 'named') return value === ':' && tokens[i - 1]?.value === ')' && tokens[closed - 1]?.value === cfg.fnKeyword;
    if (value === '||') return !endsValue(tokens[i - 1]);
    if (value !== '|') return false;
    let start = i - 1;
    while (tokens[start]?.value === ',' || (tokens[start]?.type === 'ident' && tokens[start + 1]?.type !== 'ident')) start--;
    return tokens[start]?.value === '|' && start < i - 1 && !endsValue(tokens[start - 1]);
  };

  tokens.forEach((tok, i) => {
    const prev = tokens[i - 1];
    // Braces are blocks in one style only. In the others they hold a map.
    const inParens = typeof brackets.at(-1) === 'string' && (cfg.blocks === 'braces' ? '([' : '([{').includes(brackets.at(-1));
    // A text can end on another line than it begins.
    const breaks = prev && wantsNewlines && tok.line > prev.line + prev.value.split('\n').length - 1;
    // A function without a name can bring a block into parentheses, and in there lines count again.
    const head = breaks && offside && isHead(i - 1);
    if (breaks && (!inParens || head)) {
      const importsAll = prev.value === '*' && tokens[i - 2]?.value === 'import';
      // With indentation, a result on its own lines is a block, so the line does end after the arrow.
      const opens = head ? false : prev.value === '=>' || prev.value === arrow ? !offside : OPEN_ENDED.has(prev.value) && !importsAll;
      if (!opens && !CONTINUES.has(tok.value)) {
        mark('NEWLINE', tok);
        if (offside && tok.col > indents.at(-1)) {
          indents.push(tok.col);
          mark('INDENT', tok);
          if (inParens) brackets.push({ level: indents.length });
        }
        while (offside && tok.col < indents.at(-1)) {
          indents.pop();
          mark('DEDENT', tok);
          if (brackets.at(-1)?.level > indents.length) { brackets.pop(); break; }
          if (tok.col > indents.at(-1)) throw new PLError('indentation does not match any open block', tok, 'syntax');
        }
      }
    }
    if (tok.type === 'punct') {
      if ('([{'.includes(tok.value)) { brackets.push(tok.value); opened.push(i); } else if (')]}'.includes(tok.value)) {
        // The block of a function without a name ends with the parentheses around it.
        while (typeof brackets.at(-1) === 'object') {
          mark('NEWLINE', tok);
          for (const { level } = brackets.pop(); level && indents.length >= level; indents.pop()) mark('DEDENT', tok);
        }
        brackets.pop();
        closed = opened.pop() ?? -1;
      }
    } else if (cfg.blocks === 'keywords' && brackets.length && tok.type === 'keyword') {
      // `else if` goes on with the block that is open, and everything else that says `do` has its own `end`.
      if (tok.value === 'do' && tokens[i + 1]?.value !== ':') brackets.push({ level: 0 });
      else if (typeof brackets.at(-1) === 'object' && (tok.value === 'end' || tok.value === elseIfWord(cfg) || (tok.value === 'if' && prev.value === 'else' && prev.line === tok.line))) brackets.pop();
    }
    out.push(tok);
  });
  const last = tokens.at(-1);
  const end = { line: last?.line ?? 1, col: last ? last.col + last.value.length : 1 };
  if (last && wantsNewlines) mark('NEWLINE', end);
  if (offside) for (; indents.length > 1; indents.pop()) mark('DEDENT', end);
  mark('EOF', end);
  return out;
}

/** `after 100 -> ...` is no message, so it is kept apart from the arms that wait for one. */
export function received(arms) {
  const late = arms.find((a) => a.pattern.type === 'PAfter');
  return { arms: arms.filter((a) => a !== late), ...(late && { after: { ms: late.pattern.ms, body: late.body } }) };
}

/** The character between single quotes, where it has a type of its own. */
export function charValue(tok, cfg) {
  const value = stringValue(tok);
  if (characters(value, cfg).length !== 1) throw new PLError(`single quotes hold one character. A string is written \`${JSON.stringify(value)}\``, tok, 'syntax');
  return new Char(value);
}

/** What a declaration says about a field, apart from its name and type. Throws where the language has no place for it. */
export function checkedField(field, cfg, fail) {
  const { vis, mutable, default: value } = field;
  if (vis && !(cfg.fieldPrivacy === 'each' && ['pub_keyword', 'access_modifiers'].includes(cfg.visibility))) fail(cfg.fieldPrivacy === 'each' ? `the name of a field sets its visibility in ${cfg.name}` : `fields in ${cfg.name} have no visibility of their own${cfg.fieldPrivacy === 'type' ? `. An \`opaque\` type hides them all` : ''}`);
  if (mutable && !marksFields(cfg)) fail(`in ${cfg.name} the variable decides whether fields can change, and not the field`);
  if (value && cfg.fieldDefaults !== 'on') fail(`fields in ${cfg.name} have no default values`);
  return { name: field.name, ann: field.ann, ...(vis && { vis }), ...(mutable && { mutable }), ...(value && { default: value }), ...(field.notes && { notes: field.notes }) };
}

/** Whether a pattern asks for its fields by name. `parts` are `{ name, pattern }` with a name where one is written. */
export function ctorPattern(name, parts, open, fail) {
  const named = parts.filter((p) => p.name).length;
  if (!named && !open) return { type: 'PCtor', name, args: parts.map((p) => p.pattern) };
  if (named !== parts.length) fail('either all parts of a pattern have a name or none');
  return { type: 'PCtor', name, fields: parts, ...(open && { open }) };
}

/** How a function on one line looks in this language. */
export const shortExample = (cfg) => `${cfg.fnKeyword} double(n)${{ equals: ` ${cfg.assignOp} n * 2`, arrow: ' => n * 2', block: { keywords: ', do: n * 2', indent: ': n * 2', braces: ' { n * 2 }' }[cfg.blocks] }[cfg.shortFn]}`;

class Parser {
  constructor(tokens, cfg) {
    this.toks = tokens;
    this.cfg = cfg;
    this.pos = 0;
    this.noStruct = false;
    this.types = hasTypes(cfg);
    this.required = cfg.semicolons === 'required';
    this.words = errorWords(cfg);
    this.mut = mutableKeyword(cfg);
    this.nil = nullLiteral(cfg);
    this.elseIf = elseIfWord(cfg);
    this.actors = cfg.concurrency === 'actors';
    this.given = new Map(); // what `actors.cast` and `actors.call` got, as a step of |> puts something in front
    this.clauses = cfg.fnClauses === 'clauses';
    this.unclosed = null; // the last function, if it ended without closing a block
    this.inValue = 0; // inside an `if` or `match` whose result is used
    this.style = constructStyle(cfg);
    this.sign = concatSign(cfg);
    this.levels = BINARY.map((level) => (this.sign !== '+' && level[0] === '+' ? [...level, this.sign] : level));
    this.records = [recordWord(cfg), variantWord(cfg), traitWord(cfg), 'impl', 'alias', 'newtype', 'actor', 'server', 'supervisor', 'protocol', hasNotes(cfg) && 'annotation'].filter(Boolean);
  }

  // ---- token access
  get tok() { return this.toks[this.pos]; }
  get prev() { return this.toks[this.pos - 1]; }
  peek(n = 1) { return this.toks[Math.min(this.pos + n, this.toks.length - 1)]; }
  is(tok, ...values) { return tok.type !== 'string' && values.includes(tok.value) && tok.value !== ''; }
  at(...values) { return this.is(this.tok, ...values); }
  atKeyword(word) { return this.tok.type === 'keyword' && this.tok.value === word; }
  next() { return this.toks[this.pos++]; }
  eat(value) { return this.at(value) ? this.next() : null; }
  /** Two words that only mean something next to each other, so both can be names elsewhere. */
  eatWords(can, first, second) {
    if (!can || this.tok.type === 'string' || this.tok.value !== first || this.toks[this.pos + 1]?.value !== second) return false;
    this.pos += 2;
    return true;
  }
  skipNewlines() { while (this.tok.type === 'NEWLINE') this.pos++; }
  isName(tok) { return tok.type === 'ident' || tok.type === 'type'; }
  isUpper(tok) { return this.isName(tok) && /^\p{Lu}/u.test(tok.value); }

  describe(tok) {
    return { EOF: 'end of file', NEWLINE: 'end of line', INDENT: 'deeper indentation', DEDENT: 'end of block' }[tok.type] ?? `\`${tok.value}\``;
  }

  fail(message, tok = this.tok) {
    const hint = [this.prev, tok].filter((t) => t?.type === 'ident' || t?.type === 'type').map((t) => foreignWordHint(t.value, this.cfg)).find(Boolean);
    throw new PLError(hint ?? sayActor(message, this.cfg), tok, 'syntax');
  }

  expect(value, why = '') {
    return this.eat(value) ?? this.expected(`\`${value}\`${why ? ` ${why}` : ''}`);
  }

  nameToken(what) {
    if (this.isName(this.tok)) return this.next();
    return this.expected(what);
  }

  node(type, at, props) { return { type, ...props, loc: { line: at.line, col: at.col } }; }

  /** Tries a parse and rewinds if it does not fit. */
  attempt(fn) {
    const start = this.pos;
    try {
      const result = fn();
      if (result) return result;
    } catch (e) {
      if (!(e instanceof PLError)) throw e;
    }
    this.pos = start;
    return null;
  }

  withStructs(allowed, fn) {
    const saved = this.noStruct;
    this.noStruct = !allowed;
    try { return fn(); } finally { this.noStruct = saved; }
  }

  /** An expression directly before a block, where `Name {` must not read as a struct literal. */
  head() { return this.withStructs(false, () => this.expression()); }

  // ---- program and blocks
  program() {
    const body = this.statements();
    if (this.tok.type === 'INDENT') this.fail('unexpected indentation');
    if (this.tok.type !== 'EOF') this.unexpected();
    return { type: 'Program', body };
  }

  atBlockEnd(offset = 0) {
    const t = this.peek(offset);
    if (t.type === 'EOF' || t.type === 'DEDENT') return true;
    if (t.type === 'NEWLINE') return this.atBlockEnd(offset + 1);
    if (t.type === 'keyword') return ['end', 'else', this.elseIf, 'case', 'default', this.words.handle].includes(t.value);
    return this.is(t, '}');
  }

  statements() {
    const body = [];
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      if (this.tok.type === 'INDENT') this.fail('unexpected indentation');
      const node = this.statement();
      this.terminate(node);
      body.push(node);
    }
    this.skipNewlines();
    return this.joined(body);
  }

  /** A name stands for one part of a value. */
  once(patterns) { namedOnce(patterns, (message, at) => this.fail(message, { ...at })); }

  /** The versions of a function become one function. */
  joined(nodes, options) { return this.clauses ? joinVersions(nodes, (message, at) => this.fail(message, { ...at }), options) : nodes; }

  terminate(node) {
    if (this.prev.type === 'DEDENT' || (BLOCKY.has(node.type) && node !== this.unclosed)) { this.eat(';'); this.skipNewlines(); return; }
    if (this.required) {
      if (this.eat(';')) { this.skipNewlines(); return; }
      if ((this.cfg.returnStyle === 'implicit' || this.inValue) && (!NON_VALUE.has(node.type) || node.gives) && this.atBlockEnd()) { this.skipNewlines(); return; }
      const p = this.prev;
      this.fail('expected `;` at the end of this statement', { ...p, type: 'punct', col: p.col + p.value.length });
    }
    if (this.eat(';') || this.tok.type === 'NEWLINE') { this.skipNewlines(); return; }
    if (!this.atBlockEnd()) this.unexpected();
  }

  open() {
    const { blocks } = this.cfg;
    if (blocks === 'braces') return this.expect('{', 'to open a block');
    if (blocks === 'keywords') return this.expect('do', 'to open a block');
    const colon = this.expect(':', 'to open a block');
    this.indentIn();
    return colon;
  }

  indentIn() {
    if (this.tok.type !== 'NEWLINE' || this.peek().type !== 'INDENT') this.fail('expected an indented block');
    this.pos += 2;
  }

  close(opener) {
    const { blocks } = this.cfg;
    if (blocks === 'indent') {
      if (this.tok.type !== 'DEDENT') this.unexpected();
      return this.next();
    }
    if (blocks === 'keywords' && !this.atKeyword('end')) this.lacksEnd(this.withoutEnd());
    return this.expect(blocks === 'braces' ? '}' : 'end', `to close the block opened on line ${opener.line}`);
  }

  // ---- an `end` that is missing, or one too many. Only a program that is wrong is looked at for this, so how far in
  // its lines are never matters for one that is right.

  lacksEnd(found) {
    if (found) this.fail(`this ${found.shown.type === 'keyword' ? `\`${found.shown.value}\`` : 'block'} seems to have no \`end\`, ${found.why}`, found.shown);
  }

  /** Whether a `do` has an `end` of its own. That of an `elsif` belongs to its `if`. */
  opensBlock(i) {
    const isWord = (t, word) => t?.type === 'keyword' && t.value === word;
    if (!isWord(this.toks[i], 'do') || (this.toks[i + 1] && this.is(this.toks[i + 1], ':'))) return false;
    for (let at = i - 1; at >= 0 && this.toks[at].type !== 'NEWLINE' && !isWord(this.toks[at], 'do') && !isWord(this.toks[at], 'end'); at--) {
      if ((this.elseIf && isWord(this.toks[at], this.elseIf)) || (isWord(this.toks[at], 'if') && isWord(this.toks[at - 1], 'else'))) return false;
    }
    return true;
  }

  /** The tokens up to this place, each with whether a line begins with it and the first one of its line. */
  *seen() {
    let first = null;
    for (let i = 0; i <= this.pos; i++) {
      const t = this.toks[i];
      if (t.type === 'NEWLINE') continue;
      const begins = first?.line !== t.line;
      if (begins) first = t;
      yield { t, i, begins, first };
    }
  }

  /**
   * If an `end` is missing somewhere, mostly only how far in the lines are says where. This finds the first block
   * without one before this place, by the token its line begins with, and what shows that.
   */
  withoutEnd() {
    const declares = new Set([this.cfg.fnKeyword, 'pub', 'public', 'private', 'type', 'import', 'trait', ...this.records]);
    const open = []; // blocks and brackets, each with the first token of its line, and the one to show
    for (const { t, i, begins, first } of this.seen()) {
      const last = open.at(-1);
      if (begins && last?.isBlock) {
        const { from, shown } = last;
        // Between declarations, the next one is enough.
        const isNew = t.type === 'keyword' && ((t.col === 1 && declares.has(t.value)) || (t.value === 'on' && from.value === 'on' && t.col <= from.col));
        if (isNew) return { shown, why: `as \`${t.value}\` on line ${t.line} begins something new` };
        if (t.col < from.col && !this.hasOwnEnd(i, from)) return { shown, why: 'as the lines after it stand further left' };
      }
      if (t.type === 'keyword' && t.value === 'end') while (open.length && !open.pop().isBlock);
      else if (this.is(t, '(', '[', '{')) open.push({ isBlock: false, from: first, shown: t });
      else if (this.is(t, ')', ']', '}')) {
        if (last?.isBlock && open.some((o) => !o.isBlock)) return { shown: last.shown, why: `as the \`${t.value}\` on line ${t.line} comes before it` };
        if (last && !last.isBlock) open.pop();
      // In a call the line can begin with much else, so that shows the `do`.
      } else if (this.opensBlock(i)) open.push({ isBlock: true, from: first, shown: last && !last.isBlock ? t : first });
    }
    return null;
  }

  /** Whether an `end` stands right below the beginning of a block after all, so only the lines in it are oddly placed. */
  hasOwnEnd(from, { col }) {
    // Another one that begins there has its own.
    const next = this.toks.find((t, i) => i >= from && t.type !== 'NEWLINE' && t.col === col && (i === 0 || this.toks[i - 1].type === 'NEWLINE') && !this.is(t, 'else', this.elseIf));
    return next?.type === 'keyword' && next.value === 'end';
  }

  /** An `end` that is further in than the block it closes, so another one is left at last. */
  endTooMany() {
    const open = [];
    for (const { t, i, begins, first } of this.seen()) {
      if (t.type !== 'keyword') continue;
      if (t.value === 'end') { const from = open.pop(); if (from && begins && t.col > from.col) return t; }
      if (this.opensBlock(i)) open.push(first);
    }
    return null;
  }

  /** Something that cannot stand here. It can also be about an `end` further up. */
  unexpected() {
    const t = this.tok;
    this.keywordAsName();
    if (this.cfg.blocks === 'keywords') {
      const isOn = t.type === 'keyword' && t.value === 'on';
      if (isOn || this.is(t, ')', ']', '}')) this.lacksEnd(this.withoutEnd());
      const tooMany = (isOn || (t.type === 'keyword' && t.value === 'end')) && this.endTooMany();
      if (tooMany) this.fail('this `end` seems to be one too many, as no block begins above it in this column', tooMany);
    }
    return this.fail(`unexpected ${this.describe(t)}`);
  }

  expected(what) {
    this.keywordAsName();
    return this.fail(`expected ${what}, found ${this.describe(this.tok)}`);
  }

  /** A keyword where only a name makes sense. */
  keywordAsName() {
    const t = this.tok;
    if (t.type !== 'keyword' || !this.is(this.peek(), ':', ',', ')', '=', '->')) return;
    if (['end', 'do', 'else', this.elseIf, 'self', 'true', 'false', this.nil].includes(t.value)) return;
    // There, a colon can also open a block.
    if (this.cfg.blocks === 'indent' && this.is(this.peek(), ':') && this.peek(2).type === 'NEWLINE') return;
    this.fail(`\`${t.value}\` is a keyword in ${this.cfg.name}, so nothing can have it as its name`);
  }

  block() {
    const opener = this.open();
    const body = this.withStructs(true, () => this.statements());
    this.close(opener);
    return body;
  }

  /** if/else and try/catch share this: keyword blocks stay open across the sections. */
  sectioned(sectionWord, parseHead) {
    const { blocks } = this.cfg;
    const opener = this.open();
    const first = this.withStructs(true, () => this.statements());
    if (blocks !== 'keywords') this.close(opener);
    const mark = this.pos;
    if (blocks === 'braces') this.skipNewlines();
    if (sectionWord === 'else' && this.elseIf && this.atKeyword(this.elseIf)) return { first, second: this.if() };
    if (!this.atKeyword(sectionWord)) {
      this.pos = mark;
      if (blocks === 'keywords') this.close(opener);
      return { first, second: null };
    }
    this.next();
    const head = parseHead();
    if (head?.chained) return { first, second: head.chained };
    let second;
    if (blocks === 'keywords') {
      second = this.withStructs(true, () => this.statements());
      this.close(opener);
    } else second = this.block();
    return { first, second, head };
  }

  // ---- statements
  statement() {
    const around = this.replyFrom;
    this.replyFrom = null;
    const node = this.readStatement();
    this.replyFrom = around;
    return node;
  }

  /** Whether a `with` that comes here is the one of `reply`, and does not change what stands before it. */
  atEndOfReply() {
    if (this.replyFrom == null || !this.atKeyword('with')) return false;
    let depth = 0;
    for (const t of this.toks.slice(this.replyFrom, this.pos)) depth += this.is(t, '(', '[', '{') ? 1 : this.is(t, ')', ']', '}') ? -1 : 0;
    return depth === 0;
  }

  withExample(name) { return this.cfg.blocks === 'braces' ? `with { ${name}: ... }` : `with (${name}: ...)`; }

  /** The parts of the state that change, after `reply value` or `next`. */
  stateChanges(after) {
    const t = this.tok;
    if (!this.atKeyword('with')) this.fail(`expected \`with\` after \`${after}\`, as in \`${after} ${this.withExample('count')}\`${after === 'next' ? '. If nothing changes, write `return`' : ''}`);
    this.next();
    const [open, close] = this.cfg.blocks === 'braces' ? '{}' : '()';
    this.expect(open, 'before what changes');
    const changes = this.args(close);
    if (!changes.length || changes.some((c) => !c.name)) this.fail('name the parts of the state that change, like count: 1', t);
    return changes;
  }

  readStatement() {
    const t = this.tok;
    const { cfg } = this;
    if (this.isFunctionStart()) return this.fn();
    const label = this.label();
    if (label) return label;
    if (this.at('@')) {
      const notes = this.notes();
      const node = this.declaration();
      if (node.type !== 'TypeDecl') this.fail('an annotation stands before a type, a variant or a field', t);
      node.notes = notes;
      return node;
    }
    if (t.type === 'keyword') {
      switch (t.value) {
        case 'pub': case 'public': case 'private': case 'async': case 'extern': case 'macro': return this.declaration();
        case 'struct': case 'class': case 'trait': case 'interface': case 'impl': case 'type': case 'enum': case 'alias': case 'newtype': case 'opaque': case 'open': case 'actor': case 'server': case 'supervisor': case 'protocol': case 'annotation': return this.declaration();
        case 'return': {
          this.next();
          if (this.tok.type === 'NEWLINE' || this.at(';') || this.atBlockEnd()) return this.node('Return', t, { value: null });
          const first = this.expression();
          if (!this.at(',')) return this.node('Return', t, { value: first });
          const items = [first];
          while (this.eat(',')) items.push(this.expression());
          return this.node('Return', t, { value: this.node('Tuple', t, { items }) });
        }
        case 'break': case 'continue': {
          this.next();
          const target = this.isName(this.tok) && this.tok.line === t.line ? this.next().value : null;
          if (target && cfg.loopExit !== 'labeled') this.fail(`loops in ${cfg.name} have no labels`, this.prev);
          return this.node(t.value === 'break' ? 'Break' : 'Continue', t, target ? { label: target } : {});
        }
        case 'loop': this.next(); return this.node('While', t, { cond: this.node('Bool', t, { value: true }), body: this.block() });
        case 'if': if (cfg.conditional !== 'if_expr') return this.if(); break;
        case 'guard': {
          this.next();
          const cond = this.head();
          if (!this.atKeyword('else')) this.fail('expected `else` after the condition of `guard`');
          this.next();
          return this.node('Guard', t, { word: 'guard', cond, body: this.block() });
        }
        case 'unless': this.next(); return this.node('Guard', t, { word: 'unless', cond: this.head(), body: this.block() });
        case 'next': {
          this.next();
          if (endsWithState(cfg)) {
            if (this.isName(this.tok) && this.is(this.peek(), cfg.assignOp)) this.fail(`the next state is said at the end of a handler: write \`next ${this.withExample(this.tok.value)}\`, or \`reply ... ${this.withExample(this.tok.value)}\` in a call`);
            // Without changes it only says that the reply comes later.
            const isAll = repliesLater(cfg) && (['NEWLINE', 'DEDENT', 'EOF'].includes(this.tok.type) || this.at(';') || this.atBlockEnd());
            return this.node('Finish', t, { value: null, changes: isAll ? [] : this.stateChanges('next') });
          }
          const { value: name } = this.nameToken('a state name');
          this.expect(cfg.assignOp, 'after the state name');
          return this.node('Next', t, { name, value: this.expression() });
        }
        case 'defer': this.next(); return this.node('Defer', t, { value: this.statement() });
        case 'using': {
          this.next();
          const { value: name } = this.nameToken('a name for what is opened');
          this.expect(cfg.assignOp, 'after the name');
          return this.node('Using', t, { name, value: this.head(), body: this.block() });
        }
        case 'reply': if (endsWithState(cfg)) {
          this.next();
          if (this.atKeyword('with')) this.fail('`reply` needs a value before `with`. Where nobody waits for one, write `next with`');
          this.replyFrom = this.pos;
          const value = this.expression();
          this.replyFrom = null;
          if (!this.atKeyword('with')) this.fail(`\`reply\` also says how the state changes: \`reply value ${this.withExample('count')}\`. If it stays the same, ${cfg.returnStyle === 'implicit' ? 'write the value alone, or `return value`' : 'write `return value`'}`, t);
          return this.node('Finish', t, { value, changes: this.stateChanges('reply') });
        }
        this.next(); return this.node('Reply', t, { value: this.expression() });
        case 'delegate': {
          this.next();
          this.replyFrom = this.pos;
          const value = this.expression();
          this.replyFrom = null;
          return this.node('Finish', t, { value, delegated: true, changes: this.atKeyword('with') ? this.stateChanges('delegate value') : [] });
        }
        case 'stop': this.next(); return this.node('Stop', t);
        case 'monitor': case 'link': this.next(); return this.node(t.value === 'link' ? 'Link' : 'Monitor', t, { value: this.expression() });
        case 'registry': {
          this.next();
          const props = checksMessages(this.cfg) ? this.annotated('a registry name') : { name: this.nameToken('a registry name').value };
          return this.node('RegistryDecl', t, { ...props, ...(this.eatWords(namesNodes(this.cfg), 'across', 'nodes') && { across: true }) });
        }
        case 'for': return this.for();
        case 'while': { this.next(); const cond = this.head(); return this.node('While', t, { cond, body: this.block() }); }
        case 'try': return this.try();
        case 'import': case 'from': return this.import();
        case 'module': this.next(); return this.node('Module', t, { name: this.nameToken('a module name').value });
        case 'test': {
          this.next();
          if (this.tok.type !== 'string') this.fail('a test needs a description in quotes');
          return this.node('Test', t, { name: stringValue(this.next()), body: this.block() });
        }
        case this.words.raise: this.next(); return this.node('Throw', t, { value: this.expression() });
        default:
      }
      if (t.value === cfg.varKeyword || t.value === this.mut) return this.let();
    }
    if (cfg.varKeyword === 'none') {
      const decl = this.takenApart(t, { mutable: false }) ?? this.implicitDeclaration();
      if (decl) return decl;
    }
    if (this.saysMessage('cast')) {
      const message = this.saidMessage('cast');
      return this.node('Tell', t, { target: this.postfix(this.primary()), message, ...this.delayed() });
    }
    const target = this.expression();
    if (this.at('=', ':=', '<-') && (this.at(cfg.assignOp) || !this.at('<-') || cfg.concurrency !== 'csp_channels')) {
      if (!this.at(cfg.assignOp)) this.fail(`${cfg.name} assigns with \`${cfg.assignOp}\`, not \`${this.tok.value}\``);
      if (!['Ident', 'Field', 'Index'].includes(target.type)) this.fail(this.isUpper(t) && hasPatterns(cfg) && cfg.varKeyword !== 'none' ? `only names, fields and elements can be assigned to. To destructure a value, start with \`${cfg.varKeyword}\`` : 'only names, fields and elements can be assigned to', t);
      this.next();
      const value = this.expression();
      if (target.type === 'Ident' && cfg.varKeyword === 'none') return this.node('Let', t, { names: [target.name], mutable: false, implicit: true, ann: null, value });
      return this.node('Assign', t, { target, value });
    }
    if (this.at('<-') && this.arrows() && this.eat('<-')) return this.node('ChanSend', t, { channel: target, value: this.expression() });
    if (this.actors && this.at('!')) {
      this.sends('operator');
      this.next();
      const message = this.expression();
      return this.node('Tell', t, { target, message, ...(this.eatWord('after') && { delay: this.binary(0) }) });
    }
    return target;
  }

  /** `import users`, `import { a, b } from users` or `from users import a, b`; `*` stands for every name. */
  import() {
    const t = this.next();
    const { cfg } = this;
    const pythonic = cfg.blocks !== 'braces';
    if (cfg.importStyle === 'qualified') return this.node('Import', t, { ref: this.source() });
    if (pythonic !== (t.value === 'from')) this.fail(`write \`${pythonic ? 'from users import' : 'import'} ${cfg.importStyle === 'open' ? '*' : pythonic ? 'name' : '{ name }'}${pythonic ? '' : ' from users'}\``, t);
    const ref = pythonic ? this.source() : null;
    if (pythonic) this.expect('import', 'after the module');
    const names = this.importedNames(!pythonic);
    if (!pythonic) this.expect('from', 'before the module');
    return this.node('Import', t, { ref: ref ?? this.source(), ...(names ? { names } : { open: true }) });
  }

  importedNames(braced) {
    if (this.cfg.importStyle === 'open') { this.expect('*', `: imports in ${this.cfg.name} bring in everything`); return null; }
    if (this.at('*')) this.fail(`imports in ${this.cfg.name} list the names they need`);
    if (braced) this.expect('{', 'before the imported names');
    const names = [];
    do {
      this.skipNewlines();
      if (braced && this.at('}')) break;
      names.push(this.nameToken('a name to import').value);
      if (braced) this.skipNewlines();
    } while (this.eat(','));
    if (braced) this.expect('}', 'after the imported names');
    return names;
  }

  /** A quoted path, or dotted names. */
  source() {
    if (this.tok.type === 'string') return stringValue(this.next());
    const parts = [this.nameToken('a module name or a quoted path').value];
    while (this.eat('.')) parts.push(this.nameToken('a module name').value);
    return parts.join('.');
  }

  /** `outer: for ...` */
  label() {
    const t = this.tok;
    if (!this.isName(t) || !this.is(this.peek(), ':') || !['for', 'while', 'loop'].includes(this.peek(2).value) || this.peek(2).type !== 'keyword') return null;
    if (this.cfg.loopExit !== 'labeled') this.fail(`loops in ${this.cfg.name} have no labels`);
    this.pos += 2;
    return { ...this.statement(), label: t.value };
  }

  eatWord(word) { return this.atKeyword(word) ? this.next() : null; }

  /** Messages are written in one way only. */
  sends(style) {
    const { cfg } = this;
    if (cfg.messageSyntax === style) return;
    this.fail(`messages in ${cfg.name} are sent with \`${{ operator: 'actor ! Message()', method: 'actor.cast(Message())', function: 'cast(actor, Message())' }[cfg.messageSyntax]}\``);
  }

  /** `x: Int = 1`, `Int x = 1` and `a, b = f()` in languages without a binding keyword. */
  implicitDeclaration() {
    const t = this.tok;
    if (!this.isName(t)) return null;
    return this.attempt(() => {
      const { names, ann } = this.bindingTarget();
      if ((names.length === 1 && !ann) || !this.eat(this.cfg.assignOp)) return null;
      return { names, ann };
    }) && this.finishImplicit(t);
  }

  finishImplicit(t) {
    this.pos = this.toks.indexOf(t);
    const { names, ann } = this.bindingTarget();
    this.expect(this.cfg.assignOp);
    return this.node('Let', t, { names, mutable: false, ann, value: this.expression() });
  }

  let() {
    const t = this.next();
    const mutable = t.value === this.mut || Boolean(this.mut && this.mut !== 'var' && this.eat(this.mut));
    const parts = this.takenApart(t, { mutable });
    if (parts) return parts;
    const { names, ann } = this.bindingTarget();
    if (!this.at(this.cfg.assignOp)) {
      if (this.at(':')) this.fail(`${this.cfg.name} does not write types after names`);
      if (this.at('=', ':=', '<-')) this.fail(`${this.cfg.name} assigns with \`${this.cfg.assignOp}\`, not \`${this.tok.value}\``);
    }
    this.expect(this.cfg.assignOp, 'after the name');
    return this.node('Let', t, { names, mutable, ann, value: this.expression() });
  }

  /** `Point(x, y) = p`: one name for every part of a value. */
  takenApart(at, props) {
    if (!this.isUpper(this.tok) || !this.is(this.peek(), '(', '{')) return null;
    let end = 1;
    for (let depth = 0; this.peek(end).type !== 'EOF'; end++) {
      if (this.is(this.peek(end), '(', '[', '{')) depth++;
      if (this.is(this.peek(end), ')', ']', '}') && --depth === 0) break;
    }
    // With `=` for both, the one of the binding comes first.
    const named = wholeSign(this.cfg) === 'as' && this.is(this.peek(end + 1), 'as') && this.is(this.peek(end + 3), this.cfg.assignOp);
    // `Ok(n) or Err(n) = result`
    const split = this.is(this.peek(end + 1), 'or', '||') && this.onThisLine(this.pos + end + 1, this.cfg.assignOp);
    if (!named && !split && !this.is(this.peek(end + 1), this.cfg.assignOp)) return null;
    if (!hasPatterns(this.cfg)) this.fail(`${this.cfg.name} has no patterns. Read the fields one by one`, at);
    const either = this.eitherPattern();
    const pattern = this.at('as') ? this.whole(either) : either;
    this.once([pattern]);
    this.expect(this.cfg.assignOp, 'after the pattern');
    return this.node('Let', at, { names: patternNames(pattern), ...props, ann: null, pattern, value: this.expression() });
  }

  /** Whether this sign comes on the line of a token, outside of brackets. */
  onThisLine(from, sign) {
    let depth = 0;
    for (const t of this.toks.slice(from)) {
      if (['NEWLINE', 'INDENT', 'DEDENT', 'EOF'].includes(t.type) || (!depth && this.is(t, ';'))) return false;
      depth += this.is(t, '(', '[', '{') ? 1 : this.is(t, ')', ']', '}') ? -1 : 0;
      if (!depth && this.is(t, sign)) return true;
    }
    return false;
  }

  bindingTarget() {
    const { name, ann } = this.annotated('a name');
    const names = [name];
    while (this.eat(',')) names.push(this.nameToken('a name').value);
    return { names, ann };
  }

  /** A name with an optional type, in the configured order. */
  annotated(what) {
    if (this.types && this.cfg.typeSyntax === 'prefix') {
      const typed = this.attempt(() => {
        const ann = this.typeExpr();
        return this.isName(this.tok) ? { name: this.next().value, ann } : null;
      });
      if (typed) return typed;
    }
    const name = this.nameToken(what).value;
    const ann = this.types && this.cfg.typeSyntax === 'colon_suffix' && this.eat(':') ? this.typeExpr() : null;
    return { name, ann };
  }

  /** Whether `users.` stands here, in front of a type. */
  atModule() { return this.isName(this.tok) && !this.isUpper(this.tok) && this.is(this.peek(), '.') && this.isName(this.peek(2)); }

  typeExpr() {
    const borrow = Boolean(this.eat('&'));
    let t;
    if (this.atKeyword(this.cfg.fnKeyword)) {
      // A function type is a signature without the names.
      this.next();
      this.expect('(', 'before the parameter types');
      const args = [];
      while (!this.at(')')) { args.push(this.typeExpr()); if (!this.eat(',')) break; }
      this.expect(')', 'to close the parameter types');
      t = { name: 'Function', args: [...args, this.returnType(true) ?? (this.cfg.returnArrow === 'none' ? null : { name: 'Unit', args: [] })] };
    } else if (this.eat('(')) {
      const args = [this.typeExpr()];
      while (this.eat(',')) args.push(this.typeExpr());
      this.expect(')');
      t = { name: 'Tuple', args };
    } else {
      const within = this.atModule() ? this.next().value : null;
      if (within) this.next();
      if (!this.isUpper(this.tok)) this.expected('a type');
      if (saysVoid(this.cfg) && this.at('Unit')) this.fail(`${this.cfg.name} calls it \`Void\``);
      t = { name: saysVoid(this.cfg) && this.at('Void') ? 'Unit' : this.tok.value, args: [], ...(within && { within }) };
      this.next();
      const [open, close] = { angle: '<>', square: '[]', none: '  ' }[this.cfg.generics];
      if (this.cfg.generics !== 'none' && this.eat(open)) {
        t.args.push(this.typeExpr());
        while (this.eat(',')) t.args.push(this.typeExpr());
        this.expect(close, 'to close the type arguments');
      }
    }
    if (this.cfg.nullSafety === 'nullable' && this.eat('?')) t.nullable = true;
    if (borrow) t.borrow = true;
    return t;
  }

  /** `[T, U: Ord]` after a name that is being declared. */
  typeParams() {
    const { cfg } = this;
    const [open, close] = { angle: '<>', square: '[]' }[cfg.generics] ?? [];
    if (!this.types || !open || !this.eat(open)) return {};
    const typeParams = [];
    do {
      const name = this.nameToken('a type parameter');
      if (!this.isUpper(name)) this.fail('type parameters start with a capital letter', name);
      const bounds = [];
      if (this.eat(':')) {
        if (cfg.bounds !== 'named') this.fail(`generic code in ${cfg.name} ${cfg.bounds === 'late' ? 'is checked for every type it is used with, so it needs no bounds' : 'asks for nothing: take the functions it needs as parameters'}`, this.prev);
        do bounds.push(this.nameToken('what the type has to do, like Ord').value); while (this.eat('+'));
      }
      typeParams.push({ name: name.value, bounds });
    } while (this.eat(','));
    this.expect(close, 'to close the type parameters');
    return { typeParams };
  }

  if() {
    const t = this.next();
    const cond = this.head();
    const { first, second } = this.sectioned('else', () => {
      if (!this.atKeyword('if')) return null;
      if (this.elseIf) this.fail(`${this.cfg.name} writes \`${this.elseIf}\` instead of \`else if\``);
      return { chained: this.if() };
    });
    return this.node('If', t, { cond, then: first, else: second });
  }

  for() {
    const t = this.next();
    if (this.cfg.loops === 'c_for') {
      this.expect('(', 'after `for`');
      const [init, cond, step] = this.withStructs(true, () => {
        const a = this.statement(); this.expect(';', 'between loop clauses');
        const b = this.expression(); this.expect(';', 'between loop clauses');
        return [a, b, this.statement()];
      });
      this.expect(')', 'to close the loop header');
      return this.node('CFor', t, { init, cond, step, body: this.block() });
    }
    let { name, parts } = this.loopVariable('a loop variable'), index = null;
    if (this.eat(',')) {
      if (parts.length) this.fail('only the last loop variable is destructured: for i, (a, b) in ...');
      index = name;
      ({ name, parts } = this.loopVariable('a second loop variable'));
    }
    this.expect('in', 'after the loop variable');
    const iter = this.head();
    return this.node('ForIn', t, { ...(index && { index }), name, iter, body: [...parts, ...this.block()] });
  }

  /** One name, or several in parentheses. Then the loop begins with lines that take the tuple apart. */
  loopVariable(what) {
    const parts = [];
    return { name: this.named(this.names(what, loopsOverParts(this.cfg)), LOOP_ITEM, parts), parts };
  }

  /** What stands where a value gets a name: `pair`, or `(key, (first, second))` as the token and what is in it. */
  names(what, apart) {
    const t = this.tok;
    if (!apart || !this.eat('(')) return this.nameToken(what).value;
    const items = [];
    do items.push(this.names('a name', takesTuples(this.cfg))); while (this.eat(','));
    this.expect(')', 'after the names for a tuple');
    return { t, items };
  }

  /** The name for a value. For a tuple it is one that no program can write, and `lines` get what names its parts. */
  named(names, whole, lines) {
    if (typeof names === 'string') return names;
    const { t, items } = names, inner = [];
    if (items.length < 2) this.fail('a tuple has at least two parts, as in `(a, b)`', t);
    lines.push(this.node('Let', t, { names: items.map((x, i) => this.named(x, `${whole}[${i}]`, inner)), mutable: this.cfg.mutability === 'mutable_default', ann: null, value: this.node('Ident', t, { name: whole }) }), ...inner);
    return whole;
  }

  try() {
    const t = this.next();
    const { first, second, head } = this.sectioned(this.words.handle, () => {
      const paren = this.eat('(');
      if (this.isUpper(this.tok) && this.peek().value === 'as') this.pos += 2;
      const name = this.nameToken('a name for the error').value;
      if (paren) this.expect(')');
      return { name };
    });
    if (!second) this.fail(`\`try\` needs a \`${this.words.handle}\` section`);
    return this.node('Try', t, { body: first, name: head.name, handler: second });
  }

  match() {
    const t = this.next();
    const subject = this.head();
    const opener = this.open();
    const arms = this.withStructs(true, () => (t.value === 'switch' ? this.cases() : this.arms()));
    this.close(opener);
    if (!arms.length) this.fail(`\`${t.value}\` needs at least one branch`, t);
    return this.node('Match', t, { subject, arms });
  }

  cases() {
    const arms = [];
    this.skipNewlines();
    while (this.atKeyword('case') || this.atKeyword('default')) {
      const t = this.next();
      const pattern = t.value === 'default' ? { type: 'PWild', loc: { line: t.line, col: t.col } } : this.pattern();
      const when = t.value === 'default' ? null : this.guard();
      this.noBar(':');
      this.expect(':', 'after the case');
      let body;
      if (this.cfg.blocks === 'indent') { this.indentIn(); body = this.statements(); this.next(); } else body = this.statements();
      this.once([pattern]);
      arms.push({ pattern, ...(when && { when }), body });
      this.skipNewlines();
    }
    return arms;
  }

  arms(inReceive = false) {
    const arms = [];
    const arrow = armSeparator(this.cfg);
    let goesOn = null; // where the branch above began, if one line is all that fits in it
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      const at = this.tok, from = this.pos;
      const waits = inReceive && this.eatWord('after');
      let pattern, when;
      try {
        pattern = waits ? { type: 'PAfter', ms: this.binary(0) } : this.pattern();
        when = waits ? null : this.guard();
        if (!waits) this.noBar(arrow);
        this.expect(arrow, 'after the pattern');
      } catch (e) {
        if (!(e instanceof PLError) || !goesOn || at.col <= goesOn.col || this.onThisLine(from, arrow)) throw e;
        this.fail(`a branch with several lines needs a block: ${this.cfg.blocks === 'keywords' ? `\`... ${arrow} do\`, and \`end\`` : `\`... ${arrow} {\`, and \`}\``} below its last line`, at);
      }
      let body, isBlock = true;
      if (this.cfg.blocks === 'indent' && this.tok.type === 'NEWLINE') {
        this.indentIn(); body = this.statements(); this.next();
      } else if ((this.cfg.blocks === 'braces' && this.at('{')) || (this.cfg.blocks === 'keywords' && this.atKeyword('do'))) body = this.block();
      else { body = [this.statement()]; isBlock = this.prev.type === 'DEDENT'; }
      goesOn = isBlock || this.cfg.blocks === 'indent' ? null : at;
      this.once([pattern]);
      arms.push({ pattern, ...(when && { when }), body });
      const separated = this.eat(',') || this.eat(';') || this.tok.type === 'NEWLINE';
      this.skipNewlines();
      if (!separated && !isBlock && !this.atBlockEnd()) this.fail('expected `,` or a new line before the next arm');
    }
    return arms;
  }

  /** Many expect `|` between two patterns. */
  noBar(arrow = armSeparator(this.cfg)) { if (this.at('|') && splitsPatterns(this.cfg)) this.fail(`\`or\` stands between two patterns: \`1 or 2${arrow === ':' ? '' : ' '}${arrow} ...\``); }

  pattern() {
    const pattern = this.eitherPattern();
    return this.at('as', '=') ? this.whole(pattern) : pattern;
  }

  /** `"apple" or "pear"`: one of several patterns. */
  eitherPattern() {
    const first = this.onePattern();
    if (!this.at('or', '||')) return first;
    if (!splitsPatterns(this.cfg)) this.fail(`patterns in ${this.cfg.name} have no \`or\`: write a branch for each`);
    const all = [first];
    while (this.eat('or') || this.eat('||')) all.push(this.onePattern());
    return { ...eitherOf(all, (message, at) => this.fail(message, { ...at })), loc: first.loc };
  }

  onePattern() {
    const { line, col } = this.tok;
    const first = { ...this.anyPattern(), loc: { line, col } };
    return this.at(this.sign) ? { ...this.joinedPattern(first), loc: { line, col } } : first;
  }

  /** `Circle(r) as shape`: a name for the whole value, next to what is in it. */
  whole(pattern) {
    const { loc } = pattern;
    const sign = wholeSign(this.cfg);
    if (!this.at(sign)) this.fail(sign ? `a name for the whole value stands after \`${sign}\` in ${this.cfg.name}` : `patterns in ${this.cfg.name} have no name for the whole value. Bind it first, and destructure it inside`);
    if (pattern.type === 'PWild' || pattern.type === 'PBind') this.fail('this stands for the whole value already, so one name is enough', { ...loc });
    this.next();
    const t = this.tok;
    if (!this.isName(t) || this.isUpper(t) || t.value === '_') this.expected('a name for the whole value');
    this.next();
    return { type: 'PWhole', pattern, name: t.value, nameLoc: { line: t.line, col: t.col }, loc };
  }

  /** `"GET " + path`: known text or bytes around one part that is open. */
  joinedPattern(first) {
    const { cfg, sign } = this;
    const at = this.tok;
    if (!joinsInPatterns(cfg)) this.fail(`patterns in ${cfg.name} cannot join. Test the prefix of a string inside`);
    const parts = [first];
    while (this.eat(sign)) { const { line, col } = this.tok; parts.push({ ...this.anyPattern(), loc: { line, col } }); }
    const isOpen = (p) => p.type === 'PBind' || p.type === 'PWild';
    const known = (p) => p.type === 'PLiteral' && (typeof p.value === 'string' || p.value instanceof Bytes);
    const odd = parts.find((p) => !isOpen(p) && !known(p));
    if (odd) this.fail(`a pattern joins strings or bytes with one name, like \`"GET " ${sign} path\``, { ...odd.loc });
    const open = parts.filter(isOpen);
    if (!open.length) this.fail('everything here is known, so write it as one', at);
    if (open.length > 1) this.fail('only one part can be open, or nobody could say where it ends', { ...open[1].loc });
    const given = parts.filter(known);
    if (given.some((p) => typeof p.value !== typeof given[0].value)) this.fail('this joins a string and bytes, which no value is', at);
    const all = (list) => (!list.length ? null : typeof list[0].value === 'string' ? list.map((p) => p.value).join('') : new Bytes(list.flatMap((p) => p.value.data)));
    const place = parts.indexOf(open[0]);
    const [before, after] = [parts.slice(0, place), parts.slice(place + 1)].map(all);
    if (![before, after].some((v) => (typeof v === 'string' ? v : v?.data ?? '').length)) this.fail('nothing is known here, so the name is enough', at);
    return { type: 'PJoin', before, after, items: open };
  }

  /** Whether `<<` stands here. A type parameter never starts a value. */
  atPacked() { const next = this.peek(); return this.at('<') && this.is(next, '<') && next.line === this.tok.line && next.col === this.tok.col + 1; }

  /** `<<size: U16, data: Bytes(size) | rest>>`: how bytes are taken apart, and how they are made. */
  packed(read, taking) {
    const { cfg } = this;
    const opener = this.tok;
    if (!packsBytes(cfg)) this.fail(`${cfg.name} has no \`<<...>>\` for the parts of bytes`);
    this.pos += 2;
    const [items, units] = [[], []];
    const names = new Set();
    let rest = null, bits = 0;
    const whole = (at) => { if (bits % 8) this.fail(`the bits before this make ${bits}, and a byte has 8`, at); };
    this.skipNewlines();
    while (!this.at('>')) {
      if (this.at('..')) { rest = this.restOf('spread', read); break; }
      const t = this.tok;
      const item = read();
      const known = item.type === 'Bytes' || item.value instanceof Bytes;
      const unit = known && !this.at(':') ? null : this.unit(taking, names);
      if (unit?.name === 'Bits') bits += unit.size; else whole(t);
      // Rounded as they are, floats are seldom equal to a number that somebody writes.
      if (taking && item.type === 'PLiteral' && !known && isFloatUnit(unit)) this.fail('a float is taken out with a name, and compared after that', t);
      if (taking && !['PBind', 'PWild'].includes(item.type) && !(item.type === 'PLiteral' && (known ? !unit : unit?.name !== 'Bytes' && isWhole(item.value)))) this.fail('a part of bytes is a name, `_`, an integer, or bytes as they are', t);
      if (item.type === 'PBind') names.add(item.name);
      items.push(item);
      units.push(unit);
      this.skipNewlines();
      if (this.at('|')) { rest = this.restOf('bar', read); this.skipNewlines(); break; }
      if (!this.eat(',')) break;
      this.skipNewlines();
    }
    whole(this.tok);
    if (!this.at('>') || !this.is(this.peek(), '>')) this.expected(`\`>>\` to close the bytes opened on line ${opener.line}`);
    this.pos += 2;
    if (!items.length) this.fail(rest ? 'nothing is taken off here, so the name is enough' : 'no bytes at all are `b""`', opener);
    if (taking && rest && !['PBind', 'PWild'].includes(rest.type)) this.fail('the rest is a name or `_`', opener);
    return { items, units, rest };
  }

  /** `: U16`, `: Little(U16)`, `: Bits(4)` or `: Bytes(size)`: how a part is stored. */
  unit(taking, names) {
    this.expect(':', 'and how this is stored, like `: U8`');
    const t = this.nameToken('how this is stored');
    const number = (tok) => { if (!/^([UI](8|16|32|64)|F(32|64))$/.test(tok.value)) this.fail(`\`${tok.value}\` does not say how many bytes this takes. There are U8 to U64, I8 to I64, F32, F64, Little(U16), Bits(4) and Bytes(4)`, tok); return tok.value; };
    const inside = (get) => { this.expect('(', `after \`${t.value}\``); const value = get(); this.expect(')', `to close \`${t.value}\``); return value; };
    if (t.value === 'Little') {
      const name = inside(() => number(this.nameToken('a type')));
      if (name.endsWith('8')) this.fail('a single byte has no order', t);
      return { name, size: null, little: true };
    }
    if (t.value === 'Bits') {
      const size = inside(() => { const n = this.tok; const value = n.type === 'number' ? numberValue(this.next()) : null; if (typeof value !== 'number' || value < 1 || value > 63) this.fail('Bits takes a number from 1 to 63', n); return value; });
      return { name: 'Bits', size, little: false };
    }
    if (t.value !== 'Bytes') return { name: number(t), size: null, little: false };
    if (!taking) { if (this.at('(')) this.fail('all of these bytes go in, so `Bytes` is enough'); return { name: 'Bytes', size: null, little: false }; }
    if (!this.at('(')) this.fail(`say how many, like \`Bytes(4)\`, or take the rest with \`${this.cfg.listPattern === 'bar' ? '| rest' : '..rest'}\``);
    const size = inside(() => this.binary(SUM));
    const check = (n) => {
      if (n.type === 'Num' && isWhole(n.value)) return;
      if (n.type === 'Ident') { if (!names.has(n.name)) this.fail(`\`${n.name}\` is no part that stands before this one`, { ...n.loc }); return; }
      if (n.type === 'Binary' && ['+', '-', '*'].includes(n.op)) { check(n.left); check(n.right); return; }
      this.fail('a size is made of integers and parts that stand before it, with `+`, `-` and `*`', { ...(n.loc ?? t) });
    };
    check(size);
    return { name: 'Bytes', size, little: false };
  }

  /** The rest of a list, after `|` or `..`. */
  restOf(sign, read) {
    const { cfg } = this;
    if (sign !== cfg.listPattern) this.fail(`a list with a rest looks like \`${cfg.listPattern === 'bar' ? '[first | rest]' : '[first, ..rest]'}\` in ${cfg.name}`);
    this.next();
    return read();
  }

  anyPattern() {
    const t = this.tok;
    if (this.atPacked()) return { type: 'PBytes', ...this.packed(() => { const { line, col } = this.tok; return { ...this.anyPattern(), loc: { line, col } }; }, true) };
    if (this.eat('[')) {
      const items = [];
      let rest = null;
      while (!this.at(']')) {
        if (this.at('..')) { rest = this.restOf('spread', () => (this.at(']') ? { type: 'PWild' } : this.pattern())); break; }
        items.push(this.pattern());
        if (this.at('|')) { rest = this.restOf('bar', () => this.pattern()); break; }
        if (!this.eat(',')) break;
      }
      this.expect(']', 'to close the list');
      return { type: 'PList', items, rest };
    }
    if (this.eat('(')) {
      const items = [this.pattern()];
      while (this.eat(',')) items.push(this.pattern());
      this.noBar();
      this.expect(')', 'to close the pattern');
      return items.length === 1 ? items[0] : { type: 'PTuple', items };
    }
    if (t.type === 'number' || (this.at('-') && this.peek().type === 'number')) {
      const sign = this.eat('-') ? -1 : 1;
      const value = numberValue(this.next());
      return { type: 'PLiteral', value: sign === 1 ? value : value instanceof Float ? new Float(-value.v) : -value };
    }
    if (t.type === 'html') this.fail('a page cannot be a pattern');
    if (t.type === 'bytes') { this.next(); return { type: 'PLiteral', value: new Bytes(bytesValue(t)) }; }
    if (t.type === 'string') { this.next(); return { type: 'PLiteral', value: isChar(t, this.cfg) ? charValue(t, this.cfg) : stringValue(t) }; }
    if (this.at('true', 'false')) return { type: 'PLiteral', value: this.next().value === 'true' };
    if (this.at(this.nil)) { this.next(); return this.nil === 'None' ? { type: 'PCtor', name: 'None', args: [] } : { type: 'PLiteral', value: null }; }
    if (this.atKeyword('else')) { this.next(); return { type: 'PWild' }; }
    if (!this.isName(t)) this.expected('a pattern');
    this.next();
    if (t.value === '_') return { type: 'PWild' };
    if (!this.isUpper(t) && this.at('.') && this.isName(this.peek())) {
      this.next();
      if (!this.isUpper(this.tok)) this.fail('a pattern has the name of a variant after the module');
      return { ...this.anyPattern(), module: t.value };
    }
    if (this.isUpper(t) && this.at('{') && this.style === 'braces') return this.fieldPatterns(t.value, '}');
    if (!this.at('(')) return this.isUpper(t) ? { type: 'PCtor', name: t.value, args: [] } : { type: 'PBind', name: t.value };
    return this.fieldPatterns(t.value, ')');
  }

  /** `(first, second)`, `(x: a, y: 0)` or `{ x, y: 0 }`. `..` stands for the fields that are left out. */
  fieldPatterns(name, close) {
    this.next();
    const parts = [];
    let open = false;
    const braces = close === '}';
    if (braces) this.skipNewlines();
    while (!this.at(close)) {
      if (this.at('..')) { this.leftOut(); open = true; break; }
      const t = this.tok;
      if (this.isName(t) && this.is(this.peek(), ':')) {
        this.pos += 2;
        const short = this.at(',', close);
        if (short) this.shorthand(t, `${t.value}: ${t.value}`);
        parts.push({ name: t.value, pattern: short ? { type: 'PBind', name: t.value, loc: { line: t.line, col: t.col } } : this.pattern() });
      } else if (braces) {
        this.nameToken('a field name');
        this.shorthand(t, `${t.value}: ${t.value}`);
        parts.push({ name: t.value, pattern: { type: 'PBind', name: t.value, loc: { line: t.line, col: t.col } } });
      } else parts.push({ pattern: this.pattern() });
      const more = this.eat(',') || (braces && this.tok.type === 'NEWLINE');
      if (braces) this.skipNewlines();
      if (!more) break;
    }
    if (braces) this.skipNewlines();
    this.noBar();
    this.expect(close, 'to close the pattern');
    return ctorPattern(name, parts, open, (message) => this.fail(message));
  }

  leftOut() {
    const { cfg } = this;
    if (cfg.construct === 'order') this.fail(`fields are destructured in order in ${cfg.name}: write \`_\` for each one that does not matter, or only the name`);
    if (cfg.fieldRest !== 'marked') this.fail(`patterns in ${cfg.name} simply leave out the other fields`);
    this.next();
  }

  /** A field and a variable with the same name can be one word in some languages. */
  shorthand(tok, full) { if (this.cfg.fieldShorthand !== 'on' || this.style === 'order') this.fail(`write the field and its value: \`${full}\``, tok); }

  // ---- declarations
  isFunctionStart() {
    const { fnKeyword, varKeyword } = this.cfg;
    if (!this.atKeyword(fnKeyword) || !this.isName(this.peek())) return false;
    if (fnKeyword !== varKeyword) return true;
    // `def Point(x, y) = p` takes a point apart. Functions can only start with a capital letter where that makes them public.
    if (this.isUpper(this.peek()) && (this.cfg.visibility !== 'capitalized' || this.peek().type === 'type')) return false;
    // `def first[T](...)` is a function, `def List[Int] items = ...` is not.
    const [open, close] = this.cfg.generics === 'square' ? '[]' : '<>';
    let at = 2;
    if (this.is(this.peek(at), open)) for (let depth = 0; ; at++) {
      if (this.peek(at).type === 'EOF') return false;
      if (this.is(this.peek(at), open)) depth++;
      if (this.is(this.peek(at), close) && --depth === 0) { at++; break; }
    }
    return this.is(this.peek(at), '(');
  }

  declaration() {
    const t = this.tok;
    let vis = null, isAsync = false;
    if (this.at('pub', 'public', 'private') && this.tok.type === 'keyword') vis = this.next().value === 'private' ? 'priv' : 'pub';
    if (this.atKeyword('async')) { this.next(); isAsync = true; }
    if (this.isFunctionStart()) return this.fn({ vis, async: isAsync, at: t });
    if (!isAsync && this.eatWord('extern')) {
      if (hasCLibraries(this.cfg)) return this.cLibrary(t, vis);
      if (!this.at(this.cfg.fnKeyword)) this.fail(`\`extern\` declares a C function: extern ${this.cfg.fnKeyword} name(...)`);
      const { body, async: _, ...signature } = this.fn({ vis, signatureOnly: true });
      return { ...signature, type: 'ExternDecl' };
    }
    if (!isAsync && !vis && this.eatWord('macro')) {
      const { value: name } = this.nameToken('a macro name');
      const params = this.params().map((p) => p.name);
      return this.node('MacroDecl', t, { name, params, body: this.block() });
    }
    const marks = {};
    if (!isAsync) for (const word of ['opaque', 'open']) if (this.eatWord(word)) marks[word] = true;
    const kw = this.tok.type === 'keyword' ? this.tok.value : '';
    const binds = kw ? [this.cfg.varKeyword, this.mut].includes(kw) : this.cfg.varKeyword === 'none' && this.isName(this.tok) && this.is(this.peek(), this.cfg.assignOp, ':', ',');
    if (vis && !isAsync && !Object.keys(marks).length && binds) return { ...this.statement(), loc: { line: t.line, col: t.col }, vis };
    if (isAsync || !this.records.includes(kw)) this.expected('a declaration');
    this.next();
    const name = this.nameToken('a name').value;
    const generic = ['actor', 'server', 'supervisor', 'protocol', 'trait', 'interface', 'annotation'].includes(kw) ? {} : this.typeParams();
    if (kw === 'annotation') {
      const params = this.at('(') ? this.params() : [];
      const open = params.find((p) => !p.ann);
      if (open) this.fail(`\`${open.name}\` in \`@${name}\` needs a type`, t);
      return this.unclosed = this.node('AnnotationDecl', t, { name, vis, params });
    }
    if (kw === 'alias' || kw === 'newtype') {
      this.expect('=', 'after the new name');
      const to = this.typeExpr();
      return this.unclosed = kw === 'alias' ? this.node('AliasDecl', t, { name, vis, ...generic, to })
        : this.node('TypeDecl', t, { kind: 'adt', distinct: true, name, vis, ...marks, ...generic, variants: [{ name, fields: [{ name: 'value', ann: to }] }] });
    }
    if (kw === 'type' || kw === 'enum') {
      const short = kw === 'type' && this.cfg.dataModel === 'adt' && this.cfg.productForm === 'short' && this.at('(');
      const variants = short ? [{ name, fields: this.fieldList() }] : kw === 'enum' ? this.shapes() : this.variants();
      if (!short && variants.length === 1 && variants[0].name === name && this.oneShape) this.fail(`\`${name}\` has only one variant: write \`${this.oneShape(name)}\``, t);
      const node = this.node('TypeDecl', t, { kind: 'adt', name, vis, ...marks, ...generic, variants });
      return kw === 'enum' ? node : this.unclosed = node;
    }
    if (kw === 'actor' || kw === 'server') return isServerLanguage(this.cfg) ? this.server(t, name, vis) : this.actor(t, name, vis);
    if (kw === 'supervisor') return this.supervisor(t, name, vis);
    if (kw === 'protocol') return this.protocol(t, name, vis);
    if (kw === 'impl') {
      const target = this.eat('for') ? this.nameToken('a type name').value : name;
      const of = target === name ? generic : this.typeParams();
      return this.node('ImplDecl', t, { trait: target === name ? null : name, target, ...of, methods: this.members(false).methods });
    }
    if (kw === 'trait' || kw === 'interface') {
      const { fields, methods } = this.members(true);
      if (hasTraits(this.cfg) && fields.length) this.fail('a trait only lists functions', t);
      if (fields.length) this.fail(`${kw === 'trait' ? 'a trait' : 'an interface'} says what a type can do, and holds no fields`, t);
      return this.node('TraitDecl', t, { name, vis, methods });
    }
    const parent = kw === 'class' && this.eatWord('extends') ? this.nameToken('a class name').value : undefined;
    const traits = [];
    if (methodsInside(this.cfg) && this.eatWord('implements')) do traits.push(this.nameToken(`${traitWord(this.cfg) === 'trait' ? 'a trait' : 'an interface'}`).value); while (this.eat(','));
    const { fields, methods } = this.members(false);
    const props = { kind: kw, name, vis, ...marks, ...generic, fields };
    if (parent) props.parent = parent;
    if (traits.length) props.traits = traits;
    if (methodsInside(this.cfg)) props.methods = methods;
    else if (methods.length) this.fail(this.cfg.dataModel === 'adt' ? 'a struct holds data only. A function that takes it stands on its own' : 'structs hold data only; put functions in an `impl` block', methods[0].loc);
    return this.node('TypeDecl', t, props);
  }

  /** `extern "libm.so.6" on other threads { fn cos(x: Float) -> Float }` */
  cLibrary(t, vis) {
    const { fnKeyword, varKeyword } = this.cfg;
    const stays = 'the functions of a C library stay in this file. A function that calls them can be for others';
    if (vis) this.fail(stays, t);
    const of = (what) => { if (this.tok.type !== 'string') this.fail(what); return stringValue(this.next()); };
    const library = of(`\`extern\` names a C library and its functions: extern "libz.so.1", and then a block with \`${fnKeyword} name(...)\``);
    let runs = 'here';
    if (this.is(this.tok, 'on')) {
      this.next();
      if (!this.is(this.tok, 'one', 'other')) this.fail('expected which threads call it, as in `on one thread` or `on other threads`');
      runs = this.next().value === 'one' ? 'one' : 'others';
      if (!this.is(this.tok, runs === 'one' ? 'thread' : 'threads')) this.fail('expected `on one thread` or `on other threads`');
      this.next();
    }
    const opener = this.open(), types = [], functions = [];
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      const at = this.tok;
      const own = this.tok.type === 'keyword' && this.at('pub', 'public', 'private') ? (this.next().value === 'private' ? 'priv' : 'pub') : null;
      if (this.is(this.tok, 'type')) {
        this.next();
        types.push({ name: this.nameToken('a type name').value, vis: own, loc: { line: at.line, col: at.col } });
        if (this.at('=', '(', '<', '[')) this.fail('only C knows what is in this type, so it is only a name');
      } else if (this.atKeyword(fnKeyword) || (fnKeyword === varKeyword && this.at(fnKeyword))) {
        if (own) this.fail(stays, at);
        const { type: _, async: __, body: ___, ...f } = this.fn({ at, signatureOnly: true });
        const open = f.params.find((p) => p.default || p.name === 'self');
        if (open) this.fail(open.name === 'self' ? 'a function of C belongs to no value' : `\`${open.name}\` cannot have a default value: C knows none`, open.loc ?? at);
        if (this.is(this.tok, 'as')) { this.next(); f.symbol = of('the name that a function has in C is a string: `as "compressBound"`'); }
        if (this.at('do', '{', '=>', ',', this.cfg.assignOp)) this.fail('a function of C has its body in the library');
        functions.push({ ...f, symbol: f.symbol ?? f.name });
      } else this.fail(`a C library has \`${fnKeyword}\` and \`type\`, found ${this.describe(this.tok)}`);
      if (!(this.eat(';') || (!this.required && (this.tok.type === 'NEWLINE' || this.atBlockEnd())))) this.required ? this.fail('expected `;` at the end of this declaration') : this.unexpected();
      this.skipNewlines();
    }
    this.close(opener);
    if (!functions.length) this.fail(`nothing of \`${library}\` is used here: this lists no functions`, t);
    return this.node('CLibraryDecl', t, { library, runs, types, functions });
  }

  /** How this language writes a type with one shape, or null where that is one variant. */
  get oneShape() {
    const { cfg } = this;
    const word = recordWord(cfg);
    if (cfg.dataModel === 'adt' && cfg.productForm === 'variant') return null;
    return (name) => (word ? `${word} ${name}` : `type ${name}(...)`);
  }

  /** `@json.Name("userName")`, any number of them, each maybe on a line of its own. */
  notes() {
    const notes = [];
    while (this.at('@')) {
      const at = this.next();
      let { value: name } = this.nameToken('the name of an annotation'), module = null;
      if (this.eat('.')) { module = name; name = this.nameToken('the name of an annotation').value; }
      const args = [];
      if (this.eat('(')) {
        while (!this.at(')')) {
          const start = this.tok;
          const value = this.withStructs(true, () => this.expression());
          if (!isWrittenOut(value)) this.fail(`\`@${name}\` takes values that are written out here, and nothing that has to be worked out`, start);
          args.push(value);
          if (!this.eat(',')) break;
        }
        this.expect(')', 'to close the annotation');
      }
      notes.push({ module, name, args, loc: { line: at.line, col: at.col } });
      this.skipNewlines();
    }
    return notes;
  }

  /** `pub mut x: Int = 0`, with the parts this language has. */
  field(what) {
    const notes = this.notes();
    const at = this.tok;
    let vis = null;
    if (this.tok.type === 'keyword' && this.at('pub', 'public', 'private')) vis = this.next().value === 'private' ? 'priv' : 'pub';
    const mutable = Boolean(this.mut && this.eatWord(this.mut));
    const field = { ...this.annotated(what), vis, mutable, ...(notes.length && { notes }) };
    if (this.at('=', ':=', '<-')) {
      this.expect(this.cfg.assignOp, 'before the default value');
      field.default = this.withStructs(true, () => this.expression());
    }
    return checkedField(field, this.cfg, (message) => this.fail(message, at));
  }

  /** Fields in parentheses. */
  fieldList() {
    const fields = [];
    this.expect('(');
    while (!this.at(')')) { fields.push(this.field('a field name')); if (!this.eat(',')) break; }
    this.expect(')', 'to close the fields');
    return fields;
  }

  /** The block of an `enum`: one shape per line. */
  shapes() {
    const variants = [];
    const opener = this.open();
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      const notes = this.notes();
      const name = this.nameToken('a variant name').value;
      variants.push({ name, fields: this.at('(') ? this.fieldList() : [], ...(notes.length && { notes }) });
      if (!(this.eat(',') || this.eat(';') || this.tok.type === 'NEWLINE' || this.atBlockEnd())) this.unexpected();
      this.skipNewlines();
    }
    this.close(opener);
    if (!variants.length) this.fail('an enum needs at least one variant', opener);
    return variants;
  }

  /** `message Job(n: Int)` lines come first, then what the actor does. */
  actor(t, name, vis) {
    const opener = this.open();
    const messages = [];
    this.skipNewlines();
    while (this.atKeyword('message')) {
      const at = this.next();
      const message = this.nameToken('a message name');
      messages.push({ name: message.value, params: this.at('(') ? this.params() : [], loc: { line: at.line, col: at.col } });
      this.terminate({ type: 'Let' });
    }
    const body = this.withStructs(true, () => this.statements());
    this.close(opener);
    return this.node('ActorDecl', t, { name, vis, messages, body });
  }

  server(t, name, vis) {
    const { cfg } = this;
    const params = this.at('(') ? this.params() : [];
    const state = [], handlers = [];
    const kinds = cfg.handlers === 'split' ? ['call', 'cast'] : ['on'];
    const opener = this.open();
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      const at = this.tok;
      if (at.type !== 'keyword' || !['state', 'down', ...kinds].includes(at.value)) this.notSaid() ?? this.fail(`a server holds \`state\` and ${[cfg.handlers === 'split' ? '`call` / `cast`' : '`on`', hasDownHandler(cfg) && '`down`'].filter(Boolean).join(' / ')} handlers, found ${this.describe(at)}`);
      this.next();
      if (at.value === 'state') {
        const { name: field, ann } = this.annotated('a state name');
        this.expect(cfg.assignOp, 'after the state name');
        state.push({ name: field, ann, value: this.withStructs(true, () => this.expression()), loc: { line: at.line, col: at.col } });
        this.terminate({ type: 'Let' });
      } else if (at.value === 'down') {
        handlers.push(this.handler(at, { kind: 'down', name: 'Down', params: this.params(false, true), ret: null }));
      } else {
        const message = this.nameToken('a message name');
        if (!this.isUpper(message)) this.fail('message names start with a capital letter', message);
        if (message.value === 'Down' && hasDownHandler(cfg)) this.fail(`${cfg.name} takes this news in its own handler: \`down(who, reason)\``, message);
        const handler = { kind: at.value, name: message.value, ...this.openTypes(), params: this.at('(') ? this.params(false, true) : [], ret: at.value === 'cast' ? null : this.returnType(), ...(at.value !== 'cast' && this.from()) };
        handlers.push(this.handler(at, handler));
      }
    }
    this.close(opener);
    return this.node('ServerDecl', t, { name, vis, params, state, handlers: this.joined(handlers) });
  }

  /** `from caller`, after the reply of a message. The word means this only here. */
  from() {
    if (!repliesLater(this.cfg) || this.tok.value !== 'from' || !['ident', 'keyword'].includes(this.tok.type) || this.peek().type === 'NEWLINE') return {};
    this.next();
    const name = this.nameToken('a name for the caller, as in `from caller`');
    if (this.isUpper(name)) this.fail('this is a name for the caller, as in `from caller`', name);
    return { from: name.value };
  }

  /** The types that whoever sends a message settles. */
  openTypes() {
    if (genericMessages(this.cfg)) return this.typeParams();
    if (this.at('[') || this.at('<')) this.fail(`messages in ${this.cfg.name} carry the types they are declared with`);
    return {};
  }

  /** Stops where a message is declared with a word of those who send it. */
  notSaid() {
    if (this.cfg.handlers === 'shared' && (this.saysMessage('call') || this.saysMessage('cast'))) this.fail(`a message is declared with \`on ${this.peek().value}\`. Whoever sends it picks \`call\`, to wait for the reply, or \`cast\``);
    return null;
  }

  /** The messages of a protocol, each on a line of its own and without a body. */
  protocol(t, name, vis) {
    const kinds = this.cfg.handlers === 'split' ? ['call', 'cast'] : ['on'];
    const messages = [];
    const opener = this.open();
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      const at = this.tok;
      if (at.type !== 'keyword' || !kinds.includes(at.value)) this.notSaid() ?? this.fail(`a protocol lists messages with ${kinds.map((k) => `\`${k}\``).join(' / ')}, found ${this.describe(at)}`);
      this.next();
      const message = this.nameToken('a message name');
      if (!this.isUpper(message)) this.fail('message names start with a capital letter', message);
      messages.push({ kind: at.value, name: message.value, ...this.openTypes(), params: this.at('(') ? this.params() : [], ret: at.value === 'cast' ? null : this.returnType(), loc: { line: at.line, col: at.col } });
      this.terminate({ type: 'Let' });
    }
    this.close(opener);
    return this.node('ProtocolDecl', t, { name, vis, messages });
  }

  handler(at, props) {
    const when = this.guard();
    if (when && !this.clauses) this.fail(`handlers in ${this.cfg.name} have one body, so nothing chooses between them`, when.loc);
    const node = this.finished(this.node('Handler', at, { ...props, when, body: this.fnBody() }));
    this.terminate(node);
    return node;
  }

  supervisor(t, name, vis) {
    const words = supervisorWords(this.cfg);
    const params = this.at('(') ? this.params() : [];
    const node = { name, vis, params, strategy: 'one', limit: null, children: [] };
    const opener = this.open();
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      const at = this.tok;
      const { value } = at;
      if (!['child', words.strategy, words.limit].includes(value)) this.fail(`a supervisor holds \`${words.strategy}\`, \`${words.limit}\` and \`child\`, found ${this.describe(at)}`);
      this.next();
      if (value === words.strategy) node.strategy = this.wordOf(words.strategies, 'a strategy');
      else if (value === words.limit) {
        const count = this.wholeNumber();
        this.expect('per', 'between the number of restarts and the milliseconds');
        node.limit = { count, per: this.wholeNumber() };
      } else node.children.push(this.child(at, words));
      this.terminate({ type: 'Child' });
    }
    this.close(opener);
    return this.node('SupervisorDecl', t, node);
  }

  child(at, words) {
    const value = this.unary();
    // One of another module has that in front.
    if (value.type !== 'Call' && !(value.type === 'MethodCall' && /^\p{Lu}/u.test(value.name ?? value.method ?? ''))) this.fail('`child` needs a call, like child Worker()', at);
    const named = this.eat('as') ? (hasRegistries(this.cfg) ? { address: this.binary(0) } : { as: this.nameToken('a name for the child').value }) : {};
    const restart = this.isName(this.tok) && this.tok.line === at.line ? this.wordOf(words.restarts, 'when to restart') : 'permanent';
    return this.node('Child', at, { value, ...named, restart });
  }

  /** One word out of a fixed set, whatever its spelling: one_for_one, oneForOne. */
  wordOf(options, what) {
    const word = canonicalName(this.tok.value);
    const found = Object.keys(options).find((k) => canonicalName(options[k]) === word);
    if (!found) this.expected(`${what} (${Object.values(options).map((o) => convertName(o, this.cfg.naming)).join(', ')})`);
    this.next();
    return found;
  }

  wholeNumber() {
    const value = this.tok.type === 'number' ? numberValue(this.tok) : NaN;
    if (!Number.isInteger(value)) this.expected('an integer');
    this.next();
    return value;
  }

  variants() {
    this.expect('=', 'after the type name');
    this.eat('|');
    const variants = [];
    do {
      const notes = this.notes();
      const { value: name } = this.nameToken('a variant name');
      variants.push({ name, fields: this.at('(') ? this.fieldList() : [], ...(notes.length && { notes }) });
    } while (this.eat('|'));
    return variants;
  }

  members(signaturesOnly) {
    const fields = [], methods = [];
    const opener = this.open();
    this.skipNewlines();
    while (!this.atBlockEnd()) {
      const t = this.tok;
      const start = this.pos;
      let vis = null;
      if (this.tok.type === 'keyword' && this.at('pub', 'public', 'private')) vis = this.next().value === 'private' ? 'priv' : 'pub';
      if (this.atKeyword('async') || this.isFunctionStart()) {
        const isAsync = Boolean(this.eat('async'));
        methods.push(this.fn({ vis, async: isAsync, at: t, signatureOnly: signaturesOnly }));
      } else { this.pos = start; fields.push(this.field('a field or function')); }
      if (!(this.eat(',') || this.eat(';') || this.tok.type === 'NEWLINE' || this.atBlockEnd() || ['DEDENT'].includes(this.prev.type) || this.is(this.prev, '}', 'end'))) {
        this.unexpected();
      }
      this.skipNewlines();
    }
    this.close(opener);
    return { fields, methods: signaturesOnly ? methods : this.joined(methods, { counts: false }) };
  }

  fn({ vis = null, async: isAsync = false, at = this.tok, signatureOnly = false } = {}) {
    this.expect(this.cfg.fnKeyword);
    // What is written elsewhere can have a name that is a word here, like `as`.
    const name = (signatureOnly && this.tok.type === 'keyword' ? this.next() : this.nameToken('a function name')).value;
    const generic = this.typeParams();
    const params = this.params(true, !signatureOnly);
    const ret = this.returnType(false, params);
    const when = signatureOnly ? null : this.guard();
    if (when && !this.clauses) this.fail(`functions in ${this.cfg.name} have one body, so nothing chooses between them`, when.loc);
    const body = signatureOnly ? null : this.fnBody();
    return this.finished(this.node('Fn', at, { name, vis, async: isAsync, ...generic, params, ret, when, body }));
  }

  /** Remembers a function that ends with its line instead of a block. */
  finished(node) {
    if (!node.body || this.wasShort) this.unclosed = node;
    this.wasShort = false;
    if (!node.when) delete node.when;
    return node;
  }

  /** `when n > 0` after a pattern, or null. */
  guard() {
    const { armGuard, name } = this.cfg;
    const word = ['when', 'if'].find((w) => this.atKeyword(w) || (w === 'when' && this.at(w)));
    if (!word) return null;
    if (armGuard === 'none') this.fail(`patterns in ${name} have no guards: test the rest inside`);
    if (word !== armGuard) this.fail(`conditions on a pattern start with \`${armGuard}\` in ${name}`);
    this.next();
    return this.withStructs(false, () => this.binary(0));
  }

  /** What a function does: a block, or something shorter on the same line. Null for a line that only holds types. */
  fnBody() {
    const { cfg } = this;
    const { blocks, shortFn } = cfg;
    const sign = this.at('=>') ? 'arrow' : this.at('=', ':=', '<-') ? 'equals'
      : blocks === 'keywords' && this.at(',') && this.is(this.peek(), 'do') ? 'block'
        : blocks === 'indent' && this.at(':') && !['NEWLINE', 'EOF'].includes(this.peek().type) ? 'block' : null;
    if (!sign) {
      if (this.clauses && (this.tok.type === 'NEWLINE' || this.at(';') || this.tok.type === 'EOF')) return null;
      return this.block();
    }
    if (sign !== shortFn || (sign === 'equals' && !this.at(cfg.assignOp))) this.fail(`functions in ${cfg.name} ${shortFn === 'none' ? 'always have a block' : `fit on one line as \`${shortExample(cfg)}\``}`);
    this.next();
    let body;
    if (sign === 'block') {
      if (blocks === 'keywords') { this.next(); this.expect(':', 'after `do`'); this.skipNewlines(); }
      body = [this.withStructs(true, () => this.statement())];
    } else {
      const value = this.withStructs(true, () => this.valued(() => this.expression()));
      body = [cfg.returnStyle === 'explicit' ? { type: 'Return', value, loc: value.loc } : value];
    }
    this.wasShort = true;
    return body;
  }

  params(defaults = false, patterns = false) {
    this.expect('(', 'before the parameters');
    const params = [];
    while (!this.at(')')) {
      const borrow = this.at('&') && this.peek().value === 'self' && Boolean(this.next());
      if (this.atKeyword('self')) { this.next(); params.push({ name: 'self', ann: null, borrow }); } else params.push(this.param(defaults, patterns));
      if (!this.eat(',')) break;
    }
    this.expect(')', 'to close the parameters');
    return params;
  }

  /** `n`, `n: Int`, or a pattern where functions have versions. */
  param(defaults, patterns) {
    const at = this.tok;
    const loc = { line: at.line, col: at.col };
    const named = () => { const p = { ...this.annotated('a parameter name'), loc }; return defaults ? this.defaulted(p) : p; };
    if (!patterns) return named();
    const isPattern = !this.isName(at) || this.isUpper(at) || (this.clauses && this.is(this.peek(), this.sign, 'or', '||', 'as'));
    if (!this.clauses) return isPattern && !(this.types && this.cfg.typeSyntax === 'prefix') ? this.fail(`parameters in ${this.cfg.name} have names. Look at their values inside the function`) : named();
    if (!isPattern) return named();
    const typed = this.types && this.cfg.typeSyntax === 'prefix' && this.attempt(() => { const p = named(); return p.ann ? p : null; });
    if (typed) return typed;
    const pattern = this.pattern();
    if (this.at(':')) this.fail('types go in a line of their own above the clauses, with a name for every parameter');
    return { pattern, loc };
  }

  /** `times: Int = 1` */
  defaulted(param) {
    if (!this.at('=', ':=', '<-')) return param;
    if (this.cfg.callStyle !== 'named') this.fail(`parameters in ${this.cfg.name} have no default values`);
    this.expect(this.cfg.assignOp, 'before the default value');
    return { ...param, default: this.withStructs(true, () => this.expression()) };
  }

  /** `within` a larger type anything can follow. */
  returnType(within = false, params = []) {
    if (!this.types) return null;
    switch (this.cfg.returnArrow) {
      case 'arrow': return this.eat('->') ? this.typeExpr() : null;
      case 'colon': {
        if (!this.at(':') || this.peek().type === 'NEWLINE') return null;
        // `def double(n): n * 2` has no type. After one, the line goes on with a sign or ends.
        if (!within && this.cfg.blocks === 'indent' && this.cfg.shortFn === 'block') return this.attempt(() => {
          this.next();
          // `card.Name` is a field of what the function takes, even if it looks like a type of a module.
          if (this.peek().value === '.' && params.some((p) => p.name === this.tok.value || (p.pattern && patternNames(p.pattern).includes(this.tok.value)))) return null;
          const t = this.typeExpr();
          return this.at(':', ',', ')', ']', '>', '=', ':=', '<-', '=>', ';', 'when', 'if', 'as') || ['NEWLINE', 'EOF'].includes(this.tok.type) ? t : null;
        });
        this.next();
        return this.typeExpr();
      }
      case 'space': return this.isUpper(this.tok) || this.atModule() || this.at('(', '&') || this.atKeyword(this.cfg.fnKeyword) ? this.typeExpr() : null;
      default: return null;
    }
  }

  // ---- expressions
  expression() {
    const lambda = this.lambda();
    if (lambda) return lambda;
    let left = this.chosen(this.binary(0));
    if (this.actors && this.at('!?')) {
      const t = this.tok;
      this.sends('operator');
      this.next();
      // A `?` right after the message is about the reply, as with a step of `|>`.
      const ask = { t, target: left };
      if (!this.at('-', '!', 'not', '<-', '&') && !['comptime', 'await', 'spawn'].some((w) => this.atKeyword(w))) this.first = this.postfix(this.primary(), ask);
      const whole = this.binary(0);
      left = ask.sent ? whole : this.node('Ask', t, { target: left, message: whole, ...(this.eatWord('within') && { limit: this.binary(0) }) });
    }
    while (this.at('|>')) {
      const t = this.tok;
      if (this.cfg.pipeOp !== 'enabled') this.fail(`${this.cfg.name} has no pipeline operator; chain methods with \`.\` instead`);
      this.next();
      if (this.saysMessage('cast') || this.saysMessage('call')) { left = this.sentStep(left); continue; }
      const right = this.binary(0);
      left = this.sentAlong(left, right) ?? this.node('Pipe', t, { left, right });
    }
    return left;
  }

  /** Blocks in here give a value, so their last expression needs no semicolon. */
  valued(read) {
    this.inValue++;
    const node = read();
    this.inValue--;
    return node;
  }

  /** `c ? a : b` and `a if c else b` */
  chosen(first) {
    const t = this.tok;
    const { conditional } = this.cfg;
    if (conditional === 'ternary' && this.at('?')) {
      this.next();
      const then = this.expression();
      this.expect(':', 'between the two results');
      return this.node('If', t, { cond: first, then: [then], else: [this.expression()] });
    }
    // On a new line, `if` starts a statement of its own.
    if (conditional === 'postfix' && this.atKeyword('if') && t.line === this.prev.line) {
      this.next();
      const cond = this.binary(0);
      this.expect('else', 'and the other result');
      return this.node('If', t, { cond, then: [first], else: [this.expression()] });
    }
    return first;
  }

  /** A function without a name, or null. */
  lambda() {
    const t = this.tok;
    const { blocks, lambda, fnKeyword, shortFn, assignOp } = this.cfg;
    const found = this.lambdaHead();
    if (!found) return null;
    if (found.style !== lambda) this.fail(`functions without a name look like \`${lambdaExample(this.cfg)}\` in ${this.cfg.name}`, t);
    const parts = [];
    const params = found.params.map((p, i) => this.named(p, `${LOOP_ITEM}${i || ''}`, parts));
    const lambdaOf = (body) => this.node('Lambda', t, { params, ...(parts.length && { parts }), ...(params.length > 1 && takesTuples(this.cfg) && { splits: true }), body });
    const body = (statements) => lambdaOf(this.node('Block', t, { body: statements }));
    if ((blocks === 'braces' && this.at('{')) || (blocks === 'keywords' && this.atKeyword('do'))) return body(this.block());
    if (lambda === 'named') {
      const sign = { equals: assignOp, arrow: '=>' }[shortFn];
      if (!sign || !this.eat(sign)) {
        this.expect({ braces: '{', keywords: 'do', indent: ':' }[blocks], `after the parameters of \`${fnKeyword}\``);
        if (this.tok.type !== 'NEWLINE') return body([this.statement()]);
      }
    }
    if (blocks !== 'indent' || this.tok.type !== 'NEWLINE') return lambdaOf(this.told());
    this.indentIn();
    const statements = this.withStructs(true, () => this.statements());
    this.next();
    return body(statements);
  }

  /** What a function without a name does behind its arrow: a value, or a message that it sends, as in `() -> cast Add(1) on counter`. */
  told() {
    if (!sendsBehindArrow(this.cfg)) return this.expression();
    const t = this.tok, sent = (parts) => this.node('Block', t, { body: [this.node('Tell', t, parts)] });
    if (this.saysMessage('cast')) {
      const message = this.saidMessage('cast');
      return sent({ target: this.postfix(this.primary()), message, ...this.delayed() });
    }
    const target = this.expression();
    if (!this.at('!')) return target;
    this.sends('operator');
    this.next();
    const message = this.expression();
    return sent({ target, message, ...(this.eatWord('after') && { delay: this.binary(0) }) });
  }

  /** The parameters of a function without a name, and in which of the four styles they stand. */
  lambdaHead() {
    const names = (close) => {
      const out = [];
      while (this.isName(this.tok) || (takesTuples(this.cfg) && this.at('('))) { out.push(this.names('a name', true)); if (!this.eat(',')) break; }
      return this.eat(close) ? out : null;
    };
    const arrows = { '=>': 'fat', '->': 'thin' };
    if (this.isName(this.tok)) {
      const style = arrows[this.peek().value];
      if (!style || this.peek().type === 'string') return null;
      const params = [this.next().value];
      this.next();
      return { params, style };
    }
    if (this.at('||')) { this.next(); return { params: [], style: 'bars' }; }
    return this.attempt(() => {
      if (this.eat('|')) { const params = names('|'); return params && { params, style: 'bars' }; }
      const named = this.tok.type === 'keyword' && this.tok.value === this.cfg.fnKeyword;
      if (named) this.next();
      if (!this.eat('(')) return null;
      const params = names(')');
      if (!params || named) return params && { params, style: 'named' };
      const style = this.at('=>', '->') && arrows[this.next().value];
      return style && { params, style };
    });
  }

  binary(level) {
    if (level === BINARY.length) return this.unary();
    let left = this.binary(level + 1);
    while (this.at(...this.levels[level])) {
      const t = this.next();
      if (t.value === '??' && this.cfg.nullSafety !== 'nullable') this.fail('`??` needs nullable types (T?)', t);
      if (t.value.startsWith('..')) {
        const wants = { inclusive: '..', exclusive: '..<' }[this.cfg.rangeSyntax];
        if (t.value !== wants) this.fail(`ranges in ${this.cfg.name} look like \`${{ inclusive: '1..3', exclusive: '1..<4', call: 'range(1, 4)' }[this.cfg.rangeSyntax]}\``, t);
        left = this.node('Range', t, { inclusive: wants === '..', from: left, to: this.binary(level + 1) });
        continue;
      }
      left = this.node('Binary', t, { op: t.value === this.sign && t.value !== '+' ? '<>' : ALIASES[t.value] ?? t.value, left, right: this.binary(level + 1) });
    }
    return left;
  }

  unary() {
    if (this.first) {
      const { first } = this;
      this.first = null;
      return first;
    }
    const t = this.tok;
    const { cfg } = this;
    if (this.at('-', '!', 'not')) {
      this.next();
      return this.node('Unary', t, { op: t.value === '-' ? '-' : '!', value: this.unary() });
    }
    if (this.saysMessage('call')) return this.asked();
    if (this.atKeyword('comptime')) { this.next(); return this.node('Comptime', t, { value: this.unary() }); }
    if (this.atKeyword('await')) { if (cfg.awaitStyle === 'postfix') this.fail(`${cfg.name} waits with \`.await\` after the value`); this.next(); return this.node('Await', t, { value: this.unary() }); }
    if (this.atKeyword('spawn')) {
      this.next();
      const value = this.unary();
      const props = { value };
      if (this.actors && hasRegistries(cfg) && this.eat('as')) props.address = this.binary(0);
      else if (this.actors && cfg.actorAddress === 'name' && this.eat('as')) props.as = this.nameToken('a name for the actor').value;
      if (props.address && this.eatWords(asksWhetherTaken(cfg), 'unless', 'taken')) props.unlessTaken = true;
      if (hasSupervisors(cfg) && this.eat('under')) props.under = this.unary();
      if (props.under && !props.address && !props.as && this.at('as', 'unless')) this.fail(`the name comes before the supervisor: \`spawn Room() as ${!hasRegistries(cfg) ? 'lobby' : callsRegistries(cfg) ? 'rooms("lobby")' : JSON.stringify(joinAddress('lobby', 'rooms', cfg))} under pool\``);
      return this.node('Spawn', t, props);
    }
    if (this.at('<-') && cfg.concurrency === 'csp_channels') {
      this.arrows(); this.next(); return this.node('ChanRecv', t, { channel: this.unary() }); }
    if (this.at('&')) {
      if (cfg.memory !== 'ownership') this.fail('`&` borrows only exist with ownership-based memory');
      this.next();
      return this.node('Borrow', t, { value: this.unary() });
    }
    return this.postfix(this.primary());
  }

  /** `call Total() on counter`, or `cast Add(1) on counter`. */
  saysMessage(word) { return this.actors && this.atKeyword(word) && this.isUpper(this.peek()); }

  /** The message and the word before the address. */
  /** A step of `|>` that says a message to what came before. `cast` gives the address back. */
  sentStep(target) {
    const t = this.tok;
    this.needsWords(t.value);
    this.next();
    const ask = t.value === 'call' ? { t, target } : null;
    const message = this.postfix(this.primary(), ask);
    if (this.atKeyword('on')) this.fail('the address comes from `|>`, so there is no `on` here');
    if (!ask) return { ...this.node('Tell', t, { target, message, ...this.delayed() }), gives: true };
    return ask.sent ? message : this.limited({ t, target, message });
  }

  /** When a cast is sent. */
  delayed() {
    if (this.atKeyword('within')) this.fail('nobody waits for a cast. `after 100` sends it 100 milliseconds later');
    return this.eatWord('after') && { delay: this.binary(0) };
  }

  /** The end of a call, after its message and its address. */
  limited({ t, target, message }) {
    if (this.atKeyword('after')) this.fail(`a call is sent at once${this.cfg.askTimeout === 'limit' ? '. `within 100` waits for at most 100 milliseconds' : ''}`);
    if (!this.eatWord('within')) return this.node('Ask', t, { target, message });
    const timed = { t, message, target };
    const limit = this.postfix(this.primary(), timed);
    return timed.sent ? limit : this.node('Ask', t, { target, message, limit });
  }

  needsWords(word) {
    if (saysMessages(this.cfg)) return;
    if (this.cfg.messageSyntax === 'operator') this.fail(`messages in ${this.cfg.name} are sent with \`${word === 'call' ? 'actor !? Message()' : 'actor ! Message()'}\``);
    this.sends('words');
  }

  saidMessage(word) {
    this.needsWords(word);
    this.next();
    const message = this.postfix(this.primary());
    if (!this.eatWord('on')) this.fail(`expected \`on\` and an address, as in \`${word} ${message.name ?? message.callee?.name ?? 'Message'} on actor\``);
    return message;
  }

  /** A `?` after the address or the limit is about the reply, and so is what follows it. */
  asked() {
    const t = this.tok;
    const message = this.saidMessage('call');
    const ask = { t, message };
    const target = this.postfix(this.primary(), ask);
    if (ask.sent) return target;
    return this.limited({ t, target, message });
  }

  /** What stands after a value. With `ask`, that is a message, and the first `?` sends it. */
  postfix(node, ask) {
    const failing = (t) => {
      if (ask && !ask.sent) {
        ask.sent = true;
        // What stands here is the part of it that was not read before.
        node = this.node('Ask', ask.t, ask.message ? (ask.target ? { target: ask.target, message: ask.message, limit: node } : { target: node, message: ask.message }) : { target: ask.target, message: node });
      }
      return this.propagate(node, t);
    };
    for (;;) {
      const t = this.tok;
      // A parenthesis after `end` or `}` starts the next statement.
      if (!['If', 'Match'].includes(node.type) && this.eat('(')) node = this.finishCall(node, t);
      else if (this.eat('[')) {
        const index = this.withStructs(true, () => this.expression());
        this.expect(']', 'to close the index');
        node = this.node('Index', t, { object: node, index });
      } else if (this.at('.', '?.')) {
        this.next();
        const safe = t.value === '?.' && this.cfg.nullSafety === 'nullable';
        if (t.value === '?.' && !safe) node = failing(t);
        node = this.member(node, t, safe);
      } else if (this.at('?')) {
        // With a ternary, only a `?` that touches the value hands errors on.
        if (this.cfg.conditional === 'ternary' && (this.cfg.errors !== 'result' || this.prev.end !== t.start)) return node;
        this.next();
        node = failing(t);
      } else if (hasMacros(this.cfg) && node.type === 'Ident' && this.at('!') && this.prev.end === t.start && this.is(this.peek(), '(') && this.peek().start === t.end) {
        this.pos += 2;
        node = this.node('MacroCall', node.loc, { name: node.name, args: this.args().map((a) => a.value) });
      } else if (this.cfg.update === 'with' && this.atKeyword('with') && !this.atEndOfReply()) {
        this.next();
        const [open, close] = this.cfg.blocks === 'braces' ? '{}' : '()';
        this.expect(open, 'before the fields that change');
        node = this.update(node, null, this.args(close), t);
      } else return node;
    }
  }

  /** A value like another one, with some fields changed. */
  update(object, ctor, changes, t, made) {
    if (!changes.length || changes.some((c) => !c.name)) this.fail('name the fields that change, like price: 5', t);
    return this.node('Update', t, { object, ...(ctor && { ctor }), changes, ...(made && { made }) });
  }

  /** `..tea` as the first argument of a constructor. */
  spread(name, args, t, made) {
    const { cfg } = this;
    if (!canUpdate(cfg) || cfg.update !== 'spread') this.fail(`\`..\` does not copy fields in ${cfg.name}${!canUpdate(cfg) ? '' : { with: ': write `value with ...`', copy: ': write `value.copy(...)`', none: ', so every field is written out' }[cfg.update]}`, t);
    return this.update(args[0].spread, name, args.slice(1), t, made);
  }

  /** True where channels use arrows; an explanation where they do not. */
  arrows() {
    if (this.cfg.concurrency === 'csp_channels' && !usesArrows(this.cfg)) this.fail(`channels in ${this.cfg.name} use \`.send(value)\` and \`.recv()\``);
    return true;
  }

  propagate(node, t) {
    if (this.cfg.errors !== 'result') this.fail('`?` propagation needs Result-based errors', t);
    return this.node('Propagate', t, { value: node });
  }

  member(object, t, safe) {
    if (!this.isName(this.tok) && this.tok.type !== 'keyword') this.expected('a member name');
    const name = this.next().value;
    const extra = safe ? { safe: true } : {};
    if (name === 'await' && this.prev.type === 'keyword') {
      if (this.cfg.awaitStyle === 'prefix') this.fail(`${this.cfg.name} writes \`await\` before the value`, this.prev);
      return this.node('Await', t, { value: object });
    }
    if (this.at('{') && this.atLiteral(this.prev)) return this.node('NamedCall', t, { object, name, args: this.structLiteral(this.prev).args });
    if (!this.eat('(')) return this.node('Field', t, { object, name, ...extra });
    const args = this.args();
    if (name === 'new' && this.cfg.dataModel === 'class_oop' && (object.type === 'Ident' || (object.type === 'Field' && object.object.type === 'Ident')) && /^\p{Lu}/u.test(object.name)) return this.made(object, args, t, 'method');
    if (name === 'copy' && args.some((a) => a.name) && canUpdate(this.cfg) && this.cfg.update === 'copy') return this.update(object, null, args, t);
    if (args[0]?.spread) return this.spread(object.name, args, t);
    if (this.cfg.concurrency === 'csp_channels' && name === 'recv' && !args.length) return this.node('ChanRecv', t, { channel: object });
    if (this.cfg.concurrency === 'csp_channels' && name === 'send' && args.length === 1) return this.node('ChanSend', t, { channel: object, value: args[0].value });
    if (this.actors && this.cfg.messageSyntax === 'method' && (args.length === 1 || args.length === 2) && (name === 'cast' || name === 'call')) return this.sending(name, t, object, args.map((a) => a.value));
    if (object.type === 'Ident' && object.name === 'actors' && (name === 'cast' || name === 'call') && callsMessages(this.cfg) && args.length && args.length < 4 && !args.some((a) => a.name)) {
      const given = args.map((a) => a.value);
      const node = given.length > 1 ? this.throughModule(name, t, given) : this.node('MethodCall', t, { object, name, args: given });
      this.given.set(node, { name, t, given });
      return node;
    }
    // Only the linker knows whether `users.find(id: 7)` is a method or a function in a module.
    if (args.some((a) => a.name)) return this.node('NamedCall', t, { object, name, args });
    return this.node('MethodCall', t, { object, name, args: args.map((a) => a.value), ...extra });
  }

  /** An object of a class, made with `new Point(...)` or `Point.new(...)`. */
  made(callee, args, t, how) {
    const wants = newWord(this.cfg);
    if (how !== wants) this.fail(`objects in ${this.cfg.name} are made with \`${{ word: `new ${callee.name}(...)`, method: `${callee.name}.new(...)`, none: `${callee.name}(...)` }[wants]}\``, t);
    if (args[0]?.spread) return this.spread(callee.name, args, t, how);
    if (callee.type === 'Field') return this.node('NamedCall', t, { object: callee.object, name: callee.name, args, made: how });
    return this.node('Construct', callee.loc, { name: callee.name, args, made: how });
  }

  /** `actors.cast(to, Message())`, which gives the address back. */
  throughModule(name, t, [target, ...more]) {
    const node = this.sending(name, t, target, more);
    return { ...node, through: 'actors', ...(name === 'cast' && { gives: true }) };
  }

  /** `to |> actors.cast(Message())`: the address goes in first. Null if this is another step. */
  sentAlong(left, right) {
    if (right.type === 'Propagate') {
      const value = this.sentAlong(left, right.value);
      return value && { ...right, value };
    }
    const step = this.given.get(right);
    if (!step) return null;
    if (step.given.length > 2) this.fail(`\`actors.${step.name}\` takes 2 or 3 arguments, got 4`, step.t);
    return this.throughModule(step.name, step.t, [left, ...step.given]);
  }

  sending(word, at, target, [message, time]) {
    if (word === 'call' && time && this.cfg.askTimeout !== 'limit') this.fail(`calls in ${this.cfg.name} wait as long as it takes`, at);
    return this.node(word === 'cast' ? 'Tell' : 'Ask', at, { target, message, ...(time && { [word === 'cast' ? 'delay' : 'limit']: time }) });
  }

  finishCall(callee, t) {
    const args = this.args();
    if (args[0]?.spread) return this.spread(callee.name, args, t);
    if (args.some((a) => a.name)) {
      if (callee.type !== 'Ident') this.fail('named arguments only work when building a value', t);
      return this.node('Construct', callee.loc, { name: callee.name, args });
    }
    if (this.actors && this.cfg.messageSyntax === 'function' && (args.length === 2 || args.length === 3) && (callee.name === 'cast' || callee.name === 'call')) return this.sending(callee.name, callee.loc, args[0].value, args.slice(1).map((a) => a.value));
    return this.node('Call', callee.loc, { callee, args: args.map((a) => a.value) });
  }

  /** Arguments up to and including the closing parenthesis. */
  args(close = ')') {
    return this.withStructs(true, () => {
      const args = [];
      while (!this.at(close)) {
        if (close === '}') this.skipNewlines();
        if (!args.length && this.at('..')) { this.next(); args.push({ spread: this.expression() }); if (!this.eat(',')) break; continue; }
        const at = this.tok;
        const named = this.isName(at) && this.is(this.peek(), ':');
        if (named) this.pos += 2;
        const short = named && close === ')' && this.at(',', ')');
        if (short) this.shorthand(at, `${at.value}: ${at.value}`);
        args.push({ ...(named && { name: at.value }), value: short ? this.node('Ident', at, { name: at.value }) : this.expression() });
        if (!this.eat(',')) break;
      }
      if (close === '}') this.skipNewlines();
      this.expect(close, 'to close the arguments');
      return args;
    });
  }

  /** `[x for x in xs if c]` or `[x | x <- xs, c]`, after the opening bracket. */
  comprehension(t) {
    const style = this.cfg.comprehension;
    if (style === 'none') return null;
    const start = this.pos;
    const body = this.expression();
    if (!(style === 'for' ? this.atKeyword('for') : this.at('|') && this.isName(this.peek()) && this.is(this.peek(2), '<-'))) { this.pos = start; return null; }
    this.next();
    const name = this.nameToken('a name for each item').value;
    this.expect(style === 'for' ? 'in' : '<-', 'after the name');
    const iter = this.binary(0);
    const cond = this.eat(style === 'for' ? 'if' : ',') ? this.binary(0) : null;
    this.expect(']', 'to close the list');
    return this.node('Collect', t, { name, iter, ...(cond && { cond }), body });
  }

  /** A text, with the values that are written inside it. */
  text(t) {
    const parts = templateParts(t, this.cfg);
    if (!parts) return this.node('Str', t, { value: stringValue(t) });
    return this.node('Template', t, {
      parts: parts.map((p) => {
        if (p.text !== undefined) return this.node('Str', t, { value: p.text });
        const inner = new Parser(layout(holeTokens(p, this.cfg, t), this.cfg), this.cfg);
        const value = inner.expression();
        inner.skipNewlines();
        if (inner.tok.type !== 'EOF') inner.fail(`unexpected ${inner.describe(inner.tok)}`);
        return value;
      }),
    });
  }

  /** A page, in the same parts. A text that a value gives is `inserted`, to tell it from one that is written out. */
  html(t) {
    const { type, parts = [{ type, value: stringValue(t) }] } = this.text(t);
    const written = templateParts(t, this.cfg);
    return this.node('Html', t, { parts: parts.map((p, i) => (written && written[i].text === undefined && p.type === 'Str' ? { ...p, inserted: true } : p)) });
  }

  /** The rest of a map, after its first key. Every entry is `key: value`. */
  entries(t, close, first) {
    const entries = [];
    this.withStructs(true, () => {
      for (let key = first ?? this.expression(); ; key = this.expression()) {
        this.expect(':', 'between a key and its value');
        entries.push({ key, value: this.expression() });
        const more = this.eat(',');
        this.skipNewlines();
        if (!more || this.at(close)) break;
      }
    });
    this.expect(close, 'to close the map');
    return this.node('Map', t, { entries });
  }

  structLiteral(nameTok, made) {
    const opener = this.expect('{');
    const args = [];
    this.withStructs(true, () => {
      this.skipNewlines();
      if (this.at('..')) { this.next(); args.push({ spread: this.expression() }); this.eat(','); this.skipNewlines(); }
      while (!this.at('}')) {
        const at = this.nameToken('a field name');
        const short = !this.at(':');
        if (short) this.shorthand(at, `${at.value}: ${at.value}`);
        else this.next();
        args.push({ name: at.value, value: short ? this.node('Ident', at, { name: at.value }) : this.expression() });
        const more = this.eat(',') || this.tok.type === 'NEWLINE';
        this.skipNewlines();
        if (!more) break;
      }
    });
    this.expect('}', `to close the value opened on line ${opener.line}`);
    if (args[0]?.spread) return this.spread(nameTok.value, args, nameTok, made);
    return this.node('Construct', nameTok, { name: nameTok.value, args, ...(made && { made }) });
  }

  /** Whether a brace after this name opens the fields of a value. Before a block it does not. */
  atLiteral(nameTok) { return this.style === 'braces' && this.isUpper(nameTok) && !(this.noStruct && this.cfg.blocks === 'braces'); }

  primary() {
    const t = this.tok;
    if (this.atPacked()) return this.node('Packed', t, this.packed(() => this.binary(SUM), false));
    if (t.type === 'number') { this.next(); return this.node('Num', t, { value: numberValue(t) }); }
    if (t.type === 'string') { this.next(); return isChar(t, this.cfg) ? this.node('Char', t, { value: charValue(t, this.cfg) }) : this.text(t); }
    if (t.type === 'html') { this.next(); return this.html(t); }
    if (t.type === 'bytes') { this.next(); return this.node('Bytes', t, { value: new Bytes(bytesValue(t)) }); }
    if (this.isName(t)) {
      this.next();
      if (this.at('{') && this.atLiteral(t)) return this.structLiteral(t);
      return this.node('Ident', t, { name: t.value });
    }
    if (t.type === 'keyword') {
      switch (t.value) {
        case 'true': case 'false': this.next(); return this.node('Bool', t, { value: t.value === 'true' });
        case this.nil: this.next(); return this.node('Null', t, {});
        case 'self': case 'this': this.next(); return this.node('Ident', t, { name: t.value });
        case 'if':
          if (this.cfg.conditional !== 'if_expr') this.fail(`\`if\` has no value in ${this.cfg.name}: write \`${this.cfg.conditional === 'ternary' ? 'c ? a : b' : 'a if c else b'}\``);
          return this.valued(() => this.if());
        case 'match': case 'switch': return this.valued(() => this.match());
        case 'receive': { this.next(); const opener = this.open(); const arms = this.withStructs(true, () => this.arms(true)); this.close(opener); return this.node('Receive', t, received(arms)); }
        case 'new': {
          this.next();
          let callee = this.node('Ident', this.tok, { name: this.nameToken('a class name').value });
          if (this.eat('.')) callee = this.node('Field', t, { object: callee, name: this.nameToken('a class name').value });
          if (this.at('{') && this.style === 'braces') {
            const literal = this.structLiteral(this.prev, 'word');
            return literal.type === 'Construct' ? this.made(callee, literal.args, t, 'word') : literal;
          }
          this.expect('(', 'after the class name');
          return this.made(callee, this.args(), t, 'word');
        }
        default:
      }
    }
    if (this.at('{') && this.cfg.blocks !== 'braces' || (this.at('{') && this.cfg.maps === 'braces')) {
      if (this.cfg.maps !== 'braces') this.fail(`maps in ${this.cfg.name} look like \`${this.cfg.maps === 'call' ? 'dict([("tea", 3)])' : '["tea": 3]'}\``);
      this.next();
      this.skipNewlines();
      return this.eat('}') ? this.node('Map', t, { entries: [] }) : this.entries(t, '}');
    }
    if (this.eat('[')) {
      if (this.cfg.maps === 'brackets' && this.at(':')) { this.next(); this.expect(']', 'to close the empty map'); return this.node('Map', t, { entries: [] }); }
      const items = [];
      const built = this.withStructs(true, () => (this.at(']') ? null : this.comprehension(t)));
      if (built) return built;
      let rest = null;
      this.withStructs(true, () => {
        while (!this.at(']')) {
          if (this.at('..')) { rest = this.restOf('spread', () => this.expression()); break; }
          items.push(this.expression());
          if (this.at('|')) { rest = this.restOf('bar', () => this.expression()); break; }
          if (!this.eat(',')) break;
        }
      });
      if (this.at(':') && items.length === 1) {
        if (this.cfg.maps !== 'brackets') this.fail(`maps in ${this.cfg.name} look like \`${this.cfg.maps === 'call' ? 'dict([("tea", 3)])' : '{"tea": 3}'}\``);
        return this.entries(t, ']', items[0]);
      }
      this.expect(']', 'to close the list');
      return this.node('List', t, { items, ...(rest && { rest }) });
    }
    if (this.eat('(')) {
      const items = this.withStructs(true, () => {
        const list = [this.expression()];
        while (this.eat(',')) list.push(this.expression());
        return list;
      });
      this.expect(')', 'to close the parenthesis');
      return items.length === 1 ? items[0] : this.node('Tuple', t, { items });
    }
    return this.unexpected();
  }
}
