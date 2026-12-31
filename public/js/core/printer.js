import { printComment } from './docs.js';
import { bareMessages, callsMessages, importsLibrary, saysMessages, wholeSign, saysVoid, LOOP_ITEM } from './schema.js';
import { actorKeyword, callsRegistries, armSeparator, concatOp, concatSign, constructStyle, elseIfWord, errorWords, mutableKeyword, nullLiteral, recordWord, supervisorWords, templateMark, traitWord, usesArrows, variantWord } from './lexer.js';
import { homesOf } from './builtins.js';
import { convertName, fieldName, functionName, functionVisibility, visibilityModifier } from './naming.js';
import { printSexpr, printSexprPattern, printSexprType } from './printer-sexpr.js';
import { versionsOf } from './patterns.js';
import { printBytes, printChar } from './values.js';

const SUM = 6;
const PRECEDENCE = { '??': 1, '||': 2, '&&': 3, '==': 4, '!=': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '..': 5.5, '<>': 6, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7 };
const BLOCK_STATEMENTS = new Set(['Using', 'If', 'Guard', 'Match', 'Loop', 'ForIn', 'CFor', 'While', 'Try', 'Receive', 'Comment']);

/**
 * Prints a program tree in the surface syntax described by the config. `vis` holds the
 * visibility of every function it may name, which can include functions of other files.
 */
export function printProgram(program, cfg, vis = functionVisibility(program)) {
  return cfg.blocks === 'sexpr' ? printSexpr(program, cfg, vis) : new Printer(vis, cfg).program(program);
}

/** A whole file: like `printProgram`, with the imports of the library that it needs. */
export function printFile(program, cfg, vis = functionVisibility(program)) {
  if (!importsLibrary(cfg)) return printProgram(program, cfg, vis);
  const printer = new Printer(vis, cfg);
  printer.program(program);
  const imports = [...printer.used].sort().map((ref) => ({ type: 'Import', ref }));
  const at = program.body.findLastIndex((n) => n.module || /^(Import|Module)$/.test(n.type)) + 1;
  return printProgram({ ...program, body: program.body.toSpliced(at, 0, ...imports) }, cfg, vis);
}

/** A number the way it is written in source. Floats always show a decimal point. */
export const printNumber = (value) => (value?.k === 'float' ? (Number.isInteger(value.v) ? value.v.toFixed(1) : String(value.v)) : String(value));

/** Text in quotes. Where text can hold values, their opening sign needs a backslash. */
export function printText(value, cfg) {
  const mark = templateMark(cfg);
  // Text with quotes in it is easier to read between three of them.
  if (/^[^"\\\n][^\\\n]*"[^\\\n]*"[^\\\n]*[^"\\\n]$/.test(value) && !value.includes('"""') && !(mark && value.includes(mark))) return `"""${value}"""`;
  return printQuoted(value, mark);
}
const printQuoted = (value, mark) => { const quoted = JSON.stringify(value); return mark ? quoted.replaceAll(mark, `\\${mark}`) : quoted; };

/** What a pattern compares with, in source form. */
export const printLiteral = (value) => (typeof value === 'string' ? JSON.stringify(value) : value?.k === 'char' ? printChar(value.v) : value?.k === 'bytes' ? printBytes(value.data) : printNumber(value));

/** Text with values in it, or null where the language joins them piece by piece. */
export function printTemplate(parts, cfg, expr) {
  const mark = templateMark(cfg);
  return mark && `"${parts.map((p) => (p.type === 'Str' && !p.inserted ? printQuoted(p.value, mark).slice(1, -1) : `${mark}${expr(p)}}`)).join('')}"`;
}

/** What follows the word `import` or `from`: a bare path where the language allows it, or a string. */
export const printSource = (ref, cfg) => (cfg.resolution !== 'relative' && /^\w+(\.\w+)*$/.test(ref) ? ref : JSON.stringify(ref));

/** The same text without templates: pieces joined one after the other, and everything that is no text yet turned into it. */
export const joined = (parts, cfg) => parts.map((p) => (p.type === 'Str' || p.text ? p : { type: 'Call', callee: { type: 'Ident', name: 'str' }, args: [p] })).reduce((left, right) => ({ type: 'Binary', op: concatOp(cfg), left, right }));

/** A type in the language's own spelling, or an empty text where none are written. */
export const printType = (type, cfg) => (cfg.blocks === 'sexpr' ? printSexprType(type, cfg) : new Printer(new Map(), cfg).type(type));

/** A pattern as it is written in this language. */
export const printPattern = (p, cfg) => (cfg.blocks === 'sexpr' ? printSexprPattern(p, cfg) : new Printer(new Map(), cfg).pattern(p));

/** Functions of one value stay on one line up to this length. */
const WIDTH = 78;
/** Lines that the parser puts in front of a loop, to name the parts of a tuple. */
const takesApart = (n) => n.type === 'Let' && n.value.type === 'Ident' && n.value.name.startsWith(LOOP_ITEM);
const NO_VALUE = new Set([...BLOCK_STATEMENTS, 'Let', 'Assign', 'Throw', 'Break', 'Continue', 'Tell', 'ChanSend', 'Next', 'Reply', 'Finish', 'Monitor', 'Link', 'Stop', 'Defer', 'Fn', 'Block']);
const isValue = (node) => (node.type === 'Return' ? Boolean(node.value) && !NO_VALUE.has(node.value.type) : !NO_VALUE.has(node.type));
/** Whether a function says anything about types or defaults, which its versions do not repeat. */
export const typed = (f) => Boolean(f.ret) || f.params.some((p) => p.ann || p.default);

