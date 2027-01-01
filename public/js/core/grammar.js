import { applies, asksWhetherTaken, namesNodes, checksMessages, hasNotes, hasProtocols, hasTraits, hasTypes, hasPatterns, joinsInPatterns, packsBytes, splitsPatterns, delegates, repliesLater, genericMessages, saysMessages, sendsBehindArrow, loopsOverParts, takesTuples, writesHtml, wholeSign, hasCLibraries, hasExtern } from './schema.js';
import {
  actorKeyword,
  endsWithState, repliesAnytime,
  armSeparator, canLink, canMonitor, canUpdate, commentPrefix, docBlock, docPrefix, elseIfWord, errorWords, hasDownHandler, hasMacros, hasRegistries, hasSupervisors, isServerLanguage, joinAddress,
  mutableKeyword, nullLiteral, setsNextState, supervisorWords, templateMark, usesArrows,
  callsRegistries, concatSign, constructStyle, declaresMessages, hasChars, listsTypes, marksFields, methodsInside, newWord, recordWord, traitWord, variantWord,
} from './lexer.js';
import { convertName } from './naming.js';

/** Items between [ ], with the rest of the list at the end. */
const rests = (cfg, item, open = false) => (cfg.listPattern === 'bar'
  ? `"[" , [ ${item} , { "," , ${item} } , [ "|" , ${item} ] ] , "]"`
  : `"[" , [ ${item} , { "," , ${item} } ] , [ "," ] , [ ".." , ${open ? `[ ${item} ]` : item} ] , "]"`);

/**
 * EBNF for the configured language. It describes what parser.js accepts, so a
 * change there needs the matching change here.
 * @returns {{title:string, rules:[string,string][]}[]}
 */
export function grammarSections(cfg) {
  return cfg.blocks === 'sexpr' ? sexprGrammar(cfg) : surfaceGrammar(cfg);
}

const WIDTH = 88;

/** Breaks a rule body at spaces, which EBNF ignores, so long rules stay readable. */
function wrap(body, indent) {
  const lines = [];
  for (const part of body.split('\n')) {
    let line = '';
    for (const word of part.split(' ')) {
      // Closing separators stay on the line they end.
      if (line && word !== ',' && word !== ';' && indent + line.length + word.length > WIDTH) { lines.push(line); line = word; } else line += line ? ` ${word}` : word;
    }
    lines.push(line);
  }
  return lines.join(`\n${' '.repeat(indent)}`);
}

export function grammarText(cfg) {
  const sections = grammarSections(cfg);
  const width = Math.max(...sections.flatMap((s) => s.rules.map(([name]) => name.length)));
  const head = `(* ${cfg.name.replaceAll('*)', '* )')} grammar, ISO-style EBNF *)`;
  return [head, ...sections.map((s) => [`(* ${s.title} *)`, ...s.rules.map(([name, body]) => `${name.padEnd(width)} = ${wrap(body, width + 3)} ;`)].join('\n'))].join('\n\n');
}

const alt = (...parts) => parts.filter(Boolean).join(' | ');
const seq = (...parts) => parts.filter(Boolean).join(' ');
const q = (s) => `"${s}"`;

/** One kind of loop or message per line, so shared rules can be built from whichever exist. */
/** A function without a name: its parameters, and then one value or a block. */
function lambdaRule(cfg) {
  const names = takesTuples(cfg) ? '[ names , { "," , names } ]' : '[ identifier , { "," , identifier } ]';
  const list = `"(" , ${names} , ")"`;
  const head = { fat: `( identifier | ${list} ) , "=>"`, thin: `( identifier | ${list} ) , "->"`, bars: `"|" , ${names} , "|"`, named: `${q(cfg.fnKeyword)} , ${list}` }[cfg.lambda];
  const sends = sendsBehindArrow(cfg) ? ' | send' : '';
  if (cfg.lambda !== 'named') return `${head} , ( expression${sends} | ${cfg.blocks === 'indent' ? 'NEWLINE , INDENT , { statement } , DEDENT' : 'block'} )`;
  const short = { equals: `${q(cfg.assignOp)} , expression`, arrow: '"=>" , expression' }[cfg.shortFn];
  return `${head} , ( block${cfg.blocks === 'indent' && !short ? ' | ":" , statement' : ''}${short ? ` | ${short}` : ''} )`;
}
const lines = (...parts) => parts.filter(Boolean).join('\n| ');
const names = 'identifier , { "," , identifier }';

const VISIBILITY = { pub_keyword: '"pub"', access_modifiers: '"public" | "private"' };

function lexical(cfg) {
  const lisp = cfg.blocks === 'sexpr';
  const mark = templateMark(cfg);
  const ident = {
    camel: '( letter | "_" ) , { letter | digit | "_" }',
    snake: '( letter | "_" ) , { letter | digit | "_" }',
    kebab: '( letter | "_" ) , { letter | digit | "_" | "-" , letter }',
  }[lisp ? 'kebab' : cfg.naming];
  const rules = [
    ['identifier', ident],
    ['type_name', 'uppercase , { letter | digit }'],
    ['number', 'digits , [ "." , digits ] , [ ( "e" | "E" ) , [ "+" | "-" ] , digits ]\n| "0x" , hex , { hex | "_" } | "0b" , bit , { bit | "_" }'],
    ['digits', 'digit , { digit | "_" }'],
    ['string', `'"' , ${mark ? '{ character | hole }' : '{ character }'} , '"'${hasChars(cfg) ? '' : ` | "'" , { character } , "'"`}\n| '"""' , ${mark ? '{ character | newline | hole }' : '{ character | newline }'} , '"""'   (* loses its indentation *)`],
    ...(cfg.rawText === 'prefix' ? [['raw_string', `'r"' , { any , except '"' } , '"' | 'r"""' , { any | newline } , '"""'   (* no escape sequences *)`]] : []),
    ...(mark ? [['hole', `${q(mark)} , ${lisp ? 'form' : 'expression'} , "}"`]] : []),
    ...(hasChars(cfg) ? [['char', `"'" , character , "'"   (* one character *)`]] : []),
    ...(writesHtml(cfg) ? [['html', '"html" , string   (* without a space between them. Interpolated values are escaped *)']] : []),
    ...(cfg.bytesType === 'own' ? [['bytes', `'b"' , { character | "\\x" , hex , hex } , '"'`]] : []),
    ['character', `any , except quotes and "\\" | "\\" , ( "n" | "t" | "r" | "0" | "u{" , hex , { hex } , "}" | ${cfg.rawText === 'prefix' ? 'any , except letter and digit' : 'any'} )`],
    ['boolean', '"true" | "false"'],
    ['comment', `${q(commentPrefix(cfg))} , { any } , newline`],
    ...(cfg.docComments === 'lines' ? [['doc_comment', `${q(docPrefix(cfg))} , { any } , newline   (* documents what follows *)`]] : []),
    ...(cfg.docComments === 'block' ? [['doc_comment', `${q(docBlock(cfg).open)} , { any | newline } , ${q(docBlock(cfg).close)}   (* documents what follows *)`]] : []),
    ...(cfg.docComments === 'attribute' ? [['doc_comment', `( "@doc"${cfg.docModule === 'top' ? ' | "@moduledoc"' : ''} ) , string   (* documents what follows; no interpolation *)`]] : []),
  ];
  if (cfg.visibility === 'capitalized') rules.push(['exported', 'uppercase , { letter | digit }   (* visible outside the module *)']);
  if (cfg.visibility === 'underscore') rules.push(['internal', '"_" , identifier   (* private by convention *)']);
  return { title: 'Lexical', rules };
}