/** Types whose values lead to an actor. */
export const LEADS = new Set(['Ref', 'Pid', 'Address']);

const startOf = (m) => (m.kind === 'down' ? 'down' : `${m.kind} ${m.name}`);

export class Printer {
  constructor(vis, cfg) {
    this.used = new Set(); // modules of the library that were named
    this.cfg = cfg;
    this.unit = cfg.blocks === 'indent' ? '    ' : '  ';
    this.vis = vis;
    this.semi = cfg.semicolons === 'required';
    this.words = errorWords(cfg);
    this.style = constructStyle(cfg);
  }

  indent(text) { return text.replace(/^(?=.)/gm, this.unit); }

  /** Joins a head like `if x` to an indented body using the configured block style. */
  block(head, body, close = true, colon = ':') {
    const inner = this.indent(body);
    if (this.cfg.blocks === 'indent') return `${head}${colon}\n${inner}`;
    if (this.cfg.blocks === 'keywords') return `${head} do\n${inner}${close ? '\nend' : ''}`;
    return `${head} {\n${inner}\n}`;
  }

  /** Adds an else / catch section after a block that was left open. */
  section(prev, head, body) {
    const inner = this.indent(body);
    if (this.cfg.blocks === 'indent') return `${prev}\n${head}:\n${inner}`;
    if (this.cfg.blocks === 'keywords') return `${prev}\n${head}\n${inner}\nend`;
    return `${prev} ${head} {\n${inner}\n}`;
  }

  // ---- names and types
  name(n) { return this.vis.has(n) ? functionName(n, this.vis.get(n), this.cfg) : convertName(n, this.cfg.naming); }
  /** A name that is called. One of the library may have a module in front; `of` says which, where there are several. */
  known(node) {
    const homes = this.vis.has(node.name) ? [] : homesOf(node.name, this.cfg);
    const home = homes.find((x) => x.module === node.of) ?? homes[0];
    if (home) this.used.add(home.module);
    return home ? `${home.module}.${this.local(home.name)}` : this.name(node.name);
  }
  local(n) { return convertName(n, this.cfg.naming); }
  member(n) { return fieldName(n, this.vis, this.cfg); }

  type(t) {
    if (!t) return '';
    const args = t.args ?? [];
    let s;
    if (t.name === 'Function' && args.length) s = `${this.cfg.fnKeyword}(${args.slice(0, -1).map((a) => this.type(a)).join(', ')})${args.at(-1)?.name === 'Unit' ? '' : this.returns(args.at(-1))}`;
    else if (t.name === 'Tuple') s = `(${args.map((a) => this.type(a)).join(', ')})`;
    // Without type parameters, the name of an actor stands for its address.
    else if (this.cfg.generics === 'none' && LEADS.has(t.name) && args[0]) s = args[0].name;
    else if (!args.length || this.cfg.generics === 'none') s = t.name === 'Unit' && saysVoid(this.cfg) ? 'Void' : t.name;
    else {
      const [l, r] = this.cfg.generics === 'square' ? '[]' : '<>';
      s = `${t.name}${l}${args.map((a) => this.type(a)).join(', ')}${r}`;
    }
    return `${t.borrow ? '&' : ''}${t.within ? `${t.within}.` : ''}${s}${t.nullable ? '?' : ''}`;
  }

  annotated(name, ann) {
    if (!ann) return name;
    return this.cfg.typeSyntax === 'prefix' ? `${this.type(ann)} ${name}` : `${name}: ${this.type(ann)}`;
  }

  typeParams(list) {
    if (!list?.length || this.cfg.generics === 'none') return '';
    const [l, r] = this.cfg.generics === 'square' ? '[]' : '<>';
    return `${l}${list.map((p) => (p.bounds.length ? `${p.name}: ${p.bounds.join(' + ')}` : p.name)).join(', ')}${r}`;
  }

  param(p) { return (p.name === 'self' ? `${p.borrow ? '&' : ''}self` : this.annotated(this.local(p.name), p.ann)) + (p.default ? ` ${this.cfg.assignOp} ${this.expr(p.default)}` : ''); }

  // ---- program structure
  program(program) {
    let out = '';
    program.body.forEach((node, i) => {
      const prev = program.body[i - 1];
      const isDecl = (n) => /Decl$|^(Fn|Test)$/.test(n?.type ?? '');
      const endsHeader = prev && /^(Import|Module)$/.test(prev.type) && (node.type !== 'Import' || prev.type === 'Module');
      const listed = prev?.type === 'RegistryDecl' && node.type === 'RegistryDecl';
      if (prev) out += listed ? '\n' : endsHeader || prev.module || isDecl(prev) || (isDecl(node) && prev.type !== 'Comment') || (node.type === 'Comment' && isDecl(program.body[i + 1])) ? '\n\n' : '\n';
      out += this.statement(node, false);
    });
    return `${out}\n`;
  }

  statements(body, tail) {
    return body.map((s, i) => this.statement(s, tail && i === body.length - 1)).join('\n');
  }

  /** `tail` marks the value-producing last expression, which takes no terminator. */
  statement(node, tail) {
    const text = this.bare(node, tail);
    if (!this.semi || BLOCK_STATEMENTS.has(node.type) || /(?<!Registry|Extern|Alias|Annotation)Decl$|^(Fn|Test)$/.test(node.type)) return text;
    if (tail && !['Let', 'Assign', 'Return', 'Throw', 'Break', 'Continue', 'Tell', 'Next', 'Reply', 'Finish', 'Monitor', 'Link', 'Stop', 'Defer'].includes(node.type)) return text;
    const endsInLayout = this.cfg.blocks === 'indent' && ['Return', 'Reply', 'Let'].includes(node.type) && ((node.value?.type === 'Lambda' && node.value.body.type === 'Block') || node.value?.type === 'Match' || (node.value?.type === 'If' && this.cfg.conditional === 'if_expr'));
    return endsInLayout ? text : `${text};`;
  }

  bare(node, tail) {
    switch (node.type) {
      case 'Comment': return printComment(node, this.cfg, { write: (n) => this.expr(n), local: (n) => this.local(n) });
      case 'Defer': return `defer ${this.expr(node.value)}`;
      case 'Using': return this.block(`using ${this.local(node.name)} ${this.cfg.assignOp} ${this.expr(node.value)}`, this.statements(node.body, tail));
      case 'ExternDecl': return `extern ${this.signature(node)}`;
      case 'CLibraryDecl': {
        const end = this.semi ? ';' : '';
        const types = node.types.map((t) => `${this.modified(t.vis, `type ${t.name}`)}${end}`);
        const functions = node.functions.map((f) => { const name = functionName(f.name, null, this.cfg); return `${this.signature(f, false)}${(f.symbol ?? f.name) === name ? '' : ` as ${JSON.stringify(f.symbol ?? f.name)}`}${end}`; });
        return this.block(`extern ${JSON.stringify(node.library)}${{ here: '', others: ' on other threads', one: ' on one thread' }[node.runs]}`, [types, functions].filter((x) => x.length).map((x) => x.join('\n')).join('\n\n'));
      }
      case 'MacroDecl': return this.block(`macro ${this.local(node.name)}(${node.params.map((p) => this.local(p)).join(', ')})`, this.statements(node.body, true));
      case 'Fn': return this.fn(node);
      case 'Module': return `module ${node.name}`;
      case 'Import': return this.import(node);
      case 'Test': return this.block(`test ${JSON.stringify(node.name)}`, this.statements(node.body, false));
      case 'TypeDecl': return this.typeDecl(node);
      case 'AnnotationDecl': return `${this.modified(node.vis, `annotation ${node.name}`)}${node.params.length ? `(${node.params.map((p) => this.param(p)).join(', ')})` : ''}`;
      case 'AliasDecl': return `${this.modified(node.vis, `alias ${node.name}${this.typeParams(node.typeParams)}`)} = ${this.type(node.to)}`;
      case 'TraitDecl': return this.block(this.modified(node.vis, `${traitWord(this.cfg)} ${node.name}`), node.methods.map((m) => this.signature(m, false) + (this.semi ? ';' : '')).join('\n'));
      case 'ImplDecl': return this.block(`impl ${node.trait ? `${node.trait} for ` : ''}${node.target}${node.typeParams ? this.typeParams(node.typeParams) : ''}`, node.methods.map((m) => this.fn(m)).join('\n\n'));
      case 'ActorDecl': {
        const messages = (node.messages ?? []).map((m) => `message ${m.name}${m.params.length ? `(${m.params.map((p) => this.param(p)).join(', ')})` : ''}${this.semi ? ';' : ''}`).join('\n');
        return this.block(this.modified(node.vis, `actor ${node.name}`), [messages, this.statements(node.body, false)].filter(Boolean).join('\n\n'));
      }
      case 'ServerDecl': return this.server(node);
      case 'SupervisorDecl': return this.supervisor(node);
      case 'ProtocolDecl': return this.block(this.modified(node.vis, `protocol ${node.name}`), node.messages.map((m) => `${m.kind} ${m.name}${this.typeParams(m.typeParams)}${this.inputs(m)}${this.returns(m.ret)}${this.semi ? ';' : ''}`).join('\n'));
      case 'RegistryDecl': return `registry ${this.annotated(callsRegistries(this.cfg) ? this.local(node.name) : node.name, node.ann)}${node.across ? ' across nodes' : ''}`;
      case 'Monitor': case 'Link': return `${node.type.toLowerCase()} ${this.expr(node.value)}`;
      case 'Stop': return 'stop';
      case 'Next': return `next ${this.local(node.name)} ${this.cfg.assignOp} ${this.expr(node.value)}`;
      case 'Finish': return this.finish(node);
      case 'Reply': return `reply ${this.expr(node.value)}`;
      case 'Let': return this.let(node);
      case 'Assign': return `${this.expr(node.target)} ${this.cfg.assignOp} ${this.expr(node.value)}`;
      case 'Return': return !node.value ? 'return' : `return ${node.value.type === 'Tuple' ? node.value.items.map((x) => this.expr(x)).join(', ') : this.expr(node.value)}`;
      case 'Throw': return `${this.words.raise} ${this.expr(node.value)}`;
      case 'If': return this.if(node, tail);
      case 'Match': return this.match(node, tail);
      case 'Guard': return this.block(node.word === 'guard' ? `guard ${this.expr(node.cond)} else` : `unless ${this.expr(node.cond)}`, this.statements(node.body, false));
      case 'Break': return node.label ? `break ${this.local(node.label)}` : 'break';
      case 'Loop': return this.block(`${this.labelOf(node)}${this.cfg.forever === 'loop' ? 'loop' : 'while true'}`, this.statements(node.body, false));
      case 'ForIn': {
        const first = node.body.findIndex((n) => !takesApart(n));
        const lines = first < 0 ? node.body : node.body.slice(0, first);
        return this.block(`${this.labelOf(node)}for ${node.index ? `${this.local(node.index)}, ` : ''}${this.parts(node.name, lines)} in ${this.expr(node.iter)}`, this.statements(node.body.slice(lines.length), false));
      }
      case 'CFor': return this.block(`${this.labelOf(node)}for (${this.bare(node.init)}; ${this.expr(node.cond)}; ${this.bare(node.step)})`, this.statements(node.body, false));
      case 'Try': return this.try(node);
      case 'Receive': return this.block('receive', this.arms([...node.arms, ...(node.after ? [{ pattern: { type: 'PAfter', ms: node.after.ms }, body: node.after.body }] : [])], false));
      case 'Tell': return this.message(node, '!', 'cast');
      case 'ChanSend':
        return usesArrows(this.cfg)
          ? `${this.expr(node.channel)} <- ${this.expr(node.value)}`
          : `${this.expr(node.channel)}.send(${this.expr(node.value)})`;
      default: return this.expr(node);
    }
  }