/** The words of a supervisor, spelled and quoted for a rule. */
function spelled(cfg) {
  const words = supervisorWords(cfg);
  const any = (options) => Object.values(options).map((w) => q(convertName(w, cfg.naming))).join(' | ');
  return { ...words, strategies: any(words.strategies), restarts: any(words.restarts) };
}

/** What may follow the call in `spawn`. */
function spawnClauses(cfg, operand) {
  if (cfg.concurrency !== 'actors') return '';
  const named = hasRegistries(cfg) ? 'address' : cfg.actorAddress === 'name' ? 'identifier' : null;
  return `${named ? ` , [ "as" , ${named}${asksWhetherTaken(cfg) ? ' , [ "unless" , "taken" ]' : ''} ]` : ''}${hasSupervisors(cfg) ? ` , [ "under" , ${operand} ]` : ''}`;
}

function typeRules(cfg) {
  if (!hasTypes(cfg)) return [];
  const args = { angle: '[ "<" , type , { "," , type } , ">" ]', square: '[ "[" , type , { "," , type } , "]" ]', none: '' }[cfg.generics];
  const named = seq(cfg.memory === 'ownership' ? '[ "&" ] ,' : '', 'type_name', args ? `, ${args}` : '', cfg.nullSafety === 'nullable' ? ', [ "?" ]' : '');
  const result = { arrow: ' , [ "->" , type ]', colon: ' , [ ":" , type ]', space: ' , [ type ]', none: '' }[cfg.returnArrow];
  return [['type', `${named}\n| "(" , type , { "," , type } , ")"\n| ${q(cfg.fnKeyword)} , "(" , [ type , { "," , type } ] , ")"${result}   (* a function *)`]];
}

/** `<T: Ord, U>` after a name that is being declared. */
function genericRules(cfg) {
  if (!hasTypes(cfg) || cfg.generics === 'none') return [];
  const [open, close] = cfg.generics === 'square' ? ['"["', '"]"'] : ['"<"', '">"'];
  const one = `type_name${cfg.bounds === 'named' ? ' , [ ":" , type_name , { "+" , type_name } ]' : ''}`;
  return [['type_params', `${open} , type_param , { "," , type_param } , ${close}`], ['type_param', one]];
}

const literals = (cfg) => ['number', 'string', cfg.rawText === 'prefix' && 'raw_string', hasChars(cfg) && 'char', cfg.bytesType === 'own' && 'bytes', writesHtml(cfg) && 'html', 'boolean', q(nullLiteral(cfg))].filter(Boolean).join(' | ');

/** The words for declaring types, the names of their rules, and what may stand before them. */
function typeWords(cfg) {
  const alias = applies('typeAlias', cfg) ? cfg.typeAlias : 'none';
  const opaque = cfg.fieldPrivacy === 'type' ? '[ "opaque" ] , ' : '';
  return {
    notes: hasNotes(cfg), record: recordWord(cfg), variants: variantWord(cfg), trait: traitWord(cfg), opaque,
    apart: (cfg.dataModel === 'struct_trait' && cfg.methodPlace === 'apart') || hasTraits(cfg),
    whose: hasTraits(cfg) ? 'type_name , "for"' : '[ type_name , "for" ]',
    alias: ['alias', 'both'].includes(alias), distinct: ['distinct', 'both'].includes(alias),
    open: cfg.dataModel === 'class_oop' && cfg.inheritance === 'marked' ? '[ "open" ] , ' : '',
    parents: `${cfg.dataModel === 'class_oop' && cfg.inheritance !== 'none' ? ' , [ "extends" , type_name ]' : ''}${methodsInside(cfg) ? ` , [ "implements" , type_name , { ${cfg.blocks === 'sexpr' ? '' : '"," , '}type_name } ]` : ''}`,
    marks: `${cfg.fieldPrivacy === 'each' && VISIBILITY[cfg.visibility] ? '[ visibility ] , ' : ''}${marksFields(cfg) ? `[ ${q(mutableKeyword(cfg))} ] , ` : ''}`,
  };
}
const ruleNames = (w) => [w.record, w.variants && 'variants', w.alias && 'alias', w.distinct && 'newtype', w.notes && 'annotation', w.trait, w.apart && 'impl'].filter(Boolean);

function typeDecls(cfg, { pre, generic, enclose, sep }) {
  const w = typeWords(cfg);
  const rules = [];
  const noted = hasNotes(cfg) ? '{ note } , ' : '';
  const variants = '"=" , [ "|" ] , variant , { "|" , variant }';
  if (w.record) rules.push([w.record, `${noted}${pre}${w.opaque}${w.open}${q(w.record)} , type_name${generic}${w.parents} , ${enclose(`{ field_decl , ${sep}${methodsInside(cfg) ? ' | function' : ''} }`)}`]);
  if (w.variants === 'enum') rules.push(['variants', `${noted}${pre}${w.opaque}"enum" , type_name${generic} , ${enclose(`{ variant , ${sep} }`)}`]);
  if (w.variants === 'type') rules.push(['variants', `${noted}${pre}${w.opaque}"type" , type_name${generic} , ${cfg.dataModel === 'adt' && cfg.productForm === 'short' ? `( fields | ${variants} )` : variants} , terminator`]);
  if (w.variants) rules.push(['variant', `${noted}type_name , [ fields ]${listsTypes(cfg) ? '   (* or an existing type with one variant *)' : ''}`], ['fields', '"(" , [ field_decl , { "," , field_decl } ] , ")"']);
  if (w.record || w.variants) rules.push(['field_decl', `${noted}${w.marks}typed_name${cfg.fieldDefaults === 'on' ? ` , [ ${q(cfg.assignOp)} , expression ]` : ''}`]);
  if (noted) rules.push(['annotation', `${pre}"annotation" , type_name , [ "(" , params , ")" ] , terminator`], ['note', '"@" , [ identifier , "." ] , type_name , [ "(" , [ literal , { "," , literal } ] , ")" ] , [ NEWLINE ]   (* `literal` is any value without a calculation *)']);
  if (w.alias) rules.push(['alias', `${pre}"alias" , type_name${generic} , "=" , type , terminator   (* the same type *)`]);
  if (w.distinct) rules.push(['newtype', `${noted}${pre}${w.opaque}"newtype" , type_name${generic} , "=" , type , terminator   (* a distinct type *)`]);
  if (w.trait) rules.push([w.trait, `${pre}${q(w.trait)} , type_name , ${enclose(`{ signature , ${sep} }`)}`]);
  if (w.apart) rules.push(['impl', `"impl" , ${w.whose} , type_name${generic} , ${enclose('{ function }')}`]);
  return rules;
}