  /** A name, or in parentheses those of its parts, if one of these lines takes it apart. */
  parts(name, lines = []) {
    const line = lines.find((n) => n.value.name === name);
    return line ? `(${line.names.map((n) => this.parts(n, lines)).join(', ')})` : this.local(name);
  }

  labelOf(node) { return node.label ? `${this.local(node.label)}: ` : ''; }

  message(node, operator, word, min = 0) {
    const empty = bareMessages(this.cfg) && node.message.type === 'Call' && !node.message.args.length;
    const [target, message] = [this.expr(node.target, 9), this.expr(empty ? node.message.callee : node.message)];
    const time = node.limit ?? node.delay;
    if (saysMessages(this.cfg)) {
      // A `?` at the end is about the reply, so that of an address needs parentheses.
      const fails = (n) => n && (n.type === 'Propagate' || fails(n.object ?? (n.type === 'Call' ? n.callee : null)));
      const own = (n, text) => (word === 'call' && fails(n) && !text.startsWith('(') ? `(${text})` : text);
      // The address comes from the step before.
      if (this.cfg.pipeOp === 'enabled' && (node.gives || node.target.gives || node.target.type === 'Pipe')) {
        const text = `${this.expr(node.target)} |> ${word} ${message}${time ? ` ${node.limit ? 'within' : 'after'} ${node.limit ? own(time, this.expr(time, 9)) : this.expr(time, 6)}` : ''}`;
        return min > 0 ? `(${text})` : text;
      }
      const said = `${word} ${message} on ${own(node.target, target)}${time ? ` ${node.limit ? 'within' : 'after'} ${node.limit ? own(time, this.expr(time, 9)) : this.expr(time, 6)}` : ''}`;
      return min > 8 ? `(${said})` : said;
    }
    const more = time ? `, ${this.expr(time)}` : '';
    if (callsMessages(this.cfg)) {
      this.used.add('actors');
      if (this.cfg.pipeOp !== 'enabled') return `actors.${word}(${target}, ${message}${more})`;
      const step = `${target} |> actors.${word}(${message}${more})`;
      return min > 0 ? `(${step})` : step;
    }
    const written = `${target} ${operator} ${message}${time ? ` ${node.limit ? 'within' : 'after'} ${this.expr(time, 6)}` : ''}`;
    return { operator: min > 0 && word === 'call' ? `(${written})` : written, method: `${target}.${word}(${message}${more})`, function: `${word}(${target}, ${message}${more})` }[this.cfg.messageSyntax];
  }

  inputs(node) { return node.params.length ? `(${node.params.map((p) => this.param(p)).join(', ')})` : ''; }

  server(node) {
    const state = node.state.map((v) => `state ${this.annotated(this.local(v.name), v.ann)} ${this.cfg.assignOp} ${this.expr(v.value)}${this.semi ? ';' : ''}`).join('\n');
    const handlers = node.handlers.map((m) => {
      const arms = versionsOf(m);
      return arms ? this.versions(m, arms, this.accepts(m), startOf(m)) : this.whole(this.accepts(m), m);
    });
    return this.block(this.modified(node.vis, `${actorKeyword(this.cfg)} ${node.name}${this.inputs(node)}`), [state, ...handlers].filter(Boolean).join('\n\n'));
  }

  /** What a server takes, and what it gives for that. */
  accepts(m) {
    const inputs = !m.params.length && m.kind !== 'down' && bareMessages(this.cfg) ? '' : `(${m.params.map((p) => this.param(p)).join(', ')})`;
    return `${startOf(m)}${this.typeParams(m.typeParams)}${inputs}${this.returns(m.ret)}${m.from ? ` from ${this.local(m.from)}` : ''}`;
  }

  supervisor(node) {
    const end = this.semi ? ';' : '';
    const words = supervisorWords(this.cfg);
    const say = (word) => convertName(word, this.cfg.naming);
    const rules = [`${words.strategy} ${say(words.strategies[node.strategy])}${end}`, node.limit && `${words.limit} ${node.limit.count} per ${node.limit.per}${end}`];
    const children = node.children.map((c) => `child ${this.expr(c.value, 8)}${this.filed(c)}${c.restart === 'permanent' ? '' : ` ${say(words.restarts[c.restart])}`}${end}`);
    return this.block(this.modified(node.vis, `supervisor ${node.name}${this.inputs(node)}`), [...rules, ...children].filter(Boolean).join('\n'));
  }

  /** The name or address an actor is started under. */
  filed(node) { return node.address ? ` as ${this.expr(node.address, 1)}` : node.as ? ` as ${this.local(node.as)}` : ''; }