/** Fields by name, in a value or in a pattern: `x: 1`, and only once where it is the same word twice. */
function namedField(cfg, value) {
  if (cfg.fieldShorthand !== 'on') return `identifier , ":" , ${value}`;
  return constructStyle(cfg) === 'braces' ? `identifier , [ ":" , ${value} ]` : `identifier , ":" , [ ${value} ]`;
}

function surfaceGrammar(cfg) {
  const typed = hasTypes(cfg);
  const words = errorWords(cfg);
  const mut = mutableKeyword(cfg);
  const required = cfg.semicolons === 'required';
  const indent = cfg.blocks === 'indent';
  const implicit = cfg.returnStyle === 'implicit';
  const csp = cfg.concurrency === 'csp_channels', actors = cfg.concurrency === 'actors', isAsync = cfg.concurrency === 'async_await';
  const servers = isServerLanguage(cfg);
  const vis = VISIBILITY[cfg.visibility];
  const pre = vis ? '[ visibility ] , ' : '';
  const tail = required && implicit ? ' , [ expression ]' : '';
  const enclose = (inner) => ({ braces: `"{" , ${inner} , "}"`, indent: `":" , NEWLINE , INDENT , ${inner} , DEDENT`, keywords: `"do" , ${inner} , "end"` }[cfg.blocks]);
  // Keyword blocks close once, after the last section.
  const open = (inner) => (cfg.blocks === 'keywords' ? `"do" , ${inner}` : enclose(inner));
  const section = (word, inner) => (cfg.blocks === 'keywords' ? `${word} , ${inner}` : `${word} , block`);
  const end = cfg.blocks === 'keywords' ? ' , "end"' : '';
  const body = `{ statement }${tail}`;

  const structure = [
    ['program', `${cfg.moduleUnit === 'declared' ? '[ module ] , ' : ''}{ import | declaration | ${cfg.testing === 'blocks' ? 'test | ' : ''}${cfg.entryPoint === 'main' ? 'binding , terminator' : 'statement'} }`],
    ...(cfg.moduleUnit === 'declared' ? [['module', '"module" , identifier , terminator']] : []),
    ['import', `${{
      qualified: '"import" , source',
      named: cfg.blocks === 'braces' ? `"import" , "{" , ${names} , "}" , "from" , source` : `"from" , source , "import" , ${names}`,
      open: cfg.blocks === 'braces' ? '"import" , "*" , "from" , source' : '"from" , source , "import" , "*"',
    }[cfg.importStyle]} , terminator`],
    ['source', 'string | identifier , { "." , identifier }'],
    ...(cfg.testing === 'blocks' ? [['test', '"test" , string , block']] : []),
    ['block', `${enclose(body)}${implicit ? '   (* value: last expression *)' : ''}`],
    ['statement', 'simple , terminator | compound'],
    ['terminator', required ? `";"${indent ? ' , [ NEWLINE ]' : ''}` : '";" | NEWLINE'],
    ['simple', alt(cfg.cleanup === 'defer' && 'defer', 'binding', cfg.mutability !== 'pure_immutable' && 'assignment', 'return', cfg.loops !== 'functional' && 'leave', cfg.errors === 'exceptions' && words.raise, (csp || actors) && 'send', servers && setsNextState(cfg) && 'next', servers && (repliesAnytime(cfg) || endsWithState(cfg)) && 'reply', servers && delegates(cfg) && 'delegate', canMonitor(cfg) && 'watch', actors && '"stop"', 'expression')],
    ['compound', alt(cfg.cleanup === 'block' && 'using', 'if', cfg.guards !== 'none' && cfg.guards, cfg.matching !== 'if_only' && cfg.matching, cfg.loops !== 'functional' && 'loop', cfg.errors === 'exceptions' && 'try', actors && 'receive')],
  ];

  const typedName = !typed ? 'identifier' : cfg.typeSyntax === 'prefix' ? '[ type ] , identifier' : 'identifier , [ ":" , type ]';
  const ret = typed && cfg.returnArrow !== 'none' ? { arrow: ' , [ "->" , type ]', colon: ' , [ ":" , type ]', space: ' , [ type ]' }[cfg.returnArrow] : '';
  const generic = genericRules(cfg).length ? ' , [ type_params ]' : '';
  const member = ruleNames(typeWords(cfg)).join(' | ');
  const sep = '( "," | ";" | NEWLINE )';
  const versioned = cfg.fnClauses === 'clauses';
  const condition = cfg.armGuard === 'none' ? '' : ' , [ condition ]';
  const decls = [
    ['declaration', alt('function', cfg.ffi !== 'none' && 'extern', hasMacros(cfg) && 'macro', member, actors && actorKeyword(cfg), hasProtocols(cfg) && 'protocol', hasSupervisors(cfg) && 'supervisor', hasRegistries(cfg) && 'registry')],
    ...(vis ? [['visibility', vis]] : []),
    ['signature', `${pre}${isAsync ? '[ "async" ] , ' : ''}${q(cfg.fnKeyword)} , identifier${generic} , "(" , [ params ] , ")"${ret}`],
    ['function', versioned ? 'signature , body\n| [ signature , terminator ] , version , { version }   (* one name, one arity *)' : 'signature , body'],
    ...(versioned ? [['version', `${pre}${isAsync ? '[ "async" ] , ' : ''}${q(cfg.fnKeyword)} , identifier , "(" , [ patterns ] , ")"${condition} , body`], ['patterns', 'pattern , { "," , pattern }']] : []),
    ['body', { none: 'block', equals: `block | ${q(cfg.assignOp)} , expression , terminator`, arrow: 'block | "=>" , expression , terminator', block: { braces: 'block', keywords: 'block | "," , "do" , ":" , statement', indent: 'block | ":" , statement' }[cfg.blocks] }[cfg.shortFn]],
    ...(hasExtern(cfg) ? [['extern', '"extern" , signature , terminator']] : []),
    ...(hasCLibraries(cfg) ? [
      ['extern', `"extern" , string , [ "on" , ( "one" , "thread" | "other" , "threads" ) ] , ${enclose('{ c_type } , { c_function }')}   (* types and functions in any order *)`],
      ['c_type', `${pre}"type" , type_name , terminator`],
      ['c_function', `${q(cfg.fnKeyword)} , identifier , "(" , [ params ] , ")"${ret} , [ "as" , string ] , terminator   (* its name in C *)`],
    ] : []),
    ...(hasMacros(cfg) ? [['macro', '"macro" , identifier , "(" , [ identifier , { "," , identifier } ] , ")" , block']] : []),
    ...genericRules(cfg),
    ['params', 'param , { "," , param }'],
    ['param', `typed_name${cfg.callStyle === 'named' ? ` , [ ${q(cfg.assignOp)} , expression ]` : ''} | ${cfg.memory === 'ownership' ? '[ "&" ] , ' : ''}"self"`],
    ['typed_name', typedName],
  ];
  decls.push(...typeDecls(cfg, { pre, generic, enclose, sep }));
  if (actors && !servers) decls.push(['actor', `${pre}"actor" , type_name , ${declaresMessages(cfg) ? enclose(`{ accepted } , ${body}`) : 'block'}`]);
  if (declaresMessages(cfg)) decls.push(['accepted', '"message" , type_name , [ "(" , [ params ] , ")" ] , terminator']);
  if (servers) {
    decls.push([actorKeyword(cfg), `${pre}"${actorKeyword(cfg)}" , type_name , [ "(" , [ params ] , ")" ] , ${enclose('{ state } , { handler }')}`]);
    decls.push(['state', `"state" , typed_name , ${q(cfg.assignOp)} , expression , terminator`]);
    const kinds = cfg.handlers === 'split' ? ['"call"', '"cast"'] : ['"on"'];
    const open = genericMessages(cfg) ? generic : '';
    const heads = lines(...kinds.map((word) => `${word} , type_name${open} , [ "(" , [ params ] , ")" ]${word === '"cast"' ? '' : ret}${word !== '"cast"' && repliesLater(cfg) ? ' , [ "from" , identifier ]' : ''}`), hasDownHandler(cfg) && '"down" , "(" , [ params ] , ")"');
    decls.push(['handler', versioned ? 'accepts , body\n| [ accepts , terminator ] , answer , { answer }   (* one message *)' : 'accepts , body']);
    decls.push(['accepts', heads]);
    if (versioned) decls.push(['answer', lines(`${kinds.length > 1 ? `( ${kinds.join(' | ')} )` : kinds[0]} , type_name , [ "(" , [ patterns ] , ")" ]${condition} , body`, hasDownHandler(cfg) && `"down" , "(" , [ patterns ] , ")"${condition} , body`)]);
  }
  if (hasProtocols(cfg)) {
    decls.push(['protocol', `${pre}"protocol" , type_name , ${enclose('{ promised }')}`]);
    decls.push(['promised', `( ${lines(...(cfg.handlers === 'split' ? ['"call"', '"cast"'] : ['"on"']).map((word) => `${word} , type_name${genericMessages(cfg) ? generic : ''} , [ "(" , [ params ] , ")" ]${word === '"cast"' ? '' : ret}`)).replace(/\n/g, ' ')} ) , terminator`]);
  }
  if (hasSupervisors(cfg)) {
    const { strategy, limit, strategies, restarts } = spelled(cfg);
    decls.push(['supervisor', `${pre}"supervisor" , type_name , [ "(" , [ params ] , ")" ] , ${enclose('{ ( strategy | limit | child ) , terminator }')}`]);
    decls.push(['strategy', `${q(strategy)} , ( ${strategies} )`]);
    decls.push(['limit', `${q(limit)} , number , "per" , number   (* milliseconds *)`]);
    decls.push(['child', `"child" , postfix , [ "as" , ${hasRegistries(cfg) ? 'address' : 'identifier'} ] , [ ${restarts} ]`]);
  }
  if (hasRegistries(cfg)) {
    decls.push(['registry', `"registry" , ${checksMessages(cfg) ? 'typed_name' : 'identifier'}${namesNodes(cfg) ? ' , [ "across" , "nodes" ]' : ''} , terminator`]);
    decls.push(['address', callsRegistries(cfg) ? 'or   (* registry(name), or any other expression with an address *)' : `or   (* a string like ${joinAddress('name', 'registry', cfg)} *)`]);
  }

  const op = q(cfg.assignOp);
  const keyword = cfg.varKeyword === 'none' ? (mut ? `[ ${q(mut)} ]` : '') : mut === 'var' ? `( ${q(cfg.varKeyword)} | "var" )` : `${q(cfg.varKeyword)}${mut ? ` , [ ${q(mut)} ]` : ''}`;
  const cases = cfg.blocks === 'indent' ? '":" , NEWLINE , INDENT , { statement } , DEDENT' : '":" , { statement }';
  const statements = [
    ['binding', `${keyword ? `${keyword} , ` : ''}typed_name , { "," , identifier } , ${op} , expression${hasPatterns(cfg) ? `\n| ${keyword ? `${keyword} , ` : ''}${wholeSign(cfg) === '=' ? (splitsPatterns(cfg) ? 'either' : 'plain_pattern') : 'pattern'} , ${op} , expression   (* a value with one shape, taken apart *)` : ''}`],
    ...(cfg.mutability !== 'pure_immutable' ? [['assignment', `postfix , ${op} , expression`]] : []),
    ['return', '"return" , [ expression , { "," , expression } ]'],
    ...(cfg.cleanup === 'defer' ? [['defer', '"defer" , expression']] : []),
    ...(cfg.cleanup === 'block' ? [['using', `"using" , identifier , ${op} , expression , block`]] : []),
    ['if', elseIfWord(cfg)
      ? `"if" , expression , ${open(body)} ,\n{ ${q(elseIfWord(cfg))} , expression , ${open(body)} } ,\n[ ${section('"else"', body)} ]${end}`
      : `"if" , expression , ${open(body)} ,\n[ ${section('"else"', body).replace(' , block', ' , ( if | block )')} ]${end}`],
    ...(cfg.guards === 'guard' ? [['guard', '"guard" , expression , "else" , block']] : []),
    ...(cfg.guards === 'unless' ? [['unless', '"unless" , expression , block']] : []),
  ];
  if (cfg.matching === 'match') {
    statements.push(['match', `"match" , expression , ${enclose('arm , { arm }')}`]);
  } else if (cfg.matching === 'switch') {
    statements.push(['switch', `"switch" , expression , ${enclose('case , { case }')}`]);
    statements.push(['case', `( "case" , pattern${condition} | "default" ) , ${cases}`]);
  }
  if (cfg.matching === 'match' || actors) statements.push(['arm', `pattern${condition} , ${q(armSeparator(cfg))} , ( ${indent ? 'NEWLINE , INDENT , { statement } , DEDENT' : 'block'} | simple ) , ${sep}`]);
  if (cfg.loops !== 'functional') {
    const labeled = cfg.loopExit === 'labeled';
    statements.push(['loop', `${labeled ? '[ identifier , ":" ] , ' : ''}( for | while${cfg.forever === 'loop' ? ' | "loop" , block' : ''} )`]);
    if (loopsOverParts(cfg)) statements.push(['loop_variable', takesTuples(cfg) ? 'names' : 'identifier | "(" , identifier , "," , identifier , { "," , identifier } , ")"']);
    statements.push(['for', cfg.loops === 'for_in' ? `"for" , ${loopsOverParts(cfg) ? 'loop_variable' : 'identifier'} , [ "," , ${loopsOverParts(cfg) ? 'loop_variable' : 'identifier'} ] , "in" , expression , block` : '"for" , "(" , simple , ";" , expression , ";" , simple , ")" , block']);
    statements.push(['while', '"while" , expression , block']);
    statements.push(['leave', `( "break" | "continue" )${labeled ? ' , [ identifier ]' : ''}`]);
  }
  if (cfg.errors === 'exceptions') {
    const name = { braces: '"(" , identifier , ")"', indent: '[ type_name , "as" ] , identifier', keywords: 'identifier' }[cfg.blocks];
    statements.push([words.raise, `${q(words.raise)} , expression`]);
    statements.push(['try', `"try" , ${open('{ statement }')} ,\n${section(`${q(words.handle)} , ${name}`, '{ statement }')}${end}`]);
  }
  if (csp) statements.push(['send', usesArrows(cfg) ? 'expression , "<-" , expression' : 'postfix , "." , "send" , "(" , expression , ")"']);
  if (actors) {
    // The spelling with a method or function also covers waiting, which is an ordinary call.
    statements.push(['send', { operator: `expression , "!" , expression , [ "after" , sum ]${saysMessages(cfg) ? '\n| "cast" , postfix , "on" , postfix , [ "after" , sum ]' : ''}`, method: 'postfix , "." , "cast" , "(" , expression , [ "," , expression ] , ")"', function: '"cast" , "(" , expression , "," , expression , [ "," , expression ] , ")"' }[cfg.messageSyntax]]);
    if (servers && endsWithState(cfg)) {
      const [open, close] = cfg.blocks === 'braces' ? '{}' : '()';
      statements.push(['next', `"next" , ${repliesLater(cfg) ? '[ state_changes ]' : 'state_changes'}`], ['reply', '"reply" , expression , state_changes'],
        ...(delegates(cfg) ? [['delegate', '"delegate" , expression , [ state_changes ]']] : []),
        ['state_changes', `"with" , "${open}" , identifier , ":" , expression , { "," , identifier , ":" , expression } , "${close}"`]);
    } else if (servers && setsNextState(cfg)) statements.push(['next', `"next" , identifier , ${op} , expression`]);
    if (servers && repliesAnytime(cfg)) statements.push(['reply', '"reply" , expression']);
    if (canMonitor(cfg)) statements.push(['watch', `${canLink(cfg) ? '( "monitor" | "link" )' : '"monitor"'} , expression`]);
    statements.push(['receive', `"receive" , ${enclose(`arm , { arm } , [ "after" , expression , ${q(armSeparator(cfg))} , simple ]`)}`]);
  }
  if (hasPatterns(cfg)) {
    const style = constructStyle(cfg);
    const rest = cfg.fieldRest === 'marked' ? ' , [ [ "," ] , ".." ]' : '';
    const byName = style === 'order' ? '' : `| type_name , ${style === 'braces' ? '"{"' : '"("'} , [ field_pattern , { "," , field_pattern } ]${rest} , ${style === 'braces' ? '"}"' : '")"'}\n`;
    if (byName) statements.push(['field_pattern', namedField(cfg, 'pattern')]);
    if (wholeSign(cfg)) statements.push(['pattern', `${splitsPatterns(cfg) ? 'either' : 'plain_pattern'} , [ ${q(wholeSign(cfg))} , identifier ]`]);
    if (splitsPatterns(cfg)) statements.push([wholeSign(cfg) ? 'either' : 'pattern', 'plain_pattern , { ( "or" | "||" ) , plain_pattern }']);
    statements.push([wholeSign(cfg) || splitsPatterns(cfg) ? 'plain_pattern' : 'pattern', `"_" | literal | identifier\n| type_name , [ "(" , pattern , { "," , pattern } , ")" ]\n${byName}| "(" , pattern , { "," , pattern } , ")"\n| ${rests(cfg, 'pattern', true)}${joinsInPatterns(cfg) ? '\n| joined' : ''}${packsBytes(cfg) ? '\n| packed' : ''}`]);
    if (joinsInPatterns(cfg)) statements.push(['joined', `known , ${q(concatSign(cfg))} , part , [ ${q(concatSign(cfg))} , known ]\n| part , ${q(concatSign(cfg))} , known`], ['known', cfg.bytesType === 'own' ? 'string | bytes' : 'string'], ['part', '"_" | identifier']);
    if (packsBytes(cfg)) {
      const more = cfg.listPattern === 'bar' ? '[ "|" , sum ]' : '[ "," , ".." , sum ]';
      statements.push(['packed', `"<<" , stored , { "," , stored } , ${more} , ">>"   (* segments are sums in an expression, and names, "_" or numbers in a pattern *)`], ['stored', 'bytes | sum , ":" , unit'], ['unit', 'number_type | "Little" , "(" , number_type , ")" | "Bits" , "(" , number , ")" | "Bytes" , [ "(" , sum , ")" ]'], ['number_type', '( "U" | "I" ) , ( "8" | "16" | "32" | "64" ) | "F32" | "F64"']);
    }
    if (condition) statements.push(['condition', `${q(cfg.armGuard)} , or`]);
  }

  const clauses = spawnClauses(cfg, 'unary');
  const unary = ['"-"', '"!"', '"not"', isAsync && cfg.awaitStyle === 'prefix' && '"await"', (csp || (actors && !clauses)) && '"spawn"', csp && usesArrows(cfg) && '"<-"', cfg.memory === 'ownership' && '"&"', cfg.metaprogramming === 'comptime' && '"comptime"'];
  const nullable = cfg.nullSafety === 'nullable';
  const style = constructStyle(cfg);
  const maker = { word: '"new" , type_name', method: 'type_name , "." , "new"', none: null }[newWord(cfg)];
  const inside = style === 'order' ? 'arguments' : style === 'braces' ? '"{" , [ field , { "," , field } ] , "}"' : '"(" , [ field , { "," , field } ] , ")"';
  const construct = lines(maker && `${maker} , ${inside}`, (!maker || variantWord(cfg)) && `type_name , [ ${inside} ]`);
  const changes = 'change , { "," , change }';
  const braced = cfg.blocks === 'braces' ? ['"{"', '"}"'] : ['"("', '")"'];
  const inType = style === 'braces' ? ['"{"', '"}"'] : ['"("', '")"'];
  const updates = canUpdate(cfg) && {
    spread: `${maker ?? 'type_name'} , ${inType[0]} , ".." , expression , "," , ${changes} , ${inType[1]}`, with: `"with" , ${braced[0]} , ${changes} , ${braced[1]}`, copy: `"." , "copy" , "(" , ${changes} , ")"`, none: null,
  }[cfg.update];
  const top = nullable ? 'coalesce' : 'or';
  const ranges = cfg.rangeSyntax !== 'call';
  const chosen = { if_expr: top, ternary: `${top} , [ "?" , expression , ":" , expression ]`, postfix: `${top} , [ "if" , ${top} , "else" , expression ]` }[cfg.conditional];
  const asks = servers && cfg.messageSyntax === 'operator';
  const piped = cfg.pipeOp === 'enabled';
  const inner = asks ? 'request' : cfg.conditional === 'if_expr' ? top : 'choice';
  const filtered = { for: 'expression , "for" , identifier , "in" , or , [ "if" , or ]', bar: 'expression , "|" , identifier , "<-" , or , [ "," , or ]' }[cfg.comprehension];
  const expressions = [
    ['expression', `lambda | ${piped ? `${inner} , { "|>" , ${saysMessages(cfg) ? `( ${top} | sent )` : top} }` : inner}`],
    ...(asks ? [['request', `${cfg.conditional === 'if_expr' ? top : 'choice'} , [ "!?" , ${top}${cfg.askTimeout === 'limit' ? ' , [ "within" , sum ]' : ''} ]`]] : []),
    ...(cfg.conditional === 'if_expr' ? [] : [['choice', chosen]]),
    ['lambda', lambdaRule(cfg)],
    ...(takesTuples(cfg) ? [['names', 'identifier | "(" , names , "," , names , { "," , names } , ")"']] : []),
    ...(nullable ? [['coalesce', 'or , { "??" , or }']] : []),
    ['or', 'and , { ( "||" | "or" ) , and }'],
    ['and', 'equality , { ( "&&" | "and" ) , equality }'],
    ['equality', 'comparison , { ( "==" | "!=" ) , comparison }'],
    ['comparison', ranges ? 'range , { ( "<" | ">" | "<=" | ">=" ) , range }' : 'sum , { ( "<" | ">" | "<=" | ">=" ) , sum }'],
    ...(ranges ? [['range', `sum , [ ${cfg.rangeSyntax === 'inclusive' ? '".."' : '"..<"'} , sum ]`]] : []),
    ['sum', `product , { ( "+" | "-"${cfg.concat === 'plus' ? '' : ` | ${q(concatSign(cfg))}`} ) , product }`],
    ['product', 'unary , { ( "*" | "/" | "%" ) , unary }'],
    ['unary', `( ${alt(...unary)} ) , unary | postfix${saysMessages(cfg) ? ' | said' : ''}${clauses ? ` | "spawn" , unary${clauses}` : ''}`],
    ...(saysMessages(cfg) && piped ? [['sent', `"cast" , postfix , [ "after" , sum ] | "call" , postfix${cfg.askTimeout === 'limit' ? ' , [ "within" , postfix ]' : ''}`]] : []),
    ...(saysMessages(cfg) ? [['said', `"call" , postfix , "on" , postfix${cfg.askTimeout === 'limit' ? ' , [ "within" , postfix ]' : ''}`]] : []),
    ['postfix', `primary , { arguments | ${updates && cfg.update !== 'spread' ? 'update | ' : ''} "[" , expression , "]" | ${nullable ? '( "." | "?." )' : '"."'} , identifier${isAsync && cfg.awaitStyle === 'postfix' ? ' | "." , "await"' : ''}${cfg.errors === 'result' ? ' | "?"' : ''} }`],
    ['arguments', '"(" , [ argument , { "," , argument } ] , ")"'],
    ['argument', cfg.callStyle === 'named' ? '[ identifier , ":" ] , expression' : 'expression'],
    ...(updates ? [['update', updates]] : []),
    ['primary', alt('literal', 'identifier', hasTraits(cfg) && 'type_name , "." , identifier', '"self"', 'construct', packsBytes(cfg) && 'packed', updates && cfg.update === 'spread' && 'update', hasMacros(cfg) && 'identifier , "!" , arguments', 'list', cfg.maps !== 'call' && 'map', '"(" , expression , { "," , expression } , ")"', cfg.conditional === 'if_expr' && 'if', cfg.matching !== 'if_only' && cfg.matching)],
    ['construct', construct],
    ...(style !== 'order' ? [['field', namedField(cfg, 'expression')]] : []),
    ...(updates ? [['change', 'identifier , ":" , expression']] : []),
    ['list', `${rests(cfg, 'expression')}${filtered ? `\n| "[" , ${filtered} , "]"` : ''}`],
    ...(cfg.maps !== 'call' ? [['map', cfg.maps === 'braces' ? '"{" , [ entry , { "," , entry } ] , "}"' : '"[" , ( ":" | entry , { "," , entry } ) , "]"'], ['entry', 'expression , ":" , expression']] : []),
    ['literal', literals(cfg)],
  ];

  const sections = [
    { title: 'Structure', rules: structure },
    { title: 'Declarations', rules: [...decls, ...typeRules(cfg)] },
    { title: 'Statements', rules: statements },
    { title: 'Expressions, loosest binding first', rules: expressions },
    lexical(cfg),
  ];
  return sections;
}

function sexprGrammar(cfg) {
  const typed = hasTypes(cfg);
  const mut = mutableKeyword(cfg);
  const vis = VISIBILITY[cfg.visibility];
  const pre = vis ? '[ visibility ] , ' : '';
  const isAsync = cfg.concurrency === 'async_await', csp = cfg.concurrency === 'csp_channels', actors = cfg.concurrency === 'actors';
  const servers = isServerLanguage(cfg), loops = cfg.loops !== 'functional';
  const letForm = cfg.varKeyword === 'let' || cfg.varKeyword === 'none';
  const m = mut === 'mut' ? '[ "mut" ] , ' : '';
  const ret = typed && cfg.returnArrow !== 'none' ? ` , [ ${cfg.returnArrow === 'arrow' ? '"->"' : '":"'} , type ]` : '';
  const generics = typed && cfg.generics !== 'none';
  const generic = (name) => (generics ? `( ${name} | "(" , ${name} , { type_param } , ")" )` : name);
  const condition = cfg.armGuard === 'none' ? '' : ' , [ condition ]';
  const words = typeWords(cfg), style = constructStyle(cfg);
  const special = [
    ['special', alt(cfg.moduleUnit === 'declared' && 'module', 'import', cfg.testing === 'blocks' && 'test', 'function', cfg.fnClauses === 'clauses' && 'version', cfg.ffi !== 'none' && 'extern', hasMacros(cfg) && 'macro', cfg.metaprogramming === 'comptime' && 'comptime', { defer: 'defer', block: 'using' }[cfg.cleanup], 'map', canUpdate(cfg) && cfg.update !== 'none' && 'update', style !== 'order' && 'construct', ruleNames(words).join(' | '), actors && actorKeyword(cfg), hasProtocols(cfg) && 'protocol', hasSupervisors(cfg) && 'supervisor', hasRegistries(cfg) && 'registry', 'binding', cfg.mutability !== 'pure_immutable' && 'assignment', 'if', cfg.guards !== 'none' && cfg.guards, cfg.matching !== 'if_only' && cfg.matching, loops && 'loop | leave', cfg.comprehension !== 'none' && 'collect',
      cfg.errors === 'exceptions' && 'try | throw', cfg.errors === 'result' && 'propagate', 'lambda', 'do', 'return', cfg.pipeOp === 'enabled' && 'pipeline', isAsync && 'await', (csp || actors) && 'spawn | message', servers && setsNextState(cfg) && 'next', servers && (repliesAnytime(cfg) || endsWithState(cfg)) && 'reply', canMonitor(cfg) && 'watch', actors && 'stop | receive')],
    ...(cfg.moduleUnit === 'declared' ? [['module', '"(" , "module" , identifier , ")"']] : []),
    ['import', `"(" , "import" , ${{ qualified: 'source', named: '"[" , { identifier } , "]" , "from" , source', open: '"*" , "from" , source' }[cfg.importStyle]} , ")"`],
    ['source', 'string | identifier , { "." , identifier }'],
    ...(cfg.testing === 'blocks' ? [['test', '"(" , "test" , string , { form } , ")"']] : []),
    ...(vis ? [['visibility', vis]] : []),
    ['function', `"(" , ${pre}${isAsync ? '[ "async" ] , ' : ''}${q(cfg.fnKeyword)} , ${generic('identifier')} , params${ret} , { form } , ")"${cfg.fnClauses === 'clauses' ? '   (* without a form: the types of the clauses below *)' : ''}`],
    ...(cfg.fnClauses === 'clauses' ? [['version', `"(" , ${pre}${isAsync ? '[ "async" ] , ' : ''}${q(cfg.fnKeyword)} , identifier , patterns${condition} , form , { form } , ")"`], ['patterns', '"[" , { pattern } , "]"']] : []),
    ...(hasExtern(cfg) ? [['extern', `"(" , "extern" , identifier , params${ret} , ")"`]] : []),
    ...(hasMacros(cfg) ? [['macro', '"(" , "defmacro" , identifier , "[" , { identifier } , "]" , { form } , ")"']] : []),
    ...(cfg.metaprogramming === 'comptime' ? [['comptime', '"(" , "comptime" , form , ")"']] : []),
    ...(generics ? [['type_param', cfg.bounds === 'named' ? 'type_name | "(" , type_name , type_name , { type_name } , ")"' : 'type_name']] : []),
    ['params', `"[" , { param } , "]"`],
    ['param', `typed_name | ${cfg.memory === 'ownership' ? '[ "&" ] , ' : ''}"self"${cfg.callStyle === 'named' ? `\n| "(" , ${!typed ? 'identifier' : cfg.typeSyntax === 'prefix' ? '[ "^" , type ] , identifier' : 'identifier , [ ":" , type ]'} , "=" , form , ")"` : ''}`],
    ['typed_name', !typed ? 'identifier' : cfg.typeSyntax === 'prefix' ? '[ "^" , type ] , identifier' : 'identifier | "(" , identifier , ":" , type , ")"'],
  ];
  const named = generic('type_name');
  if (words.record) special.push([words.record, `"(" , ${pre}${words.opaque}${words.open}"def${words.record}" , ${named}${words.parents} , fields${methodsInside(cfg) ? ' , { function }' : ''} , ")"`]);
  if (words.variants) special.push(['variants', `"(" , ${pre}${words.opaque}"deftype" , ${named} , { type_name | "(" , type_name , fields , ")" } , ")"${cfg.dataModel === 'adt' && cfg.productForm === 'short' ? `\n| "(" , ${pre}${words.opaque}"deftype" , ${named} , fields , ")"` : ''}`]);
  special.push(['fields', '"[" , { field_decl } , "]"']);
  const inField = !typed ? 'identifier' : cfg.typeSyntax === 'prefix' ? '[ "^" , type ] , identifier' : 'identifier , [ ":" , type ]';
  const more = `${words.marks}${inField}${cfg.fieldDefaults === 'on' ? ' , [ "=" , form ]' : ''}`;
  special.push(['field_decl', more === inField ? 'typed_name' : `typed_name | "(" , ${more} , ")"`]);
  if (words.alias) special.push(['alias', `"(" , ${pre}"alias" , ${named} , type , ")"   (* the same type *)`]);
  if (words.distinct) special.push(['newtype', `"(" , ${pre}${words.opaque}"newtype" , ${named} , type , ")"   (* a distinct type *)`]);
  if (words.trait) special.push([words.trait, `"(" , ${pre}"def${words.trait}" , type_name , { function } , ")"`]);
  if (words.apart) special.push(['impl', `"(" , "impl" , ${words.whose} , ${hasTraits(cfg) ? named : 'type_name'} , { function } , ")"`]);
  if (style !== 'order') special.push(['construct', `"(" , type_name , { ":" , identifier , ${cfg.fieldShorthand === 'on' ? '[ form ]' : 'form'} } , ")"`]);
  if (actors && !servers) {
    special.push(['actor', `"(" , ${pre}"actor" , type_name${declaresMessages(cfg) ? ' , { accepted }' : ''} , { form } , ")"`]);
    if (declaresMessages(cfg)) special.push(['accepted', '"(" , "message" , type_name , [ params ] , ")"']);
  }
  if (servers) {
    special.push([actorKeyword(cfg), `"(" , ${pre}"${actorKeyword(cfg)}" , type_name , [ params ] , { state } , { handler } , ")"`]);
    special.push(['state', '"(" , "state" , typed_name , form , ")"']);
    special.push(['handler', lines(`"(" , ${cfg.handlers === 'split' ? '( "call" | "cast" )' : '"on"'} , type_name , params${ret} , { form } , ")"`, hasDownHandler(cfg) && '"(" , "down" , params , { form } , ")"', cfg.fnClauses === 'clauses' && `"(" , ${cfg.handlers === 'split' ? '( "call" | "cast" )' : '"on"'} , type_name , patterns${condition} , { form } , ")"`, cfg.fnClauses === 'clauses' && hasDownHandler(cfg) && `"(" , "down" , patterns${condition} , { form } , ")"`)]);
  }
  if (hasProtocols(cfg)) {
    special.push(['protocol', `"(" , ${pre}"protocol" , type_name , { promised } , ")"`]);
    special.push(['promised', `"(" , ${cfg.handlers === 'split' ? '( "call" | "cast" )' : '"on"'} , type_name , params${ret} , ")"`]);
  }
  if (hasSupervisors(cfg)) {
    const { strategy, limit, strategies, restarts } = spelled(cfg);
    special.push(['supervisor', `"(" , ${pre}"supervisor" , type_name , [ params ] , { strategy | limit | child } , ")"`]);
    special.push(['strategy', `"(" , ${q(strategy)} , ( ${strategies} ) , ")"`]);
    special.push(['limit', `"(" , ${q(limit)} , number , "per" , number , ")"   (* milliseconds *)`]);
    special.push(['child', `"(" , "child" , list , [ "as" , ${hasRegistries(cfg) ? 'address' : 'identifier'} ] , [ ${restarts} ] , ")"`]);
  }
  if (hasRegistries(cfg)) {
    special.push(['registry', `"(" , "registry" , ${checksMessages(cfg) ? 'typed_name' : 'identifier'} , ")"`]);
    special.push(['address', callsRegistries(cfg) ? 'form   (* (registry name), or any other expression with an address *)' : `form   (* a string like ${joinAddress('name', 'registry', cfg)} *)`]);
  }
  if (typed) {
    const amp = cfg.memory === 'ownership' ? '[ "&" ] , ' : '';
    const opt = cfg.nullSafety === 'nullable' ? ' , [ "?" ]' : '';
    special.push(['type', `${amp}( type_name${cfg.generics === 'none' ? '' : ' | "(" , type_name , { type } , ")"'} | "(" , "fn" , "[" , { type } , "]" , [ "->" , type ] , ")" )${opt}`]);
  }
  special.push(['target', `typed_name | "[" , identifier , { identifier } , "]"${hasPatterns(cfg) ? ' | pattern' : ''}`]);
  special.push(['binding', letForm ? `"(" , "let" , "[" , { ${m}target , form } , "]" , { form } , ")"` : `"(" , ${mut === 'var' ? `( ${q(cfg.varKeyword)} | "var" )` : q(cfg.varKeyword)} , ${m}target , form , ")"`]);
  if (cfg.mutability !== 'pure_immutable') special.push(['assignment', '"(" , "set!" , form , form , ")"']);
  special.push(['if', '"(" , "if" , form , form , [ form ] , ")"\n| "(" , "cond" , { "[" , ( form | "else" ) , { form } , "]" } , ")"']);
  if (cfg.guards !== 'none') special.push([cfg.guards, `"(" , ${q(cfg.guards)} , form , { form } , ")"`]);
  if (cfg.matching === 'match') special.push(['match', '"(" , "match" , form , { arm } , ")"']);
  if (cfg.matching === 'switch') special.push(['switch', '"(" , "case" , form , { arm } , ")"']);
  if (cfg.matching !== 'if_only' || actors) special.push(['arm', `"[" , pattern${condition} , form , { form } , "]"`]);
  if (hasPatterns(cfg)) {
    special.push(['pattern', `"_" | "else" | literal | identifier | type_name\n| "(" , type_name , { pattern } , ")"\n${style === 'order' ? '' : `| "(" , type_name , { ":" , identifier , ${cfg.fieldShorthand === 'on' ? '[ pattern ]' : 'pattern'} }${cfg.fieldRest === 'marked' ? ' , [ ".." ]' : ''} , ")"\n`}${wholeSign(cfg) ? `| "(" , ${q(wholeSign(cfg))} , pattern , identifier , ")"\n` : ''}${splitsPatterns(cfg) ? '| "(" , "or" , pattern , pattern , { pattern } , ")"\n' : ''}| "(" , "values" , { pattern } , ")"\n| "[" , { pattern } , [ ${cfg.listPattern === 'bar' ? '"|" , pattern' : '".." , [ pattern ]'} ] , "]"`]);
    if (condition) special.push(['condition', `${q(cfg.armGuard)} , form`]);
  }
  if (loops) {
    const labeled = cfg.loopExit === 'labeled';
    special.push(['loop', lines(
      cfg.loops === 'for_in' ? '"(" , "for" , "[" , identifier , [ identifier ] , form , "]" , { form } , ")"' : '"(" , "dotimes" , "[" , identifier , form , [ form ] , "]" , { form } , ")"',
      '"(" , "while" , form , { form } , ")"', cfg.forever === 'loop' && '"(" , "loop" , { form } , ")"', labeled && '"(" , "label" , identifier , loop , ")"')]);
    special.push(['leave', `"(" , ( "break" | "continue" )${labeled ? ' , [ identifier ]' : ''} , ")"`]);
  }
  if (cfg.comprehension !== 'none') special.push(['collect', '"(" , "collect" , "[" , identifier , form , [ form ] , "]" , form , ")"']);
  if (cfg.errors === 'exceptions') {
    special.push(['try', '"(" , "try" , { form } , "(" , "catch" , identifier , { form } , ")" , ")"']);
    special.push(['throw', '"(" , "throw" , form , ")"']);
  }
  if (cfg.errors === 'result') special.push(['propagate', '"(" , "?" , form , ")"']);
  special.push(['map', '"(" , "dict" , { form , form } , ")"']);
  if (canUpdate(cfg) && cfg.update !== 'none') special.push(['update', '"(" , "assoc" , form , ":" , identifier , form , { ":" , identifier , form } , ")"']);
  if (cfg.cleanup === 'defer') special.push(['defer', '"(" , "defer" , form , ")"']);
  if (cfg.cleanup === 'block') special.push(['using', '"(" , "using" , "[" , identifier , form , "]" , { form } , ")"']);
  special.push(['lambda', '"(" , "fn" , params , { form } , ")"']);
  special.push(['do', '"(" , "do" , { form } , ")"']);
  special.push(['return', '"(" , "return" , [ form ] , ")"']);
  if (cfg.pipeOp === 'enabled') special.push(['pipeline', '"(" , "|>" , form , { form } , ")"']);
  if (isAsync) special.push(['await', '"(" , "await" , form , ")"']);
  if (csp || actors) special.push(['spawn', `"(" , "spawn" , list${spawnClauses(cfg, 'form')} , ")"`]);
  if (csp) special.push(['message', usesArrows(cfg) ? '"(" , "<-" , form , [ form ] , ")"' : '"(" , "send" , form , form , ")" | "(" , "recv" , form , ")"']);
  if (actors) {
    const [send, ask] = cfg.messageSyntax === 'operator' ? ['"!"', '"!?"'] : ['"cast"', '"call"'];
    special.push(['message', `"(" , ${servers ? `( ${send} | ${ask} )` : send} , form , form , [ form ] , ")"   (* milliseconds *)`]);
    if (servers && endsWithState(cfg)) special.push(['next', '"(" , "next" , ":" , identifier , form , { ":" , identifier , form } , ")"'], ['reply', '"(" , "reply" , form , ":" , identifier , form , { ":" , identifier , form } , ")"']);
    else if (servers && setsNextState(cfg)) special.push(['next', '"(" , "next" , identifier , form , ")"']);
    if (servers && repliesAnytime(cfg)) special.push(['reply', '"(" , "reply" , form , ")"']);
    if (canMonitor(cfg)) special.push(['watch', `"(" , ${canLink(cfg) ? '( "monitor" | "link" )' : '"monitor"'} , form , ")"`]);
    special.push(['stop', '"(" , "stop" , ")"']);
    special.push(['receive', '"(" , "receive" , { arm } , [ "[" , "after" , form , { form } , "]" ] , ")"']);
  }
  return [
    {
      title: 'Reader: the whole surface syntax', rules: [
        ['program', '{ form }'],
        ['form', 'special | list | vector | atom'],
        ['list', `"(" , form , { ${cfg.callStyle === 'named' ? '[ ":" , identifier ] , ' : ''}form } , ")"   (* a call *)`],
        ['vector', `"[" , { form } , [ ${cfg.listPattern === 'bar' ? '"|"' : '".."'} , form ] , "]"`],
        ['atom', `literal | identifier${cfg.importStyle === 'qualified' ? ' | identifier , "/" , identifier' : ''}${hasTraits(cfg) ? ' | type_name , "/" , identifier' : ''} | type_name | accessor | operator${cfg.memory === 'ownership' ? ' | "&" , form' : ''}`],
        ['accessor', '"." , identifier   (* (.name user) *)'],
        ['literal', literals(cfg)],
        ['operator', `"+" | "-"${cfg.concat === 'plus' ? '' : ` | ${q(concatSign(cfg))}`} | "*" | "/" | "%" | "=" | "!=" | "<" | ">" | "<=" | ">=" | "and" | "or" | "not"${cfg.nullSafety === 'nullable' ? ' | "??"' : ''}${{ inclusive: ' | ".."', exclusive: ' | "..<"', call: '' }[cfg.rangeSyntax]}`],
      ],
    },
    { title: 'Special forms', rules: special },
    lexical(cfg),
  ];
}