  returns(type) {
    return type ? { arrow: ` -> ${this.type(type)}`, colon: `: ${this.type(type)}`, space: ` ${this.type(type)}`, none: '' }[this.cfg.returnArrow] : '';
  }

  import(node) {
    const source = printSource(node.ref, this.cfg);
    if (!node.open && !node.names) return `import ${source}`;
    const names = node.open ? '*' : node.names.map((n) => this.name(n)).join(', ');
    if (this.cfg.blocks !== 'braces') return `from ${source} import ${names}`;
    return `import ${node.open ? names : `{ ${names} }`} from ${source}`;
  }

  modified(vis, text) { return [visibilityModifier(vis, this.cfg), text].filter(Boolean).join(' '); }

  /** Inside a trait nothing says who can see it, because everyone can who sees the trait. */
  signature(f, marked = true) {
    const head = `${f.async ? 'async ' : ''}${this.cfg.fnKeyword} ${functionName(f.name, f.vis, this.cfg)}${this.typeParams(f.typeParams)}(${f.params.map((p) => this.param(p)).join(', ')})${this.returns(f.ret)}`;
    return marked ? this.modified(f.vis, head) : head;
  }

  fn(f) {
    const arms = versionsOf(f);
    const start = `${f.async ? 'async ' : ''}${this.cfg.fnKeyword} ${functionName(f.name, f.vis, this.cfg)}`;
    return arms ? this.versions(f, arms, this.signature(f), typed(f) ? start : this.modified(f.vis, start)) : this.whole(this.signature(f), f);
  }

  /** The types once, if there are any, and then every version with its patterns. */
  versions(f, arms, signature, start) {
    const versions = arms.map((a) => {
      const patterns = [...a.patterns];
      const inputs = f.params.map((p) => (p.name === 'self' ? this.param(p) : this.pattern(patterns.shift())));
      return this.whole(`${start}(${inputs.join(', ')})${this.guard(a)}`, { body: a.body, returns: f.returns });
    });
    const text = versions.join(versions.some((v) => v.includes('\n')) ? '\n\n' : '\n');
    return typed(f) ? `${signature}${this.semi ? ';' : ''}\n${text}` : text;
  }

  /** A function with its body, on one line if it is one value and fits there. */
  whole(head, { body, returns, ret }) {
    const { shortFn, blocks, returnArrow, assignOp } = this.cfg;
    const [only] = body;
    const block = () => this.block(head, this.statements(body, returns));
    if (shortFn === 'none' || !returns || body.length !== 1 || !isValue(only)) return block();
    const value = only.type === 'Return' ? only.value : only;
    const text = shortFn === 'block' ? this.bare(only, true) : this.expr(value);
    // `def nobody(): None` could be a function with a type and no body.
    if (shortFn === 'block' && blocks === 'indent' && returnArrow === 'colon' && !ret && /^\(|^\p{Lu}[^(]*$/u.test(text)) return block();
    const end = this.semi ? ';' : '';
    const line = head + { equals: ` ${assignOp} ${text}${end}`, arrow: ` => ${text}${end}`, block: { keywords: `, do: ${text}${end}`, indent: `: ${text}${end}`, braces: ` { ${this.statement(only, returns)} }` }[blocks] }[shortFn];
    return line.includes('\n') || line.length > WIDTH ? block() : line;
  }

  /** What is noted about a type, a shape or a field. */
  notes(x, after) {
    return (x.notes ?? []).map((n) => {
      if (n.module) this.used.add(n.module);
      return `@${n.module ? `${n.module}.` : ''}${n.name}${n.args.length ? `(${n.args.map((a) => this.expr(a)).join(', ')})` : ''}${after}`;
    }).join('');
  }

  typeDecl(d) { return this.notes(d, '\n') + this.withoutNotes(d); }

  withoutNotes(d) {
    const { cfg } = this;
    const semi = this.semi ? ';' : '';
    const word = d.kind === 'adt' ? (d.distinct ? 'newtype' : variantWord(cfg)) : recordWord(cfg);
    const head = this.modified(d.vis, `${d.opaque ? 'opaque ' : ''}${d.open ? 'open ' : ''}${word} ${d.name}${this.typeParams(d.typeParams)}`);
    if (d.distinct) return `${head} = ${this.type(d.variants[0].fields[0].ann)}${semi}`;
    const inside = (v) => (v.fields.length ? `(${v.fields.map((f) => this.notes(f, ' ') + this.field(f)).join(', ')})` : '');
    if (d.kind === 'adt') {
      const [only] = d.variants;
      if (cfg.dataModel === 'adt' && cfg.productForm === 'short' && d.variants.length === 1 && only.name === d.name) return `${head}${inside(only) || '()'}${semi}`;
      if (word === 'enum') return this.block(head, d.variants.map((v) => `${this.notes(v, ' ')}${v.name}${inside(v)}${this.semi ? ',' : ''}`).join('\n'));
      const variants = d.variants.map((v) => `| ${this.notes(v, ' ')}${v.name}${inside(v)}`);
      const line = `${head} = ${variants.join(' ').slice(2)}${semi}`;
      return d.variants.every((v) => !v.fields.length) && line.length <= WIDTH ? line : `${head} =\n${variants.map((v) => this.unit + v).join('\n')}${semi}`;
    }
    const end = this.semi ? (d.kind === 'class' ? ';' : ',') : '';
    const fields = d.fields.map((f) => this.notes(f, '\n') + this.field(f) + end).join('\n');
    const methods = (d.methods ?? []).map((m) => this.fn(m));
    return this.block(`${head}${d.parent ? ` extends ${d.parent}` : ''}${d.traits?.length ? ` implements ${d.traits.join(', ')}` : ''}`, [fields, ...methods].filter(Boolean).join('\n\n'));
  }

  /** A field where it is declared. */
  field(f) {
    const { cfg } = this;
    const text = `${f.mutable ? `${mutableKeyword(cfg)} ` : ''}${this.annotated(this.fieldName(f), f.ann)}${f.default ? ` ${cfg.assignOp} ${this.expr(f.default)}` : ''}`;
    return f.vis ? this.modified(f.vis, text) : text;
  }

  fieldName(f) { return f.vis ? functionName(f.name, f.vis, this.cfg) : this.local(f.name); }

  /** A field with its value or pattern, and once where both are the same word. */
  given(name, value) {
    if (this.cfg.fieldShorthand !== 'on' || name !== value) return `${name}: ${value}`;
    return this.style === 'braces' ? name : `${name}:`;
  }

  let(node) {
    const { cfg } = this;
    const mut = node.mutable ? mutableKeyword(cfg) : null;
    const keyword = cfg.varKeyword === 'none' ? '' : cfg.varKeyword;
    const lead = mut === 'var' ? 'var' : [keyword, mut].filter(Boolean).join(' ');
    const target = node.pattern ? this.pattern(node.pattern) : node.names.length > 1 ? node.names.map((n) => this.local(n)).join(', ') : this.annotated(this.local(node.names[0]), node.ann);
    return this.modified(node.vis, `${lead ? `${lead} ` : ''}${target}`) + ` ${cfg.assignOp} ${this.expr(node.value)}`;
  }

  if(node, tail) {
    const word = elseIfWord(this.cfg);
    const chain = (n, first = 'if') => {
      const head = `${first} ${this.expr(n.cond)}`;
      const body = this.statements(n.then, tail);
      if (!n.else) return this.block(head, body);
      const open = this.block(head, body, false);
      if (!Array.isArray(n.else)) return `${open}${this.cfg.blocks === 'braces' ? ' ' : '\n'}${word ? chain(n.else, word) : `else ${chain(n.else)}`}`;
      return this.section(open, 'else', this.statements(n.else, tail));
    };
    return chain(node);
  }

  match(node, tail) {
    const subject = this.expr(node.subject);
    if (this.cfg.matching !== 'switch') return this.block(`match ${subject}`, this.arms(node.arms, tail));
    const cases = node.arms.map((a) => {
      const label = a.pattern.type === 'PWild' && !a.when ? 'default:' : `case ${this.pattern(a.pattern)}${this.guard(a)}:`;
      return `${label}\n${this.indent(this.statements(a.body, tail))}`;
    });
    return this.block(`switch ${subject}`, cases.join('\n'));
  }

  arms(arms, tail) {
    return arms.map((a) => {
      const sep = armSeparator(this.cfg);
      const head = `${this.pattern(a.pattern)}${this.guard(a)}${sep === ':' ? '' : ' '}${sep}`;
      if (a.body.length > 1) {
        const body = this.indent(this.statements(a.body, tail));
        if (this.cfg.blocks === 'indent') return `${head}\n${body}`;
        return this.cfg.blocks === 'keywords' ? `${head} do\n${body}\nend` : `${head} {\n${body}\n}`;
      }
      const text = this.bare(a.body[0], tail);
      // Where indentation ends a block, a comma after it would belong to its last line.
      return `${head} ${text}${this.semi && !(this.cfg.blocks === 'indent' && text.includes('\n')) ? ',' : ''}`;
    }).join('\n');
  }

  /** The condition on a pattern. */
  guard(arm) { return arm.when ? ` ${this.cfg.armGuard} ${this.expr(arm.when, 1)}` : ''; }

  /** A list, with whatever stands for the rest of it. */
  withRest(items, rest) {
    const list = items.join(', ');
    return !rest ? `[${list}]` : this.cfg.listPattern === 'bar' ? `[${list} | ${rest}]` : `[${list}${list && ', '}..${rest}]`;
  }

  /** `<<size: U16, data: Bytes(size) | rest>>` */
  packed({ items, units, rest }, print) {
    const stored = (u) => { const name = u.size === null ? u.name : `${u.name}(${u.size.type ? this.expr(u.size) : u.size})`; return u.little ? `Little(${name})` : name; };
    const inner = this.withRest(items.map((x, i) => print(x) + (units[i] ? `: ${stored(units[i])}` : '')), rest && print(rest)).slice(1, -1);
    return `<<${inner.startsWith('-') ? ' ' : ''}${inner}>>`;
  }

  pattern(p) {
    if (p.type === 'PWild') return '_';
    if (p.type === 'PList') return this.withRest(p.items.map((x) => this.pattern(x)), p.rest && this.pattern(p.rest));
    if (p.type === 'PTuple') return `(${p.items.map((x) => this.pattern(x)).join(', ')})`;
    if (p.type === 'POr') return p.items.map((x) => (x.type === 'PWhole' ? `(${this.pattern(x)})` : this.pattern(x))).join(' or ');
    if (p.type === 'PWhole') return `${this.pattern(p.pattern)} ${wholeSign(this.cfg)} ${this.local(p.name)}`;
    if (p.type === 'PJoin') return [p.before, p.items[0], p.after].filter((x) => x !== null).map((x) => (x.type ? this.pattern(x) : printLiteral(x))).join(` ${concatSign(this.cfg)} `);
    if (p.type === 'PBytes') return this.packed(p, (x) => this.pattern(x));
    if (p.type === 'PBind') return this.local(p.name);
    if (p.type === 'PAfter') return `after ${this.expr(p.ms)}`;
    if (p.type === 'PLiteral') return printLiteral(p.value);
    if (p.module) return `${p.module}.${this.pattern({ ...p, module: null })}`;
    if (p.fields) {
      const list = [...p.fields.map((f) => this.given(this.member(f.name), this.pattern(f.pattern))), ...(p.open && this.cfg.fieldRest === 'marked' ? ['..'] : [])].join(', ');
      return this.style === 'braces' ? `${p.name} { ${list} }` : `${p.name}(${list})`;
    }
    return p.args.length ? `${p.name}(${p.args.map((a) => this.pattern(a)).join(', ')})` : p.name;
  }

  try(node) {
    const { handle } = this.words;
    const name = this.local(node.name);
    const head = this.cfg.blocks === 'braces' ? `${handle} (${name})` : this.cfg.blocks === 'indent' ? `${handle} Error as ${name}` : `${handle} ${name}`;
    return this.section(this.block('try', this.statements(node.body, false), false), head, this.statements(node.handler, false));
  }

  // ---- expressions
  expr(node, min = 0) {
    switch (node.type) {
      case 'Ident': return ['print', 'infinity'].includes(node.name) ? this.known(node) : this.name(node.name);
      case 'Path': return `${node.module}.${this.name(node.name)}`;
      case 'Num': return printNumber(node.value);
      case 'Str': return printText(node.value, this.cfg);
      case 'Char': return printChar(node.value.v);
      case 'Bytes': return printBytes(node.value.data);
      case 'Template': return printTemplate(node.parts, this.cfg, (n) => this.expr(n)) ?? this.expr(joined(node.parts, this.cfg), min);
      case 'Html': return `html${this.expr({ type: 'Template', parts: node.parts })}`;
      case 'Map': {
        const pairs = node.entries.map((e) => [this.expr(e.key), this.expr(e.value)]);
        if (this.cfg.maps === 'call') return `${this.known({ name: 'dict' })}(${pairs.length ? `[${pairs.map(([k, v]) => `(${k}, ${v})`).join(', ')}]` : ''})`;
        const inner = pairs.map(([k, v]) => `${k}: ${v}`).join(', ');
        return this.cfg.maps === 'braces' ? `{${inner}}` : `[${inner || ':'}]`;
      }
      case 'Update': return this.update(node);
      case 'Comptime': return `comptime ${this.expr(node.value, 8)}`;
      case 'MacroCall': return `${this.local(node.name)}!(${this.list(node.args)})`;
      case 'Bool': return String(node.value);
      case 'Null': return nullLiteral(this.cfg);
      case 'List': return this.withRest(node.items.map((x) => this.expr(x)), node.rest && this.expr(node.rest));
      case 'Tuple': return `(${this.list(node.items)})`;
      case 'Packed': return this.packed(node, (x) => this.expr(x, SUM));
      case 'Call': return `${node.callee.type === 'Ident' ? this.known(node.callee) : this.expr(node.callee, 9)}(${node.args.map((a, i) => (node.names?.[i] ? `${this.local(node.names[i])}: ` : '') + this.argument(a)).join(', ')})`;
      case 'MethodCall': return this.methodCall(node);
      case 'Field': return `${this.expr(node.object, 9)}.${this.member(node.name)}`;
      case 'Index': return `${this.expr(node.object, 9)}[${this.expr(node.index)}]`;
      case 'Construct': return this.construct(node);
      case 'Propagate': {
        // `to !? Message()?` is about the reply, and so is a step of `|>`.
        const steps = node.value.type === 'Ask' && !node.value.limit && (callsMessages(this.cfg) ? this.cfg.pipeOp === 'enabled' : this.cfg.messageSyntax === 'operator');
        if (node.value.type === 'Ask' && saysMessages(this.cfg)) return `${this.message(node.value, '!?', 'call')}?`;
        if (!steps) return `${this.expr(node.value, 9)}?`;
        const written = `${this.message(node.value, '!?', 'call')}?`;
        return min > 0 ? `(${written})` : written;
      }
      case 'Borrow': return `&${this.expr(node.value, 9)}`;
      case 'Await': return this.cfg.awaitStyle === 'postfix' ? `${this.expr(node.value, 9)}.await` : `await ${this.expr(node.value, 8)}`;
      case 'Spawn': {
        const text = `spawn ${this.expr(node.value, 8)}${this.filed(node)}${node.unlessTaken ? ' unless taken' : ''}${node.under ? ` under ${this.expr(node.under, 8)}` : ''}`;
        return min > 0 && (node.address || node.as || node.under) ? `(${text})` : text;
      }
      case 'Ask': return this.message(node, '!?', 'call', min);
      // As a step of `|>`, it gives the address back.
      case 'Tell': return this.message(node, '!', 'cast', min);
      case 'ChanRecv': return usesArrows(this.cfg) ? `<-${this.expr(node.channel, 9)}` : `${this.expr(node.channel, 9)}.recv()`;
      case 'Range': {
        const s = `${this.expr(node.from, 6)}${node.inclusive ? '..' : '..<'}${this.expr(node.to, 6)}`;
        return min > PRECEDENCE['..'] ? `(${s})` : s;
      }
      case 'Collect': {
        const [body, name, iter] = [this.expr(node.body), this.local(node.name), this.expr(node.iter)];
        return this.cfg.comprehension === 'bar' ? `[${body} | ${name} <- ${iter}]` : `[${body} for ${name} in ${iter}]`;
      }
      case 'Cond': {
        const [cond, a, b] = [node.cond, node.then, node.else].map((x) => this.expr(x));
        return this.cfg.conditional === 'ternary' ? `${cond} ? ${a} : ${b}` : `${a} if ${cond} else ${b}`;
      }
      case 'Lambda': return this.lambda(node);
      case 'Pipe': {
        const stages = [];
        let n = node;
        for (; n.type === 'Pipe'; n = n.left) stages.unshift(n.right);
        if (stages.length === 1) return `${this.expr(n)} |> ${this.expr(stages[0])}`;
        return `${this.expr(n)}\n${stages.map((s) => this.indent(`|> ${this.expr(s)}`)).join('\n')}`;
      }
      case 'Binary': {
        const p = PRECEDENCE[node.op];
        const s = `${this.expr(node.left, p)} ${node.op === '<>' ? concatSign(this.cfg) : node.op} ${this.expr(node.right, p + 1)}`;
        return p < min ? `(${s})` : s;
      }
      case 'Match': return this.match(node, true);
      case 'If': return this.if(node, true);
      default: throw new Error(`Cannot print ${node.type}`);
    }
  }

  /** Where only indentation ends a block, the parenthesis after it goes on a line of its own. */
  argument(node) { return this.expr(node) + (node.type === 'Lambda' && node.body.type === 'Block' && this.cfg.blocks === 'indent' ? '\n' : ''); }

  lambda({ params, parts, body }) {
    const { lambda, blocks, shortFn, assignOp, fnKeyword, returnStyle } = this.cfg;
    const names = params.map((p) => this.parts(p, parts));
    const bare = names.length === 1 && !parts;
    const list = `(${names.join(', ')})`;
    const head = { fat: `${bare ? names[0] : list} =>`, thin: `${bare ? names[0] : list} ->`, bars: `|${names.join(', ')}|`, named: `${fnKeyword}${list}` }[lambda];
    const named = lambda === 'named';
    if (body.type === 'Block') return this.block(head, this.statements(body.body, true), true, named ? ':' : '');
    const sign = { equals: assignOp, arrow: '=>' }[shortFn];
    if (!named || sign) return `${head} ${named ? `${sign} ` : ''}${this.expr(body)}`;
    const acts = NO_VALUE.has(body.type) || (body.type === 'Call' && body.callee.name === 'print');
    const only = returnStyle === 'explicit' && !acts ? { type: 'Return', value: body } : body;
    const text = blocks === 'indent' ? this.bare(only, true) : this.statement(only, returnStyle === 'implicit');
    return head + { braces: ` { ${text} }`, keywords: ` do ${text} end`, indent: `: ${text}` }[blocks];
  }

  /** A copy with some fields changed, or everything written out where there is no short way. */
  /** `reply left with (count: left)`. A value with a `with` of its own needs parentheses. */
  finish(node) {
    const [open, close] = this.cfg.blocks === 'braces' ? ['{ ', ' }'] : ['(', ')'];
    const value = node.value && this.expr(node.value);
    if (node.delegated && !node.changes.length) return `delegate ${value}`;
    if (!value && !node.changes.length) return 'next';
    const head = value ? `${node.delegated ? 'delegate' : 'reply'} ${/\bwith [({]/.test(value) ? `(${value})` : value}` : 'next';
    return `${head} with ${open}${node.changes.map((c) => `${this.local(c.name)}: ${this.expr(c.value)}`).join(', ')}${close}`;
  }

  update(node) {
    const { cfg } = this;
    const changes = node.changes.map((c) => `${this.member(c.name)}: ${this.expr(c.value)}`).join(', ');
    const [open, close] = cfg.blocks === 'braces' ? ['{ ', ' }'] : ['(', ')'];
    const object = this.expr(node.object, 9);
    if (cfg.update === 'with') return `${object} with ${open}${changes}${close}`;
    if (cfg.update === 'copy') return `${object}.copy(${changes})`;
    if (cfg.update === 'none') return this.construct({ name: node.ctor, made: node.made, args: node.fields.map((name) => ({ name, value: node.changes.find((c) => c.name === name)?.value ?? { type: 'Field', object: node.object, name } })) });
    const callee = { word: `new ${node.ctor}`, method: `${node.ctor}.new` }[node.made] ?? node.ctor;
    return this.style === 'braces' ? `${callee} { ..${object}, ${changes} }` : `${callee}(..${object}, ${changes})`;
  }

  list(items) { return items.map((x) => this.expr(x)).join(', '); }

  methodCall(node) {
    const suffix = (n) => `.${this.name(n.name)}(${n.args.map((a) => this.argument(a)).join(', ')})`;
    if (node.object.type === 'MethodCall' && node.object.args.some((a) => a.type === 'Lambda')) {
      const links = [];
      let n = node;
      for (; n.type === 'MethodCall'; n = n.object) links.unshift(suffix(n));
      return `${this.expr(n, 9)}\n${links.map((l) => this.indent(l)).join('\n')}`;
    }
    return this.expr(node.object, 9) + suffix(node);
  }

  construct(node) {
    const callee = { word: `new ${node.name}`, method: `${node.name}.new` }[node.made] ?? node.name;
    if (!node.args.length && !node.made) return callee;
    const args = node.args.map((a) => (this.style === 'order' ? this.expr(a.value) : this.given(this.member(a.name), this.expr(a.value)))).join(', ');
    return this.style === 'braces' ? `${callee} ${args ? `{ ${args} }` : '{}'}` : `${callee}(${args})`;
  }
}
